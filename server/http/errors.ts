import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ApiError } from '../errors.ts';

/** Répond en JSON pour toute route API inconnue, et laisse passer les autres chemins. */
export const apiNotFoundHandler: RequestHandler = (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({
      error: { message: 'Point d’API introuvable.', code: 'NOT_FOUND', requestId: res.locals.requestId },
    });
    return;
  }
  next();
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req: Request, res: Response, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const requestId: string = res.locals.requestId ?? '';
  const respond = (status: number, message: string, code: string, details?: unknown): void => {
    res.status(status).json({
      error: { message, code, ...(details !== undefined ? { details } : {}), requestId },
    });
  };

  if (err instanceof ApiError) {
    if (err.status === 429 && typeof err.details === 'object' && err.details && 'retryAfterSeconds' in err.details) {
      res.setHeader('Retry-After', String((err.details as { retryAfterSeconds: number }).retryAfterSeconds));
    }
    if (err.status >= 500) {
      req.log.error({ err, code: err.code }, 'Erreur API');
    }
    respond(err.status, err.message, err.code, err.details);
    return;
  }

  const anyErr = err as { type?: string; code?: string; message?: string; status?: number; expose?: boolean };

  if (anyErr?.type === 'entity.too.large') {
    respond(413, 'Requête trop volumineuse.', 'PAYLOAD_TOO_LARGE');
    return;
  }
  if (anyErr?.type === 'entity.parse.failed') {
    respond(400, 'Corps de requête JSON invalide.', 'INVALID_JSON');
    return;
  }
  if (anyErr?.code === 'LIMIT_FILE_SIZE') {
    respond(413, 'Fichier trop volumineux.', 'PAYLOAD_TOO_LARGE');
    return;
  }
  if (anyErr?.code === 'LIMIT_UNEXPECTED_FILE' || anyErr?.code === 'LIMIT_FILE_COUNT') {
    respond(400, 'Fichier inattendu ou trop nombreux.', 'BAD_REQUEST');
    return;
  }
  if (typeof anyErr?.status === 'number' && anyErr.status >= 400 && anyErr.status < 500 && anyErr.expose) {
    respond(anyErr.status, anyErr.message ?? 'Requête invalide.', 'BAD_REQUEST');
    return;
  }

  req.log.error({ err, requestId }, 'Erreur interne');
  respond(500, 'Erreur interne du serveur. Réessayez dans un instant.', 'INTERNAL_ERROR');
};
