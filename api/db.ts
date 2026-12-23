import { connectDatabase, type Database } from '../server/db/index.ts';

export type { Database };

let ready: Promise<Database> | null = null;

/**
 * Connexion partagée de l'instance serverless : une seule promesse mémoire, résolue au
 * premier accès. Les migrations tolérantes au verrou s'exécutent au démarrage à froid ;
 * en cas d'échec, la promesse est oubliée pour retenter à la requête suivante.
 */
export function getDatabase(): Promise<Database> {
  ready ??= connectDatabase().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}
