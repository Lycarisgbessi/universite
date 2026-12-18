export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code = 'ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown): ApiError =>
  new ApiError(400, message, 'BAD_REQUEST', details);

export const unauthorized = (message = 'Authentification requise.'): ApiError =>
  new ApiError(401, message, 'UNAUTHORIZED');

export const forbidden = (message = 'Accès refusé : droits insuffisants pour cette action.'): ApiError =>
  new ApiError(403, message, 'FORBIDDEN');

export const notFound = (message = 'Ressource introuvable.'): ApiError => new ApiError(404, message, 'NOT_FOUND');

export const conflict = (message: string): ApiError => new ApiError(409, message, 'CONFLICT');

/** Conflit que l'interface peut reconnaître (place prise, inscription déjà faite…). */
export const conflictReason = (message: string, reason: string): ApiError =>
  new ApiError(409, message, 'CONFLICT', { reason });

export const locked = (message: string): ApiError => new ApiError(423, message, 'LOCKED');

/** Requête bien formée mais inapplicable en l'état (étape préalable manquante, règle non satisfaite). */
export const unprocessable = (message: string, details?: unknown): ApiError =>
  new ApiError(422, message, 'UNPROCESSABLE', details);

export const tooManyRequests = (message: string, retryAfterSeconds?: number): ApiError =>
  new ApiError(429, message, 'TOO_MANY_REQUESTS', retryAfterSeconds ? { retryAfterSeconds } : undefined);

export const payloadTooLarge = (message = 'Fichier trop volumineux.'): ApiError =>
  new ApiError(413, message, 'PAYLOAD_TOO_LARGE');

/** Un service extérieur indispensable ne répond pas : l'action n'a pas été effectuée, réessayer. */
export const providerUnavailable = (
  message = 'Un service extérieur est indisponible. Réessayez dans un instant.',
): ApiError => new ApiError(503, message, 'PROVIDER_UNAVAILABLE');
