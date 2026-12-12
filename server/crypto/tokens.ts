import crypto from 'node:crypto';

/**
 * Jetons signés à durée de vie courte (URL de flux vidéo, liens de paiement).
 * Format : <contenu base64url>.<signature HMAC-SHA256 base64url>.
 */
export interface SignedTokenPayload {
  [key: string]: string | number | boolean | null;
}

export function signToken(payload: SignedTokenPayload, secret: string, ttlSeconds: number): string {
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSeconds }),
    'utf8',
  ).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyToken(token: string, secret: string): (SignedTokenPayload & { exp: number }) | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;

  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const given = Buffer.from(signature, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedTokenPayload & {
      exp: unknown;
    };
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp * 1000) return null;
    return parsed as SignedTokenPayload & { exp: number };
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Compare deux chaînes en temps constant : la longueur ou le premier octet différent ne se devine pas. */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
