import type { OrderStatus, PaymentMethod, PaymentPurpose } from '../payments.ts';

/** Commande de paiement, telle que l'API la renvoie. */

export interface TransferInstructionsDto {
  /** Référence à faire figurer sur le virement (numéro de facture). */
  reference: string;
  beneficiary: string;
  bank: string;
  account: string;
}

export interface OrderDto {
  publicId: string;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  amountGnf: number;
  status: OrderStatus;
  programId: number;
  programTitle: string;
  invoiceNumber: string;
  createdAt: string;
  expiresAt: string | null;
  paidAt: string | null;
  provider: string;
  /** Page où régler (prestataire simulé ou Stripe) ; null pour un virement. */
  paymentUrl: string | null;
  /** Vrai quand le règlement passe par le prestataire simulé (tests et démonstration). */
  isSandbox: boolean;
  transfer: TransferInstructionsDto | null;
  /** État du justificatif de virement transmis par l'étudiant. */
  transferProof: { status: 'pending' | 'accepted' | 'rejected'; comment: string | null } | null;
  receiptNumber: string | null;
  receiptUrl: string | null;
  invoiceUrl: string | null;
}

export interface PaymentDto {
  id: number;
  receiptNumber: string;
  programId: number;
  programTitle: string;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  amountGnf: number;
  status: 'completed' | 'refunded' | 'partially_refunded';
  receivedAt: string;
  receiptUrl: string | null;
  invoiceUrl: string | null;
}
