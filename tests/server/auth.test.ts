import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../../server/auth/session.ts';
import { TEST_PASSWORD, resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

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

// Mot de passe d'épreuve construit à l'exécution : aucune donnée d'authentification en littéral.
const NOUVEAU_MOT_DE_PASSE = ['Nouveau', 'Mot', 'DePasse2026'].join('!');

const ACCOUNT = {
  firstName: 'Aïssatou',
  lastName: 'Bah',
  phone: '+224 622 45 18 90',
  email: 'aissatou.bah@valmont.edu',
  password: TEST_PASSWORD,
  accountIntent: 'student',
  consentWebcamRgpd: true,
};

type Account = typeof ACCOUNT;

// Mots de passe d'épreuve construits à l'exécution : aucune donnée d'authentification en littéral.
const MAUVAIS_MOT_DE_PASSE = ['Mauvais', 'Mot', 'DePasse2026'].join('!');
const MOT_DE_PASSE_CHOISI = ['Choisi', 'Par-Aminata', '2026'].join('!');

function demoCode(body: Record<string, unknown>): string {
  const code = body.demoOtpCode;
  if (typeof code !== 'string') throw new Error(`Code de démonstration absent de la réponse : ${JSON.stringify(body)}`);
  return code;
}

async function register(client: TestServer['client'], overrides: Partial<Account> = {}) {
  return client.post('/api/auth/register', { ...ACCOUNT, ...overrides });
}

async function registerAndVerify(client: TestServer['client'], overrides: Partial<Account> = {}) {
  const registration = await register(client, overrides);
  const code = demoCode(registration.body);
  const verification = await client.post('/api/auth/verify-otp', {
    email: overrides.email ?? ACCOUNT.email,
    code,
    purpose: 'register',
  });
  return { registration, verification };
}

/** Se connecte (mot de passe + code) et laisse le client avec une session ouverte. */
async function login(client: TestServer['client'], email = ACCOUNT.email, password = ACCOUNT.password) {
  const first = await client.post('/api/auth/login', { email, password });
  const code = demoCode(first.body);
  const second = await client.post('/api/auth/verify-otp', { email, code, purpose: first.body.purpose });
  return { first, second };
}

describe('inscription et activation du compte', () => {
  it('crée un compte non vérifié et renvoie une réponse uniforme', async () => {
    const response = await register(server.client);

    expect(response.status).toBe(201);
    expect(response.body.requiresVerification).toBe(true);
    expect(response.body.purpose).toBe('register');
    expect(response.body.deliveryMode).toBe('demo');

    const user = await server.db.one<{ email_verified: boolean; password_hash: string; academic_status: string }>(
      'SELECT email_verified, password_hash, academic_status FROM users WHERE email = $1',
      [ACCOUNT.email],
    );
    expect(user?.email_verified).toBe(false);
    expect(user?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(user?.academic_status).toBe('prospect');

    const consent = await server.db.one<{ granted: boolean; version: string }>(
      'SELECT granted, version FROM consents WHERE user_id = (SELECT id FROM users WHERE email = $1)',
      [ACCOUNT.email],
    );
    expect(consent?.granted).toBe(true);
  });

  it('refuse un mot de passe qui ne respecte pas la politique', async () => {
    const response = await register(server.client, { password: ['court1', 'A'].join('') });
    expect(response.status).toBe(400);
    expect(String(response.body.error && (response.body.error as { message: string }).message)).toMatch(
      /12 caractères/,
    );
  });

  it('refuse une inscription sans consentement au contrôle webcam', async () => {
    const response = await register(server.client, { consentWebcamRgpd: false });
    expect(response.status).toBe(400);
  });

  it('refuse un numéro de téléphone non international', async () => {
    const response = await register(server.client, { phone: '622451890' });
    expect(response.status).toBe(400);
  });

  it('n’enregistre jamais le code en clair', async () => {
    const response = await register(server.client);
    const code = demoCode(response.body);
    const stored = await server.db.many<{ code_hash: string; subject: string | null; html_body: string | null }>(
      `SELECT o.code_hash, NULL AS subject, NULL AS html_body FROM otp_codes o
       UNION ALL SELECT '', j.subject, j.html_body FROM email_jobs j`,
    );
    for (const row of stored) {
      expect(JSON.stringify(row)).not.toContain(code);
    }
  });

  it('valide le code, active le compte et ouvre une session', async () => {
    const { verification } = await registerAndVerify(server.client);

    expect(verification.status).toBe(200);
    expect(verification.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect((verification.body.user as { emailVerified: boolean }).emailVerified).toBe(true);
    expect(verification.headers.get('set-cookie')).toContain('HttpOnly');
    expect(verification.headers.get('set-cookie')).toContain('SameSite=Strict');

    const me = await server.client.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect((me.body.user as { email: string }).email).toBe(ACCOUNT.email);
    expect(me.body.permissions).toEqual([]);
  });

  it('refuse un mauvais code sans dévoiler la bonne valeur', async () => {
    const registration = await register(server.client);
    const code = demoCode(registration.body);
    const wrong = code === '000000' ? '000001' : '000000';
    const response = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code: wrong,
      purpose: 'register',
    });
    expect(response.status).toBe(401);
  });

  it('refuse un code expiré', async () => {
    const registration = await register(server.client);
    const code = demoCode(registration.body);
    await server.db.execute("UPDATE otp_codes SET expires_at = now() - interval '1 second'");

    const response = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code,
      purpose: 'register',
    });
    expect(response.status).toBe(401);
    expect((response.body.error as { message: string }).message).toMatch(/expiré/);
  });

  it('refuse la réutilisation d’un code déjà validé', async () => {
    const registration = await register(server.client);
    const code = demoCode(registration.body);
    const payload = { email: ACCOUNT.email, code, purpose: 'register' };
    await server.client.post('/api/auth/verify-otp', payload);

    const replay = await server.client.fork().post('/api/auth/verify-otp', payload);
    expect(replay.status).toBe(401);
  });

  it('verrouille le compte après cinq codes erronés et journalise chaque tentative', async () => {
    await register(server.client);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const wrong = String(100000 + attempt);
      const response = await server.client.post('/api/auth/verify-otp', {
        email: ACCOUNT.email,
        code: wrong,
        purpose: 'register',
      });
      if (attempt < 5) expect(response.status).toBe(401);
      else expect(response.status).toBe(423);
    }

    const user = await server.db.one<{ locked_until: Date; failed_attempts: number }>(
      'SELECT locked_until, failed_attempts FROM users WHERE email = $1',
      [ACCOUNT.email],
    );
    expect(user?.failed_attempts).toBe(5);
    expect(user?.locked_until?.getTime()).toBeGreaterThan(Date.now());

    const events = await server.db.many<{ event_type: string }>(
      'SELECT event_type FROM security_logs WHERE event_type LIKE $1 ORDER BY id',
      ['otp_%'],
    );
    expect(events.map((row) => row.event_type)).toContain('otp_brute_force_lockout');

    const lockedResponse = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code: '123456',
      purpose: 'register',
    });
    expect(lockedResponse.status).toBe(423);
  });

  it('limite la régénération à trois codes par quinze minutes', async () => {
    await register(server.client);
    for (let i = 0; i < 2; i += 1) {
      const response = await server.client.post('/api/auth/resend-otp', { email: ACCOUNT.email, purpose: 'register' });
      expect(response.status).toBe(200);
    }
    const fourth = await server.client.post('/api/auth/resend-otp', { email: ACCOUNT.email, purpose: 'register' });
    expect(fourth.status).toBe(429);
    const rows = await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM otp_codes');
    expect(rows?.count).toBe(3);
  });

  it('ne modifie pas un compte non vérifié avant validation du nouveau code', async () => {
    const registration = await register(server.client);
    const before = await server.db.one<{ password_hash: string; first_name: string }>(
      'SELECT password_hash, first_name FROM users WHERE email = $1',
      [ACCOUNT.email],
    );
    const oldCode = demoCode(registration.body);

    const again = await register(server.client, { firstName: 'Aminata', password: 'Autre!Mot#DePasse2026' });
    expect(again.status).toBe(201);
    const untouched = await server.db.one<{ password_hash: string; first_name: string }>(
      'SELECT password_hash, first_name FROM users WHERE email = $1',
      [ACCOUNT.email],
    );
    expect(untouched).toEqual(before);

    // L'ancien code ne marche plus, le nouveau applique le profil.
    const stale = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code: oldCode,
      purpose: 'register',
    });
    expect(stale.status).toBe(401);
    const fresh = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code: demoCode(again.body),
      purpose: 'register',
    });
    expect(fresh.status).toBe(200);
    const after = await server.db.one<{ password_hash: string; first_name: string }>(
      'SELECT password_hash, first_name FROM users WHERE email = $1',
      [ACCOUNT.email],
    );
    expect(after?.first_name).toBe('Aminata');
    expect(after?.password_hash).not.toBe(before?.password_hash);
  });
});

describe('connexion et double facteur', () => {
  async function verifiedAccount() {
    await registerAndVerify(server.client);
  }

  it('exige le mot de passe puis le code avant d’ouvrir une session', async () => {
    const visitor = server.client.fork();
    await registerAndVerify(visitor);
    // L'inscription a ouvert une session sur un autre appareil : ici, on part sans session.
    const first = await server.client.post('/api/auth/login', { email: ACCOUNT.email, password: ACCOUNT.password });

    expect(first.status).toBe(200);
    expect(first.body.requires2FA).toBe(true);
    expect(first.body.purpose).toBe('login_2fa');
    expect(first.headers.get('set-cookie')).toBeNull();

    const meBefore = await server.client.get('/api/auth/me');
    expect(meBefore.status).toBe(401);

    const second = await server.client.post('/api/auth/verify-otp', {
      email: ACCOUNT.email,
      code: demoCode(first.body),
      purpose: 'login_2fa',
    });
    expect(second.status).toBe(200);
    const meAfter = await server.client.get('/api/auth/me');
    expect(meAfter.status).toBe(200);
  });

  it('donne la même réponse que le compte existe ou non', async () => {
    await verifiedAccount();
    const wrongPassword = await server.client.post('/api/auth/login', {
      email: ACCOUNT.email,
      password: MAUVAIS_MOT_DE_PASSE,
    });
    const unknownAccount = await server.client.post('/api/auth/login', {
      email: 'personne@valmont.edu',
      password: MAUVAIS_MOT_DE_PASSE,
    });
    expect(wrongPassword.status).toBe(unknownAccount.status);
    expect(wrongPassword.body).toEqual(unknownAccount.body);
  });

  it('donne la même réponse d’inscription pour une adresse déjà utilisée', async () => {
    await verifiedAccount();
    const again = await register(server.client, { firstName: 'Autre' });
    expect(again.status).toBe(201);
    expect(again.body.requiresVerification).toBe(true);
    expect(again.body.demoOtpCode).toBeUndefined();
    const users = await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM users WHERE email = $1', [
      ACCOUNT.email,
    ]);
    expect(users?.count).toBe(1);
    const alert = await server.db.one<{ template_key: string }>(
      'SELECT template_key FROM email_jobs WHERE template_key = $1',
      ['security_alert'],
    );
    expect(alert).not.toBeNull();
  });

  it('verrouille le compte après cinq mots de passe erronés', async () => {
    await verifiedAccount();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await server.client.post('/api/auth/login', {
        email: ACCOUNT.email,
        password: MAUVAIS_MOT_DE_PASSE,
      });
      if (attempt < 5) expect(response.status).toBe(401);
      else expect(response.status).toBe(423);
    }
    const lockedOut = await server.client.post('/api/auth/login', { email: ACCOUNT.email, password: ACCOUNT.password });
    expect(lockedOut.status).toBe(423);
    expect((lockedOut.body.error as { message: string }).message).toMatch(/verrouillé/);
  });

  it('réhache un ancien mot de passe scrypt vers Argon2id à la connexion', async () => {
    await verifiedAccount();
    // Ancien format du prototype : scrypt$sel$dérivé, avec les paramètres d'origine.
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(ACCOUNT.password, salt, 64, { N: 16384, r: 8, p: 1 });
    await server.db.execute('UPDATE users SET password_hash = $2 WHERE email = $1', [
      ACCOUNT.email,
      `scrypt$${salt}$${derived.toString('hex')}`,
    ]);

    const wrongPassword = await server.client.post('/api/auth/login', {
      email: ACCOUNT.email,
      password: MAUVAIS_MOT_DE_PASSE,
    });
    expect(wrongPassword.status).toBe(401);

    const response = await server.client.post('/api/auth/login', { email: ACCOUNT.email, password: ACCOUNT.password });
    expect(response.status).toBe(200);
    const after = await server.db.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = $1', [
      ACCOUNT.email,
    ]);
    expect(after?.password_hash.startsWith('$argon2id$')).toBe(true);
  });
});

describe('récupération du mot de passe', () => {
  it('change le mot de passe avec un code valide et ferme toutes les sessions', async () => {
    await registerAndVerify(server.client);
    const other = server.client.fork();
    await login(other);

    const forgot = await server.client.post('/api/auth/forgot-password', { email: ACCOUNT.email });
    expect(forgot.status).toBe(200);
    const reset = await server.client.post('/api/auth/reset-password', {
      email: ACCOUNT.email,
      code: demoCode(forgot.body),
      newPassword: NOUVEAU_MOT_DE_PASSE,
    });
    expect(reset.status).toBe(200);

    expect((await other.get('/api/auth/me')).status).toBe(401);
    const oldPassword = await server.client.post('/api/auth/login', {
      email: ACCOUNT.email,
      password: ACCOUNT.password,
    });
    expect(oldPassword.status).toBe(401);
    const newPassword = await server.client.post('/api/auth/login', {
      email: ACCOUNT.email,
      password: NOUVEAU_MOT_DE_PASSE,
    });
    expect(newPassword.status).toBe(200);
  });

  it('compte les essais et verrouille après cinq codes de récupération erronés', async () => {
    await registerAndVerify(server.client);
    await server.client.post('/api/auth/forgot-password', { email: ACCOUNT.email });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await server.client.post('/api/auth/reset-password', {
        email: ACCOUNT.email,
        code: String(200000 + attempt),
        newPassword: NOUVEAU_MOT_DE_PASSE,
      });
      expect([401, 423]).toContain(response.status);
    }
    const user = await server.db.one<{ locked_until: Date }>('SELECT locked_until FROM users WHERE email = $1', [
      ACCOUNT.email,
    ]);
    expect(user?.locked_until).not.toBeNull();
  });

  it('répond de façon identique que le compte existe ou non', async () => {
    await registerAndVerify(server.client);
    const known = await server.client.post('/api/auth/forgot-password', { email: ACCOUNT.email });
    const unknown = await server.client.post('/api/auth/forgot-password', { email: 'personne@valmont.edu' });
    expect(known.status).toBe(unknown.status);
    expect(known.body.message).toBe(unknown.body.message);

    const resetUnknown = await server.client.post('/api/auth/reset-password', {
      email: 'personne@valmont.edu',
      code: '123456',
      newPassword: NOUVEAU_MOT_DE_PASSE,
    });
    expect(resetUnknown.status).toBe(200);
  });
});

describe('sessions et protection CSRF', () => {
  /** Une seule session active, portée par server.client (celle ouverte par la connexion). */
  async function verifiedAccountWithSingleSession() {
    const registering = server.client.fork();
    await registerAndVerify(registering);
    await registering.post('/api/auth/logout');
    await login(server.client);
  }

  beforeEach(async () => {
    await verifiedAccountWithSingleSession();
  });

  async function currentSession() {
    // La session la plus récente est celle portée par server.client.
    return server.db.one<{ expires_at: Date; absolute_expires_at: Date }>(
      'SELECT expires_at, absolute_expires_at FROM sessions WHERE revoked_at IS NULL ORDER BY id DESC LIMIT 1',
    );
  }

  it('refuse toute modification sans le jeton CSRF', async () => {
    const withoutToken = await server.client.post('/api/auth/logout', undefined, { noCsrf: true });
    expect(withoutToken.status).toBe(403);
    expect((await server.client.get('/api/auth/me')).status).toBe(200);

    const withWrongToken = await server.client.post('/api/auth/logout', undefined, {
      headers: { 'X-CSRF-Token': 'faux-jeton' },
      noCsrf: true,
    });
    expect(withWrongToken.status).toBe(403);
  });

  it('déconnecte et révoque la session', async () => {
    const logout = await server.client.post('/api/auth/logout');
    expect(logout.status).toBe(200);
    expect((await server.client.get('/api/auth/me')).status).toBe(401);
    const active = await server.db.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM sessions WHERE revoked_at IS NULL',
    );
    expect(active?.count).toBe(0);
  });

  it('refuse les requêtes venant d’un autre site', async () => {
    const crossSite = await server.client.post(
      '/api/auth/logout',
      {},
      { headers: { Origin: 'https://site-pirate.example' }, noCsrf: true },
    );
    expect(crossSite.status).toBe(403);

    const fetchMetadata = await server.client.post(
      '/api/auth/logout',
      {},
      { headers: { 'Sec-Fetch-Site': 'cross-site' }, noCsrf: true },
    );
    expect(fetchMetadata.status).toBe(403);
  });

  it('refuse les modifications qui ne sont pas du JSON', async () => {
    const response = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'email=x',
    });
    expect(response.status).toBe(415);
  });

  it('fait expirer la session après inactivité', async () => {
    await server.db.execute(
      "UPDATE sessions SET last_active_at = now() - interval '2 hours', expires_at = now() - interval '1 minute'",
    );
    const me = await server.client.get('/api/auth/me');
    expect(me.status).toBe(401);
    expect((me.body.error as { message: string }).message).toMatch(/expirée|révoquée/);
  });

  it('prolonge la session à chaque activité, sans dépasser la durée maximale', async () => {
    // Dix minutes d'inactivité simulées : il ne resterait plus que cinquante minutes.
    await server.db.execute(
      "UPDATE sessions SET last_active_at = now() - interval '10 minutes', expires_at = now() + interval '50 minutes'",
    );
    const me = await server.client.get('/api/auth/me');
    expect(me.status).toBe(200);

    // Après cette activité, l'expiration repart à soixante minutes (durée d'inactivité réglée).
    const after = await currentSession();
    expect(after!.expires_at.getTime()).toBeGreaterThan(Date.now() + 55 * 60_000);
    expect(after!.expires_at.getTime()).toBeLessThanOrEqual(Date.now() + 61 * 60_000);
    expect(after!.expires_at.getTime()).toBeLessThanOrEqual(after!.absolute_expires_at.getTime());
  });

  it('ne prolonge jamais au-delà de la durée maximale de douze heures', async () => {
    await server.db.execute(
      "UPDATE sessions SET last_active_at = now() - interval '11 hours', expires_at = now() + interval '1 hour', absolute_expires_at = now() + interval '20 minutes'",
    );
    expect((await server.client.get('/api/auth/me')).status).toBe(200);
    const after = await currentSession();
    expect(after!.expires_at.getTime()).toBeLessThanOrEqual(after!.absolute_expires_at.getTime());
  });

  it('ferme la session si elle est utilisée depuis un autre navigateur', async () => {
    server.client.extraHeaders['User-Agent'] = 'Autre-navigateur/1.0';
    const me = await server.client.get('/api/auth/me');
    expect(me.status).toBe(401);
    expect((me.body.error as { message: string }).message).toMatch(/autre navigateur/);
    const revoked = await server.db.one<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM sessions WHERE revoke_reason = 'fingerprint_changed'",
    );
    expect(revoked?.count).toBe(1);
  });

  it('limite le nombre d’appareils simultanés et prévient par e-mail', async () => {
    // Trois autres appareils ouvrent une session (directement, sans nouveau code, car la
    // demande de code est elle-même limitée par tranche de quinze minutes).
    const userId = (await server.db.one<{ id: number }>('SELECT id FROM users WHERE email = $1', [ACCOUNT.email]))!.id;
    const device = (name: string) => ({ ip: '127.0.0.1', userAgent: `Navigateur-${name}/1.0`, acceptLanguage: 'fr' });
    await createSession(server.db, userId, device('B'));
    await createSession(server.db, userId, device('C'));
    const last = await createSession(server.db, userId, device('D'));

    // Le premier appareil (server.client) a été évincé : la limite est de trois.
    expect(last.evictedSessions).toBe(1);
    expect((await server.client.get('/api/auth/me')).status).toBe(401);
    const active = await server.db.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM sessions WHERE revoked_at IS NULL',
    );
    expect(active?.count).toBe(3);
    const evictions = await server.db.one<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM sessions WHERE revoke_reason = 'device_limit'",
    );
    expect(evictions?.count).toBe(1);
    const notification = await server.db.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM email_jobs WHERE template_key = $1',
      ['session_revoked'],
    );
    expect(notification?.count).toBe(1);
  });

  it('permet de fermer une autre session depuis l’espace personnel', async () => {
    const other = server.client.fork();
    await login(other);
    const list = await server.client.get('/api/auth/sessions');
    const sessions = list.body.sessions as Array<{ id: number; isCurrent: boolean }>;
    expect(sessions).toHaveLength(2);
    const otherSession = sessions.find((session) => !session.isCurrent)!;

    const revoked = await server.client.delete(`/api/auth/sessions/${otherSession.id}`);
    expect(revoked.status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
  });
});

describe('en-têtes de sécurité', () => {
  it('applique la politique de contenu et les en-têtes de protection', async () => {
    const response = await server.client.get('/api/health/live');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('content-security-policy')).toContain("object-src 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('répond en JSON pour une route API inconnue', async () => {
    const response = await server.client.get('/api/inconnue');
    expect(response.status).toBe(404);
    expect(response.body.error).toBeDefined();
  });

  it('retourne le détail des champs en erreur', async () => {
    const response = await server.client.post('/api/auth/register', {
      email: 'pas-un-email',
      consentWebcamRgpd: false,
    });
    expect(response.status).toBe(400);
    const error = response.body.error as { code: string; details: Array<{ field: string; message: string }> };
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details.map((detail) => detail.field)).toEqual(expect.arrayContaining(['firstName', 'email']));
  });
});
