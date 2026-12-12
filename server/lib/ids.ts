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
  if (!Number.isInteger(length) || length < 1 || length > 256 || alphabet.length < 2 || alphabet.length > 256) {
    throw new Error('Paramètres de génération de code invalides.');
  }
  // Rejet du biais modulo : seuls les octets strictement inférieurs au plus grand multiple
  // de la taille de l'alphabet sont utilisés, pour que chaque caractère soit équiprobable.
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const value of crypto.randomBytes(length * 2)) {
      if (value < limit) {
        out += alphabet[value % alphabet.length];
        if (out.length === length) break;
      }
    }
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
