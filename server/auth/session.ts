import { randomToken, sha256Hex } from '../lib/ids.ts';
import { hashToken } from '../crypto/tokens.ts';
import { getSettings } from '../db/settings.ts';
import type { Db } from '../db/client.ts';
import type { AcademicStatus, Role } from '../../shared/roles.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { logSecurityEvent } from '../services/security-log.ts';

export interface SessionMeta {
  ip: string;
  userAgent: string;
  acceptLanguage: string;
}

export interface SessionRow {
  id: number;
  csrf_token: string;
  expires_at: Date;
  absolute_expires_at: Date;
  last_active_at: Date;
  fingerprint: string;
  ip_address: string;
  revoked_at: Date | null;
}

export interface UserRow {
  id: number;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  role: Role;
  academic_status: AcademicStatus;
  email_verified: boolean;
  is_active: boolean;
  anonymized_at: Date | null;
}

interface JoinedRow extends SessionRow, Omit<UserRow, 'id'> {
  session_id: number;
  user_id: number;
}

const USER_COLUMNS = `u.id AS user_id, u.first_name, u.last_name, u.phone, u.email, u.role, u.academic_status,
  u.email_verified, u.is_active, u.anonymized_at`;

const SESSION_COLUMNS = `s.id AS session_id, s.csrf_token, s.expires_at, s.absolute_expires_at, s.last_active_at,
  s.fingerprint, s.ip_address, s.revoked_at`;

const SLIDE_THRESHOLD_MS = 60_000;

export function deviceLabel(userAgent: string): string {
  if (/iPad|Tablet|Silk/i.test(userAgent)) return 'Tablette';
  if (/Mobile|Android|iPhone|iPod/i.test(userAgent)) return 'Téléphone mobile';
  return 'Ordinateur';
}

/** Empreinte de l'environnement de navigation (navigateur + langues acceptées). */
export function deviceFingerprint(meta: SessionMeta): string {
  return sha256Hex(`${meta.userAgent}|${meta.acceptLanguage}`);
}

function toAuthUser(row: JoinedRow): Express.AuthUser {
  return {
    id: row.user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    academicStatus: row.academic_status,
    emailVerified: row.email_verified,
    sessionId: row.session_id,
    csrfToken: row.csrf_token,
  };
}

export interface CreatedSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  /** Nombre de sessions plus anciennes fermées pour respecter la limite d'appareils. */
  evictedSessions: number;
}

export async function listActiveSessions(
  db: Db,
  userId: number,
): Promise<Array<SessionRow & { device_label: string; user_agent: string; created_at: Date }>> {
  return db.many(
    `SELECT id, csrf_token, expires_at, absolute_expires_at, last_active_at, fingerprint, ip_address, revoked_at,
            device_label, user_agent, created_at
     FROM sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY last_active_at DESC, id DESC`,
    [userId],
  );
}

/** Contexte de la requête qui ouvre la session, pour la traçabilité des fermetures. */
export interface SessionContext {
  ip: string;
  userAgent: string;
  requestId?: string;
}

/**
 * Ouvre une session. Si l'utilisateur dépasse le nombre d'appareils autorisé,
 * les sessions les plus anciennes sont fermées et il en est averti par e-mail.
 */
export async function createSession(
  db: Db,
  userId: number,
  meta: SessionMeta,
  context?: SessionContext,
): Promise<CreatedSession> {
  const settings = await getSettings(db);
  const now = Date.now();
  const expiresAt = new Date(now + settings.sessionIdleMinutes * 60_000);
  const absoluteExpiresAt = new Date(now + settings.sessionMaxHours * 3_600_000);
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const fingerprint = deviceFingerprint(meta);

  // Tri déterminant : en cas d'horodatage identique, la session la plus récente (id le plus grand) est gardée.
  const evicted = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = 'device_limit'
     WHERE user_id = $1 AND revoked_at IS NULL AND id NOT IN (
       SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY last_active_at DESC, id DESC LIMIT $2
     )`,
    [userId, Math.max(0, settings.sessionMaxActive - 1)],
  );

  await db.execute(
    `INSERT INTO sessions
       (user_id, token_hash, csrf_token, device_label, ip_address, user_agent, fingerprint,
        last_active_at, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9)`,
    [
      userId,
      hashToken(token),
      csrfToken,
      deviceLabel(meta.userAgent),
      meta.ip,
      meta.userAgent.slice(0, 200),
      fingerprint,
      expiresAt,
      absoluteExpiresAt,
    ],
  );

  if ((evicted.rowCount ?? 0) > 0) {
    await notifyEvictedSessions(db, userId, meta, context, evicted.rowCount ?? 0);
  }

  return { token, csrfToken, expiresAt, absoluteExpiresAt, evictedSessions: evicted.rowCount ?? 0 };
}

async function notifyEvictedSessions(
  db: Db,
  userId: number,
  meta: SessionMeta,
  context: SessionContext | undefined,
  count: number,
): Promise<void> {
  const owner = await db.one<{ first_name: string; email: string }>(
    'SELECT first_name, email FROM users WHERE id = $1',
    [userId],
  );
  if (!owner) return;

  const content = renderEmail({
    title: 'Nouvelle connexion à votre compte',
    greetingName: owner.first_name,
    intro: 'Votre compte vient d’être ouvert sur un nouvel appareil.',
    paragraphs: [
      'Le nombre d’appareils connectés simultanément est limité : la session la plus ancienne a été fermée pour laisser place à la nouvelle.',
    ],
    note: 'Si vous êtes à l’origine de cette connexion, aucune action n’est nécessaire. Sinon, modifiez immédiatement votre mot de passe.',
  });
  await enqueueEmail(db, {
    recipientEmail: owner.email,
    recipientName: owner.first_name,
    templateKey: 'session_revoked',
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody,
  });
  await logSecurityEvent(db, {
    userId,
    eventType: 'session_evicted_device_limit',
    severity: 'warning',
    ip: meta.ip,
    userAgent: meta.userAgent,
    details: `${count} session(s) fermée(s) : limite d’appareils atteinte.`,
    requestId: context?.requestId,
  });
}

export type AuthFailureReason = 'missing' | 'expired' | 'inactive' | 'fingerprint';

export type AuthOutcome =
  { user: Express.AuthUser; revokedOthers: boolean } | { user: null; reason: AuthFailureReason };

/**
 * Valide un jeton de session : révocation, expiration après inactivité, durée maximale,
 * compte actif, et cohérence de l'environnement de navigation (détection du partage de session).
 */
export async function authenticateSession(db: Db, token: string, meta: SessionMeta): Promise<AuthOutcome> {
  const row = await db.one<JoinedRow>(
    `SELECT ${SESSION_COLUMNS}, ${USER_COLUMNS}
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1`,
    [hashToken(token)],
  );
  if (!row || row.revoked_at) return { user: null, reason: 'expired' };

  const now = Date.now();
  if (now >= row.expires_at.getTime() || now >= row.absolute_expires_at.getTime()) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'expired' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id],
    );
    return { user: null, reason: 'expired' };
  }
  if (!row.is_active || row.anonymized_at) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'inactive' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id],
    );
    return { user: null, reason: 'inactive' };
  }

  const fingerprint = deviceFingerprint(meta);
  if (fingerprint !== row.fingerprint) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'fingerprint_changed' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id],
    );
    return { user: null, reason: 'fingerprint' };
  }

  // Glissement de l'expiration : rafraîchi au plus une fois par minute.
  if (now - row.last_active_at.getTime() >= SLIDE_THRESHOLD_MS) {
    const idle = row.expires_at.getTime() - row.last_active_at.getTime();
    const newExpiry = new Date(Math.min(now + idle, row.absolute_expires_at.getTime()));
    await db.execute('UPDATE sessions SET last_active_at = now(), expires_at = $2 WHERE id = $1', [
      row.session_id,
      newExpiry,
    ]);
  }

  return { user: toAuthUser(row), revokedOthers: false };
}

export async function revokeSession(
  db: Db,
  sessionId: number,
  reason: string,
  ownedByUserId?: number,
): Promise<boolean> {
  const result = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $3
     WHERE id = $1 AND revoked_at IS NULL AND ($2::bigint IS NULL OR user_id = $2)`,
    [sessionId, ownedByUserId ?? null, reason],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function revokeAllSessions(
  db: Db,
  userId: number,
  reason: string,
  exceptSessionId?: number,
): Promise<number> {
  const result = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $2
     WHERE user_id = $1 AND revoked_at IS NULL AND ($3::bigint IS NULL OR id <> $3)`,
    [userId, reason, exceptSessionId ?? null],
  );
  return result.rowCount ?? 0;
}
