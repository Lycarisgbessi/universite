import type { Response } from 'express';

/** Types de contenu admis pour un fichier servi au navigateur ; tout autre est servi en octets. */
const SAFE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/csv',
  'text/csv; charset=utf-8',
]);

export interface StoredDownload {
  buffer: Buffer;
  mime: string;
  fileName: string;
}

/**
 * Envoie un fichier personnel (pièce de dossier, reçu, facture) : jamais mis en cache par un
 * intermédiaire, avec un nom de fichier maîtrisé, et sans possibilité pour son contenu d'être
 * interprété comme une page du site.
 */
export function sendStoredFile(res: Response, file: StoredDownload, disposition: 'inline' | 'attachment'): void {
  const clean =
    file.fileName
      .replace(/["\\\r\n]/g, '')
      .trim()
      .slice(0, 120) || 'document';
  const asciiName =
    clean
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]/g, '')
      .trim() || 'document';
  res.setHeader('Content-Type', SAFE_CONTENT_TYPES.has(file.mime) ? file.mime : 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(clean)}`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  // Taille annoncée : le navigateur peut suivre un téléchargement et vérifier qu'il est entier.
  // (Le middleware de compression, qui sans cela transmet ces réponses par morceaux, retire
  // lui-même cet en-tête s'il compresse.)
  res.setHeader('Content-Length', String(Buffer.byteLength(file.buffer)));
  if (disposition === 'attachment') {
    // Un fichier versé par un utilisateur est toujours téléchargé : il ne s'exécute jamais sur le site.
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  }
  res.end(file.buffer);
}
