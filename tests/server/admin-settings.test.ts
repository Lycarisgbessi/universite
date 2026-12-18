import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminSettingsDto } from '../../shared/api/admin.ts';
import { DEFAULT_SETTINGS, SETTING_FORM } from '../../shared/settings.ts';
import { brand } from '../../server/lib/brand.ts';
import { renderEmail } from '../../server/email/templates.ts';
import { createUser, sessionFor, type UserOverrides } from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

/**
 * Réglages du back-office : lus et modifiés par l'administrateur seul, modifiés par paliers
 * sans rien écraser d'autre, jamais deux fois sur la même version, et toujours journalisés.
 */

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

async function admin(overrides: UserOverrides = {}) {
  const user = await createUser(server.db, { role: 'admin', ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

const PATH = '/api/admin/settings';

const auditOf = () =>
  server.db.many<{ actor_id: number; details_json: { changes: unknown[] } }>(
    "SELECT actor_id, details_json FROM audit_logs WHERE action = 'settings_updated' ORDER BY id",
  );

describe('réglages du back-office', () => {
  it('ne se livrent et ne se modifient qu’à l’administrateur', async () => {
    await admin();
    for (const role of ['pedagogical_lead', 'finance', 'teacher', 'student'] as const) {
      const user = await createUser(server.db, { role });
      const client = await sessionFor(server, user.id);
      expect((await client.get(PATH)).status, role).toBe(403);
      expect(
        (await client.patch(PATH, { settings: { examSummonDays: [7, 3] }, expectedUpdatedAt: null })).status,
        role,
      ).toBe(403);
    }
    expect((await server.client.get(PATH)).status).toBe(401);
    expect((await server.client.patch(PATH, { settings: {}, expectedUpdatedAt: null })).status).toBe(401);
    expect((await server.db.one('SELECT COUNT(*)::int AS count FROM settings'))?.count).toBe(0);
  });

  it('livrent les valeurs par défaut, la version lue et la dernière main', async () => {
    const chief = await admin({ firstName: 'Mariama', lastName: 'Ba' });
    const first = bodyAs<AdminSettingsDto>(await chief.client.get(PATH));
    expect(first).toEqual({
      settings: DEFAULT_SETTINGS,
      form: SETTING_FORM,
      updatedAt: null,
      updatedBy: null,
      changes: [],
    });
    expect(first.form.find((entry) => entry.key === 'examSummonDays')).toMatchObject({
      group: 'Examens',
      value: { type: 'integerList', min: 0, max: 60 },
    });

    const saved = await chief.client.patch(PATH, {
      settings: { organizationTagline: '   ', installmentGraceDays: 10 },
      expectedUpdatedAt: null,
    });
    expect(saved.status, saved.text).toBe(200);
    const read = bodyAs<AdminSettingsDto>(await chief.client.get(PATH));
    expect(read.updatedAt).toBe(bodyAs<AdminSettingsDto>(saved).updatedAt);
    expect(Date.parse(read.updatedAt!)).toBeGreaterThan(Date.now() - 5_000);
    expect(read.updatedBy).toEqual({ id: chief.id, name: 'Mariama Ba' });
  });

  it('modifie les seuls réglages envoyés, tient le journal, et applique aussitôt', async () => {
    const chief = await admin();
    const changed = await chief.client.patch(PATH, {
      settings: {
        examSummonDays: [21, 10, 3],
        certificateAutoIssue: false,
        organizationName: 'Institut Sangaran',
        organizationTagline: 'Centre de Conakry',
      },
      expectedUpdatedAt: null,
    });
    expect(changed.status, changed.text).toBe(200);
    const result = bodyAs<AdminSettingsDto>(changed);
    expect(result.settings).toEqual({
      ...DEFAULT_SETTINGS,
      examSummonDays: [21, 10, 3],
      certificateAutoIssue: false,
      organizationName: 'Institut Sangaran',
      organizationTagline: 'Centre de Conakry',
    });
    // Seuls les réglages touchés sont signalés, avec leur valeur d'origine.
    expect(result.changes).toEqual([
      { key: 'examSummonDays', from: [14, 7], to: [21, 10, 3] },
      { key: 'certificateAutoIssue', from: true, to: false },
      { key: 'organizationName', from: 'Université Valmont', to: 'Institut Sangaran' },
      { key: 'organizationTagline', from: 'Campus numérique Guinée', to: 'Centre de Conakry' },
    ]);
    expect(result.updatedBy).toMatchObject({ id: chief.id });
    expect(await auditOf()).toEqual([
      {
        actor_id: chief.id,
        details_json: {
          changes: [
            { key: 'examSummonDays', from: [14, 7], to: [21, 10, 3] },
            { key: 'certificateAutoIssue', from: true, to: false },
            { key: 'organizationName', from: 'Université Valmont', to: 'Institut Sangaran' },
            { key: 'organizationTagline', from: 'Campus numérique Guinée', to: 'Centre de Conakry' },
          ],
        },
      },
    ]);
    // Ce que la plateforme produit porte le nouveau nom, sans redémarrage.
    expect(brand()).toMatchObject({ name: 'Institut Sangaran', tagline: 'Centre de Conakry' });
    expect(renderEmail({ title: 'Objet', greetingName: 'Mariama', intro: 'Bonjour.' }).htmlBody).toContain(
      'INSTITUT SANGARAN',
    );

    // Une modification partielle laisse le reste tel quel ; sans changement, rien n'est journalisé.
    const second = await chief.client.patch(PATH, {
      settings: { installmentGraceDays: 12, examSummonDays: [21, 10, 3] },
      expectedUpdatedAt: result.updatedAt,
    });
    expect(second.status, second.text).toBe(200);
    expect(bodyAs<AdminSettingsDto>(second)).toMatchObject({
      settings: { installmentGraceDays: 12, examSummonDays: [21, 10, 3], certificateAutoIssue: false },
      changes: [{ key: 'installmentGraceDays', from: 7, to: 12 }],
    });
    const idle = await chief.client.patch(PATH, {
      settings: {},
      expectedUpdatedAt: bodyAs<AdminSettingsDto>(second).updatedAt,
    });
    expect(bodyAs<AdminSettingsDto>(idle).changes).toEqual([]);
    expect(await auditOf()).toHaveLength(2);
  });

  it('refuse de modifier une version qui n’est plus la bonne', async () => {
    const chief = await admin();
    const other = await admin();
    const stale = { settings: { installmentGraceDays: 5 }, expectedUpdatedAt: null };
    expect((await chief.client.patch(PATH, stale)).status).toBe(200);
    // L'autre administrateur a lu avant cette modification : sa propre modification est refusée.
    expect(await other.client.patch(PATH, stale)).toMatchObject(refused(409, 'CONFLICT'));
    expect(bodyAs<AdminSettingsDto>(await other.client.get(PATH)).settings.installmentGraceDays).toBe(5);
    expect(await auditOf()).toHaveLength(1);
    // La version lue manquante ne passe pas.
    expect((await other.client.patch(PATH, { settings: { installmentGraceDays: 9 } })).status).toBe(400);
    // Avec la bonne version, elle passe.
    const fresh = bodyAs<AdminSettingsDto>(await other.client.get(PATH));
    const accepted = await other.client.patch(PATH, {
      settings: { installmentGraceDays: 9 },
      expectedUpdatedAt: fresh.updatedAt,
    });
    expect(accepted.status, accepted.text).toBe(200);
    expect(bodyAs<AdminSettingsDto>(accepted).settings.installmentGraceDays).toBe(9);
  });

  it('refuse les réglages inconnus, hors bornes ou qui se contredisent, champ par champ', async () => {
    const chief = await admin();
    const patch = (settings: Record<string, unknown>) =>
      chief.client.patch(PATH, { settings, expectedUpdatedAt: null });
    for (const settings of [
      { logoUrl: 'https://exemple.gn/logo.png' },
      { examSummonDays: [7, 14] },
      { examSummonDays: [7, 7] },
      { installmentsDueDays: [0, 60, 30] },
      { challengeIntervalMinSec: 600, challengeIntervalMaxSec: 180 },
      { sessionIdleMinutes: 1440, sessionMaxHours: 12 },
      { contactEmail: 'scolarite' },
      { auditDefaultDays: 0 },
      { attendanceCapturePolicy: 'parfois' },
      { organizationName: 42 },
    ]) {
      const response = await patch(settings);
      expect(response.status, JSON.stringify(settings)).toBe(400);
      expect(bodyAs<{ error: { code: string; details: Array<{ field: string }> } }>(response).error.code).toBe(
        'VALIDATION_ERROR',
      );
    }
    const crossed = bodyAs<{ error: { details: Array<{ field: string; message: string }> } }>(
      await patch({ sessionIdleMinutes: 1440, sessionMaxHours: 12 }),
    );
    expect(crossed.error.details[0]?.field).toBe('sessionIdleMinutes');
    expect(
      (await chief.client.patch(PATH, { settings: { installmentGraceDays: 4 }, expectedUpdatedAt: null, extra: 1 }))
        .status,
    ).toBe(400);
    // Rien n'a été écrit.
    expect((await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM settings'))?.count).toBe(0);
    expect(await auditOf()).toHaveLength(0);
  });
});
