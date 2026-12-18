import type { ProgramType } from '../catalog.ts';
import type { CertificateDocType, CertificateStatus, ExamRegistrationStatus, ExamSessionStatus } from '../examRules.ts';

/** Sessions d'examen en présentiel, inscriptions, résultats et certificats, tels que l'API les renvoie. */

export interface ExamSessionSummaryDto {
  id: number;
  title: string;
  sessionAt: string;
  endsAt: string;
  durationMinutes: number;
  locationCampus: string;
  roomNumber: string;
  supervisorName: string;
  status: ExamSessionStatus;
  resultsPublishedAt: string | null;
}

export interface ExamSessionDto extends ExamSessionSummaryDto {
  program: { id: number; code: string; title: string; type: ProgramType };
  capacity: number;
  notes: string;
  registrationOpen: boolean;
  registrationClosesAt: string;
  /** Inscrits dont l'inscription n'est pas annulée. */
  seatsTaken: number;
  counts: { present: number; graded: number; validated: number; absent: number };
  /** Ce que le compte qui consulte peut faire sur cette session. */
  permissions: { manage: boolean; grade: boolean; validate: boolean };
}

export interface ExamSessionPageDto {
  sessions: ExamSessionDto[];
  total: number;
  page: number;
  limit: number;
}

export interface ExamStudentBriefDto {
  id: number;
  name: string;
  email: string;
}

/** Conditions académiques d'un inscrit à la certification, hors note d'examen et validation. */
export interface ExamReadinessDto {
  progressPercent: number;
  attendancePercent: number;
  minAttendancePercent: number;
  eligible: boolean;
  reasons: string[];
}

export interface ExamRegistrationDto {
  id: number;
  session: ExamSessionSummaryDto;
  program: { id: number; code: string; title: string; type: ProgramType };
  student: ExamStudentBriefDto;
  convocationNumber: string;
  status: ExamRegistrationStatus;
  summonedAt: string | null;
  attendanceSigned: boolean;
  signedBy: { id: number; name: string } | null;
  scoreOver20: number | null;
  gradedAt: string | null;
  gradedBy: { id: number; name: string } | null;
  teacherComment: string;
  validatedAt: string | null;
  validatedBy: { id: number; name: string } | null;
  certificateId: number | null;
  createdAt: string;
  readiness: ExamReadinessDto;
}

export interface ExamRegistrationPageDto {
  registrations: ExamRegistrationDto[];
  total: number;
  page: number;
  limit: number;
}

export interface ExamCandidateDto {
  id: number;
  name: string;
  email: string;
  readiness: ExamReadinessDto;
}

export interface ExamCandidatePageDto {
  candidates: ExamCandidateDto[];
  total: number;
}

/** Session d'examen ouverte aux inscrits d'une formation, vue par un étudiant. */
export interface MyExamSessionDto extends ExamSessionSummaryDto {
  seatsLeft: number;
  registrationOpen: boolean;
  registrationClosesAt: string;
  /** Son inscription à cette session, sauf si elle est annulée. */
  registration: { id: number; convocationNumber: string; status: ExamRegistrationStatus } | null;
}

export interface MyExamProgramDto {
  program: { id: number; code: string; title: string; type: ProgramType };
  readiness: ExamReadinessDto;
  sessions: MyExamSessionDto[];
}

export interface MyExamsDto {
  programs: MyExamProgramDto[];
}

export interface MyExamRegistrationDto {
  id: number;
  status: ExamRegistrationStatus;
  convocationNumber: string;
  exam: ExamSessionSummaryDto;
  program: { id: number; code: string; title: string };
  /** Nuls tant que les résultats de la session ne sont pas publiés. */
  scoreOver20: number | null;
  teacherComment: string | null;
  mention: string | null;
  certificateId: number | null;
}

export interface MyExamRegistrationsDto {
  registrations: MyExamRegistrationDto[];
}

export interface CertificateDto {
  id: number;
  certificateNumber: string;
  /** Code à saisir ou à flasher pour la vérification publique : numéro et suffixe. */
  verificationCode: string;
  docType: CertificateDocType;
  docTitle: string;
  holderName: string;
  program: { id: number; code: string; title: string; level: string; type: ProgramType };
  issuedAt: string;
  mention: string | null;
  finalScore: number | null;
  totalHours: number;
  /** Taux d'assiduité webcam vérifié, en pourcentage. */
  attendanceRate: number;
  hoursFollowed: number | null;
  examDate: string | null;
  status: CertificateStatus;
  revokedAt: string | null;
  /** Motif du retrait : connu du porteur et de l'administration seulement. */
  revocationReason: string | null;
}

export interface MyCertificatesDto {
  certificates: CertificateDto[];
}

export interface CertificatePageDto {
  certificates: CertificateDto[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Vérification publique. Le numéro seul confirme qu'un document existe, qu'il est en vigueur
 * et que sa signature est authentique ; le suffixe imprimé sur le document ouvre le détail
 * (porteur, mention, note).
 */
/** Contenu signé d'un certificat : des faits publics, figés à la délivrance, sous forme canonique. */
export interface CertificatePayloadDto {
  v: 1;
  number: string;
  docType: CertificateDocType;
  holder: string;
  program: { code: string; title: string; level: string; type: ProgramType };
  organization: string;
  issuedAt: string;
  mention: string | null;
  finalScore: number | null;
  totalHours: number;
  attendanceRate: number;
  hoursFollowed: number | null;
  /** Jour de l'examen (AAAA-MM-JJ) ; null pour une attestation d'assiduité. */
  examDate: string | null;
}

export interface CertificateVerificationDto {
  /** Vrai seulement si le document est en vigueur et sa signature vérifiée. */
  valid: boolean;
  status: 'valid' | 'revoked' | 'invalid';
  /** Contenu signé et signature, pour vérifier sans dépendre de la plateforme. */
  payload: CertificatePayloadDto | null;
  signature: string | null;
  certificate: {
    certificateNumber: string;
    docType: CertificateDocType;
    docTitle: string;
    programTitle: string;
    issuedAt: string;
    revokedAt: string | null;
    /** Ouverts seulement si le suffixe fourni est celui du document. */
    holderName?: string;
    mention?: string | null;
    finalScore?: number | null;
    totalHours?: number;
    attendanceRate?: number;
    hoursFollowed?: number | null;
  } | null;
}

export interface VerificationKeyDto {
  algorithm: 'Ed25519';
  publicKeyPem: string;
  /** Empreinte lisible de la clé publique, imprimable sur les documents. */
  fingerprint: string;
  /** Forme du contenu signé : JSON canonique (clés triées, sans espacement), en UTF-8. */
  canonicalization: string;
}
