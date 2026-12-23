import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pipeline } from 'node:stream/promises';
import { decryptFileSlice, decryptSlice, GcmRangeDecryptStream } from '../../server/lib/range-decrypt.ts';
import { encryptBuffer } from '../../server/crypto/boxes.ts';

describe('Déchiffrement GCM par tranche', () => {
  const key = crypto.randomBytes(32);
  const plain = crypto.randomBytes(1003);
  const file = encryptBuffer(plain, key);
  const iv = file.subarray(4, 16);
  const ciphertext = file.subarray(32);

  it('le déchiffrement intégral correspond au contenu clair', () => {
    expect(decryptSlice(key, iv, ciphertext, 0).equals(plain)).toBe(true);
  });

  it('les tranches arbitraires correspondent au contenu clair', () => {
    const ranges: Array<[number, number]> = [
      [0, 100],
      [5, 5],
      [150, 400],
      [16, 31],
      [990, 1002],
      [1002, 1002],
    ];
    for (const [start, end] of ranges) {
      const slice = decryptSlice(key, iv, ciphertext.subarray(start, end + 1), start);
      expect(slice.equals(plain.subarray(start, end + 1)), `tranche ${start}-${end}`).toBe(true);
    }
  });

  it('decryptFileSlice lit depuis le fichier chiffré complet', () => {
    const slice = decryptFileSlice(file, 300, 500, key);
    expect(slice.equals(plain.subarray(300, 501))).toBe(true);
  });

  it('le flux de transformation déchiffre des tranches irrégulières', async () => {
    const cuts = [3, 17, 64, 1, 100, 818];
    let offset = 0;
    const source = async function* () {
      for (const size of cuts) {
        yield ciphertext.subarray(offset, offset + size);
        offset += size;
      }
    };
    const output = await pipeline(source(), new GcmRangeDecryptStream(key, iv, 0), async (stream) => {
      const parts: Buffer[] = [];
      for await (const part of stream) parts.push(part);
      return Buffer.concat(parts);
    });
    expect(output.equals(plain)).toBe(true);
  });
});
