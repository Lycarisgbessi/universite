import { z } from 'zod';
import { PageQuery } from '../http/validate.ts';

/** Filtres des journaux du back-office. Les bornes de dates sont des ISO 8601. */

const isoDate = z
  .string()
  .datetime({ offset: true, error: 'Date invalide (ISO 8601 attendu).' })
  .transform((value) => new Date(value));

export const AuditLogQuerySchema = PageQuery.extend({
  action: z.string().trim().max(80, 'Action trop longue.').optional(),
  actorId: z.coerce.number({ error: 'Auteur invalide.' }).int().positive().optional(),
  targetType: z.string().trim().max(60).optional(),
  targetId: z.string().trim().max(60).optional(),
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
  since: isoDate.optional(),
  until: isoDate.optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

export const SecurityLogQuerySchema = PageQuery.extend({
  eventType: z.string().trim().max(80, 'Événement trop long.').optional(),
  userId: z.coerce.number({ error: 'Compte invalide.' }).int().positive().optional(),
  severity: z.enum(['info', 'warning', 'critical'], { error: 'Gravité invalide.' }).optional(),
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
  since: isoDate.optional(),
  until: isoDate.optional(),
});
export type SecurityLogQuery = z.infer<typeof SecurityLogQuerySchema>;

export const EmailJobQuerySchema = PageQuery.extend({
  status: z
    .enum(['queued', 'sending', 'sent', 'failed', 'cancelled', 'bounced', 'suppressed'], { error: 'État invalide.' })
    .optional(),
  templateKey: z.string().trim().max(60).optional(),
  recipient: z.string().trim().max(160, 'Destinataire trop long.').default(''),
  since: isoDate.optional(),
  until: isoDate.optional(),
});
export type EmailJobQuery = z.infer<typeof EmailJobQuerySchema>;

export const EmailJobParams = z.object({
  jobId: z.coerce.number({ error: 'Message invalide.' }).int().positive(),
});
