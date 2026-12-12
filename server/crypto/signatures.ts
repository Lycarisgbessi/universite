import crypto from 'node:crypto';

/**
 * Signature électronique des certificats (Ed25519).
 * La clé privée ne quitte jamais le serveur ; la clé publique est publiée pour
 * permettre à un tiers de vérifier un certificat sans dépendre de la plateforme.
 */

/** JSON canonique : clés triées, aucun espacement, encodage stable. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return 'null';
}

export function payloadHash(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function signJson(payload: unknown, privateKeyPem: string): string {
  const key = crypto.createPrivateKey(privateKeyPem.replace(/\\n/g, '\n'));
  const signature = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), key);
  return signature.toString('base64');
}

export function verifyJsonSignature(payload: unknown, signatureBase64: string, publicKeyPem: string): boolean {
  try {
    const key = crypto.createPublicKey(publicKeyPem.replace(/\\n/g, '\n'));
    return crypto.verify(
      null,
      Buffer.from(canonicalJson(payload), 'utf8'),
      key,
      Buffer.from(signatureBase64, 'base64'),
    );
  } catch {
    return false;
  }
}

export function derivePublicKeyPem(privateKeyPem: string): string {
  const key = crypto.createPrivateKey(privateKeyPem.replace(/\\n/g, '\n'));
  return crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
}

/** Empreinte lisible de la clé publique, imprimable sur les documents. */
export function publicKeyFingerprint(publicKeyPem: string): string {
  const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  const hex = crypto.createHash('sha256').update(der).digest('hex').toUpperCase();
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex;
}
