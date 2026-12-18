import type { AdmissionStatus, EnrollmentStatus, EnrollmentTrack, ProgramType } from '../catalog.ts';
import type { ExamRegistrationStatus, ExamSessionStatus } from '../examRules.ts';
import type { CertificateDto } from './exams.ts';
import type { AcademicStatus, Role } from '../roles.ts';
import type { SETTING_FORM, Settings } from '../settings.ts';

/**
 * Back-office : comptes, journaux, réglages, tableaux de bord.
 * Toutes les valeurs sont celles que le serveur a constatées ; rien n'est calculé par le client.
 */

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------

/** Compte tel que l'administration le voit. */
export interface AdminUserSummaryDto {
  id: number;
  firstName: string;
  lastName: string;
  /** Nom affichable ; « Compte supprimé » pour un compte anonymisé. */
  displayName: string;
  email: string;
  /** Masqué pour qui ne gère pas les comptes. */
  phone: string | null;
  role: Role;
  academicStatus: AcademicStatus;
  emailVerified: boolean;
  isActive: boolean;
  deactivationReason: string | null;
  anonymizedAt: string | null;
  teacherTitle: string;
  createdAt: string;
  /** Dernière ouverture de session, toute session confondue. */
  lastSeenAt: string | null;
  enrollmentsCount: number;
  /** Faux tant que le titulaire n'a pas choisi son mot de passe (compte ouvert sur invitation). */
  passwordSet: boolean;
  lockedUntil: string | null;
}

export interface AdminUserPageDto {
  users: AdminUserSummaryDto[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminEnrollmentDto {
  id: number;
  program: { id: number; code: string; title: string; type: ProgramType };
  track: EnrollmentTrack;
  status: EnrollmentStatus;
  progressPercent: number;
  attendancePercent: number;
  blockedReason: string | null;
  createdAt: string;
  completedAt: string | null;
  auditExpiresAt: string | null;
}

export interface AdminExamRegistrationDto {
  id: number;
  status: ExamRegistrationStatus;
  convocationNumber: string;
  scoreOver20: number | null;
  certificateId: number | null;
  session: { id: number; title: string; sessionAt: string; status: ExamSessionStatus };
  program: { id: number; title: string };
}

export interface AdminUserDetailDto extends AdminUserSummaryDto {
  teacherBio: string;
  /** Sessions encore valides, tous appareils confondus. */
  activeSessions: number;
  enrollments: AdminEnrollmentDto[];
  examRegistrations: AdminExamRegistrationDto[];
  certificates: CertificateDto[];
  admission: { id: number; status: AdmissionStatus; program: { id: number; title: string } } | null;
  /** Encaissé par ce compte ; réservé au service financier. */
  payments: { count: number; totalGnf: number } | null;
}

export interface AdminUserCreatedDto {
  user: AdminUserSummaryDto;
  /** Code d'invitation déjà envoyé, et sa fin de validité ; nul si le rythme d'envoi l'a refusé. */
  invitation: { expiresAt: string; demoOtpCode?: string } | null;
  retryAfterSeconds: number | null;
}

/** Ce qu'a effacé l'anonymisation d'un compte : tout ce qui l'identifiait, à l'exception des écritures comptables. */
export interface AnonymizationReportDto {
  user: AdminUserSummaryDto;
  sessionsClosed: number;
  certificatesRemoved: number;
  examRegistrationsRemoved: number;
  /** Pièces d'admission, justificatifs de virement, images de contrôle, documents signés. */
  documentsRemoved: number;
  attendanceSessionsRemoved: number;
  messagesRemoved: number;
  /** Écritures comptables conservées (obligation légale), rattachées au compte anonyme. */
  paymentsKept: number;
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export interface SettingsChange {
  key: keyof Settings;
  from: unknown;
  to: unknown;
}

/** Réglages de la plateforme, avec ce qu'il faut pour les afficher et les modifier. */
export interface AdminSettingsDto {
  settings: Settings;
  /** Un réglage par entrée du formulaire : libellé, groupe, unité, nature et bornes. */
  form: typeof SETTING_FORM;
  /** Version lue ; à renvoyer telle quelle pour modifier, sous peine de voir sa modification refusée. */
  updatedAt: string | null;
  updatedBy: { id: number; name: string } | null;
  /** Réglages qui viennent de changer ; vide hors d'une réponse à une modification. */
  changes: SettingsChange[];
}

// ---------------------------------------------------------------------------
// Journaux
// ---------------------------------------------------------------------------

export interface AuditLogEntryDto {
  id: number;
  at: string;
  actor: { id: number; name: string } | null;
  action: string;
  targetType: string;
  targetId: string;
  details: unknown;
  ip: string;
}

export interface AuditLogPageDto {
  entries: AuditLogEntryDto[];
  total: number;
  page: number;
  limit: number;
}

export type SecuritySeverityDto = 'info' | 'warning' | 'critical';

export interface SecurityLogEntryDto {
  id: number;
  at: string;
  user: { id: number; name: string } | null;
  /** Adresse citée par l'événement, hors compte identifié. */
  email: string | null;
  eventType: string;
  severity: SecuritySeverityDto;
  ip: string;
  device: string;
  details: string;
  requestId: string | null;
}

export interface SecurityLogPageDto {
  entries: SecurityLogEntryDto[];
  total: number;
  page: number;
  limit: number;
}

export type EmailJobStatusDto = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'bounced' | 'suppressed';

export interface EmailJobDto {
  id: number;
  at: string;
  recipientEmail: string;
  recipientName: string;
  templateKey: string;
  subject: string;
  /** Corps texte ; nul pour un message dont le corps a été retiré (secret, envoi échoué, compte anonymisé). */
  textBody: string | null;
  status: EmailJobStatusDto;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  sentAt: string | null;
  error: string | null;
}

export interface EmailJobPageDto {
  jobs: EmailJobDto[];
  total: number;
  page: number;
  limit: number;
}

/** Ce qu'une relance d'envoi a fait du message. */
export interface EmailRetryOutcomeDto {
  job: EmailJobDto;
  /** Le message repart ; sinon le motif est dans son erreur. */
  requeued: boolean;
}

// ---------------------------------------------------------------------------
// Tableau de bord et exports
// ---------------------------------------------------------------------------

export interface DashboardRevenueDto {
  /** Total encaissé, toutes périodes. */
  totalGnf: number;
  paymentsCount: number;
  /** Encaissé depuis le début du mois en cours. */
  monthGnf: number;
  /** Commandes qui attendent : en attente de paiement ou de vérification de virement. */
  pendingOrders: number;
  /** Justificatifs de virement à examiner. */
  proofsToReview: number;
  byMethod: Array<{ method: string; count: number; totalGnf: number }>;
}

export interface DashboardEnrollmentsDto {
  active: number;
  completed: number;
  archived: number;
  blockedPayment: number;
  auditors: number;
  /** Progression moyenne des inscriptions actives, en pourcentage. */
  averageProgressPercent: number;
  /** Par formation, les plus suivies d'abord. */
  byProgram: Array<{
    programId: number;
    code: string;
    title: string;
    students: number;
    averageProgressPercent: number;
  }>;
}

export interface DashboardAttendanceDto {
  /** Taux d'assiduité vérifié, tous suivis confondus. */
  averageVerifiedPercent: number;
  /** Séances de suivi ouvertes en ce moment. */
  liveSessions: number;
  /** Contrôles de présence sans réponse en attente. */
  pendingChallenges: number;
  /** Séances marquées suspects. */
  flaggedSessions: number;
}

export interface DashboardActivityDto {
  users: number;
  students: number;
  auditors: number;
  staff: number;
  /** Comptes créés depuis le début du mois. */
  newThisMonth: number;
  upcomingExamSessions: number;
  registrationsAwaitingGrade: number;
  certificatesIssued: number;
  emailsQueued: number;
  emailsFailed: number;
}

/** Ce que le back-office restitue, en temps réel : revenus, inscriptions, assiduité, activité. */
export interface DashboardDto {
  generatedAt: string;
  revenue: DashboardRevenueDto;
  enrollments: DashboardEnrollmentsDto;
  attendance: DashboardAttendanceDto;
  activity: DashboardActivityDto;
}

/** Ligne d'un export comptable des encaissements. */
export interface PaymentExportRow {
  receiptNumber: string;
  receivedAt: string;
  purpose: string;
  method: string;
  provider: string;
  amountGnf: number;
  status: string;
  payerAccount: string;
  programCode: string;
  programTitle: string;
  studentName: string;
  studentEmail: string;
}

/** Ligne d'un export des inscriptions. */
export interface EnrollmentExportRow {
  enrollmentId: number;
  createdAt: string;
  status: string;
  track: string;
  paymentPlan: string;
  progressPercent: number;
  watchedSeconds: number;
  verifiedSeconds: number;
  blockedReason: string;
  programCode: string;
  programTitle: string;
  studentName: string;
  studentEmail: string;
}
