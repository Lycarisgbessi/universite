import type { EnrollmentStatus, EnrollmentTrack, ProgramType } from '../catalog.ts';

/** Inscription d'un utilisateur à une formation, telle que l'API la renvoie. */

export interface InstallmentDto {
  id: number;
  index: number;
  label: string;
  amountGnf: number;
  dueAt: string;
  status: 'pending' | 'paid' | 'cancelled';
  paidAt: string | null;
  /** Jours de retard à la date du jour (0 si l'échéance n'est pas dépassée). */
  daysLate: number;
  /** Cette échéance est-elle au-delà du délai de grâce (elle bloque alors l'accès au cours) ? */
  beyondGrace: boolean;
}

export interface AuditInfoDto {
  isActive: boolean;
  isExpired: boolean;
  daysRemaining: number;
  startedAt: string;
  endsAt: string;
}

/** « audit_expired » n'est pas stocké : il découle de la date de fin de la voie d'audit. */
export type EnrollmentDisplayStatus = EnrollmentStatus | 'audit_expired';

export interface EnrollmentDto {
  id: number;
  programId: number;
  programTitle: string;
  programCode: string;
  programSlug: string;
  programType: ProgramType;
  track: EnrollmentTrack;
  status: EnrollmentDisplayStatus;
  /** Mot du blocage, exprimé pour l'étudiant (vide si aucun blocage). */
  blockedReason: string | null;
  paymentPlan: 'full' | 'installments';
  progressPercent: number;
  attendancePercent: number;
  completedLessonIds: number[];
  audit: AuditInfoDto | null;
  installments: InstallmentDto[];
  totalHours: number;
  minAttendancePercent: number;
  createdAt: string;
  completedAt: string | null;
}
