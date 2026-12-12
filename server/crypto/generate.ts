import crypto from 'node:crypto';

/** Secret aléatoire, en hexadécimal (32 octets = 256 bits par défaut). */
export const generateRandomSecret = (bytes = 32): string => crypto.randomBytes(bytes).toString('hex');

/** Clé privée Ed25519 au format PEM, pour signer les certificats. La clé publique en est dérivée. */
export function generateCertificateSigningKey(): string {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}
