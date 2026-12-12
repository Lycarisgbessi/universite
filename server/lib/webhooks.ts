import crypto from 'node:crypto';
import { timingSafeEqualStrings } from '../crypto/tokens.ts';

/**
 * Signatures au format « Standard Webhooks », utilisé par Resend pour ses notifications
 * (rebonds, plaintes). Signature : HMAC-SHA256 de « <identifiant>.<horodatage>.<corps> »,
 * encodée en base64, présentée dans l'en-tête sous la forme « v1,<signature> ».
 *
 * Secret « whsec_… » : la suite est décodée en base64 (convention des prestataires).
 * Tout autre secret est pris tel quel, octets UTF-8 (secrets générés par l'application).
 */

export interface WebhookHeaders {
  id?: string;
  timestamp?: string;
  signature?: string;
}

/** Écart maximal admis entre l'horodatage de la notification et l'heure du serveur. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

const VERSION = 'v1';

function keyOf(secret: string): Buffer {
  if (secret.startsWith('whsec_')) return Buffer.from(secret.slice('whsec_'.length), 'base64');
  return Buffer.from(secret, 'utf8');
}

function signatureOf(secret: string, id: string, timestamp: string, payload: string): string {
  return crypto.createHmac('sha256', keyOf(secret)).update(`${id}.${timestamp}.${payload}`).digest('base64');
}

/** Produit les trois en-têtes à envoyer avec une notification (utilisé par les tests et les outils). */
export function signWebhook(
  payload: string,
  secret: string,
  options: { id?: string; timestamp?: string } = {},
): Required<WebhookHeaders> {
  const id = options.id ?? crypto.randomUUID();
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  return {
    id,
    timestamp,
    signature: `${VERSION},${signatureOf(secret, id, timestamp, payload)}`,
  };
}

/** Renvoie la raison du refus, ou null si la signature est valide. */
export function verifyWebhook(options: {
  payload: string;
  headers: WebhookHeaders;
  secret: string;
  toleranceSeconds?: number;
}): string | null {
  const { payload, headers, secret } = options;
  const tolerance = options.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (!headers.id || !headers.timestamp || !headers.signature) {
    return 'en-têtes de signature absents';
  }
  if (payload.length > 512 * 1024) return 'corps trop volumineux';

  const timestamp = Number(headers.timestamp);
  if (!Number.isInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > tolerance) {
    return 'horodatage invalide ou trop ancien';
  }

  // Un même en-tête peut porter plusieurs signatures (rotation de secret).
  const expected = signatureOf(secret, headers.id, headers.timestamp, payload);
  const valid = headers.signature.split(/\s+/).some((candidate) => {
    const [version, value] = candidate.split(',');
    return version === VERSION && value !== undefined && timingSafeEqualStrings(value, expected);
  });
  return valid ? null : 'signature invalide';
}
