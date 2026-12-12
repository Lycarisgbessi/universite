import crypto from 'node:crypto';
import { config } from '../config.ts';
import { timingSafeEqualStrings } from '../crypto/tokens.ts';
import type { Db } from '../db/client.ts';
import { notFound, providerUnavailable } from '../errors.ts';
import { logger } from '../logger.ts';
import type { PaymentNotification, PaymentProvider } from '../services/payment-notifications.ts';
import type { OrderRow } from '../services/payments.ts';

/**
 * Adaptateur Stripe, sans son kit de développement : deux mécanismes d'API documentés et stables
 * (ouverture d'une session Checkout, signature des notifications).
 * Le franc guinéen est une devise sans décimale : les montants sont des nombres entiers de GNF.
 */

/** Version d'API épinglée : le comportement de Stripe ne change pas avec les versions ultérieures. */
export const STRIPE_API_VERSION = '2024-06-20';
/** Stripe impose de 30 minutes à 24 heures de validité pour une session Checkout ; la marge couvre le décalage d'horloge. */
export const STRIPE_MIN_LIFETIME_MINUTES = 40;
export const STRIPE_MAX_LIFETIME_MINUTES = 24 * 60;
/** Écart maximal admis entre l'horodatage d'une notification et l'heure du serveur. */
export const STRIPE_TOLERANCE_SECONDS = 5 * 60;

const CHECKOUT_ENDPOINT = 'https://api.stripe.com/v1/checkout/sessions';
const REQUEST_TIMEOUT_MS = 15_000;
const UNAVAILABLE_MESSAGE = 'Le règlement en ligne est momentanément indisponible. Réessayez dans un instant.';

/** Durée de vie retenue pour une session Checkout, d'après le réglage de validité des commandes. */
export function stripeLifetimeMinutes(requestedMinutes: number): number {
  return Math.min(STRIPE_MAX_LIFETIME_MINUTES, Math.max(STRIPE_MIN_LIFETIME_MINUTES, Math.round(requestedMinutes)));
}

export interface CheckoutSession {
  id: string;
  url: string;
  /** Fin de validité, en secondes depuis l'origine des temps. */
  expiresAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Paramètres d'ouverture de la session Checkout, prêts à être envoyés (formule encodée). */
export function buildCheckoutForm(input: {
  order: Pick<OrderRow, 'public_id' | 'amount_gnf' | 'idempotency_key'>;
  label: string;
  payerEmail: string;
  successUrl: string;
  cancelUrl: string;
  expiresAtSeconds: number;
}): URLSearchParams {
  const { order } = input;
  return new URLSearchParams({
    mode: 'payment',
    locale: 'fr',
    customer_email: input.payerEmail,
    client_reference_id: order.public_id,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'gnf',
    'line_items[0][price_data][unit_amount]': String(order.amount_gnf),
    'line_items[0][price_data][product_data][name]': input.label,
    'line_items[0][price_data][product_data][description]': `Commande ${order.public_id}`,
    'metadata[order]': order.public_id,
    'metadata[idempotency_key]': order.idempotency_key,
    'payment_intent_data[metadata][order]': order.public_id,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: String(input.expiresAtSeconds),
  });
}

/** Extrait la session ouverte d'une réponse de Stripe ; null si la réponse est inattendue. */
export function parseCheckoutSession(payload: unknown): CheckoutSession | null {
  if (!isRecord(payload) || payload.object !== 'checkout.session') return null;
  const { id, url, expires_at: expiresAt } = payload;
  if (typeof id !== 'string' || !id.startsWith('cs_')) return null;
  if (typeof url !== 'string' || !/^https:\/\/[^\s<>"']+$/.test(url)) return null;
  if (typeof expiresAt !== 'number' || !Number.isInteger(expiresAt) || expiresAt <= 0) return null;
  return { id, url, expiresAt };
}

/** Lorsque Stripe refuse un appel, seuls le type et le code de l'erreur vont dans le journal. */
function refusalOf(payload: unknown): { type: string; code: string } {
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
  return { type: String(error.type ?? ''), code: String(error.code ?? '') };
}

/**
 * Ouvre la page de règlement Stripe d'une commande et l'enregistre sur la commande.
 * La clef d'idempotence porte sur la commande : un nouvel essai après un réseau défaillant
 * ne crée jamais une seconde session.
 */
export async function attachStripeSession(
  db: Db,
  order: OrderRow,
  payerId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<OrderRow> {
  if (order.provider_session_url) return order;
  const apiKey = config.STRIPE_SECRET_KEY;
  if (!apiKey) throw providerUnavailable('Le règlement en ligne n’est pas configuré.');

  const [payer, invoice] = await Promise.all([
    db.one<{ email: string }>('SELECT email FROM users WHERE id = $1', [payerId]),
    db.one<{ label: string }>('SELECT label FROM invoices WHERE id = $1', [order.invoice_id]),
  ]);
  if (!payer || !invoice) throw notFound('Commande introuvable.');

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiresAtSeconds = Math.min(
    Math.floor(order.expires_at.getTime() / 1000),
    nowSeconds + STRIPE_MAX_LIFETIME_MINUTES * 60,
  );
  const form = buildCheckoutForm({
    order,
    label: invoice.label,
    payerEmail: payer.email,
    successUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${order.public_id}&issue=success`,
    cancelUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${order.public_id}&issue=cancel`,
    expiresAtSeconds,
  });

  let response: Response;
  try {
    response = await fetchImpl(CHECKOUT_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_API_VERSION,
        'Idempotency-Key': `valmont-order-${order.id}`,
      },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    logger.error({ err: error, orderId: order.id }, 'Prestataire de paiement injoignable');
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = refusalOf(payload);
    logger.error(
      { orderId: order.id, status: response.status, type: refusal.type, code: refusal.code },
      'Prestataire de paiement : ouverture du règlement refusée',
    );
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }
  const session = parseCheckoutSession(payload);
  if (!session) {
    logger.error({ orderId: order.id }, 'Prestataire de paiement : réponse inattendue');
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }

  const updated = await db.one<OrderRow>(
    `UPDATE payment_orders SET provider_ref = $2, provider_session_url = $3, expires_at = $4, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [order.id, session.id, session.url, new Date(session.expiresAt * 1000)],
  );
  return updated ?? order;
}

/** Clef de signature : les secrets de notification « whsec_… » sont encodés en base64, les autres sont pris tels quels. */
function keyOf(secret: string): Buffer {
  return secret.startsWith('whsec_')
    ? Buffer.from(secret.slice('whsec_'.length), 'base64')
    : Buffer.from(secret, 'utf8');
}

/** Empreinte HMAC-SHA256 hexadécimale, telle que Stripe la calcule. */
function signatureOf(secret: string, signedPayload: string): string {
  return crypto.createHmac('sha256', keyOf(secret)).update(signedPayload).digest('hex');
}

/**
 * Vérifie l'en-tête « Stripe-Signature » d'une notification : t=<horodatage>,v1=<signature>,
 * la signature portant sur « <horodatage>.<corps> ». Renvoie la raison du refus, ou null si
 * la signature est valide et récente.
 */
export function verifyStripeSignature(options: {
  payload: string;
  header: string | undefined;
  secret: string;
  toleranceSeconds?: number;
  nowMs?: number;
}): string | null {
  const { payload, header, secret } = options;
  if (header === undefined) return 'en-tête de signature absent';

  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 't') timestamp = value;
    else if (key === 'v1') signatures.push(value);
  }
  if (signatures.length === 0 || !/^\d{1,15}$/.test(timestamp)) return 'en-tête de signature illisible';

  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const tolerance = options.toleranceSeconds ?? STRIPE_TOLERANCE_SECONDS;
  if (Math.abs(nowSeconds - Number(timestamp)) > tolerance) return 'horodatage invalide ou trop ancien';

  const expected = signatureOf(secret, `${timestamp}.${payload}`);
  const valid = signatures.some((given) => /^[0-9a-f]{64}$/.test(given) && timingSafeEqualStrings(given, expected));
  return valid ? null : 'signature invalide';
}

export interface StripeEventReading {
  eventId: string | null;
  eventType: string | null;
  /** Événement de règlement à traiter ; null si Stripe n'annonce rien à encaisser ni à clôturer. */
  notification: PaymentNotification | null;
}

/**
 * Traduit une notification Stripe en événement de règlement compréhensible par la plateforme.
 * Un échec de tentative de paiement ne clôt rien : l'acheteur peut réessayer dans la même session.
 */
export function stripeEventToNotification(payload: unknown): StripeEventReading {
  if (!isRecord(payload)) return { eventId: null, eventType: null, notification: null };
  const eventId = text(payload.id);
  const eventType = text(payload.type) ?? '';
  const source = isRecord(payload.data) && isRecord(payload.data.object) ? payload.data.object : {};
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const orderRef = text(metadata.order) ?? text(source.client_reference_id);

  type Content = Pick<PaymentNotification, 'status' | 'orderPublicId' | 'providerRef' | 'amountGnf' | 'transactionId'>;
  let content: Content | null = null;

  switch (eventType) {
    case 'checkout.session.completed': {
      // Les paiements différés ne sont pas proposés : une session terminée n'est un règlement
      // reçu que si Stripe le déclare payé.
      if (source.payment_status === 'paid') {
        content = {
          status: 'paid',
          orderPublicId: orderRef,
          providerRef: text(source.id),
          amountGnf: amount(source.amount_total),
          transactionId: text(source.payment_intent),
        };
      }
      break;
    }
    case 'checkout.session.expired': {
      content = {
        status: 'expired',
        orderPublicId: orderRef,
        providerRef: text(source.id),
        amountGnf: null,
        transactionId: null,
      };
      break;
    }
    case 'payment_intent.succeeded': {
      content = {
        status: 'paid',
        orderPublicId: text(metadata.order),
        providerRef: null,
        amountGnf: amount(source.amount),
        transactionId: text(source.id),
      };
      break;
    }
    case 'charge.refunded': {
      // amount_refunded est le cumul remboursé de l'opération.
      content = {
        status: 'refunded',
        orderPublicId: null,
        providerRef: null,
        amountGnf: amount(source.amount_refunded),
        transactionId: text(source.payment_intent),
      };
      break;
    }
    default:
      break;
  }

  if (!eventId || !content) return { eventId, eventType: eventType || null, notification: null };
  const provider: PaymentProvider = 'stripe';
  return {
    eventId,
    eventType,
    notification: { eventId, provider, eventType, payload: JSON.stringify(payload), ...content },
  };
}

export const stripeWebhookConfigured = (): boolean =>
  config.PAYMENT_PROVIDER === 'stripe' && !!config.STRIPE_WEBHOOK_SECRET;
