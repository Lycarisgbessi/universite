/**
 * Client HTTP de la plateforme : même origine, session par cookie (le navigateur l'envoie
 * tout seul), jeton CSRF posé par le serveur à l'ouverture de session et renvoyé sur
 * chaque requête qui modifie des données. Aucun jeton n'est conservé côté JavaScript.
 */

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

export interface ApiErrorShape {
  message: string;
  code: string;
  details?: unknown;
  requestId?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(status: number, error: ApiErrorShape) {
    super(error.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code;
    this.details = error.details;
    this.requestId = error.requestId;
  }
}

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function parse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok) {
    if (contentType.includes('application/json')) {
      const body = (await response.json()) as { error?: ApiErrorShape };
      if (body.error) throw new ApiError(response.status, body.error);
    }
    throw new ApiError(response.status, { message: `Erreur serveur (${response.status})`, code: 'SERVER_ERROR' });
  }
  if (contentType.includes('application/json')) return (await response.json()) as T;
  return (await response.text()) as unknown as T;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const methode = options.method?.toUpperCase() ?? 'GET';
  // Toute mutation part en JSON, même sans contenu : le serveur refuse les requêtes
  // de modification sans type de contenu, et un corps vide évite l'ambiguïté.
  if (MUTATIONS.has(methode) && !(options.body instanceof FormData)) {
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (options.body === undefined) options = { ...options, body: '{}' };
  } else if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (csrfToken && MUTATIONS.has(methode)) {
    headers.set('x-csrf-token', csrfToken);
  }
  // Même origine : le cookie de session part avec la requête, sans configuration.
  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  return parse<T>(response);
}

/** Fichier envoyé en versement (multipart) : même discipline de session et d'erreur. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const headers = new Headers();
  if (csrfToken) headers.set('x-csrf-token', csrfToken);
  const response = await fetch(path, { method: 'POST', headers, credentials: 'same-origin', body: form });
  return parse<T>(response);
}

// --- Téléversement direct (navigateur → stockage objet, chiffré côté client) ---
//
// Les gros fichiers ne traversent jamais la fonction serverless (corps borné à ~4,5 Mo) :
// le serveur délivre un jeton client Vercel Blob et une clé AES-256-GCM (une par fichier),
// le navigateur chiffre le contenu puis verse le chiffré directement au stockage, et une
// requête finale transforme la ligne en attente en média définitif.

/** Natures de fichier prises en charge par le téléversement direct. */
export type DirectUploadKind = 'video' | 'document' | 'image' | 'scorm';

/** Média enregistré après confirmation d'un téléversement direct. */
export interface DirectUploadMedia {
  id: number;
  kind: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  storagePath: string;
}

export interface DirectUploadProgress {
  phase: 'encrypting' | 'uploading' | 'finalizing';
  percentage: number;
}

export type DirectUploadProgressListener = (progress: DirectUploadProgress) => void;

/** Octets → base64 (le vecteur d'initialisation repart vers le serveur). */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Base64 → octets (la clé de chiffrement arrive du serveur). */
function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Téléverse un fichier en direct : jeton et clé demandés au serveur, contenu chiffré
 * localement (AES-256-GCM, IV de 12 octets tiré ici), envoi direct au stockage objet
 * puis confirmation. La progression, si écoutée, décrit les trois phases.
 */
export async function uploadDirect(
  kind: DirectUploadKind,
  file: File,
  onProgress?: DirectUploadProgressListener,
): Promise<DirectUploadMedia> {
  const issued = await apiRequest<{ token: string; pathname: string; fileKey: string }>(
    '/api/uploads/direct-token',
    {
      method: 'POST',
      body: JSON.stringify({
        kind,
        sizeBytes: file.size,
        contentType: file.type || 'application/octet-stream',
        originalName: file.name,
      }),
    },
  );

  onProgress?.({ phase: 'encrypting', percentage: 0 });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', base64ToBytes(issued.fileKey), 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await file.arrayBuffer()));
  // Format « UVE1 » du serveur : entête, IV, sceau (les 16 derniers octets WebCrypto),
  // puis le texte chiffré. Le serveur lit le fichier dans cet ordre exact.
  const magic = new TextEncoder().encode('UVE1');
  const seal = sealed.subarray(sealed.length - 16);
  const body = sealed.subarray(0, sealed.length - 16);
  const frame = new Uint8Array(magic.length + iv.length + seal.length + body.length);
  frame.set(magic, 0);
  frame.set(iv, magic.length);
  frame.set(seal, magic.length + iv.length);
  frame.set(body, magic.length + iv.length + seal.length);

  onProgress?.({ phase: 'uploading', percentage: 0 });
  const payload = new Blob([frame], { type: 'application/octet-stream' });
  const { put } = await import('@vercel/blob/client');
  await put(issued.pathname, payload, {
    access: 'public',
    token: issued.token,
    contentType: 'application/octet-stream',
    // Au-delà de 100 Mo, l'envoi découpé évite qu'un incident reprenne tout à zéro.
    multipart: payload.size > 100 * 1024 * 1024,
    onUploadProgress: (event) => onProgress?.({ phase: 'uploading', percentage: event.percentage }),
  });

  onProgress?.({ phase: 'finalizing', percentage: 100 });
  const confirmed = await apiRequest<{ media: DirectUploadMedia }>('/api/uploads/direct-complete', {
    method: 'POST',
    body: JSON.stringify({ pathname: issued.pathname, iv: bytesToBase64(iv) }),
  });
  return confirmed.media;
}

/** Retélécharge un fichier personnel (PDF, CSV, image) remis par l'API. */
export async function apiDownload(path: string, fileName: string): Promise<void> {
  const response = await fetch(path, { credentials: 'same-origin' });
  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const body = (await response.json()) as { error?: ApiErrorShape };
      if (body.error) throw new ApiError(response.status, body.error);
    }
    throw new ApiError(response.status, { message: `Erreur serveur (${response.status})`, code: 'SERVER_ERROR' });
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
