import {
  CERTIFICATE_TITLES,
  daysUntil,
  EXAM_ARRIVAL_MINUTES,
  EXAM_PASS_SCORE,
  nextExamReminderStage,
  reminderDaysDescending,
  verificationCodeOf,
  type CertificateDocType,
} from '../../shared/examRules.ts';
import { formatScoreOutOf20 } from '../../shared/academicRules.ts';
import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import * as exams from '../db/repositories/exams.ts';
import type { ExamRegistrationViewRow } from '../db/repositories/exams.ts';
import type { CertificateViewRow } from '../db/repositories/certificates.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { formatClockTime, formatLongDate } from '../lib/pdf.ts';

/**
 * Messages de la scolarité envoyés au fil des examens : convocation, relances, annulation,
 * résultats, documents délivrés ou retirés. Ils ne disent que ce que la plateforme a constaté.
 */

type ExamMailKey = 'exam_summons' | 'exam_results' | 'certificate_issued' | 'certificate_revoked';

interface EmailContent {
  title: string;
  greetingName: string;
  intro: string;
  details: Array<{ label: string; value: string }>;
  paragraphs?: string[];
  buttonLabel: string;
  buttonUrl: string;
  note?: string;
}

/** Met un message en file d'envoi ; à appeler dans la transaction qui décide de l'envoi. */
function queueExamMail(
  db: Db,
  to: { email: string; firstName: string },
  key: ExamMailKey,
  content: EmailContent,
): Promise<number> {
  const rendered = renderEmail(content);
  return enqueueEmail(db, {
    recipientEmail: to.email,
    recipientName: to.firstName,
    templateKey: key,
    subject: rendered.subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody,
  });
}

const EXAMS_PAGE = '/espace-personnel/examens';
const DOCUMENTS_PAGE = '/espace-personnel/documents';

const examDetails = (row: ExamRegistrationViewRow): Array<{ label: string; value: string }> => [
  { label: 'Formation', value: row.program_title },
  { label: 'Examen', value: row.session_title },
  { label: 'Date', value: formatLongDate(row.session_at) },
  { label: 'Heure de début', value: formatClockTime(row.session_at) },
  { label: 'Durée', value: `${row.duration_minutes} minutes` },
  { label: 'Campus', value: row.location_campus },
  { label: 'Salle', value: row.room_number || '—' },
  { label: 'Surveillant', value: row.supervisor_name },
  { label: 'Convocation n°', value: row.convocation_number },
  { label: 'Présence exigée', value: `${EXAM_ARRIVAL_MINUTES} minutes avant le début` },
];

const candidateOf = (row: ExamRegistrationViewRow): { email: string; firstName: string } => ({
  email: row.student_email,
  firstName: row.student_first_name,
});

/** Convocation d'un candidat : à son inscription, puis à chaque changement de date ou de lieu. */
export function sendConvocation(db: Db, row: ExamRegistrationViewRow, options: { updated: boolean }): Promise<number> {
  const date = formatLongDate(row.session_at);
  return queueExamMail(db, candidateOf(row), 'exam_summons', {
    title: options.updated ? `Convocation modifiée : examen du ${date}` : `Convocation à l’examen du ${date}`,
    greetingName: row.student_first_name,
    intro: options.updated
      ? 'La date ou le lieu de l’examen auquel vous êtes inscrit a changé. Voici votre convocation, à jour.'
      : 'Vous êtes inscrit à l’examen final en présentiel de votre formation. Voici votre convocation.',
    details: examDetails(row),
    paragraphs: [
      'Munissez-vous d’une pièce d’identité en cours de validité et de cette convocation, imprimée ou sur votre téléphone.',
    ],
    buttonLabel: 'Voir ma convocation',
    buttonUrl: EXAMS_PAGE,
    note: 'En cas d’empêchement, prévenez la scolarité avant l’épreuve.',
  });
}

/** Annulation d'une session : chaque inscrit en est averti. */
export function sendExamCancellation(db: Db, row: ExamRegistrationViewRow, settings: Settings): Promise<number> {
  return queueExamMail(db, candidateOf(row), 'exam_summons', {
    title: `Session d’examen annulée : ${row.session_title}`,
    greetingName: row.student_first_name,
    intro: `La session d’examen du ${formatLongDate(row.session_at)} à laquelle vous étiez inscrit est annulée.`,
    details: [
      { label: 'Formation', value: row.program_title },
      { label: 'Examen', value: row.session_title },
      { label: 'Date annulée', value: formatLongDate(row.session_at) },
    ],
    paragraphs: ['Vous pourrez vous inscrire à une autre session dès qu’elle est publiée dans votre espace personnel.'],
    buttonLabel: 'Voir les sessions',
    buttonUrl: EXAMS_PAGE,
    note: `La scolarité peut vous renseigner : ${settings.contactEmail}.`,
  });
}

/**
 * Inscription annulée, par la scolarité ou par le candidat lui-même : la convocation remise
 * n'a plus d'effet, et chacun en garde la trace.
 */
export function sendExamDeregistration(
  db: Db,
  row: ExamRegistrationViewRow,
  settings: Settings,
  options: { byStaff: boolean },
): Promise<number> {
  const date = formatLongDate(row.session_at);
  return queueExamMail(db, candidateOf(row), 'exam_summons', {
    title: `Inscription annulée : examen du ${date}`,
    greetingName: row.student_first_name,
    intro: options.byStaff
      ? 'La scolarité a annulé votre inscription à l’examen ci-dessous. Vous n’êtes plus attendu à cette session : la convocation que vous en avez reçue n’a plus d’effet.'
      : 'Vous avez annulé votre inscription à l’examen ci-dessous. Vous n’êtes plus attendu à cette session : la convocation que vous en avez reçue n’a plus d’effet.',
    details: [
      { label: 'Formation', value: row.program_title },
      { label: 'Examen', value: row.session_title },
      { label: 'Date', value: date },
      { label: 'Convocation n°', value: row.convocation_number },
    ],
    paragraphs: [
      options.byStaff
        ? 'Pour vous inscrire à une autre session, ou si cette annulation vous semble injustifiée, contactez la scolarité.'
        : 'Vous pouvez vous inscrire à une autre session tant que ses inscriptions sont ouvertes.',
    ],
    buttonLabel: 'Voir les sessions',
    buttonUrl: EXAMS_PAGE,
    note: `La scolarité peut vous renseigner : ${settings.contactEmail}.`,
  });
}

/** Résultat publié d'un candidat noté. */
export function sendExamResults(db: Db, row: ExamRegistrationViewRow): Promise<number> {
  const { score_over_20: score } = row;
  if (score === null) throw new Error(`Résultat demandé pour une inscription non notée (${row.id}).`);
  return queueExamMail(db, candidateOf(row), 'exam_results', {
    title: `Résultat de l’examen : ${row.session_title}`,
    greetingName: row.student_first_name,
    intro: `Les résultats de l’examen du ${formatLongDate(row.session_at)} sont publiés.`,
    details: [
      { label: 'Formation', value: row.program_title },
      { label: 'Examen', value: row.session_title },
      { label: 'Date', value: formatLongDate(row.session_at) },
      { label: 'Note', value: formatScoreOutOf20(score) },
      ...(row.teacher_comment ? [{ label: 'Appréciation', value: row.teacher_comment }] : []),
    ],
    paragraphs: [
      score >= EXAM_PASS_SCORE
        ? 'Vous êtes reçu à cette épreuve. La validation finale, et la délivrance de votre document, sont faites par l’administration.'
        : 'Vous n’êtes pas reçu à cette épreuve : la note minimale est de 10/20. Vous pouvez vous inscrire à une autre session.',
    ],
    buttonLabel: 'Voir mon résultat',
    buttonUrl: EXAMS_PAGE,
  });
}

const DOCUMENT_WORDS: Record<CertificateDocType, string> = {
  diplome: 'diplôme',
  certificat: 'certificat de formation',
  attestation_assiduite: 'attestation d’assiduité',
};

const holderOf = (row: CertificateViewRow): { email: string; firstName: string } => ({
  email: row.holder_email,
  firstName: row.holder_first_name,
});

/** Un document signé vient d'être délivré : le porteur en est prévenu. */
export function sendCertificateIssued(db: Db, row: CertificateViewRow, settings: Settings): Promise<number> {
  const word = DOCUMENT_WORDS[row.doc_type];
  const { final_score: score } = row;
  return queueExamMail(db, holderOf(row), 'certificate_issued', {
    title: `Votre ${word} est disponible`,
    greetingName: row.holder_first_name,
    intro: `${settings.organizationName} vous a délivré votre ${word} pour la formation « ${row.program_title} ».`,
    details: [
      { label: 'Document', value: CERTIFICATE_TITLES[row.doc_type] },
      { label: 'Numéro du document', value: row.certificate_number },
      ...(row.mention ? [{ label: 'Mention', value: row.mention }] : []),
      ...(score !== null ? [{ label: 'Note finale', value: formatScoreOutOf20(score) }] : []),
      { label: 'Taux d’assiduité vérifié', value: `${row.attendance_rate} %` },
      {
        label: 'Code de vérification',
        value: verificationCodeOf(row.certificate_number, row.verification_suffix),
      },
    ],
    paragraphs: [
      'Téléchargez-le depuis votre espace personnel, autant de fois que vous le souhaitez.',
      'Quiconque en connaît le code de vérification peut en contrôler l’authenticité auprès de l’établissement.',
    ],
    buttonLabel: 'Télécharger mon document',
    buttonUrl: DOCUMENTS_PAGE,
  });
}

/** Un document a été retiré : son porteur en est informé, avec le motif. */
export function sendCertificateRevoked(db: Db, row: CertificateViewRow, settings: Settings): Promise<number> {
  const word = DOCUMENT_WORDS[row.doc_type];
  return queueExamMail(db, holderOf(row), 'certificate_revoked', {
    title: `Votre ${word} a été retiré`,
    greetingName: row.holder_first_name,
    intro: `Le ${word} délivré pour la formation « ${row.program_title} » n’est plus en vigueur.`,
    details: [
      { label: 'Numéro du document', value: row.certificate_number },
      { label: 'Retiré le', value: formatLongDate(row.revoked_at ?? new Date()) },
      { label: 'Motif', value: row.revocation_reason ?? '' },
    ],
    paragraphs: ['Pour toute question, contactez la scolarité.'],
    note: `Scolarité : ${settings.contactEmail}.`,
    buttonLabel: 'Mes documents',
    buttonUrl: DOCUMENTS_PAGE,
  });
}

/**
 * Relances de convocation dues : une par palier des réglages (par exemple à 14 jours, puis à
 * 7 jours). À lancer périodiquement. Chaque inscription ne reçoit chaque palier qu'une fois.
 */
export async function sendExamReminders(db: Db, settings: Settings, now: Date = new Date()): Promise<number> {
  const days = reminderDaysDescending(settings.examSummonDays);
  let sent = 0;
  for (const [stage, day] of days.entries()) {
    const due = await exams.listRegistrationsDueForReminder(db, stage, day, now);
    for (const id of due) {
      const reminded = await db.tx(async (tx) => {
        const row = await exams.lockExamRegistration(tx, id);
        if (!row || row.status !== 'registered' || row.reminder_stage !== stage || row.session_status !== 'scheduled') {
          return false;
        }
        // Revérifié sous verrou : le temps a pu passer, ou l'inscription a pu changer.
        const target = nextExamReminderStage(days, row.session_at, now);
        if (target <= row.reminder_stage) return false;
        await tx.execute('UPDATE exam_registrations SET reminder_stage = $2 WHERE id = $1', [id, target]);
        const when = daysUntil(row.session_at, now);
        await queueExamMail(tx, candidateOf(row), 'exam_summons', {
          title: `Rappel : votre examen a lieu ${when === 1 ? 'demain' : `dans ${when} jours`}`,
          greetingName: row.student_first_name,
          intro: `Votre examen final en présentiel approche : il a lieu ${when === 1 ? 'demain' : `dans ${when} jours`}.`,
          details: examDetails(row),
          buttonLabel: 'Voir ma convocation',
          buttonUrl: EXAMS_PAGE,
        });
        return true;
      });
      if (reminded) sent += 1;
    }
  }
  return sent;
}
