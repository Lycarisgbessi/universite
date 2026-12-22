import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import { conflict, notFound } from '../errors.ts';
import type { Db } from '../db/client.ts';
import { logger } from '../logger.ts';
import { findSandboxSession, sandboxEnabled } from '../payments/sandbox.ts';
import {
  closeOrder,
  confirmOrder,
  findOrderByProviderRef,
  findOrderByPublicId,
  findPaymentByProviderTxn,
} from './payments.ts';
import type { PaymentRow } from './payments.ts';
import { alertAdmins, logSecurityEvent, type SecuritySeverity } from './security-log.ts';

/**
 * Règlements annoncés par un prestataire (Stripe, ou le prestataire simulé). Tout part d'ici :
 * la plateforme n'accorde jamais de droit sur la seule déclaration du navigateur.
 */

export type PaymentProvider = 'sandbox' | 'stripe';
export type PaymentEventStatus = 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded';

export interface PaymentNotification {
  eventId: string;
  provider: PaymentProvider;
  eventType: string;
  status: PaymentEventStatus;
  /** Clé publique de la commande, quand le prestataire la renvoie. */
  orderPublicId: string | null;
  /** Référence prestataire de la commande (identifiant de session, d'opération). */
  providerRef: string | null;
  /** Montant déclaré par le prestataire, en GNF ; null si l'événement n'en porte pas. */
  amountGnf: number | null;
  /** Identifiant de l'opération chez le prestataire (une même opération n'est encaissée qu'une fois). */
  transactionId: string | null;
  /** Corps brut de la notification, conservé pour la trace. */
  payload: string;
}

export type NotificationOutcome = 'applied' | 'duplicate' | 'ignored' | 'rejected';

interface Processing {
  outcome: NotificationOutcome;
  alert?: { key: string; title: string; text: string; eventType: string; severity: SecuritySeverity; userId?: number };
}

/**
 * Applique une notification de règlement, une seule fois. L'enregistrement de l'événement et
 * son effet sont dans la même transaction : un arrêt en cours de traitement laisse
 * l'événement non traité, et le prestataire le renvoie.
 */
export async function processPaymentNotification(db: Db, note: PaymentNotification): Promise<NotificationOutcome> {
  const result = await db.tx<Processing>(async (tx) => {
    const claimed = await tx.one<{ id: number }>(
      `INSERT INTO webhook_events (provider, external_id, event_type, payload_json)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (provider, external_id) DO NOTHING
       RETURNING id`,
      [note.provider, note.eventId, note.eventType.slice(0, 200), note.payload],
    );
    if (!claimed) return { outcome: 'duplicate' };
    await tx.execute('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [claimed.id]);

    if (note.status === 'refunded') return applyRefund(tx, note);

    const order =
      (note.providerRef ? await findOrderByProviderRef(tx, note.providerRef) : null) ??
      (note.orderPublicId ? await findOrderByPublicId(tx, note.orderPublicId) : null);
    if (!order || order.provider !== note.provider) {
      logger.warn(
        { provider: note.provider, eventId: note.eventId, eventType: note.eventType },
        'Notification de règlement sans commande correspondante',
      );
      return {
        outcome: 'ignored',
        alert: {
          key: 'payment-unknown-order',
          title: 'Notification de règlement inattendue',
          text: `Le prestataire « ${note.provider} » a annoncé un règlement (événement ${note.eventId}) qui ne correspond à aucune commande de ce type. Vérifiez la configuration du prestataire.`,
          eventType: 'payment_notification_unknown_order',
          severity: 'warning',
        },
      };
    }
    if (note.status !== 'paid') {
      await closeOrder(tx, order.id, note.status);
      return { outcome: 'applied' };
    }

    // Le montant encaissé doit être exactement celui de la commande : un écart est une anomalie.
    if (note.amountGnf !== null && note.amountGnf !== order.amount_gnf) {
      await closeOrder(tx, order.id, 'failed');
      return {
        outcome: 'rejected',
        alert: {
          key: `payment-amount:${note.eventId}`,
          title: 'Règlement d’un montant inattendu',
          text: `Le prestataire a encaissé ${formatCurrencyGnf(note.amountGnf)} pour la commande ${
            order.public_id
          } qui exige ${formatCurrencyGnf(order.amount_gnf)}. La commande a été suspendue et aucun droit n’a été accordé : vérifiez l’opération et remboursez si nécessaire.`,
          eventType: 'payment_amount_mismatch',
          severity: 'critical',
          userId: order.user_id,
        },
      };
    }
    // Une même opération prestataire ne peut régler deux commandes.
    if (note.transactionId) {
      const previous = await findPaymentByProviderTxn(tx, note.provider, note.transactionId);
      if (previous && previous.order_id !== order.id) {
        await closeOrder(tx, order.id, 'failed');
        return {
          outcome: 'rejected',
          alert: {
            key: `payment-reuse:${note.transactionId}`,
            title: 'Opération de règlement réutilisée',
            text: `L’opération « ${note.transactionId} » du prestataire ${note.provider} a été annoncée pour la commande ${order.public_id} alors qu’elle a déjà réglé une autre commande. Aucun droit n’a été accordé.`,
            eventType: 'payment_transaction_reused',
            severity: 'critical',
            userId: order.user_id,
          },
        };
      }
    }

    const confirmation = await confirmOrder(tx, order.id, {
      provider: note.provider,
      providerTxnId: note.transactionId ?? note.eventId,
    });
    if (confirmation.outcome === 'already_paid') return { outcome: 'duplicate' };
    if (confirmation.outcome === 'closed') return { outcome: 'ignored' };
    return { outcome: 'applied' };
  });

  if (result.alert) {
    await logSecurityEvent(db, {
      eventType: result.alert.eventType,
      severity: result.alert.severity,
      userId: result.alert.userId,
      details: result.alert.text,
    });
    await alertAdmins(db, { key: result.alert.key, title: result.alert.title, text: result.alert.text });
  }
  return result.outcome;
}

/** Remboursement annoncé par le prestataire : il est comptabilisé ; ses conséquences (suspension d'un accès) relèvent de l'administration. */
async function applyRefund(tx: Db, note: PaymentNotification): Promise<Processing> {
  const payment: PaymentRow | null = note.transactionId
    ? await findPaymentByProviderTxn(tx, note.provider, note.transactionId)
    : null;
  if (!payment) return { outcome: 'ignored' };

  const recorded = await tx.one<{ total: number }>(
    'SELECT COALESCE(SUM(amount_gnf), 0)::int AS total FROM refunds WHERE payment_id = $1',
    [payment.id],
  );
  const already = recorded?.total ?? 0;
  const cumulative = Math.min(payment.amount_gnf, note.amountGnf ?? payment.amount_gnf);
  const delta = cumulative - already;
  if (delta <= 0) return { outcome: 'applied' };

  await tx.execute('INSERT INTO refunds (payment_id, amount_gnf, reason) VALUES ($1, $2, $3)', [
    payment.id,
    delta,
    `Remboursement déclaré par le prestataire (${note.eventId})`,
  ]);
  const fullyRefunded = cumulative >= payment.amount_gnf;
  await tx.execute('UPDATE payments SET status = $2 WHERE id = $1', [
    payment.id,
    fullyRefunded ? 'refunded' : 'partially_refunded',
  ]);
  // La facture est refaite à la demande avec son nouvel état (le fichier périmé est purgé plus tard).
  await tx.execute('UPDATE invoices SET pdf_media_id = NULL WHERE id = $1', [payment.invoice_id]);
  if (fullyRefunded) {
    await tx.execute("UPDATE payment_orders SET status = 'refunded', updated_at = now() WHERE id = $1", [
      payment.order_id,
    ]);
    await tx.execute("UPDATE invoices SET status = 'refunded' WHERE id = $1", [payment.invoice_id]);
  }
  return {
    outcome: 'applied',
    alert: {
      key: `payment-refund:${note.eventId}`,
      title: 'Règlement remboursé',
      text: `Un remboursement de ${formatCurrencyGnf(delta)} a été déclaré pour le reçu ${payment.receipt_number}${
        fullyRefunded ? ' (remboursement intégral).' : ' (remboursement partiel).'
      } Examinez si les droits accordés par ce règlement doivent être suspendus.`,
      eventType: 'payment_refunded',
      severity: 'warning',
      userId: payment.user_id,
    },
  };
}

export type SandboxOutcome = 'paid' | 'failed' | 'cancelled';

/**
 * Joue le rôle du prestataire simulé pour un paiement d'essai : son registre est mis à jour,
 * puis il notifie la plateforme comme le ferait un vrai prestataire.
 */
export async function simulateSandboxPayment(
  db: Db,
  publicId: string,
  outcome: SandboxOutcome,
): Promise<{ outcome: NotificationOutcome; paid: boolean }> {
  if (!sandboxEnabled()) throw notFound('Page introuvable.');
  const session = await findSandboxSession(db, publicId);
  if (!session) throw notFound('Paiement d’essai introuvable.');

  const result = await db.tx(async (tx) => {
    const changed = await tx.execute(
      "UPDATE sandbox_payments SET status = $2, updated_at = now() WHERE ref = $1 AND status = 'pending'",
      [session.ref, outcome],
    );
    if ((changed.rowCount ?? 0) === 0) throw conflict('Ce paiement d’essai a déjà été traité.');
    const applied = await processPaymentNotification(tx, {
      eventId: `evt_sandbox_${session.ref}`,
      provider: 'sandbox',
      eventType: `sandbox.${outcome}`,
      status: outcome,
      orderPublicId: publicId,
      providerRef: session.ref,
      amountGnf: session.amount_gnf,
      transactionId: `pi_${session.ref}`,
      payload: JSON.stringify({ ref: session.ref, outcome }),
    });
    return applied;
  });
  return { outcome: result, paid: outcome === 'paid' && result === 'applied' };
}
