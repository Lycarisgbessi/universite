import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enqueueEmail, processEmailQueue, type EmailQueueContext } from '../../server/email/queue.ts';
import { signWebhook } from '../../server/lib/webhooks.ts';
import { resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

const SECRET = 'test-webhook-secret-0123456789abcdef';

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

/** Envoie une notification signée au point d'entrée, comme le ferait Resend. */
async function notify(payload: unknown, options: { secret?: string; tamper?: boolean; raw?: string } = {}) {
  const body = options.raw ?? JSON.stringify(payload);
  const headers = signWebhook(body, options.secret ?? SECRET);
  return server.client.post('/api/webhooks/resend', undefined, {
    raw: options.tamper ? `${body} ` : body,
    headers: {
      'Content-Type': 'application/json',
      'svix-id': headers.id,
      'svix-timestamp': headers.timestamp,
      'svix-signature': headers.signature,
    },
    noCsrf: true,
  });
}

describe('notifications Resend', () => {
  it('retire une adresse après un rebond définitif', async () => {
    const response = await notify({
      type: 'email.bounced',
      data: { event_id: 'evt_bounce_1', email: 'Adresses.Invalide@Exemple.gn', bounce: { type: 'Permanent' } },
    });
    expect(response.status).toBe(200);
    expect(response.body.duplicate).toBeUndefined();

    const suppressed = await server.db.one<{ reason: string }>(
      'SELECT reason FROM email_suppressions WHERE email = $1',
      ['adresses.invalide@exemple.gn'],
    );
    expect(suppressed?.reason).toMatch(/Rebond définitif/);

    // Plus aucun message ne part vers cette adresse.
    await enqueueEmail(server.db, {
      recipientEmail: 'adresses.invalide@exemple.gn',
      templateKey: 'welcome',
      subject: 'Bienvenue',
      htmlBody: '<p>Bienvenue</p>',
      textBody: 'Bienvenue',
    });
    const job = await server.db.one<{ status: string }>('SELECT status FROM email_jobs');
    expect(job?.status).toBe('suppressed');
  });

  it('retire une adresse après une plainte pour spam, mais pas après un rebond temporaire', async () => {
    expect(
      (await notify({ type: 'email.complained', data: { event_id: 'evt_spam', email: 'spam@exemple.gn' } })).status,
    ).toBe(200);
    expect(
      (
        await notify({
          type: 'email.bounced',
          data: { event_id: 'evt_soft', email: 'boite-pleine@exemple.gn', bounce: { type: 'Transient' } },
        })
      ).status,
    ).toBe(200);

    const rows = await server.db.many<{ email: string }>('SELECT email FROM email_suppressions');
    expect(rows.map((row) => row.email)).toEqual(['spam@exemple.gn']);
  });

  it('ignore les autres événements et ne traite qu’une fois une notification répétée', async () => {
    const event = { type: 'email.delivered', data: { event_id: 'evt_delivered', email: 'lu@exemple.gn' } };
    expect((await notify(event)).status).toBe(200);
    expect(await server.db.one('SELECT 1 FROM email_suppressions', [])).toBeNull();

    const bounce = { type: 'email.bounced', data: { event_id: 'evt_twice', email: 'x@exemple.gn' } };
    expect((await notify(bounce)).body.duplicate).toBeUndefined();
    const again = await notify(bounce);
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    const count = await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM webhook_events');
    expect(count?.count).toBe(2);
  });

  it('refuse une signature invalide ou un corps modifié', async () => {
    const event = { type: 'email.complained', data: { event_id: 'evt_forged', email: 'volontaire@exemple.gn' } };
    expect((await notify(event, { secret: 'secret-faux-0123456789abcdef' })).status).toBe(401);
    expect((await notify(event, { tamper: true })).status).toBe(401);
    expect((await notify(event)).status).toBe(200);
    expect(await server.db.one('SELECT 1 FROM webhook_events', [])).not.toBeNull();
  });

  it('refuse un corps illisible', async () => {
    const response = await notify(null, { raw: '{invalide' });
    expect(response.status).toBe(400);
  });
});

describe('file d’envoi des e-mails', () => {
  const context = (): EmailQueueContext => ({ db: server.db, fromEmail: 'Université Valmont <test@exemple.gn>' });

  it('livre dans la boîte d’essai en mode démonstration, puis conserve le message', async () => {
    await enqueueEmail(server.db, {
      recipientEmail: 'etudiant@exemple.gn',
      templateKey: 'welcome',
      subject: 'Bienvenue',
      htmlBody: '<p>Bienvenue</p>',
      textBody: 'Bienvenue',
    });
    expect(await processEmailQueue(context())).toBe(1);
    expect(await processEmailQueue(context())).toBe(0);

    const job = await server.db.one<{ status: string; attempts: number; provider_id: string }>(
      'SELECT status, attempts, provider_id FROM email_jobs',
    );
    expect(job).toMatchObject({ status: 'sent', attempts: 1, provider_id: 'demo-inbox' });
  });

  it('remet en file un message resté bloqué en cours d’envoi', async () => {
    await server.db.execute(
      `INSERT INTO email_jobs (recipient_email, template_key, subject, html_body, status, claimed_at)
       VALUES ('bloque@exemple.gn', 'welcome', 'Sujet', '<p>Texte</p>', 'sending', now() - interval '30 minutes')`,
    );
    await processEmailQueue(context());
    const job = await server.db.one<{ status: string }>('SELECT status FROM email_jobs');
    expect(job?.status).toBe('sent');
  });
});
