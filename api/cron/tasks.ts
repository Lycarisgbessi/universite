import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from '../../server/config.ts';
import { processEmailQueue } from '../../server/email/queue.ts';
import { emailWorkerContext } from '../../server/jobs/runner.ts';
import { runDueTasks } from '../../server/jobs/tasks.ts';
import { logger } from '../../server/logger.ts';
import { getDatabase } from '../db.ts';

/**
 * Endpoint des crons Vercel (horaire déclarée dans vercel.json) : la plateforme appelle
 * les chemins /api/cron/* avec « Authorization: Bearer CRON_SECRET » quand la variable
 * est définie. Sans secret configuré, l'adresse est muette (404) ; le passage traite les
 * tâches planifiées arrivées à échéance (relances, blocages, purges, sauvegarde), puis
 * la file d'e-mails en attente.
 */

function isAuthorized(req: IncomingMessage): boolean {
  const expected = Buffer.from(`Bearer ${config.CRON_SECRET}`, 'utf8');
  const provided = Buffer.from(req.headers.authorization ?? '', 'utf8');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!config.CRON_SECRET) {
    // Aucun cron prévu : l'adresse n'existe pas, sans divulgation.
    res.statusCode = 404;
    res.end();
    return;
  }
  if (!isAuthorized(req)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { message: 'En-tête Authorization invalide.', code: 'UNAUTHORIZED' } }));
    return;
  }

  try {
    const database = await getDatabase();
    const tasks = await runDueTasks(database.db);
    let emails: number | null = null;
    try {
      emails = await processEmailQueue(emailWorkerContext(database.db));
    } catch (error) {
      logger.error({ err: error }, 'Passage de la file d’e-mails impossible');
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, tasks, emails }));
  } catch (error) {
    logger.error({ err: error }, 'Cron des tâches planifiées en échec');
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { message: 'Tâches planifiées en échec.', code: 'CRON_FAILED' } }));
  }
}
