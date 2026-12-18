import { config } from '../config.ts';
import { escapeHtml } from '../lib/html.ts';

export type EmailTemplateKey =
  | 'verify_registration'
  | 'login_2fa'
  | 'password_reset'
  | 'security_alert'
  | 'admission_decision'
  | 'admission_document_rejected'
  | 'payment_receipt'
  | 'installment_reminder'
  | 'audit_conversion'
  | 'exam_summons'
  | 'exam_results'
  | 'certificate_issued'
  | 'certificate_revoked'
  | 'session_revoked'
  | 'transfer_instructions'
  | 'transfer_proof_rejected'
  | 'notification'
  | 'welcome';

export const EMAIL_TEMPLATE_KEYS: readonly EmailTemplateKey[] = [
  'verify_registration',
  'login_2fa',
  'password_reset',
  'security_alert',
  'admission_decision',
  'admission_document_rejected',
  'payment_receipt',
  'installment_reminder',
  'audit_conversion',
  'exam_summons',
  'exam_results',
  'certificate_issued',
  'certificate_revoked',
  'session_revoked',
  'transfer_instructions',
  'transfer_proof_rejected',
  'notification',
  'welcome',
];

/** Modèles dont le contenu contient un secret (un code) : jamais conservés en clair. */
export const SECRET_TEMPLATES: ReadonlySet<EmailTemplateKey> = new Set<EmailTemplateKey>([
  'verify_registration',
  'login_2fa',
  'password_reset',
]);

export interface RenderedEmail {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface EmailContent {
  title: string;
  greetingName: string;
  intro: string;
  /** Grand code à afficher (codes de vérification uniquement). */
  code?: string;
  paragraphs?: string[];
  bullets?: string[];
  buttonLabel?: string;
  buttonUrl?: string;
  /** Détail chiffré (montant, référence, date…), rendu sous forme de tableau. */
  details?: Array<{ label: string; value: string }>;
  note?: string;
  footer?: string;
}

const GREEN = '#114B36';
const TEXT = '#131B16';
const MUTED = '#5B6760';
const BORDER = '#E3E6E1';

/**
 * Les boutons ne pointent que vers le site lui-même ou vers une adresse web explicite :
 * un contenu utilisateur ne peut jamais produire un lien vers un schéma dangereux.
 * Un lien relatif (« /espace-personnel ») est complété par l'adresse publique du site :
 * dans un e-mail, un lien relatif ne mènerait nulle part.
 */
function safeButtonUrl(url: string): string | null {
  const value = url.trim();
  if (/^\/[^/\\]/.test(value) || value === '/') return `${config.APP_URL}${value}`;
  if (/^https?:\/\/[^\s<>"']+$/i.test(value)) return value;
  return null;
}

/**
 * Gabarit unique de tous les e-mails transactionnels. Toutes les valeurs sont
 * échappées avant insertion : aucun nom ni commentaire saisi par un utilisateur
 * ne peut injecter du HTML dans un message.
 */
export function renderEmail(content: EmailContent): RenderedEmail {
  const e = escapeHtml;
  const bulletsSource = content.bullets ?? [];
  const paragraphs = (content.paragraphs ?? []).map((p) => `<p style="margin:0 0 12px">${e(p)}</p>`).join('');
  const bullets = bulletsSource.map((b) => `<li style="margin:0 0 6px">${e(b)}</li>`).join('');
  const detailsSource = content.details ?? [];
  const details = detailsSource
    .map(
      (row) =>
        `<tr><td style="padding:6px 0;color:${MUTED}">${e(row.label)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${e(row.value)}</td></tr>`,
    )
    .join('');
  const codeBlock = content.code
    ? `<div style="font-family:'Courier New',monospace;font-size:28px;font-weight:700;letter-spacing:6px;padding:16px 24px;background:#FAF9F5;border:1px solid #CBD5E1;text-align:center;margin:20px 0;color:${GREEN}">${e(content.code)}</div>`
    : '';
  const buttonUrl = content.buttonUrl ? safeButtonUrl(content.buttonUrl) : null;
  const hasButton = !!content.buttonLabel && buttonUrl !== null;
  const button = hasButton
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td align="center"><a href="${e(buttonUrl)}" style="display:inline-block;background:${GREEN};color:#FFFFFF;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;padding:12px 24px;border-radius:6px">${e(content.buttonLabel)}</a></td></tr></table>`
    : '';

  const textParts = [
    `Bonjour ${content.greetingName},`,
    '',
    content.intro,
    ...(content.code ? [`Votre code : ${content.code}`] : []),
    ...(content.paragraphs ?? []),
    ...(bulletsSource.length > 0 ? bulletsSource.map((b) => `- ${b}`) : []),
    ...detailsSource.map((row) => `${row.label} : ${row.value}`),
    ...(hasButton ? [`${content.buttonLabel} : ${buttonUrl}`] : []),
    ...(content.note ? [content.note] : []),
  ];

  const htmlBody = `<div style="font-family:Georgia,'Times New Roman',serif;max-width:560px;margin:0 auto;padding:32px;color:${TEXT};border:1px solid ${BORDER}">
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.06em;color:${GREEN};margin:0 0 16px">UNIVERSITÉ VALMONT · GUINÉE</p>
  <h2 style="font-size:22px;margin:0 0 16px;color:${GREEN}">${e(content.title)}</h2>
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;margin:0 0 12px">Bonjour ${e(content.greetingName)},</p>
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;margin:0 0 12px">${e(content.intro)}</p>
  ${codeBlock}${paragraphs}${bullets.length > 0 ? `<ul style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;padding-left:20px">${bullets}</ul>` : ''}
  ${details.length > 0 ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;margin:8px 0 16px;border-top:1px solid ${BORDER}">${details}</table>` : ''}
  ${button}
  ${content.note ? `<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:${MUTED};margin:16px 0 0">${e(content.note)}</p>` : ''}
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:${MUTED};margin:24px 0 0;border-top:1px solid ${BORDER};padding-top:16px">${e(content.footer ?? 'Université Valmont — Campus numérique Guinée. Si vous n’êtes pas à l’origine de ce message, contactez la scolarité.')}</p>
</div>`;

  return { subject: content.title, htmlBody, textBody: textParts.join('\n') };
}

const OTP_TITLES: Record<'register' | 'login_2fa' | 'password_reset', { title: string; intro: string }> = {
  register: {
    title: 'Activation de votre compte Université Valmont',
    intro: 'Voici votre code à usage unique pour valider votre adresse e-mail et activer votre compte.',
  },
  login_2fa: {
    title: 'Code de vérification à deux facteurs',
    intro: 'Voici votre code à usage unique pour confirmer votre connexion.',
  },
  password_reset: {
    title: 'Récupération de votre mot de passe',
    intro: 'Voici votre code à usage unique pour réinitialiser votre mot de passe.',
  },
};

/** E-mail contenant un code : le code n'apparaît jamais dans l'objet du message. */
export function buildOtpEmail(params: {
  recipientName: string;
  code: string;
  purpose: 'register' | 'login_2fa' | 'password_reset';
  appUrl: string;
}): RenderedEmail {
  const copy = OTP_TITLES[params.purpose];
  return renderEmail({
    title: copy.title,
    greetingName: params.recipientName,
    intro: copy.intro,
    code: params.code,
    note: `Ce code est valable 10 minutes et ne sert qu'une seule fois. Ne le communiquez jamais, à personne. L'équipe de l'Université Valmont ne vous le demandera jamais.`,
    footer:
      'Université Valmont — Campus numérique Guinée. Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer ce message ; votre compte reste protégé.',
    details: [{ label: 'Plateforme', value: params.appUrl }],
  });
}
