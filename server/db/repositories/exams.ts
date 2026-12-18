import type { ExamRegistrationStatus, ExamSessionStatus } from '../../../shared/examRules.ts';
import type { Db } from '../client.ts';
import { insertRow, likePattern, type RowWriterOptions } from '../query-builder.ts';

/** Sessions d'examen en présentiel, leurs inscrits, et les places qu'ils occupent. */

export interface ExamSessionRow {
  id: number;
  program_id: number;
  title: string;
  session_at: Date;
  location_campus: string;
  room_number: string;
  supervisor_name: string;
  capacity: number;
  status: ExamSessionStatus;
  results_published_at: Date | null;
  notes: string;
  duration_minutes: number;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface ExamSessionCounts {
  program_code: string;
  program_title: string;
  program_type: 'cursus' | 'ponctuelle';
  seats_taken: number;
  present_count: number;
  graded_count: number;
  validated_count: number;
  absent_count: number;
}

export type ExamSessionViewRow = ExamSessionRow & ExamSessionCounts;

const SESSION_VIEW = `SELECT s.*,
    p.code AS program_code, p.title AS program_title, p.type AS program_type,
    COUNT(r.*) FILTER (WHERE r.status <> 'cancelled')::int AS seats_taken,
    COUNT(r.*) FILTER (WHERE r.attendance_signed AND r.status <> 'cancelled')::int AS present_count,
    COUNT(r.*) FILTER (WHERE r.status = 'graded')::int AS graded_count,
    COUNT(r.*) FILTER (WHERE r.status = 'validated')::int AS validated_count,
    COUNT(r.*) FILTER (WHERE r.status = 'absent')::int AS absent_count,
    COUNT(*) OVER ()::int AS total
  FROM exam_sessions s
  JOIN programs p ON p.id = s.program_id
  LEFT JOIN exam_registrations r ON r.exam_session_id = s.id`;

export async function findExamSession(db: Db, id: number): Promise<ExamSessionRow | null> {
  return db.one<ExamSessionRow>('SELECT * FROM exam_sessions WHERE id = $1', [id]);
}

/** Verrouille une session le temps d'une transaction (places, changement d'état). */
export function lockExamSession(tx: Db, id: number): Promise<ExamSessionRow | null> {
  return tx.one<ExamSessionRow>('SELECT * FROM exam_sessions WHERE id = $1 FOR UPDATE', [id]);
}

/** Session avec les cumuls de ses inscrits. */
export async function findExamSessionView(db: Db, id: number): Promise<ExamSessionViewRow | null> {
  return db.one<ExamSessionViewRow>(`${SESSION_VIEW} WHERE s.id = $1 GROUP BY s.id, p.id`, [id]);
}

export interface ExamSessionFilter {
  programId?: number;
  status?: ExamSessionStatus;
  limit: number;
  offset: number;
}

/** Sessions d'examen, les plus récentes d'abord, avec les cumuls de leurs inscrits. */
export async function listExamSessions(
  db: Db,
  filter: ExamSessionFilter,
): Promise<Array<ExamSessionViewRow & { total: number }>> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (filter.programId !== undefined) {
    params.push(filter.programId);
    conditions.push(`s.program_id = $${params.length}`);
  }
  if (filter.status) {
    params.push(filter.status);
    conditions.push(`s.status = $${params.length}`);
  }
  params.push(filter.limit, filter.offset);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return db.many<ExamSessionViewRow & { total: number }>(
    `${SESSION_VIEW} ${where}
     GROUP BY s.id, p.id
     ORDER BY s.session_at DESC, s.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
}

/** Sessions encore à venir de formations données, la plus proche d'abord. */
export function listUpcomingExamSessions(db: Db, programIds: number[], now: Date): Promise<ExamSessionViewRow[]> {
  return db.many<ExamSessionViewRow>(
    `${SESSION_VIEW}
     WHERE s.program_id = ANY($1::bigint[]) AND s.status = 'scheduled' AND s.session_at >= $2
     GROUP BY s.id, p.id
     ORDER BY s.session_at ASC, s.id ASC`,
    [programIds, now],
  );
}

export const insertExamSession = (
  db: Db,
  row: Record<string, unknown>,
  options: RowWriterOptions = {},
): Promise<ExamSessionRow> => insertRow<ExamSessionRow>(db, 'exam_sessions', row, options);

// ---------------------------------------------------------------------------
// Inscriptions
// ---------------------------------------------------------------------------

export interface ExamRegistrationRow {
  id: number;
  exam_session_id: number;
  user_id: number;
  program_id: number;
  status: ExamRegistrationStatus;
  reminder_stage: number;
  summoned_at: Date | null;
  attendance_signed: boolean;
  signed_by: number | null;
  /** Note sur 20. */
  score_over_20: number | null;
  graded_by: number | null;
  graded_at: Date | null;
  teacher_comment: string;
  admin_validated_at: Date | null;
  admin_validated_by: number | null;
  certificate_id: number | null;
  convocation_number: string;
  created_at: Date;
  updated_at: Date;
}

const actor = (alias: string, prefix: string): string =>
  `${alias}.id AS ${prefix}_id, ${alias}.first_name AS ${prefix}_first_name, ${alias}.last_name AS ${prefix}_last_name,
   ${alias}.anonymized_at AS ${prefix}_anonymized_at`;

/** Inscription et tout ce qu'il faut pour la convoquer, la noter, la valider : en une lecture. */
export interface ExamRegistrationViewRow extends ExamRegistrationRow {
  session_title: string;
  session_at: Date;
  duration_minutes: number;
  location_campus: string;
  room_number: string;
  supervisor_name: string;
  session_status: ExamSessionStatus;
  results_published_at: Date | null;
  capacity: number;
  program_code: string;
  program_title: string;
  program_type: 'cursus' | 'ponctuelle';
  student_first_name: string;
  student_last_name: string;
  student_email: string;
  student_anonymized_at: Date | null;
  signed_by_id: number | null;
  signed_by_first_name: string | null;
  signed_by_last_name: string | null;
  signed_by_anonymized_at: Date | null;
  graded_by_id: number | null;
  graded_by_first_name: string | null;
  graded_by_last_name: string | null;
  graded_by_anonymized_at: Date | null;
  validated_by_id: number | null;
  validated_by_first_name: string | null;
  validated_by_last_name: string | null;
  validated_by_anonymized_at: Date | null;
  track: 'audit' | 'certified';
  progress_percent: number;
  min_attendance_percent: number;
  total_hours: number;
}

const REGISTRATION_SELECT = `SELECT r.*,
    es.title AS session_title, es.session_at, es.duration_minutes, es.location_campus, es.room_number,
    es.supervisor_name, es.status AS session_status, es.results_published_at, es.capacity,
    p.code AS program_code, p.title AS program_title, p.type AS program_type,
    u.first_name AS student_first_name, u.last_name AS student_last_name, u.email AS student_email,
    u.anonymized_at AS student_anonymized_at,
    ${actor('sb', 'signed_by')},
    ${actor('gb', 'graded_by')},
    ${actor('vb', 'validated_by')},
    e.track, e.progress_percent, p.min_attendance_percent, p.total_hours`;

const REGISTRATION_FROM = `FROM exam_registrations r
  JOIN exam_sessions es ON es.id = r.exam_session_id
  JOIN programs p ON p.id = r.program_id
  JOIN users u ON u.id = r.user_id
  JOIN enrollments e ON e.id = (SELECT id FROM enrollments WHERE user_id = r.user_id AND program_id = r.program_id
                                ORDER BY id DESC LIMIT 1)
  LEFT JOIN users sb ON sb.id = r.signed_by
  LEFT JOIN users gb ON gb.id = r.graded_by
  LEFT JOIN users vb ON vb.id = r.admin_validated_by`;

const REGISTRATION_VIEW = `${REGISTRATION_SELECT} ${REGISTRATION_FROM}`;

/** Vue des listes paginées : total des lignes avant découpage. */
const REGISTRATION_PAGE_VIEW = `${REGISTRATION_SELECT}, COUNT(*) OVER ()::int AS total ${REGISTRATION_FROM}`;

export async function findExamRegistration(db: Db, id: number): Promise<ExamRegistrationViewRow | null> {
  return db.one<ExamRegistrationViewRow>(`${REGISTRATION_VIEW} WHERE r.id = $1`, [id]);
}

/** Verrouille une inscription le temps d'une transaction (notation, validation). */
export function lockExamRegistration(tx: Db, id: number): Promise<ExamRegistrationViewRow | null> {
  return tx.one<ExamRegistrationViewRow>(`${REGISTRATION_VIEW} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
}

export interface RegistrationListFilter {
  search: string;
  limit: number;
  offset: number;
}

/** Inscrits d'une session dans l'ordre alphabétique, comme sur la feuille d'émargement. */
export async function listExamRegistrations(
  db: Db,
  sessionId: number,
  filter: RegistrationListFilter,
): Promise<Array<ExamRegistrationViewRow & { total: number }>> {
  return db.many<ExamRegistrationViewRow & { total: number }>(
    `${REGISTRATION_PAGE_VIEW}
     WHERE r.exam_session_id = $1
       AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2
            OR lower(r.convocation_number) LIKE $2)
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $3 OFFSET $4`,
    [sessionId, filter.search.trim() ? likePattern(filter.search) : '', filter.limit, filter.offset],
  );
}

/** Toutes les inscriptions non annulées d'une session : destinataires d'une convocation. */
export const listSummonedRegistrations = (db: Db, sessionId: number): Promise<ExamRegistrationViewRow[]> =>
  db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status <> 'cancelled'
    ORDER BY r.id`,
    [sessionId],
  );

/** Inscrits présents dont la copie n'est pas notée : la publication des résultats les attend. */
export const listUngradedPresentRegistrations = (db: Db, sessionId: number): Promise<ExamRegistrationViewRow[]> =>
  db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status = 'registered' AND r.attendance_signed = TRUE
    ORDER BY r.id`,
    [sessionId],
  );

/** Inscrits d'une session dont la présence attend d'être constatée (présents ou absents). */
export const listUnrecordedRegistrations = (db: Db, sessionId: number): Promise<ExamRegistrationViewRow[]> =>
  db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status IN ('registered', 'absent')
    ORDER BY r.id`,
    [sessionId],
  );

/** Inscrits notés ou validés d'une session : destinataires de la publication des résultats. */
export const listGradedRegistrations = (db: Db, sessionId: number): Promise<ExamRegistrationViewRow[]> =>
  db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status IN ('graded', 'validated')
    ORDER BY r.id`,
    [sessionId],
  );

/** Inscriptions non annulées d'un compte à des sessions données. */
export function listRegistrationsInSessions(
  db: Db,
  userId: number,
  sessionIds: number[],
): Promise<ExamRegistrationViewRow[]> {
  if (sessionIds.length === 0) return Promise.resolve([]);
  return db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW}
     WHERE r.user_id = $1 AND r.exam_session_id = ANY($2::bigint[]) AND r.status <> 'cancelled'
     ORDER BY r.id`,
    [userId, sessionIds],
  );
}

/** Toutes les inscriptions d'un compte, les plus récemment convoquées d'abord. */
export function listRegistrationsOfUser(db: Db, userId: number, limit: number): Promise<ExamRegistrationViewRow[]> {
  return db.many<ExamRegistrationViewRow>(
    `${REGISTRATION_VIEW} WHERE r.user_id = $1 ORDER BY es.session_at DESC, r.id DESC LIMIT $2`,
    [userId, limit],
  );
}

export interface CandidateRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  progress_percent: number;
  min_attendance_percent: number;
  total: number;
}

/**
 * Inscrits à la voie certifiante d'une formation, accès non suspendu, qu'on peut encore
 * inscrire à une session. La progression est celle, actuelle, de leur inscription.
 */
export async function examCandidates(
  db: Db,
  programId: number,
  sessionId: number,
  search: string,
  limit: number,
): Promise<CandidateRow[]> {
  return db.many<CandidateRow>(
    `SELECT u.id, u.first_name, u.last_name, u.email, e.progress_percent, p.min_attendance_percent,
            COUNT(*) OVER ()::int AS total
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE e.program_id = $1 AND e.track = 'certified' AND e.status NOT IN ('blocked_payment', 'archived')
       AND u.is_active AND u.anonymized_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM exam_registrations r WHERE r.exam_session_id = $2 AND r.user_id = u.id
                         AND r.status <> 'cancelled')
       AND ($3::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $3 OR lower(u.email) LIKE $3)
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $4`,
    [programId, sessionId, search.trim() ? likePattern(search) : '', limit],
  );
}

/**
 * Inscrits dont une relance de convocation est attendue au palier donné : inscription active,
 * session encore à venir et à moins de `withinDays` jours de l'instant `now` — le même que
 * celui de la règle de relance, pour que sélection et décision coïncident toujours.
 */
export async function listRegistrationsDueForReminder(
  db: Db,
  stage: number,
  withinDays: number,
  now: Date,
): Promise<number[]> {
  return (
    await db.many<{ id: number }>(
      `SELECT r.id FROM exam_registrations r JOIN exam_sessions s ON s.id = r.exam_session_id
       WHERE r.status = 'registered' AND r.reminder_stage = $1 AND s.status = 'scheduled'
         AND s.session_at > $3 AND s.session_at <= $3 + ($2::int * interval '1 day')
       ORDER BY r.id LIMIT 500`,
      [stage, withinDays, now],
    )
  ).map((row) => row.id);
}

export const insertExamRegistration = (
  db: Db,
  row: Record<string, unknown>,
  options: RowWriterOptions = {},
): Promise<ExamRegistrationRow> => insertRow<ExamRegistrationRow>(db, 'exam_registrations', row, options);
