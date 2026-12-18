import type { Request, Response, Router } from 'express';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import {
  AuditLogQuerySchema,
  EmailJobParams,
  EmailJobQuerySchema,
  SecurityLogQuerySchema,
  type AuditLogQuery,
  type EmailJobQuery,
  type SecurityLogQuery,
} from '../schemas/admin-logs.ts';
import { auditLogs, emailJobs, retryEmailJob, securityLogs } from '../services/admin-logs.ts';
import type { AdminActor } from '../services/admin-users.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Administration — Journaux';

const actorOf = (req: Request, res: Response): AdminActor => {
  const ctx = requestContext(req, res);
  return { id: ctx.user.id, role: ctx.user.role, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId };
};

const listAudit: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<AuditLogQuery>(req, 'query');
  res.json(
    await auditLogs(ctx.db, ctx.user, {
      action: query.action,
      actorId: query.actorId,
      targetType: query.targetType,
      targetId: query.targetId,
      search: query.search,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page,
    }),
  );
};

const listSecurity: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<SecurityLogQuery>(req, 'query');
  res.json(
    await securityLogs(ctx.db, ctx.user, {
      eventType: query.eventType,
      userId: query.userId,
      severity: query.severity,
      search: query.search,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page,
    }),
  );
};

const listEmails: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<EmailJobQuery>(req, 'query');
  res.json(
    await emailJobs(ctx.db, ctx.user, {
      status: query.status,
      templateKey: query.templateKey,
      recipient: query.recipient,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page,
    }),
  );
};

const retryEmail: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { jobId } = validated<{ jobId: number }>(req, 'params');
  res.json(await retryEmailJob(ctx.db, actorOf(req, res), jobId));
};

export function adminLogRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/admin/audit-logs',
      summary: 'Journal des actions d’administration',
      tags: [TAG],
      auth: 'permission',
      permission: 'audit:read',
      query: AuditLogQuerySchema,
      handler: listAudit,
    },
    {
      method: 'get',
      path: '/api/admin/security-logs',
      summary: 'Journal des événements de sécurité',
      tags: [TAG],
      auth: 'permission',
      permission: 'logs:security:read',
      query: SecurityLogQuerySchema,
      handler: listSecurity,
    },
    {
      method: 'get',
      path: '/api/admin/email-jobs',
      summary: 'File d’envoi des e-mails : état de chaque message',
      tags: [TAG],
      auth: 'permission',
      permission: 'logs:email:read',
      query: EmailJobQuerySchema,
      handler: listEmails,
    },
    {
      method: 'post',
      path: '/api/admin/email-jobs/:jobId/retry',
      summary: 'Relancer l’envoi d’un message échoué ou annulé',
      tags: [TAG],
      auth: 'permission',
      permission: 'logs:email:read',
      params: EmailJobParams,
      handler: retryEmail,
    },
  ];
}

export function mountAdminLogRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, adminLogRouteSpecs(), records);
}
