import type { AcademicStatus, Role } from '../../../shared/roles.ts';
import type { Db } from '../client.ts';
import type { EnrollmentRow } from './enrollments.ts';
import { likePattern } from '../query-builder.ts';

/**
 * Comptes vus du back-office. Le hachage de mot de passe ne sort jamais de la base :
 * la liste des colonnes n'en livre qu'un constat, « un mot de passe a été choisi ».
 */

export interface AdminUserRow {
  id: number;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  role: Role;
  academic_status: AcademicStatus;
  email_verified: boolean;
  is_active: boolean;
  deactivation_reason: string | null;
  anonymized_at: Date | null;
  teacher_title: string;
  teacher_bio: string;
  failed_attempts: number;
  locked_until: Date | null;
  created_at: Date;
  updated_at: Date;
  /** Faux tant que le titulaire n'a pas choisi de mot de passe (compte ouvert sur invitation). */
  password_set: boolean;
}

export interface AdminUserListRow extends AdminUserRow {
  last_seen_at: Date | null;
  enrollments_count: number;
  total: number;
}

export interface AdminUserFilter {
  search: string;
  role?: Role;
  academicStatus?: AcademicStatus;
  isActive?: boolean;
  programId?: number;
  limit: number;
  offset: number;
}

export interface UserEnrollmentRow extends EnrollmentRow {
  program_code: string;
  program_title: string;
  program_type: string;
}

export interface UserExamRegistrationRow {
  id: number;
  status: string;
  convocation_number: string;
  score_over_20: number | null;
  certificate_id: number | null;
  session_id: number;
  session_title: string;
  session_at: Date;
  session_status: string;
  program_id: number;
  program_title: string;
}

const COLUMNS = `id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active,
  deactivation_reason, anonymized_at, teacher_title, teacher_bio, failed_attempts, locked_until, created_at, updated_at,
  left(password_hash, 1) <> '!' AS password_set`;

export function findUser(db: Db, id: number): Promise<AdminUserRow | null> {
  return db.one<AdminUserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
}

/** Verrouille un compte le temps d'une transaction qui le modifie. */
export function lockUser(tx: Db, id: number): Promise<AdminUserRow | null> {
  return tx.one<AdminUserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
}

export function findUserByEmail(db: Db, email: string): Promise<AdminUserRow | null> {
  return db.one<AdminUserRow>(`SELECT ${COLUMNS} FROM users WHERE lower(email) = lower($1)`, [email]);
}

/**
 * Autres administrateurs en état de fonctionner : actifs, non anonymisés, et qui ont choisi
 * un mot de passe. Un administrateur encore en attente de son invitation ne compte pas.
 */
export async function countOtherAdministrators(tx: Db, exceptUserId: number): Promise<number> {
  const row = await tx.one<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM users
     WHERE role = 'admin' AND is_active AND anonymized_at IS NULL AND left(password_hash, 1) <> '!' AND id <> $1`,
    [exceptUserId],
  );
  return row?.count ?? 0;
}

/** Comptes d'après leur nom, leur adresse, leur rôle, leur statut ou leur formation. */
export function searchUsers(db: Db, filter: AdminUserFilter): Promise<AdminUserListRow[]> {
  return db.many<AdminUserListRow>(
    `SELECT u.id, u.first_name, u.last_name, u.phone, u.email, u.role, u.academic_status, u.email_verified,
       u.is_active, u.deactivation_reason, u.anonymized_at, u.teacher_title, u.teacher_bio, u.failed_attempts,
       u.locked_until, u.created_at, u.updated_at, left(u.password_hash, 1) <> '!' AS password_set,
       (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
       (SELECT COUNT(*)::int FROM enrollments e WHERE e.user_id = u.id) AS enrollments_count,
       COUNT(*) OVER () AS total
     FROM users u
     WHERE ($1::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $1
            OR lower(u.email) LIKE $1 OR lower(u.phone) LIKE $1)
       AND ($2::text = '' OR u.role = $2::text)
       AND ($3::text = '' OR u.academic_status = $3::text)
       AND ($4::boolean IS NULL OR u.is_active = $4)
       AND ($5::bigint IS NULL OR EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id = u.id AND e.program_id = $5))
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT $6 OFFSET $7`,
    [
      likePattern(filter.search),
      filter.role ?? '',
      filter.academicStatus ?? '',
      filter.isActive ?? null,
      filter.programId ?? null,
      filter.limit,
      filter.offset,
    ],
  );
}

export function insertUser(
  tx: Db,
  row: {
    first_name: string;
    last_name: string;
    phone: string;
    email: string;
    password_hash: string;
    role: Role;
    academic_status: AcademicStatus;
    teacher_title: string;
    teacher_bio: string;
  },
): Promise<{ id: number } | null> {
  return tx.one<{ id: number }>(
    `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status,
       teacher_title, teacher_bio, email_verified, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, TRUE) RETURNING id`,
    [
      row.first_name,
      row.last_name,
      row.phone,
      row.email,
      row.password_hash,
      row.role,
      row.academic_status,
      row.teacher_title,
      row.teacher_bio,
    ],
  );
}

export function listUserEnrollments(db: Db, userId: number): Promise<UserEnrollmentRow[]> {
  return db.many<UserEnrollmentRow>(
    `SELECT e.*, p.code AS program_code, p.title AS program_title, p.type AS program_type
     FROM enrollments e JOIN programs p ON p.id = e.program_id
     WHERE e.user_id = $1 ORDER BY e.created_at DESC, e.id DESC`,
    [userId],
  );
}

export function listUserExamRegistrations(db: Db, userId: number): Promise<UserExamRegistrationRow[]> {
  return db.many<UserExamRegistrationRow>(
    `SELECT r.id, r.status, r.convocation_number, r.score_over_20, r.certificate_id,
       s.id AS session_id, s.title AS session_title, s.session_at, s.status AS session_status,
       r.program_id, p.title AS program_title
     FROM exam_registrations r
     JOIN exam_sessions s ON s.id = r.exam_session_id
     JOIN programs p ON p.id = r.program_id
     WHERE r.user_id = $1 AND r.status <> 'cancelled'
     ORDER BY s.session_at DESC, r.id DESC`,
    [userId],
  );
}

export interface UserAdmissionRow {
  id: number;
  status: string;
  program_id: number;
  program_title: string;
}

/** Dossier d'admission le plus récent du compte. */
export function findUserAdmission(db: Db, userId: number): Promise<UserAdmissionRow | null> {
  return db.one<UserAdmissionRow>(
    `SELECT a.id, a.status, a.program_id, p.title AS program_title
     FROM admissions a JOIN programs p ON p.id = a.program_id
     WHERE a.user_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 1`,
    [userId],
  );
}

export interface UserPaymentTotals {
  count: number;
  total_gnf: number;
}

export async function userPaymentTotals(db: Db, userId: number): Promise<UserPaymentTotals> {
  const row = await db.one<{ count: number; total_gnf: number }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_gnf), 0)::int AS total_gnf
     FROM payments WHERE user_id = $1 AND status IN ('completed')`,
    [userId],
  );
  return { count: row?.count ?? 0, total_gnf: row?.total_gnf ?? 0 };
}

/** Dernière activité d'un compte et nombre de ses inscriptions. */
export async function searchUserSeen(
  db: Db,
  userId: number,
): Promise<{ lastSeenAt: Date | null; enrollmentsCount: number }> {
  const row = await db.one<{ last_seen_at: Date | null; enrollments_count: number }>(
    `SELECT (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
            (SELECT COUNT(*)::int FROM enrollments e WHERE e.user_id = u.id) AS enrollments_count
     FROM users u WHERE u.id = $1`,
    [userId],
  );
  return { lastSeenAt: row?.last_seen_at ?? null, enrollmentsCount: row?.enrollments_count ?? 0 };
}

export async function countActiveSessions(db: Db, userId: number): Promise<number> {
  const row = await db.one<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM sessions WHERE user_id = $1 AND revoked_at IS NULL',
    [userId],
  );
  return row?.count ?? 0;
}
