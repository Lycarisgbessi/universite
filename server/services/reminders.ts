import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import { nextExamReminderStage, reminderDaysDescending } from '../../shared/examRules.ts';
import { type Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';

/**
 * Relances automatiques : échéances de paiement, fin de la voie d'audit, webinaires du
 * lendemain. Chaque relance part une seule fois, même si la tâche passe plusieurs fois :
 * le palier atteint est enregistré, et on ne le rattrape jamais deux fois.
 */

const formatDueDate = (value: Date): string =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Conakry' }).format(value);

interface ReminderRow {
  id: number;
  reminder_stage: number;
  user_id: number;
  email: string;
  first_name: string;
}

interface InstallmentReminderRow extends ReminderRow {
  label: string;
  amount_gnf: number;
  due_at: Date;
  program_title: string;
  contact_email: string;
}

/**
 * Échéances de paiement : à chaque palier des réglages (7, 3, 0 jours avant la date),
 * l'étudiant reçoit un rappel de l'échéance à venir, une seule fois par palier.
 */
export async function sendInstallmentReminders(db: Db, settings: Settings, now: Date = new Date()): Promise<number> {
  const days = reminderDaysDescending(settings.installmentReminderDays);
  if (days.length === 0) return 0;
  const windowDays = days[0] ?? 0;
  const rows = await db.many<InstallmentReminderRow>(
    `SELECT i.id, i.reminder_stage, e.user_id, u.email, u.first_name, i.label, i.amount_gnf, i.due_at,
            p.title AS program_title, $2::text AS contact_email
     FROM installments i
     JOIN enrollments e ON e.id = i.enrollment_id
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE i.status = 'pending'
       AND e.status = 'active'
       AND u.anonymized_at IS NULL AND u.is_active
       AND i.due_at >= $1::timestamptz
       AND i.due_at <= $1::timestamptz + ($3::int * interval '1 day')
     ORDER BY i.due_at ASC, i.id ASC
     LIMIT 200`,
    [now, settings.contactEmail, windowDays],
  );
  let sent = 0;
  for (const row of rows) {
    const target = nextExamReminderStage(days, row.due_at, now);
    if (target === null || target <= row.reminder_stage) continue;
    await db.tx(async (tx) => {
      const locked = await tx.one<{ reminder_stage: number }>(
        'SELECT reminder_stage FROM installments WHERE id = $1 FOR UPDATE',
        [row.id],
      );
      if (!locked || locked.reminder_stage >= target) return;
      await tx.execute('UPDATE installments SET reminder_stage = $2 WHERE id = $1', [row.id, target]);
      const content = renderEmail({
        title: `Échéance à venir : ${row.label}`,
        greetingName: row.first_name,
        intro: `Une échéance de votre scolarité arrive à échéance le ${formatDueDate(row.due_at)}.`,
        details: [
          { label: 'Formation', value: row.program_title },
          { label: 'Échéance', value: row.label },
          { label: 'Montant', value: formatCurrencyGnf(row.amount_gnf) },
          { label: 'À payer avant le', value: formatDueDate(row.due_at) },
        ],
        paragraphs: [
          'Payez depuis votre espace personnel, par mobile money, carte ou virement ; votre accès suit votre scolarité.',
        ],
        buttonLabel: 'Voir mes échéances',
        buttonUrl: '/espace-personnel/paiements',
        note: `La scolarité peut vous renseigner : ${settings.contactEmail}.`,
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: 'installment_reminder',
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody,
      });
      sent += 1;
    });
  }
  return sent;
}

interface AuditReminderRow extends ReminderRow {
  audit_expires_at: Date;
  program_title: string;
  contact_email: string;
}

/**
 * Fin de la voie d'audit : à chaque palier des réglages, l'auditeur reçoit la relance vers
 * la voie certifiante — sa progression est conservée —, une seule fois par palier.
 */
export async function sendAuditConversionReminders(
  db: Db,
  settings: Settings,
  now: Date = new Date(),
): Promise<number> {
  const days = reminderDaysDescending(settings.auditReminderDays);
  if (days.length === 0) return 0;
  const windowDays = days[0] ?? 0;
  const rows = await db.many<AuditReminderRow>(
    `SELECT e.id, e.audit_reminder_stage AS reminder_stage, e.user_id, u.email, u.first_name,
            e.audit_expires_at, p.title AS program_title, $2::text AS contact_email
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE e.track = 'audit'
       AND e.status = 'active'
       AND u.anonymized_at IS NULL AND u.is_active
       AND e.audit_expires_at >= $1::timestamptz
       AND e.audit_expires_at <= $1::timestamptz + ($3::int * interval '1 day')
     ORDER BY e.audit_expires_at ASC, e.id ASC
     LIMIT 200`,
    [now, settings.contactEmail, windowDays],
  );
  let sent = 0;
  for (const row of rows) {
    const target = nextExamReminderStage(days, row.audit_expires_at, now);
    if (target === null || target <= row.reminder_stage) continue;
    await db.tx(async (tx) => {
      const locked = await tx.one<{ stage: number }>(
        'SELECT audit_reminder_stage AS stage FROM enrollments WHERE id = $1 FOR UPDATE',
        [row.id],
      );
      if (!locked || locked.stage >= target) return;
      await tx.execute('UPDATE enrollments SET audit_reminder_stage = $2, updated_at = now() WHERE id = $1', [
        row.id,
        target,
      ]);
      const content = renderEmail({
        title: 'Votre accès gratuit d’audit touche à sa fin',
        greetingName: row.first_name,
        intro: `Votre période d’audit de la formation « ${row.program_title} » se termine le ${formatDueDate(row.audit_expires_at)}.`,
        details: [
          { label: 'Formation', value: row.program_title },
          { label: 'Fin de l’audit', value: formatDueDate(row.audit_expires_at) },
        ],
        paragraphs: [
          'En passant en voie certifiante, vous conservez toute votre progression, vous accédez aux auto-évaluations et au contenu réservé, et vous pouvez vous présenter à l’évaluation qui certifie.',
        ],
        buttonLabel: 'Passer en voie certifiante',
        buttonUrl: '/espace-personnel',
        note: `La scolarité peut vous renseigner : ${settings.contactEmail}.`,
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: 'audit_conversion',
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody,
      });
      sent += 1;
    });
  }
  return sent;
}

/**
 * Webinaires du jour à venir : chaque inscrit actif reçoit l'horaire et le lien de
 * connexion, une seule fois par séance.
 */
export async function sendWebinarReminders(db: Db, now: Date = new Date()): Promise<number> {
  const rows = await db.many<{
    id: number;
    title: string;
    starts_at: Date;
    duration_minutes: number;
    join_url: string;
    program_id: number;
  }>(
    `SELECT id, title, starts_at, duration_minutes, join_url, program_id
     FROM webinars
     WHERE status = 'scheduled'
       AND reminder_stage = 0
       AND starts_at >= $1
       AND starts_at <= $1 + interval '24 hours'
     ORDER BY starts_at ASC
     LIMIT 50`,
    [now],
  );
  let sent = 0;
  for (const webinar of rows) {
    await db.tx(async (tx) => {
      const locked = await tx.one<{ reminder_stage: number }>(
        'SELECT reminder_stage FROM webinars WHERE id = $1 FOR UPDATE',
        [webinar.id],
      );
      if (!locked || locked.reminder_stage !== 0) return;
      const attendees = await tx.many<{ email: string; first_name: string }>(
        `SELECT u.email, u.first_name
         FROM enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.program_id = $1 AND e.status = 'active'
           AND u.anonymized_at IS NULL AND u.is_active
         ORDER BY u.id ASC`,
        [webinar.program_id],
      );
      for (const attendee of attendees) {
        const content = renderEmail({
          title: `Classe virtuelle : ${webinar.title}`,
          greetingName: attendee.first_name,
          intro: `Votre classe virtuelle « ${webinar.title} » se tient le ${formatDueDate(webinar.starts_at)} à ${new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short', timeZone: 'Africa/Conakry' }).format(webinar.starts_at)} (durée : ${webinar.duration_minutes} minutes).`,
          details: [
            { label: 'Séance', value: webinar.title },
            { label: 'Début', value: formatDueDate(webinar.starts_at) },
            ...(webinar.join_url ? [{ label: 'Lien de connexion', value: webinar.join_url }] : []),
          ],
          paragraphs: [
            'Le lien de connexion apparaît aussi dans votre espace personnel un quart d’heure avant le début.',
          ],
          buttonLabel: 'Voir mes classes virtuelles',
          buttonUrl: '/espace-personnel',
        });
        await enqueueEmail(tx, {
          recipientEmail: attendee.email,
          recipientName: attendee.first_name,
          templateKey: 'notification',
          subject: content.subject,
          htmlBody: content.htmlBody,
          textBody: content.textBody,
        });
        sent += 1;
      }
      await tx.execute('UPDATE webinars SET reminder_stage = 1, updated_at = now() WHERE id = $1', [webinar.id]);
    });
  }
  return sent;
}
