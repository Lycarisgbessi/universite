import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { configureEmailWorker } from '../server/email/queue.ts';
import { emailWorkerContext } from '../server/jobs/runner.ts';
import { logger } from '../server/logger.ts';
import { createApp } from '../server/app.ts';
import { getDatabase, type Database } from './db.ts';

/**
 * Handler serverless Vercel : tout ce que le système de fichiers ne sert pas arrive ici.
 * L'interface compilée est servie par le CDN ; au démarrage à froid, l'instance ouvre la
 * base et applique les migrations en attente (tolérantes au verrou : sans effet si le
 * build les a déjà appliquées).
 */

interface Ready {
  app: Express;
  database: Database;
}

let ready: Promise<Ready> | null = null;

/** Initialise une seule fois l'application Express sur la base connectée. */
function getApp(): Promise<Ready> {
  ready ??= (async () => {
    const database = await getDatabase();
    const app = createApp({ db: database.db });
    // Les messages ajoutés à la file pendant une requête partent après la réponse
    // (waitUntil) plutôt qu'au prochain passage du cron quotidien.
    configureEmailWorker(emailWorkerContext(database.db));
    return { app, database };
  })().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const { app } = await getApp();
    app(req, res);
  } catch (error) {
    // Échec d'initialisation (base injoignable, configuration absente) : réponse d'attente,
    // la requête suivante retentera le démarrage.
    logger.error({ err: error }, 'Initialisation du handler serverless impossible');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { message: 'Service momentanément indisponible.', code: 'UNAVAILABLE' } }));
  }
}
