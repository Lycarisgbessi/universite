import { z } from 'zod';
import { ENROLLMENT_STATUSES } from '../../shared/catalog.ts';
import { optional, PositiveId } from './common.ts';

export const AuditStartSchema = z.object({ programId: PositiveId });
export type AuditStartInput = z.infer<typeof AuditStartSchema>;

export const EnrollmentBlockSchema = z
  .object({
    blocked: z.boolean(),
    comment: optional(500).optional(),
  })
  .strict();
export type EnrollmentBlockInput = z.infer<typeof EnrollmentBlockSchema>;

export const AdminEnrollmentQuerySchema = z.object({
  programId: z.coerce.number().int().positive().optional(),
  status: z.enum(ENROLLMENT_STATUSES, { error: 'État d’inscription invalide.' }).optional(),
  q: z.string().trim().max(100).optional(),
});
export type AdminEnrollmentQuery = z.infer<typeof AdminEnrollmentQuerySchema>;
