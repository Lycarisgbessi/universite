import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { dataPath } from '../config.ts';
import type { Db } from '../db/client.ts';
import { logger } from '../logger.ts';
import { isBlobStorage, putObject } from '../storage/index.ts';

/**
 * Sauvegarde quotidienne de la base : un fichier SQL comprimé, posé dans le stockage de
 * l'application (disque local ou Blob), dont ne restent que les plus récents. Le
 * déchargement vient de la base elle-même : aucune commande extérieure n'est requise.
 * La restauration rejoue le fichier sur une base neuve (script fourni avec l'exploitation).
 */

const BACKUP_DIR = ['backups'];
const BACKUP_PREFIX = 'backups/';
const KEEP_DAYS = 14;

const BACKUP_TABLES = [
  'users',
  'consents',
  'settings',
  'media_assets',
  'programs',
  'program_teachers',
  'cohorts',
  'modules',
  'lessons',
  'admissions',
  'admission_documents',
  'enrollments',
  'lesson_completions',
  'document_counters',
  'invoices',
  'payment_orders',
  'payments',
  'installments',
  'transfer_proofs',
  'refunds',
  'attendance_sessions',
  'attendance_events',
  'attendance_challenges',
  'quiz_attempts',
  'exam_sessions',
  'exam_registrations',
  'certificates',
  'conversations',
  'messages',
  'webinars',
  'scorm_packages',
  'scorm_attempts',
  'forum_threads',
  'forum_posts',
  'notifications',
];

const sqlLiteral = (value: unknown): string => {
  if (value === null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return `'${value.toISOString()}'::timestamptz`;
  if (typeof value === 'object') return `${escapeText(JSON.stringify(value))}::jsonb`;
  return `'${escapeText(String(value))}'`;
};

const escapeText = (text: string): string => `'${text.replace(/'/g, "''")}'`;

const columnsOf = (table: string, row: Record<string, unknown>): string[] => Object.keys(row);

const rowToInsert = (table: string, row: Record<string, unknown>): string => {
  const columns = columnsOf(table, row);
  const values = columns.map((column) => sqlLiteral(row[column]));
  return `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${values.join(', ')});\n`;
};

/** Décharge chaque table en INSERT fidèles, comprime le tout, et applique la rétention. */
export async function runBackup(
  db: Db,
  now: Date = new Date(),
): Promise<{ file: string; bytes: number; tables: number }> {
  const day = now.toISOString().slice(0, 10);
  const fileName = `valmont-${day}.sql.gz`;

  const header =
    `-- Sauvegarde Université Valmont du ${now.toISOString()}\n` +
    `-- Restauration : base neuve, migrations appliquées, puis ce fichier rejoué.\n` +
    `BEGIN;\nSET session_replication_role = replica;\n`;

  const chunks: Buffer[] = [Buffer.from(header, 'utf8')];
  let tables = 0;
  for (const table of BACKUP_TABLES) {
    const exists = await db.one<{ present: boolean }>(`SELECT to_regclass($1) IS NOT NULL AS present`, [
      `public.${table}`,
    ]);
    if (!exists?.present) continue;
    const rows = await db.many<Record<string, unknown>>(`SELECT * FROM "${table}"`);
    if (rows.length === 0) continue;
    chunks.push(Buffer.from(`-- ${table} (${rows.length} lignes)\n`, 'utf8'));
    for (const row of rows) chunks.push(Buffer.from(rowToInsert(table, row), 'utf8'));
    tables += 1;
  }
  chunks.push(Buffer.from('COMMIT;\n', 'utf8'));

  const gzipped = zlib.gzipSync(Buffer.concat(chunks), { level: 6 });
  await putObject(`${BACKUP_PREFIX}${fileName}`, gzipped);

  // Rétention : les sauvegardes de plus de quatorze jours s'effacent.
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  if (isBlobStorage()) {
    const { list, del } = await import('@vercel/blob');
    const stale: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: BACKUP_PREFIX, cursor });
      for (const blob of page.blobs) {
        const name = blob.pathname;
        if (!name.startsWith(`${BACKUP_PREFIX}valmont-`) || !name.endsWith('.sql.gz')) continue;
        if (blob.uploadedAt.getTime() < cutoff) stale.push(name);
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    if (stale.length > 0) await del(stale);
  } else {
    const directory = dataPath(...BACKUP_DIR);
    for (const entry of await fs.promises.readdir(directory)) {
      if (!entry.startsWith('valmont-') || !entry.endsWith('.sql.gz')) continue;
      const full = path.join(directory, entry);
      const stat = await fs.promises.stat(full);
      if (stat.mtimeMs < cutoff) await fs.promises.rm(full, { force: true });
    }
  }
  logger.info({ file: fileName, bytes: gzipped.byteLength, tables }, 'Sauvegarde quotidienne réalisée');
  return { file: fileName, bytes: gzipped.byteLength, tables };
}
