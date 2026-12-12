import { formatDocumentNumber } from '../../shared/academicRules.ts';
import type { Db } from '../db/client.ts';

export type DocumentKind = 'REC' | 'FAC' | 'ATT' | 'CONV' | 'CERT';

/**
 * Numéro de document séquentiel et sans trou, par nature et par année.
 * Le compteur est incrémenté dans la transaction qui émet le document : deux émissions
 * simultanées reçoivent donc deux numéros différents, même avec plusieurs serveurs.
 */
export async function allocateDocumentNumber(tx: Db, kind: DocumentKind, year: number): Promise<string> {
  const row = await tx.one<{ value: number }>(
    `INSERT INTO document_counters (kind, year, next_value) VALUES ($1, $2, 2)
     ON CONFLICT (kind, year) DO UPDATE SET next_value = document_counters.next_value + 1
     RETURNING next_value - 1 AS value`,
    [kind, year],
  );
  if (!row) throw new Error(`Numérotation impossible pour le document ${kind}.`);
  return formatDocumentNumber(kind, year, row.value);
}

/** Réserve un numéro de reçu à l'intérieur de la transaction de confirmation du paiement. */
export const receiptNumber = (tx: Db): Promise<string> =>
  allocateDocumentNumber(tx, 'REC', new Date().getUTCFullYear());
export const invoiceNumber = (tx: Db): Promise<string> =>
  allocateDocumentNumber(tx, 'FAC', new Date().getUTCFullYear());
