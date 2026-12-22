import express from 'express';
import type { Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { getDb } from '../auth/middleware.ts';
import { config } from '../config.ts';
import { suppressEmail } from '../email/queue.ts';
import { badRequest, notFound, unauthorized } from '../errors.ts';
import { registerRoutes, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { verifyWebhook } from '../lib/webhooks.ts';
import { logger } from '../logger.ts';
import { findSandboxSession, sandboxEnabled } from '../payments/sandbox.ts';
import { stripeEventToNotification, verifyStripeSignature } from '../payments/stripe.ts';
import { PUBLIC_ID_PATTERN } from '../schemas/common.ts';
import { processPaymentNotification } from '../services/payment-notifications.ts';
import { logSecurityEvent } from '../services/security-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

/** Corps brut conservé tel quel : la signature porte sur les octets exacts envoyés par le prestataire. */
const rawBody: RequestHandler = express.raw({ type: '*/*', limit: '512kb' });

const ResendEventSchema = z.object({
  type: z.string().max(100),
  data: z
    .object({
      event_id: z.string().max(200).optional(),
      email: z.string().max(254).optional(),
      bounce: z.object({ type: z.string().max(50).optional(), message: z.string().max(500).optional() }).optional(),
    })
    .optional(),
});

/** Notification du prestataire simulé : mêmes en-têtes de signature que Resend, corps propre à la plateforme. */
const SandboxEventSchema = z.object({
  eventId: z
    .string()
    .min(8)
    .max(120)
    .regex(/^[A-Za-z0-9_.:-]+$/),
  orderPublicId: z.string().regex(PUBLIC_ID_PATTERN),
  outcome: z.enum(['paid', 'failed', 'cancelled']),
});

function header(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
}

function bodyOf(req: Request): string {
  return Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Notifications de Resend. Un rebond définitif ou une plainte pour spam retire
 * l'adresse de la liste d'envoi : plus aucun message ne lui sera adressé.
 */
const resendWebhook: Handler = async (req, res) => {
  if (!config.RESEND_WEBHOOK_SECRET) throw unauthorized('Notifications non configurées.');

  const payload = bodyOf(req);
  const headers = {
    id: header(req, 'svix-id'),
    timestamp: header(req, 'svix-timestamp'),
    signature: header(req, 'svix-signature'),
  };
  const refusal = verifyWebhook({ payload, headers, secret: config.RESEND_WEBHOOK_SECRET });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, 'Notification Resend refusée');
    throw unauthorized('Signature de notification invalide.');
  }

  const parsed = ResendEventSchema.safeParse(parseJson(payload));
  if (!parsed.success) throw badRequest('Notification illisible.');

  const { type, data } = parsed.data;
  const db = getDb(req);
  // Après vérification, l'identifiant d'en-tête est toujours présent.
  const externalId = data?.event_id || headers.id!;

  // Chaque notification n'est traitée qu'une fois, même si le prestataire la renvoie.
  const claimed = await db.one<{ id: number }>(
    `INSERT INTO webhook_events (provider, external_id, event_type, payload_json)
     VALUES ('resend', $1, $2, $3::jsonb)
     ON CONFLICT (provider, external_id) DO NOTHING
     RETURNING id`,
    [externalId, type, payload],
  );
  if (!claimed) {
    res.json({ received: true, duplicate: true });
    return;
  }
  await db.execute('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [claimed.id]);

  const email = (data?.email ?? '').trim().toLowerCase();
  const bounceType = data?.bounce?.type;
  const mustSuppress =
    email.length > 0 &&
    (type === 'email.complained' ||
      (type === 'email.bounced' && (bounceType === 'Permanent' || bounceType === 'Undetermined')));

  if (mustSuppress) {
    const reason =
      type === 'email.complained'
        ? 'Plainte pour spam déclarée par le destinataire.'
        : `Rebond définitif : ${data?.bounce?.message ?? 'adresse inaccessible'}`;
    await suppressEmail(db, email, reason);
    await logSecurityEvent(db, {
      email,
      eventType: 'email_address_suppressed',
      severity: 'warning',
      details: reason,
    });
  }

  res.json({ received: true });
};

/**
 * Règlements annoncés par le prestataire simulé, à destination des outils de test et de
 * démonstration. Le montant pris en compte est celui du registre du prestataire simulé,
 * jamais celui du message reçu.
 */
const sandboxPaymentWebhook: Handler = async (req, res) => {
  if (!sandboxEnabled() || !config.SANDBOX_WEBHOOK_SECRET) throw unauthorized('Notifications non configurées.');

  const payload = bodyOf(req);
  const refusal = verifyWebhook({
    payload,
    headers: {
      id: header(req, 'webhook-id'),
      timestamp: header(req, 'webhook-timestamp'),
      signature: header(req, 'webhook-signature'),
    },
    secret: config.SANDBOX_WEBHOOK_SECRET,
  });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, 'Notification du prestataire simulé refusée');
    throw unauthorized('Signature de notification invalide.');
  }

  const parsed = SandboxEventSchema.safeParse(parseJson(payload));
  if (!parsed.success) throw badRequest('Notification illisible.');
  const db = getDb(req);
  const session = await findSandboxSession(db, parsed.data.orderPublicId);
  if (!session) throw notFound('Paiement d’essai introuvable.');
  const outcome = await processPaymentNotification(db, {
    eventId: parsed.data.eventId,
    provider: 'sandbox',
    eventType: `sandbox.${parsed.data.outcome}`,
    status: parsed.data.outcome,
    orderPublicId: parsed.data.orderPublicId,
    providerRef: session.ref,
    amountGnf: session.amount_gnf,
    transactionId: `pi_${session.ref}`,
    payload,
  });
  res.json({ received: true, outcome });
};

/**
 * Règlements annoncés par Stripe. Les événements sans effet attendu sont acquittés sans être
 * traités ; tout le reste passe par le traitement commun des notifications de règlement.
 */
const stripePaymentWebhook: Handler = async (req, res) => {
  if (config.PAYMENT_PROVIDER !== 'stripe' || !config.STRIPE_WEBHOOK_SECRET) {
    throw unauthorized('Notifications non configurées.');
  }

  const payload = bodyOf(req);
  const refusal = verifyStripeSignature({
    payload,
    header: header(req, 'stripe-signature'),
    secret: config.STRIPE_WEBHOOK_SECRET,
  });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, 'Notification Stripe refusée');
    await logSecurityEvent(getDb(req), {
      eventType: 'payment_webhook_refused',
      severity: 'warning',
      ip: req.ip,
      details: `Notification de règlement refusée : ${refusal}.`,
    });
    throw unauthorized('Signature de notification invalide.');
  }

  const reading = stripeEventToNotification(parseJson(payload));
  if (!reading.eventId || !reading.eventType) throw badRequest('Notification illisible.');
  const outcome = reading.notification ? await processPaymentNotification(getDb(req), reading.notification) : 'ignored';
  res.json({ received: true, outcome });
};

export function webhookRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/webhooks/resend',
      summary: 'Notifications de Resend (rebonds, plaintes) ; signature vérifiée',
      tags: ['Webhooks'],
      auth: 'public',
      guard: [rawBody],
      handler: resendWebhook,
    },
    {
      method: 'post',
      path: '/api/webhooks/payments/sandbox',
      summary: 'Règlements annoncés par le prestataire simulé ; signature vérifiée (démonstration et tests)',
      tags: ['Webhooks'],
      auth: 'public',
      guard: [rawBody],
      handler: sandboxPaymentWebhook,
    },
    {
      method: 'post',
      path: '/api/webhooks/payments/stripe',
      summary: 'Règlements annoncés par Stripe ; signature vérifiée',
      tags: ['Webhooks'],
      auth: 'public',
      guard: [rawBody],
      handler: stripePaymentWebhook,
    },
  ];
}

export function mountWebhookRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, webhookRouteSpecs(), records);
}
