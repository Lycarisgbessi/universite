import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../../shared/settings.ts';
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
  return value;
}

export async function saveSettings(db: Db, input: unknown, updatedBy: number | null): Promise<Settings> {
  const value = SettingsSchema.parse(input);
  await db.exec(
    `INSERT INTO settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(value), updatedBy],
  );
  cache = { value, loadedAt: Date.now() };
  return value;
}

export function resetSettingsCache(): void {
  cache = null;
}
