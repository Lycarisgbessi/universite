import crypto from 'node:crypto';
import { getSecrets } from '../crypto/secrets.ts';
import { config } from '../config.ts';

/**
 * Billets de diffusion : URL signées à durée de vie courte. Un billet vaut pour un média,
 * un titulaire et une session ; il ne donne rien d'autre, et il meurt vite. Le contenu ne
 * se télécharge pas : il se diffuse en ligne, jamais en pièce jointe.
 */

const TICKET_TTL_SECONDS = 120;

export interface StreamTicket {
  token: string;
  expiresAt: Date;
}

export interface StreamClaims {
  kind: 'stream';
  mediaId: number;
  userId: number;
  sessionRef: string;
  exp: number;
}

const hmacOf = (): crypto.Hmac => crypto.createHmac('sha256', getSecrets().authSessionSecret);

const sign = (payload: string): string => hmacOf().update(payload).digest('base64url');

/** Ticket court pour un média et un titulaire, lié à la session qui l'a demandé. */
export function issueStreamTicket(mediaId: number, userId: number, sessionRef: string): StreamTicket {
  const exp = Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS;
  const body = `stream.${mediaId}.${userId}.${sessionRef}.${exp}`;
  return { token: `${Buffer.from(body).toString('base64url')}.${sign(body)}`, expiresAt: new Date(exp * 1000) };
}

export function verifyStreamTicket(token: string): StreamClaims | null {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = Buffer.from(token.slice(0, dot), 'base64url').toString('utf8');
  const expected = sign(body);
  const given = token.slice(dot + 1);
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return null;
  }
  const parts = body.split('.');
  if (parts.length !== 5 || parts[0] !== 'stream') return null;
  const [, media, user, sessionRef, exp] = parts ?? [];
  if (!media || !user || !sessionRef) return null;
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires * 1000 < Date.now()) return null;
  return {
    kind: 'stream',
    mediaId: Number(media),
    userId: Number(user),
    sessionRef,
    exp: expires,
  };
}

/** Adresse complète d'un flux signé, telle que le lecteur la charge. */
export function streamUrlOf(ticket: { token: string }): string {
  return `${config.APP_URL}/api/lms/stream/${encodeURIComponent(ticket.token)}`;
}
