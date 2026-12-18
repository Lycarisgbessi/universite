import { z } from 'zod';
import { SettingsPatchSchema } from '../../shared/settings.ts';

/**
 * Modification des réglages depuis le back-office : seuls les réglages envoyés changent.
 * La version lue doit accompagner le formulaire : deux administrateurs qui modifient
 * les réglages en même temps ne se remplacent pas sans le savoir.
 */

export const AdminSettingsPatchSchema = z
  .object({
    settings: SettingsPatchSchema,
    /** Version des réglages telle que lue ; nulle si aucun réglage n'a encore été modifié. */
    expectedUpdatedAt: z.string().max(40, 'Version des réglages invalide.').nullable(),
  })
  .strict();
export type AdminSettingsPatchInput = z.infer<typeof AdminSettingsPatchSchema>;
