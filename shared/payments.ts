export const PAYMENT_METHODS = [
  'orange_money',
  'mtn_momo',
  'moov_money',
  'wave',
  'virement',
  'carte_bancaire',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  orange_money: 'Orange Money Guinée',
  mtn_momo: 'MTN Mobile Money (Guinée)',
  moov_money: 'Moov Money',
  wave: 'Wave / PayCard',
  virement: 'Virement bancaire',
  carte_bancaire: 'Carte bancaire',
};

/** Moyens de règlement réellement traités par la plateforme ; les autres sont refusés par le serveur. */
export const ACTIVE_PAYMENT_METHODS = ['virement', 'carte_bancaire'] as const satisfies readonly PaymentMethod[];

export const PAYMENT_METHOD_HINTS: Record<PaymentMethod, string> = {
  orange_money: 'Numéro Orange Money +224 62x…',
  mtn_momo: 'Numéro MTN MoMo +224 66x…',
  moov_money: 'Numéro Moov Africa',
  wave: 'Compte Wave ou PayCard',
  virement: 'Référence de virement (RIB communiqué après la commande)',
  carte_bancaire: 'Visa / Mastercard',
};

export const PAYMENT_PURPOSES = [
  'application_fee',
  'registration_fee',
  'tuition',
  'ponctuelle',
  'installment',
] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

export const PAYMENT_PURPOSE_LABELS: Record<PaymentPurpose, string> = {
  application_fee: 'Frais de dossier',
  registration_fee: 'Frais d’inscription annuels',
  tuition: 'Frais de scolarité',
  ponctuelle: 'Règlement de la formation',
  installment: 'Échéance de scolarité',
};

export const ORDER_STATUSES = [
  'pending',
  'processing',
  'awaiting_transfer',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'En attente de paiement',
  processing: 'Paiement en cours',
  awaiting_transfer: 'Virement en attente de confirmation',
  paid: 'Payée',
  failed: 'Échec du paiement',
  cancelled: 'Annulée',
  expired: 'Expirée',
  refunded: 'Remboursée',
};
