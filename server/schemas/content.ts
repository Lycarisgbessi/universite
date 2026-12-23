import { z } from 'zod';
import { LESSON_KINDS } from '../../shared/catalog.ts';
import { PageQuery } from '../http/validate.ts';
import { PositiveId, optional, required } from './common.ts';

/** Formulaires du contenu pédagogique : éditeur, SCORM, webinaires, messagerie. */

const statusSchema = z.enum(['draft', 'published'], { error: 'État invalide.' });

export const TeachingModuleCreateSchema = z
  .object({
    title: required(160),
    description: optional(2000).default(''),
    sequentialUnlock: z.boolean({ error: 'Déverrouillage séquentiel invalide.' }).default(true),
  })
  .strict();
export type TeachingModuleCreateInput = z.infer<typeof TeachingModuleCreateSchema>;

export const TeachingModulePatchSchema = z
  .object({
    title: required(160).optional(),
    description: optional(2000).optional(),
    sequentialUnlock: z.boolean({ error: 'Déverrouillage séquentiel invalide.' }).optional(),
    scormPackageId: z.union([PositiveId, z.null()], { error: 'Contenu SCORM invalide.' }).optional(),
  })
  .strict();
export type TeachingModulePatchInput = z.infer<typeof TeachingModulePatchSchema>;

export const TeachingLessonCreateSchema = z
  .object({
    kind: z.enum(LESSON_KINDS, { error: 'Nature de leçon inconnue.' }),
    title: required(200),
    orderIndex: z.number({ error: 'Ordre invalide.' }).int().min(1).max(999).optional(),
    auditAccessible: z.boolean({ error: 'Accès audit invalide.' }).default(false),
    status: statusSchema.default('draft'),
    durationMinutes: z.number({ error: 'Durée invalide.' }).int().min(1).max(1440).default(15),
    contentBody: optional(20_000).default(''),
    documentTitle: optional(160).optional(),
    externalUrl: z.string().trim().max(600, 'Lien trop long.').optional(),
    webinarDate: z.string().max(40).optional(),
    quiz: z.unknown().optional(),
  })
  .strict();
export type TeachingLessonCreateInput = z.infer<typeof TeachingLessonCreateSchema>;

export const TeachingLessonPatchSchema = TeachingLessonCreateSchema.omit({ kind: true }).partial().strict();
export type TeachingLessonPatchInput = z.infer<typeof TeachingLessonPatchSchema>;

/** Rattachement d'un média déjà téléversé en direct (navigateur → stockage objet). */
export const LessonMediaFromExistingSchema = z
  .object({
    mediaId: z.coerce.number({ error: 'Média invalide.' }).int().positive(),
  })
  .strict();
export type LessonMediaFromExistingInput = z.infer<typeof LessonMediaFromExistingSchema>;

export const ProgramIdParams = z.object({
  programId: z.coerce.number({ error: 'Formation invalide.' }).int().positive(),
});

export const ModuleIdParams = z.object({
  moduleId: z.coerce.number({ error: 'Module invalide.' }).int().positive(),
});

export const LessonIdParams = z.object({
  lessonId: z.coerce.number({ error: 'Leçon invalide.' }).int().positive(),
});

export const ScormIdParams = z.object({
  packageId: z.coerce.number({ error: 'Contenu SCORM invalide.' }).int().positive(),
});

const isoDate = z.coerce.date({ error: 'Date invalide.' });

export const WebinarCreateSchema = z
  .object({
    title: required(160),
    description: optional(2000).default(''),
    startsAt: isoDate,
    durationMinutes: z.number({ error: 'Durée invalide.' }).int().min(10).max(600).default(60),
    joinUrl: z
      .string()
      .trim()
      .max(600, 'Lien trop long.')
      .refine(
        (value) => value === '' || /^https:\/\//i.test(value),
        'Un lien de classe virtuelle ne s’ouvre qu’en HTTPS.',
      )
      .default(''),
    moduleId: PositiveId.optional(),
  })
  .strict();
export type WebinarCreateInput = z.infer<typeof WebinarCreateSchema>;

export const WebinarPatchSchema = z
  .object({
    title: required(160).optional(),
    description: optional(2000).optional(),
    startsAt: isoDate.optional(),
    durationMinutes: z.number({ error: 'Durée invalide.' }).int().min(10).max(600).optional(),
    joinUrl: z
      .string()
      .trim()
      .max(600, 'Lien trop long.')
      .refine(
        (value) => value === '' || /^https:\/\//i.test(value),
        'Un lien de classe virtuelle ne s’ouvre qu’en HTTPS.',
      )
      .optional(),
    status: z.enum(['scheduled', 'live', 'completed', 'cancelled'], { error: 'État invalide.' }).optional(),
  })
  .strict();
export type WebinarPatchInput = z.infer<typeof WebinarPatchSchema>;

export const WebinarIdParams = z.object({
  webinarId: z.coerce.number({ error: 'Webinaire invalide.' }).int().positive(),
});

export const ScormRuntimeSchema = z
  .object({
    method: z.enum(['get', 'commit'], { error: 'Méthode inconnue.' }),
    runtime: z.record(z.string(), z.string().max(4096, 'Valeur trop longue.')).optional(),
  })
  .strict();
export type ScormRuntimeInput = z.infer<typeof ScormRuntimeSchema>;

export const ScormPackageIdParams = z.object({
  packageId: z.coerce.number({ error: 'Contenu SCORM invalide.' }).int().positive(),
});

export const MessageSendSchema = z.object({ body: required(2000) }).strict();
export type MessageSendInput = z.infer<typeof MessageSendSchema>;

export const StudentIdParams = z.object({
  studentId: z.coerce.number({ error: 'Étudiant invalide.' }).int().positive(),
});

export const TeachingProgramQuery = PageQuery;
