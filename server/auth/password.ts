import crypto from 'node:crypto';
import { hash, verify, type Options } from '@node-rs/argon2';

/** Ancien hachage scrypt du prototype, exécuté sans bloquer le serveur. */
function legacyScrypt(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

// Paramètres recommandés (OWASP) : Argon2id (algorithme 2), 19 Mio de mémoire, 2 passes, 1 thread.
const TARGET = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const ARGON2_OPTIONS: Options = {
  algorithm: 2,
  memoryCost: TARGET.memoryCost,
  timeCost: TARGET.timeCost,
  parallelism: TARGET.parallelism,
};

export interface PasswordVerification {
  valid: boolean;
  /** Le mot de passe est juste mais stocké avec un ancien format : à rehacher. */
  needsRehash: boolean;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** Un hachage doit être refait s'il n'est pas déjà au format Argon2id avec les paramètres courants. */
export function passwordNeedsRehash(storedHash: string): boolean {
  const match = /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(storedHash);
  if (!match) return true;
  const [, version, memory, time, parallelism] = match;
  return (
    version !== '19' ||
    Number(memory) !== TARGET.memoryCost ||
    Number(time) !== TARGET.timeCost ||
    Number(parallelism) !== TARGET.parallelism
  );
}

/**
 * Vérifie un mot de passe. Reconnaît aussi l'ancien format scrypt du prototype,
 * pour que les comptes existants migrent sans friction vers Argon2id.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<PasswordVerification> {
  if (typeof storedHash !== 'string' || storedHash.length === 0) {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const salt = parts[1];
    const expected = Buffer.from(parts[2] ?? '', 'hex');
    const actual = await legacyScrypt(password, salt ?? '');
    const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    return { valid, needsRehash: valid };
  }

  if (!storedHash.startsWith('$argon2')) {
    return { valid: false, needsRehash: false };
  }

  const valid = await verify(storedHash, password);
  return { valid, needsRehash: valid && passwordNeedsRehash(storedHash) };
}

let dummyHash: Promise<string> | null = null;

/**
 * Coût identique à une vraie vérification, pour un résultat toujours négatif.
 * Sert à empêcher de découvrir qu'un compte existe en mesurant le temps de réponse.
 */
export async function dummyVerify(password: string): Promise<boolean> {
  dummyHash ??= hashPassword('compte-inexistant-calibration');
  const reference = await dummyHash;
  await verify(reference, password);
  return false;
}
