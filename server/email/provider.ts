const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export interface SendEmailInput {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Clé d'idempotence : un nouvel essai pour le même message ne le duplique pas. */
  idempotencyKey: string;
}

export interface SendResult {
  ok: boolean;
  providerId?: string;
  error?: string;
  /** Un échec définitif n'a pas de sens à réessayer (adresse refusée, clé invalide). */
  permanent?: boolean;
}

/** Envoi d'un e-mail par l'API Resend. Le contenu du message n'est jamais journalisé. */
export async function sendWithResend(input: SendEmailInput): Promise<SendResult> {
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': input.idempotencyKey,
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (response.ok) {
      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return { ok: true, providerId: data.id };
    }

    const detail = (await response.text().catch(() => '')).slice(0, 300);
    return {
      ok: false,
      error: `Resend ${response.status} : ${detail}`,
      // 400/401/403/422 : configuration ou destinataire invalide, inutile d'insister.
      permanent:
        response.status === 400 || response.status === 401 || response.status === 403 || response.status === 422,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Envoi impossible' };
  }
}

/** Masque une partie de l'adresse pour l'affichage dans les journaux. */
export function redactEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 2)}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}`;
}
