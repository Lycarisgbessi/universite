import { z } from 'zod';
import { ACTIVE_PAYMENT_METHODS, PAYMENT_PURPOSES } from '../../shared/payments.ts';
import { PositiveId } from './common.ts';

/**
 * Demande de commande de paiement. Aucun montant n'est accepté du navigateur : le serveur
 * le détermine toujours d'après les prix enregistrés et la situation de l'étudiant.
 */
export const OrderCreateSchema = z
  .object({
    programId: PositiveId,
    purpose: z.enum(PAYMENT_PURPOSES, { error: 'Objet du règlement invalide.' }),
    method: z.enum(ACTIVE_PAYMENT_METHODS, {
      error: 'Ce moyen de règlement n’est pas disponible. Choisissez le virement bancaire ou la carte bancaire.',
    }),
    paymentPlan: z.enum(['full', 'installments'], { error: 'Plan de règlement invalide.' }).optional(),
    installmentId: PositiveId.optional(),
    payerAccount: z.string().trim().max(80).optional(),
  })
  .strict();
export type OrderCreateInput = z.infer<typeof OrderCreateSchema>;

/** Issue choisie sur la page du prestataire simulé. */
export const SandboxOutcomeSchema = z.object({
  outcome: z.enum(['paid', 'failed', 'cancelled'], { error: 'Issue de paiement d’essai invalide.' }),
});

/** Justificatif de virement transmis pour une commande. */
export const TransferProofSchema = z.object({
  mediaId: PositiveId,
  reference: z.string().trim().max(80).optional(),
});
