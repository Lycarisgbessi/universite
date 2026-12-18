import { z } from 'zod';
import {
  EXAM_MAX_CAPACITY,
  EXAM_MAX_DURATION_MINUTES,
  EXAM_MIN_CAPACITY,
  EXAM_MIN_DURATION_MINUTES,
  EXAM_SESSION_STATUSES,
} from '../../shared/examRules.ts';
import { PageQuery } from '../http/validate.ts';
import { optional, PositiveId, required } from './common.ts';

/** Formulaires des examens en présentiel et des documents délivrés. */

const dateField = z.coerce.date({ error: 'Date de la session invalide.' });

const sessionFields = {
  title: required(160),
  sessionAt: dateField,
  durationMinutes: z
    .number({ error: 'Durée invalide.' })
    .int()
    .min(EXAM_MIN_DURATION_MINUTES, `Durée minimale : ${EXAM_MIN_DURATION_MINUTES} minutes.`)
    .max(EXAM_MAX_DURATION_MINUTES, `Durée maximale : ${EXAM_MAX_DURATION_MINUTES} minutes.`),
  locationCampus: required(120),
  roomNumber: optional(60),
  supervisorName: required(120),
  capacity: z
    .number({ error: 'Capacité invalide.' })
    .int()
    .min(EXAM_MIN_CAPACITY, 'Capacité minimale : un candidat.')
    .max(EXAM_MAX_CAPACITY, `Capacité maximale : ${EXAM_MAX_CAPACITY} candidats.`),
  notes: optional(2000),
};

export const ExamSessionCreateSchema = z
  .object({ programId: PositiveId, ...sessionFields })
  .extend({
    durationMinutes: sessionFields.durationMinutes.default(120),
    roomNumber: sessionFields.roomNumber.default(''),
    notes: sessionFields.notes.default(''),
  })
  .strict();
export type ExamSessionCreateInput = z.infer<typeof ExamSessionCreateSchema>;

/** La formation d'une session ne change pas : elle détermine inscrits, notes et documents. */
export const ExamSessionPatchSchema = z.object(sessionFields).strict().partial();
export type ExamSessionPatchInput = z.infer<typeof ExamSessionPatchSchema>;

export const ExamSessionStatusSchema = z
  .object({ status: z.enum(EXAM_SESSION_STATUSES, { error: 'État de session invalide.' }) })
  .strict();
export type ExamSessionStatusInput = z.infer<typeof ExamSessionStatusSchema>;

export const ExamSessionListQuerySchema = PageQuery.extend({
  programId: z.coerce.number({ error: 'Formation invalide.' }).int().positive().optional(),
  status: z.enum(EXAM_SESSION_STATUSES, { error: 'État de session invalide.' }).optional(),
});
export type ExamSessionListQuery = z.infer<typeof ExamSessionListQuerySchema>;

export const SearchQuerySchema = PageQuery.extend({
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const CandidateQuerySchema = z.object({
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
});

export const SessionIdParams = z.object({
  sessionId: z.coerce.number({ error: 'Session invalide.' }).int().positive(),
});

export const RegistrationIdParams = z.object({
  registrationId: z.coerce.number({ error: 'Inscription invalide.' }).int().positive(),
});

export const SessionUserParams = z.object({
  sessionId: z.coerce.number({ error: 'Session invalide.' }).int().positive(),
  userId: z.coerce.number({ error: 'Compte invalide.' }).int().positive(),
});

export const RegistrationUserSchema = z.object({ userId: PositiveId }).strict();

/** Présences constatées depuis la feuille d'émargement : seuls les absents sont cités. */
export const ExamAttendanceSchema = z
  .object({
    absentUserIds: z.array(PositiveId).max(EXAM_MAX_CAPACITY, 'Trop de comptes cités.'),
  })
  .strict();

/** Note sur 20, au centième près, et appréciation destinée au candidat. */
export const ExamGradeSchema = z
  .object({
    scoreOver20: z
      .number({ error: 'Note invalide.' })
      .min(0, 'La note ne peut pas être négative.')
      .max(20, 'La note est sur 20.')
      .refine((score) => Math.abs(score * 100 - Math.round(score * 100)) < 1e-6, 'Deux décimales au plus.'),
    comment: optional(2000).default(''),
  })
  .strict();
export type ExamGradeInput = z.infer<typeof ExamGradeSchema>;

export const AttestationRequestSchema = z.object({ programId: PositiveId }).strict();

export const CertificateAttestationSchema = z.object({ userId: PositiveId, programId: PositiveId }).strict();

/** Un retrait est toujours motivé : le motif est communiqué au porteur. */
export const CertificateRevokeSchema = z.object({ reason: required(500) }).strict();
export type CertificateRevokeInput = z.infer<typeof CertificateRevokeSchema>;

export const CertificateListQuerySchema = SearchQuerySchema.extend({
  programId: z.coerce.number({ error: 'Formation invalide.' }).int().positive(),
});

/** Code de vérification tel qu'il figure sur le document : numéro, suivi ou non du suffixe. */
export const VerificationCodeParams = z.object({
  code: z.string().trim().min(1, 'Code de vérification obligatoire.').max(80, 'Code de vérification invalide.'),
});
