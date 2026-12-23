import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { dataPath } from '../config.ts';
import { randomToken } from '../lib/ids.ts';

/**
 * Abstraction du stockage de fichiers : disque local (développement) ou Vercel Blob
 * (hébergement serverless, système de fichiers éphémère). Les clés sont les mêmes
 * chemins relatifs que dataPath() — `files/…`, `public/images/…`, `scorm/…`,
 * `backups/…` — ce qui laisse la colonne media_assets.storage_path inchangée.
 */

export function isBlobStorage(): boolean {
  return typeof process.env.BLOB_READ_WRITE_TOKEN === 'string' && process.env.BLOB_READ_WRITE_TOKEN.length > 0;
}

/** Chemin absolu côté disque ; en mode Blob la clé elle-même sert de chemin logique. */
export function diskPath(key: string): string {
  return dataPath(key);
}

/** Écrit un objet à la clé relative (le disque passe par un fichier temporaire puis renomme). */
export async function putObject(key: string, data: Buffer): Promise<void> {
  if (isBlobStorage()) {
    const { put } = await import('@vercel/blob');
    await put(key, data, { access: 'public', addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const target = dataPath(key);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomToken(6)}.tmp`;
  await fs.promises.writeFile(temporary, data, { mode: 0o600 });
  await fs.promises.rename(temporary, target);
}

/** Lit un objet entier ; null s'il n'existe pas. */
export async function getObject(key: string): Promise<Buffer | null> {
  if (isBlobStorage()) {
    const { get } = await import('@vercel/blob');
    const result = await get(key, { access: 'public' }).catch(() => null);
    if (!result || result.statusCode !== 200) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of result.stream) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  return fs.promises.readFile(dataPath(key)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * Ouvre un objet en flux, éventuellement une tranche (en-tête Range : octets start à end inclus).
 * Retourne le flux web et le code HTTP du stockage (200 complet, 206 tranche) ; null si absent.
 */
export async function getObjectStream(
  key: string,
  range?: { start: number; end: number },
): Promise<{ stream: ReadableStream<Uint8Array>; statusCode: number } | null> {
  if (isBlobStorage()) {
    const { get } = await import('@vercel/blob');
    const headers: Record<string, string> = {};
    if (range) headers.Range = `bytes=${range.start}-${range.end}`;
    const result = await get(key, { access: 'public', headers }).catch(() => null);
    // Le type officiel ne connaît que 200/304 : une requête Range réussie répond en réalité 206.
    if (!result || result.statusCode === 304) return null;
    return { stream: result.stream, statusCode: result.statusCode as 200 | 206 };
  }
  const target = dataPath(key);
  const stat = await fs.promises.stat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  const start = range?.start ?? 0;
  const end = Math.min(range?.end ?? stat.size - 1, stat.size - 1);
  const nodeStream = fs.createReadStream(target, { start, end });
  return { stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>, statusCode: range ? 206 : 200 };
}

/** Supprime un ou plusieurs objets ; silencieux s'ils n'existent pas. */
export async function deleteObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  if (isBlobStorage()) {
    const { del } = await import('@vercel/blob');
    await del(keys).catch(() => undefined);
    return;
  }
  await Promise.all(keys.map((key) => fs.promises.rm(dataPath(key), { force: true })));
}

export async function deleteObject(key: string): Promise<void> {
  return deleteObjects([key]);
}

/** URL téléchargeable (temporaire) d'un objet Blob ; null en mode disque ou objet absent. */
export async function blobDownloadUrl(key: string): Promise<string | null> {
  if (!isBlobStorage()) return null;
  const { head } = await import('@vercel/blob');
  const meta = await head(key).catch(() => null);
  return meta?.downloadUrl ?? null;
}

/** URL publique stable d'un objet (mode Blob, base configurée) ; null sinon (servie par Express). */
export function publicBlobUrl(key: string): string | null {
  const baseUrl = process.env.BLOB_PUBLIC_BASE_URL;
  if (!isBlobStorage() || !baseUrl) return null;
  return `${baseUrl.replace(/\/+$/, '')}/${key}`;
}
