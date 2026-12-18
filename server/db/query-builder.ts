import type pg from 'pg';
import type { Db } from './client.ts';

const SAFE_COLUMN = /^[a-z_]+$/;

function assertColumns(columns: string[]): void {
  for (const column of columns) {
    if (!SAFE_COLUMN.test(column)) throw new Error(`Nom de colonne inattendu : ${column}`);
  }
}

function prepare(row: Record<string, unknown>, jsonColumns: string[]): unknown[] {
  return Object.entries(row).map(([column, value]) =>
    jsonColumns.includes(column) ? JSON.stringify(value ?? null) : value,
  );
}

function typedPlaceholders(row: Record<string, unknown>, jsonColumns: string[], offset = 0): string[] {
  return Object.keys(row).map((column, index) =>
    jsonColumns.includes(column) ? `$${index + 1 + offset}::jsonb` : `$${index + 1 + offset}`,
  );
}

export interface RowWriterOptions {
  /** Colonnes au format JSONB : la valeur est sérialisée avant l'envoi. */
  jsonColumns?: string[];
  /** Colonnes renvoyées (défaut : toutes). */
  returning?: string;
  /** Mettre à jour la colonne updated_at (défaut : oui, pour les tables qui en ont une). */
  touch?: boolean;
}

/**
 * Insère une ligne et la renvoie. Les noms de colonnes viennent exclusivement du code
 * (jamais d'une requête) ; les valeurs passent toujours par des paramètres liés.
 */
export async function insertRow<T extends pg.QueryResultRow>(
  db: Db,
  table: string,
  row: Record<string, unknown>,
  options: RowWriterOptions = {},
): Promise<T> {
  const jsonColumns = options.jsonColumns ?? [];
  const columns = Object.keys(row);
  assertColumns(columns);
  const inserted = await db.one<T>(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${typedPlaceholders(row, jsonColumns).join(', ')})
     RETURNING ${options.returning ?? '*'}`,
    prepare(row, jsonColumns),
  );
  if (!inserted) throw new Error(`Insertion impossible dans ${table}.`);
  return inserted;
}

/**
 * Met à jour une ligne par son identifiant et la renvoie (null si elle n'existe pas).
 * Sans aucune colonne à modifier ni date de mise à jour à toucher, la ligne est relue.
 */
export async function updateRow<T extends pg.QueryResultRow>(
  db: Db,
  table: string,
  id: number,
  row: Record<string, unknown>,
  options: RowWriterOptions = {},
): Promise<T | null> {
  const jsonColumns = options.jsonColumns ?? [];
  const columns = Object.keys(row);
  assertColumns(columns);
  const assignments = columns.map((column, index) => `"${column}" = ${typedPlaceholders(row, jsonColumns)[index]}`);
  if (options.touch !== false) assignments.push('updated_at = now()');
  const returning = options.returning ?? '*';
  const params = [...prepare(row, jsonColumns), id];
  const statement =
    assignments.length > 0
      ? `UPDATE ${table} SET ${assignments.join(', ')} WHERE id = $${columns.length + 1} RETURNING ${returning}`
      : `SELECT ${returning} FROM ${table} WHERE id = $${columns.length + 1}`;
  return db.one<T>(statement, params);
}

/**
 * Motif de recherche pour LIKE : encadré de jokers, sans casse, et dont les jokers SQL présents
 * dans le texte recherché sont neutralisés (« 100 % » ne doit pas tout faire apparaître).
 */
export function likePattern(search: string): string {
  return `%${search
    .trim()
    .toLowerCase()
    .replace(/[\\%_]/g, '\\$&')}%`;
}

/** Ajoute une condition paramétrée à une liste, en renvoyant le numéro de paramètre à utiliser. */
export class SqlFilter {
  readonly conditions: string[] = [];
  readonly params: unknown[] = [];

  /** Réserve une place pour une valeur et renvoie son paramètre lié ($1, $2…). */
  bind(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  where(sql: string): void {
    this.conditions.push(sql);
  }

  get clause(): string {
    return this.conditions.length > 0 ? `WHERE ${this.conditions.join(' AND ')}` : '';
  }
}
