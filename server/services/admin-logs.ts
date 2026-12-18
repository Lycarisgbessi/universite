import type {
  AuditLogEntryDto,
  AuditLogPageDto,
  EmailJobDto,
  EmailJobPageDto,
  EmailJobStatusDto,
  EmailRetryOutcomeDto,
  SecurityLogEntryDto,
  SecurityLogPageDto,
} from '../../shared/api/admin.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Db } from '../db/client.ts';
import * as logs from '../db/repositories/logs.ts';
import type {
  AuditLogFilter,
  AuditLogRow,
  EmailJobFilter,
  EmailJobRow,
  SecurityLogFilter,
  SecurityLogRow,
} from '../db/repositories/logs.ts';
import { decodeEmailBody, kickEmailWorker } from '../email/queue.ts';
import { SECRET_TEMPLATES } from '../email/templates.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import { displayName } from '../lib/serializers.ts';
import { logAudit } from './audit-log.ts';
import type { AdminActor } from './admin-users.ts';
import type { RoomViewer } from './room.ts';

/**
 * Journaux du back-office : actions d'administration, événements de sécurité, file d'envoi
 * des e-mails. Lecture seule, sauf une exception : un envoi échoué ou annulé peut repartir.
 */

const isoOrNull = (value: Date | null): string | null => (value ? value.toISOString() : null);

const personOf = (row: {
  id: number;
  first_name: string | null;
  last_name: string | null;
  anonymized_at: Date | null;
}): { id: number; name: string } => ({
  id: row.id,
  name: displayName({
    first_name: row.first_name ?? '',
    last_name: row.last_name ?? '',
    anonymized_at: row.anonymized_at,
  }),
});

function auditEntryOf(row: AuditLogRow): AuditLogEntryDto {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    actor:
      row.actor_id === null
        ? null
        : personOf({
            id: row.actor_id,
            first_name: row.actor_first_name,
            last_name: row.actor_last_name,
            anonymized_at: row.actor_anonymized_at,
          }),
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details_json,
    ip: row.ip_address,
  };
}

export async function auditLogs(db: Db, viewer: RoomViewer, filter: AuditLogFilter): Promise<AuditLogPageDto> {
  if (!hasPermission(viewer.role, 'audit:read')) throw forbidden();
  const rows = await logs.searchAuditLogs(db, filter);
  return { entries: rows.map(auditEntryOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}

function securityEntryOf(row: SecurityLogRow): SecurityLogEntryDto {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    user:
      row.user_id === null
        ? null
        : personOf({
            id: row.user_id,
            first_name: row.user_first_name,
            last_name: row.user_last_name,
            anonymized_at: row.user_anonymized_at,
          }),
    email: row.email,
    eventType: row.event_type,
    severity: row.severity,
    ip: row.ip_address,
    device: row.device_info,
    details: row.details,
    requestId: row.request_id,
  };
}

export async function securityLogs(db: Db, viewer: RoomViewer, filter: SecurityLogFilter): Promise<SecurityLogPageDto> {
  if (!hasPermission(viewer.role, 'logs:security:read')) throw forbidden();
  const rows = await logs.searchSecurityLogs(db, filter);
  return { entries: rows.map(securityEntryOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}

function emailJobOf(row: EmailJobRow): EmailJobDto {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    templateKey: row.template_key,
    subject: row.subject,
    // Un message porteur d'un code ne livre jamais son corps, tant que le code peut servir ;
    // les autres corps sont déchiffrés, sauf s'ils ont été retirés après envoi ou échec.
    textBody:
      row.text_body === null || (SECRET_TEMPLATES as ReadonlySet<string>).has(row.template_key)
        ? null
        : decodeEmailBody(row.text_body),
    status: row.status as EmailJobStatusDto,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: isoOrNull(row.next_attempt_at),
    sentAt: isoOrNull(row.sent_at),
    error: row.error,
  };
}

export async function emailJobs(db: Db, viewer: RoomViewer, filter: EmailJobFilter): Promise<EmailJobPageDto> {
  if (!hasPermission(viewer.role, 'logs:email:read')) throw forbidden();
  const rows = await logs.searchEmailJobs(db, filter);
  return { jobs: rows.map(emailJobOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}

/** Remet un message échoué ou annulé dans la file ; les autres états n'appellent aucune relance. */
export async function retryEmailJob(db: Db, actor: AdminActor, jobId: number): Promise<EmailRetryOutcomeDto> {
  if (!hasPermission(actor.role, 'logs:email:read')) throw forbidden();
  const requeued = await db.tx(async (tx) => {
    const row = await logs.findEmailJob(tx, jobId);
    if (!row) throw notFound('Message introuvable.');
    if (row.status === 'sent') throw conflict('Ce message a été envoyé : rien à relancer.');
    if (row.status === 'queued' || row.status === 'sending') {
      throw conflict('Ce message attend déjà son envoi : rien à relancer.');
    }
    const updated = await logs.requeueEmailJob(tx, jobId);
    if (!updated) throw new Error(`Message ${jobId} non remis en file.`);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'email_job_retried',
      targetType: 'email_job',
      targetId: jobId,
      details: { previousStatus: row.status, previousError: row.error },
      ip: actor.ip,
    });
    return updated;
  });
  // La remise en file est engagée : le worker peut partir.
  kickEmailWorker();
  const fresh = await logs.findEmailJobRow(db, jobId);
  if (!fresh) throw new Error(`Message ${jobId} introuvable après relance.`);
  return { job: emailJobOf(fresh), requeued: requeued.status === 'queued' };
}
