import { PAYMENT_METHOD_LABELS, PAYMENT_PURPOSE_LABELS } from '../../shared/payments.ts';
import type { PaymentMethod, PaymentPurpose, OrderStatus } from '../../shared/payments.ts';
import type { OrderDto, PaymentDto, TransferInstructionsDto } from '../../shared/api/payments.ts';
import { buildInstallmentSchedule, formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { Settings } from '../../shared/settings.ts';
import { config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { getSettings } from '../db/settings.ts';
import { insertRow, likePattern, SqlFilter } from '../db/query-builder.ts';
import { findAdmissionById } from '../db/repositories/admissions.ts';
import type { AdmissionRow } from '../db/repositories/admissions.ts';
import { findEnrollment } from '../db/repositories/enrollments.ts';
import type { EnrollmentRow, InstallmentRow } from '../db/repositories/enrollments.ts';
import { findProgram, programsById } from '../db/repositories/programs.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { badRequest, conflict, notFound, providerUnavailable } from '../errors.ts';
import { allocateDocumentNumber } from '../lib/documents.ts';
import { formatLongDate, renderInvoicePdf, renderReceiptPdf } from '../lib/pdf.ts';
import { randomToken } from '../lib/ids.ts';
import type { ProgramRow } from '../lib/serializers.ts';
import { logger } from '../logger.ts';
import { deleteMedia, findMedia, readEncrypted, storeEncrypted } from '../media/store.ts';
import { openSandboxSession } from '../payments/sandbox.ts';
import { attachStripeSession, stripeLifetimeMinutes } from '../payments/stripe.ts';
import { activateCertifiedEnrollment, refreshEnrollmentBlocking } from './enrollments.ts';
import { alertAdmins, logSecurityEvent } from './security-log.ts';

export interface OrderRow {
  id: number;
  public_id: string;
  user_id: number;
  program_id: number;
  purpose: PaymentPurpose;
  enrollment_id: number | null;
  installment_id: number | null;
  invoice_id: number;
  method: PaymentMethod;
  amount_gnf: number;
  status: 'pending' | 'processing' | 'awaiting_transfer' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded';
  provider: string;
  provider_ref: string | null;
  provider_session_url: string | null;
  idempotency_key: string;
  expires_at: Date;
  paid_at: Date | null;
  metadata_json: {
    admissionId?: number;
    plan?: 'full' | 'installments';
    installmentIndex?: number;
    /** Levé quand le règlement a été encaissé mais n'a pas pu produire son effet : à examiner. */
    needsReview?: boolean;
    reviewReason?: string;
  };
  created_at: Date;
  updated_at: Date;
}

export interface PaymentRow {
  id: number;
  order_id: number;
  invoice_id: number;
  user_id: number;
  program_id: number;
  enrollment_id: number | null;
  receipt_number: string;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  provider: string;
  provider_txn_id: string | null;
  amount_gnf: number;
  status: 'completed' | 'refunded' | 'partially_refunded';
  payer_account: string;
  received_at: Date;
  confirmed_by: number | null;
  receipt_media_id: number | null;
}

export interface InvoiceRow {
  id: number;
  invoice_number: string;
  user_id: number;
  program_id: number;
  label: string;
  total_amount_gnf: number;
  paid_amount_gnf: number;
  status: 'outstanding' | 'paid' | 'cancelled' | 'refunded';
  issued_at: Date;
  due_at: Date | null;
  pdf_media_id: number | null;
}

/** Identité du payeur, telle que les documents officiels la mentionnent. */
export interface Payer {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface CreateOrderInput {
  programId: number;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  paymentPlan?: 'full' | 'installments';
  installmentId?: number;
  payerAccount?: string;
}

/** Ce que la commande règle : toujours déterminé par le serveur d'après les prix enregistrés. */
interface OrderIntent {
  purpose: PaymentPurpose;
  program: ProgramRow;
  amountGnf: number;
  invoiceLabel: string;
  admissionId: number | null;
  enrollment: EnrollmentRow | null;
  installment: InstallmentRow | null;
  plan: 'full' | 'installments';
}

const DAY_MS = 86_400_000;
const TRANSFER_VALIDITY_DAYS = 30;
const OPEN_ORDER_STATUSES = ['pending', 'processing', 'awaiting_transfer'] as const;
const isOpenStatus = (status: string): boolean => (OPEN_ORDER_STATUSES as readonly string[]).includes(status);

export function findOrderByPublicId(db: Db, publicId: string): Promise<OrderRow | null> {
  return db.one<OrderRow>('SELECT * FROM payment_orders WHERE public_id = $1', [publicId]);
}

export function findOrderById(db: Db, id: number): Promise<OrderRow | null> {
  return db.one<OrderRow>('SELECT * FROM payment_orders WHERE id = $1', [id]);
}

export function findOrderByProviderRef(db: Db, providerRef: string): Promise<OrderRow | null> {
  return db.one<OrderRow>('SELECT * FROM payment_orders WHERE provider_ref = $1', [providerRef]);
}

export function listOrders(db: Db, userId: number): Promise<OrderRow[]> {
  return db.many<OrderRow>(
    'SELECT * FROM payment_orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200',
    [userId],
  );
}

export function listPayments(db: Db, userId: number): Promise<PaymentRow[]> {
  return db.many<PaymentRow>('SELECT * FROM payments WHERE user_id = $1 ORDER BY received_at DESC, id DESC LIMIT 200', [
    userId,
  ]);
}

export interface OrderSearchFilter {
  status?: OrderStatus;
  purpose?: PaymentPurpose;
  search?: string;
}

export type OrderSearchRow = OrderRow & { student_name: string; student_email: string };

/** Commandes visibles du service financier : par état, par objet, ou d'après un étudiant. */
export function searchOrders(db: Db, filter: OrderSearchFilter): Promise<OrderSearchRow[]> {
  const where = new SqlFilter();
  if (filter.status) where.where(`o.status = ${where.bind(filter.status)}`);
  if (filter.purpose) where.where(`o.purpose = ${where.bind(filter.purpose)}`);
  if (filter.search) {
    const term = filter.search.trim().toLowerCase();
    // Les jokers saisis (% _) cherchent le caractère littéral, jamais tout le catalogue.
    const like = where.bind(likePattern(term));
    const exact = where.bind(filter.search.trim());
    where.where(
      `(lower(u.first_name || ' ' || u.last_name) LIKE ${like} OR lower(u.email) LIKE ${like}
        OR lower(p.title) LIKE ${like} OR o.public_id = ${exact} OR i.invoice_number = ${exact})`,
    );
  }
  return db.many<OrderSearchRow>(
    `SELECT o.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM payment_orders o
     JOIN users u ON u.id = o.user_id
     JOIN programs p ON p.id = o.program_id
     JOIN invoices i ON i.id = o.invoice_id
     ${where.clause}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT 500`,
    where.params,
  );
}

export function findPaymentById(db: Db, id: number): Promise<PaymentRow | null> {
  return db.one<PaymentRow>('SELECT * FROM payments WHERE id = $1', [id]);
}

export function findPaymentByProviderTxn(db: Db, provider: string, txnId: string): Promise<PaymentRow | null> {
  return db.one<PaymentRow>('SELECT * FROM payments WHERE provider = $1 AND provider_txn_id = $2', [provider, txnId]);
}

async function openAdmission(db: Db, userId: number, programId: number): Promise<AdmissionRow | null> {
  return db.one<AdmissionRow>(
    `SELECT * FROM admissions WHERE user_id = $1 AND program_id = $2
     AND status IN ('pending', 'incomplete', 'validated') ORDER BY id DESC LIMIT 1`,
    [userId, programId],
  );
}

async function findPayer(db: Db, userId: number): Promise<Payer | null> {
  return db.one<Payer>(
    `SELECT first_name AS "firstName", last_name AS "lastName", email, phone FROM users
     WHERE id = $1 AND anonymized_at IS NULL`,
    [userId],
  );
}

/**
 * Vérifie que le règlement demandé est possible (dossier admis, frais déjà réglés, pas de
 * double inscription…) et fixe son montant. Chaque refus porte un message explicite.
 */
export async function resolveOrderIntent(db: Db, userId: number, input: CreateOrderInput): Promise<OrderIntent> {
  const program = await findProgram(db, input.programId);
  if (!program || !program.is_published) throw notFound('Formation introuvable.');

  const admission = await openAdmission(db, userId, program.id);
  const base = {
    program,
    admissionId: admission?.id ?? null,
    enrollment: await findEnrollment(db, userId, program.id),
    installment: null,
  };

  switch (input.purpose) {
    case 'application_fee': {
      if (!admission) {
        throw badRequest('Déposez d’abord votre dossier d’admission : les frais de dossier lui sont rattachés.');
      }
      if (admission.application_fee_paid || program.application_fee_gnf === 0) {
        throw conflict('Les frais de dossier sont déjà acquittés.');
      }
      return {
        ...base,
        purpose: 'application_fee',
        amountGnf: program.application_fee_gnf,
        invoiceLabel: `Frais de dossier — ${program.title}`,
        plan: 'full',
      };
    }
    case 'registration_fee': {
      if (!admission || admission.status !== 'validated') {
        throw badRequest('Votre admission doit être validée avant de régler les frais d’inscription.');
      }
      if (admission.registration_fee_paid) throw conflict('Les frais d’inscription sont déjà acquittés.');
      return {
        ...base,
        purpose: 'registration_fee',
        amountGnf: program.registration_fee_gnf,
        invoiceLabel: `Frais d’inscription annuels — ${program.title}`,
        plan: 'full',
      };
    }
    case 'ponctuelle': {
      if (program.type !== 'ponctuelle') {
        throw badRequest(
          'Ce règlement concerne les formations ponctuelles. Pour un cursus, réglez les frais de scolarité.',
        );
      }
      if (base.enrollment?.track === 'certified') throw conflict('Vous êtes déjà inscrit à cette formation.');
      return {
        ...base,
        purpose: 'ponctuelle',
        amountGnf: program.price_gnf,
        invoiceLabel: `Règlement de la formation — ${program.title}`,
        plan: 'full',
      };
    }
    case 'tuition': {
      if (program.type !== 'cursus') {
        throw badRequest('Les frais de scolarité concernent les cursus diplômants.');
      }
      if (!admission || admission.status !== 'validated') {
        throw badRequest('Une admission validée est requise pour régler les frais de scolarité d’un cursus.');
      }
      if (!admission.registration_fee_paid) {
        throw badRequest('Réglez d’abord les frais d’inscription annuels avant les frais de scolarité.');
      }
      if (base.enrollment?.track === 'certified') throw conflict('Vos frais de scolarité sont déjà engagés.');
      const plan = input.paymentPlan === 'installments' ? 'installments' : 'full';
      const schedule = buildInstallmentSchedule(
        program.price_gnf,
        Date.now(),
        (await getSettings(db)).installmentsDueDays,
      );
      return {
        ...base,
        purpose: 'tuition',
        amountGnf: plan === 'installments' ? (schedule[0]?.amountGnf ?? program.price_gnf) : program.price_gnf,
        invoiceLabel:
          plan === 'installments'
            ? `Frais de scolarité — échéance 1 / ${schedule.length} — ${program.title}`
            : `Frais de scolarité (règlement complet) — ${program.title}`,
        plan,
      };
    }
    case 'installment': {
      if (!input.installmentId) throw badRequest('Échéance à régler non précisée.');
      const installment = await db.one<InstallmentRow>('SELECT * FROM installments WHERE id = $1 AND user_id = $2', [
        input.installmentId,
        userId,
      ]);
      if (!installment || installment.program_id !== program.id) throw notFound('Échéance introuvable.');
      if (installment.status === 'paid') throw conflict('Cette échéance est déjà réglée.');
      if (installment.status === 'cancelled') throw conflict('Cette échéance a été annulée.');
      return {
        ...base,
        purpose: 'installment',
        amountGnf: installment.amount_gnf,
        invoiceLabel: `${installment.label} — ${program.title}`,
        installment,
        plan: 'installments',
      };
    }
  }
}

/** Fait expirer les commandes non réglées dont le délai est dépassé. */
export async function expireStaleOrders(db: Db): Promise<number> {
  const result = await db.execute(
    `UPDATE payment_orders SET status = 'expired', updated_at = now()
     WHERE status IN ('pending', 'processing', 'awaiting_transfer') AND expires_at < now()`,
  );
  return result.rowCount ?? 0;
}

/** Durée de validité d'une commande : 30 jours pour un virement, le réglage du prestataire sinon. */
function orderLifetimeMs(settings: Settings, method: PaymentMethod, provider: string): number {
  if (method === 'virement') return TRANSFER_VALIDITY_DAYS * DAY_MS;
  const minutes =
    provider === 'stripe' ? stripeLifetimeMinutes(settings.paymentOrderTtlMinutes) : settings.paymentOrderTtlMinutes;
  return minutes * 60_000;
}

async function findOpenOrder(
  db: Db,
  userId: number,
  intent: Pick<OrderIntent, 'purpose' | 'program' | 'installment'>,
): Promise<OrderRow | null> {
  return db.one<OrderRow>(
    `SELECT * FROM payment_orders
     WHERE user_id = $1 AND purpose = $2 AND program_id = $3
       AND installment_id IS NOT DISTINCT FROM $4::bigint
       AND status IN ('pending', 'processing', 'awaiting_transfer')
     ORDER BY id DESC LIMIT 1`,
    [userId, intent.purpose, intent.program.id, intent.installment?.id ?? null],
  );
}

export interface OrderCreation {
  order: OrderRow;
  /** Vrai quand une commande identique encore ouverte a été renvoyée au lieu d'en créer une seconde. */
  reused: boolean;
}

/**
 * Crée la commande de paiement et sa facture. Une commande identique encore ouverte est
 * renvoyée telle quelle : un double clic ou une double soumission ne double jamais la facture.
 * Le montant vient toujours des prix enregistrés, jamais de ce qu'envoie le navigateur.
 */
export async function createOrder(db: Db, payerId: number, input: CreateOrderInput): Promise<OrderCreation> {
  const settings = await getSettings(db);
  await expireStaleOrders(db);

  const isTransfer = input.method === 'virement';
  const provider = isTransfer ? 'virement' : config.PAYMENT_PROVIDER;
  if (!isTransfer && provider === 'bank_only') {
    throw badRequest('Le règlement en ligne n’est pas ouvert pour le moment : choisissez le virement bancaire.');
  }
  if (isTransfer && (!settings.transferBeneficiary || !settings.transferBankAccount)) {
    throw badRequest(
      'Le virement bancaire n’est pas encore disponible : les coordonnées bancaires de l’établissement ne sont pas configurées.',
    );
  }

  const created = await db.tx(async (tx) => {
    // Les opérations financières d'un même compte sont traitées l'une après l'autre.
    await tx.execute('SELECT id FROM users WHERE id = $1 FOR UPDATE', [payerId]);
    const intent = await resolveOrderIntent(tx, payerId, input);
    const open = await findOpenOrder(tx, payerId, intent);
    if (open) return { order: open, reused: true };

    const validUntil = new Date(Date.now() + orderLifetimeMs(settings, input.method, provider));
    const invoice = await insertRow<InvoiceRow>(tx, 'invoices', {
      invoice_number: await allocateDocumentNumber(tx, 'FAC', new Date().getUTCFullYear()),
      user_id: payerId,
      program_id: intent.program.id,
      label: intent.invoiceLabel,
      total_amount_gnf: intent.amountGnf,
      due_at: validUntil,
    });
    const order = await insertRow<OrderRow>(
      tx,
      'payment_orders',
      {
        public_id: randomToken(16),
        user_id: payerId,
        program_id: intent.program.id,
        purpose: intent.purpose,
        enrollment_id: intent.enrollment?.id ?? null,
        installment_id: intent.installment?.id ?? null,
        invoice_id: invoice.id,
        method: input.method,
        amount_gnf: intent.amountGnf,
        status: isTransfer ? 'awaiting_transfer' : 'pending',
        provider,
        idempotency_key: randomToken(24),
        expires_at: validUntil,
        metadata_json: {
          admissionId: intent.admissionId ?? undefined,
          plan: intent.plan,
          installmentIndex: intent.installment?.installment_index ?? undefined,
        },
      },
      { jsonColumns: ['metadata_json'] },
    );
    if (intent.installment) {
      await tx.execute('UPDATE installments SET invoice_id = $2 WHERE id = $1', [intent.installment.id, invoice.id]);
    }
    if (!isTransfer && provider === 'sandbox') await openSandboxSession(tx, order);
    // La page de règlement a été ouverte chez le prestataire simulé : la commande est relue avec
    // la référence et l'adresse qu'il lui a attribuées.
    return { order: (await findOrderById(tx, order.id)) ?? order, reused: false };
  });

  // Pour Stripe, la page de règlement est ouverte après la commande ; si l'appel échoue, la
  // commande reste ouverte et la page est ouverte à la tentative suivante (même commande).
  if (!isTransfer && created.order.provider === 'stripe' && !created.order.provider_session_url) {
    created.order = await attachStripeSession(db, created.order, payerId);
  }
  if (!isTransfer && created.order.provider === 'stripe' && !created.order.provider_session_url) {
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }
  if (!created.reused && isTransfer) await sendTransferInstructions(db, created.order);
  return created;
}

const UNAVAILABLE_MESSAGE = 'Le règlement en ligne est momentanément indisponible. Réessayez dans un instant.';

/** Coordonnées du virement, rappelées par e-mail : l'étudiant les retrouve même après avoir quitté la page. */
async function sendTransferInstructions(db: Db, order: OrderRow): Promise<void> {
  try {
    const [payer, invoice, settings] = await Promise.all([
      findPayer(db, order.user_id),
      db.one<InvoiceRow>('SELECT * FROM invoices WHERE id = $1', [order.invoice_id]),
      getSettings(db),
    ]);
    if (!payer || !invoice) return;
    const instructions = transferInstructions(invoice.invoice_number, settings);
    const content = renderEmail({
      title: 'Coordonnées du virement bancaire',
      greetingName: payer.firstName,
      intro: `Votre commande est enregistrée. Pour la régler, effectuez un virement de ${formatCurrencyGnf(
        order.amount_gnf,
      )} avec les coordonnées ci-dessous, puis transmettez le justificatif depuis votre espace personnel.`,
      details: [
        { label: 'Montant', value: formatCurrencyGnf(order.amount_gnf) },
        { label: 'Bénéficiaire', value: instructions.beneficiary },
        { label: 'Banque', value: instructions.bank || '—' },
        { label: 'Compte (RIB / IBAN)', value: instructions.account || '—' },
        { label: 'Référence à indiquer', value: instructions.reference },
        { label: 'Valable jusqu’au', value: formatLongDate(order.expires_at) },
      ],
      buttonLabel: 'Transmettre mon justificatif',
      buttonUrl: `/espace-personnel/paiements?commande=${order.public_id}`,
      note: 'Votre règlement sera confirmé par notre service financier après réception du virement.',
    });
    await enqueueEmail(db, {
      recipientEmail: payer.email,
      recipientName: payer.firstName,
      templateKey: 'transfer_instructions',
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
    });
  } catch (error) {
    logger.error({ err: error, orderId: order.id }, 'E-mail de coordonnées de virement non envoyé');
  }
}

/** Clôture une commande qui n'a pas été réglée (échec, annulation ou expiration signalée). */
export async function closeOrder(
  db: Db,
  orderId: number,
  status: 'failed' | 'cancelled' | 'expired',
): Promise<boolean> {
  const result = await db.execute(
    `UPDATE payment_orders SET status = $2, updated_at = now()
     WHERE id = $1 AND status IN ('pending', 'processing', 'awaiting_transfer')`,
    [orderId, status],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Annule sa propre commande non réglée (l'étudiant renonce, ou change de moyen de paiement). */
export async function cancelOrder(db: Db, userId: number, publicId: string): Promise<OrderRow> {
  const order = await findOrderByPublicId(db, publicId);
  if (!order || order.user_id !== userId) throw notFound('Commande introuvable.');
  if (!isOpenStatus(order.status)) throw conflict('Cette commande ne peut plus être annulée.');
  const updated = await db.one<OrderRow>(
    "UPDATE payment_orders SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status IN ('pending', 'processing', 'awaiting_transfer') RETURNING *",
    [order.id],
  );
  if (!updated) throw conflict('Cette commande ne peut plus être annulée.');
  return updated;
}

export interface ConfirmationInput {
  provider: string;
  providerTxnId: string | null;
  payerAccount?: string;
  receivedAt?: Date;
  confirmedBy?: number;
}

export type ConfirmationResult =
  | { outcome: 'confirmed'; payment: PaymentRow; effectApplied: boolean }
  | { outcome: 'already_paid'; paymentId: number }
  | { outcome: 'closed'; paymentId: null };

/**
 * Effet métier du règlement (dossier acquitté, inscription activée, échéance soldée).
 * Renvoie null si l'effet est appliqué, sinon le motif pour lequel il est impossible.
 * Doit s'exécuter dans la transaction de l'encaissement.
 */
async function applyPaymentEffect(
  tx: Db,
  order: OrderRow,
  program: ProgramRow,
  paymentId: number,
  settings: Settings,
): Promise<string | null> {
  const admissionId = order.metadata_json.admissionId ?? null;
  const admissionOf = (): Promise<AdmissionRow | null> =>
    admissionId ? findAdmissionById(tx, admissionId) : Promise.resolve(null);

  switch (order.purpose) {
    case 'application_fee': {
      // Après un refus, la commande peut viser un dossier déjà clos : les frais restent acquis
      // pour le prochain dossier du même cursus.
      const admission = (await admissionOf()) ?? (await openAdmission(tx, order.user_id, order.program_id));
      if (!admission || admission.user_id !== order.user_id) return 'dossier d’admission introuvable';
      if (admission.application_fee_paid) return 'frais de dossier déjà acquittés';
      await tx.execute('UPDATE admissions SET application_fee_paid = TRUE, updated_at = now() WHERE id = $1', [
        admission.id,
      ]);
      return null;
    }
    case 'registration_fee': {
      const admission = await admissionOf();
      if (!admission || admission.user_id !== order.user_id) return 'dossier d’admission introuvable';
      if (admission.status !== 'validated') return 'dossier d’admission non validé';
      if (admission.registration_fee_paid) return 'frais d’inscription déjà acquittés';
      await tx.execute('UPDATE admissions SET registration_fee_paid = TRUE, updated_at = now() WHERE id = $1', [
        admission.id,
      ]);
      return null;
    }
    case 'ponctuelle':
    case 'tuition': {
      if (order.purpose === 'tuition') {
        const admission = await admissionOf();
        if (!admission || admission.user_id !== order.user_id) return 'dossier d’admission introuvable';
        if (admission.status !== 'validated') return 'dossier d’admission non validé';
      }
      const existing = await findEnrollment(tx, order.user_id, program.id);
      // Une inscription certifiante existe déjà : ce second règlement doit être examiné (remboursement).
      if (existing?.track === 'certified') return 'inscription déjà certifiante';
      await activateCertifiedEnrollment(tx, {
        userId: order.user_id,
        program,
        plan: order.metadata_json.plan === 'installments' ? 'installments' : 'full',
        paymentId,
        settings,
      });
      return null;
    }
    case 'installment': {
      if (!order.installment_id) return 'échéance inconnue';
      const result = await tx.execute(
        "UPDATE installments SET status = 'paid', paid_at = now(), payment_id = $2 WHERE id = $1 AND status = 'pending'",
        [order.installment_id, paymentId],
      );
      if ((result.rowCount ?? 0) === 0) return 'échéance déjà réglée ou annulée';
      if (order.enrollment_id) await refreshEnrollmentBlocking(tx, order.enrollment_id, settings);
      return null;
    }
  }
}

/**
 * Encaisse une commande : reçu numéroté, facture soldée, effet sur le dossier ou l'inscription.
 * Tout se fait en une seule transaction ; un appel répété ne produit jamais deux reçus.
 * Un règlement reçu alors que son effet est devenu impossible est tout de même enregistré
 * (l'argent a été reçu) et signalé à l'administration pour examen.
 */
export async function confirmOrder(db: Db, orderId: number, input: ConfirmationInput): Promise<ConfirmationResult> {
  const settings = await getSettings(db);
  const result = await db.tx(async (tx) => {
    const order = await tx.one<OrderRow>('SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!order) throw notFound('Commande introuvable.');

    const existing = await tx.one<{ id: number }>('SELECT id FROM payments WHERE order_id = $1', [orderId]);
    if (existing) return { outcome: 'already_paid' as const, paymentId: existing.id, reviewReason: null };
    if (order.status === 'refunded') return { outcome: 'closed' as const, paymentId: null, reviewReason: null };

    const program = await findProgram(tx, order.program_id);
    if (!program) throw notFound('Formation introuvable.');

    const payment = await insertRow<PaymentRow>(tx, 'payments', {
      order_id: orderId,
      invoice_id: order.invoice_id,
      user_id: order.user_id,
      program_id: order.program_id,
      enrollment_id: order.enrollment_id,
      receipt_number: await allocateDocumentNumber(tx, 'REC', new Date().getUTCFullYear()),
      purpose: order.purpose,
      method: order.method,
      provider: input.provider,
      provider_txn_id: input.providerTxnId,
      amount_gnf: order.amount_gnf,
      status: 'completed',
      payer_account: input.payerAccount ?? '',
      received_at: input.receivedAt ?? new Date(),
      confirmed_by: input.confirmedBy ?? null,
    });
    await tx.execute(
      `UPDATE payment_orders SET status = 'paid', paid_at = now(), provider_ref = COALESCE(provider_ref, $2),
         updated_at = now() WHERE id = $1`,
      [orderId, input.providerTxnId],
    );
    await tx.execute(
      `UPDATE invoices SET paid_amount_gnf = paid_amount_gnf + $2,
         status = CASE WHEN paid_amount_gnf + $2 >= total_amount_gnf THEN 'paid' ELSE status END
     WHERE id = $1`,
      [order.invoice_id, order.amount_gnf],
    );

    // L'effet métier dispose de son propre point de sauvegarde : s'il échoue, l'encaissement
    // est conservé et le règlement est marqué à examiner.
    const reviewReason = await tx
      .tx((effect) => applyPaymentEffect(effect, order, program, payment.id, settings))
      .catch((error: unknown) => {
        logger.error({ err: error, orderId }, 'Effet du règlement impossible à appliquer');
        return 'erreur lors de l’application du règlement';
      });
    if (reviewReason) {
      await tx.execute(
        'UPDATE payment_orders SET metadata_json = metadata_json || $2::jsonb, updated_at = now() WHERE id = $1',
        [orderId, JSON.stringify({ needsReview: true, reviewReason })],
      );
    }
    return { outcome: 'confirmed' as const, payment, reviewReason };
  });

  if (result.outcome === 'confirmed') {
    if (result.reviewReason) await flagPaymentForReview(db, result.payment, result.reviewReason);
    await afterConfirmation(db, result.payment, result.reviewReason === null).catch((error) => {
      // L'encaissement est acquis ; les documents et l'e-mail sont régénérés à la demande.
      logger.error(
        { err: error, paymentId: result.payment.id },
        'Documents du paiement non produits après encaissement',
      );
    });
    return { outcome: 'confirmed', payment: result.payment, effectApplied: result.reviewReason === null };
  }
  return result.outcome === 'already_paid'
    ? { outcome: 'already_paid', paymentId: result.paymentId }
    : { outcome: 'closed', paymentId: null };
}

/** Un règlement encaissé sans effet possible doit être examiné (et le plus souvent remboursé). */
async function flagPaymentForReview(db: Db, payment: PaymentRow, reason: string): Promise<void> {
  const order = await findOrderById(db, payment.order_id);
  const text = `Le règlement ${payment.receipt_number} (${formatCurrencyGnf(payment.amount_gnf)}) de la commande ${
    order?.public_id ?? payment.order_id
  } a été encaissé mais n’a pas pu être appliqué : ${reason}. Vérifiez le compte de l’étudiant et procédez, si nécessaire, au remboursement.`;
  logger.error({ paymentId: payment.id, orderId: payment.order_id, reason }, 'Règlement encaissé à examiner');
  await logSecurityEvent(db, {
    userId: payment.user_id,
    eventType: 'payment_needs_review',
    severity: 'critical',
    details: text,
  });
  await alertAdmins(db, { key: `payment-review:${payment.id}`, title: 'Règlement à examiner', text });
}

/**
 * Retire le PDF d'une facture dont la situation vient de changer (encaissement, remboursement) :
 * il est régénéré à la demande avec son nouvel état.
 */
export async function invalidateInvoicePdf(db: Db, invoiceId: number): Promise<void> {
  const invoice = await db.one<{ pdf_media_id: number | null }>('SELECT pdf_media_id FROM invoices WHERE id = $1', [
    invoiceId,
  ]);
  if (!invoice?.pdf_media_id) return;
  await deleteMedia(db, invoice.pdf_media_id);
  await db.execute('UPDATE invoices SET pdf_media_id = NULL WHERE id = $1', [invoiceId]);
}

/** Documents PDF et accusé de réception, après l'encaissement. */
async function afterConfirmation(db: Db, payment: PaymentRow, effectApplied: boolean): Promise<void> {
  // La facture téléchargée avant le règlement indiquait un montant restant dû : elle est refaite « payée ».
  await invalidateInvoicePdf(db, payment.invoice_id);
  await ensurePaymentDocuments(db, payment.id);
  const [payer, program] = await Promise.all([
    findPayer(db, payment.user_id),
    programsById(db, [payment.program_id]).then((map) => map.get(payment.program_id)),
  ]);
  if (!payer) return;

  const content = renderEmail({
    title: `Reçu ${payment.receipt_number} — paiement confirmé`,
    greetingName: payer.firstName,
    intro: effectApplied
      ? 'Nous avons bien reçu votre règlement. Votre reçu officiel est disponible.'
      : 'Nous avons bien reçu votre règlement. Il est en cours de vérification par nos services : votre reçu officiel est dès à présent disponible.',
    details: [
      { label: 'Reçu', value: payment.receipt_number },
      { label: 'Objet', value: PAYMENT_PURPOSE_LABELS[payment.purpose] },
      { label: 'Formation', value: program?.title ?? '—' },
      { label: 'Montant', value: formatCurrencyGnf(payment.amount_gnf) },
      { label: 'Mode de règlement', value: PAYMENT_METHOD_LABELS[payment.method] },
    ],
    buttonLabel: 'Télécharger le reçu (PDF)',
    buttonUrl: `/api/me/payments/${payment.id}/receipt.pdf`,
    note: 'Conservez ce reçu : il tient lieu de justificatif comptable.',
  });
  await enqueueEmail(db, {
    recipientEmail: payer.email,
    recipientName: payer.firstName,
    templateKey: 'payment_receipt',
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody,
  });
}

/** Nom et coordonnées du payeur, tels qu'ils figurent sur les documents. */
function documentParty(payer: Payer): { name: string; email: string; phone: string } {
  return { name: `${payer.firstName} ${payer.lastName}`.trim(), email: payer.email, phone: payer.phone };
}

/**
 * Reçu et facture au format PDF, chiffrés au repos. Produits à la demande s'ils manquent
 * (régénération possible après un incident, sans nouvelle émission de numéro).
 */
export async function ensurePaymentDocuments(
  db: Db,
  paymentId: number,
): Promise<{ receiptMediaId: number; invoiceMediaId: number }> {
  const payment = await findPaymentById(db, paymentId);
  if (!payment) throw notFound('Paiement introuvable.');
  const [order, invoice, payer, program, settings] = await Promise.all([
    findOrderById(db, payment.order_id),
    db.one<InvoiceRow>('SELECT * FROM invoices WHERE id = $1', [payment.invoice_id]),
    findPayer(db, payment.user_id),
    programsById(db, [payment.program_id]).then((map) => map.get(payment.program_id) ?? null),
    getSettings(db),
  ]);
  if (!order || !invoice || !payer) throw notFound('Pièces du paiement introuvables.');

  const programTitle = program?.title ?? 'Formation';
  let receiptMediaId = payment.receipt_media_id;
  if (!receiptMediaId || !(await findMedia(db, receiptMediaId))) {
    const pdf = await renderReceiptPdf({
      receiptNumber: payment.receipt_number,
      issuedAt: payment.received_at,
      purposeLabel: PAYMENT_PURPOSE_LABELS[payment.purpose],
      methodLabel: PAYMENT_METHOD_LABELS[payment.method],
      payer: documentParty(payer),
      programTitle,
      invoiceNumber: invoice.invoice_number,
      amountGnf: payment.amount_gnf,
      receivedBy: settings.organizationName,
      settings,
    });
    const media = await storeEncrypted(db, {
      kind: 'pdf',
      ownerId: payment.user_id,
      originalName: `recu-${payment.receipt_number}.pdf`,
      mime: 'application/pdf',
      buffer: pdf,
      metadata: { document: 'receipt', paymentId },
    });
    receiptMediaId = media.id;
    await db.execute('UPDATE payments SET receipt_media_id = $2 WHERE id = $1', [payment.id, media.id]);
  }

  let invoiceMediaId = invoice.pdf_media_id;
  if (!invoiceMediaId || !(await findMedia(db, invoiceMediaId))) {
    invoiceMediaId = await renderAndStoreInvoice(db, {
      invoice,
      order,
      payer,
      programTitle,
      statusLabel:
        invoice.status === 'paid' ? 'Payée' : invoice.status === 'refunded' ? 'Remboursée' : 'En attente de règlement',
      settings,
    });
  }
  return { receiptMediaId, invoiceMediaId };
}

interface InvoiceRenderInput {
  invoice: InvoiceRow;
  order: OrderRow;
  payer: Payer;
  programTitle: string;
  statusLabel: string;
  settings: Settings;
}

async function renderAndStoreInvoice(db: Db, input: InvoiceRenderInput): Promise<number> {
  const { invoice, order, payer, settings } = input;
  const pdf = await renderInvoicePdf({
    invoiceNumber: invoice.invoice_number,
    issuedAt: invoice.issued_at,
    dueAt: invoice.due_at,
    statusLabel: input.statusLabel,
    customer: documentParty(payer),
    programTitle: input.programTitle,
    lines: [{ label: invoice.label, amountGnf: invoice.total_amount_gnf }],
    paidAmountGnf: invoice.paid_amount_gnf,
    settings,
    transfer:
      order.method === 'virement'
        ? {
            beneficiary: settings.transferBeneficiary,
            bank: settings.transferBankName,
            account: settings.transferBankAccount,
          }
        : null,
  });
  const media = await storeEncrypted(db, {
    kind: 'pdf',
    ownerId: invoice.user_id,
    originalName: `facture-${invoice.invoice_number}.pdf`,
    mime: 'application/pdf',
    buffer: pdf,
    metadata: { document: 'invoice', invoiceId: invoice.id },
  });
  await db.execute('UPDATE invoices SET pdf_media_id = $2 WHERE id = $1', [invoice.id, media.id]);
  return media.id;
}

/** Facture au format PDF, produite à la demande (y compris avant tout encaissement : virement en attente). */
export async function ensureInvoiceDocument(db: Db, invoiceId: number): Promise<number> {
  const invoice = await db.one<InvoiceRow>('SELECT * FROM invoices WHERE id = $1', [invoiceId]);
  if (!invoice) throw notFound('Facture introuvable.');
  if (invoice.pdf_media_id && (await findMedia(db, invoice.pdf_media_id))) return invoice.pdf_media_id;

  const payment = await db.one<PaymentRow>('SELECT * FROM payments WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1', [
    invoiceId,
  ]);
  if (payment) return (await ensurePaymentDocuments(db, payment.id)).invoiceMediaId;

  const [order, payer, program, settings] = await Promise.all([
    db.one<OrderRow>('SELECT * FROM payment_orders WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1', [invoiceId]),
    findPayer(db, invoice.user_id),
    programsById(db, [invoice.program_id]).then((map) => map.get(invoice.program_id) ?? null),
    getSettings(db),
  ]);
  if (!order || !payer) throw notFound('Facture introuvable.');
  return renderAndStoreInvoice(db, {
    invoice,
    order,
    payer,
    programTitle: program?.title ?? 'Formation',
    statusLabel: 'En attente de règlement',
    settings,
  });
}

export async function findInvoiceById(db: Db, id: number): Promise<InvoiceRow | null> {
  return db.one<InvoiceRow>('SELECT * FROM invoices WHERE id = $1', [id]);
}

/** Contenu d'un PDF officiel, déchiffré pour son titulaire (ou le service financier). */
export async function readOfficialPdf(db: Db, mediaId: number): Promise<{ buffer: Buffer; fileName: string } | null> {
  const media = await readEncrypted(db, mediaId);
  if (!media || media.record.mime !== 'application/pdf') return null;
  return { buffer: media.buffer, fileName: media.record.original_name };
}

function transferInstructions(invoiceNumber: string, settings: Settings): TransferInstructionsDto {
  return {
    reference: invoiceNumber,
    beneficiary: settings.transferBeneficiary,
    bank: settings.transferBankName,
    account: settings.transferBankAccount,
  };
}

/** Commandes prêtes à être renvoyées par l'API, avec reçu, facture et justificatif éventuels. */
export async function toOrderDtos(db: Db, rows: OrderRow[]): Promise<OrderDto[]> {
  if (rows.length === 0) return [];
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id),
  );
  const invoices = new Map(
    (
      await db.many<InvoiceRow>('SELECT * FROM invoices WHERE id = ANY($1::bigint[])', [
        rows.map((row) => row.invoice_id),
      ])
    ).map((invoice) => [invoice.id, invoice]),
  );
  const payments = new Map(
    (
      await db.many<PaymentRow>('SELECT * FROM payments WHERE order_id = ANY($1::bigint[]) ORDER BY id ASC', [
        rows.map((row) => row.id),
      ])
    ).map((payment) => [payment.order_id, payment]),
  );
  const proofs = new Map(
    (
      await db.many<{ order_id: number; status: 'pending' | 'accepted' | 'rejected'; review_comment: string | null }>(
        'SELECT order_id, status, review_comment FROM transfer_proofs WHERE order_id = ANY($1::bigint[]) ORDER BY id DESC',
        [rows.map((row) => row.id)],
      )
    ).map((proof) => [proof.order_id, proof]),
  );
  const settings = await getSettings(db);
  const now = Date.now();

  return rows.map((order) => {
    const invoice = invoices.get(order.invoice_id);
    const payment = payments.get(order.id);
    const proof = proofs.get(order.id);
    // Une commande restée sans règlement au-delà de sa validité est affichée expirée,
    // même si le passage périodique ne l'a pas encore clos.
    const expired = isOpenStatus(order.status) && order.expires_at.getTime() < now;
    // La page de règlement n'a d'intérêt que pendant qu'un règlement en ligne est encore possible.
    const awaitingPayment = (order.status === 'pending' || order.status === 'processing') && !expired;
    return {
      publicId: order.public_id,
      purpose: order.purpose,
      method: order.method,
      amountGnf: order.amount_gnf,
      status: expired ? 'expired' : order.status,
      programId: order.program_id,
      programTitle: programs.get(order.program_id)?.title ?? 'Formation supprimée',
      invoiceNumber: invoice?.invoice_number ?? '—',
      createdAt: order.created_at.toISOString(),
      expiresAt: order.expires_at.toISOString(),
      paidAt: order.paid_at ? order.paid_at.toISOString() : null,
      provider: order.provider,
      paymentUrl: awaitingPayment ? order.provider_session_url : null,
      isSandbox: order.provider === 'sandbox',
      transfer:
        order.method === 'virement' && order.status === 'awaiting_transfer' && !expired && invoice
          ? transferInstructions(invoice.invoice_number, settings)
          : null,
      transferProof: proof ? { status: proof.status, comment: proof.review_comment } : null,
      receiptNumber: payment?.receipt_number ?? null,
      receiptUrl: payment ? `/api/me/payments/${payment.id}/receipt.pdf` : null,
      invoiceUrl: invoice ? `/api/me/invoices/${invoice.id}.pdf` : null,
    };
  });
}

export async function toPaymentDtos(db: Db, rows: PaymentRow[]): Promise<PaymentDto[]> {
  if (rows.length === 0) return [];
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id),
  );
  return rows.map((payment) => ({
    id: payment.id,
    receiptNumber: payment.receipt_number,
    programId: payment.program_id,
    programTitle: programs.get(payment.program_id)?.title ?? 'Formation supprimée',
    purpose: payment.purpose,
    method: payment.method,
    amountGnf: payment.amount_gnf,
    status: payment.status,
    receivedAt: payment.received_at.toISOString(),
    receiptUrl: `/api/me/payments/${payment.id}/receipt.pdf`,
    invoiceUrl: `/api/me/invoices/${payment.invoice_id}.pdf`,
  }));
}
