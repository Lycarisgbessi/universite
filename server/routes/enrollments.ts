import type { Request, Response, Router } from 'express';
import { requirePermission } from '../auth/middleware.ts';
import type { EnrollmentDto } from '../../shared/api/enrollments.ts';
import { findProgram } from '../db/repositories/programs.ts';
import * as enrollmentRepo from '../db/repositories/enrollments.ts';
import { getSettings } from '../db/settings.ts';
import { notFound } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import {
  AdminEnrollmentQuerySchema,
  AuditStartSchema,
  EnrollmentBlockSchema,
  type AdminEnrollmentQuery,
  type AuditStartInput,
  type EnrollmentBlockInput,
} from '../schemas/enrollments.ts';
import { setManualEnrollmentBlock, startAuditEnrollment, toEnrollmentDtos } from '../services/enrollments.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

/** Ouvre la voie d'audit libre d'une formation : aucun frais, durée fixée par la formation. */
const startAudit: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<AuditStartInput>(req, 'body');
  const program = await findProgram(ctx.db, programId);
  // Une formation non publiée n'existe pas pour le public.
  if (!program || !program.is_published) throw notFound('Formation introuvable.');
  const row = await startAuditEnrollment(ctx.db, ctx.userId, program);
  const [enrollment] = await toEnrollmentDtos(ctx.db, ctx.userId, [row], await getSettings(ctx.db));
  res.status(201).json({ enrollment });
};

const listMyEnrollments: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await enrollmentRepo.listEnrollments(ctx.db, ctx.userId);
  res.json({ enrollments: await toEnrollmentDtos(ctx.db, ctx.userId, rows, await getSettings(ctx.db)) });
};

type AdminEnrollmentDto = EnrollmentDto & { userId: number; studentName: string; studentEmail: string };

const listForAdmin: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<AdminEnrollmentQuery>(req, 'query');
  const settings = await getSettings(ctx.db);
  const rows = await enrollmentRepo.searchEnrollments(ctx.db, {
    programId: query.programId,
    status: query.status,
    search: query.q,
  });
  const byUser = new Map<number, enrollmentRepo.EnrollmentRow[]>();
  for (const row of rows) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  const byEnrollment = new Map<number, EnrollmentDto>();
  for (const [userId, userRows] of byUser) {
    for (const enrollment of await toEnrollmentDtos(ctx.db, userId, userRows, settings)) {
      byEnrollment.set(enrollment.id, enrollment);
    }
  }
  res.json({
    enrollments: rows.map((row): AdminEnrollmentDto => ({
      ...byEnrollment.get(row.id)!,
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
    })),
  });
};

/** Suspension manuelle par le service financier, ou levée de cette suspension. */
const setBlock: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<EnrollmentBlockInput>(req, 'body');
  const result = await setManualEnrollmentBlock(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  res.json({
    enrollmentId: result.enrollment.id,
    status: result.enrollment.status,
    blockedReason: result.enrollment.blocked_reason,
    stillBlocked: result.stillBlocked,
  });
};

export function enrollmentRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/enrollments/audit',
      summary: 'Ouvrir la voie d’audit libre d’une formation',
      tags: ['Espace personnel'],
      auth: 'session',
      body: AuditStartSchema,
      handler: startAudit,
    },
    {
      method: 'get',
      path: '/api/me/enrollments',
      summary: 'Mes inscriptions, leur progression et mes échéances',
      tags: ['Espace personnel'],
      auth: 'session',
      handler: listMyEnrollments,
    },
    {
      method: 'get',
      path: '/api/admin/enrollments',
      summary: 'Inscriptions (administration et service financier)',
      tags: ['Administration'],
      auth: 'session',
      // Lire : direction pédagogique ; suspendre : service financier. La liste sert aux deux.
      guard: requirePermission('enrollments:block', 'students:read_all'),
      query: AdminEnrollmentQuerySchema,
      handler: listForAdmin,
    },
    {
      method: 'post',
      path: '/api/admin/enrollments/:id/block',
      summary: 'Suspendre l’accès d’une inscription, ou lever la suspension manuelle',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'enrollments:block',
      params: IdParams,
      body: EnrollmentBlockSchema,
      handler: setBlock,
    },
  ];
}

export function mountEnrollmentRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, enrollmentRouteSpecs(), records);
}
