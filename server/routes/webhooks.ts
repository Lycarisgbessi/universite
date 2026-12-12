import express from 'express';
import type { Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { getDb } from '../auth/middleware.ts';
import { suppressEmail } from '../email/queue.ts';
import { badRequest, unauthorized } from '../errors.ts';
import { registerRoutes, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { verifyWebhook } from '../lib/webhooks.ts';
import { logger } from '../logger.ts';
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

function header(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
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

  const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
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
  await db.exec('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [claimed.id]);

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
  ];
}

export function mountWebhookRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, webhookRouteSpecs(), records);
}
