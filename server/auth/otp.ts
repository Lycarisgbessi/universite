import crypto from 'node:crypto';
import { canRequestOtp, isOtpExpired } from '../../shared/academicRules.ts';
import { getSecrets } from '../crypto/secrets.ts';
import { timingSafeEqualStrings } from '../crypto/tokens.ts';
import type { Db } from '../db/client.ts';
import { locked, unauthorized } from '../errors.ts';
import type { ApiError } from '../errors.ts';
import { invalidateActiveOtp, isAccountLocked, registerFailure } from './lockout.ts';
import {
  OTP_MAX_ATTEMPTS_PER_CODE,
  OTP_RATE_LIMIT_MAX,
  OTP_RATE_LIMIT_WINDOW_MS,
  OTP_TTL_MINUTES,
} from '../lib/constants.ts';
import { generateSixDigitOtp, randomToken } from '../lib/ids.ts';
import { enqueueEmail } from '../email/queue.ts';
import { buildOtpEmail } from '../email/templates.ts';

export type OtpPurpose = 'register' | 'login_2fa' | 'password_reset';

export interface OtpIssueSuccess {
  ok: true;
  /** Uniquement en mode démonstration : le code est affiché à l'écran. */
  demoCode?: string;
  expiresAt: Date;
}

export type OtpIssueResult = OtpIssueSuccess | { ok: false; retryAfterSeconds: number };

/** Profil en attente de validation, quand quelqu'un se réinscrit sur un compte non vérifié. */
export interface PendingProfile {
  firstName: string;
  lastName: string;
  phone: string;
  passwordHash: string;
  role: 'student' | 'auditor';
}

export function isPendingProfile(value: unknown): value is PendingProfile {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.firstName === 'string' &&
    typeof record.lastName === 'string' &&
    typeof record.phone === 'string' &&
    typeof record.passwordHash === 'string' &&
    (record.role === 'student' || record.role === 'auditor')
  );
}

export interface OtpUser {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
}

function hashCode(salt: string, code: string): string {
  return crypto.createHmac('sha256', getSecrets().authSessionSecret).update(`${salt}:${code}`).digest('hex');
}

/**
 * Émet un code à usage unique : au plus 3 demandes par tranche de 15 minutes et par motif,
 * un seul code actif à la fois, expiration à 10 minutes.
 * Le code n'est jamais stocké en clair : seule son empreinte HMAC est conservée.
 */
export async function issueOtp(
  db: Db,
  user: OtpUser,
  purpose: OtpPurpose,
  options: {
    isDemo: boolean;
    appUrl: string;
    pendingProfile?: PendingProfile;
    /** Compte ouvert par l'administration : le code sert à en choisir le mot de passe. */
    invitation?: { roleName: string };
  },
): Promise<OtpIssueResult> {
  // Le compte est verrouillé le temps de la demande : deux requêtes simultanées ne peuvent
  // pas dépasser ensemble la limite de trois codes par tranche de quinze minutes.
  return db.tx(async (tx) => {
    await tx.execute('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);

    const nowMs = Date.now();
    const windowStart = new Date(nowMs - OTP_RATE_LIMIT_WINDOW_MS).toISOString();
    const recent = await tx.many<{ created_at: Date }>(
      'SELECT created_at FROM otp_codes WHERE user_id = $1 AND purpose = $2 AND created_at >= $3',
      [user.id, purpose, windowStart],
    );
    const rate = canRequestOtp(
      recent.map((row) => row.created_at.getTime()),
      nowMs,
      OTP_RATE_LIMIT_MAX,
      OTP_RATE_LIMIT_WINDOW_MS,
    );
    if (!rate.allowed) {
      return { ok: false, retryAfterSeconds: rate.retryAfterSeconds };
    }

    // Un seul code actif par motif : on retire les précédents.
    await tx.execute('UPDATE otp_codes SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL', [
      user.id,
      purpose,
    ]);

    const code = generateSixDigitOtp();
    const salt = randomToken(8);
    const expiresAt = new Date(nowMs + OTP_TTL_MINUTES * 60 * 1000);
    await tx.execute(
      `INSERT INTO otp_codes (user_id, purpose, code_hash, attempts, expires_at, pending_profile_json, created_at)
       VALUES ($1, $2, $3, 0, $4, $5, now())`,
      [
        user.id,
        purpose,
        `${salt}:${hashCode(salt, code)}`,
        expiresAt,
        options.pendingProfile ? JSON.stringify(options.pendingProfile) : null,
      ],
    );

    const email = buildOtpEmail({
      recipientName: `${user.first_name} ${user.last_name}`,
      code,
      purpose,
      appUrl: options.appUrl,
      invitation: options.invitation,
    });
    // Le message entre dans la file dans la même transaction : pas de code émis sans e-mail.
    await enqueueEmail(tx, {
      recipientEmail: user.email,
      recipientName: user.first_name,
      templateKey: purpose === 'register' ? 'verify_registration' : purpose,
      subject: email.subject,
      htmlBody: email.htmlBody,
      textBody: email.textBody,
      secret: true,
    });

    return { ok: true, demoCode: options.isDemo ? code : undefined, expiresAt };
  });
}

export type OtpVerificationResult =
  | { ok: true; pendingProfile: PendingProfile | null }
  | { ok: false; error: ApiError; eventType: string; lockoutTriggered: boolean };

/**
 * Vérifie un code pour la connexion, l'activation d'un compte ou la réinitialisation.
 * En cas de réussite, le code est consommé sur le champ (usage unique garanti même si deux
 * requêtes arrivent en même temps). Chaque échec est compté : cinq échecs consécutifs
 * verrouillent le compte et invalident tous les codes actifs.
 */
export async function verifyOtp(
  db: Db,
  params: { userId: number; purpose: OtpPurpose; code: string },
): Promise<OtpVerificationResult> {
  const { userId, purpose, code } = params;
  const fail = (error: ApiError, eventType: string, lockoutTriggered = false): OtpVerificationResult => ({
    ok: false,
    error,
    eventType,
    lockoutTriggered,
  });

  const user = await db.one<{ locked_until: Date | null }>('SELECT locked_until FROM users WHERE id = $1', [userId]);
  if (!user) return fail(unauthorized('Code invalide ou expiré.'), 'otp_rejected_unknown_user');
  if (isAccountLocked(user.locked_until)) {
    return fail(locked('Compte temporairement verrouillé pour raisons de sécurité.'), 'otp_rejected_account_locked');
  }

  const row = await db.one<{
    id: number;
    code_hash: string;
    attempts: number;
    expires_at: Date;
    pending_profile_json: unknown;
  }>(
    `SELECT id, code_hash, attempts, expires_at, pending_profile_json FROM otp_codes
     WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL ORDER BY id DESC LIMIT 1`,
    [userId, purpose],
  );
  if (!row) {
    return fail(
      unauthorized('Aucun code valide en cours. Demandez un nouveau code.'),
      'otp_rejected_missing_or_reused',
    );
  }

  const separator = row.code_hash.indexOf(':');
  const salt = row.code_hash.slice(0, separator);
  const expected = row.code_hash.slice(separator + 1);
  const codeMatches = timingSafeEqualStrings(hashCode(salt, code), expected);
  const expired = isOtpExpired(row.expires_at.toISOString(), Date.now());

  if (codeMatches && !expired) {
    // Consommation atomique : une seule requête peut réussir avec ce code.
    const claimed = await db.one<{ id: number }>(
      'UPDATE otp_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id',
      [row.id],
    );
    if (!claimed) {
      return fail(unauthorized('Ce code a déjà été utilisé. Demandez un nouveau code.'), 'otp_rejected_reused');
    }
    await db.execute('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [
      userId,
    ]);
    return {
      ok: true,
      pendingProfile: isPendingProfile(row.pending_profile_json) ? row.pending_profile_json : null,
    };
  }

  const state = await registerFailure(db, userId);
  if (state.lockoutJustTriggered) {
    await invalidateActiveOtp(db, userId);
  } else if (expired || row.attempts + 1 >= OTP_MAX_ATTEMPTS_PER_CODE) {
    await db.execute('UPDATE otp_codes SET used_at = now() WHERE id = $1', [row.id]);
  } else {
    await db.execute('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
  }

  if (expired) {
    return fail(unauthorized('Code expiré (validité 10 minutes). Demandez un nouveau code.'), 'otp_rejected_expired');
  }
  return fail(
    state.lockoutJustTriggered
      ? locked('Cinq échecs consécutifs : compte temporairement bloqué et codes invalidés.')
      : unauthorized('Code incorrect. Vérifiez votre boîte e-mail.'),
    state.lockoutJustTriggered ? 'otp_brute_force_lockout' : 'otp_rejected_wrong_code',
    state.lockoutJustTriggered,
  );
}
