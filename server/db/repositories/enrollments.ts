import type { EnrollmentStatus, EnrollmentTrack } from '../../../shared/catalog.ts';
import type { Db } from '../client.ts';
import { likePattern, SqlFilter } from '../query-builder.ts';

export interface EnrollmentRow {
  id: number;
  user_id: number;
  program_id: number;
  track: EnrollmentTrack;
  status: EnrollmentStatus;
  payment_plan: 'full' | 'installments';
  audit_started_at: Date | null;
  audit_expires_at: Date | null;
  audit_reminder_stage: number;
  progress_percent: number;
  watched_seconds: number;
  verified_seconds: number;
  blocked_reason: string | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface InstallmentRow {
  id: number;
  enrollment_id: number;
  user_id: number;
  program_id: number;
  invoice_id: number | null;
  installment_index: number;
  label: string;
  amount_gnf: number;
  due_at: Date;
  status: 'pending' | 'paid' | 'cancelled';
  reminder_stage: number;
  paid_at: Date | null;
  payment_id: number | null;
}

export function findEnrollment(db: Db, userId: number, programId: number): Promise<EnrollmentRow | null> {
  return db.one<EnrollmentRow>('SELECT * FROM enrollments WHERE user_id = $1 AND program_id = $2', [userId, programId]);
}

export function findEnrollmentById(db: Db, id: number): Promise<EnrollmentRow | null> {
  return db.one<EnrollmentRow>('SELECT * FROM enrollments WHERE id = $1', [id]);
}

export function listEnrollments(db: Db, userId: number): Promise<EnrollmentRow[]> {
  return db.many<EnrollmentRow>('SELECT * FROM enrollments WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [
    userId,
  ]);
}

export function listEnrollmentsOfProgram(db: Db, programId: number): Promise<EnrollmentRow[]> {
  return db.many<EnrollmentRow>('SELECT * FROM enrollments WHERE program_id = $1 ORDER BY created_at DESC, id DESC', [
    programId,
  ]);
}

export interface EnrollmentSearchFilter {
  programId?: number;
  status?: EnrollmentStatus;
  search?: string;
}

export type EnrollmentSearchRow = EnrollmentRow & { student_name: string; student_email: string };

/** Inscriptions visibles du back-office : par formation, par état, ou d'après le nom d'un étudiant. */
export function searchEnrollments(db: Db, filter: EnrollmentSearchFilter): Promise<EnrollmentSearchRow[]> {
  const where = new SqlFilter();
  if (filter.programId) where.where(`e.program_id = ${where.bind(filter.programId)}`);
  if (filter.status) where.where(`e.status = ${where.bind(filter.status)}`);
  if (filter.search) {
    // Les jokers saisis (% _) cherchent le caractère littéral, jamais toutes les inscriptions.
    const like = where.bind(likePattern(filter.search));
    where.where(`(lower(u.first_name || ' ' || u.last_name) LIKE ${like} OR lower(u.email) LIKE ${like})`);
  }
  return db.many<EnrollmentSearchRow>(
    `SELECT e.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM enrollments e JOIN users u ON u.id = e.user_id
     ${where.clause}
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 500`,
    where.params,
  );
}

/** Leçons terminées d'une ou plusieurs inscriptions, dans l'ordre où elles ont été validées. */
export async function completedLessonIds(db: Db, enrollmentIds: number[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (enrollmentIds.length === 0) return map;
  const rows = await db.many<{ enrollment_id: number; lesson_id: number }>(
    `SELECT enrollment_id, lesson_id FROM lesson_completions
     WHERE enrollment_id = ANY($1::bigint[]) ORDER BY completed_at ASC, lesson_id ASC`,
    [enrollmentIds],
  );
  for (const row of rows) {
    const list = map.get(row.enrollment_id) ?? [];
    list.push(row.lesson_id);
    map.set(row.enrollment_id, list);
  }
  return map;
}

export async function listInstallments(db: Db, enrollmentIds: number[]): Promise<Map<number, InstallmentRow[]>> {
  const map = new Map<number, InstallmentRow[]>();
  if (enrollmentIds.length === 0) return map;
  const rows = await db.many<InstallmentRow>(
    'SELECT * FROM installments WHERE enrollment_id = ANY($1::bigint[]) ORDER BY installment_index ASC',
    [enrollmentIds],
  );
  for (const row of rows) {
    const list = map.get(row.enrollment_id) ?? [];
    list.push(row);
    map.set(row.enrollment_id, list);
  }
  return map;
}

export interface AttendanceTotals {
  user_id: number;
  program_id: number;
  watched_seconds: number;
  verified_seconds: number;
}

/**
 * Temps suivi par formation : temps de suivi constaté, et temps vérifié par un contrôle de
 * présence réussi. Les séances en cours, valides ou signalées comptent pour les deux : une
 * séance signalée pour anomalie garde le temps qui a été réellement vérifié, l'anomalie étant
 * examinée à part. Les séances trop courtes (invalidées) sont écartées.
 */
export async function attendanceTotals(db: Db, userIds: number[]): Promise<Map<string, AttendanceTotals>> {
  const map = new Map<string, AttendanceTotals>();
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many<AttendanceTotals>(
    `SELECT user_id, program_id,
       COALESCE(SUM(watched_seconds), 0)::int AS watched_seconds,
       COALESCE(SUM(verified_seconds), 0)::int AS verified_seconds
     FROM attendance_sessions
     WHERE user_id = ANY($1::bigint[]) AND status IN ('in_progress', 'valid', 'flagged')
     GROUP BY user_id, program_id`,
    [wanted],
  );
  for (const row of rows) map.set(`${row.user_id}:${row.program_id}`, row);
  return map;
}
