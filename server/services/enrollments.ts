import {
  buildInstallmentSchedule,
  computeAttendancePercent,
  computeAuditStatus,
  computeInstallmentAccessBlocked,
  computeProgressPercent,
  isLessonOpenToTrack,
} from '../../shared/academicRules.ts';
import type {
  AuditInfoDto,
  EnrollmentDto,
  EnrollmentDisplayStatus,
  InstallmentDto,
} from '../../shared/api/enrollments.ts';
import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import { getSettings } from '../db/settings.ts';
import { insertRow, updateRow } from '../db/query-builder.ts';
import * as enrollments from '../db/repositories/enrollments.ts';
import { publishedLessonsByProgram } from '../db/repositories/lessons.ts';
import type { RuleLesson } from '../db/repositories/lessons.ts';
import { programsById } from '../db/repositories/programs.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import type { ProgramRow } from '../lib/serializers.ts';
import { logAudit } from './audit-log.ts';
import type { Actor } from './types.ts';

type EnrollmentRow = enrollments.EnrollmentRow;
type InstallmentRow = enrollments.InstallmentRow;

/** Motif de blocage enregistré avec l'inscription. */
export type BlockReason = 'late_installment' | 'manual';

export interface EnrollmentAccess {
  enrollment: EnrollmentRow | null;
  granted: 'none' | 'audit' | 'certified';
  blocked: 'audit_expired' | 'payment' | 'archived' | null;
}

/** Ouvre la voie d'audit libre d'une formation : aucun frais, durée fixée par la formation. */
export async function startAuditEnrollment(db: Db, userId: number, program: ProgramRow): Promise<EnrollmentRow> {
  if (!program.is_published) throw notFound('Formation introuvable.');
  if (!program.audit_eligible) {
    throw badRequest('Cette formation n’ouvre pas de voie d’audit libre.');
  }
  if (await enrollments.findEnrollment(db, userId, program.id)) {
    throw conflict('Vous êtes déjà inscrit à cette formation.');
  }

  const now = Date.now();
  return db.tx(async (tx) => {
    // Les inscriptions d'un même compte sont créées l'une après l'autre.
    await tx.execute('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (await enrollments.findEnrollment(tx, userId, program.id)) {
      throw conflict('Vous êtes déjà inscrit à cette formation.');
    }
    const enrollment = await insertRow<EnrollmentRow>(tx, 'enrollments', {
      user_id: userId,
      program_id: program.id,
      track: 'audit',
      status: 'active',
      payment_plan: 'full',
      audit_started_at: new Date(now),
      audit_expires_at: new Date(now + program.audit_days * 86_400_000),
      progress_percent: 0,
    });
    await tx.execute(
      `UPDATE users SET academic_status = 'auditeur', updated_at = now()
       WHERE id = $1 AND academic_status IN ('prospect', 'candidat')`,
      [userId],
    );
    return enrollment;
  });
}

export interface CertifiedActivation {
  enrollment: EnrollmentRow;
  /** Vrai si l'inscription a été créée (faux si une voie d'audit a été convertie). */
  created: boolean;
}

/**
 * Active l'inscription certifiante, au moment où le paiement est confirmé.
 * Une voie d'audit en cours est convertie : la progression de l'étudiant est conservée.
 * Doit s'exécuter dans la transaction du paiement.
 */
export async function activateCertifiedEnrollment(
  tx: Db,
  params: { userId: number; program: ProgramRow; plan: 'full' | 'installments'; paymentId: number; settings: Settings },
): Promise<CertifiedActivation> {
  const { userId, program, plan, paymentId, settings } = params;
  const existing = await enrollments.findEnrollment(tx, userId, program.id);
  let enrollment: EnrollmentRow;
  if (existing) {
    const updated = await updateRow<EnrollmentRow>(tx, 'enrollments', existing.id, {
      track: 'certified',
      status: existing.status === 'completed' ? 'completed' : 'active',
      payment_plan: plan,
      audit_started_at: null,
      audit_expires_at: null,
      blocked_reason: null,
    });
    if (!updated) throw notFound('Inscription introuvable.');
    enrollment = updated;
  } else {
    enrollment = await insertRow<EnrollmentRow>(tx, 'enrollments', {
      user_id: userId,
      program_id: program.id,
      track: 'certified',
      status: 'active',
      payment_plan: plan,
      progress_percent: 0,
    });
  }
  await tx.execute(
    `UPDATE users SET academic_status = 'etudiant_admis', updated_at = now()
     WHERE id = $1 AND academic_status IN ('prospect', 'candidat', 'auditeur')`,
    [userId],
  );
  // La voie certifiante ouvre plus de leçons que la voie d'audit : la progression est recalculée.
  await refreshProgress(tx, enrollment.id);

  if (plan === 'installments') {
    // Un seul échéancier par inscription : tout ancien planning en attente est retiré.
    await tx.execute("UPDATE installments SET status = 'cancelled' WHERE enrollment_id = $1 AND status = 'pending'", [
      enrollment.id,
    ]);
    const schedule = buildInstallmentSchedule(program.price_gnf, Date.now(), settings.installmentsDueDays);
    for (const line of schedule) {
      const isFirst = line.index === 1;
      await insertRow(tx, 'installments', {
        enrollment_id: enrollment.id,
        user_id: userId,
        program_id: program.id,
        installment_index: line.index,
        label: line.label,
        amount_gnf: line.amountGnf,
        due_at: new Date(line.dueDateIso),
        status: isFirst ? 'paid' : 'pending',
        paid_at: isFirst ? new Date() : null,
        payment_id: isFirst ? paymentId : null,
      });
    }
  }
  return { enrollment, created: !existing };
}

/**
 * Bloque ou débloque l'accès au cours selon le retard des échéances.
 * Un blocage décidé manuellement par le service financier n'est jamais levé ici.
 */
export async function refreshEnrollmentBlocking(
  tx: Db,
  enrollmentId: number,
  settings: Settings,
): Promise<EnrollmentRow> {
  const row = await tx.one<EnrollmentRow>('SELECT * FROM enrollments WHERE id = $1 FOR UPDATE', [enrollmentId]);
  if (!row) throw notFound('Inscription introuvable.');
  if (row.track !== 'certified') return row;

  const pending = await tx.many<InstallmentRow>(
    "SELECT * FROM installments WHERE enrollment_id = $1 AND status = 'pending' ORDER BY installment_index",
    [enrollmentId],
  );
  const result = computeInstallmentAccessBlocked(
    pending.map((installment) => ({ status: installment.status, dueDateIso: installment.due_at.toISOString() })),
    settings.installmentGraceDays,
    Date.now(),
  );

  const values: Record<string, unknown> = {};
  if (result.blocked && row.status === 'active') {
    values.status = 'blocked_payment';
    values.blocked_reason = 'late_installment';
  } else if (!result.blocked && row.status === 'blocked_payment' && row.blocked_reason === 'late_installment') {
    values.status = 'active';
    values.blocked_reason = null;
  }
  if (Object.keys(values).length === 0) return row;
  const updated = await updateRow<EnrollmentRow>(tx, 'enrollments', enrollmentId, values);
  if (!updated) throw notFound('Inscription introuvable.');
  return updated;
}

/**
 * Suspension décidée par le service financier, ou levée de cette suspension. À la levée,
 * l'accès ne revient que si aucune échéance ne dépasse le délai de grâce : le blocage
 * automatique prend alors le relais.
 */
export async function setManualEnrollmentBlock(
  db: Db,
  enrollmentId: number,
  input: { blocked: boolean; comment?: string },
  actor: Actor,
): Promise<{ enrollment: EnrollmentRow; action: 'enrollment.block' | 'enrollment.unblock'; stillBlocked: boolean }> {
  const comment = input.comment?.trim() || null;
  if (input.blocked && !comment) {
    throw badRequest('Le motif de la suspension est requis : il est consigné au journal.');
  }
  const settings = await getSettings(db);

  const result = await db.tx(async (tx) => {
    const row = await tx.one<EnrollmentRow>('SELECT * FROM enrollments WHERE id = $1 FOR UPDATE', [enrollmentId]);
    if (!row) throw notFound('Inscription introuvable.');
    if (row.track !== 'certified') {
      throw badRequest('Seule une inscription certifiante peut être suspendue pour motif financier.');
    }

    if (input.blocked) {
      if (row.status === 'blocked_payment' && row.blocked_reason === 'manual') {
        throw conflict('Cette inscription est déjà suspendue.');
      }
      if (row.status === 'archived' || row.status === 'completed') {
        throw conflict('Cette inscription est close : elle ne peut plus être suspendue.');
      }
      const updated = await updateRow<EnrollmentRow>(tx, 'enrollments', enrollmentId, {
        status: 'blocked_payment',
        blocked_reason: 'manual',
      });
      if (!updated) throw notFound('Inscription introuvable.');
      return { enrollment: updated, action: 'enrollment.block' as const, stillBlocked: true };
    }

    if (row.status !== 'blocked_payment' || row.blocked_reason !== 'manual') {
      throw conflict('Cette inscription n’est pas suspendue manuellement.');
    }
    const pending = await tx.many<InstallmentRow>(
      "SELECT * FROM installments WHERE enrollment_id = $1 AND status = 'pending'",
      [enrollmentId],
    );
    const late = computeInstallmentAccessBlocked(
      pending.map((installment) => ({ status: installment.status, dueDateIso: installment.due_at.toISOString() })),
      settings.installmentGraceDays,
      Date.now(),
    );
    const updated = await updateRow<EnrollmentRow>(
      tx,
      'enrollments',
      enrollmentId,
      late.blocked ? { blocked_reason: 'late_installment' } : { status: 'active', blocked_reason: null },
    );
    if (!updated) throw notFound('Inscription introuvable.');
    return { enrollment: updated, action: 'enrollment.unblock' as const, stillBlocked: late.blocked };
  });

  await logAudit(db, {
    actorId: actor.id,
    action: result.action,
    targetType: 'enrollment',
    targetId: enrollmentId,
    details: { comment, stillBlocked: result.stillBlocked, status: result.enrollment.status },
    ip: actor.ip,
  });
  return result;
}

export interface BlockingSweep {
  /** Inscriptions nouvellement suspendues pour retard d'échéance. */
  blocked: number;
  /** Inscriptions dont l'accès a été rétabli. */
  unblocked: number;
}

/**
 * Passage périodique : suspend l'accès des inscriptions dont une échéance dépasse le délai de
 * grâce, et le rétablit dès que la situation est régularisée. Les suspensions manuelles ne
 * sont jamais touchées.
 */
export async function sweepEnrollmentBlocking(db: Db, settings: Settings): Promise<BlockingSweep> {
  const rows = await db.many<{ id: number; status: EnrollmentRow['status'] }>(
    // Chaque inscription concernée est visitée une fois : celles qui ont une échéance en attente,
    // et celles déjà suspendues pour retard (elles doivent pouvoir être rétablies).
    `SELECT DISTINCT e.id, e.status FROM enrollments e
     WHERE e.track = 'certified' AND e.status IN ('active', 'blocked_payment')
       AND (e.blocked_reason IS NULL OR e.blocked_reason = 'late_installment')
       AND (e.blocked_reason = 'late_installment'
            OR EXISTS (SELECT 1 FROM installments i WHERE i.enrollment_id = e.id AND i.status = 'pending'))`,
  );
  const sweep: BlockingSweep = { blocked: 0, unblocked: 0 };
  for (const row of rows) {
    const after = await db.tx((tx) => refreshEnrollmentBlocking(tx, row.id, settings));
    if (row.status === 'active' && after.status === 'blocked_payment') sweep.blocked += 1;
    if (row.status === 'blocked_payment' && after.status === 'active') sweep.unblocked += 1;
  }
  return sweep;
}

/**
 * Droits d'accès d'un utilisateur à une formation, décidés par le serveur à chaque requête :
 * aucune information envoyée par le navigateur ne peut contourner un blocage ou une expiration.
 */
export async function resolveEnrollmentAccess(db: Db, userId: number, program: ProgramRow): Promise<EnrollmentAccess> {
  const enrollment = await enrollments.findEnrollment(db, userId, program.id);
  if (!enrollment) return { enrollment: null, granted: 'none', blocked: null };

  if (enrollment.track === 'audit' && enrollment.audit_started_at) {
    const audit = computeAuditStatus(enrollment.audit_started_at.toISOString(), program.audit_days, Date.now());
    if (audit.isExpired) return { enrollment, granted: 'audit', blocked: 'audit_expired' };
    return { enrollment, granted: 'audit', blocked: null };
  }
  if (enrollment.status === 'blocked_payment') {
    return { enrollment, granted: 'certified', blocked: 'payment' };
  }
  if (enrollment.status === 'archived') {
    return { enrollment, granted: 'certified', blocked: 'archived' };
  }
  return { enrollment, granted: 'certified', blocked: null };
}

function auditInfoOf(row: EnrollmentRow, auditDays: number): AuditInfoDto | null {
  if (row.track !== 'audit' || !row.audit_started_at) return null;
  const startedAt = row.audit_started_at.toISOString();
  const status = computeAuditStatus(startedAt, auditDays, Date.now());
  return {
    isActive: status.isActive,
    isExpired: status.isExpired,
    daysRemaining: status.daysRemaining,
    startedAt,
    endsAt: status.expiresAtIso,
  };
}

const LATE_REASONS = [
  'Votre accès est suspendu : une échéance de scolarité dépasse le délai de grâce. Régularisez votre situation pour retrouver vos cours.',
  'Accès suspendu par le service financier. Contactez la scolarité pour régulariser votre situation.',
];

function toInstallmentDto(row: InstallmentRow, graceDays: number): InstallmentDto {
  const dueMs = row.due_at.getTime();
  const daysLate = Math.max(0, Math.floor((Date.now() - dueMs) / 86_400_000));
  return {
    id: row.id,
    index: row.installment_index,
    label: row.label,
    amountGnf: row.amount_gnf,
    dueAt: row.due_at.toISOString(),
    status: row.status,
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    daysLate,
    beyondGrace: row.status === 'pending' && Date.now() - dueMs > graceDays * 86_400_000,
  };
}

/** Inscriptions d'un utilisateur, prêtes à être renvoyées par l'API. */
export async function toEnrollmentDtos(
  db: Db,
  userId: number,
  rows: EnrollmentRow[],
  settings: Settings,
): Promise<EnrollmentDto[]> {
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id),
  );
  const ids = rows.map((row) => row.id);
  const [completed, installments, attendance, published] = await Promise.all([
    enrollments.completedLessonIds(db, ids),
    enrollments.listInstallments(db, ids),
    enrollments.attendanceTotals(db, [userId]),
    publishedLessonsByProgram(
      db,
      rows.map((row) => row.program_id),
    ),
  ]);

  return rows.map((row) => {
    const program = programs.get(row.program_id);
    const audit = auditInfoOf(row, program?.audit_days ?? settings.auditDefaultDays);
    const status: EnrollmentDisplayStatus = audit?.isExpired ? 'audit_expired' : row.status;
    const totals = attendance.get(`${row.user_id}:${row.program_id}`);
    const completedLessonIds = completed.get(row.id) ?? [];
    return {
      id: row.id,
      programId: row.program_id,
      programTitle: program?.title ?? 'Formation supprimée',
      programCode: program?.code ?? '—',
      programSlug: program?.slug ?? '',
      programType: program?.type ?? 'cursus',
      track: row.track,
      status,
      blockedReason:
        status === 'blocked_payment'
          ? LATE_REASONS[row.blocked_reason === 'manual' ? 1 : 0]!
          : status === 'audit_expired'
            ? 'Votre période d’audit libre est terminée. Passez en voie certifiante pour conserver votre progression.'
            : null,
      paymentPlan: row.payment_plan,
      // Toujours recalculée : l’ajout ou le retrait d’une leçon change la part terminée.
      progressPercent: progressOf(row, completedLessonIds, published.get(row.program_id) ?? []),
      attendancePercent: computeAttendancePercent(totals?.verified_seconds ?? 0, totals?.watched_seconds ?? 0),
      completedLessonIds,
      audit,
      installments: (installments.get(row.id) ?? []).map((installment) =>
        toInstallmentDto(installment, settings.installmentGraceDays),
      ),
      totalHours: program?.total_hours ?? 0,
      minAttendancePercent: program?.min_attendance_percent ?? 75,
      createdAt: row.created_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  });
}

/**
 * Progression d’une inscription : part des leçons ouvertes à sa voie qui sont terminées.
 * Une leçon terminée puis retirée du cursus ne compte plus.
 */
export function progressOf(
  enrollment: Pick<EnrollmentRow, 'track'>,
  completedLessonIds: readonly number[],
  publishedLessons: readonly RuleLesson[],
): number {
  const open = new Set(
    publishedLessons.filter((lesson) => isLessonOpenToTrack(lesson, enrollment.track)).map((lesson) => lesson.id),
  );
  return computeProgressPercent(completedLessonIds.filter((id) => open.has(id)).length, open.size);
}

/** Recalcule et enregistre la progression d’une inscription (à appeler dans la transaction qui la modifie). */
export async function refreshProgress(tx: Db, enrollmentId: number): Promise<number> {
  const row = await enrollments.findEnrollmentById(tx, enrollmentId);
  if (!row) throw notFound('Inscription introuvable.');
  const [completed, published] = await Promise.all([
    enrollments.completedLessonIds(tx, [enrollmentId]),
    publishedLessonsByProgram(tx, [row.program_id]),
  ]);
  const percent = progressOf(row, completed.get(enrollmentId) ?? [], published.get(row.program_id) ?? []);
  if (percent !== row.progress_percent) {
    await tx.execute('UPDATE enrollments SET progress_percent = $2 WHERE id = $1', [enrollmentId, percent]);
  }
  return percent;
}
