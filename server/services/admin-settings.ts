import type { AdminSettingsDto, SettingsChange } from '../../shared/api/admin.ts';
import { DEFAULT_SETTINGS, SETTING_FORM, SettingsSchema, type Settings } from '../../shared/settings.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Db } from '../db/client.ts';
import { findSettingsMeta, getSettings, lockSettingsMeta, saveSettings } from '../db/settings.ts';
import type { SettingsMetaRow } from '../db/settings.ts';
import { toApiError } from '../http/validate.ts';
import { conflict, forbidden } from '../errors.ts';
import type { AdminSettingsPatchInput } from '../schemas/admin-settings.ts';
import { displayName } from '../lib/serializers.ts';
import { type AdminActor } from './admin-users.ts';
import { logAudit } from './audit-log.ts';
import type { RoomViewer } from './room.ts';

/**
 * Réglages de la plateforme. Chaque valeur est validée dans son ensemble (des règles lient
 * plusieurs réglages entre eux), une modification ne touche qu'aux réglages qu'elle nomme,
 * et chaque changement est journalisé.
 */

function contextOf(meta: SettingsMetaRow | null): Pick<AdminSettingsDto, 'updatedAt' | 'updatedBy'> {
  if (!meta) return { updatedAt: null, updatedBy: null };
  return {
    updatedAt: meta.updated_at.toISOString(),
    updatedBy:
      meta.updated_by === null
        ? null
        : {
            id: meta.updated_by,
            name: displayName({
              first_name: meta.author_first_name ?? '',
              last_name: meta.author_last_name ?? '',
              anonymized_at: meta.author_anonymized_at,
            }),
          },
  };
}

export async function readSettings(db: Db, viewer: RoomViewer): Promise<AdminSettingsDto> {
  if (!hasPermission(viewer.role, 'settings:manage')) throw forbidden();
  const [settings, meta] = await Promise.all([getSettings(db), findSettingsMeta(db)]);
  return { settings, form: SETTING_FORM, ...contextOf(meta), changes: [] };
}

/** Les réglages envoyés, sans ceux que le formulaire ne nomme pas. */
function submitted(patch: Partial<Settings>): Partial<Settings> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
}

export async function updateSettings(
  db: Db,
  actor: AdminActor,
  input: AdminSettingsPatchInput,
): Promise<AdminSettingsDto> {
  if (!hasPermission(actor.role, 'settings:manage')) throw forbidden();
  const changes = await db.tx(async (tx) => {
    const meta = await lockSettingsMeta(tx);
    const current: Settings = meta ? SettingsSchema.parse(meta.value_json) : DEFAULT_SETTINGS;
    // Deux administrateurs ne se remplacent pas sans le savoir : on ne modifie que la version que l'on a lue.
    if ((input.expectedUpdatedAt ?? null) !== (meta ? meta.updated_at.toISOString() : null)) {
      throw conflict('Ces réglages ont été modifiés depuis votre lecture. Rechargez-les avant de les changer.');
    }
    const parsed = SettingsSchema.safeParse({ ...current, ...submitted(input.settings) });
    if (!parsed.success) throw toApiError(parsed.error, 'body');
    const next = parsed.data;
    const changed = (Object.keys(next) as Array<keyof Settings>).filter(
      (key) => JSON.stringify(next[key]) !== JSON.stringify(current[key]),
    );
    const noted: SettingsChange[] = changed.map((key) => ({ key, from: current[key], to: next[key] }));
    if (noted.length > 0) {
      await saveSettings(tx, next, actor.id);
      await logAudit(tx, {
        actorId: actor.id,
        action: 'settings_updated',
        targetType: 'settings',
        targetId: 'app',
        details: { changes: noted },
        ip: actor.ip,
      });
    }
    return noted;
  });
  const [settings, meta] = await Promise.all([getSettings(db), findSettingsMeta(db)]);
  return { settings, form: SETTING_FORM, ...contextOf(meta), changes };
}
