import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  STRIPE_MAX_LIFETIME_MINUTES,
  STRIPE_MIN_LIFETIME_MINUTES,
  STRIPE_TOLERANCE_SECONDS,
  buildCheckoutForm,
  parseCheckoutSession,
  stripeEventToNotification,
  stripeLifetimeMinutes,
  verifyStripeSignature,
} from '../../server/payments/stripe.ts';

/**
 * Adaptateur Stripe : la plateforme n'a pas (encore) de compte Stripe. Ce qui ne dépend pas
 * d'un compte — signature des notifications, lecture des événements, forme de la demande de
 * paiement — est vérifié ici sur des données représentatives.
 */

const NOW_MS = Date.UTC(2026, 11, 12, 12, 0, 0);
const NOW_SECONDS = Math.floor(NOW_MS / 1000);
/** Secret de notification tel que Stripe le remet : « whsec_… » suivi d'octets en base64. */
const BASE64_SECRET = `whsec_${Buffer.from('secret-de-notification-stripe-0123456789').toString('base64')}`;
const RAW_SECRET = 'secret-brut-0123456789abcdef0123456789abcdef';

/** En-tête « Stripe-Signature » calculé comme Stripe : HMAC-SHA256 hexadécimal de « <t>.<corps> ». */
function signatureHeader(payload: string, secret: string, timestamp = NOW_SECONDS): string {
  const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice('whsec_'.length), 'base64') : Buffer.from(secret);
  const signature = crypto.createHmac('sha256', key).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

const verify = (payload: string, header: string | undefined, secret = BASE64_SECRET): string | null =>
  verifyStripeSignature({ payload, header, secret, nowMs: NOW_MS });

describe('signature des notifications Stripe', () => {
  it('accepte une signature récente, avec un secret en base64 ou brut', () => {
    const payload = '{"id":"evt_1","type":"ping"}';
    expect(verify(payload, signatureHeader(payload, BASE64_SECRET))).toBeNull();
    expect(verify(payload, signatureHeader(payload, RAW_SECRET), RAW_SECRET)).toBeNull();
    // Plusieurs signatures peuvent coexister (rotation de secret) : une seule suffit.
    const rotated = `${signatureHeader(payload, BASE64_SECRET)},v1=${'0'.repeat(64)}`;
    expect(verify(payload, rotated)).toBeNull();
  });

  it('refuse un corps modifié, un autre secret ou un en-tête mal formé', () => {
    const payload = '{"id":"evt_1","type":"checkout.session.completed"}';
    const header = signatureHeader(payload, BASE64_SECRET);

    expect(verify(`${payload} `, header)).toBe('signature invalide');
    expect(verify(payload, header, RAW_SECRET)).toBe('signature invalide');
    // Un secret dont le préfixe est maquillé n'est pas décodé en base64 : signature différente.
    expect(verify(payload, header, `whsecX${BASE64_SECRET.slice('whsec_'.length)}`)).toBe('signature invalide');

    expect(verify(payload, undefined)).toBe('en-tête de signature absent');
    expect(verify(payload, '')).toBe('en-tête de signature illisible');
    expect(verify(payload, 'nimporte-quoi')).toBe('en-tête de signature illisible');
    expect(verify(payload, `v1=${'a'.repeat(64)}`)).toBe('en-tête de signature illisible');
    expect(verify(payload, `t=pas-un-nombre,v1=${'a'.repeat(64)}`)).toBe('en-tête de signature illisible');
    expect(verify(payload, `t=${NOW_SECONDS}`)).toBe('en-tête de signature illisible');
    // Une signature tronquée ou d'une autre longueur n'est jamais comparée comme valide.
    const truncated = signatureHeader(payload, BASE64_SECRET).slice(0, -2);
    expect(verify(payload, truncated)).toBe('signature invalide');
  });

  it('refuse une notification trop ancienne ou datée du futur (rejeu)', () => {
    const payload = '{"id":"evt_1"}';
    const old = NOW_SECONDS - STRIPE_TOLERANCE_SECONDS - 1;
    expect(verify(payload, signatureHeader(payload, BASE64_SECRET, old))).toBe('horodatage invalide ou trop ancien');
    const ahead = NOW_SECONDS + STRIPE_TOLERANCE_SECONDS + 1;
    expect(verify(payload, signatureHeader(payload, BASE64_SECRET, ahead))).toBe('horodatage invalide ou trop ancien');
    // À la limite exacte de la tolérance, la notification reste acceptée.
    expect(verify(payload, signatureHeader(payload, BASE64_SECRET, NOW_SECONDS - STRIPE_TOLERANCE_SECONDS))).toBeNull();
  });
});

describe('lecture des événements Stripe', () => {
  const checkoutSession = (overrides: Record<string, unknown>) => ({
    id: 'evt_checkout',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test_a1b2c3',
        object: 'checkout.session',
        payment_status: 'paid',
        amount_total: 250_000,
        currency: 'gnf',
        payment_intent: 'pi_3QX92VALMONT',
        metadata: { order: 'CommandePublique12345678' },
        client_reference_id: 'CommandePublique12345678',
        ...overrides,
      },
    },
  });

  it('reconnaît un règlement reçu et le rattache à sa commande', () => {
    const event = checkoutSession({});
    expect(stripeEventToNotification(event)).toEqual({
      eventId: 'evt_checkout',
      eventType: 'checkout.session.completed',
      notification: {
        eventId: 'evt_checkout',
        provider: 'stripe',
        eventType: 'checkout.session.completed',
        status: 'paid',
        orderPublicId: 'CommandePublique12345678',
        providerRef: 'cs_test_a1b2c3',
        amountGnf: 250_000,
        transactionId: 'pi_3QX92VALMONT',
        payload: JSON.stringify(event),
      },
    });
  });

  it('ignore une session terminée mais non payée, et un échec de tentative', () => {
    expect(stripeEventToNotification(checkoutSession({ payment_status: 'unpaid' })).notification).toBeNull();
    const failed = {
      id: 'evt_failed',
      type: 'payment_intent.payment_failed',
      data: { object: { id: 'pi_1', amount: 250_000, metadata: { order: 'Commande' } } },
    };
    expect(stripeEventToNotification(failed)).toEqual({
      eventId: 'evt_failed',
      eventType: 'payment_intent.payment_failed',
      notification: null,
    });
    // Un événement sans identifiant ne peut pas être tracé : il n'est pas traité.
    const { id: _eventId, ...anonymous } = checkoutSession({});
    expect(stripeEventToNotification(anonymous)).toEqual({
      eventId: null,
      eventType: 'checkout.session.completed',
      notification: null,
    });
  });

  it('reconnaît une session expirée, un règlement confirmé par l’intention de paiement et un remboursement', () => {
    const expired = {
      id: 'evt_exp',
      type: 'checkout.session.expired',
      data: { object: { id: 'cs_1', metadata: { order: 'C1' } } },
    };
    expect(stripeEventToNotification(expired).notification).toMatchObject({
      status: 'expired',
      orderPublicId: 'C1',
      providerRef: 'cs_1',
      amountGnf: null,
      transactionId: null,
    });

    const succeeded = {
      id: 'evt_pi',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_9', amount: 600_000, metadata: { order: 'C2' } } },
    };
    expect(stripeEventToNotification(succeeded).notification).toMatchObject({
      status: 'paid',
      orderPublicId: 'C2',
      providerRef: null,
      amountGnf: 600_000,
      transactionId: 'pi_9',
    });

    const refunded = {
      id: 'evt_refund',
      type: 'charge.refunded',
      data: { object: { id: 'ch_7', payment_intent: 'pi_9', amount_refunded: 300_000 } },
    };
    expect(stripeEventToNotification(refunded).notification).toMatchObject({
      status: 'refunded',
      orderPublicId: null,
      amountGnf: 300_000,
      transactionId: 'pi_9',
    });
  });

  it('ne tire aucune information d’un événement inconnu ou mal formé', () => {
    const nothing = { eventId: null, eventType: null, notification: null };
    expect(stripeEventToNotification('du texte')).toEqual(nothing);
    expect(stripeEventToNotification(null)).toEqual(nothing);
    expect(stripeEventToNotification({ id: 'evt_x', type: 'customer.created' })).toEqual({
      eventId: 'evt_x',
      eventType: 'customer.created',
      notification: null,
    });
    // Un montant absent ou non entier n'est jamais deviné : il reste inconnu.
    const odd = checkoutSession({ amount_total: '250000' });
    expect(stripeEventToNotification(odd).notification?.amountGnf).toBeNull();
    const withoutRef = checkoutSession({ metadata: undefined, client_reference_id: undefined });
    expect(stripeEventToNotification(withoutRef).notification?.orderPublicId).toBeNull();
  });
});

describe('ouverture du règlement Stripe', () => {
  it('demande un paiement du montant exact de la commande, en francs guinéens, rattaché à sa référence', () => {
    const form = buildCheckoutForm({
      order: { public_id: 'CommandePublique12345678', amount_gnf: 1_250_000, idempotency_key: 'clef-idempotence-1' },
      label: 'Frais d’inscription annuels — Licence en Architecture',
      payerEmail: 'etudiant@exemple.gn',
      successUrl: 'https://exemple.gn/retour?issue=success',
      cancelUrl: 'https://exemple.gn/retour?issue=cancel',
      expiresAtSeconds: NOW_SECONDS + 3_600,
    });
    expect(Object.fromEntries(form)).toEqual({
      mode: 'payment',
      locale: 'fr',
      customer_email: 'etudiant@exemple.gn',
      client_reference_id: 'CommandePublique12345678',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'gnf',
      'line_items[0][price_data][unit_amount]': '1250000',
      'line_items[0][price_data][product_data][name]': 'Frais d’inscription annuels — Licence en Architecture',
      'line_items[0][price_data][product_data][description]': 'Commande CommandePublique12345678',
      'metadata[order]': 'CommandePublique12345678',
      'metadata[idempotency_key]': 'clef-idempotence-1',
      'payment_intent_data[metadata][order]': 'CommandePublique12345678',
      success_url: 'https://exemple.gn/retour?issue=success',
      cancel_url: 'https://exemple.gn/retour?issue=cancel',
      expires_at: String(NOW_SECONDS + 3_600),
    });
  });

  it('ne retient une session que si la réponse de Stripe est complète', () => {
    const session = {
      id: 'cs_test_abc',
      object: 'checkout.session',
      url: 'https://checkout.stripe.com/c/pay/abc',
      expires_at: NOW_SECONDS + 3_600,
    };
    expect(parseCheckoutSession(session)).toEqual({
      id: 'cs_test_abc',
      url: 'https://checkout.stripe.com/c/pay/abc',
      expiresAt: NOW_SECONDS + 3_600,
    });
    expect(parseCheckoutSession({ ...session, object: 'payment_intent' })).toBeNull();
    expect(parseCheckoutSession({ ...session, id: 'pi_pas_une_session' })).toBeNull();
    expect(parseCheckoutSession({ ...session, url: 'javascript:alert(1)' })).toBeNull();
    expect(parseCheckoutSession({ ...session, url: undefined })).toBeNull();
    expect(parseCheckoutSession({ ...session, expires_at: 'bientôt' })).toBeNull();
    expect(parseCheckoutSession(null)).toBeNull();
  });

  it('cale la durée de validité sur les bornes imposées par Stripe', () => {
    expect(stripeLifetimeMinutes(STRIPE_MIN_LIFETIME_MINUTES - 20)).toBe(STRIPE_MIN_LIFETIME_MINUTES);
    expect(stripeLifetimeMinutes(90)).toBe(90);
    expect(stripeLifetimeMinutes(99_999)).toBe(STRIPE_MAX_LIFETIME_MINUTES);
  });
});
