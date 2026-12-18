import type { ProgramType } from './catalog.ts';

/**
 * Examens en présentiel et certificats, sous forme de règles pures.
 * Une seule source de vérité : le serveur les applique à chaque demande, l'interface les
 * utilise pour afficher, jamais pour décider à leur place.
 */

export type ExamSessionStatus = 'scheduled' | 'ongoing' | 'completed' | 'cancelled';
export const EXAM_SESSION_STATUSES: readonly ExamSessionStatus[] = ['scheduled', 'ongoing', 'completed', 'cancelled'];

export type ExamRegistrationStatus = 'registered' | 'absent' | 'graded' | 'validated' | 'cancelled';
export const EXAM_REGISTRATION_STATUSES: readonly ExamRegistrationStatus[] = [
  'registered',
  'absent',
  'graded',
  'validated',
  'cancelled',
];

export type CertificateDocType = 'diplome' | 'certificat' | 'attestation_assiduite';
export type CertificateStatus = 'valid' | 'revoked';

/** Note minimale à l'examen présentiel pour être reçu. */
export const EXAM_PASS_SCORE = 10;

/** Convocation : avance demandée aux candidats, en minutes. */
export const EXAM_ARRIVAL_MINUTES = 30;
export const EXAM_DEFAULT_DURATION_MINUTES = 120;
export const EXAM_MIN_DURATION_MINUTES = 15;
export const EXAM_MAX_DURATION_MINUTES = 480;
export const EXAM_MIN_CAPACITY = 1;
export const EXAM_MAX_CAPACITY = 2000;

export const EXAM_SESSION_STATUS_LABELS: Record<ExamSessionStatus, string> = {
  scheduled: 'Planifiée',
  ongoing: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
};

export const EXAM_REGISTRATION_STATUS_LABELS: Record<ExamRegistrationStatus, string> = {
  registered: 'Inscrit',
  absent: 'Absent',
  graded: 'Noté',
  validated: 'Validé',
  cancelled: 'Annulé',
};

/** Transitions légales d'une session : terminée ou annulée, elle ne change plus. */
const SESSION_TRANSITIONS: Record<ExamSessionStatus, readonly ExamSessionStatus[]> = {
  scheduled: ['ongoing', 'cancelled'],
  ongoing: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function canTransitionExamSession(from: ExamSessionStatus, to: ExamSessionStatus): boolean {
  return SESSION_TRANSITIONS[from].includes(to);
}

/** Document délivré au succès d'un examen, selon la typologie de la formation. */
export function certificateDocTypeOf(programType: ProgramType): 'diplome' | 'certificat' {
  return programType === 'cursus' ? 'diplome' : 'certificat';
}

export const CERTIFICATE_TITLES: Record<CertificateDocType, string> = {
  diplome: 'Diplôme universitaire',
  certificat: 'Certificat universitaire de formation',
  attestation_assiduite: 'Attestation d’assiduité vérifiée',
};

/**
 * Fenêtre d'inscription : ouverte tant que la session est planifiée et que le délai de clôture
 * n'est pas atteint. Une session se crée assez tôt pour que cette fenêtre existe toujours.
 */
export function examRegistrationOpen(
  session: { status: ExamSessionStatus; session_at: Date },
  closesHours: number,
  now: Date = new Date(),
): boolean {
  return session.status === 'scheduled' && session.session_at.getTime() - now.getTime() > closesHours * 3_600_000;
}

/** Moment le plus tôt où une session peut se tenir, pour qu'elle laisse le temps de s'y inscrire. */
export const earliestExamStart = (closesHours: number, now: Date = new Date()): Date =>
  new Date(now.getTime() + closesHours * 3_600_000);

/**
 * Prochain rang de relance à attendre : le premier palier dont la date n'est pas encore
 * passée. Les paliers déjà dépassés sont sautés — une convocation remise peu de temps avant
 * l'épreuve n'est pas rappelée deux fois, et chaque palier n'arrive qu'une fois.
 * Les jours sont attendus du plus éloigné au plus proche.
 */
export function nextExamReminderStage(daysBefore: readonly number[], sessionAt: Date, now: Date = new Date()): number {
  const timeLeft = sessionAt.getTime() - now.getTime();
  const index = daysBefore.findIndex((days) => timeLeft > days * 86_400_000);
  return index === -1 ? daysBefore.length : index;
}

/** Jours de relance, du plus éloigné au plus proche : un réglage mal ordonné ne double pas les relances. */
export const reminderDaysDescending = (days: readonly number[]): number[] => [...days].sort((a, b) => b - a);

/** Nombre de jours entiers avant une date, au minimum 1 quand elle est encore à venir. */
export function daysUntil(date: Date, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((date.getTime() - now.getTime()) / 86_400_000));
}

/** Heures suivies, au dixième : 45 minutes donnent 0,8 heure. */
export function hoursFromSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds / 360) / 10;
}

// ---------------------------------------------------------------------------
// Vérification publique
// ---------------------------------------------------------------------------

/**
 * Code de vérification imprimé sur le document : le numéro, suivi d'un suffixe aléatoire que
 * seuls le document et son porteur connaissent. Le numéro seul confirme l'existence et la
 * validité d'un document ; le suffixe ouvre le détail (nom, mention, note). Un numéro étant
 * séquentiel, le suffixe empêche qu'on énumère les diplômes délivrés.
 */
export const VERIFICATION_SUFFIX_LENGTH = 6;
const VERIFICATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function parseVerificationCode(input: string): { number: string; suffix: string | null } | null {
  const match = /^(CERT-\d{4}-\d{6})(?:-([A-Z0-9]+))?$/.exec(input.trim().toUpperCase());
  if (!match) return null;
  return { number: match[1]!, suffix: match[2] ?? null };
}

export function verificationCodeOf(certificateNumber: string, suffix: string): string {
  return `${certificateNumber}-${suffix}`;
}

/** Suffixe de vérification, tiré au sort parmi des caractères sans ambiguïté de lecture. */
export function drawVerificationSuffix(random: (count: number) => Uint8Array): string {
  const bytes = random(VERIFICATION_SUFFIX_LENGTH);
  let suffix = '';
  for (const byte of bytes) suffix += VERIFICATION_ALPHABET[byte % VERIFICATION_ALPHABET.length];
  return suffix;
}
