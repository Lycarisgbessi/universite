import crypto from 'node:crypto';

/**
 * Chiffrement des fichiers au repos (AES-256-GCM). Chaque fichier est auto-portant :
 * entête « UVE1 », vecteur d'initialisation, sceau d'authentification, puis le contenu chiffré.
 */
const MAGIC = Buffer.from('UVE1', 'ascii');
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER_LENGTH = MAGIC.length + IV_LENGTH + TAG_LENGTH;

export interface EncryptedFile {
  buffer: Buffer;
  sha256: string;
}

export function encryptBuffer(plain: Buffer, key: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const file = Buffer.alloc(HEADER_LENGTH + ciphertext.length);
  MAGIC.copy(file, 0);
  iv.copy(file, MAGIC.length);
  cipher.getAuthTag().copy(file, MAGIC.length + IV_LENGTH);
  ciphertext.copy(file, HEADER_LENGTH);
  return file;
}

export function isEncryptedFile(buffer: Buffer): boolean {
  return buffer.length >= HEADER_LENGTH && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}

export function decryptBuffer(file: Buffer, key: Buffer): Buffer {
  if (!isEncryptedFile(file)) {
    throw new Error('Fichier chiffré au format inattendu.');
  }
  const iv = file.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
  const tag = file.subarray(MAGIC.length + IV_LENGTH, HEADER_LENGTH);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(file.subarray(HEADER_LENGTH)), decipher.final()]);
}

/** Empreinte SHA-256 du contenu en clair (permet de détecter les doublons et de prouver l'intégrité). */
export function sha256Of(plain: Buffer): string {
  return crypto.createHash('sha256').update(plain).digest('hex');
}

/** Chiffre du texte (utilisé pour la file d'e-mails qui contient des codes secrets). */
export function encryptText(plain: string, key: Buffer): string {
  return `enc:v1:${encryptBuffer(Buffer.from(plain, 'utf8'), key).toString('base64')}`;
}

export function isEncryptedText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith('enc:v1:');
}

export function decryptText(value: string, key: Buffer): string {
  return decryptBuffer(Buffer.from(value.slice('enc:v1:'.length), 'base64'), key).toString('utf8');
}
