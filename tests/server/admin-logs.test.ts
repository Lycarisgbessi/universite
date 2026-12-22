import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AuditLogPageDto,
  EmailJobPageDto,
  EmailRetryOutcomeDto,
  SecurityLogPageDto,
} from '../../shared/api/admin.ts';
import { processEmailQueue } from '../../server/email/queue.ts';
import { enqueueEmail } from '../../server/email/queue.ts';
import { createUser, sessionFor, type UserOverrides } from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';
import { logAudit } from '../../server/services/audit-log.ts';
import { logSecurityEvent } from '../../server/services/security-log.ts';

/**
 * Journaux du back-office : ce qui s'est passé, qui l'a fait, et ce que la file d'envoi
 * a fait de chaque message. Lecture pour qui a le droit, relance pour un envoi manqué.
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

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}) {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

const refused = (status: number, code: string): Record<string, unknown> => ({
  status,
  body: { error: { code } },
});

describe('journal des actions d’administration', () => {
  it('se lit à qui a le droit, se filtre, se pagine, et nomme même les comptes anonymisés', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const reader = await member('student');
    const leadAnonymized = await member('teacher', { firstName: 'Effacé', lastName: 'Maintenant' });

    // Trois actions, d'auteurs différents, sur des cibles différentes.
    await logAudit(server.db, {
      actorId: admin.id,
      action: 'user_created_by_staff',
      targetType: 'user',
      targetId: String(lead.id),
      details: { role: 'pedagogical_lead' },
      ip: '127.0.0.1',
    });
    await logAudit(server.db, {
      actorId: lead.id,
      action: 'exam_session_created',
      targetType: 'exam_session',
      targetId: '7',
      details: { title: 'Examen final' },
      ip: '10.0.0.2',
    });
    await logAudit(server.db, {
      actorId: leadAnonymized.id,
      action: 'program_updated',
      targetType: 'program',
      targetId: '3',
      details: {},
      ip: '10.0.0.3',
    });
    await server.db.execute('UPDATE users SET anonymized_at = now() WHERE id = $1', [leadAnonymized.id]);

    // Sans le droit de lecture : rien, même à un autre cadre.
    expect((await teacher.client.get('/api/admin/audit-logs')).status).toBe(403);
    expect((await reader.client.get('/api/admin/audit-logs')).status).toBe(403);
    expect((await server.client.get('/api/admin/audit-logs')).status).toBe(401);

    const page = async (query = '', client = admin.client) =>
      bodyAs<AuditLogPageDto>(await client.get(`/api/admin/audit-logs${query}`));
    const all = await page();
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20 });
    // Du plus récent au plus ancien.
    expect(all.entries.map((entry) => entry.action)).toEqual([
      'program_updated',
      'exam_session_created',
      'user_created_by_staff',
    ]);
    expect(all.entries[0]).toMatchObject({
      actor: { id: leadAnonymized.id, name: 'Compte supprimé' },
      targetType: 'program',
      targetId: '3',
      details: {},
      ip: '10.0.0.3',
    });
    expect(all.entries[2]).toMatchObject({
      actor: { id: admin.id, name: expect.stringContaining('Nom-') },
      details: { role: 'pedagogical_lead' },
      targetId: String(lead.id),
    });

    expect((await page('?action=exam_session_created')).entries.map((entry) => entry.actor?.id)).toEqual([lead.id]);
    expect(await page('?action=user_created')).toMatchObject({ total: 1 });
    expect((await page(`?actorId=${lead.id}`)).total).toBe(1);
    expect((await page('?targetType=user')).total).toBe(1);
    expect((await page('?targetType=user&targetId=9999')).total).toBe(0);
    expect((await page('?search=session')).total).toBe(1);
    const since = new Date(Date.now() + 60_000).toISOString();
    expect(await page(`?since=${encodeURIComponent(since)}`)).toMatchObject({ total: 0 });
    const until = new Date(Date.now() - 60_000).toISOString();
    expect(await page(`?until=${encodeURIComponent(until)}`)).toMatchObject({ total: 0 });
    const paged = await page('?limit=2&page=2');
    expect(paged).toMatchObject({ total: 3, page: 2, limit: 2 });
    expect(paged.entries).toHaveLength(1);

    // Filtres mal formés.
    for (const query of ['?limit=0', '?since=demain', '?actorId=abc']) {
      expect((await admin.client.get(`/api/admin/audit-logs${query}`)).status, query).toBe(400);
    }
  });
});

describe('journal de sécurité', () => {
  it('se lit à qui a le droit, se filtre par événement, gravité et compte', async () => {
    const admin = await member('admin');
    const lead = await member('pedagogical_lead');
    const finance = await member('finance');
    const Mariama = await member('student', { firstName: 'Mariama', lastName: 'Ba' });

    await logSecurityEvent(server.db, {
      userId: Mariama.id,
      eventType: 'login_failed',
      severity: 'warning',
      ip: '127.0.0.1',
      userAgent: 'Navigateur/1.0',
      details: 'Mot de passe refusé.',
    });
    await logSecurityEvent(server.db, {
      email: 'inconnu@exemple.gn',
      eventType: 'register_attempt_unknown',
      ip: '127.0.0.1',
      details: 'Adresse sans compte.',
    });
    await logSecurityEvent(server.db, {
      userId: Mariama.id,
      eventType: 'role_changed_by_staff',
      severity: 'warning',
      ip: '127.0.0.1',
      userAgent: 'Navigateur/1.0',
      details: 'Rôle passé de « Étudiant » à « Auditeur ».',
    });

    expect((await lead.client.get('/api/admin/security-logs')).status).toBe(403);
    expect((await finance.client.get('/api/admin/security-logs')).status).toBe(403);
    expect((await server.client.get('/api/admin/security-logs')).status).toBe(401);

    const page = async (query = '') =>
      bodyAs<SecurityLogPageDto>(await admin.client.get(`/api/admin/security-logs${query}`));
    const all = await page();
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20 });
    expect(all.entries[0]).toMatchObject({
      user: { id: Mariama.id, name: 'Mariama Ba' },
      eventType: 'role_changed_by_staff',
      severity: 'warning',
      ip: '127.0.0.1',
      device: 'Navigateur/1.0',
      details: 'Rôle passé de « Étudiant » à « Auditeur ».',
    });
    expect(all.entries[1]).toMatchObject({
      user: null,
      email: 'inconnu@exemple.gn',
      severity: 'info',
      device: '',
    });

    expect((await page('?eventType=login_failed')).total).toBe(1);
    expect((await page('?severity=warning')).total).toBe(2);
    expect((await page(`?userId=${Mariama.id}`)).total).toBe(2);
    expect((await page('?search=mot-de-passe')).total).toBe(0);
    expect((await page('?search=mot%20de%20passe')).total).toBe(1);
    expect((await page('?search=inconnu@exemple.gn')).total).toBe(1);
    expect((await page('?limit=1&page=3')).entries).toHaveLength(1);
    for (const query of ['?severity=grave', '?userId=abc', '?since=hier']) {
      expect((await admin.client.get(`/api/admin/security-logs${query}`)).status, query).toBe(400);
    }
  });
});

describe('file d’envoi des e-mails', () => {
  it('se lit à qui a le droit, montre chaque état, retire le corps des messages à code, et relance un envoi manqué', async () => {
    const admin = await member('admin');
    const finance = await member('finance');
    const mail = async (input: {
      recipientEmail: string;
      templateKey: 'login_2fa' | 'notification' | 'payment_receipt';
      subject: string;
      secret?: boolean;
    }) =>
      enqueueEmail(server.db, {
        recipientEmail: input.recipientEmail,
        recipientName: 'Mariama',
        templateKey: input.templateKey,
        subject: input.subject,
        htmlBody: `<p>${input.subject} — code 123456</p>`,
        textBody: `Bonjour Mariama, ${input.subject}. Votre code : 123456`,
        secret: input.secret,
      });

    const code = await mail({ recipientEmail: 'a@exemple.gn', templateKey: 'login_2fa', subject: 'Votre code' });
    const queued = await mail({ recipientEmail: 'b@exemple.gn', templateKey: 'notification', subject: 'À lire' });
    const broken = await mail({ recipientEmail: 'c@exemple.gn', templateKey: 'notification', subject: 'En échec' });
    const done = await mail({ recipientEmail: 'd@exemple.gn', templateKey: 'payment_receipt', subject: 'Reçu' });
    await server.db.execute(
      `UPDATE email_jobs SET status = 'failed', attempts = 5, error = 'RESEND_API_KEY absent : envoi réel impossible.'
       WHERE id = $1`,
      [broken],
    );
    await server.db.execute(`UPDATE email_jobs SET status = 'sent', sent_at = now() WHERE id = $1`, [done]);

    expect((await finance.client.get('/api/admin/email-jobs')).status).toBe(403);
    expect((await server.client.get('/api/admin/email-jobs')).status).toBe(401);

    const page = async (query = '') => bodyAs<EmailJobPageDto>(await admin.client.get(`/api/admin/email-jobs${query}`));
    const all = await page();
    expect(all).toMatchObject({ total: 4, page: 1, limit: 20 });
    expect(all.jobs.map((job) => job.id)).toEqual([done, broken, queued, code]);
    const byId = new Map(all.jobs.map((job) => [job.id, job]));
    expect(byId.get(code)).toMatchObject({
      status: 'queued',
      templateKey: 'login_2fa',
      recipientEmail: 'a@exemple.gn',
      attempts: 0,
      maxAttempts: 5,
      nextAttemptAt: expect.any(String),
      sentAt: null,
      error: null,
    });
    // Le corps d'un message à code n'est jamais rendu tel quel.
    expect(byId.get(code)?.textBody).toBeNull();
    // Celui d'un message ordinaire, oui.
    expect(byId.get(queued)?.textBody).toContain('Bonjour Mariama, À lire');
    expect(byId.get(broken)).toMatchObject({
      status: 'failed',
      attempts: 5,
      error: expect.stringContaining('RESEND_API_KEY'),
    });
    expect(byId.get(done)).toMatchObject({ status: 'sent', sentAt: expect.any(String) });

    expect((await page('?status=failed')).jobs.map((job) => job.id)).toEqual([broken]);
    expect((await page('?templateKey=notification')).total).toBe(2);
    expect((await page('?recipient=b@exemple.gn')).total).toBe(1);
    expect((await page('?limit=2&page=2')).jobs).toHaveLength(2);
    for (const query of ['?status=perdu', '?limit=0']) {
      expect((await admin.client.get(`/api/admin/email-jobs${query}`)).status, query).toBe(400);
    }

    // Relance : réservée aux messages échoués ou annulés.
    const retry = async (jobId: number) => admin.client.post(`/api/admin/email-jobs/${jobId}/retry`, {});
    expect((await finance.client.post(`/api/admin/email-jobs/${broken}/retry`, {})).status).toBe(403);
    expect((await admin.client.post('/api/admin/email-jobs/9999/retry', {})).status).toBe(404);
    expect((await admin.client.post('/api/admin/email-jobs/abc/retry', {})).status).toBe(400);
    expect(await retry(done)).toMatchObject(refused(409, 'CONFLICT'));
    expect(await retry(queued)).toMatchObject(refused(409, 'CONFLICT'));

    const relaunched = bodyAs<EmailRetryOutcomeDto>(await retry(broken));
    expect(relaunched.requeued).toBe(true);
    expect(relaunched.job).toMatchObject({ id: broken, status: 'queued', attempts: 0, error: null });
    expect(
      await server.db.many(
        "SELECT actor_id, target_id, details_json FROM audit_logs WHERE action = 'email_job_retried'",
      ),
    ).toEqual([
      {
        actor_id: admin.id,
        target_id: String(broken),
        details_json: { previousStatus: 'failed', previousError: expect.stringContaining('RESEND_API_KEY') },
      },
    ]);

    // La file repart : tout ce qui attendait part, en mode démonstration chaque message est livré.
    const processed = await processEmailQueue({
      db: server.db,
      fromEmail: 'essai@exemple.gn',
    });
    expect(processed).toBeGreaterThanOrEqual(3);
    const after = (await page('?status=sent')).jobs;
    expect(after.map((job) => job.id).sort()).toEqual([code, queued, broken, done].sort());
    expect(after.find((job) => job.id === broken)).toMatchObject({ status: 'sent', attempts: 1 });
    // Le message à code ne livre jamais son corps, même envoyé ; un message ordinaire, si.
    expect(after.find((job) => job.id === code)?.textBody).toBeNull();
    expect(after.find((job) => job.id === done)?.textBody).not.toBeNull();
    // Plus rien à relancer.
    expect(await retry(broken)).toMatchObject(refused(409, 'CONFLICT'));
  });
});
