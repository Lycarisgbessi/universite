import { waitUntil } from '@vercel/functions';
import { config, isDemo, isVercel } from '../config.ts';
import { decryptText, encryptText, isEncryptedText } from '../crypto/boxes.ts';
import { getSecrets } from '../crypto/secrets.ts';
import type { Db } from '../db/client.ts';
import { logger } from '../logger.ts';
import { sendWithResend } from './provider.ts';
import { SECRET_TEMPLATES, type EmailTemplateKey } from './templates.ts';

export interface EmailJobInput {
  recipientEmail: string;
  recipientName?: string;
  templateKey: EmailTemplateKey;
  subject: string;
  htmlBody: string;
  textBody: string;
  /** Vrai si le message transporte un secret (code de vérification). */
  secret?: boolean;
  sendAt?: Date;
}

const BACKOFF_MINUTES = [1, 5, 15, 60, 180];
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 20;
/** Au-delà, un message resté « en cours d'envoi » vient d'un processus arrêté : on le remet en file. */
const STUCK_AFTER_MINUTES = 15;

interface EmailJobRow {
  id: number;
  recipient_email: string;
  recipient_name: string;
  template_key: EmailTemplateKey;
  subject: string;
  html_body: string | null;
  text_body: string | null;
  attempts: number;
  status: string;
  sent_at: Date | null;
  created_at: Date;
}

export interface EmailQueueContext {
  db: Db;
  resendApiKey?: string;
  fromEmail: string;
}

export interface DemoInboxMessage {
  id: number;
  recipientEmail: string;
  recipientName: string;
  templateKey: EmailTemplateKey;
  subject: string;
  htmlBody: string;
  textBody: string;
  status: string;
  createdAt: string;
}

function carriesSecret(templateKey: EmailTemplateKey, flaggedSecret: boolean | undefined): boolean {
  return flaggedSecret === true || SECRET_TEMPLATES.has(templateKey);
}

/** Déchiffre un corps de message stocké dans la file. */
export function decodeEmailBody(body: string | null): string {
  if (body === null || body === '') return '';
  if (isEncryptedText(body)) return decryptText(body, getSecrets().dataEncryptionKey);
  return body;
}

/** Ajoute un message à la file d'envoi. Renvoie l'identifiant du message. */
export async function enqueueEmail(db: Db, input: EmailJobInput): Promise<number> {
  const secret = carriesSecret(input.templateKey, input.secret);
  const key = getSecrets().dataEncryptionKey;
  const suppressed = await db.one<{ reason: string }>('SELECT reason FROM email_suppressions WHERE email = $1', [
    input.recipientEmail,
  ]);

  const row = await db.one<{ id: number }>(
    `INSERT INTO email_jobs
       (recipient_email, recipient_name, template_key, subject, html_body, text_body, status, next_attempt_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      input.recipientEmail,
      input.recipientName ?? '',
      input.templateKey,
      input.subject,
      secret ? encryptText(input.htmlBody, key) : input.htmlBody,
      secret ? encryptText(input.textBody, key) : input.textBody,
      suppressed ? 'suppressed' : 'queued',
      input.sendAt ?? new Date(),
    ],
  );
  kickEmailWorker();
  return row?.id ?? 0;
}

let workerContext: EmailQueueContext | null = null;
let kickScheduled = false;

/** Branche le worker d'envoi : chaque nouveau message déclenche aussitôt un passage dans la file. */
export function configureEmailWorker(context: EmailQueueContext): void {
  workerContext = context;
}

export function kickEmailWorker(): void {
  if (!workerContext || kickScheduled) return;
  kickScheduled = true;
  const context = workerContext;
  if (isVercel) {
    // Instance serverless : le processus peut s'arrêter dès la réponse rendue, waitUntil
    // prolonge sa vie le temps du passage dans la file. La promesse transmise ne rejette
    // jamais et waitUntil ne doit pas lever : tout est entouré.
    try {
      waitUntil(
        processEmailQueue(context)
          .catch((error) => {
            logger.error({ err: error }, 'Erreur du worker d’e-mails');
          })
          .finally(() => {
            kickScheduled = false;
          }),
      );
    } catch (error) {
      kickScheduled = false;
      logger.error({ err: error }, 'Attente d’arrière-plan indisponible : envoi reporté au cron');
    }
    return;
  }
  setTimeout(() => {
    kickScheduled = false;
    processEmailQueue(context).catch((error) => {
      logger.error({ err: error }, 'Erreur du worker d’e-mails');
    });
  }, 150).unref();
}

type SendOutcome = 'sent' | 'retry' | 'failed';

interface SendResult {
  outcome: SendOutcome;
  providerId: string | null;
  error: string | null;
}

async function attemptDelivery(
  ctx: EmailQueueContext,
  job: EmailJobRow,
  html: string,
  text: string,
): Promise<SendResult> {
  if (isDemo) {
    // Mode démonstration : le message est « livré » dans la boîte d'essai.
    return { outcome: 'sent', providerId: 'demo-inbox', error: null };
  }
  if (!ctx.resendApiKey) {
    // Réessayer ne changerait rien tant que la clé manque : échec immédiat plutôt que
    // cinq tentatives à vide.
    return {
      outcome: 'failed',
      providerId: null,
      error: 'RESEND_API_KEY absente : envoi réel impossible. Configurez la clé pour activer les e-mails.',
    };
  }
  const result = await sendWithResend({
    apiKey: ctx.resendApiKey,
    from: ctx.fromEmail,
    to: job.recipient_email,
    subject: job.subject,
    html,
    text,
    idempotencyKey: `valmont-email-${job.id}`,
  });
  if (result.ok) return { outcome: 'sent', providerId: result.providerId ?? null, error: null };
  if (result.permanent || job.attempts + 1 >= MAX_ATTEMPTS) {
    return { outcome: 'failed', providerId: null, error: result.error ?? 'Envoi refusé par le prestataire.' };
  }
  return { outcome: 'retry', providerId: null, error: result.error ?? 'Envoi temporairement impossible.' };
}

/**
 * Traite les e-mails en attente et renvoie le nombre de messages examinés.
 * Chaque message est tenté au plus 5 fois, avec un intervalle qui croît à chaque échec.
 * Les messages sont réservés d'un seul coup : plusieurs instances de l'application peuvent
 * traiter la même file sans envoyer deux fois le même message.
 */
export async function processEmailQueue(ctx: EmailQueueContext): Promise<number> {
  const { db } = ctx;

  await db.execute(
    `UPDATE email_jobs SET status = 'queued', claimed_at = NULL
     WHERE status = 'sending' AND claimed_at < now() - ($1::int * interval '1 minute')`,
    [STUCK_AFTER_MINUTES],
  );

  const rows = await db.many<EmailJobRow>(
    `WITH next AS (
       SELECT id FROM email_jobs
       WHERE status = 'queued' AND next_attempt_at <= now()
       ORDER BY next_attempt_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE email_jobs e SET status = 'sending', claimed_at = now()
     FROM next WHERE e.id = next.id
     RETURNING e.id, e.recipient_email, e.recipient_name, e.template_key, e.subject, e.html_body,
               e.text_body, e.attempts, e.status, e.sent_at, e.created_at`,
    [BATCH_SIZE],
  );

  let processed = 0;
  for (const job of rows) {
    const secret = SECRET_TEMPLATES.has(job.template_key);
    const html = decodeEmailBody(job.html_body);
    const text = decodeEmailBody(job.text_body);
    const result = await attemptDelivery(ctx, job, html, text);

    if (result.outcome === 'sent') {
      // Une fois envoyé, aucun secret ne reste dans la base (sauf en démonstration,
      // où le code doit rester lisible dans la boîte d'essai).
      const keepBody = isDemo;
      await db.execute(
        `UPDATE email_jobs
         SET status = 'sent', attempts = attempts + 1, provider_id = $2, sent_at = now(), error = NULL,
             html_body = $3, text_body = $4, claimed_at = NULL
         WHERE id = $1`,
        [job.id, result.providerId, secret && !keepBody ? null : html, secret && !keepBody ? null : text],
      );
    } else if (result.outcome === 'retry') {
      const waitMinutes = BACKOFF_MINUTES[Math.min(job.attempts, BACKOFF_MINUTES.length - 1)] ?? 60;
      await db.execute(
        `UPDATE email_jobs
         SET status = 'queued', attempts = attempts + 1, error = $2, claimed_at = NULL,
             next_attempt_at = now() + ($3::int * interval '1 minute')
         WHERE id = $1`,
        [job.id, result.error, waitMinutes],
      );
      logger.warn({ jobId: job.id, templateKey: job.template_key, error: result.error }, 'Envoi d’e-mail reporté');
    } else {
      await db.execute(
        `UPDATE email_jobs
         SET status = 'failed', attempts = attempts + 1, error = $2, html_body = NULL, text_body = NULL, claimed_at = NULL
         WHERE id = $1`,
        [job.id, result.error],
      );
      logger.error(
        { jobId: job.id, templateKey: job.template_key, error: result.error },
        'Envoi d’e-mail en échec définitif',
      );
    }
    processed += 1;
  }
  return processed;
}

/** Boîte d'essai : les derniers messages « envoyés », uniquement en mode démonstration. */
export async function listDemoInbox(db: Db, recipientEmail: string): Promise<DemoInboxMessage[]> {
  if (!isDemo) return [];
  const rows = await db.many<EmailJobRow>(
    `SELECT id, recipient_email, recipient_name, template_key, subject, html_body, text_body, attempts, status, sent_at, created_at
     FROM email_jobs WHERE recipient_email = $1 ORDER BY id DESC LIMIT 30`,
    [recipientEmail],
  );
  return rows.map((row) => ({
    id: row.id,
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    templateKey: row.template_key,
    subject: row.subject,
    htmlBody: decodeEmailBody(row.html_body),
    textBody: decodeEmailBody(row.text_body),
    status: row.status,
    createdAt: row.created_at.toISOString(),
  }));
}

/** Ajoute une adresse à la liste de suppression (rebond ou plainte). */
export async function suppressEmail(db: Db, email: string, reason: string): Promise<void> {
  await db.execute(
    `INSERT INTO email_suppressions (email, reason) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()`,
    [email, reason],
  );
  logger.warn({ domain: email.split('@')[1] ?? '', reason }, 'Adresse e-mail retirée de la liste d’envoi');
}

export const emailDeliveryMode = (): 'demo' | 'resend' | 'unavailable' => {
  if (isDemo) return 'demo';
  return config.RESEND_API_KEY ? 'resend' : 'unavailable';
};
