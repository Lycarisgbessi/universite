import crypto from 'node:crypto';
import { Transform } from 'node:stream';

/**
 * Déchiffrement AES-256-GCM par tranche, sans charger le fichier entier.
 *
 * Le format « UVE1 » (server/crypto/boxes.ts) est auto-portant :
 *   « UVE1 » (4 o) | IV (12 o) | sceau GCM (16 o) | texte chiffré.
 * En mode CTR, le texte chiffré occupe exactement une place égale au texte clair :
 * la tranche claire [start, end] se déchiffre depuis la tranche chiffrée correspondante,
 * en reconstituant le flux de chiffrement (AES-ECB de l'IV suivi du compteur 32 bits).
 * Pour 96 bits d'IV, le compteur du premier bloc de données vaut 2 (SP 800-38D, §7.1).
 *
 * Limite assumée : une tranche partielle ne peut pas vérifier le sceau GCM (il couvre
 * tout le fichier). L'intégrité complète reste contrôlée par l'empreinte SHA-256 du
 * contenu clair, vérifiée à chaque lecture intégrale (media_assets.sha256).
 */

const BLOCK_SIZE = 16;
const DATA_COUNTER_OFFSET = 2;

/** Bloc de flux de chiffrement n° index (base 0) : AES-256-ECB(clé, IV ‖ compteur 32 bits). */
function keystreamBlock(key: Buffer, iv: Buffer, index: number): Buffer {
  const counterBlock = Buffer.alloc(BLOCK_SIZE);
  iv.copy(counterBlock, 0);
  counterBlock.writeUInt32BE(index + DATA_COUNTER_OFFSET, 12);
  const aes = crypto.createCipheriv('aes-256-ecb', key, null);
  return aes.update(counterBlock);
}

/** Déchiffre la tranche chiffrée correspondant au texte clair qui commence à plainStart. */
export function decryptSlice(key: Buffer, iv: Buffer, ciphertextSlice: Buffer, plainStart: number): Buffer {
  const output = Buffer.allocUnsafe(ciphertextSlice.length);
  let consumed = 0;
  while (consumed < ciphertextSlice.length) {
    const absolute = plainStart + consumed;
    const blockIndex = Math.floor(absolute / BLOCK_SIZE);
    const offsetInBlock = absolute % BLOCK_SIZE;
    const keystream = keystreamBlock(key, iv, blockIndex);
    const take = Math.min(BLOCK_SIZE - offsetInBlock, ciphertextSlice.length - consumed);
    for (let i = 0; i < take; i += 1) {
      output[consumed + i] = ciphertextSlice[consumed + i]! ^ keystream[offsetInBlock + i]!;
    }
    consumed += take;
  }
  return output;
}

/** Déchiffre la tranche d'un fichier « UVE1 » (l'IV est lu dans son entête). */
export function decryptFileSlice(encryptedFile: Buffer, plainStart: number, plainEnd: number, key: Buffer): Buffer {
  const iv = encryptedFile.subarray(4, 4 + 12);
  const ciphertext = encryptedFile.subarray(32 + plainStart, 32 + plainEnd + 1);
  return decryptSlice(key, iv, ciphertext, plainStart);
}

/** Flux de transformation qui déchiffre au fil de l'eau, à partir de plainStart. */
export class GcmRangeDecryptStream extends Transform {
  private readonly key: Buffer;
  private readonly iv: Buffer;
  private nextPlainOffset: number;

  constructor(key: Buffer, iv: Buffer, plainStart: number) {
    super();
    this.key = key;
    this.iv = iv;
    this.nextPlainOffset = plainStart;
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    try {
      const plain = decryptSlice(this.key, this.iv, chunk, this.nextPlainOffset);
      this.nextPlainOffset += chunk.length;
      callback(null, plain);
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
