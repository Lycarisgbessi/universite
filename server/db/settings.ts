import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../../shared/settings.ts';
import { applyBrand, resetBrand } from '../lib/brand.ts';
import type { Db } from './client.ts';

const SETTINGS_KEY = 'app';
const CACHE_TTL_MS = 30_000;

let cache: { value: Settings; loadedAt: number } | null = null;

/** Réglages métier, avec un cache très court pour ne pas interroger la base à chaque requête. */
export async function getSettings(db: Db): Promise<Settings> {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) {
    return cache.value;
  }
  const row = await db.one<{ value_json: unknown }>('SELECT value_json FROM settings WHERE key = $1', [SETTINGS_KEY]);
  const value = row ? SettingsSchema.parse(row.value_json) : DEFAULT_SETTINGS;
  cache = { value, loadedAt: Date.now() };
  // L'identité de l'établissement suit ses réglages : e-mails et documents la portent.
  applyBrand(value);
  return value;
}

export async function saveSettings(db: Db, input: unknown, updatedBy: number | null): Promise<Settings> {
  const value = SettingsSchema.parse(input);
  await db.execute(
    `INSERT INTO settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(value), updatedBy],
  );
  cache = { value, loadedAt: Date.now() };
  applyBrand(value);
  return value;
}

export function resetSettingsCache(): void {
  cache = null;
  resetBrand();
}

export interface SettingsMetaRow {
  value_json: unknown;
  updated_at: Date;
  updated_by: number | null;
  author_first_name: string | null;
  author_last_name: string | null;
  author_anonymized_at: Date | null;
}

const SETTINGS_META_SELECT = `SELECT s.value_json, s.updated_at, s.updated_by, u.first_name AS author_first_name,
  u.last_name AS author_last_name, u.anonymized_at AS author_anonymized_at
  FROM settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = $1`;

/** Réglages enregistrés et circonstances de leur dernière modification ; nul tant qu'aucun n'a été modifié. */
export function findSettingsMeta(db: Db): Promise<SettingsMetaRow | null> {
  return db.one<SettingsMetaRow>(SETTINGS_META_SELECT, [SETTINGS_KEY]);
}

/** Verrouille la ligne des réglages : deux modifications simultanées se lisent l'une après l'autre. */
export function lockSettingsMeta(tx: Db): Promise<SettingsMetaRow | null> {
  return tx.one<SettingsMetaRow>(`${SETTINGS_META_SELECT} FOR UPDATE OF s`, [SETTINGS_KEY]);
}
