import type { RequestHandler } from 'express';
import { config, isDemo, isProduction } from './config.ts';
import { createApp } from './app.ts';
import { connectDatabase } from './db/index.ts';
import { emailDeliveryMode } from './email/queue.ts';
import { startBackgroundWorkers, type Workers } from './jobs/runner.ts';
import { logger } from './logger.ts';

async function main(): Promise<void> {
  const database = await connectDatabase();

  let vite: { middlewares: RequestHandler; close(): Promise<void> } | undefined;
  if (!isProduction) {
    const { createServer } = await import('vite');
    const devServer = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    vite = { middlewares: devServer.middlewares, close: () => devServer.close() };
  }

  const app = createApp({ db: database.db, vite });
  const server = app.listen(config.PORT, config.HOST, () => {
    logger.info(
      {
        port: config.PORT,
        host: config.HOST,
        url: config.APP_URL,
        mode: isDemo ? 'démonstration' : 'production',
        emails: emailDeliveryMode(),
        paiements: config.PAYMENT_PROVIDER,
      },
      'Université Valmont démarrée',
    );
    if (isDemo) {
      logger.warn(
        'MODE DÉMONSTRATION : comptes de démonstration, codes affichés à l’écran et paiements simulés. ' +
          'Ne jamais exposer ce mode sur Internet.',
      );
    }
    if (config.RESEND_API_KEY && !config.RESEND_WEBHOOK_SECRET) {
      logger.warn('RESEND_WEBHOOK_SECRET absent : les rebonds et les plaintes pour spam ne seront pas pris en compte.');
    }
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.fatal({ port: config.PORT, host: config.HOST }, 'Port déjà utilisé par un autre programme.');
    } else {
      logger.fatal({ err: error }, 'Serveur impossible à démarrer');
    }
    process.exit(1);
  });

  const workers: Workers = startBackgroundWorkers({
    db: database.db,
    resendApiKey: config.RESEND_API_KEY,
    fromEmail: config.RESEND_FROM_EMAIL,
  });

  let closing = false;
  /** Arrêt progressif : on cesse d'accepter des requêtes, on termine ce qui est en cours, puis on ferme la base. */
  const shutdown = async (reason: string, exitCode: number): Promise<void> => {
    if (closing) return;
    closing = true;
    logger.info({ reason, exitCode }, 'Arrêt en cours');
    await workers.stop().catch((error) => logger.warn({ err: error }, 'Arrêt des tâches de fond interrompu'));
    await vite?.close().catch(() => undefined);
    server.close();
    server.closeAllConnections();
    await database.close().catch((error) => logger.warn({ err: error }, 'Fermeture de la base de données interrompue'));
    process.exit(exitCode);
  };

  process.on('SIGINT', () => void shutdown('SIGINT', 0));
  process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Promesse non rattrapée');
  });
  // Après une exception non rattrapée, l'état du processus est incertain : on s'arrête proprement.
  process.on('uncaughtException', (error) => {
    logger.error({ err: error }, 'Exception non rattrapée : arrêt de l’application');
    void shutdown('uncaughtException', 1);
  });
}

main().catch((error) => {
  logger.fatal({ err: error }, 'Démarrage impossible');
  process.exit(1);
});
