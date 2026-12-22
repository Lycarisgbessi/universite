import { calculateLockoutDurationMs } from '../../shared/academicRules.ts';
import { ACCOUNT_LOCKOUT_FAILURES } from '../lib/constants.ts';
import type { Db } from '../db/client.ts';

export interface AccountLockState {
  userId: number;
  failedAttempts: number;
  lockedUntil: Date | null;
  isLocked: boolean;
  lockoutJustTriggered: boolean;
}

export function isAccountLocked(lockedUntil: Date | null, now = new Date()): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

/**
 * Compte un échec et verrouille le compte de façon progressive à partir de 5 échecs
 * consécutifs (5 min, 15 min, 30 min, puis 60 min au maximum).
 */
export async function registerFailure(db: Db, userId: number): Promise<AccountLockState> {
  const row = await db.one<{ failed_attempts: number; locked_until: Date | null }>(
    'UPDATE users SET failed_attempts = failed_attempts + 1, updated_at = now() WHERE id = $1 RETURNING failed_attempts, locked_until',
    [userId],
  );
  if (!row) {
    return { userId, failedAttempts: 0, lockedUntil: null, isLocked: false, lockoutJustTriggered: false };
  }

  const failedAttempts = row.failed_attempts;
  const lockMs = calculateLockoutDurationMs(failedAttempts);
  const lockedUntil = lockMs > 0 ? new Date(Date.now() + lockMs) : (row.locked_until ?? null);
  if (lockMs > 0) {
    await db.execute('UPDATE users SET locked_until = $2, updated_at = now() WHERE id = $1', [userId, lockedUntil]);
  }
  return {
    userId,
    failedAttempts,
    lockedUntil,
    isLocked: isAccountLocked(lockedUntil),
    lockoutJustTriggered: lockMs > 0,
  };
}

export async function clearFailures(db: Db, userId: number): Promise<void> {
  await db.execute('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [
    userId,
  ]);
}

/** Invalide tous les codes actifs d'un compte : fait en cas d'alerte de sécurité. */
export async function invalidateActiveOtp(db: Db, userId: number): Promise<number> {
  const result = await db.execute(
    'UPDATE otp_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()',
    [userId],
  );
  return result.rowCount ?? 0;
}

export function remainingLockMinutes(lockedUntil: Date): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 60_000));
}

export const LOCKOUT_THRESHOLD = ACCOUNT_LOCKOUT_FAILURES;
