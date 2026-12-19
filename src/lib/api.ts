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
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (csrfToken && MUTATIONS.has(options.method?.toUpperCase() ?? 'GET')) {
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
