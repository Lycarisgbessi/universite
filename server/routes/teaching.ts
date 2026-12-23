import type { Request, Response, Router } from 'express';
import { assertCanTeach } from '../services/teaching.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import {
  LessonIdParams,
  LessonMediaFromExistingSchema,
  type LessonMediaFromExistingInput,
  ModuleIdParams,
  ProgramIdParams,
  ScormIdParams,
  TeachingLessonCreateSchema,
  type TeachingLessonCreateInput,
  TeachingLessonPatchSchema,
  type TeachingLessonPatchInput,
  TeachingModuleCreateSchema,
  type TeachingModuleCreateInput,
  TeachingModulePatchSchema,
  type TeachingModulePatchInput,
  WebinarCreateSchema,
  type WebinarCreateInput,
  WebinarIdParams,
  WebinarPatchSchema,
  type WebinarPatchInput,
  MessageSendSchema,
  type MessageSendInput,
  StudentIdParams,
} from '../schemas/content.ts';
import { UPLOAD_LIMITS } from '../lib/constants.ts';
import { uploadMiddleware, uploadedFile } from '../media/upload.ts';
import {
  attachLessonMedia,
  attachLessonMediaFromExisting,
  createLesson,
  createModule,
  deleteLesson,
  deleteModule,
  teachingProgram,
  updateLesson,
  updateModule,
} from '../services/teaching.ts';
import { uploadScormPackage, deleteScormPackage, toPackageDto } from '../services/scorm.ts';
import { listScormAttemptsOf } from '../services/scorm.ts';
import {
  attachRecording,
  createWebinar,
  deleteWebinar,
  teachingWebinars,
  updateWebinar,
} from '../services/webinars.ts';
import { sendMessage, staffConversations, staffThread } from '../services/messaging.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import { toCsv } from '../lib/csv.ts';
import { notFound } from '../errors.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Portail enseignant';

const actorOf = (req: Request, res: Response) => {
  const ctx = requestContext(req, res);
  return {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    firstName: ctx.user.firstName,
    lastName: ctx.user.lastName,
  };
};

const showProgram: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  res.json(await teachingProgram(ctx.db, ctx.user, programId));
};

const addModule: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const input = validated<TeachingModuleCreateInput>(req, 'body');
  res.status(201).json(await createModule(ctx.db, actorOf(req, res), programId, input));
};

const patchModule: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated<{ moduleId: number }>(req, 'params');
  res.json(await updateModule(ctx.db, actorOf(req, res), moduleId, validated<TeachingModulePatchInput>(req, 'body')));
};

const removeModule: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated<{ moduleId: number }>(req, 'params');
  await deleteModule(ctx.db, actorOf(req, res), moduleId);
  res.status(204).end();
};

const addLesson: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated<{ moduleId: number }>(req, 'params');
  const input = validated<TeachingLessonCreateInput>(req, 'body');
  res.status(201).json(await createLesson(ctx.db, actorOf(req, res), moduleId, input));
};

const patchLesson: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  res.json(await updateLesson(ctx.db, actorOf(req, res), lessonId, validated<TeachingLessonPatchInput>(req, 'body')));
};

const removeLesson: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  await deleteLesson(ctx.db, actorOf(req, res), lessonId);
  res.status(204).end();
};

const attachVideo: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  res.json(await attachLessonMedia(ctx.db, actorOf(req, res), lessonId, 'video', uploadedFile(req)));
};

const attachDocument: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  res.json(await attachLessonMedia(ctx.db, actorOf(req, res), lessonId, 'document', uploadedFile(req)));
};

/** Rattachement d'une vidéo déjà téléversée en direct (gros fichiers, navigateur → Blob). */
const attachVideoFromExisting: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  const { mediaId } = validated<LessonMediaFromExistingInput>(req, 'body');
  res.json(await attachLessonMediaFromExisting(ctx.db, actorOf(req, res), lessonId, 'video', mediaId));
};

/** Rattachement d'un document déjà téléversé en direct (gros fichiers, navigateur → Blob). */
const attachDocumentFromExisting: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated<{ lessonId: number }>(req, 'params');
  const { mediaId } = validated<LessonMediaFromExistingInput>(req, 'body');
  res.json(await attachLessonMediaFromExisting(ctx.db, actorOf(req, res), lessonId, 'document', mediaId));
};

const uploadScorm: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, programId);
  const pkg = await uploadScormPackage(ctx.db, {
    programId,
    file: uploadedFile(req),
    uploadedBy: ctx.userId,
  });
  res.status(201).json(toPackageDto(pkg));
};

const removeScorm: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  const pkg = await ctx.db.one<{ program_id: number }>('SELECT program_id FROM scorm_packages WHERE id = $1', [
    packageId,
  ]);
  if (!pkg) throw notFound('Contenu SCORM introuvable.');
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  await deleteScormPackage(ctx.db, packageId);
  res.status(204).end();
};

const scormAttempts: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  const pkg = await ctx.db.one<{ program_id: number }>('SELECT program_id FROM scorm_packages WHERE id = $1', [
    packageId,
  ]);
  if (!pkg) throw notFound('Contenu SCORM introuvable.');
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  res.json({ attempts: await listScormAttemptsOf(ctx.db, packageId) });
};

const addWebinar: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, programId);
  const input = validated<WebinarCreateInput>(req, 'body');
  res.status(201).json(
    await createWebinar(ctx.db, actorOf(req, res), programId, {
      title: input.title,
      description: input.description,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      joinUrl: input.joinUrl,
      moduleId: input.moduleId,
    }),
  );
};

const programOfWebinar = async (db: Parameters<typeof assertCanTeach>[0], webinarId: number): Promise<number> => {
  const row = await db.one<{ program_id: number }>('SELECT program_id FROM webinars WHERE id = $1', [webinarId]);
  if (!row) throw notFound('Webinaire introuvable.');
  return row.program_id;
};

const patchWebinar: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated<{ webinarId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  const input = validated<WebinarPatchInput>(req, 'body');
  res.json(await updateWebinar(ctx.db, actorOf(req, res), webinarId, input));
};

const removeWebinar: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated<{ webinarId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  await deleteWebinar(ctx.db, actorOf(req, res), webinarId);
  res.status(204).end();
};

const attachRecordingMedia: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated<{ webinarId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  res.json(await attachRecording(ctx.db, actorOf(req, res), webinarId, uploadedFile(req)));
};

const listWebinars: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, programId);
  res.json({ webinars: await teachingWebinars(ctx.db, programId) });
};

const listConversations: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  await assertCanTeach(ctx.db, ctx.user, programId);
  res.json({ conversations: await staffConversations(ctx.db, ctx.user, programId) });
};

const readThread: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId, studentId } = validated<{ programId: number; studentId: number }>(req, 'params');
  res.json({ messages: await staffThread(ctx.db, ctx.user, programId, studentId) });
};

const reply: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId, studentId } = validated<{ programId: number; studentId: number }>(req, 'params');
  const input = validated<MessageSendInput>(req, 'body');
  const sent = await sendMessage(ctx.db, { ...ctx.user, ip: ctx.ip }, programId, input.body, studentId);
  res.status(201).json(sent.message);
};

const exportAttempts: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  const pkg = await ctx.db.one<{ program_id: number }>('SELECT program_id FROM scorm_packages WHERE id = $1', [
    packageId,
  ]);
  if (!pkg) throw notFound('Contenu SCORM introuvable.');
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  const attempts = await listScormAttemptsOf(ctx.db, packageId);
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          ['Étudiant', 'État', 'Note (%)', 'Dernier accès'],
          attempts.map((row) => [row.studentName, row.status, row.scorePercent ?? '', row.lastAccessAt]),
        ),
        'utf8',
      ),
      mime: 'text/csv; charset=utf-8',
      fileName: 'suivi-scorm.csv',
    },
    'attachment',
  );
};

export function teachingRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/teaching/programs/:programId',
      summary: 'Formation vue de son équipe : modules, leçons, brouillons',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      handler: showProgram,
    },
    {
      method: 'post',
      path: '/api/teaching/programs/:programId/modules',
      summary: 'Ajouter un module à la formation',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      body: TeachingModuleCreateSchema,
      handler: addModule,
    },
    {
      method: 'patch',
      path: '/api/teaching/modules/:moduleId',
      summary: 'Modifier un module (titre, ordre, déverrouillage, contenu SCORM)',
      tags: [TAG],
      auth: 'session',
      params: ModuleIdParams,
      body: TeachingModulePatchSchema,
      handler: patchModule,
    },
    {
      method: 'delete',
      path: '/api/teaching/modules/:moduleId',
      summary: 'Supprimer un module vide',
      tags: [TAG],
      auth: 'session',
      params: ModuleIdParams,
      handler: removeModule,
    },
    {
      method: 'post',
      path: '/api/teaching/modules/:moduleId/lessons',
      summary: 'Ajouter une leçon à un module',
      tags: [TAG],
      auth: 'session',
      params: ModuleIdParams,
      body: TeachingLessonCreateSchema,
      handler: addLesson,
    },
    {
      method: 'patch',
      path: '/api/teaching/lessons/:lessonId',
      summary: 'Modifier une leçon : titre, ordre, état, contenu',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      body: TeachingLessonPatchSchema,
      handler: patchLesson,
    },
    {
      method: 'delete',
      path: '/api/teaching/lessons/:lessonId',
      summary: 'Supprimer une leçon',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      handler: removeLesson,
    },
    {
      method: 'post',
      path: '/api/teaching/lessons/:lessonId/video',
      summary: 'Verser la vidéo MP4 d’une leçon (chiffrée au repos)',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.video)],
      handler: attachVideo,
    },
    {
      method: 'post',
      path: '/api/teaching/lessons/:lessonId/video-from-media',
      summary: 'Rattacher à la leçon une vidéo déjà téléversée en direct',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      body: LessonMediaFromExistingSchema,
      handler: attachVideoFromExisting,
    },
    {
      method: 'post',
      path: '/api/teaching/lessons/:lessonId/document',
      summary: 'Verser le document PDF d’une leçon (chiffré au repos)',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.lessonDocument)],
      handler: attachDocument,
    },
    {
      method: 'post',
      path: '/api/teaching/lessons/:lessonId/document-from-media',
      summary: 'Rattacher à la leçon un document déjà téléversé en direct',
      tags: [TAG],
      auth: 'session',
      params: LessonIdParams,
      body: LessonMediaFromExistingSchema,
      handler: attachDocumentFromExisting,
    },
    {
      method: 'post',
      path: '/api/teaching/programs/:programId/scorm',
      summary: 'Verser un colis SCORM 1.2/2004 (zip, manifeste vérifié)',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.scormPackage)],
      handler: uploadScorm,
    },
    {
      method: 'delete',
      path: '/api/teaching/scorm/:packageId',
      summary: 'Retirer un colis SCORM non attaché',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      handler: removeScorm,
    },
    {
      method: 'get',
      path: '/api/teaching/scorm/:packageId/attempts',
      summary: 'Suivi des essais d’un colis SCORM',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      handler: scormAttempts,
    },
    {
      method: 'get',
      path: '/api/teaching/scorm/:packageId/attempts.csv',
      summary: 'Exporter le suivi des essais SCORM (CSV)',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      handler: exportAttempts,
    },
    {
      method: 'get',
      path: '/api/teaching/programs/:programId/webinars',
      summary: 'Webinaires de la formation, tels que l’équipe les voit',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      handler: listWebinars,
    },
    {
      method: 'post',
      path: '/api/teaching/programs/:programId/webinars',
      summary: 'Planifier un webinaire',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      body: WebinarCreateSchema,
      handler: addWebinar,
    },
    {
      method: 'patch',
      path: '/api/teaching/webinars/:webinarId',
      summary: 'Modifier un webinaire : horaire, lien, état',
      tags: [TAG],
      auth: 'session',
      params: WebinarIdParams,
      body: WebinarPatchSchema,
      handler: patchWebinar,
    },
    {
      method: 'delete',
      path: '/api/teaching/webinars/:webinarId',
      summary: 'Supprimer un webinaire planifié',
      tags: [TAG],
      auth: 'session',
      params: WebinarIdParams,
      handler: removeWebinar,
    },
    {
      method: 'post',
      path: '/api/teaching/webinars/:webinarId/recording',
      summary: 'Déposer l’enregistrement MP4 d’un webinaire',
      tags: [TAG],
      auth: 'session',
      params: WebinarIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.video)],
      handler: attachRecordingMedia,
    },
    {
      method: 'get',
      path: '/api/teaching/programs/:programId/conversations',
      summary: 'Messageries des étudiants de la formation',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      handler: listConversations,
    },
    {
      method: 'get',
      path: '/api/teaching/programs/:programId/conversations/:studentId',
      summary: 'Lire le fil d’un étudiant',
      tags: [TAG],
      auth: 'session',
      params: StudentIdParams.merge(ProgramIdParams),
      handler: readThread,
    },
    {
      method: 'post',
      path: '/api/teaching/programs/:programId/conversations/:studentId',
      summary: 'Répondre à un étudiant',
      tags: [TAG],
      auth: 'session',
      params: StudentIdParams.merge(ProgramIdParams),
      body: MessageSendSchema,
      handler: reply,
    },
  ];
}

export function mountTeachingRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, teachingRouteSpecs(), records);
}
