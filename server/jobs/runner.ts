import { configureEmailWorker, processEmailQueue } from '../email/queue.ts';
import type { Db } from '../db/client.ts';
import { logger } from '../logger.ts';

export interface WorkerContext {
  db: Db;
  resendApiKey?: string;
  fromEmail: string;
}

export interface Workers {
  stop(): Promise<void>;
}

/**
 * Tâches d'arrière-plan du processus : envoi des e-mails en attente, puis
 * (plus loin dans le projet) relances, purges et sauvegardes planifiées.
 */
export function startBackgroundWorkers(context: WorkerContext): Workers {
  let running = false;
  let stopped = false;

  configureEmailWorker(context);

  const tick = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      await processEmailQueue(context);
    } catch (error) {
      logger.error({ err: error }, 'Erreur du worker d’e-mails');
    } finally {
      running = false;
    }
  };

  const interval = setInterval(() => {
    void tick();
  }, 3_000);
  interval.unref();
  void tick();

  return {
    stop: async () => {
      stopped = true;
      clearInterval(interval);
    },
  };
}
