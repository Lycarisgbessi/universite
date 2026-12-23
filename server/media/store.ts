import sharp from 'sharp';
import { decryptBuffer, encryptBuffer, isEncryptedFile, sha256Of } from '../crypto/boxes.ts';
import { getSecrets } from '../crypto/secrets.ts';
import type { Db } from '../db/client.ts';
import {
  blobDownloadUrl,
  deleteObject,
  deleteObjects,
  getObject,
  isBlobStorage,
  publicBlobUrl,
  putObject,
} from '../storage/index.ts';
import { randomToken } from '../lib/ids.ts';

/** Natures de fichier gérées par la plateforme. */
export const MEDIA_KINDS = [
  'video',
  'document',
  'image',
  'scorm',
  'admission_document',
  'transfer_proof',
  'attendance_capture',
  'pdf',
] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export interface MediaRecord {
  id: number;
  kind: MediaKind;
  owner_id: number | null;
  original_name: string;
  mime: string;
  size_bytes: number;
  storage_path: string;
  sha256: string;
  /** Clé de chiffrement propre au fichier (téléversement direct chiffré par le navigateur). */
  direct_key: string | null;
  status: string;
  metadata_json: unknown;
  created_at: Date;
}

export interface StoreInput {
  kind: MediaKind;
  ownerId?: number | null;
  originalName: string;
  mime: string;
  buffer: Buffer;
  metadata?: Record<string, unknown>;
}

export function metadataOf(record: MediaRecord): Record<string, unknown> {
  return typeof record.metadata_json === 'object' && record.metadata_json !== null
    ? (record.metadata_json as Record<string, unknown>)
    : {};
}

/**
 * Range un fichier chiffré dans le stockage (AES-256-GCM) et sa description en base.
 * Le nom d'origine n'est jamais utilisé comme chemin : aucun fichier ne peut écraser un autre.
 */
export async function storeEncrypted(db: Db, input: StoreInput): Promise<MediaRecord> {
  const storagePath = ['files', input.kind, randomToken(2), `${randomToken(16)}.bin`].join('/');
  await putObject(storagePath, encryptBuffer(input.buffer, getSecrets().dataEncryptionKey));

  const record = await db.one<MediaRecord>(
    `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, encryption_iv, status, metadata_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'UVE1', 'ready', $8::jsonb)
     RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at`,
    [
      input.kind,
      input.ownerId ?? null,
      input.originalName.slice(0, 255),
      input.mime,
      input.buffer.byteLength,
      storagePath,
      sha256Of(input.buffer),
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  if (!record) {
    await deleteObject(storagePath);
    throw new Error('Enregistrement du fichier impossible.');
  }
  return record;
}

/** Lit et déchiffre un fichier, après avoir vérifié son intégrité (empreinte SHA-256). */
export async function readEncrypted(db: Db, mediaId: number): Promise<{ record: MediaRecord; buffer: Buffer } | null> {
  const record = await findMedia(db, mediaId);
  if (!record) return null;

  const file = await getObject(record.storage_path);
  // Fichier absent du stockage : la route répondra « introuvable », comme pour le média inconnu.
  if (!file) return null;
  if (!isEncryptedFile(file)) throw new Error(`Le fichier ${record.id} n'est pas au format chiffré attendu.`);
  // Un média téléversé en direct (chiffré par le navigateur) a sa propre clé ;
  // son empreinte complète n'est pas connue du serveur : l'intégrité repose sur le sceau GCM.
  const key = record.direct_key ? Buffer.from(record.direct_key, 'base64') : getSecrets().dataEncryptionKey;
  const plain = decryptBuffer(file, key);
  if (!record.direct_key && sha256Of(plain) !== record.sha256) {
    throw new Error(`Intégrité du fichier ${record.id} non vérifiée : contenu modifié.`);
  }
  return { record, buffer: plain };
}

export async function findMedia(db: Db, mediaId: number): Promise<MediaRecord | null> {
  return db.one<MediaRecord>(
    `SELECT id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at
     FROM media_assets WHERE id = $1`,
    [mediaId],
  );
}

/** Supprime un fichier : le stockage d'abord, puis la description. */
export async function deleteMedia(db: Db, mediaId: number): Promise<boolean> {
  const record = await findMedia(db, mediaId);
  if (!record) return false;
  await deleteObject(record.storage_path);
  const result = await db.execute('DELETE FROM media_assets WHERE id = $1', [mediaId]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Retire des fichiers au sein d'une transaction : les descriptions partent avec elle, et les
 * chemins sont rendus pour que les fichiers quittent le disque une fois la transaction
 * engagée. Si elle est annulée, rien n'a été perdu.
 */
export async function forgetMedia(tx: Db, ids: number[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.many<{ storage_path: string }>(
    'DELETE FROM media_assets WHERE id = ANY($1::bigint[]) RETURNING storage_path',
    [ids],
  );
  return rows.map((row) => row.storage_path);
}

/** Efface du stockage des fichiers dont la description a déjà été retirée de la base. */
export async function removeStoredFiles(paths: string[]): Promise<void> {
  await deleteObjects(paths);
}

export const PUBLIC_IMAGE_WIDTH = 1600;

/**
 * Enregistre une image publique (visuels de formation). L'image est ré-encodée en WebP
 * par sharp : tout contenu parasite (métadonnées, script dissimulé) est éliminé.
 */
export async function storePublicImage(
  db: Db,
  input: { buffer: Buffer; ownerId: number | null; originalName: string },
): Promise<MediaRecord> {
  const webp = await sharp(input.buffer, { failOn: 'error', limitInputPixels: 60_000_000 })
    .rotate()
    .resize({ width: PUBLIC_IMAGE_WIDTH, height: PUBLIC_IMAGE_WIDTH, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
  const digest = sha256Of(webp);
  const storagePath = `public/images/${digest.slice(0, 2)}/${digest.slice(0, 20)}.webp`;
  await putObject(storagePath, webp);
  // En mode Blob, l'URL publique du magasin est gardée dans les métadonnées :
  // l'image est servie par le CDN sans passer par le serveur.
  const metadata = isBlobStorage() ? { blobUrl: await blobDownloadUrl(storagePath) } : {};

  const record = await db.one<MediaRecord>(
    `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, status, metadata_json)
     VALUES ('image', $1, $2, 'image/webp', $3, $4, $5, 'ready', $6::jsonb)
     RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at`,
    [input.ownerId, input.originalName.slice(0, 255), webp.byteLength, storagePath, digest, JSON.stringify(metadata)],
  );
  if (!record) {
    await deleteObject(storagePath);
    throw new Error('Enregistrement de l’image impossible.');
  }
  return record;
}

/** Adresse publique d'une image enregistrée par storePublicImage. */
export function publicImageUrl(record: MediaRecord): string {
  const metadataBlobUrl = metadataOf(record).blobUrl;
  if (typeof metadataBlobUrl === 'string' && metadataBlobUrl.length > 0) return metadataBlobUrl;
  const blobUrl = publicBlobUrl(record.storage_path);
  if (blobUrl) return blobUrl;
  return `/media/${record.storage_path.replace(/^public\//, '')}`;
}
