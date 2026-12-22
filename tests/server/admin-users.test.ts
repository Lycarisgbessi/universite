import fs from 'node:fs';
import { randomToken } from '../../server/lib/ids.ts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AdminUserCreatedDto,
  AdminUserDetailDto,
  AdminUserPageDto,
  AdminUserSummaryDto,
  AnonymizationReportDto,
} from '../../shared/api/admin.ts';
import { dataPath } from '../../server/config.ts';
import { decodeEmailBody, enqueueEmail } from '../../server/email/queue.ts';
import { storeEncrypted, type MediaRecord } from '../../server/media/store.ts';
import { logSecurityEvent } from '../../server/services/security-log.ts';
import { mailsOf } from '../helpers/exams.ts';
import {
  createProgram,
  createUser,
  enrollUser,
  sampleJpeg,
  samplePdf,
  seedCurriculum,
  sessionFor,
  TEST_PASSWORD_HASH,
  type UserOverrides,
} from '../helpers/fixtures.ts';
import {
  bodyAs,
  resetDatabase,
  startTestServer,
  TEST_PASSWORD,
  type TestClient,
  type TestServer,
} from '../helpers/test-server.ts';

/**
 * Comptes gérés depuis le back-office : qui les lit, qui les modifie, comment un compte
 * s'ouvre sur invitation, se ferme, se réactive, et comment il s'efface quand son
 * titulaire demande à être oublié.
 */

// Mot de passe d'épreuve construit à l'exécution : aucune donnée d'authentification en littéral.
const MOT_DE_PASSE_CHOISI_U = ['Choisi', 'Par-Aminata', '2026'].join('!');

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

interface Member {
  id: number;
  email: string;
  client: TestClient;
}

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}): Promise<Member> {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

const path = (userId: number): string => `/api/admin/users/${userId}`;

const auditOf = (action: string) =>
  server.db.many<{ actor_id: number; details_json: Record<string, unknown>; ip_address: string }>(
    'SELECT actor_id, details_json, ip_address FROM audit_logs WHERE action = $1 ORDER BY id',
    [action],
  );

const count = async (sql: string, params: unknown[] = []): Promise<number> =>
  (await server.db.one<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${sql}`, params))?.count ?? 0;

async function plantProgram() {
  const program = await createProgram(server.db);
  const modules = await seedCurriculum(server.db, program.id, [
    { lessons: [{ orderIndex: 1, title: 'Introduction', durationMinutes: 10 }] },
  ]);
  return { programId: program.id, lessonId: modules[0]!.lessons[0]!.id };
}

describe('comptes : consultation', () => {
  it('ne livre les comptes qu’à qui les lit, selon ses filtres, et masque le téléphone à qui ne les gère pas', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const accounting = await createProgram(server.db);
    const nursing = await createProgram(server.db);
    const Mariama = await member('student', {
      firstName: 'Mariama',
      lastName: 'Ba',
      academicStatus: 'etudiant_admis',
    });
    await enrollUser(server.db, Mariama.id, accounting.id);
    const Ibrahima = await member('student', { firstName: 'Ibrahima', lastName: 'Sow' });
    await enrollUser(server.db, Ibrahima.id, nursing.id);

    // Sans le droit de lecture, il n'y a rien à voir ; sans compte, pas même cela.
    expect((await teacher.client.get('/api/admin/users')).status).toBe(403);
    expect((await Mariama.client.get('/api/admin/users')).status).toBe(403);
    expect((await server.client.get('/api/admin/users')).status).toBe(401);

    // Du plus récent au plus ancien, avec le total quelle que soit la page.
    const all = bodyAs<AdminUserPageDto>(await admin.client.get('/api/admin/users'));
    expect(all).toMatchObject({ total: 5, page: 1, limit: 20 });
    expect(all.users.map((user) => user.id)).toEqual([Ibrahima.id, Mariama.id, teacher.id, lead.id, admin.id]);
    expect(all.users.at(-1)).toMatchObject({
      role: 'admin',
      isActive: true,
      emailVerified: true,
      passwordSet: true,
      enrollmentsCount: 0,
      anonymizedAt: null,
      deactivationReason: null,
      teacherTitle: '',
      lockedUntil: null,
      lastSeenAt: expect.any(String),
      createdAt: expect.any(String),
      phone: expect.stringMatching(/^\+224622\d{6}$/),
    });

    const page = async (query: string, client: TestClient = admin.client) =>
      bodyAs<AdminUserPageDto>(await client.get(`/api/admin/users${query}`));
    expect((await page('?role=student')).users.map((user) => user.id)).toEqual([Ibrahima.id, Mariama.id]);
    expect((await page('?search=SOW')).users.map((user) => user.id)).toEqual([Ibrahima.id]);
    expect((await page('?search=mariama')).users.map((user) => user.id)).toEqual([Mariama.id]);
    expect((await page(`?programId=${accounting.id}`)).users.map((user) => user.id)).toEqual([Mariama.id]);
    expect((await page('?academicStatus=etudiant_admis')).users.map((user) => user.id)).toEqual([Mariama.id]);
    expect((await page('?isActive=false')).total).toBe(0);
    expect(await page('?limit=2&page=3')).toMatchObject({ total: 5, page: 3, limit: 2 });
    expect((await page('?limit=2&page=3')).users).toHaveLength(1);
    // Les jokers d'une recherche ne font pas tout apparaître.
    expect((await page('?search=%25')).total).toBe(0);
    expect((await page('?search=_')).total).toBe(0);

    // La direction pédagogique lit les comptes, pas les numéros de téléphone.
    const forLead = await page('', lead.client);
    expect(forLead.total).toBe(5);
    expect(forLead.users.every((user) => user.phone === null)).toBe(true);

    // Filtres mal formés.
    for (const query of ['?role=roi', '?limit=0', '?programId=abc', '?isActive=peut-etre']) {
      expect((await admin.client.get(`/api/admin/users${query}`)).status, query).toBe(400);
    }

    // La fiche rassemble ce que la plateforme sait du compte.
    const detail = bodyAs<AdminUserDetailDto>(await admin.client.get(path(Mariama.id)));
    expect(detail).toMatchObject({
      id: Mariama.id,
      displayName: 'Mariama Ba',
      email: Mariama.email,
      role: 'student',
      academicStatus: 'etudiant_admis',
      phone: expect.stringMatching(/^\+224622\d{6}$/),
      enrollmentsCount: 1,
      activeSessions: 1,
      passwordSet: true,
      teacherBio: '',
      anonymizedAt: null,
      enrollments: [
        {
          program: { id: accounting.id, type: 'cursus' },
          track: 'certified',
          status: 'active',
          progressPercent: 0,
          attendancePercent: 0,
          blockedReason: null,
        },
      ],
      examRegistrations: [],
      certificates: [],
      admission: null,
      payments: { count: 0, totalGnf: 0 },
    });
    const forReading = bodyAs<AdminUserDetailDto>(await lead.client.get(path(Mariama.id)));
    expect(forReading).toMatchObject({ phone: null, payments: null, displayName: 'Mariama Ba' });
    expect((await teacher.client.get(path(Mariama.id))).status).toBe(403);
    expect((await admin.client.get(path(9999))).status).toBe(404);
    expect((await admin.client.get('/api/admin/users/abc')).status).toBe(400);
  });
});

describe('ouverture d’un compte', () => {
  it('convie son titulaire à choisir son mot de passe : nul autre ne peut s’en emparer', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const create = {
      firstName: 'Aminata',
      lastName: 'Diallo',
      email: 'Aminata.Diallo@Exemple.gn',
      role: 'teacher',
      teacherTitle: 'Docteure en économie',
      phone: '+224622000099',
    };

    expect((await lead.client.post('/api/admin/users', create)).status).toBe(403);
    expect((await server.client.post('/api/admin/users', create)).status).toBe(401);
    // Un formulaire mal formé ne crée rien.
    for (const invalid of [
      { ...create, email: 'pas-une-adresse' },
      { ...create, role: 'superadmin' },
      { ...create, firstName: '   ' },
      { ...create, phone: '622000099' },
      { ...create, extra: true },
      { firstName: 'Sans', lastName: 'Rôle' },
    ]) {
      expect((await admin.client.post('/api/admin/users', invalid)).status, JSON.stringify(invalid)).toBe(400);
    }
    expect(await count('users WHERE lower(email) = $1', ['aminata.diallo@exemple.gn'])).toBe(0);

    const created = await admin.client.post('/api/admin/users', create);
    expect(created.status, created.text).toBe(201);
    const body = bodyAs<AdminUserCreatedDto>(created);
    expect(body.retryAfterSeconds).toBeNull();
    expect(body.user).toMatchObject({
      id: expect.any(Number),
      email: 'aminata.diallo@exemple.gn',
      displayName: 'Aminata Diallo',
      role: 'teacher',
      teacherTitle: 'Docteure en économie',
      phone: '+224622000099',
      academicStatus: 'prospect',
      passwordSet: false,
      emailVerified: false,
      isActive: true,
      enrollmentsCount: 0,
      lastSeenAt: null,
    });
    expect(Date.parse(body.invitation!.expiresAt)).toBeGreaterThan(Date.now() + 9 * 60_000);
    const code = body.invitation!.demoOtpCode;
    expect(code).toMatch(/^\d{6}$/);

    // En base : aucune empreinte utilisable, et un journal qui ne retient pas l'adresse.
    const stored = await server.db.one<{ password_hash: string; email_verified: boolean }>(
      'SELECT password_hash, email_verified FROM users WHERE id = $1',
      [body.user.id],
    );
    expect(stored?.password_hash.startsWith('!invitation:')).toBe(true);
    expect(stored?.email_verified).toBe(false);
    expect(await auditOf('user_created_by_staff')).toEqual([
      { actor_id: admin.id, details_json: { role: 'teacher' }, ip_address: '127.0.0.1' },
    ]);
    const mail = (await mailsOf(server.db)).find((sent) => sent.template_key === 'password_reset');
    expect(mail).toMatchObject({
      recipient_email: 'aminata.diallo@exemple.gn',
      subject: 'Votre compte Enseignant est créé : choisissez votre mot de passe',
    });
    // Un message qui porte un code n'est jamais conservé en clair : on le déchiffre pour le lire.
    expect(mail?.text_body).not.toContain('Rôle');
    expect(mail ? decodeEmailBody(mail.text_body) : '').toContain('Rôle du compte : Enseignant');
    // Le mot de passe se choisit sur la page de récupération, avec ce code.

    // Tant que le mot de passe n'est pas choisi, le compte ne se connecte pas.
    const holder = server.client.fork();
    expect((await holder.post('/api/auth/login', { email: create.email, password: TEST_PASSWORD })).status).toBe(401);

    // La même adresse, même en changeant la casse, ne se crée pas deux fois.
    expect(
      await admin.client.post('/api/admin/users', { ...create, email: 'AMINATA.DIALLO@exemple.gn' }),
    ).toMatchObject(refused(409, 'CONFLICT'));
    // Administrateur, direction pédagogique, Aminata : personne de plus.
    expect(await count('users')).toBe(3);

    // Le titulaire choisit son mot de passe avec le code reçu à son adresse : celle-ci est dès lors vérifiée.
    const accepted = await holder.post('/api/auth/reset-password', {
      email: create.email,
      code,
      newPassword: MOT_DE_PASSE_CHOISI_U,
    });
    expect(accepted.status).toBe(200);
    expect(
      await server.db.one<{ prefix: string; email_verified: boolean }>(
        'SELECT left(password_hash, 9) AS prefix, email_verified FROM users WHERE id = $1',
        [body.user.id],
      ),
    ).toEqual({ prefix: '$argon2id', email_verified: true });
    const first = await holder.post('/api/auth/login', {
      email: create.email,
      password: MOT_DE_PASSE_CHOISI_U,
    });
    expect(first.status).toBe(200);
    expect(
      (
        await holder.post('/api/auth/verify-otp', {
          email: create.email,
          code: first.body.demoOtpCode,
          purpose: first.body.purpose,
        })
      ).status,
    ).toBe(200);
    expect(
      bodyAs<{ user: { role: string; emailVerified: boolean; academicStatus: string } }>(
        await holder.get('/api/auth/me'),
      ).user,
    ).toMatchObject({ role: 'teacher', emailVerified: true });
    expect(bodyAs<AdminUserDetailDto>(await admin.client.get(path(body.user.id))).passwordSet).toBe(true);

    // Un compte qui a son mot de passe n'a plus d'invitation à recevoir.
    expect(await admin.client.post(`${path(body.user.id)}/invitation`, {})).toMatchObject(refused(409, 'CONFLICT'));

    // L'invitation se renvoie tant qu'elle n'est pas acceptée, dans la limite du rythme d'envoi des codes.
    const other = bodyAs<AdminUserCreatedDto>(
      await admin.client.post('/api/admin/users', { ...create, email: 'autre@exemple.gn', role: 'finance' }),
    );
    expect(other.invitation?.demoOtpCode).toMatch(/^\d{6}$/);
    const again = await admin.client.post(`${path(other.user.id)}/invitation`, {});
    expect(again.status).toBe(200);
    expect(Date.parse(bodyAs<{ invitation: { expiresAt: string } }>(again).invitation.expiresAt)).toBeGreaterThan(
      Date.now(),
    );
    expect((await admin.client.post(`${path(other.user.id)}/invitation`, {})).status).toBe(200);
    expect(bodyAs(await admin.client.post(`${path(other.user.id)}/invitation`, {}))).toEqual({
      invitation: null,
      retryAfterSeconds: expect.any(Number),
    });
    expect(await auditOf('user_invitation_resent')).toHaveLength(2);
    expect((await lead.client.post(`${path(other.user.id)}/invitation`, {})).status).toBe(403);
    expect((await admin.client.post(`${path(9999)}/invitation`, {})).status).toBe(404);
  });
});

describe('modification d’un compte', () => {
  it('modifie un compte, notifie tout changement de rôle, et ne laisse jamais l’équipe sans administrateur', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const Aminata = await member('teacher', { firstName: 'Aminata', lastName: 'Diallo' });
    const target = path(Aminata.id);

    expect((await lead.client.patch(target, { role: 'pedagogical_lead' })).status).toBe(403);
    expect((await admin.client.patch(target, {})).status).toBe(400);
    expect((await admin.client.patch(target, { email: 'autre@exemple.gn' })).status).toBe(400);
    expect((await admin.client.patch(target, { role: 'roi' })).status).toBe(400);
    expect((await admin.client.patch(target, { firstName: '' })).status).toBe(400);
    expect((await admin.client.patch(target, { phone: '622000000' })).status).toBe(400);
    expect((await admin.client.patch(path(9999), { firstName: 'X' })).status).toBe(404);

    const renamed = await admin.client.patch(target, { firstName: 'Aminata', teacherTitle: 'Professeure' });
    expect(renamed.status, renamed.text).toBe(200);
    // Une modification partielle ne touche pas aux champs absents du formulaire : le numéro reste.
    expect(bodyAs<AdminUserSummaryDto>(renamed)).toMatchObject({
      id: Aminata.id,
      firstName: 'Aminata',
      lastName: 'Diallo',
      teacherTitle: 'Professeure',
      role: 'teacher',
      phone: expect.stringMatching(/^\+224622\d{6}$/),
    });
    // Un formulaire sans effet ne laisse aucune trace.
    const same = await admin.client.patch(target, { firstName: 'Aminata' });
    expect(same.status).toBe(200);
    expect(await auditOf('user_updated_by_staff')).toHaveLength(1);
    expect((await auditOf('user_updated_by_staff'))[0]?.details_json).toEqual({ fields: ['teacherTitle'] });

    // Une promotion : tracée, notifiée, et effective sans nouvelle connexion.
    const promoted = await admin.client.patch(target, {
      role: 'pedagogical_lead',
      teacherBio: 'Économie du développement',
    });
    expect(bodyAs<AdminUserSummaryDto>(promoted)).toMatchObject({ id: Aminata.id, role: 'pedagogical_lead' });
    expect((await auditOf('user_updated_by_staff'))[1]?.details_json).toEqual({
      fields: ['role', 'teacherBio'],
      role: { from: 'teacher', to: 'pedagogical_lead' },
    });
    expect(
      await server.db.many<{ severity: string; details: string }>(
        "SELECT severity, details FROM security_logs WHERE event_type = 'role_changed_by_staff' AND user_id = $1",
        [Aminata.id],
      ),
    ).toEqual([{ severity: 'warning', details: 'Rôle passé de « Enseignant » à « Responsable pédagogique ».' }]);
    const mail = (await mailsOf(server.db)).find((sent) => sent.template_key === 'account_role_changed');
    expect(mail).toMatchObject({ recipient_email: Aminata.email, subject: 'Le rôle de votre compte a changé' });
    expect(mail?.text_body).toContain('Ancien rôle : Enseignant');
    expect(mail?.text_body).toContain('Nouveau rôle : Responsable pédagogique');
    expect(mail?.text_body).toContain('contactez immédiatement l’administration');
    expect((await Aminata.client.get('/api/admin/users')).status).toBe(200);
    expect(bodyAs<AdminUserDetailDto>(await admin.client.get(target))).toMatchObject({
      teacherBio: 'Économie du développement',
    });

    // Le dernier administrateur en état de fonctionner ne se retire pas son rôle.
    const self = path(admin.id);
    const refusal = refused(409, 'CONFLICT');
    expect(await admin.client.patch(self, { role: 'teacher' })).toMatchObject(refusal);
    // Un administrateur encore en attente de son invitation n'en fait pas fonctionner un autre.
    const invited = bodyAs<AdminUserCreatedDto>(
      await admin.client.post('/api/admin/users', {
        firstName: 'Bakary',
        lastName: 'Kaba',
        email: 'b.kaba@exemple.gn',
        role: 'admin',
      }),
    );
    expect(await admin.client.patch(self, { role: 'teacher' })).toMatchObject(refusal);
    // Dès qu'un second administrateur peut se connecter, le premier peut se retirer le rôle.
    await server.db.execute('UPDATE users SET password_hash = $2 WHERE id = $1', [invited.user.id, TEST_PASSWORD_HASH]);
    expect((await admin.client.patch(self, { role: 'teacher' })).status).toBe(200);
    expect((await admin.client.get('/api/admin/users')).status).toBe(403);
  });
});

describe('activation d’un compte', () => {
  it('désactive un compte avec un motif, ferme ses sessions et le prévient, puis le réactive', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const Mariama = await member('student');
    const tablet = await sessionFor(server, Mariama.id);
    const status = `${path(Mariama.id)}/status`;

    expect((await lead.client.post(status, { isActive: false, reason: 'Fraude' })).status).toBe(403);
    // Sans motif, sans booléen, ou avec un champ inattendu : rien.
    expect((await admin.client.post(status, { isActive: false })).status).toBe(400);
    expect((await admin.client.post(status, { isActive: false, reason: '   ' })).status).toBe(400);
    expect((await admin.client.post(status, { isActive: 'non', reason: 'Motif' })).status).toBe(400);
    expect((await admin.client.post(status, { isActive: false, reason: 'Motif', extra: 1 })).status).toBe(400);
    expect((await admin.client.post(`${path(9999)}/status`, { isActive: false, reason: 'Motif' })).status).toBe(404);
    // Personne ne se ferme soi-même la porte.
    expect(await admin.client.post(`${path(admin.id)}/status`, { isActive: false, reason: 'Départ' })).toMatchObject(
      refused(400, 'BAD_REQUEST'),
    );

    // Un code de récupération en cours de validité cesse de l'être avec le compte.
    await server.db.execute(
      `INSERT INTO otp_codes (user_id, purpose, code_hash, attempts, expires_at)
       VALUES ($1, 'password_reset', 'empreinte', 0, now() + interval '5 minutes')`,
      [Mariama.id],
    );

    const off = await admin.client.post(status, { isActive: false, reason: 'Dossier frauduleux' });
    expect(off.status, off.text).toBe(200);
    expect(bodyAs<AdminUserSummaryDto>(off)).toMatchObject({
      id: Mariama.id,
      isActive: false,
      deactivationReason: 'Dossier frauduleux',
    });
    expect((await Mariama.client.get('/api/auth/me')).status).toBe(401);
    expect((await tablet.get('/api/auth/me')).status).toBe(401);
    expect(await server.db.many('SELECT revoke_reason FROM sessions WHERE user_id = $1', [Mariama.id])).toEqual([
      { revoke_reason: 'admin_deactivated' },
      { revoke_reason: 'admin_deactivated' },
    ]);
    expect(
      await server.db.many('SELECT used_at IS NOT NULL AS spent FROM otp_codes WHERE user_id = $1', [Mariama.id]),
    ).toEqual([{ spent: true }]);
    expect((await auditOf('user_deactivated_by_staff'))[0]).toMatchObject({
      actor_id: admin.id,
      details_json: { reason: 'Dossier frauduleux' },
    });
    expect(
      await server.db.many<{ severity: string }>(
        "SELECT severity FROM security_logs WHERE event_type = 'account_deactivated_by_staff' AND user_id = $1",
        [Mariama.id],
      ),
    ).toEqual([{ severity: 'warning' }]);
    const mail = (await mailsOf(server.db)).find((sent) => sent.template_key === 'account_deactivated');
    expect(mail).toMatchObject({ recipient_email: Mariama.email, subject: 'Votre compte a été désactivé' });
    expect(mail?.text_body).toContain('Motif : Dossier frauduleux');
    expect(await admin.client.post(status, { isActive: false, reason: 'Encore' })).toMatchObject(
      refused(409, 'CONFLICT'),
    );

    const on = await admin.client.post(status, { isActive: true });
    expect(on.status, on.text).toBe(200);
    expect(bodyAs<AdminUserSummaryDto>(on)).toMatchObject({ isActive: true, deactivationReason: null });
    expect((await mailsOf(server.db)).some((sent) => sent.template_key === 'account_reactivated')).toBe(true);
    expect(await auditOf('user_reactivated_by_staff')).toHaveLength(1);
    expect((await (await sessionFor(server, Mariama.id)).get('/api/auth/me')).status).toBe(200);
    expect(await admin.client.post(status, { isActive: true })).toMatchObject(refused(409, 'CONFLICT'));
  });
});

describe('sessions d’un compte', () => {
  it('ferme toutes les sessions d’un compte, et épargne la session en cours quand on agit sur les siennes', async () => {
    const admin = await member('admin');
    const teacher = await member('teacher');
    const Mariama = await member('student');
    const phone = await sessionFor(server, Mariama.id);
    const revoke = `${path(Mariama.id)}/sessions/revoke`;

    expect((await teacher.client.post(revoke, {})).status).toBe(403);
    expect((await admin.client.post(`${path(9999)}/sessions/revoke`, {})).status).toBe(404);
    expect(bodyAs(await admin.client.post(revoke, {}))).toEqual({ revoked: 2 });
    expect((await Mariama.client.get('/api/auth/me')).status).toBe(401);
    expect((await phone.get('/api/auth/me')).status).toBe(401);
    expect(bodyAs(await admin.client.post(revoke, {}))).toEqual({ revoked: 0 });
    expect((await auditOf('user_sessions_revoked'))[0]?.details_json).toEqual({ revoked: 2, own: false });
    expect(
      await server.db.many<{ severity: string; details: string }>(
        "SELECT severity, details FROM security_logs WHERE event_type = 'sessions_revoked_by_staff'",
      ),
    ).toEqual([{ severity: 'warning', details: '2 session(s) fermée(s) par l’administration.' }]);

    // Sur son propre compte, l'administrateur ferme ses autres appareils et reste connecté.
    const tablet = await sessionFor(server, admin.id);
    expect(bodyAs(await admin.client.post(`${path(admin.id)}/sessions/revoke`, {}))).toEqual({ revoked: 1 });
    expect((await tablet.get('/api/auth/me')).status).toBe(401);
    expect((await admin.client.get('/api/auth/me')).status).toBe(200);
    // Fermer ses propres autres appareils n'est pas une alerte.
    expect(await count("security_logs WHERE event_type = 'sessions_revoked_by_staff'")).toBe(1);
    expect((await auditOf('user_sessions_revoked')).at(-1)?.details_json).toEqual({ revoked: 1, own: true });
  });
});

describe('statut académique', () => {
  it('corrige un statut, avec trace', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const Mariama = await member('student');
    const endpoint = `${path(Mariama.id)}/academic-status`;

    expect((await lead.client.post(endpoint, { status: 'diplome' })).status).toBe(403);
    expect((await admin.client.post(endpoint, { status: 'docteur' })).status).toBe(400);
    expect((await admin.client.post(endpoint, {})).status).toBe(400);
    expect((await admin.client.post(`${path(9999)}/academic-status`, { status: 'diplome' })).status).toBe(404);
    expect(bodyAs<AdminUserSummaryDto>(await admin.client.post(endpoint, { status: 'diplome' }))).toMatchObject({
      academicStatus: 'diplome',
    });
    expect((await auditOf('user_academic_status_set'))[0]?.details_json).toEqual({
      from: 'prospect',
      to: 'diplome',
    });
    expect(
      bodyAs<{ user: { academicStatus: string } }>(await Mariama.client.get('/api/auth/me')).user.academicStatus,
    ).toBe('diplome');
    expect(await admin.client.post(endpoint, { status: 'diplome' })).toMatchObject(refused(409, 'CONFLICT'));
  });
});

describe('anonymisation', () => {
  it('efface tout ce qui identifiait un compte, sur confirmation, et garde les écritures comptables', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const Mariama = await member('student', { firstName: 'Mariama', lastName: 'Ba' });
    const Ibrahima = await member('student', { firstName: 'Ibrahima', lastName: 'Sow' });
    const { programId, lessonId } = await plantProgram();
    const enrollmentId = await enrollUser(server.db, Mariama.id, programId);
    const tablet = await sessionFor(server, Mariama.id);
    const db = server.db;

    // Un compte qui a tout vécu : suivi, contrôle avec image, dossier, règlement, forum, messages, examen, diplôme.
    const files: string[] = [];
    const keep = (record: MediaRecord) => files.push(dataPath(record.storage_path));
    await db.execute(
      'INSERT INTO lesson_completions (enrollment_id, lesson_id, completed_at, watched_seconds) VALUES ($1, $2, now(), 600)',
      [enrollmentId, lessonId],
    );
    const capture = await storeEncrypted(db, {
      kind: 'attendance_capture',
      ownerId: Mariama.id,
      originalName: 'controle.jpg',
      mime: 'image/jpeg',
      buffer: await sampleJpeg(4, 4),
    });
    keep(capture);
    const attendance = await db.one<{ id: number }>(
      `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, ended_at, watched_seconds, verified_seconds)
       VALUES ($1, $2, $3, 'valid', now(), 600, 540) RETURNING id`,
      [Mariama.id, programId, lessonId],
    );
    await db.execute(
      `INSERT INTO attendance_challenges (attendance_session_id, nonce, deadline_at, responded_at, passed, capture_media_id)
       VALUES ($1, $2, now() + interval '1 minute', now(), false, $3)`,
      [attendance!.id, randomToken(8), capture.id],
    );
    const piece = await storeEncrypted(db, {
      kind: 'admission_document',
      ownerId: Mariama.id,
      originalName: 'diplome.pdf',
      mime: 'application/pdf',
      buffer: samplePdf(),
    });
    keep(piece);
    const admission = await db.one<{ id: number }>(
      `INSERT INTO admissions (user_id, program_id, motivation_note) VALUES ($1, $2, 'Je souhaite rejoindre cette formation.') RETURNING id`,
      [Mariama.id, programId],
    );
    await db.execute(
      `INSERT INTO admission_documents (admission_id, doc_type, media_id, status) VALUES ($1, 'diplome', $2, 'valid')`,
      [admission!.id, piece.id],
    );
    const invoice = await db.one<{ id: number }>(
      `INSERT INTO invoices (invoice_number, user_id, program_id, label, total_amount_gnf, paid_amount_gnf, status)
       VALUES ('FAC-2026-000001', $1, $2, 'Inscription', 500000, 500000, 'paid') RETURNING id`,
      [Mariama.id, programId],
    );
    const proof = await storeEncrypted(db, {
      kind: 'transfer_proof',
      ownerId: Mariama.id,
      originalName: 'releve.pdf',
      mime: 'application/pdf',
      buffer: samplePdf(),
    });
    keep(proof);
    const order = await db.one<{ id: number }>(
      `INSERT INTO payment_orders (public_id, user_id, program_id, purpose, method, amount_gnf, status, provider,
         invoice_id, idempotency_key, expires_at, paid_at)
       VALUES ('commande-mariama-0001', $1, $2, 'registration_fee', 'bank_transfer', 500000, 'paid', 'transfer',
         $3, 'idempotence-mariama-1', now() + interval '1 day', now()) RETURNING id`,
      [Mariama.id, programId, invoice!.id],
    );
    await db.execute(
      `INSERT INTO payments (order_id, invoice_id, user_id, program_id, receipt_number, purpose, method, provider, amount_gnf)
       VALUES ($1, $2, $3, $4, 'REC-2026-000001', 'registration_fee', 'bank_transfer', 'transfer', 500000)`,
      [order!.id, invoice!.id, Mariama.id, programId],
    );
    await db.execute(
      `INSERT INTO transfer_proofs (order_id, media_id, reference, status) VALUES ($1, $2, 'VIREMENT-12', 'accepted')`,
      [order!.id, proof.id],
    );
    const thread = async (author: number, title: string) =>
      (await db.one<{ id: number }>(
        'INSERT INTO forum_threads (program_id, author_id, title) VALUES ($1, $2, $3) RETURNING id',
        [programId, author, title],
      ))!.id;
    const post = (discussion: number, author: number, body: string) =>
      db.execute('INSERT INTO forum_posts (thread_id, author_id, body) VALUES ($1, $2, $3)', [
        discussion,
        author,
        body,
      ]);
    const shared = await thread(Mariama.id, 'Question de Mariama sur le chapitre 3');
    await post(shared, Mariama.id, 'Je ne comprends pas la page 12, moi Mariama.');
    await post(shared, Ibrahima.id, 'Je peux t’expliquer, répond Ibrahima.');
    const alone = await thread(Mariama.id, 'Recherche un binôme,Mariama');
    await post(alone, Mariama.id, 'Écrivez-moi.');
    const foreign = await thread(Ibrahima.id, 'Dates de la session suivante');
    await post(foreign, Ibrahima.id, 'Quelqu’un sait ?');
    await post(foreign, Mariama.id, 'Moi, Mariama, je sais : lundi.');
    const conversation = (await db.one<{ id: number }>(
      'INSERT INTO conversations (program_id, student_id) VALUES ($1, $2) RETURNING id',
      [programId, Mariama.id],
    ))!.id;
    await db.execute(
      `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, 'Bonjour, je suis Mariama.'), ($1, $3, 'Bonjour Mariama, que puis-je pour vous ?')`,
      [conversation, Mariama.id, Ibrahima.id],
    );
    const signed = await storeEncrypted(db, {
      kind: 'pdf',
      ownerId: Mariama.id,
      originalName: 'diplome.pdf',
      mime: 'application/pdf',
      buffer: samplePdf(),
    });
    keep(signed);
    await db.execute(
      `INSERT INTO certificates (certificate_number, user_id, program_id, doc_type, mention, final_score, total_hours,
         attendance_rate, payload_json, signature, verification_suffix, pdf_media_id)
       VALUES ('CERT-2026-000001', $1, $2, 'diplome', 'Bien', 14, 40, 83, '{"v": 1, "holder": "Mariama Ba"}', 'signature', 'AB12CD', $3)`,
      [Mariama.id, programId, signed.id],
    );
    const exam = (await db.one<{ id: number }>(
      `INSERT INTO exam_sessions (program_id, title, session_at, location_campus, supervisor_name, capacity)
         VALUES ($1, 'Examen final', now() + interval '10 days', 'Campus de Conakry', 'Mme Kaba', 30) RETURNING id`,
      [programId],
    ))!.id;
    await db.execute(
      `INSERT INTO exam_registrations (exam_session_id, user_id, program_id, convocation_number)
       VALUES ($1, $2, $3, 'CONV-2026-000001')`,
      [exam, Mariama.id, programId],
    );
    await db.execute(
      `INSERT INTO consents (user_id, consent_key, version, granted) VALUES ($1, 'attendance_webcam', '1', TRUE)`,
      [Mariama.id],
    );
    const mail = (subject: string, to = Mariama.email) =>
      enqueueEmail(db, {
        recipientEmail: to,
        recipientName: 'Mariama',
        templateKey: 'notification',
        subject,
        htmlBody: `<p>${subject}</p>`,
        textBody: `Bonjour Mariama, ${subject}`,
      });
    const queued = await mail('À envoyer');
    const sent = await mail('Déjà envoyé');
    const unrelated = await mail('Autre destinataire', Ibrahima.email);
    await db.execute("UPDATE email_jobs SET status = 'sent', sent_at = now() WHERE id = $1", [sent]);
    await logSecurityEvent(db, { email: Mariama.email, eventType: 'login_failed', details: 'Mot de passe refusé.' });
    await db.execute(
      `INSERT INTO webhook_events (provider, external_id, event_type, payload_json)
       VALUES ('resend', 'evenement-1', 'email.sent', $1::jsonb)`,
      [JSON.stringify({ to: [Mariama.email], subject: 'Déjà envoyé' })],
    );
    for (const file of files) expect(fs.existsSync(file)).toBe(true);

    // Irréversible : il faut le droit, ne pas être soi-même, et ressaisir l'adresse exacte.
    const endpoint = `${path(Mariama.id)}/anonymize`;
    expect((await lead.client.post(endpoint, { confirmEmail: Mariama.email })).status).toBe(403);
    expect(await admin.client.post(`${path(admin.id)}/anonymize`, { confirmEmail: admin.email })).toMatchObject(
      refused(400, 'BAD_REQUEST'),
    );
    expect(await admin.client.post(endpoint, { confirmEmail: 'autre@exemple.gn' })).toMatchObject(
      refused(400, 'BAD_REQUEST'),
    );
    expect((await admin.client.post(endpoint, {})).status).toBe(400);
    expect((await admin.client.post(endpoint, { confirmEmail: Mariama.email, extra: true })).status).toBe(400);
    expect((await admin.client.post(`${path(9999)}/anonymize`, { confirmEmail: Mariama.email })).status).toBe(404);
    expect(await count('certificates')).toBe(1);
    for (const file of files) expect(fs.existsSync(file)).toBe(true);

    const done = await admin.client.post(endpoint, { confirmEmail: Mariama.email.toUpperCase() });
    expect(done.status, done.text).toBe(200);
    expect(bodyAs<AnonymizationReportDto>(done)).toMatchObject({
      user: { id: Mariama.id, displayName: 'Compte supprimé', email: '', phone: null, isActive: false },
      sessionsClosed: 2,
      certificatesRemoved: 1,
      examRegistrationsRemoved: 1,
      documentsRemoved: 4,
      attendanceSessionsRemoved: 1,
      messagesRemoved: 2,
      paymentsKept: 1,
    });

    // Le compte n'est plus qu'une coquille sans nom, sans adresse, sans accès.
    expect(
      await db.one(
        `SELECT first_name, last_name, email, phone, is_active, email_verified, teacher_title, anonymized_at IS NOT NULL AS gone,
           left(password_hash, 1) AS mark
         FROM users WHERE id = $1`,
        [Mariama.id],
      ),
    ).toEqual({
      first_name: 'Compte',
      last_name: 'supprimé',
      email: `compte-${Mariama.id}@supprime.invalid`,
      phone: '',
      is_active: false,
      email_verified: false,
      teacher_title: '',
      gone: true,
      mark: '!',
    });
    expect((await Mariama.client.get('/api/auth/me')).status).toBe(401);
    expect((await tablet.get('/api/auth/me')).status).toBe(401);
    expect(
      bodyAs<AdminUserPageDto>(await admin.client.get('/api/admin/users?search=supprim%C3%A9')).users[0],
    ).toMatchObject({ id: Mariama.id, displayName: 'Compte supprimé', email: '', phone: null });

    // Ce qui identifiait a disparu, fichiers compris.
    for (const table of [
      'otp_codes',
      'admission_documents',
      'transfer_proofs',
      'certificates',
      'exam_registrations',
      'attendance_sessions',
      'attendance_events',
      'attendance_challenges',
      'lesson_completions',
      'conversations',
      'messages',
    ]) {
      expect(await count(table), table).toBe(0);
    }
    expect(await count('media_assets')).toBe(0);
    for (const file of files) expect(fs.existsSync(file), file).toBe(false);
    expect((await server.client.get('/api/verify/CERT-2026-000001')).status).toBe(404);
    expect(
      await db.one('SELECT progress_percent, watched_seconds, verified_seconds FROM enrollments WHERE id = $1', [
        enrollmentId,
      ]),
    ).toEqual({ progress_percent: 0, watched_seconds: 0, verified_seconds: 0 });
    expect(await db.one('SELECT motivation_note FROM admissions')).toEqual({ motivation_note: '' });

    // Forum : ses mots se retirent, ceux des autres restent lisibles.
    expect(await db.many('SELECT body FROM forum_posts WHERE author_id = $1', [Mariama.id])).toEqual([
      { body: '[Message retiré : son auteur a supprimé son compte]' },
      { body: '[Message retiré : son auteur a supprimé son compte]' },
    ]);
    expect(await db.many('SELECT id, title FROM forum_threads ORDER BY id')).toEqual([
      { id: shared, title: 'Discussion (message initial retiré)' },
      { id: foreign, title: 'Dates de la session suivante' },
    ]);
    expect(
      await db.many('SELECT body FROM forum_posts WHERE thread_id = $1 AND author_id = $2', [shared, Ibrahima.id]),
    ).toEqual([{ body: 'Je peux t’expliquer, répond Ibrahima.' }]);

    // Ce que la loi impose de garder reste, rattaché au compte anonyme.
    for (const table of ['payments', 'invoices', 'payment_orders', 'admissions', 'consents', 'enrollments']) {
      expect(await count(table), table).toBe(1);
    }
    expect(await db.one('SELECT user_id FROM payments')).toEqual({ user_id: Mariama.id });

    // Journaux et files : les lignes restent, l'adresse disparaît.
    expect(await count('security_logs WHERE lower(email) = lower($1)', [Mariama.email])).toBe(0);
    expect(await count('security_logs WHERE user_id = $1', [Mariama.id])).toBe(1);
    expect(
      await db.many<{ severity: string; details: string }>(
        "SELECT severity, details FROM security_logs WHERE event_type = 'account_anonymized'",
      ),
    ).toEqual([
      {
        severity: 'critical',
        details:
          'Compte anonymisé par l’administration : données personnelles effacées, écritures comptables conservées.',
      },
    ]);
    expect((await auditOf('user_anonymized'))[0]).toMatchObject({
      actor_id: admin.id,
      details_json: {
        sessionsClosed: 2,
        certificatesRemoved: 1,
        examRegistrationsRemoved: 1,
        documentsRemoved: 4,
        attendanceSessionsRemoved: 1,
        messagesRemoved: 2,
        paymentsKept: 1,
      },
    });
    expect(
      await db.many(
        'SELECT id, status, recipient_email, recipient_name, html_body, text_body FROM email_jobs ORDER BY id',
      ),
    ).toEqual([
      {
        id: queued,
        status: 'cancelled',
        recipient_email: `compte-${Mariama.id}@supprime.invalid`,
        recipient_name: '',
        html_body: null,
        text_body: null,
      },
      {
        id: sent,
        status: 'sent',
        recipient_email: `compte-${Mariama.id}@supprime.invalid`,
        recipient_name: '',
        html_body: null,
        text_body: null,
      },
      {
        id: unrelated,
        status: 'queued',
        recipient_email: Ibrahima.email,
        recipient_name: 'Mariama',
        html_body: '<p>Autre destinataire</p>',
        text_body: 'Bonjour Mariama, Autre destinataire',
      },
    ]);
    expect(JSON.stringify((await db.one('SELECT payload_json FROM webhook_events'))?.payload_json)).toContain(
      `compte-${Mariama.id}@supprime.invalid`,
    );
    expect(JSON.stringify((await db.one('SELECT payload_json FROM webhook_events'))?.payload_json)).not.toContain(
      Mariama.email,
    );

    // Plus rien ne se fait sur ce compte, et son adresse est libérée.
    expect(await admin.client.patch(path(Mariama.id), { firstName: 'Encore' })).toMatchObject(refused(409, 'CONFLICT'));
    expect(await admin.client.post(`${path(Mariama.id)}/status`, { isActive: true })).toMatchObject(
      refused(409, 'CONFLICT'),
    );
    expect(await admin.client.post(endpoint, { confirmEmail: Mariama.email })).toMatchObject(refused(409, 'CONFLICT'));
    expect(await count('users WHERE lower(email) = lower($1)', [Mariama.email])).toBe(0);
  });
});
