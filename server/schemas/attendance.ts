import { z } from 'zod';
import { PageQuery } from '../http/validate.ts';

/**
 * État déclaré par le navigateur à chaque signal de présence. Les trois états sont
 * obligatoires : un état omis ne pourrait pas être distingué d'un état favorable.
 */
export const PresenceSignalsSchema = z
  .object({
    visible: z.boolean({ error: 'Visibilité de l’onglet obligatoire.' }),
    active: z.boolean({ error: 'Activité de l’utilisateur obligatoire.' }),
    camera: z.boolean({ error: 'État de la caméra obligatoire.' }),
  })
  .strict();
export type PresenceSignalsInput = z.infer<typeof PresenceSignalsSchema>;

/** Réponse du navigateur à un contrôle de présence lancé par le serveur. */
export const ChallengeResponseSchema = z
  .object({
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, 'Réponse incohérente avec le contrôle de présence en cours.'),
    passed: z.boolean({ error: 'Résultat du contrôle obligatoire.' }),
    livenessScore: z.number({ error: 'Score de vie invalide.' }).min(0).max(1).optional(),
  })
  .strict();
export type ChallengeResponseInput = z.infer<typeof ChallengeResponseSchema>;

/** Accord ou retrait explicite du contrôle d'assiduité par webcam : la décision doit être exprimée. */
export const AttendanceConsentSchema = z
  .object({
    accepted: z.boolean({ error: 'Votre décision est obligatoire.' }),
  })
  .strict();
export type AttendanceConsentInput = z.infer<typeof AttendanceConsentSchema>;

export const ProgramIdQuery = z.object({
  programId: z.coerce.number({ error: 'Formation invalide.' }).int().positive(),
});

/** Liste des étudiants d'une formation, avec recherche par nom ou adresse e-mail. */
export const AttendanceStudentQuerySchema = PageQuery.extend({
  search: z.string().trim().max(100, 'Recherche trop longue.').default(''),
});
export type AttendanceStudentQuery = z.infer<typeof AttendanceStudentQuerySchema>;
