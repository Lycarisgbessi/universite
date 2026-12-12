import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEST_DB_INFO_FILE = path.join(os.tmpdir(), 'valmont-test-db.json');

/**
 * Démarre un PostgreSQL embarqué dédié à toute l'exécution des tests,
 * applique les migrations, puis le supprime à la fin.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  process.env.LOG_LEVEL = 'silent';
  const { startEmbeddedDatabase, removeDataDir } = await import('../../server/db/embedded.ts');
  const { Db } = await import('../../server/db/client.ts');
  const { migrate } = await import('../../server/db/migrate.ts');
  const pg = await import('pg');

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'valmont-test-'));
  const password = crypto.randomBytes(12).toString('hex');
  const embedded = await startEmbeddedDatabase({
    dataDir: path.join(base, 'pgdata'),
    port: 55433,
    user: 'valmont_test',
    password,
    database: 'valmont_test',
  });

  const pool = new pg.default.Pool({ connectionString: embedded.url, max: 2 });
  await migrate(new Db(pool));
  await pool.end();

  fs.writeFileSync(TEST_DB_INFO_FILE, JSON.stringify({ url: embedded.url, base }));

  return async () => {
    fs.rmSync(TEST_DB_INFO_FILE, { force: true });
    await embedded.stop().catch(() => undefined);
    await removeDataDir(base);
  };
}
