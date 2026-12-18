import type { Request, Response, Router } from 'express';
import { requirePermission } from '../auth/middleware.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { displayName } from '../lib/serializers.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import { toCsv } from '../lib/csv.ts';
import { renderDashboardPdf } from '../lib/dashboard-pdf.ts';
import { getSettings } from '../db/settings.ts';
import { dashboard, enrollmentExportRows, paymentExportRows } from '../services/admin-dashboard.ts';
import { logAudit } from '../services/audit-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Administration — Tableau de bord et exports';

/** Le tableau de bord mêle revenus, inscriptions et assiduité : le droit d'en voir un suffit. */
const DASHBOARD_RIGHTS = ['finance:read', 'students:read_all', 'attendance:read_all'] as const;

const show: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await dashboard(ctx.db, ctx.user));
};

const dashboardPdf: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const view = await dashboard(ctx.db, ctx.user);
  const buffer = await renderDashboardPdf({
    dashboard: view,
    viewerName: displayName({ first_name: ctx.user.firstName, last_name: ctx.user.lastName }),
    settings: await getSettings(ctx.db),
  });
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: 'dashboard_pdf_exported',
    targetType: 'dashboard',
    targetId: 'app',
    ip: ctx.ip,
  });
  sendStoredFile(
    res,
    { buffer, mime: 'application/pdf', fileName: `tableau-de-bord-${view.generatedAt.slice(0, 10)}.pdf` },
    'attachment',
  );
};

const paymentsCsv: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await paymentExportRows(ctx.db, ctx.user);
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: 'payments_csv_exported',
    targetType: 'payments',
    targetId: `${rows.length}`,
    ip: ctx.ip,
  });
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          [
            'Numéro de reçu',
            'Reçu le',
            'Objet',
            'Moyen',
            'Prestataire',
            'Montant (GNF)',
            'État',
            'Compte du payeur',
            'Code formation',
            'Formation',
            'Étudiant',
            'Adresse e-mail',
          ],
          rows.map((row) => [
            row.receiptNumber,
            row.receivedAt,
            row.purpose,
            row.method,
            row.provider,
            row.amountGnf,
            row.status,
            row.payerAccount,
            row.programCode,
            row.programTitle,
            row.studentName,
            row.studentEmail,
          ]),
        ),
        'utf8',
      ),
      mime: 'text/csv; charset=utf-8',
      fileName: 'encaissements.csv',
    },
    'attachment',
  );
};

const enrollmentsCsv: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await enrollmentExportRows(ctx.db, ctx.user);
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: 'enrollments_csv_exported',
    targetType: 'enrollments',
    targetId: `${rows.length}`,
    ip: ctx.ip,
  });
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          [
            'N° inscription',
            'Créée le',
            'État',
            'Voie',
            'Échéancier',
            'Progression (%)',
            'Temps suivi (s)',
            'Temps vérifié (s)',
            'Motif de suspension',
            'Code formation',
            'Formation',
            'Étudiant',
            'Adresse e-mail',
          ],
          rows.map((row) => [
            row.enrollmentId,
            row.createdAt,
            row.status,
            row.track,
            row.paymentPlan,
            row.progressPercent,
            row.watchedSeconds,
            row.verifiedSeconds,
            row.blockedReason,
            row.programCode,
            row.programTitle,
            row.studentName,
            row.studentEmail,
          ]),
        ),
        'utf8',
      ),
      mime: 'text/csv; charset=utf-8',
      fileName: 'inscriptions.csv',
    },
    'attachment',
  );
};

export function adminDashboardRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/admin/dashboard',
      summary: 'Tableau de bord : revenus, inscriptions, assiduité, activité (temps réel)',
      tags: [TAG],
      auth: 'session',
      guard: requirePermission(...DASHBOARD_RIGHTS),
      handler: show,
    },
    {
      method: 'get',
      path: '/api/admin/dashboard.pdf',
      summary: 'Synthèse du tableau de bord au format PDF',
      tags: [TAG],
      auth: 'session',
      guard: requirePermission(...DASHBOARD_RIGHTS),
      handler: dashboardPdf,
    },
    {
      method: 'get',
      path: '/api/admin/exports/payments.csv',
      summary: 'Export comptable des encaissements (CSV)',
      tags: [TAG],
      auth: 'permission',
      permission: 'finance:export',
      handler: paymentsCsv,
    },
    {
      method: 'get',
      path: '/api/admin/exports/enrollments.csv',
      summary: 'Export des inscriptions et de leur suivi (CSV)',
      tags: [TAG],
      auth: 'permission',
      permission: 'students:read_all',
      handler: enrollmentsCsv,
    },
  ];
}

export function mountAdminDashboardRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, adminDashboardRouteSpecs(), records);
}
