import { z } from 'zod';
import { ADMISSION_STATUSES, DOCUMENT_TYPES } from '../../shared/catalog.ts';
import { optional, PositiveId } from './common.ts';

/** Une pièce du dossier, déjà versée sur le serveur (identifiant du fichier obtenu par le versement). */
export const AdmissionDocumentInputSchema = z.object({
  docType: z.enum(DOCUMENT_TYPES, { error: 'Type de pièce invalide.' }),
  mediaId: PositiveId,
});

export const AdmissionCreateSchema = z
  .object({
    programId: PositiveId,
    motivationNote: z
      .string()
      .trim()
      .min(30, 'Votre note de motivation est trop courte (30 caractères au minimum).')
      .max(4000),
    // Le dossier peut être déposé incomplet : l'étudiant le complète ensuite.
    documents: z.array(AdmissionDocumentInputSchema).max(30).default([]),
  })
  .strict();
export type AdmissionCreateInput = z.infer<typeof AdmissionCreateSchema>;

export const AdmissionDocumentsSchema = z
  .object({
    documents: z
      .array(AdmissionDocumentInputSchema)
      .min(1, 'Ajoutez au moins une pièce.')
      .max(30, 'Un dossier ne peut comporter plus de 30 pièces.'),
  })
  .strict();
export type AdmissionDocumentsInput = z.infer<typeof AdmissionDocumentsSchema>;

/** Un refus est toujours motivé : le motif est communiqué à l'étudiant. */
export const AdmissionDocumentReviewSchema = z
  .object({
    status: z.enum(['valid', 'rejected'], { error: 'Décision de revue invalide.' }),
    comment: optional(500).optional(),
  })
  .strict()
  .refine((value) => value.status !== 'rejected' || !!value.comment?.trim(), {
    error: 'Le motif du refus est indispensable : il est communiqué à l’étudiant.',
    path: ['comment'],
  });
export type AdmissionDocumentReviewInput = z.infer<typeof AdmissionDocumentReviewSchema>;

export const AdmissionDecisionSchema = z
  .object({
    decision: z.enum(['validated', 'rejected'], { error: 'Décision invalide.' }),
    comment: optional(1000).optional(),
  })
  .strict()
  .refine((value) => value.decision !== 'rejected' || !!value.comment?.trim(), {
    error: 'Un refus d’admission doit être motivé : le motif est communiqué au candidat.',
    path: ['comment'],
  });
export type AdmissionDecisionInput = z.infer<typeof AdmissionDecisionSchema>;

export const AdmissionListQuerySchema = z.object({
  status: z.enum(ADMISSION_STATUSES, { error: 'État de dossier invalide.' }).optional(),
  programId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(100).optional(),
});
export type AdmissionListQuery = z.infer<typeof AdmissionListQuerySchema>;
