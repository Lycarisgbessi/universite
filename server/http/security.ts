import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config, isProduction } from '../config.ts';
import { logger } from '../logger.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function contentSecurityPolicy(): Record<string, string[]> {
  const isDev = !isProduction;
  return {
    defaultSrc: ["'self'"],
    // En développement, Vite a besoin de scripts inline et de eval pour le rechargement à chaud.
    scriptSrc: isDev ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"] : ["'self'", "'wasm-unsafe-eval'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    fontSrc: ["'self'"],
    // En développement, la connexion au serveur de rechargement passe par WebSocket.
    connectSrc: isDev ? ["'self'", 'ws:', 'wss:'] : ["'self'"],
    mediaSrc: ["'self'", 'blob:'],
    frameSrc: ["'self'", 'blob:'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    ...(isProduction ? { upgradeInsecureRequests: [] } : {}),
  };
}

export const securityHeaders: RequestHandler = helmet({
  contentSecurityPolicy: { directives: contentSecurityPolicy() },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  strictTransportSecurity: isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
});

/**
 * Signal de présence du lecteur de cours. Il revient à cadence fixe chez chaque spectateur,
 * nombreux derrière une même adresse (Wi-Fi d'un campus) : il a son propre compteur.
 */
const PRESENCE_HEARTBEAT = /\/api\/lms\/attendance\/sessions\/\d+\/heartbeat\/?(\?.*)?$/;

/** Chemin de la requête, préfixe de montage compris (les limiteurs sont posés sous un préfixe). */
const fullPathOf = (req: Request): string => `${req.baseUrl}${req.url}`;

export function isPresenceHeartbeat(req: Request): boolean {
  return PRESENCE_HEARTBEAT.test(fullPathOf(req));
}

/**
 * Journal de requêtes avec identifiant de corrélation. Les requêtes réussies passent en
 * niveau debug ; les refus (4xx) en info ; les 5xx sont journalisés une seule fois, par le
 * gestionnaire d'erreurs, avec leur pile d'exécution. Les signaux de présence, qui reviennent
 * à cadence fixe, n'y laissent qu'un refus.
 */
export const requestLogger: RequestHandler = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => {
      const url = (req.url ?? '').split('?')[0] ?? '';
      return url.startsWith('/api/health') || PRESENCE_HEARTBEAT.test(url) || /\.[a-z0-9]+$/i.test(url);
    },
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'silent';
    return res.statusCode >= 400 ? 'info' : 'debug';
  },
  genReqId: (req, res) => {
    const header = req.headers['x-request-id'];
    const id = (
      typeof header === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(header) ? header : crypto.randomUUID()
    ) as string;
    res.locals.requestId = id;
    res.setHeader('X-Request-Id', id);
    return id;
  },
});

type LimiterOptions = {
  windowMs: number;
  limit: number;
  message: string;
  skipSuccessful?: boolean;
  skip?: (req: Request) => boolean;
};

function limiter(options: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // La confiance accordée aux en-têtes de proxy est réglée explicitement par TRUST_PROXY.
    validate: { xForwardedForHeader: false, trustProxy: false },
    skip: options.skipSuccessful ? (_req, res) => res.statusCode < 400 : options.skip,
    handler: (req, res) => {
      // Le temps d'attente vient de l'état du limiteur : la norme d'en-têtes retenue (draft 8)
      // n'en publie pas, et l'en-tête standard Retry-After n'est posé que par le gestionnaire.
      const state = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit;
      const secondsLeft = state?.resetTime
        ? Math.max(1, Math.ceil((state.resetTime.getTime() - Date.now()) / 1000))
        : 0;
      if (secondsLeft > 0) res.setHeader('Retry-After', String(secondsLeft));
      res.status(429).json({
        error: {
          message: options.message,
          code: 'TOO_MANY_REQUESTS',
          ...(secondsLeft > 0 ? { retryAfterSeconds: secondsLeft } : {}),
          requestId: res.locals.requestId,
        },
      });
    },
  });
}

export interface ApiLimiters {
  /** Limite générale de toutes les requêtes API, par adresse IP ; les signaux de présence en sont exclus. */
  global: RequestHandler;
  /** Séances de suivi et signaux de présence : cadence fixe par spectateur, nombreux derrière une même adresse. */
  presence: RequestHandler;
  /** Routes d'authentification : seuil plus bas, et seuls les échecs sont comptés. */
  auth: RequestHandler;
  /** Vérifications publiques (certificats, reçus). */
  publicVerify: RequestHandler;
  /** Versements de fichiers. */
  upload: RequestHandler;
  /** Notifications des prestataires : elles arrivent en rafales depuis peu d'adresses. */
  webhook: RequestHandler;
}

/**
 * Limitateurs propres à une application : créés à chaque assemblage, pour que les tests
 * partent toujours de compteurs vierges.
 */
export function createApiLimiters(): ApiLimiters {
  return {
    global: limiter({
      windowMs: 60_000,
      limit: 900,
      message: 'Trop de requêtes. Patientez un instant avant de réessayer.',
      skip: isPresenceHeartbeat,
    }),
    presence: limiter({
      windowMs: 60_000,
      // Quatre signaux par minute et par spectateur : de quoi pour plus de deux mille derrière une même adresse.
      limit: 10_000,
      message: 'Trop de signaux de présence. Patientez un instant avant de réessayer.',
    }),
    auth: limiter({
      windowMs: 5 * 60_000,
      limit: 30,
      skipSuccessful: true,
      message: 'Trop de tentatives. Réessayez dans quelques minutes.',
    }),
    publicVerify: limiter({
      windowMs: 60_000,
      limit: 60,
      message: 'Trop de vérifications. Réessayez dans un instant.',
    }),
    upload: limiter({
      windowMs: 60 * 60_000,
      limit: 120,
      message: 'Trop de fichiers transmis. Réessayez plus tard.',
    }),
    webhook: limiter({
      windowMs: 60_000,
      limit: 600,
      message: 'Trop de notifications. Réessayez dans un instant.',
    }),
  };
}

/** Chemins API protégés par chaque limitateur (préfixes complets). */
export const isApiPath = (url: string): boolean => url === '/api' || url.startsWith('/api/');

/**
 * Toute requête API qui modifie des données doit être du JSON (ou un versement de fichier)
 * et venir du site lui-même. Un formulaire posé sur un autre site est donc refusé d'office.
 */
export const sameOriginJsonOnly: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || !isApiPath(req.path) || req.path.startsWith('/api/webhooks/')) {
    next();
    return;
  }

  const fetchSite = req.headers['sec-fetch-site'];
  if (typeof fetchSite === 'string' && fetchSite === 'cross-site') {
    res.status(403).json({ error: { message: 'Requête venant d’un autre site refusée.', code: 'CSRF_REJECTED' } });
    return;
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    const expected = `${req.protocol}://${req.get('host')}`;
    if (origin !== expected && origin !== config.APP_URL) {
      res.status(403).json({ error: { message: 'Requête venant d’un autre site refusée.', code: 'CSRF_REJECTED' } });
      return;
    }
  }

  const contentType = String(req.headers['content-type'] ?? '');
  if (!/^application\/json\b/i.test(contentType) && !/^multipart\/form-data\b/i.test(contentType)) {
    res.status(415).json({
      error: { message: 'Format de requête non pris en charge : JSON attendu.', code: 'UNSUPPORTED_MEDIA_TYPE' },
    });
    return;
  }
  next();
};
