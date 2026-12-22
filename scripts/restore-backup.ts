import fs from 'node:fs';
import { connectDatabase } from '../server/db/index.ts';

/**
 * Restaure une sauvegarde produite par la tâche quotidienne (docs/backups/valmont-*.sql.gz)
 * sur la base configurée. La base doit être neuve : migrations appliquées, aucune donnée.
 *
 *   npm run restore -- docs/backups/valmont-2026-12-19.sql.gz
 *
 * Le script rejoue les INSERT en l'état : il refuse de s'exécuter si des tables métier
 * contiennent déjà des lignes, pour ne jamais écraser des données vivantes par accident.
 */

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Usage : npm run restore -- <fichier .sql.gz de sauvegarde>');
  process.exit(1);
}

const database = await connectDatabase();
const db = database.db;

const guarded = ['users', 'programs', 'enrollments'];
for (const table of guarded) {
  const row = await db.one<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table}`);
  if ((row?.count ?? 0) > 0) {
    console.error(`Restauration refusée : la table « ${table} » contient déjà des données (${row?.count} lignes).`);
    console.error('Utilisez une base neuve (migrations appliquées, aucun seed).');
    await database.close();
    process.exit(1);
  }
}

const { gunzipSync } = await import('node:zlib');
const sql = gunzipSync(fs.readFileSync(file)).toString('utf8');
const statements = sql
  .split(';\n')
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0 && !statement.startsWith('--'));

let applied = 0;
for (const statement of statements) {
  await db.execute(statement.endsWith(';') ? statement : `${statement};`);
  applied += 1;
}
console.log(`Restauration terminée : ${applied} instructions rejouées depuis ${file}.`);
await database.close();
