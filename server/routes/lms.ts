import type { Request, Response, Router } from 'express';
import type { LessonCompletionDto, LessonDto, QuizResultDto, QuizReviewDto } from '../../shared/api/lms.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { notFound, tooManyRequests } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import { UPLOAD_LIMITS } from '../lib/constants.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import { slugify } from '../lib/slug.ts';
import { readEncrypted } from '../media/store.ts';
import { uploadMiddleware, uploadedFile } from '../media/upload.ts';
import { ProgramIdParams } from '../schemas/common.ts';
import {
  ChallengeResponseSchema,
  PresenceSignalsSchema,
  type ChallengeResponseInput,
  type PresenceSignalsInput,
} from '../schemas/attendance.ts';
import {
  AttendanceStartSchema,
  QuizSubmissionSchema,
  QuizSchema,
  SecurityAlertSchema,
  type QuizSubmission,
  type SecurityAlertInput,
} from '../schemas/lms.ts';
import {
  endAttendanceSession,
  heartbeatAttendance,
  respondToChallenge,
  startAttendanceSession,
  storeChallengeCapture,
} from '../services/attendance.ts';
import { completeLesson, reviewLatestQuizAttempt, submitQuizAttempt } from '../services/lesson-progress.ts';
import { assertLessonUnlocked, buildRoom, resolveLessonContext, resolveRoomAccess } from '../services/room.ts';
import { logSecurityEvent } from '../services/security-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const SECURITY_ALERTS_PER_HOUR = 20;
const DOCUMENT_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};
/** Seul un document que le navigateur affiche sans l'exécuter est montré dans la page. */
const INLINE_DOCUMENT_TYPES: ReadonlySet<string> = new Set(['application/pdf']);

/** Salle de cours d'une formation : leçons ouvertes au compte, leur état et leurs verrous. */
const room: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const program = await findProgram(ctx.db, programId);
  if (!program) throw notFound('Formation introuvable.');
  // L'accès (équipe, inscrit, formation non publiée) se décide au même endroit que pour chaque leçon.
  res.json(await buildRoom(ctx.db, ctx.user, program, await resolveRoomAccess(ctx.db, ctx.user, program)));
};

/** Contenu d'une leçon, remis seulement si elle est accessible et déverrouillée pour ce compte. */
const lesson: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const context = await resolveLessonContext(ctx.db, ctx.user, id);
  assertLessonUnlocked(context);
  const { lesson: row, program } = context;

  // Le corrigé d'une auto-évaluation n'est jamais remis avant sa soumission.
  const quiz = QuizSchema.safeParse(row.quiz_json);
  const attempts = await ctx.db.one<{ attempts: number; best: number | null }>(
    'SELECT COUNT(*)::int AS attempts, MAX(score_percent) AS best FROM quiz_attempts WHERE user_id = $1 AND lesson_id = $2',
    [ctx.userId, row.id],
  );

  res.json({
    id: row.id,
    moduleId: row.module_id,
    moduleTitle: row.module_title,
    orderIndex: row.order_index,
    title: row.title,
    kind: row.kind,
    durationMinutes: row.duration_minutes,
    contentBody: row.content_body,
    document:
      row.document_media_id !== null
        ? { title: row.document_title || row.title, url: `/api/lms/lessons/${row.id}/document` }
        : null,
    video: { available: false, url: null },
    externalUrl: row.external_url,
    webinarDate: row.webinar_date,
    quiz:
      row.kind === 'quiz' && quiz.success
        ? quiz.data.map(({ id: questionId, question, options }) => ({ id: questionId, question, options }))
        : null,
    completed: context.completed,
    lockedReason: context.lockedReason,
    watchedSeconds: context.watchedSeconds,
    requiredSeconds: context.requiredSeconds,
    attemptsCount: attempts?.attempts ?? 0,
    bestScorePercent: attempts?.best ?? null,
    program: { id: program.id, title: program.title, slug: program.slug },
  } satisfies LessonDto);
};

/** Document protégé d'une leçon : déchiffré à la demande, son ouverture est journalisée. */
const lessonDocument: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const context = await resolveLessonContext(ctx.db, ctx.user, id);
  assertLessonUnlocked(context);
  const mediaId = context.lesson.document_media_id;
  if (mediaId === null) throw notFound('Document introuvable.');

  let file: Awaited<ReturnType<typeof readEncrypted>>;
  try {
    file = await readEncrypted(ctx.db, mediaId);
  } catch (error) {
    // Fichier absent du disque : rien à remettre. Les autres échecs (intégrité, format) restent des erreurs.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw notFound('Document indisponible.');
    throw error;
  }
  if (!file) throw notFound('Document indisponible.');
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: 'lesson_document_opened',
    details: `Document de la leçon ${id} ouvert (formation ${context.program.id}).`,
    requestId: ctx.requestId,
  });
  const extension = DOCUMENT_EXTENSIONS[file.record.mime] ?? 'bin';
  sendStoredFile(
    res,
    {
      buffer: file.buffer,
      mime: file.record.mime,
      fileName: `${slugify(context.lesson.document_title || context.lesson.title) || 'document'}.${extension}`,
    },
    INLINE_DOCUMENT_TYPES.has(file.record.mime) ? 'inline' : 'attachment',
  );
};

const complete: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const result: LessonCompletionDto = await completeLesson(ctx.db, await resolveLessonContext(ctx.db, ctx.user, id));
  res.json(result);
};

const quizAttempt: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const submission = validated<QuizSubmission>(req, 'body');
  const result: QuizResultDto = await submitQuizAttempt(
    ctx.db,
    await resolveLessonContext(ctx.db, ctx.user, id),
    submission,
  );
  res.status(201).json(result);
};

/** Corrigé de la dernière auto-évaluation soumise, que son auteur peut relire après coup. */
const quizReview: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const review: QuizReviewDto | null = await reviewLatestQuizAttempt(
    ctx.db,
    await resolveLessonContext(ctx.db, ctx.user, id),
  );
  res.json(review);
};

/** Ouvre (ou reprend) le suivi de présence d'une leçon ; un premier contrôle de présence est lancé. */
const startTracking: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'body');
  res.status(201).json(await startAttendanceSession(ctx.db, ctx.user, lessonId));
};

/** Signal de présence : le navigateur annonce son état, le serveur mesure le temps. */
const heartbeat: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const signals = validated<PresenceSignalsInput>(req, 'body');
  res.json(await heartbeatAttendance(ctx.db, ctx.user, id, signals));
};

const endTracking: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  res.json({ session: await endAttendanceSession(ctx.db, ctx.user, id) });
};

/** Réponse du navigateur à un contrôle de présence. */
const challengeResponse: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const answer = validated<ChallengeResponseInput>(req, 'body');
  res.json(await respondToChallenge(ctx.db, ctx.user, id, answer));
};

/** Image de contrôle, acceptée seulement lorsque la politique de conservation en demande une. */
const challengeCapture: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const file = uploadedFile(req);
  res.status(201).json(await storeChallengeCapture(ctx.db, ctx.user, id, { buffer: file.buffer }));
};

/** Signalement du lecteur de cours (tentative de capture, téléchargement bloqué…) : tracé, jamais plus. */
const securityAlert: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated<SecurityAlertInput>(req, 'body');
  const limit = await consumeRateLimit(ctx.db, `security-alert:${ctx.userId}`, SECURITY_ALERTS_PER_HOUR, 60 * 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de signalements rapprochés. Réessayez plus tard.', limit.retryAfterSeconds);
  }
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: `course_${input.eventType}`,
    severity: 'warning',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: input.details || 'Comportement anormal signalé par le lecteur de cours.',
    requestId: ctx.requestId,
  });
  res.json({ logged: true });
};

export function lmsRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/lms/programs/:programId/room',
      summary: 'Salle de cours d’une formation : leçons ouvertes au compte, état, verrous',
      tags: ['Salle de cours'],
      auth: 'session',
      params: ProgramIdParams,
      handler: room,
    },
    {
      method: 'get',
      path: '/api/lms/lessons/:id',
      summary: 'Contenu d’une leçon (accessible et déverrouillée seulement)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      handler: lesson,
    },
    {
      method: 'get',
      path: '/api/lms/lessons/:id/document',
      summary: 'Document protégé d’une leçon',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      handler: lessonDocument,
    },
    {
      method: 'post',
      path: '/api/lms/lessons/:id/complete',
      summary: 'Valider une leçon (temps de suivi constaté par le serveur)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      handler: complete,
    },
    {
      method: 'post',
      path: '/api/lms/lessons/:id/quiz-attempts',
      summary: 'Soumettre une auto-évaluation (formative : aucune validation académique)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      body: QuizSubmissionSchema,
      handler: quizAttempt,
    },
    {
      method: 'get',
      path: '/api/lms/lessons/:id/quiz-attempts/latest',
      summary: 'Relire le corrigé de sa dernière auto-évaluation',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      handler: quizReview,
    },
    {
      method: 'post',
      path: '/api/lms/attendance/sessions',
      summary: 'Ouvrir le suivi de présence d’une leçon',
      tags: ['Salle de cours'],
      auth: 'session',
      body: AttendanceStartSchema,
      handler: startTracking,
    },
    {
      method: 'post',
      path: '/api/lms/attendance/sessions/:id/heartbeat',
      summary: 'Signaler sa présence : le navigateur annonce son état, le serveur mesure le temps',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      body: PresenceSignalsSchema,
      handler: heartbeat,
    },
    {
      method: 'post',
      path: '/api/lms/attendance/sessions/:id/end',
      summary: 'Terminer le suivi de présence d’une leçon',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      handler: endTracking,
    },
    {
      method: 'post',
      path: '/api/lms/attendance/challenges/:id/response',
      summary: 'Répondre à un contrôle de présence',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      body: ChallengeResponseSchema,
      handler: challengeResponse,
    },
    {
      method: 'post',
      path: '/api/lms/attendance/challenges/:id/capture',
      summary: 'Transmettre l’image d’un contrôle de présence (JPEG, PNG, WebP ; 200 Ko maximum)',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.attendanceCapture, 'file')],
      handler: challengeCapture,
    },
    {
      method: 'post',
      path: '/api/lms/security-alert',
      summary: 'Signaler un comportement anormal du lecteur de cours',
      tags: ['Salle de cours'],
      auth: 'session',
      body: SecurityAlertSchema,
      handler: securityAlert,
    },
  ];
}

export function mountLmsRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, lmsRouteSpecs(), records);
}
