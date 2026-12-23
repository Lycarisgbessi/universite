import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../logger.ts';
import type { Db } from './client.ts';

const MIGRATION_LOCK_ID = 7_412_026_001;

/**
 * Dossier des migrations, selon le contexte : à côté du source (server/db/migrations)
 * ou à côté du bundle assemblé pour les fonctions serverless (api/../server/db/migrations).
 */
function migrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'migrations'),
    path.resolve(here, '..', 'server', 'db', 'migrations'),
  ];
  return candidates.find((dir) => fs.existsSync(dir)) ?? candidates[0]!;
}

export interface Migration {
  version: number;
  name: string;
  file: string;
  checksum: string;
  sql: string;
}

export function listMigrations(): Migration[] {
  const dir = migrationsDir();
  const files = fs
    .readdirSync(dir)
    .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
    .sort();
  return files.map((file) => {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return {
      version: Number(file.slice(0, 4)),
      name: file.slice(5, -4),
      file,
      checksum: crypto.createHash('sha256').update(sql).digest('hex'),
      sql,
    };
  });
}

export interface MigrateResult {
  applied: string[];
}

/**
 * Applique les migrations en attente, chacune dans sa propre transaction.
 * Une migration déjà appliquée dont le contenu a changé arrête le démarrage :
 * une base de production ne doit jamais diverger silencieusement du code.
 */
export async function migrate(db: Db): Promise<MigrateResult> {
  const migrations = listMigrations();
  for (let i = 1; i < migrations.length; i += 1) {
    if (migrations[i]!.version <= migrations[i - 1]!.version) {
      throw new Error(`Numéros de migration non strictement croissants autour de ${migrations[i]!.file}.`);
    }
  }

  // Le verrou est non bloquant : si une autre instance le tient, on attend et on réessaie —
  // plusieurs instances peuvent démarrer en parallèle (fonctions serverless au froid).
  let lastLockError: Error | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await runMigrations(db, migrations);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('Une autre instance applique déjà les migrations.')) throw error;
      lastLockError = error instanceof Error ? error : new Error(message);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
  }
  throw lastLockError ?? new Error('Verrou de migration indisponible.');
}

function runMigrations(db: Db, migrations: Migration[]): Promise<MigrateResult> {
  return db.tx(async (tx) => {
    const lock = await tx.one<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS locked', [
      MIGRATION_LOCK_ID,
    ]);
    if (!lock?.locked) {
      throw new Error('Une autre instance applique déjà les migrations.');
    }

    await tx.execute(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const appliedRows = await tx.many<{ version: number; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations ORDER BY version',
    );
    const appliedByChecksum = new Map(appliedRows.map((row) => [row.version, row.checksum]));

    const applied: string[] = [];
    for (const migration of migrations) {
      const known = appliedByChecksum.get(migration.version);
      if (known !== undefined) {
        if (known !== migration.checksum) {
          throw new Error(
            `La migration ${migration.file} a été modifiée après son application. ` +
              'Créez une nouvelle migration au lieu de modifier une migration existante.',
          );
        }
        continue;
      }
      await tx.execute(migration.sql);
      await tx.execute('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
        migration.version,
        migration.name,
        migration.checksum,
      ]);
      applied.push(migration.file);
    }

    if (applied.length > 0) {
      logger.info({ applied }, 'Migrations de base de données appliquées');
    }
    return { applied };
  });
}
