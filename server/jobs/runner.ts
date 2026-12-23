import { configureEmailWorker, processEmailQueue } from '../email/queue.ts';
import { config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { runDueTasks } from './tasks.ts';
import { logger } from '../logger.ts';

export interface WorkerContext {
  db: Db;
  resendApiKey?: string;
  fromEmail: string;
}

/** Contexte du worker d'e-mails, construit depuis la configuration de l'application. */
export function emailWorkerContext(db: Db): WorkerContext {
  return { db, resendApiKey: config.RESEND_API_KEY, fromEmail: config.RESEND_FROM_EMAIL };
}

export interface Workers {
  stop(): Promise<void>;
}

/**
 * Tâches d'arrière-plan du processus : envoi des e-mails en attente à chaque instant,
 * et passage des tâches planifiées (relances, blocages, purges, sauvegarde) à leur rythme.
 */
export function startBackgroundWorkers(context: WorkerContext): Workers {
  let running = false;
  let tasksRunning = false;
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

  const scheduledTick = async (): Promise<void> => {
    if (tasksRunning || stopped) return;
    tasksRunning = true;
    try {
      await runDueTasks(context.db);
    } catch (error) {
      logger.error({ err: error }, 'Erreur des tâches planifiées');
    } finally {
      tasksRunning = false;
    }
  };

  const interval = setInterval(() => {
    void tick();
  }, 3_000);
  interval.unref();
  const scheduledInterval = setInterval(() => {
    void scheduledTick();
  }, 60_000);
  scheduledInterval.unref();
  void tick();

  return {
    stop: async () => {
      stopped = true;
      clearInterval(interval);
      clearInterval(scheduledInterval);
    },
  };
}
