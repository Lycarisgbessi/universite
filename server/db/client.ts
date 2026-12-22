import pg from 'pg';
import { logger } from '../logger.ts';

// Les grands entiers et les décimaux arrivent sous forme de texte : on les lit comme nombres.
// Les identifiants de la plateforme restent très en dessous de la limite de précision de JavaScript.
pg.types.setTypeParser(20, (value: string | null) => (value === null ? null : Number(value)));
pg.types.setTypeParser(1700, (value: string | null) => (value === null ? null : Number(value)));

// Au-delà, une requête est signalée dans le journal (les migrations et les imports restent en dessous).
const SLOW_QUERY_MS = 1000;

export interface DbOptions {
  /** Nombre maximal de connexements du pool. */
  max?: number;
  /** Délai maximal d'exécution d'une requête, en millisecondes. */
  statementTimeoutMs?: number;
}

/**
 * Accès aux données asynchrone. Toute la plateforme passe par cette classe :
 * aucune requête ne bloque donc le fil d'exécution du serveur.
 */
export class Db {
  readonly inTransaction: boolean;
  private readonly executor: pg.Pool | pg.PoolClient;

  constructor(executor: pg.Pool | pg.PoolClient, inTransaction = false) {
    this.executor = executor;
    this.inTransaction = inTransaction;
  }

  private async run(text: string, params?: unknown[]): Promise<pg.QueryResult> {
    const startedAt = process.hrtime.bigint();
    try {
      return await this.executor.query(text, params);
    } catch (error) {
      const dbError = error as { code?: string; constraint?: string; table?: string; detail?: string };
      if (dbError?.code === '23505') {
        throw new UniqueConstraintError(dbError.constraint ?? 'inconnu', dbError.table ?? '');
      }
      throw error;
    } finally {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      if (elapsedMs > SLOW_QUERY_MS) {
        logger.warn({ elapsedMs: Math.round(elapsedMs), query: text.slice(0, 200) }, 'Requête lente');
      }
    }
  }

  async many<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.run(text, params);
    return result.rows as T[];
  }

  async one<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.many<T>(text, params);
    return rows[0] ?? null;
  }

  /**
   * Exécute une écriture (INSERT/UPDATE/DELETE/DDL) sans lire de lignes.
   * Nommée « execute » et non « exec » : « exec » est le nom de child_process.exec,
   * et cette méthode ne lance aucun processus — elle envoie du SQL paramétré.
   */
  async execute(text: string, params: unknown[] = []): Promise<pg.QueryResult> {
    return this.run(text, params);
  }

  /**
   * Exécute plusieurs écritures atomiquement. Imbriquée, elle devient un point de sauvegarde.
   */
  async tx<R>(fn: (tx: Db) => Promise<R>): Promise<R> {
    if (this.inTransaction) {
      // Nom constant volontaire : PostgreSQL cible toujours le point de sauvegarde le plus
      // récent du même nom, ce qui est exactement la sémantique d'imbrication attendue —
      // et l'identifiant ne peut rien contenir d'injectable puisqu'il est fixe.
      await this.execute('SAVEPOINT tx_step');
      try {
        const result = await fn(this);
        await this.execute('RELEASE SAVEPOINT tx_step');
        return result;
      } catch (error) {
        await this.execute('ROLLBACK TO SAVEPOINT tx_step').catch(() => undefined);
        throw error;
      }
    }

    if (!(this.executor instanceof pg.Pool)) {
      throw new Error('Transaction hors pool non supportée.');
    }
    const client = await this.executor.connect();
    try {
      await client.query('BEGIN');
      try {
        const result = await fn(new Db(client, true));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    } finally {
      client.release();
    }
  }
}

/** Violation d'une contrainte d'unicité, à traduire en message métier par l'appelant. */
export class UniqueConstraintError extends Error {
  readonly constraint: string;
  readonly table: string;

  constructor(constraint: string, table: string) {
    super(`Violation de la contrainte d'unicité « ${constraint} » sur « ${table} ».`);
    this.name = 'UniqueConstraintError';
    this.constraint = constraint;
    this.table = table;
  }
}

export function createPool(connectionString: string, options: DbOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: options.statementTimeoutMs ?? 30_000,
    application_name: 'universite-valmont',
  });
  pool.on('error', (error) => {
    logger.error({ err: error }, 'Connexion PostgreSQL perdue');
  });
  return pool;
}

export function createDb(pool: pg.Pool): Db {
  return new Db(pool);
}
