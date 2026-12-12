import crypto from 'node:crypto';
import fs from 'node:fs';

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomBytes(count: number): Buffer {
  return crypto.randomBytes(count);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Code court difficile à deviner et agréable à lire à voix haute :
 * alphabet sans 0, O, 1, I, alimenté par le générateur cryptographique.
 */
export function randomCode(length: number, alphabet: string = TOKEN_ALPHABET): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  // Rejet simple du biais modulo : on ne garde que des indices strictement inférieurs au plus petit multiple.
  const limit = 256 - (256 % alphabet.length);
  let cursor = 0;
  while (out.length < length) {
    if (cursor >= bytes.length) return randomCode(length, alphabet);
    const value = bytes[cursor];
    cursor += 1;
    if (value === undefined || value >= limit) continue;
    out += alphabet[value % alphabet.length];
  }
  return out;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacHex(secret: string, input: string): string {
  return crypto.createHmac('sha256', secret).update(input).digest('hex');
}

export function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}
