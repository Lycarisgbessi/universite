import type { DatabaseSync } from 'node:sqlite';

export type EmailTemplateKey =
  | 'verify_registration'
  | 'login_2fa'
  | 'password_reset'
  | 'security_alert'
  | 'admission_decision'
  | 'payment_receipt'
  | 'installment_reminder'
  | 'audit_conversion'
  | 'exam_summons';

export interface SendTransactionalEmailInput {
  recipientEmail: string;
  recipientName?: string;
  templateKey: EmailTemplateKey;
  subject: string;
  htmlBody: string;
  textBody: string;
  previewCode?: string | null;
}

export interface SendTransactionalEmailResult {
  status: 'sent' | 'sandbox_queued' | 'failed';
  providerId: string | null;
  deliveryMode: 'resend' | 'sandbox';
  logId: number;
}

export async function sendTransactionalEmail(
  db: DatabaseSync,
  input: SendTransactionalEmailInput
): Promise<SendTransactionalEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || 'Université Valmont <scolarite@universite-valmont.edu>';
  const nowIso = new Date().toISOString();

  let status: 'sent' | 'sandbox_queued' | 'failed' = 'sandbox_queued';
  let providerId: string | null = null;
  let deliveryMode: 'resend' | 'sandbox' = 'sandbox';

  if (apiKey && apiKey.length > 0) {
    deliveryMode = 'resend';
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [input.recipientEmail],
          subject: input.subject,
          html: input.htmlBody,
          text: input.textBody,
        }),
      });
      if (response.ok) {
        const data = (await response.json()) as { id?: string };
        status = 'sent';
        providerId = data.id || `resend_${Date.now()}`;
      } else {
        status = 'failed';
      }
    } catch {
      status = 'failed';
    }
  } else {
    providerId = `sandbox_${Date.now()}`;
  }

  const stmt = db.prepare(
    `INSERT INTO email_logs (recipient_email, template_key, subject, preview_code, preview_body, status, provider_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const info = stmt.run(
    input.recipientEmail,
    input.templateKey,
    input.subject,
    input.previewCode ?? null,
    input.textBody,
    status,
    providerId,
    nowIso
  );

  return {
    status,
    providerId,
    deliveryMode,
    logId: Number(info.lastInsertRowid),
  };
}

export function buildOtpEmailContent(params: {
  recipientName: string;
  code: string;
  purpose: 'register' | 'login_2fa' | 'password_reset';
}): { subject: string; htmlBody: string; textBody: string } {
  const titleMap = {
    register: 'Activation de votre compte Université Valmont',
    login_2fa: 'Code de vérification à deux facteurs (2FA)',
    password_reset: 'Récupération de mot de passe — Université Valmont',
  };
  const actionMap = {
    register: 'valider votre adresse e-mail et activer votre dossier',
    login_2fa: 'confirmer votre connexion sécurisée à votre espace personnel',
    password_reset: 'réinitialiser votre mot de passe',
  };
  const subject = `${titleMap[params.purpose]} : ${params.code}`;
  const textBody = `Bonjour ${params.recipientName},\n\nVoici votre code à usage unique valable 10 minutes pour ${actionMap[params.purpose]} : ${params.code}\n\nNe partagez jamais ce code. Si vous n'êtes pas à l'origine de cette demande, contactez immédiatement la scolarité.\n\nUniversité Valmont — Campus Numérique Guinée`;
  const htmlBody = `
    <div style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 32px; color: #131b16; border: 1px solid #e5e7e1;">
      <p style="font-size: 13px; letter-spacing: 0.04em; color: #114b36; margin: 0 0 16px;">Université Valmont · Guinée</p>
      <h2 style="font-size: 22px; margin: 0 0 16px; color: #114b36;">${titleMap[params.purpose]}</h2>
      <p style="font-family: sans-serif; font-size: 15px; line-height: 1.6;">Bonjour ${params.recipientName},</p>
      <p style="font-family: sans-serif; font-size: 15px; line-height: 1.6;">Utilisez ce code à usage unique (valable 10 minutes) pour ${actionMap[params.purpose]} :</p>
      <div style="font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 16px 24px; background: #faf9f5; border: 1px solid #cbd5e1; text-align: center; margin: 24px 0; color: #114b36;">
        ${params.code}
      </div>
      <p style="font-family: sans-serif; font-size: 12px; color: #4a564e;">Sécurité : ne communiquez jamais ce code. Domaine expéditeur authentifié SPF/DKIM/DMARC.</p>
    </div>
  `;
  return { subject, htmlBody, textBody };
}
