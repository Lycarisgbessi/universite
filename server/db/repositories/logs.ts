import type { Db } from '../client.ts';
import { likePattern } from '../query-builder.ts';

/**
 * Journaux vus du back-office : actions d'administration (audit), événements de sécurité,
 * file d'envoi des e-mails. Les tables n'acceptent que des ajouts ; ici on ne lit que.
 */

export interface AuditLogRow {
  id: number;
  created_at: Date;
  actor_id: number | null;
  actor_first_name: string | null;
  actor_last_name: string | null;
  actor_anonymized_at: Date | null;
  action: string;
  target_type: string;
  target_id: string;
  details_json: unknown;
  ip_address: string;
  total: number;
}

export interface AuditLogFilter {
  action?: string;
  actorId?: number;
  targetType?: string;
  targetId?: string;
  search: string;
  since: Date | null;
  until: Date | null;
  limit: number;
  offset: number;
  /** Page de la demande, rendue telle quelle. */
  page: number;
}

const AUDIT_COLUMNS = `l.id, l.created_at, l.actor_id, u.first_name AS actor_first_name, u.last_name AS actor_last_name,
  u.anonymized_at AS actor_anonymized_at, l.action, l.target_type, l.target_id, l.details_json, l.ip_address`;

const AUDIT_FROM = `FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id`;

export function searchAuditLogs(db: Db, filter: AuditLogFilter): Promise<AuditLogRow[]> {
  return db.many<AuditLogRow>(
    `SELECT * FROM (
       SELECT ${AUDIT_COLUMNS}, COUNT(*) OVER () AS total
       ${AUDIT_FROM}
       WHERE ($1::text = '' OR lower(l.action) LIKE $1)
         AND ($2::bigint IS NULL OR l.actor_id = $2)
         AND ($3::text = '' OR (l.target_type = $3 AND ($4::text = '' OR l.target_id = $4)))
         AND ($5::text = '' OR lower(l.action) LIKE $5 OR lower(l.target_type) LIKE $5
              OR lower(u.first_name || ' ' || u.last_name) LIKE $5)
         AND ($6::timestamptz IS NULL OR l.created_at >= $6)
         AND ($7::timestamptz IS NULL OR l.created_at < $7)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $8 OFFSET $9`,
    [
      filter.action ? likePattern(filter.action) : '',
      filter.actorId ?? null,
      filter.targetType ?? '',
      filter.targetId ?? '',
      likePattern(filter.search),
      filter.since,
      filter.until,
      filter.limit,
      filter.offset,
    ],
  );
}

export interface SecurityLogRow {
  id: number;
  created_at: Date;
  user_id: number | null;
  user_first_name: string | null;
  user_last_name: string | null;
  user_anonymized_at: Date | null;
  email: string | null;
  event_type: string;
  severity: 'info' | 'warning' | 'critical';
  ip_address: string;
  device_info: string;
  details: string;
  request_id: string | null;
  total: number;
}

export interface SecurityLogFilter {
  eventType?: string;
  userId?: number;
  severity?: 'info' | 'warning' | 'critical';
  search: string;
  since: Date | null;
  until: Date | null;
  limit: number;
  offset: number;
  page: number;
}

const SECURITY_COLUMNS = `l.id, l.created_at, l.user_id, u.first_name AS user_first_name, u.last_name AS user_last_name,
  u.anonymized_at AS user_anonymized_at, l.email, l.event_type, l.severity, l.ip_address, l.device_info, l.details,
  l.request_id`;

export function searchSecurityLogs(db: Db, filter: SecurityLogFilter): Promise<SecurityLogRow[]> {
  return db.many<SecurityLogRow>(
    `SELECT * FROM (
       SELECT ${SECURITY_COLUMNS}, COUNT(*) OVER () AS total
       FROM security_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE ($1::text = '' OR l.event_type = $1)
         AND ($2::bigint IS NULL OR l.user_id = $2)
         AND ($3::text = '' OR l.severity = $3)
         AND ($4::text = '' OR lower(l.event_type) LIKE $4 OR lower(l.details) LIKE $4
              OR lower(l.email) LIKE $4 OR lower(u.first_name || ' ' || u.last_name) LIKE $4)
         AND ($5::timestamptz IS NULL OR l.created_at >= $5)
         AND ($6::timestamptz IS NULL OR l.created_at < $6)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $7 OFFSET $8`,
    [
      filter.eventType ?? '',
      filter.userId ?? null,
      filter.severity ?? '',
      likePattern(filter.search),
      filter.since,
      filter.until,
      filter.limit,
      filter.offset,
    ],
  );
}

export interface EmailJobRow {
  id: number;
  created_at: Date;
  recipient_email: string;
  recipient_name: string;
  template_key: string;
  subject: string;
  text_body: string | null;
  status: string;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date | null;
  sent_at: Date | null;
  error: string | null;
  total: number;
}

export interface EmailJobFilter {
  status?: string;
  templateKey?: string;
  recipient: string;
  since: Date | null;
  until: Date | null;
  limit: number;
  offset: number;
  page: number;
}

export function searchEmailJobs(db: Db, filter: EmailJobFilter): Promise<EmailJobRow[]> {
  return db.many<EmailJobRow>(
    `SELECT * FROM (
       SELECT l.id, l.created_at, l.recipient_email, l.recipient_name, l.template_key, l.subject, l.text_body,
              l.status, l.attempts, l.max_attempts, l.next_attempt_at, l.sent_at, l.error,
              COUNT(*) OVER () AS total
       FROM email_jobs l
       WHERE ($1::text = '' OR l.status = $1)
         AND ($2::text = '' OR l.template_key = $2)
         AND ($3::text = '' OR lower(l.recipient_email) LIKE $3 OR lower(l.recipient_name) LIKE $3
              OR lower(l.subject) LIKE $3)
         AND ($4::timestamptz IS NULL OR l.created_at >= $4)
         AND ($5::timestamptz IS NULL OR l.created_at < $5)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $6 OFFSET $7`,
    [
      filter.status ?? '',
      filter.templateKey ?? '',
      filter.recipient ? likePattern(filter.recipient) : '',
      filter.since,
      filter.until,
      filter.limit,
      filter.offset,
    ],
  );
}

export interface EmailJobUpdateRow {
  id: number;
  status: string;
  attempts: number;
  max_attempts: number;
  error: string | null;
  text_body: string | null;
}

/** Message remis en file pour une nouvelle tentative : à appeler dans une transaction. */
export function requeueEmailJob(tx: Db, id: number): Promise<EmailJobUpdateRow | null> {
  return tx.one<EmailJobUpdateRow>(
    `UPDATE email_jobs SET status = 'queued', attempts = 0, error = NULL, claimed_at = NULL, next_attempt_at = now()
     WHERE id = $1 AND status IN ('failed', 'cancelled') RETURNING id, status, attempts, max_attempts, error, text_body`,
    [id],
  );
}

export function findEmailJob(db: Db, id: number): Promise<EmailJobUpdateRow | null> {
  return db.one<EmailJobUpdateRow>(
    'SELECT id, status, attempts, max_attempts, error, text_body FROM email_jobs WHERE id = $1',
    [id],
  );
}

/** Message complet, tel que les listes le rendent. */
export function findEmailJobRow(db: Db, id: number): Promise<EmailJobRow | null> {
  return db.one<EmailJobRow>(
    `SELECT id, created_at, recipient_email, recipient_name, template_key, subject, text_body, status,
            attempts, max_attempts, next_attempt_at, sent_at, error, 1 AS total
     FROM email_jobs WHERE id = $1`,
    [id],
  );
}
