import { config, dataPath } from '../config.ts';
import { logger } from '../logger.ts';
import { getSecrets } from '../crypto/secrets.ts';
import { createDb, createPool, type Db } from './client.ts';
import { asciiSafePath, startEmbeddedDatabase, type EmbeddedDatabase } from './embedded.ts';
import { migrate } from './migrate.ts';

export interface Database {
  db: Db;
  url: string;
  close(): Promise<void>;
}

/** Le cluster embarqué doit vivre dans un chemin sans accent sous Windows (voir asciiSafePath). */
function embeddedDataDir(): string {
  const preferred = dataPath('pgdata');
  const dataDir = asciiSafePath(preferred);
  if (dataDir !== preferred) {
    logger.warn(
      { preferred, dataDir },
      'Le dossier de données contient des caractères non ASCII : la base embarquée est déplacée.',
    );
  }
  return dataDir;
}

/**
 * Ouvre la base de données : celle de production si DATABASE_URL est fourni,
 * sinon le PostgreSQL embarqué du projet. Applique ensuite les migrations en attente.
 */
export async function connectDatabase(): Promise<Database> {
  if (config.DATABASE_URL) {
    const pool = createPool(config.DATABASE_URL, { max: config.DB_POOL_MAX });
    await pool.query('SELECT 1');
    const db = createDb(pool);
    await migrate(db);
    return { db, url: config.DATABASE_URL, close: () => pool.end() };
  }

  const secrets = getSecrets();
  const embedded: EmbeddedDatabase = await startEmbeddedDatabase({
    dataDir: embeddedDataDir(),
    port: config.EMBEDDED_PG_PORT,
    user: 'valmont',
    password: secrets.embeddedDbPassword,
    database: 'universite_valmont',
  });

  const pool = createPool(embedded.url, { max: 10, statementTimeoutMs: 30_000 });
  const db = createDb(pool);
  try {
    await migrate(db);
  } catch (error) {
    await pool.end().catch(() => undefined);
    await embedded.stop().catch(() => undefined);
    throw error;
  }

  return {
    db,
    url: embedded.url,
    close: async () => {
      await pool.end().catch(() => undefined);
      await embedded.stop().catch((error) => {
        logger.warn({ err: error }, 'Arrêt du PostgreSQL embarqué interrompu');
      });
    },
  };
}
