import crypto from 'node:crypto';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '../../shared/permissions.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { badRequest, forbidden, notFound, unprocessable } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { PositiveId, required } from '../schemas/common.ts';
import { MEDIA_KINDS, findMedia, type MediaKind, type MediaRecord } from '../media/store.ts';
import { isBlobStorage } from '../storage/index.ts';
import { createPackageFromMedia } from '../services/scorm.ts';
import { randomToken } from '../lib/ids.ts';

/**
 * Téléversements directs navigateur → stockage objet (Vercel Blob). Les gros fichiers
 * ne traversent jamais la fonction serverless (corps limité à ~4,5 Mo) : le serveur
 * délivre un jeton client borné au fichier demandé, le navigateur chiffre le contenu
 * (AES-256-GCM, clé générée ici, une par fichier) puis verse le chiffré directement,
 * et confirme enfin pour transformer la ligne en attente en média définitif.
 */

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Fichiers';

/** Taille maximale par nature prise en charge en direct ; les autres natures sont refusées. */
const DIRECT_LIMITS: Partial<Record<MediaKind, number>> = {
  video: 2 * 1024 * 1024 * 1024,
  scorm: 200 * 1024 * 1024,
  document: 50 * 1024 * 1024,
  image: 10 * 1024 * 1024,
};

/** Sceau GCM (16 o) + entête « UVE1 » (4 o) + IV (12 o) : le chiffré cadré fait 32 o de plus. */
const GCM_FRAME_BYTES = 16 + 4 + 12;

const DirectTokenSchema = z
  .object({
    kind: z.enum(MEDIA_KINDS, { error: 'Nature de fichier inconnue.' }),
    sizeBytes: z.number({ error: 'Taille invalide.' }).int().positive('La taille doit être strictement positive.'),
    contentType: z
      .string()
      .trim()
      .regex(/^[\w.+-]+\/[\w.+-]+$/, 'Type de contenu invalide.')
      .max(160, 'Type de contenu trop long.'),
    originalName: required(255),
  })
  .strict();
type DirectTokenInput = z.infer<typeof DirectTokenSchema>;

/** IV AES-GCM : 12 octets, encodés en base64 (16 caractères sans remplissage). */
const ivSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9+/\-_]{16}$/, 'Vecteur d’initialisation invalide.')
  .refine((value) => Buffer.from(value, 'base64').byteLength === 12, 'Vecteur d’initialisation invalide.');

const DirectCompleteSchema = z
  .object({
    pathname: z.string().trim().min(1, 'Ce champ est obligatoire.').max(300, 'Chemin trop long.'),
    iv: ivSchema,
    originalName: z.string().trim().max(255, 'Nom trop long.').optional(),
  })
  .strict();
type DirectCompleteInput = z.infer<typeof DirectCompleteSchema>;

const ScormFromMediaSchema = z
  .object({
    programId: PositiveId,
    mediaId: PositiveId,
    title: required(200),
  })
  .strict();
type ScormFromMediaInput = z.infer<typeof ScormFromMediaSchema>;

interface PendingUploadRow {
  pathname: string;
  kind: MediaKind;
  owner_id: number;
  size_bytes: number;
  content_type: string;
  original_name: string;
  file_key: string;
}

/**
 * Garde de rôle des versements d'enseignement (mêmes comptes que les routes de contenu
 * pédagogique : enseignants, direction pédagogique, administration).
 */
function assertCanUploadDirect(user: Express.AuthUser): void {
  if (!hasPermission(user.role, 'courses:edit_own')) {
    throw forbidden('Téléversement réservé à l’équipe pédagogique.');
  }
}

/** Le versant direct ne concerne que les natures dont la taille dépasse le corps de la fonction. */
function directLimitOf(kind: MediaKind): number {
  const limit = DIRECT_LIMITS[kind];
  if (limit === undefined) {
    throw unprocessable(
      'Téléversement direct non prévu pour cette nature de fichier : utilisez le versement standard.',
    );
  }
  return limit;
}

/** Délivre un jeton client Blob borné : un chemin imposé, une taille plafonnée, un type imposé. */
const directToken: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated<DirectTokenInput>(req, 'body');

  if (!isBlobStorage()) {
    throw unprocessable('Téléversement direct indisponible : le stockage objet n’est pas configuré.');
  }
  const limit = directLimitOf(input.kind);
  if (input.sizeBytes > limit) {
    throw badRequest(`Fichier trop volumineux : ${Math.round(limit / (1024 * 1024))} Mo au maximum.`);
  }

  const pathname = ['files', input.kind, randomToken(2), `${randomToken(16)}.bin`].join('/');
  // Clé de chiffrement du navigateur : elle n'est jamais renvoyée au client sans la ligne
  // en attente qui la porte, et ne quitte pas la base une fois le média confirmé.
  const fileKey = crypto.randomBytes(32).toString('base64');

  const pending = await ctx.db.one<PendingUploadRow>(
    `INSERT INTO pending_uploads (pathname, kind, owner_id, size_bytes, content_type, original_name, file_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING pathname, kind, owner_id, size_bytes, content_type, original_name, file_key`,
    [pathname, input.kind, ctx.userId, input.sizeBytes, input.contentType, input.originalName, fileKey],
  );
  if (!pending) throw new Error('Enregistrement du téléversement impossible.');

  // Le navigateur verse le chiffré AES-GCM : taille du clair + balise d'authentification.
  const { generateClientTokenFromReadWriteToken } = await import('@vercel/blob/client');
  const token = await generateClientTokenFromReadWriteToken({
    pathname,
    maximumSizeInBytes: input.sizeBytes + GCM_FRAME_BYTES,
    allowedContentTypes: ['application/octet-stream'],
    addRandomSuffix: false,
    allowOverwrite: false,
  });

  res.status(201).json({ token, pathname, fileKey });
};

/** Confirme un téléversement direct : la ligne en attente devient un média chiffré définitif. */
const directComplete: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated<DirectCompleteInput>(req, 'body');

  const pending = await ctx.db.one<PendingUploadRow>(
    'SELECT pathname, kind, owner_id, size_bytes, content_type, original_name, file_key FROM pending_uploads WHERE pathname = $1',
    [input.pathname],
  );
  if (!pending) throw notFound('Téléversement inconnu ou expiré.');
  if (pending.owner_id !== ctx.userId) throw forbidden('Ce téléversement appartient à un autre compte.');

  const originalName = input.originalName ?? pending.original_name;
  const media = await ctx.db.tx(async (tx): Promise<MediaRecord | null> => {
    const row = await tx.one<PendingUploadRow>(
      'DELETE FROM pending_uploads WHERE pathname = $1 RETURNING pathname, kind, owner_id, size_bytes, content_type, original_name, file_key',
      [input.pathname],
    );
    if (!row) return null;
    return tx.one<MediaRecord>(
      `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, encryption_iv, status, direct_key, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, 'direct', $7, 'ready', $8, '{}'::jsonb)
       RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, status, metadata_json, created_at`,
      [
        row.kind,
        row.owner_id,
        originalName.slice(0, 255),
        row.content_type,
        row.size_bytes,
        row.pathname,
        input.iv,
        row.file_key,
      ],
    );
  });
  if (!media) throw notFound('Téléversement inconnu ou déjà confirmé.');

  res.json({
    media: {
      id: media.id,
      kind: media.kind,
      originalName: media.original_name,
      mime: media.mime,
      sizeBytes: media.size_bytes,
      storagePath: media.storage_path,
    },
  });
};

/** Crée un colis SCORM d'une formation à partir d'un média déjà stocké (téléversé en direct). */
const scormFromMedia: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated<ScormFromMediaInput>(req, 'body');

  if (!(await findProgram(ctx.db, input.programId))) throw notFound('Formation introuvable.');
  const media = await findMedia(ctx.db, input.mediaId);
  if (!media) throw notFound('Média introuvable.');
  const pkg = await createPackageFromMedia(ctx.db, {
    programId: input.programId,
    mediaId: input.mediaId,
    ownerId: ctx.userId,
    title: input.title,
    originalName: media.original_name,
  });
  res.status(201).json(pkg);
};

export function uploadsRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/uploads/direct-token',
      summary: 'Délivre un jeton de téléversement direct (navigateur → stockage objet, chiffré côté client)',
      tags: [TAG],
      auth: 'session',
      body: DirectTokenSchema,
      handler: directToken,
    },
    {
      method: 'post',
      path: '/api/uploads/direct-complete',
      summary: 'Confirme un téléversement direct et enregistre le média associé',
      tags: [TAG],
      auth: 'session',
      body: DirectCompleteSchema,
      handler: directComplete,
    },
    {
      method: 'post',
      path: '/api/uploads/scorm/from-media',
      summary: 'Crée, pour une formation, un colis SCORM depuis un média déjà téléversé',
      tags: [TAG],
      auth: 'session',
      body: ScormFromMediaSchema,
      handler: scormFromMedia,
    },
  ];
}

export function mountUploadsRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, uploadsRouteSpecs(), records);
}
