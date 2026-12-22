import { config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { randomToken } from '../lib/ids.ts';
import type { OrderRow } from '../services/payments.ts';

/**
 * Prestataire de paiement simulé (tests et démonstration). Il tient son propre registre des
 * opérations, comme le ferait un vrai prestataire : la plateforme n'encaisse qu'après
 * notification de ce registre, jamais sur la simple décision du navigateur.
 * Il n'est actif que si PAYMENT_PROVIDER=sandbox, valeur refusée au démarrage en production.
 */

export type SandboxStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';

export interface SandboxSession {
  ref: string;
  order_id: number;
  status: SandboxStatus;
  amount_gnf: number;
  updated_at: Date;
}

export const sandboxEnabled = (): boolean => config.PAYMENT_PROVIDER === 'sandbox';

/** Page du prestataire simulé où l'on choisit l'issue du paiement d'essai. */
export const sandboxPaymentUrl = (order: Pick<OrderRow, 'public_id'>): string =>
  `${config.APP_URL}/paiement/essai/${order.public_id}`;

/** Ouvre l'opération chez le prestataire simulé, dans la transaction de la commande. */
export async function openSandboxSession(tx: Db, order: OrderRow): Promise<string> {
  if (!sandboxEnabled()) throw new Error('Le prestataire de paiement simulé n’est pas activé.');
  const ref = `sbx_${randomToken(15)}`;
  await tx.execute("INSERT INTO sandbox_payments (ref, order_id, status, amount_gnf) VALUES ($1, $2, 'pending', $3)", [
    ref,
    order.id,
    order.amount_gnf,
  ]);
  await tx.execute(
    'UPDATE payment_orders SET provider_ref = $2, provider_session_url = $3, updated_at = now() WHERE id = $1',
    [order.id, ref, sandboxPaymentUrl(order)],
  );
  return ref;
}

/** Ce que le prestataire simulé sait d'une commande, d'après son propre registre. */
export function findSandboxSession(db: Db, publicId: string): Promise<SandboxSession | null> {
  return db.one<SandboxSession>(
    `SELECT s.ref, s.order_id, s.status, s.amount_gnf, s.updated_at
     FROM sandbox_payments s JOIN payment_orders o ON o.id = s.order_id
     WHERE o.public_id = $1`,
    [publicId],
  );
}
