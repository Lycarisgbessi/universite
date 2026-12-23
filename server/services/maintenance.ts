import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { logSecurityEvent } from './security-log.ts';

/**
 * Entretien automatique de la plateforme : blocage des accès impayés au-delà du délai de
 * grâce, expiration des commandes échues, purge des journaux, codes et messages terminés.
 */

const formatDueDate = (value: Date): string =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Conakry' }).format(value);

/** Bloque les inscriptions dont une échéance impayée dépasse le délai de grâce. */
export async function autoBlockLateEnrollments(db: Db, settings: Settings, now: Date = new Date()): Promise<number> {
  const rows = await db.many<{
    id: number;
    user_id: number;
    email: string;
    first_name: string;
    due_at: Date;
    label: string;
    program_title: string;
  }>(
    `SELECT DISTINCT ON (e.id) e.id, e.user_id, u.email, u.first_name, i.due_at, i.label, p.title AS program_title
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     JOIN installments i ON i.enrollment_id = e.id
     WHERE e.status = 'active'
       AND e.payment_plan = 'installments'
       AND i.status = 'pending'
       AND i.due_at < $1
       AND u.anonymized_at IS NULL AND u.is_active
     ORDER BY e.id, i.due_at ASC`,
    [new Date(now.getTime() - settings.installmentGraceDays * 86_400_000)],
  );
  let blocked = 0;
  for (const row of rows) {
    await db.tx(async (tx) => {
      const locked = await tx.one<{ status: string; blocked_reason: string | null }>(
        'SELECT status, blocked_reason FROM enrollments WHERE id = $1 FOR UPDATE',
        [row.id],
      );
      if (!locked || locked.status !== 'active') return;
      await tx.execute(
        `UPDATE enrollments SET status = 'blocked_payment', blocked_reason = 'late_installment', updated_at = now()
         WHERE id = $1`,
        [row.id],
      );
      await logSecurityEvent(tx, {
        userId: row.user_id,
        eventType: 'enrollment_auto_blocked',
        severity: 'warning',
        details: `Accès suspendu : échéance « ${row.label} » impayée au-delà du délai de grâce (${settings.installmentGraceDays} jours).`,
      });
      const content = renderEmail({
        title: 'Votre accès à la formation est suspendu',
        greetingName: row.first_name,
        intro: `Une échéance de votre scolarité (« ${row.label} », due le ${formatDueDate(row.due_at)}) est restée impayée au-delà du délai de grâce de ${settings.installmentGraceDays} jours : l'accès au cours de « ${row.program_title} » est suspendu.`,
        details: [
          { label: 'Formation', value: row.program_title },
          { label: 'Échéance impayée', value: row.label },
          { label: 'Due le', value: formatDueDate(row.due_at) },
        ],
        paragraphs: ['Dès le paiement enregistré, l’accès est rétabli automatiquement, avec la progression conservée.'],
        buttonLabel: 'Régulariser mon échéance',
        buttonUrl: '/espace-personnel/paiements',
        note: `La scolarité peut vous renseigner : ${settings.contactEmail}.`,
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: 'notification',
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody,
      });
      blocked += 1;
    });
  }
  return blocked;
}

/** Expire les commandes jamais réglées dans leur durée de validité. */
export async function expireStaleOrders(db: Db, now: Date = new Date()): Promise<number> {
  const result = await db.execute(
    `UPDATE payment_orders SET status = 'expired', updated_at = now()
     WHERE status IN ('pending', 'processing', 'awaiting_transfer') AND expires_at < $1`,
    [now],
  );
  return result.rowCount ?? 0;
}

/** Purge des données arrivées à terme : journaux au-delà de la rétention, codes périmés, messages clos. */
export async function purgeExpiredData(
  db: Db,
  settings: Settings,
  now: Date = new Date(),
): Promise<{ logs: number; otp: number; jobs: number; emails: number; rateLimits: number }> {
  const logs = await db
    .execute(
      `DELETE FROM security_logs WHERE created_at < $1
       AND created_at < ($1::timestamptz - ($2::int * interval '1 month'))`,
      [now, settings.logRetentionMonths],
    )
    .then((r) => r.rowCount ?? 0)
    .then(
      async (count) =>
        count +
        (await db
          .execute(
            "DELETE FROM audit_logs WHERE created_at < $1 AND created_at < now() - ($2::int * interval '1 month')",
            [now, settings.logRetentionMonths],
          )
          .then((r) => r.rowCount ?? 0)),
    );
  const otp = await db
    .execute("DELETE FROM otp_codes WHERE expires_at < ($1::timestamptz - interval '2 days')", [now])
    .then((r) => r.rowCount ?? 0);
  const jobs = await db
    .execute("DELETE FROM jobs WHERE status IN ('done', 'failed') AND created_at < $1 - interval '30 days'", [now])
    .then((r) => r.rowCount ?? 0);
  const emails = await db
    .execute(
      `DELETE FROM email_jobs WHERE status IN ('sent', 'failed', 'cancelled', 'bounced', 'suppressed')
       AND created_at < $1 - interval '90 days'`,
      [now],
    )
    .then((r) => r.rowCount ?? 0);
  const { purgeRateLimits } = await import('../auth/rate-limit.ts');
  const rateLimits = await purgeRateLimits(db);
  // Téléversements directs jamais confirmés (jeton expiré, envoi abandonné) : jetons morts.
  await db.execute("DELETE FROM pending_uploads WHERE created_at < $1 - interval '2 days'", [now]);
  return { logs, otp, jobs, emails, rateLimits };
}
