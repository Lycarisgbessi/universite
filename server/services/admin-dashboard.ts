import type {
  DashboardAttendanceDto,
  DashboardDto,
  DashboardEnrollmentsDto,
  DashboardRevenueDto,
  DashboardActivityDto,
  EnrollmentExportRow,
  PaymentExportRow,
} from '../../shared/api/admin.ts';
import { computeAttendancePercent } from '../../shared/academicRules.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Db } from '../db/client.ts';
import { forbidden } from '../errors.ts';
import type { RoomViewer } from './room.ts';

/**
 * Tableau de bord du back-office, et exports statistiques et comptables.
 * Tout est recalculé à chaque lecture : les revenus, les inscriptions et l'assiduité
 * que voit l'administration sont ceux du moment, jamais une copie ancienne.
 */

const one = async (db: Db, sql: string, params: unknown[] = []): Promise<Record<string, unknown>> =>
  (await db.one(sql, params)) ?? {};

const int = (value: unknown): number => (typeof value === 'number' ? value : 0);

export async function dashboard(db: Db, viewer: RoomViewer): Promise<DashboardDto> {
  const mayReadRevenue = hasPermission(viewer.role, 'finance:read');
  const mayReadStudents = hasPermission(viewer.role, 'students:read_all');
  const mayReadAttendance = hasPermission(viewer.role, 'attendance:read_all');
  if (!mayReadRevenue && !mayReadStudents && !mayReadAttendance) throw forbidden();

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const revenue: DashboardRevenueDto = mayReadRevenue
    ? await dashboardRevenue(db, monthStart)
    : { totalGnf: 0, paymentsCount: 0, monthGnf: 0, pendingOrders: 0, proofsToReview: 0, byMethod: [] };

  const enrollments: DashboardEnrollmentsDto = mayReadStudents
    ? await dashboardEnrollments(db)
    : {
        active: 0,
        completed: 0,
        archived: 0,
        blockedPayment: 0,
        auditors: 0,
        averageProgressPercent: 0,
        byProgram: [],
      };

  const attendance: DashboardAttendanceDto = mayReadAttendance
    ? await dashboardAttendance(db)
    : { averageVerifiedPercent: 0, liveSessions: 0, pendingChallenges: 0, flaggedSessions: 0 };

  // L'activité générale reste visible de tous ceux qui ont un accès de lecture au back-office,
  // sans ce qu'ils n'ont pas le droit de voir.
  const activity = await dashboardActivity(db, monthStart, {
    students: mayReadStudents,
    certificates: mayReadStudents,
    exams: mayReadStudents,
  });

  return { generatedAt: new Date().toISOString(), revenue, enrollments, attendance, activity };
}

async function dashboardRevenue(db: Db, monthStart: Date): Promise<DashboardRevenueDto> {
  const totals = await one(
    db,
    `SELECT COALESCE(SUM(amount_gnf), 0)::int AS total_gnf, COUNT(*)::int AS payments_count,
            COALESCE(SUM(amount_gnf) FILTER (WHERE received_at >= $1), 0)::int AS month_gnf
     FROM payments WHERE status = 'completed'`,
    [monthStart],
  );
  const byMethod = await db.many<{ method: string; count: number; total_gnf: number }>(
    `SELECT method, COUNT(*)::int AS count, COALESCE(SUM(amount_gnf), 0)::int AS total_gnf
     FROM payments WHERE status = 'completed' GROUP BY method ORDER BY total_gnf DESC`,
  );
  const pending = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM payment_orders WHERE status IN ('pending', 'awaiting_transfer', 'processing')) AS pending_orders,
       (SELECT COUNT(*)::int FROM transfer_proofs WHERE status = 'pending') AS proofs_to_review`,
  );
  return {
    totalGnf: int(totals.total_gnf),
    paymentsCount: int(totals.payments_count),
    monthGnf: int(totals.month_gnf),
    pendingOrders: int(pending.pending_orders),
    proofsToReview: int(pending.proofs_to_review),
    byMethod: byMethod.map((row) => ({
      method: row.method,
      count: row.count,
      totalGnf: row.total_gnf,
    })),
  };
}

async function dashboardEnrollments(db: Db): Promise<DashboardEnrollmentsDto> {
  const statuses = await db.many<{ status: string; count: number }>(
    'SELECT status, COUNT(*)::int AS count FROM enrollments GROUP BY status',
  );
  const byStatus = new Map(statuses.map((row) => [row.status, row.count]));
  const averages = await one(
    db,
    `SELECT COALESCE(ROUND(AVG(progress_percent)), 0)::int AS average_progress FROM enrollments WHERE status = 'active'`,
  );
  const byProgram = await db.many<{
    program_id: number;
    code: string;
    title: string;
    students: number;
    average_progress: number;
  }>(
    `SELECT p.id AS program_id, p.code, p.title, COUNT(*)::int AS students,
            COALESCE(ROUND(AVG(e.progress_percent)), 0)::int AS average_progress
     FROM enrollments e JOIN programs p ON p.id = e.program_id
     WHERE e.status <> 'archived'
     GROUP BY p.id, p.code, p.title
     ORDER BY students DESC, p.title ASC`,
  );
  return {
    active: byStatus.get('active') ?? 0,
    completed: byStatus.get('completed') ?? 0,
    archived: byStatus.get('archived') ?? 0,
    blockedPayment: byStatus.get('blocked_payment') ?? 0,
    auditors: int((await one(db, "SELECT COUNT(*)::int AS count FROM enrollments WHERE track = 'audit'")).count),
    averageProgressPercent: int(averages.average_progress),
    byProgram: byProgram.map((row) => ({
      programId: row.program_id,
      code: row.code,
      title: row.title,
      students: row.students,
      averageProgressPercent: row.average_progress,
    })),
  };
}

async function dashboardAttendance(db: Db): Promise<DashboardAttendanceDto> {
  const totals = await one(
    db,
    `SELECT COALESCE(SUM(watched_seconds), 0)::int AS watched, COALESCE(SUM(verified_seconds), 0)::int AS verified
     FROM attendance_sessions WHERE status IN ('in_progress', 'valid', 'flagged')`,
  );
  const counters = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'in_progress'
          AND last_heartbeat_at >= now() - interval '5 minutes') AS live_sessions,
       (SELECT COUNT(*)::int FROM attendance_challenges WHERE responded_at IS NULL AND deadline_at >= now()) AS pending_challenges,
       (SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'flagged') AS flagged_sessions`,
  );
  return {
    averageVerifiedPercent: computeAttendancePercent(int(totals.verified), int(totals.watched)),
    liveSessions: int(counters.live_sessions),
    pendingChallenges: int(counters.pending_challenges),
    flaggedSessions: int(counters.flagged_sessions),
  };
}

async function dashboardActivity(
  db: Db,
  monthStart: Date,
  visible: { students: boolean; certificates: boolean; exams: boolean },
): Promise<DashboardActivityDto> {
  const users = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL) AS users,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role = 'student') AS students,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role = 'auditor') AS auditors,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role IN ('teacher', 'pedagogical_lead', 'finance', 'admin')) AS staff,
       (SELECT COUNT(*)::int FROM users WHERE created_at >= $1 AND anonymized_at IS NULL) AS new_this_month`,
    [monthStart],
  );
  const exams = visible.exams
    ? await one(
        db,
        `SELECT
           (SELECT COUNT(*)::int FROM exam_sessions WHERE status = 'scheduled' AND session_at >= now()) AS upcoming,
           (SELECT COUNT(*)::int FROM exam_registrations WHERE status = 'registered'
              AND exam_session_id IN (SELECT id FROM exam_sessions WHERE status = 'ongoing')) AS awaiting_grade`,
      )
    : { upcoming: 0, awaiting_grade: 0 };
  const certificates = visible.certificates
    ? int((await one(db, "SELECT COUNT(*)::int AS count FROM certificates WHERE status = 'valid'")).count)
    : 0;
  const emails = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM email_jobs WHERE status = 'queued') AS queued,
       (SELECT COUNT(*)::int FROM email_jobs WHERE status = 'failed') AS failed`,
  );
  return {
    users: int(users.users),
    students: visible.students ? int(users.students) : 0,
    auditors: visible.students ? int(users.auditors) : 0,
    staff: int(users.staff),
    newThisMonth: int(users.new_this_month),
    upcomingExamSessions: int(exams.upcoming),
    registrationsAwaitingGrade: int(exams.awaiting_grade),
    certificatesIssued: certificates,
    emailsQueued: int(emails.queued),
    emailsFailed: int(emails.failed),
  };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

/** Encaissements, tels que le service financier les exporte. */
export async function paymentExportRows(db: Db, viewer: RoomViewer): Promise<PaymentExportRow[]> {
  if (!hasPermission(viewer.role, 'finance:export')) throw forbidden();
  const rows = await db.many<{
    receipt_number: string;
    received_at: Date;
    purpose: string;
    method: string;
    provider: string;
    amount_gnf: number;
    status: string;
    payer_account: string;
    program_code: string;
    program_title: string;
    student_name: string;
    student_email: string;
  }>(
    `SELECT pay.receipt_number, pay.received_at, pay.purpose, pay.method, pay.provider, pay.amount_gnf,
            pay.status, pay.payer_account, p.code AS program_code, p.title AS program_title,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM payments pay
     JOIN programs p ON p.id = pay.program_id
     JOIN users u ON u.id = pay.user_id
     ORDER BY pay.received_at DESC, pay.id DESC`,
  );
  return rows.map((row) => ({
    receiptNumber: row.receipt_number,
    receivedAt: row.received_at.toISOString(),
    purpose: row.purpose,
    method: row.method,
    provider: row.provider,
    amountGnf: row.amount_gnf,
    status: row.status,
    payerAccount: row.payer_account,
    programCode: row.program_code,
    programTitle: row.program_title,
    studentName: row.student_name,
    studentEmail: row.student_email,
  }));
}

/** Inscriptions, telles que la direction pédagogique les exporte. */
export async function enrollmentExportRows(db: Db, viewer: RoomViewer): Promise<EnrollmentExportRow[]> {
  if (!hasPermission(viewer.role, 'students:read_all')) throw forbidden();
  const rows = await db.many<{
    id: number;
    created_at: Date;
    status: string;
    track: string;
    payment_plan: string;
    progress_percent: number;
    watched_seconds: number;
    verified_seconds: number;
    blocked_reason: string | null;
    program_code: string;
    program_title: string;
    student_name: string;
    student_email: string;
  }>(
    `SELECT e.id, e.created_at, e.status, e.track, e.payment_plan, e.progress_percent, e.watched_seconds,
            e.verified_seconds, e.blocked_reason, p.code AS program_code, p.title AS program_title,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM enrollments e
     JOIN programs p ON p.id = e.program_id
     JOIN users u ON u.id = e.user_id
     WHERE u.anonymized_at IS NULL
     ORDER BY e.created_at DESC, e.id DESC`,
  );
  return rows.map((row) => ({
    enrollmentId: row.id,
    createdAt: row.created_at.toISOString(),
    status: row.status,
    track: row.track,
    paymentPlan: row.payment_plan,
    progressPercent: row.progress_percent,
    watchedSeconds: row.watched_seconds,
    verifiedSeconds: row.verified_seconds,
    blockedReason: row.blocked_reason ?? '',
    programCode: row.program_code,
    programTitle: row.program_title,
    studentName: row.student_name,
    studentEmail: row.student_email,
  }));
}
