import { renderEmail } from '../email/templates.ts';
import { enqueueEmail } from '../email/queue.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import type { Db } from '../db/client.ts';

export type SecuritySeverity = 'info' | 'warning' | 'critical';

export interface SecurityEvent {
  userId?: number | null;
  email?: string | null;
  eventType: string;
  severity?: SecuritySeverity;
  ip?: string;
  userAgent?: string;
  details: string;
  requestId?: string;
}

/** Journalise un événement de sécurité (horodaté, avec adresse IP et appareil). */
export async function logSecurityEvent(db: Db, event: SecurityEvent): Promise<void> {
  await db.execute(
    `INSERT INTO security_logs (user_id, email, event_type, severity, ip_address, device_info, details, request_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [
      event.userId ?? null,
      event.email ?? null,
      event.eventType,
      event.severity ?? 'info',
      event.ip ?? '',
      (event.userAgent ?? '').slice(0, 200),
      event.details,
      event.requestId ?? null,
    ],
  );
}

/**
 * Prévient les administrateurs d'un comportement anormal, sans les noyer :
 * au plus une alerte de chaque type par tranche de 15 minutes.
 */
export async function alertAdmins(db: Db, alert: { key: string; title: string; text: string }): Promise<void> {
  const limit = await consumeRateLimit(db, `alert:${alert.key}`, 1, 15 * 60 * 1000);
  if (!limit.allowed) return;

  const admins = await db.many<{ id: number; first_name: string; last_name: string; email: string }>(
    "SELECT id, first_name, last_name, email FROM users WHERE role = 'admin' AND is_active AND anonymized_at IS NULL",
  );
  if (admins.length === 0) return;
  const content = renderEmail({
    title: alert.title,
    greetingName: 'Administration',
    intro: 'Un événement de sécurité nécessite votre attention.',
    paragraphs: [alert.text],
    buttonLabel: 'Ouvrir le back-office',
    buttonUrl: '/administration/journaux',
    note: 'Alerte envoyée automatiquement par la plateforme.',
  });
  for (const admin of admins) {
    await enqueueEmail(db, {
      recipientEmail: admin.email,
      recipientName: admin.first_name,
      templateKey: 'security_alert',
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
    });
  }
}
