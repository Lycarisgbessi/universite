import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { PaymentPurpose } from '../../shared/payments.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import type { Db } from '../db/client.ts';
import { insertRow, updateRow } from '../db/query-builder.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { logger } from '../logger.ts';
import { logAudit } from './audit-log.ts';
import { notifyPermission } from './notifications.ts';
import { confirmOrder, findOrderById, findOrderByPublicId } from './payments.ts';
import type { ConfirmationResult, OrderRow } from './payments.ts';
import { logSecurityEvent } from './security-log.ts';
import type { Actor } from './types.ts';

/**
 * Virement bancaire : l'étudiant transmet un justificatif, le service financier le vérifie
 * (avec le relevé bancaire) et l'encaissement est alors enregistré. Le justificatif seul ne
 * confère jamais aucun droit.
 */

export interface TransferProofRow {
  id: number;
  order_id: number;
  media_id: number;
  reference: string;
  status: 'pending' | 'accepted' | 'rejected';
  review_comment: string | null;
  reviewed_by: number | null;
  reviewed_at: Date | null;
  uploaded_at: Date;
}

export interface TransferProofDetail extends TransferProofRow {
  public_id: string;
  user_id: number;
  student_name: string;
  student_email: string;
  amount_gnf: number;
  purpose: PaymentPurpose;
  program_title: string;
  order_status: OrderRow['status'];
}

const MAX_PROOFS_PER_ORDER = 5;
const DAY_MS = 86_400_000;

/** Les notifications sont utiles mais non indispensables : leur échec ne bloque jamais l'action. */
async function withoutFailing(db: Db, action: () => Promise<unknown>, context: Record<string, unknown>): Promise<void> {
  try {
    await action();
  } catch (error) {
    logger.error({ err: error, ...context }, 'Notification non envoyée');
  }
}

/** Enregistre le justificatif transmis par l'étudiant pour une commande à régler par virement. */
export async function attachTransferProof(
  db: Db,
  userId: number,
  publicId: string,
  input: { mediaId: number; reference?: string },
): Promise<TransferProofRow> {
  const order = await findOrderByPublicId(db, publicId);
  if (!order || order.user_id !== userId) throw notFound('Commande introuvable.');
  if (order.method !== 'virement') {
    throw badRequest('Aucun justificatif n’est attendu : cette commande se règle en ligne.');
  }
  if (order.status !== 'awaiting_transfer') throw conflict('Cette commande n’attend plus de virement.');

  const proof = await db.tx(async (tx) => {
    const locked = await tx.one<OrderRow>('SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE', [order.id]);
    if (!locked || locked.status !== 'awaiting_transfer') throw conflict('Cette commande n’attend plus de virement.');

    const media = await tx.one<{ kind: string; owner_id: number | null }>(
      'SELECT kind, owner_id FROM media_assets WHERE id = $1',
      [input.mediaId],
    );
    if (!media || media.kind !== 'transfer_proof' || media.owner_id !== userId) {
      throw badRequest('Justificatif inconnu : transmettez-le à nouveau.');
    }
    const used = await tx.one('SELECT 1 FROM transfer_proofs WHERE media_id = $1', [input.mediaId]);
    if (used) throw badRequest('Ce justificatif a déjà été transmis pour une commande.');

    const pending = await tx.one("SELECT 1 FROM transfer_proofs WHERE order_id = $1 AND status = 'pending'", [
      order.id,
    ]);
    if (pending) throw conflict('Un justificatif est déjà en attente d’examen pour cette commande.');
    const count = await tx.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM transfer_proofs WHERE order_id = $1',
      [order.id],
    );
    if ((count?.count ?? 0) >= MAX_PROOFS_PER_ORDER) {
      throw badRequest(
        `Trop de justificatifs transmis pour cette commande (${MAX_PROOFS_PER_ORDER} au maximum) : contactez le service financier.`,
      );
    }

    return insertRow<TransferProofRow>(tx, 'transfer_proofs', {
      order_id: order.id,
      media_id: input.mediaId,
      reference: input.reference?.trim() ?? '',
      status: 'pending',
    });
  });

  await withoutFailing(
    db,
    async () => {
      await logSecurityEvent(db, {
        userId,
        eventType: 'transfer_proof_uploaded',
        details: `Commande ${order.public_id} : justificatif n° ${proof.id} en attente d'examen.`,
      });
      await notifyPermission(db, {
        permission: 'finance:confirm_transfer',
        throttleKey: 'transfer-proof',
        title: 'Justificatif de virement à examiner',
        intro: 'Un étudiant vient de transmettre un justificatif de virement bancaire.',
        buttonLabel: 'Examiner les virements',
        buttonUrl: '/administration/finance/virements',
      });
    },
    { proofId: proof.id, orderId: order.id },
  );
  return proof;
}

export type TransferProofFilter = 'pending' | 'accepted' | 'rejected' | 'all';

/** Justificatifs visibles du service financier ; ceux à examiner d'abord. */
export function listTransferProofs(db: Db, filter: TransferProofFilter = 'pending'): Promise<TransferProofDetail[]> {
  return db.many<TransferProofDetail>(
    `SELECT t.*, o.public_id, o.user_id, o.amount_gnf, o.purpose, o.status AS order_status,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email,
            p.title AS program_title
     FROM transfer_proofs t
     JOIN payment_orders o ON o.id = t.order_id
     JOIN users u ON u.id = o.user_id
     JOIN programs p ON p.id = o.program_id
     ${filter === 'all' ? '' : 'WHERE t.status = $1'}
     ORDER BY CASE t.status WHEN 'pending' THEN 0 ELSE 1 END, t.uploaded_at DESC
     LIMIT 500`,
    filter === 'all' ? [] : [filter],
  );
}

function parseReceivedAt(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + DAY_MS) {
    throw badRequest('Date d’encaissement invalide.');
  }
  return date;
}

export interface TransferReviewInput {
  decision: 'accept' | 'reject';
  comment?: string;
  /** Date réelle d'encaissement figurant sur le relevé bancaire (sinon : maintenant). */
  receivedAt?: string;
}

export interface TransferReview {
  proof: TransferProofRow;
  /** Résultat de l'encaissement (null en cas de refus). */
  confirmation: ConfirmationResult | null;
}

async function notifyRejection(db: Db, orderId: number, comment: string): Promise<void> {
  const student = await db.one<{ first_name: string; email: string; public_id: string; amount_gnf: number }>(
    `SELECT u.first_name, u.email, o.public_id, o.amount_gnf
     FROM payment_orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1`,
    [orderId],
  );
  if (!student) return;
  const content = renderEmail({
    title: 'Justificatif de virement à remplacer',
    greetingName: student.first_name,
    intro: 'Le justificatif de virement que vous avez transmis n’a pas pu être accepté par notre service financier.',
    details: [
      { label: 'Motif', value: comment },
      { label: 'Montant attendu', value: formatCurrencyGnf(student.amount_gnf) },
    ],
    paragraphs: [
      'Transmettez un nouveau justificatif depuis votre espace personnel : votre règlement sera examiné de nouveau.',
    ],
    buttonLabel: 'Ouvrir mes paiements',
    buttonUrl: `/espace-personnel/paiements?commande=${student.public_id}`,
    note: 'Pour toute question, contactez le service financier.',
  });
  await enqueueEmail(db, {
    recipientEmail: student.email,
    recipientName: student.first_name,
    templateKey: 'transfer_proof_rejected',
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody,
  });
}

/**
 * Examine un justificatif. L'acceptation et l'encaissement sont un seul et même acte :
 * jamais de justificatif accepté sans règlement enregistré, ni l'inverse.
 */
export async function reviewTransferProof(
  db: Db,
  proofId: number,
  input: TransferReviewInput,
  reviewer: Actor,
): Promise<TransferReview> {
  const proof = await db.one<TransferProofRow>('SELECT * FROM transfer_proofs WHERE id = $1', [proofId]);
  if (!proof) throw notFound('Justificatif introuvable.');
  if (proof.status !== 'pending') throw conflict('Ce justificatif a déjà été examiné.');

  const comment = input.comment?.trim() || null;
  if (input.decision === 'reject' && !comment) {
    throw badRequest('Le motif du refus est indispensable : il est communiqué à l’étudiant.');
  }
  const receivedAt = parseReceivedAt(input.receivedAt);
  const review = { review_comment: comment, reviewed_by: reviewer.id, reviewed_at: new Date() };

  if (input.decision === 'reject') {
    const rejected = await updateRow<TransferProofRow>(
      db,
      'transfer_proofs',
      proofId,
      { ...review, status: 'rejected' },
      { touch: false },
    );
    if (!rejected) throw notFound('Justificatif introuvable.');
    await logAudit(db, {
      actorId: reviewer.id,
      action: 'transfer_proof.rejected',
      targetType: 'transfer_proof',
      targetId: proofId,
      details: { orderId: proof.order_id, comment },
      ip: reviewer.ip,
    });
    await withoutFailing(db, () => notifyRejection(db, proof.order_id, comment!), { proofId });
    return { proof: rejected, confirmation: null };
  }

  const accepted = await db.tx(async (tx) => {
    const locked = await tx.one<TransferProofRow>('SELECT * FROM transfer_proofs WHERE id = $1 FOR UPDATE', [proofId]);
    if (!locked || locked.status !== 'pending') throw conflict('Ce justificatif a déjà été examiné.');
    const order = await findOrderById(tx, locked.order_id);
    if (!order) throw notFound('Commande introuvable.');
    if (order.status === 'refunded')
      throw conflict('Cette commande a été remboursée : elle ne peut plus être encaissée.');

    const confirmation = await confirmOrder(tx, order.id, {
      provider: 'virement',
      providerTxnId: `VIR-${proofId}`,
      payerAccount: locked.reference,
      receivedAt,
      confirmedBy: reviewer.id,
    });
    const updated = await updateRow<TransferProofRow>(
      tx,
      'transfer_proofs',
      proofId,
      { ...review, status: 'accepted' },
      { touch: false },
    );
    if (!updated) throw notFound('Justificatif introuvable.');
    return { proof: updated, confirmation };
  });

  await logAudit(db, {
    actorId: reviewer.id,
    action: 'transfer_proof.accepted',
    targetType: 'transfer_proof',
    targetId: proofId,
    details: {
      orderId: proof.order_id,
      comment,
      outcome: accepted.confirmation.outcome,
      effectApplied: accepted.confirmation.outcome === 'confirmed' ? accepted.confirmation.effectApplied : null,
    },
    ip: reviewer.ip,
  });
  return accepted;
}

/**
 * Encaisse un virement constaté sur le relevé bancaire, sans justificatif transmis
 * (ou après refus d'un justificatif). Si un justificatif attend, il est accepté dans le même acte.
 */
export async function confirmTransfer(
  db: Db,
  orderId: number,
  input: { reference?: string; comment?: string; receivedAt?: string },
  reviewer: Actor,
): Promise<ConfirmationResult> {
  const order = await findOrderById(db, orderId);
  if (!order) throw notFound('Commande introuvable.');
  if (order.method !== 'virement') throw badRequest('Cette commande n’est pas un virement bancaire.');
  const receivedAt = parseReceivedAt(input.receivedAt);

  const waiting = await db.one<TransferProofRow>(
    "SELECT id FROM transfer_proofs WHERE order_id = $1 AND status = 'pending' ORDER BY id DESC LIMIT 1",
    [orderId],
  );
  if (waiting) {
    const review = await reviewTransferProof(
      db,
      waiting.id,
      { decision: 'accept', comment: input.comment, receivedAt: input.receivedAt },
      reviewer,
    );
    return review.confirmation!;
  }

  const reference = input.reference?.trim() ?? '';
  const confirmation = await db.tx(async (tx) => {
    const locked = await tx.one<OrderRow>('SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!locked) throw notFound('Commande introuvable.');
    if (locked.status === 'paid') {
      const payment = await tx.one<{ id: number }>('SELECT id FROM payments WHERE order_id = $1', [orderId]);
      return { outcome: 'already_paid' as const, paymentId: payment?.id ?? 0 };
    }
    if (locked.status === 'refunded')
      throw conflict('Cette commande a été remboursée : elle ne peut plus être encaissée.');
    return confirmOrder(tx, orderId, {
      provider: 'virement',
      providerTxnId: `VIR-C${orderId}`,
      payerAccount: reference,
      receivedAt,
      confirmedBy: reviewer.id,
    });
  });

  await logAudit(db, {
    actorId: reviewer.id,
    action: 'transfer.confirmed',
    targetType: 'payment_order',
    targetId: orderId,
    details: { reference, comment: input.comment?.trim() || null, outcome: confirmation.outcome },
    ip: reviewer.ip,
  });
  return confirmation;
}
