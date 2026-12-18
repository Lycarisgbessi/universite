import type { LessonKind } from '../../../shared/catalog.ts';
import type { Db } from '../client.ts';
import { likePattern } from '../query-builder.ts';

/** Une séance de suivi de présence d'un compte sur une leçon. */
export interface AttendanceSessionRow {
  id: number;
  user_id: number;
  program_id: number;
  lesson_id: number;
  login_session_id: number | null;
  status: 'in_progress' | 'valid' | 'flagged' | 'invalid';
  started_at: Date;
  last_heartbeat_at: Date | null;
  last_credit_at: Date | null;
  ended_at: Date | null;
  watched_seconds: number;
  verified_seconds: number;
  verified_upto_seconds: number;
  heartbeats_total: number;
  heartbeats_face_ok: number;
  challenges_total: number;
  challenges_failed: number;
  next_challenge_at: Date | null;
  tab_switches: number;
  inactivity_events: number;
  initial_check_passed: boolean;
  signals_json: unknown;
}

/** Un contrôle de présence lancé par le serveur pendant une séance. */
export interface AttendanceChallengeRow {
  id: number;
  attendance_session_id: number;
  nonce: string;
  issued_at: Date;
  deadline_at: Date;
  responded_at: Date | null;
  passed: boolean | null;
  /** Décimal renvoyé par la base sous forme de texte. */
  liveness_score: string | null;
  capture_media_id: number | null;
}

export interface AttendanceEventRow {
  id: number;
  attendance_session_id: number;
  kind: string;
  at: Date;
  payload_json: unknown;
}

/** Séances dont le temps compte : en cours, valides ou signalées. */
export const COUNTED_STATUSES = "('in_progress', 'valid', 'flagged')";

export function findSession(db: Db, id: number): Promise<AttendanceSessionRow | null> {
  return db.one<AttendanceSessionRow>('SELECT * FROM attendance_sessions WHERE id = $1', [id]);
}

/** Séance verrouillée pour la durée de la transaction. */
export function lockSession(db: Db, id: number): Promise<AttendanceSessionRow | null> {
  return db.one<AttendanceSessionRow>('SELECT * FROM attendance_sessions WHERE id = $1 FOR UPDATE', [id]);
}

const OPEN_SESSION_SQL = `SELECT * FROM attendance_sessions
  WHERE user_id = $1 AND lesson_id = $2 AND status = 'in_progress' ORDER BY id DESC LIMIT 1`;

export function openSession(db: Db, userId: number, lessonId: number): Promise<AttendanceSessionRow | null> {
  return db.one<AttendanceSessionRow>(OPEN_SESSION_SQL, [userId, lessonId]);
}

/** Trace un fait de la séance, à l'heure de la base. */
export function insertEvent(
  db: Db,
  sessionId: number,
  kind: string,
  details: Record<string, unknown> = {},
): Promise<unknown> {
  return db.exec(
    `INSERT INTO attendance_events (attendance_session_id, kind, at, payload_json)
     VALUES ($1, $2, clock_timestamp(), $3::jsonb)`,
    [sessionId, kind, JSON.stringify(details)],
  );
}

/** Contrôle en attente de réponse dont l'échéance n'est pas encore passée. */
export function pendingChallenge(db: Db, sessionId: number): Promise<AttendanceChallengeRow | null> {
  return db.one<AttendanceChallengeRow>(
    `SELECT * FROM attendance_challenges
     WHERE attendance_session_id = $1 AND responded_at IS NULL AND passed IS NULL AND deadline_at >= clock_timestamp()
     ORDER BY id DESC LIMIT 1`,
    [sessionId],
  );
}

export function findChallenge(db: Db, id: number): Promise<AttendanceChallengeRow | null> {
  return db.one<AttendanceChallengeRow>('SELECT * FROM attendance_challenges WHERE id = $1', [id]);
}

export function listEvents(db: Db, sessionId: number): Promise<AttendanceEventRow[]> {
  return db.many<AttendanceEventRow>(
    'SELECT * FROM attendance_events WHERE attendance_session_id = $1 ORDER BY at ASC, id ASC',
    [sessionId],
  );
}

export function listChallenges(db: Db, sessionId: number): Promise<AttendanceChallengeRow[]> {
  return db.many<AttendanceChallengeRow>(
    'SELECT * FROM attendance_challenges WHERE attendance_session_id = $1 ORDER BY issued_at ASC, id ASC',
    [sessionId],
  );
}

export type AttendanceSessionListRow = AttendanceSessionRow & {
  lesson_title: string;
  lesson_kind: LessonKind;
  total: number;
};

/** Séances d'un compte sur une formation, de la plus récente à la plus ancienne. */
export function listSessionsOfEnrollment(
  db: Db,
  userId: number,
  programId: number,
  limit: number,
  offset: number,
): Promise<AttendanceSessionListRow[]> {
  return db.many<AttendanceSessionListRow>(
    `SELECT s.*, l.title AS lesson_title, l.kind AS lesson_kind, COUNT(*) OVER ()::int AS total
     FROM attendance_sessions s JOIN lessons l ON l.id = s.lesson_id
     WHERE s.user_id = $1 AND s.program_id = $2
     ORDER BY s.started_at DESC, s.id DESC
     LIMIT $3 OFFSET $4`,
    [userId, programId, limit, offset],
  );
}

export type AttendanceSessionDetailRow = AttendanceSessionRow & {
  lesson_title: string;
  lesson_kind: LessonKind;
  lesson_duration_minutes: number;
  program_title: string;
  student_first_name: string;
  student_last_name: string;
  student_anonymized_at: Date | null;
};

/** Une séance avec sa leçon, sa formation et son auteur. */
export function findSessionDetail(db: Db, id: number): Promise<AttendanceSessionDetailRow | null> {
  return db.one<AttendanceSessionDetailRow>(
    `SELECT s.*, l.title AS lesson_title, l.kind AS lesson_kind, l.duration_minutes AS lesson_duration_minutes,
            p.title AS program_title, u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at
     FROM attendance_sessions s
     JOIN lessons l ON l.id = s.lesson_id
     JOIN programs p ON p.id = s.program_id
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1`,
    [id],
  );
}

export interface StudentBriefRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  anonymized_at: Date | null;
}

export function findStudentBrief(db: Db, userId: number): Promise<StudentBriefRow | null> {
  return db.one<StudentBriefRow>('SELECT id, first_name, last_name, email, anonymized_at FROM users WHERE id = $1', [
    userId,
  ]);
}

export interface AttendanceStudentRow {
  enrollment_id: number;
  track: 'audit' | 'certified';
  student_id: number;
  first_name: string;
  last_name: string;
  email: string;
  anonymized_at: Date | null;
  sessions: number;
  watched_seconds: number;
  verified_seconds: number;
  flagged_sessions: number;
  tab_switches: number;
  inactivity_events: number;
  challenges_total: number;
  challenges_failed: number;
  last_watched_at: Date | null;
  total: number;
}

/**
 * Rapport d'assiduité d'une formation : une ligne par inscrit, avec ses séances cumulées.
 * Le nom recherché est comparé sans tenir compte de la casse ; ses jokers SQL sont neutralisés.
 */
export function programAttendanceRows(
  db: Db,
  programId: number,
  search: string,
  limit: number,
  offset: number,
): Promise<AttendanceStudentRow[]> {
  return db.many<AttendanceStudentRow>(
    `SELECT e.id AS enrollment_id, e.track, u.id AS student_id, u.first_name, u.last_name, u.email,
            u.anonymized_at,
            COUNT(s.id) FILTER (WHERE s.status IN ${COUNTED_STATUSES})::int AS sessions,
            COALESCE(SUM(s.watched_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS watched_seconds,
            COALESCE(SUM(s.verified_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS verified_seconds,
            COUNT(s.id) FILTER (WHERE s.status = 'flagged')::int AS flagged_sessions,
            COALESCE(SUM(s.tab_switches), 0)::int AS tab_switches,
            COALESCE(SUM(s.inactivity_events), 0)::int AS inactivity_events,
            COALESCE(SUM(s.challenges_total), 0)::int AS challenges_total,
            COALESCE(SUM(s.challenges_failed), 0)::int AS challenges_failed,
            MAX(s.last_heartbeat_at) AS last_watched_at,
            COUNT(*) OVER ()::int AS total
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     LEFT JOIN attendance_sessions s ON s.user_id = e.user_id AND s.program_id = e.program_id
     WHERE e.program_id = $1
       AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2)
     GROUP BY e.id, u.id
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $3 OFFSET $4`,
    [programId, search.trim() ? likePattern(search) : '', limit, offset],
  );
}

export interface AttendanceProgramTotalsRow {
  students: number;
  watched_seconds: number;
  verified_seconds: number;
  flagged_sessions: number;
}

/** Cumuls d'une formation : étudiants ayant réellement suivi, temps suivi, vérifié, séances signalées. */
export function programAttendanceTotals(db: Db, programId: number): Promise<AttendanceProgramTotalsRow> {
  return db
    .one<AttendanceProgramTotalsRow>(
      `SELECT COUNT(DISTINCT s.user_id) FILTER (WHERE s.status IN ${COUNTED_STATUSES} AND s.watched_seconds > 0)::int AS students,
              COALESCE(SUM(s.watched_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS watched_seconds,
              COALESCE(SUM(s.verified_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS verified_seconds,
              COUNT(*) FILTER (WHERE s.status = 'flagged')::int AS flagged_sessions
       FROM attendance_sessions s WHERE s.program_id = $1`,
      [programId],
    )
    .then((row) => row ?? { students: 0, watched_seconds: 0, verified_seconds: 0, flagged_sessions: 0 });
}

export interface EnrollmentAttendanceRow {
  id: number;
  user_id: number;
  program_id: number;
  track: 'audit' | 'certified';
}

export function findEnrollmentAttendance(db: Db, id: number): Promise<EnrollmentAttendanceRow | null> {
  return db.one<EnrollmentAttendanceRow>('SELECT id, user_id, program_id, track FROM enrollments WHERE id = $1', [id]);
}
