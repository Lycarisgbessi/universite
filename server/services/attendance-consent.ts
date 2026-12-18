import { ATTENDANCE_CONSENT_KEY, ATTENDANCE_CONSENT_VERSION } from '../../shared/attendanceRules.ts';
import type { AttendanceConsentDto } from '../../shared/api/attendance.ts';
import type { Db } from '../db/client.ts';

/**
 * Consentement explicite au contrôle d'assiduité par webcam. La caméra ne s'active qu'avec
 * l'accord du compte ; chaque avis (accord ou retrait) est daté, localisé et rattaché à la
 * version du texte qui lui a été présenté. Le dernier avis exprimé fait foi.
 */

export interface ConsentingUser {
  id: number;
  ip: string;
  userAgent: string;
}

/** Le compte a-t-il donné son accord au contrôle d'assiduité par webcam ? */
export async function hasAttendanceConsent(db: Db, userId: number): Promise<boolean> {
  const row = await db.one<{ granted: boolean }>(
    `SELECT granted FROM consents WHERE user_id = $1 AND consent_key = $2
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [userId, ATTENDANCE_CONSENT_KEY],
  );
  return row?.granted ?? false;
}

/** Enregistre l'accord ou le retrait du compte. */
export async function recordAttendanceConsent(
  db: Db,
  user: ConsentingUser,
  accepted: boolean,
): Promise<AttendanceConsentDto> {
  const recorded = await db.one<{ created_at: Date }>(
    `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at`,
    [user.id, ATTENDANCE_CONSENT_KEY, ATTENDANCE_CONSENT_VERSION, accepted, user.ip, user.userAgent],
  );
  if (!recorded) throw new Error('Enregistrement du consentement impossible.');
  return { given: accepted, recordedAt: recorded.created_at.toISOString() };
}
