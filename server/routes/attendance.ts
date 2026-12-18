import type { Request, Response, Router } from 'express';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import { notFound, tooManyRequests } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams, PageQuery } from '../http/validate.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import {
  AttendanceConsentSchema,
  AttendanceStudentQuerySchema,
  ProgramIdQuery,
  type AttendanceConsentInput,
  type AttendanceStudentQuery,
} from '../schemas/attendance.ts';
import { recordAttendanceConsent } from '../services/attendance-consent.ts';
import {
  enrollmentAttendanceSessions,
  myAttendance,
  programAttendanceReport,
  readChallengeCapture,
  sessionDetail,
} from '../services/attendance-report.ts';
import { logSecurityEvent } from '../services/security-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const CONSENT_CHANGES_PER_HOUR = 20;

/** Accord ou retrait du contrôle d'assiduité par webcam : daté, localisé, rattaché à la version du texte. */
const consent: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated<AttendanceConsentInput>(req, 'body');
  const limit = await consumeRateLimit(ctx.db, `attendance-consent:${ctx.userId}`, CONSENT_CHANGES_PER_HOUR, 3_600_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de modifications rapprochées. Réessayez plus tard.', limit.retryAfterSeconds);
  }
  res
    .status(201)
    .json(
      await recordAttendanceConsent(ctx.db, { id: ctx.userId, ip: ctx.ip, userAgent: ctx.userAgent }, input.accepted),
    );
};

const ownAttendance: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'query');
  res.json(await myAttendance(ctx.db, ctx.user, programId));
};

/** Détail d'une séance : même lecture pour son auteur et pour l'équipe, droit d'accès distinct. */
function sessionHandler(scope: 'staff' | 'owner'): Handler {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const { id } = validated<{ id: number }>(req, 'params');
    res.json(await sessionDetail(ctx.db, ctx.user, id, scope));
  };
}

/**
 * Image de contrôle. Donnée personnelle sensible : chaque ouverture est tracée, qu'elle vienne
 * de l'équipe ou de l'intéressé.
 */
function captureHandler(scope: 'staff' | 'owner'): Handler {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const { id } = validated<{ id: number }>(req, 'params');
    const file = await readChallengeCapture(ctx.db, ctx.user, id, scope);
    if (!file) throw notFound('Image de contrôle introuvable.');
    await logSecurityEvent(ctx.db, {
      userId: ctx.userId,
      eventType: 'attendance_capture_opened',
      details: `Image du contrôle de présence ${id} ouverte.`,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
    sendStoredFile(res, { buffer: file.buffer, mime: file.record.mime, fileName: 'controle.jpg' }, 'inline');
  };
}

const programStudents: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const query = validated<AttendanceStudentQuery>(req, 'query');
  res.json(await programAttendanceReport(ctx.db, ctx.user, programId, query));
};

const enrollmentSessions: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const query = validated<{ page: number; limit: number }>(req, 'query');
  res.json(await enrollmentAttendanceSessions(ctx.db, ctx.user, id, query));
};

export function attendanceRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/me/attendance-consent',
      summary: 'Donner ou retirer son accord au contrôle d’assiduité par webcam',
      tags: ['Assiduité'],
      auth: 'session',
      body: AttendanceConsentSchema,
      handler: consent,
    },
    {
      method: 'get',
      path: '/api/me/attendance',
      summary: 'Son propre suivi d’assiduité dans une formation',
      tags: ['Assiduité'],
      auth: 'session',
      query: ProgramIdQuery,
      handler: ownAttendance,
    },
    {
      method: 'get',
      path: '/api/me/attendance/sessions/:id',
      summary: 'Détail de l’une de ses séances de suivi',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      handler: sessionHandler('owner'),
    },
    {
      method: 'get',
      path: '/api/me/attendance/challenges/:id/capture',
      summary: 'Image de l’un de ses contrôles de présence',
      tags: ['Assiduité'],
      auth: 'session',
      params: IdParams,
      handler: captureHandler('owner'),
    },
    {
      method: 'get',
      path: '/api/attendance/programs/:programId/students',
      summary: 'Rapport d’assiduité d’une formation, étudiant par étudiant',
      tags: ['Assiduité'],
      auth: 'permission',
      permission: 'attendance:read_own',
      params: ProgramIdQuery,
      query: AttendanceStudentQuerySchema,
      handler: programStudents,
    },
    {
      method: 'get',
      path: '/api/attendance/enrollments/:id/sessions',
      summary: 'Séances de suivi d’un inscrit dans une formation',
      tags: ['Assiduité'],
      auth: 'permission',
      permission: 'attendance:read_own',
      params: IdParams,
      query: PageQuery,
      handler: enrollmentSessions,
    },
    {
      method: 'get',
      path: '/api/attendance/sessions/:id',
      summary: 'Détail d’une séance de suivi : chronologie et contrôles de présence',
      tags: ['Assiduité'],
      auth: 'permission',
      permission: 'attendance:read_own',
      params: IdParams,
      handler: sessionHandler('staff'),
    },
    {
      method: 'get',
      path: '/api/attendance/challenges/:id/capture',
      summary: 'Image d’un contrôle de présence',
      tags: ['Assiduité'],
      auth: 'permission',
      permission: 'attendance:read_own',
      params: IdParams,
      handler: captureHandler('staff'),
    },
  ];
}

export function mountAttendanceRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, attendanceRouteSpecs(), records);
}
