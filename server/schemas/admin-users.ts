import { z } from 'zod';
import { validateInternationalPhone } from '../../shared/academicRules.ts';
import { ACADEMIC_STATUSES, ROLES } from '../../shared/roles.ts';
import { PageQuery } from '../http/validate.ts';
import { EmailSchema } from './auth.ts';
import { optional, required } from './common.ts';

/** Formulaires du back-office : comptes. */

/** Numéro au format international ; vide pour un compte d'équipe. Sans valeur par défaut : une modification partielle ne doit jamais l'effacer. */
const staffPhone = z
  .string()
  .trim()
  .max(30, 'Numéro de téléphone trop long.')
  .refine(
    (value) => value === '' || validateInternationalPhone(value),
    'Numéro de téléphone invalide (format international, « +224… »).',
  );

export const AdminUserListQuerySchema = PageQuery.extend({
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
  role: z.enum(ROLES, { error: 'Rôle invalide.' }).optional(),
  academicStatus: z.enum(ACADEMIC_STATUSES, { error: 'Statut invalide.' }).optional(),
  isActive: z.enum(['true', 'false'], { error: 'Filtre d’état invalide.' }).optional(),
  programId: z.coerce.number({ error: 'Formation invalide.' }).int().positive().optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

export const UserIdParams = z.object({
  userId: z.coerce.number({ error: 'Compte invalide.' }).int().positive(),
});

export const AdminUserCreateSchema = z
  .object({
    firstName: required(80),
    lastName: required(80),
    email: EmailSchema,
    phone: staffPhone.default(''),
    role: z.enum(ROLES, { error: 'Rôle invalide.' }),
    teacherTitle: optional(120).default(''),
    teacherBio: optional(2000).default(''),
  })
  .strict();
export type AdminUserCreateInput = z.infer<typeof AdminUserCreateSchema>;

export const AdminUserPatchSchema = z
  .object({
    firstName: required(80).optional(),
    lastName: required(80).optional(),
    phone: staffPhone.optional(),
    role: z.enum(ROLES, { error: 'Rôle invalide.' }).optional(),
    teacherTitle: optional(120).optional(),
    teacherBio: optional(2000).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Aucune modification.');
export type AdminUserPatchInput = z.infer<typeof AdminUserPatchSchema>;

/** Désactiver un compte exige un motif : il est communiqué à son titulaire. */
export const AdminUserStatusSchema = z
  .object({
    isActive: z.boolean({ error: 'État invalide.' }),
    reason: optional(500).default(''),
  })
  .strict()
  .refine((value) => value.isActive || value.reason.trim() !== '', {
    message: 'Un motif est requis pour désactiver un compte.',
    path: ['reason'],
  });
export type AdminUserStatusInput = z.infer<typeof AdminUserStatusSchema>;

export const AdminUserAcademicStatusSchema = z
  .object({ status: z.enum(ACADEMIC_STATUSES, { error: 'Statut invalide.' }) })
  .strict();
export type AdminUserAcademicStatusInput = z.infer<typeof AdminUserAcademicStatusSchema>;

/** Anonymiser un compte est irréversible : l'adresse exacte du compte doit être ressaisie. */
export const AdminUserAnonymizeSchema = z
  .object({ confirmEmail: z.string().trim().min(1, 'Saisissez l’adresse e-mail du compte pour confirmer.').max(160) })
  .strict();
export type AdminUserAnonymizeInput = z.infer<typeof AdminUserAnonymizeSchema>;
