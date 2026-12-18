import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTING_FIELD_TYPES,
  SETTING_FORM,
  SettingsPatchSchema,
  SettingsSchema,
} from '../../shared/settings.ts';

/**
 * Les réglages tiennent en un seul schéma : valeurs par défaut, bornes, règles qui lient
 * plusieurs réglages, et nature de chacun pour que l'interface n'ait rien à deviner.
 */

const base = DEFAULT_SETTINGS;
const reminderKeys = ['installmentReminderDays', 'auditReminderDays', 'examSummonDays'] as const;

describe('réglages : schéma', () => {
  it('rend les valeurs par défaut, et décrit chaque réglage pour le formulaire', () => {
    expect(SettingsSchema.parse({})).toEqual(DEFAULT_SETTINGS);
    expect(SETTING_FORM.map((entry) => entry.key).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    for (const entry of SETTING_FORM) {
      expect(SETTING_FIELD_TYPES[entry.key]).toEqual(entry.value);
    }
    expect(
      SETTING_FORM.find((entry) => entry.key === 'attendanceCapturePolicy')?.value.options?.map((o) => o.value),
    ).toEqual(['anomaly', 'none', 'all']);
    expect(SETTING_FORM.find((entry) => entry.key === 'installmentsDueDays')?.value).toMatchObject({
      type: 'integerList',
      length: 3,
    });
    // Aucun réglage ne manque de libellé.
    for (const entry of SETTING_FORM) expect(entry.label.length).toBeGreaterThan(3);
  });

  it('exige des paliers de relance décroissants, sans doublon ; un tableau vide les coupe', () => {
    for (const key of reminderKeys) {
      expect(SettingsSchema.safeParse({ ...base, [key]: [21, 10, 3] }).success).toBe(true);
      expect(SettingsSchema.safeParse({ ...base, [key]: [] }).success).toBe(true);
      expect(SettingsSchema.safeParse({ ...base, [key]: [7, 14] }).success).toBe(false);
      expect(SettingsSchema.safeParse({ ...base, [key]: [7, 7] }).success).toBe(false);
    }
    const ascending = SettingsSchema.safeParse({ ...base, examSummonDays: [7, 14] });
    expect(ascending.success).toBe(false);
    expect(ascending.error?.issues[0]?.message).toContain('sans doublon');
  });

  it('exige trois jalons d’échéance croissants, sans doublon', () => {
    expect(SettingsSchema.safeParse({ ...base, installmentsDueDays: [0, 30, 120] }).success).toBe(true);
    expect(SettingsSchema.safeParse({ ...base, installmentsDueDays: [0, 120, 30] }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, installmentsDueDays: [0, 30, 30] }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, installmentsDueDays: [0, 30] }).success).toBe(false);
  });

  it('refuse les valeurs hors bornes, et les réglages qui se contredisent', () => {
    expect(SettingsSchema.safeParse({ ...base, examRegistrationClosesHours: 0 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, logRetentionMonths: 1 }).success).toBe(false);
    expect(
      SettingsSchema.safeParse({ ...base, challengeIntervalMinSec: 600, challengeIntervalMaxSec: 180 }).success,
    ).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, sessionIdleMinutes: 1440, sessionMaxHours: 12 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, sessionIdleMinutes: 720, sessionMaxHours: 12 }).success).toBe(true);
    expect(SettingsSchema.safeParse({ ...base, organizationName: '   ' }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, contactEmail: 'pas-une-adresse' }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...base, contactEmail: 'scolarite@exemple.gn' }).success).toBe(true);
  });

  it('laisse une modification partielle ne définir que ce qu’elle nomme', () => {
    // Un réglage absent du formulaire n'y prend jamais sa valeur par défaut : il resterait sinon réinitialisé.
    expect(SettingsPatchSchema.parse({ examSummonDays: [10, 5] })).toEqual({ examSummonDays: [10, 5] });
    expect(SettingsPatchSchema.parse({})).toEqual({});
    expect(SettingsPatchSchema.parse({ organizationName: 'Institut Sangaran' })).toEqual({
      organizationName: 'Institut Sangaran',
    });
    // Chaque valeur y est validée comme dans le schéma complet, et l'inconnu est refusé.
    expect(SettingsPatchSchema.safeParse({ examSummonDays: [5, 10] }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ contactEmail: 'scolarite' }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ logoUrl: 'https://exemple.gn/logo.png' }).success).toBe(false);
  });
});
