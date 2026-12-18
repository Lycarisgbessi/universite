import type { LessonKind } from '../catalog.ts';
import type { CapturePolicy, SessionStatus } from '../attendanceRules.ts';

/** Suivi de présence, tel que l'API le renvoie. */

export interface AttendanceSessionDto {
  id: number;
  lessonId: number;
  status: SessionStatus;
  startedAt: string;
  endedAt: string | null;
  /** Temps suivi dans de bonnes conditions (onglet visible, utilisateur actif, caméra allumée). */
  watchedSeconds: number;
  /** Temps suivi couvert par un contrôle de présence réussi. */
  verifiedSeconds: number;
  /** Temps exigé pour valider la leçon. */
  requiredSeconds: number;
  /** Cadence à laquelle le navigateur doit signaler sa présence. */
  heartbeatIntervalSec: number;
  tabSwitches: number;
  inactivityEvents: number;
  challengesTotal: number;
  challengesFailed: number;
  /** Le contrôle de présence lancé à l'ouverture de la séance a été réussi. */
  initialCheckPassed: boolean;
  /** Anomalies signalées, à examiner par l'équipe pédagogique. */
  flagged: boolean;
}

/** État du navigateur et de l'utilisateur, déclaré à chaque signal de présence. */
export interface PresenceSignalsDto {
  visible: boolean;
  active: boolean;
  camera: boolean;
}

/** Contrôle de présence lancé par le serveur, auquel le navigateur doit répondre avant l'échéance. */
export interface ChallengeDto {
  id: number;
  /** Preuve que le navigateur a bien reçu ce contrôle : à renvoyer avec la réponse. */
  nonce: string;
  issuedAt: string;
  deadlineAt: string;
}

/** Règles du suivi communiquées au navigateur pour qu'il s'y conforme. */
export interface TrackingDto {
  challengeIntervalMinSec: number;
  challengeIntervalMaxSec: number;
  /** Délai laissé pour répondre à un contrôle. */
  challengeResponseSec: number;
  /** Quelles images de contrôle sont conservées. */
  capturePolicy: CapturePolicy;
  captureRetentionDays: number;
}

export interface StartAttendanceDto {
  session: AttendanceSessionDto;
  /** Premier contrôle de présence, lancé dès l'ouverture. */
  challenge: ChallengeDto | null;
  tracking: TrackingDto;
}

export interface HeartbeatDto {
  sessionId: number;
  /** Temps suivi sur la leçon, toutes séances confondues. */
  watchedSeconds: number;
  /** Temps vérifié de cette séance. */
  verifiedSeconds: number;
  requiredSeconds: number;
  /** Ce signal a crédité du temps (faux si l'onglet est caché, l'utilisateur inactif ou la caméra coupée). */
  credited: boolean;
  /** Contrôle en attente de réponse, le cas échéant. */
  challenge: ChallengeDto | null;
}

export interface ChallengeResponseDto {
  challenge: { id: number; passed: boolean; respondedAt: string };
  session: AttendanceSessionDto;
  /** Une image de contrôle est attendue pour ce contrôle. */
  captureRequired: boolean;
  /** Dernier moment pour transmettre l'image de contrôle. */
  captureDeadlineAt: string | null;
}

export interface CaptureStoredDto {
  challengeId: number;
  capturedAt: string;
  /** Date à laquelle l'image est détruite. */
  deletedAfter: string;
}

export interface AttendanceConsentDto {
  /** Le compte a-t-il donné son accord au contrôle d'assiduité par webcam ? */
  given: boolean;
  recordedAt: string;
}

export interface AttendanceEventDto {
  id: number;
  kind: string;
  at: string;
  details: Record<string, unknown>;
}

export interface ChallengeRecordDto {
  id: number;
  issuedAt: string;
  deadlineAt: string;
  respondedAt: string | null;
  /** Null tant que la réponse n'est pas arrivée ou que l'expiration n'est pas constatée. */
  passed: boolean | null;
  /** Échéance passée sans réponse. */
  unanswered: boolean;
  /** Score de vie annoncé par le navigateur (0 à 1), s'il en fournit un. */
  livenessScore: number | null;
  captureAvailable: boolean;
}

export interface AttendanceSessionDetailDto {
  session: AttendanceSessionDto;
  lesson: { id: number; title: string; kind: LessonKind };
  program: { id: number; title: string };
  student: { id: number; name: string };
  events: AttendanceEventDto[];
  challenges: ChallengeRecordDto[];
}

export interface AttendanceStudentRowDto {
  enrollmentId: number;
  /** Nom affiché (« Compte supprimé » et adresse vide pour un compte anonymisé). */
  student: { id: number; name: string; email: string };
  track: 'audit' | 'certified';
  sessions: number;
  watchedSeconds: number;
  verifiedSeconds: number;
  attendancePercent: number;
  flaggedSessions: number;
  tabSwitches: number;
  inactivityEvents: number;
  challengesTotal: number;
  challengesFailed: number;
  lastWatchedAt: string | null;
}

export interface AttendanceProgramPageDto {
  program: { id: number; code: string; title: string; minAttendancePercent: number };
  students: AttendanceStudentRowDto[];
  /** Moyennes de la formation, calculées sur les étudiants ayant suivi au moins une séance. */
  summary: {
    studentsWithAttendance: number;
    watchedSeconds: number;
    verifiedSeconds: number;
    attendancePercent: number;
    flaggedSessions: number;
  };
  total: number;
  page: number;
  limit: number;
}

export interface AttendanceSessionListItemDto extends AttendanceSessionDto {
  lessonTitle: string;
}

export interface AttendanceSessionPageDto {
  sessions: AttendanceSessionListItemDto[];
  total: number;
  page: number;
  limit: number;
}

/** Séances d'un inscrit dans une formation, pour l'équipe pédagogique. */
export interface EnrollmentAttendancePageDto {
  enrollment: { id: number; track: 'audit' | 'certified' };
  student: { id: number; name: string; email: string };
  program: { id: number; title: string; minAttendancePercent: number };
  summary: { watchedSeconds: number; verifiedSeconds: number; attendancePercent: number };
  sessions: AttendanceSessionListItemDto[];
  total: number;
  page: number;
  limit: number;
}

export interface MyAttendanceDto {
  programId: number;
  watchedSeconds: number;
  verifiedSeconds: number;
  attendancePercent: number;
  /** Taux exigé par la formation pour se présenter à la certification. */
  minAttendancePercent: number;
  attendanceRequiredMet: boolean;
  consentGiven: boolean;
  /** Vingt séances les plus récentes. */
  sessions: AttendanceSessionListItemDto[];
}
