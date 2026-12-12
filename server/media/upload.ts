import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import type { RequestHandler } from 'express';
import { payloadTooLarge, badRequest } from '../errors.ts';

/** Reçoit un fichier en mémoire (jamais écrit tel quel sur le disque), avec une taille maximale. */
export function uploadMiddleware(maxBytes: number, fieldName = 'file'): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 20 },
  });
  return (req, res, next) => {
    upload.single(fieldName)(req, res, (error: unknown) => {
      if (!error) {
        next();
        return;
      }
      const failure = error as { code?: string; message?: string };
      if (failure.code === 'LIMIT_FILE_SIZE') {
        next(payloadTooLarge(`Fichier trop volumineux : ${Math.round(maxBytes / (1024 * 1024))} Mo au maximum.`));
        return;
      }
      if (failure.code === 'LIMIT_UNEXPECTED_FILE' || failure.code === 'LIMIT_FILE_COUNT') {
        next(badRequest(`Un seul fichier est attendu, dans le champ « ${fieldName} ».`));
        return;
      }
      next(badRequest('Versement de fichier impossible.'));
    });
  };
}

export interface UploadedFile {
  originalName: string;
  mime: string;
  buffer: Buffer;
}

/** Extrait le fichier reçu de la requête, sous forme typée. */
export function uploadedFile(req: Express.Request): UploadedFile {
  const file = req.file;
  if (!file || !file.buffer) throw badRequest('Aucun fichier reçu.');
  return { originalName: file.originalname ?? 'fichier', mime: file.mimetype ?? '', buffer: file.buffer };
}

export type SniffedType = 'pdf' | 'jpg' | 'png' | 'webp' | 'zip' | 'mp4' | null;

/**
 * Nature réelle du fichier, d'après ses premiers octets — jamais d'après le nom
 * ni le type déclaré par le navigateur, que n'importe qui peut falsifier.
 */
export async function sniffFileType(buffer: Buffer): Promise<SniffedType> {
  const detected = await fileTypeFromBuffer(buffer.subarray(0, 4100));
  switch (detected?.mime) {
    case 'application/pdf':
      return 'pdf';
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'application/zip':
      return 'zip';
    case 'video/mp4':
      return 'mp4';
    default:
      return null;
  }
}
