import type { Request, RequestHandler } from 'express';
import { hasPermission, type Permission } from '../../shared/permissions.ts';
import { hashToken, timingSafeEqualStrings } from '../crypto/tokens.ts';
import type { Db } from '../db/client.ts';
import { forbidden, unauthorized } from '../errors.ts';
import { clearSessionCookie } from '../http/cookies.ts';
import { CSRF_EXEMPT_PREFIXES, CSRF_HEADER, SESSION_COOKIE_NAME } from '../lib/constants.ts';
import { truncate } from '../lib/html.ts';
import { authenticateSession, type AuthFailureReason, type SessionMeta } from './session.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function getDb(req: Request): Db {
  return req.app.locals.db as Db;
}

/** Adresse réelle du client, fiable seulement si TRUST_PROXY est réglé sur le nombre de proxys réels. */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'inconnu';
}

export function sessionMeta(req: Request): SessionMeta {
  return {
    ip: clientIp(req),
    userAgent: truncate(String(req.get('user-agent') ?? 'Navigateur inconnu'), 200),
    acceptLanguage: truncate(String(req.get('accept-language') ?? ''), 100),
  };
}

export function readSessionToken(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE_NAME) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export function authUser(req: Request): Express.AuthUser {
  if (!req.authUser) throw unauthorized();
  return req.authUser;
}

const FAILURE_MESSAGES: Record<AuthFailureReason, string> = {
  missing: 'Authentification requise.',
  expired: 'Session expirée après inactivité ou révoquée. Reconnectez-vous.',
  inactive: 'Compte désactivé.',
  fingerprint: 'Session fermée : elle a été utilisée depuis un autre navigateur ou appareil. Reconnectez-vous.',
};

/**
 * Authentification obligatoire. Toute requête qui modifie des données doit aussi porter
 * le jeton CSRF de la session : un autre site ne peut donc rien faire à l'insu de l'utilisateur.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = readSessionToken(req);
  if (!token) {
    next(unauthorized());
    return;
  }

  const outcome = await authenticateSession(getDb(req), token, sessionMeta(req));
  if (!outcome.user) {
    clearSessionCookie(res);
    next(unauthorized(FAILURE_MESSAGES[outcome.reason]));
    return;
  }
  req.authUser = outcome.user;

  const needsCsrf =
    !SAFE_METHODS.has(req.method) && !CSRF_EXEMPT_PREFIXES.some((prefix) => req.path.startsWith(prefix));
  if (needsCsrf) {
    const given = String(req.get(CSRF_HEADER) ?? '');
    if (!given || !timingSafeEqualStrings(given, outcome.user.csrfToken)) {
      next(forbidden('Jeton de sécurité manquant ou invalide. Rechargez la page puis réessayez.'));
      return;
    }
  }
  next();
};

/**
 * Authentification facultative : renseigne req.authUser quand une session valide est présente,
 * sans jamais rejeter la requête (routes publiques enrichies pour un visiteur connecté).
 */
export const optionalAuth: RequestHandler = async (req, _res, next) => {
  const token = readSessionToken(req);
  if (token) {
    try {
      const outcome = await authenticateSession(getDb(req), token, sessionMeta(req));
      if (outcome.user) req.authUser = outcome.user;
    } catch {
      // Session illisible : la requête est traitée comme anonyme.
    }
  }
  next();
};

/** Droit applicatif obligatoire, en plus de l'authentification. */
export function requirePermission(...permissions: Permission[]): RequestHandler[] {
  return [
    requireAuth,
    (req, _res, next) => {
      const user = authUser(req);
      if (!permissions.some((permission) => hasPermission(user.role, permission))) {
        next(forbidden());
        return;
      }
      next();
    },
  ];
}

/** Identifiant de session haché, pour rapprocher les journaux d'une session sans exposer le jeton. */
export function sessionRef(req: Request): string {
  const token = readSessionToken(req);
  return token ? hashToken(token).slice(0, 16) : 'sans-session';
}
