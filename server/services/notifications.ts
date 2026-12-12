import { ROLE_PERMISSIONS } from '../../shared/permissions.ts';
import type { Permission } from '../../shared/permissions.ts';
import { ROLES } from '../../shared/roles.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import type { Db } from '../db/client.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';

export interface PermissionNotice {
  /** Droit que doivent avoir les comptes prévenus. */
  permission: Permission;
  /** Les messages de même clef ne partent qu'une fois par tranche de durée. */
  throttleKey: string;
  throttleMinutes?: number;
  title: string;
  intro: string;
  paragraphs?: string[];
  buttonLabel?: string;
  buttonUrl?: string;
  note?: string;
}

/**
 * Prévient les comptes dotés d'un droit (service financier, scolarité…), sans les noyer :
 * au plus un message de même clef par tranche de durée.
 * Renvoie le nombre de messages mis en file (0 si un message identique vient d'être envoyé).
 */
export async function notifyPermission(db: Db, notice: PermissionNotice): Promise<number> {
  const roles = ROLES.filter((role) => ROLE_PERMISSIONS[role].includes(notice.permission));
  const recipients = await db.many<{ first_name: string; email: string }>(
    `SELECT first_name, email FROM users
     WHERE role = ANY($1::text[]) AND is_active AND anonymized_at IS NULL`,
    [roles],
  );
  if (recipients.length === 0) return 0;

  const limit = await consumeRateLimit(db, `notify:${notice.throttleKey}`, 1, (notice.throttleMinutes ?? 15) * 60_000);
  if (!limit.allowed) return 0;

  for (const recipient of recipients) {
    const content = renderEmail({
      title: notice.title,
      greetingName: recipient.first_name,
      intro: notice.intro,
      paragraphs: notice.paragraphs,
      buttonLabel: notice.buttonLabel,
      buttonUrl: notice.buttonUrl,
      note: notice.note,
    });
    await enqueueEmail(db, {
      recipientEmail: recipient.email,
      recipientName: recipient.first_name,
      templateKey: 'notification',
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
    });
  }
  return recipients.length;
}
