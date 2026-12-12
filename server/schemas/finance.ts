import { z } from 'zod';
import { ORDER_STATUSES, PAYMENT_PURPOSES } from '../../shared/payments.ts';
import { optional, required } from './common.ts';

const IsoInstant = z.iso.datetime({ error: 'Date invalide (format ISO attendu).' });

export const AdminOrderQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES, { error: 'État de commande invalide.' }).optional(),
  purpose: z.enum(PAYMENT_PURPOSES, { error: 'Objet du règlement invalide.' }).optional(),
  q: z.string().trim().max(100).optional(),
});
export type AdminOrderQuery = z.infer<typeof AdminOrderQuerySchema>;

export const TRANSFER_PROOF_FILTERS = ['pending', 'accepted', 'rejected', 'all'] as const;

export const TransferListQuerySchema = z.object({
  status: z.enum(TRANSFER_PROOF_FILTERS, { error: 'Filtre de justificatif invalide.' }).default('pending'),
});
export type TransferListQuery = z.infer<typeof TransferListQuerySchema>;

/** Acceptation d'un justificatif ; la date d'encaissement est celle du relevé bancaire si elle diffère. */
export const TransferReviewSchema = z.object({
  comment: optional(500).optional(),
  receivedAt: IsoInstant.optional(),
});
export type TransferReviewInput = z.infer<typeof TransferReviewSchema>;

/** Un refus est toujours motivé : le motif est communiqué à l'étudiant. */
export const TransferRejectSchema = z.object({ comment: required(500) });

export const TransferConfirmSchema = z.object({
  reference: z.string().trim().max(80).optional(),
  comment: optional(500).optional(),
  receivedAt: IsoInstant.optional(),
});
export type TransferConfirmInput = z.infer<typeof TransferConfirmSchema>;
