import crypto from 'node:crypto';
import express, { type Express } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, dataPath, isProduction } from './config.ts';
import type { Db } from './db/client.ts';
import { apiNotFoundHandler, errorHandler } from './http/errors.ts';
import { createApiLimiters, requestLogger, sameOriginJsonOnly, securityHeaders } from './http/security.ts';
import { logger } from './logger.ts';
import type { RouteRecord } from './http/router.ts';
import { mountApiRoutes } from './routes/index.ts';
import { isBlobStorage } from './storage/index.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(projectRoot, 'dist');

export interface CreateAppOptions {
  db: Db;
  /** Serveur de développement Vite (mode middleware). Absent en production. */
  vite?: { middlewares: express.RequestHandler };
}

const JSON_BODY_LIMIT = '1mb';

/**
 * Assemble l'application Express : sécurité, journalisation, API, puis interface.
 * La fabrique est pure : les tests créent une application par suite de tests.
 */
export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.set('trust proxy', parseTrustProxy(config.TRUST_PROXY));
  app.disable('x-powered-by');
  app.locals.db = options.db;

  const routeRecords: RouteRecord[] = [];
  app.locals.routeRecords = routeRecords;

  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(compression());
  app.use(cookieParser());

  // Corps JSON pour l'API, sauf les webhooks qui ont besoin du corps brut pour vérifier la signature.
  const jsonParser = express.json({ limit: JSON_BODY_LIMIT, type: 'application/json' });
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/webhooks/')) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(sameOriginJsonOnly);

  app.get('/api/health/live', (_req, res) => {
    // Le mode est public : l'interface y adapte les aides propres à la démonstration.
    res.json({ ok: true, status: 'live', mode: config.APP_MODE, timestamp: new Date().toISOString() });
  });
  app.get('/api/health/ready', async (_req, res) => {
    try {
      await options.db.one('SELECT 1 AS ok');
      res.json({ ok: true, status: 'ready', database: 'up', timestamp: new Date().toISOString() });
    } catch (error) {
      logger.error({ err: error }, 'Base de données injoignable');
      res.status(503).json({ ok: false, status: 'not_ready', database: 'down' });
    }
  });

  // Les routes sont déclarées avec leur chemin complet (/api/...) : la documentation
  // OpenAPI générée à partir de ces déclarations est donc exacte.
  const api = express.Router();
  mountApiRoutes(api, routeRecords, createApiLimiters());

  app.use(api);
  app.use(apiNotFoundHandler);

  // Visuels publics (ré-encodés en WebP, nom de fichier à empreinte : mise en cache définitive).
  // En stockage Blob, ils sont servis depuis le CDN : aucune route locale à monter.
  if (!isBlobStorage()) {
    app.use(
      '/media',
      express.static(dataPath('public'), {
        maxAge: '365d',
        immutable: true,
        fallthrough: false,
        index: false,
        redirect: false,
      }),
    );
  }

  if (options.vite) {
    app.use(options.vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (/[\\/]assets[\\/]/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get(/^\/(?!api\/).*/, (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  if (!isProduction) {
    logger.info('Application assemblée (développement).');
  }
  return app;
}

function parseTrustProxy(value: string): boolean | number | string {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value; // 'loopback', 'linklocal', 'uniquelocal'
}

/** Identifiant de version du code, utile aux journaux et à la santé du service. */
export const buildId = crypto.createHash('sha256').update(String(Date.now())).digest('hex').slice(0, 12);
