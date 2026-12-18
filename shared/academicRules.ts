import type { ProgramType } from './catalog.ts';
import { EXAM_PASS_SCORE } from './examRules.ts';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from './payments.ts';

export type { PaymentMethod, ProgramType };

// ---------------------------------------------------------------------------
// Comptes et mots de passe
// ---------------------------------------------------------------------------

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

/** Mots de passe trop répandus, refusés même s'ils satisfont la politique. */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password123!',
  'motdepasse123!',
  'azertyuiop123!',
  'qwertyuiop123!',
  'bienvenue123!',
  'valmont!2026#edu',
]);

export function validatePasswordPolicy(password: string): PasswordValidationResult {
  const errors: string[] = [];
  if (typeof password !== 'string' || password.length < 12) {
    errors.push('Minimum 12 caractères requis.');
  }
  if (password.length > 128) {
    errors.push('Maximum 128 caractères autorisés.');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Au moins une lettre majuscule requise.');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Au moins une lettre minuscule requise.');
  }
  if (!/[0-9]/.test(password)) {
    errors.push('Au moins un chiffre requis.');
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push('Au moins un caractère spécial requis.');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    errors.push('Ce mot de passe figure parmi les mots de passe les plus répandus ; choisissez-en un autre.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateInternationalPhone(phone: string): boolean {
  if (typeof phone !== 'string') return false;
  const normalized = phone.replace(/[\s\-().]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(normalized);
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-().]/g, '');
}

export function calculateLockoutDurationMs(consecutiveFailures: number): number {
  if (consecutiveFailures < 5) return 0;
  // Blocage temporaire progressif à partir de 5 échecs : 5 min, 15 min, 30 min, puis 60 min au maximum
  const tier = Math.min(consecutiveFailures - 5, 3);
  const minutesByTier = [5, 15, 30, 60];
  return minutesByTier[tier]! * 60 * 1000;
}

// ---------------------------------------------------------------------------
// Codes à usage unique
// ---------------------------------------------------------------------------

export function canRequestOtp(
  recentRequestTimestampsMs: number[],
  nowMs: number,
  maxPerWindow = 3,
  windowMs = 15 * 60 * 1000,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const activeWindow = recentRequestTimestampsMs.filter((ts) => nowMs - ts < windowMs);
  if (activeWindow.length >= maxPerWindow) {
    const oldest = Math.min(...activeWindow);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  return { allowed: true, remaining: maxPerWindow - activeWindow.length, retryAfterSeconds: 0 };
}

export function isOtpExpired(expiresAtIso: string, nowMs: number): boolean {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) return true;
  return nowMs > expiresMs;
}

// ---------------------------------------------------------------------------
// Voie d'audit
// ---------------------------------------------------------------------------

export interface AuditStatusResult {
  isActive: boolean;
  isExpired: boolean;
  daysRemaining: number;
  expiresAtIso: string;
}

export function computeAuditStatus(startedAtIso: string, durationDays = 14, nowMs = Date.now()): AuditStatusResult {
  const startMs = Date.parse(startedAtIso);
  const safeStart = Number.isNaN(startMs) ? nowMs : startMs;
  const expiresMs = safeStart + durationDays * 24 * 60 * 60 * 1000;
  const remainingMs = expiresMs - nowMs;
  const daysRemaining = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
  const isExpired = remainingMs <= 0;
  return {
    isActive: !isExpired,
    isExpired,
    daysRemaining,
    expiresAtIso: new Date(expiresMs).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Échéanciers
// ---------------------------------------------------------------------------

export interface InstallmentItem {
  index: number;
  label: string;
  amount: number;
  dueDateIso: string;
  status: 'paid' | 'pending' | 'overdue';
}

export interface InstallmentPlanLine {
  index: number;
  label: string;
  amountGnf: number;
  dueDateIso: string;
}

/**
 * Échéancier en n tranches de montants équilibrés : la dernière absorbe l'arrondi,
 * de sorte que la somme des tranches est toujours exactement le total.
 */
export function buildInstallmentSchedule(
  totalGnf: number,
  startMs: number,
  dueDays: readonly number[],
): InstallmentPlanLine[] {
  const count = dueDays.length;
  if (!Number.isFinite(totalGnf) || totalGnf < 0 || count === 0) return [];
  const base = Math.floor(totalGnf / count);
  return dueDays.map((days, i) => {
    const isLast = i === count - 1;
    const amount = isLast ? totalGnf - base * (count - 1) : base;
    return {
      index: i + 1,
      label: `Échéance ${i + 1} / ${count} — Scolarité`,
      amountGnf: amount,
      dueDateIso: new Date(startMs + days * 24 * 60 * 60 * 1000).toISOString(),
    };
  });
}

export function computeInstallmentAccessBlocked(
  installments: Array<{ status: string; dueDateIso: string }>,
  graceDays = 7,
  nowMs = Date.now(),
): { blocked: boolean; overdueCount: number; maxDaysLate: number } {
  let overdueCount = 0;
  let maxDaysLate = 0;
  for (const item of installments) {
    if (item.status === 'paid') continue;
    const dueMs = Date.parse(item.dueDateIso);
    if (!Number.isNaN(dueMs) && nowMs > dueMs) {
      const daysLate = Math.floor((nowMs - dueMs) / (24 * 60 * 60 * 1000));
      if (daysLate > 0) {
        overdueCount += 1;
        if (daysLate > maxDaysLate) maxDaysLate = daysLate;
      }
    }
  }
  return {
    blocked: maxDaysLate > graceDays,
    overdueCount,
    maxDaysLate,
  };
}

// ---------------------------------------------------------------------------
// Certification (modèle pédagogique hybride)
// ---------------------------------------------------------------------------

export interface CertificationEvaluationInput {
  moduleCompletionPercent: number;
  webcamAttendancePercent: number;
  minAttendanceRequiredPercent: number;
  onlineQuizAveragePercent: number;
  presentialExamScoreOutOf20: number | null;
  adminValidated: boolean;
}

export interface CertificationEvaluationResult {
  eligible: boolean;
  mention: string | null;
  reasons: string[];
}

export interface FollowUpConditionsInput {
  moduleCompletionPercent: number;
  webcamAttendancePercent: number;
  minAttendanceRequiredPercent: number;
}

/**
 * Ce qui manque à un candidat en matière de suivi constaté : progression des modules et
 * assiduité vérifiée. Chaque motif énonce la valeur relevée et le seuil exigé, pour que
 * l'intéressé sache exactement quoi faire. Même libellé partout où la question se pose.
 */
export function followUpConditions(input: FollowUpConditionsInput): string[] {
  const reasons: string[] = [];
  if (input.moduleCompletionPercent < 100) {
    reasons.push(`Progression des modules : ${input.moduleCompletionPercent} % sur 100 % requis.`);
  }
  if (input.webcamAttendancePercent < input.minAttendanceRequiredPercent) {
    reasons.push(
      `Assiduité vérifiée : ${input.webcamAttendancePercent} % sur ${input.minAttendanceRequiredPercent} % requis.`,
    );
  }
  return reasons;
}

/**
 * Modèle pédagogique hybride, sous forme pure :
 * les quiz en ligne sont strictement formatifs et ne confèrent jamais de validation académique.
 * Seuls l'examen présentiel supervisé, l'assiduité vérifiée et la validation administrative certifient.
 */
export function evaluateAcademicCompletion(input: CertificationEvaluationInput): CertificationEvaluationResult {
  const reasons = followUpConditions(input);
  if (input.presentialExamScoreOutOf20 === null) {
    reasons.push('Évaluation présentielle non encore passée.');
  } else if (input.presentialExamScoreOutOf20 < EXAM_PASS_SCORE) {
    reasons.push(
      `Note à l’examen : ${formatScoreOutOf20(input.presentialExamScoreOutOf20)} ; ${formatScoreOutOf20(EXAM_PASS_SCORE)} requis pour valider.`,
    );
  }
  if (!input.adminValidated) {
    reasons.push('Validation administrative finale en attente.');
  }

  // Remarque : input.onlineQuizAveragePercent n'est volontairement jamais pris en compte.
  const mention =
    reasons.length === 0 && input.presentialExamScoreOutOf20 !== null
      ? mentionForScore(input.presentialExamScoreOutOf20)
      : null;

  return {
    eligible: reasons.length === 0,
    mention,
    reasons,
  };
}

/** Mention à l'examen présentiel, pour une note reçue (10/20 ou plus). */
export function mentionForScore(scoreOutOf20: number): string {
  if (scoreOutOf20 >= 16) return 'Très Bien';
  if (scoreOutOf20 >= 14) return 'Bien';
  if (scoreOutOf20 >= 12) return 'Assez Bien';
  return 'Passable';
}

// ---------------------------------------------------------------------------
// Assiduité et progression
// ---------------------------------------------------------------------------

/**
 * Taux d'assiduité vérifiée : part du temps de suivi qui a été contrôlé par la webcam.
 * Sans aucun suivi le taux vaut 0 : aucune inscription ne démarre à 100 %.
 */
export function computeAttendancePercent(verifiedSeconds: number, watchedSeconds: number): number {
  if (!Number.isFinite(watchedSeconds) || watchedSeconds <= 0) return 0;
  const safeVerified = Number.isFinite(verifiedSeconds) ? Math.max(0, verifiedSeconds) : 0;
  return Math.min(100, Math.max(0, Math.round((Math.min(safeVerified, watchedSeconds) / watchedSeconds) * 100)));
}

export function computeProgressPercent(completedLessonCount: number, totalLessonCount: number): number {
  if (totalLessonCount <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((completedLessonCount / totalLessonCount) * 100)));
}

/** Progression en % arrondie, bornée 0–100 ; renvoie 0 pour un total nul ou invalide. */
export function percentRatio(numerator: number, denominator: number): number {
  return computeProgressPercent(numerator, denominator);
}

/**
 * Déverrouillage séquentiel : une leçon n'est accessible que si toutes les leçons
 * précédentes du cursus (ordre module puis ordre de leçon) sont terminées.
 * Le tout premier contenu reste toujours accessible.
 */
export function isLessonUnlocked(
  orderedLessonIds: readonly number[],
  lessonId: number,
  completedLessonIds: ReadonlySet<number>,
  sequentialUnlock: boolean,
): boolean {
  if (!sequentialUnlock) return true;
  const position = orderedLessonIds.indexOf(lessonId);
  // Une leçon hors du cursus n'est jamais accessible (refus par défaut).
  if (position === -1) return false;
  if (position === 0) return true;
  for (let i = 0; i < position; i += 1) {
    const previous = orderedLessonIds[i];
    if (previous !== undefined && !completedLessonIds.has(previous)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Salle de cours : accès aux leçons et validation
// ---------------------------------------------------------------------------

export type LessonTrack = 'audit' | 'certified';

export type LessonLockReason =
  /** Une leçon précédente du module n'est pas terminée. */
  | 'previous_incomplete'
  /** Contenu réservé à la voie certifiante. */
  | 'audit_locked'
  /** Les auto-évaluations ne sont pas incluses dans la voie d'audit. */
  | 'quiz_in_audit';

/**
 * Leçons ouvertes à une voie d'inscription. La voie d'audit libre n'ouvre ni le contenu
 * réservé à la voie certifiante, ni les auto-évaluations ; les brouillons ne sont jamais ouverts.
 */
export function isLessonOpenToTrack(
  lesson: { kind: string; auditAccessible: boolean; status?: string },
  track: LessonTrack,
): boolean {
  if ((lesson.status ?? 'published') !== 'published') return false;
  if (track === 'certified') return true;
  return lesson.auditAccessible && lesson.kind !== 'quiz';
}

/**
 * Motif de verrouillage d'une leçon pour un étudiant (null si elle est accessible).
 * Dans un module à déverrouillage séquentiel, seules comptent les leçons ouvertes à sa voie :
 * une leçon réservée ne bloque jamais la suite.
 */
export function lessonLockReason(input: {
  lesson: { id: number; kind: string; auditAccessible: boolean; status: string };
  track: LessonTrack;
  moduleSequentialUnlock: boolean;
  openLessonIdsOfModule: readonly number[];
  completedLessonIds: ReadonlySet<number>;
}): LessonLockReason | null {
  const { lesson, track } = input;
  if (!isLessonOpenToTrack(lesson, track)) {
    return track === 'audit' && lesson.status === 'published' && lesson.kind === 'quiz'
      ? 'quiz_in_audit'
      : 'audit_locked';
  }
  const unlocked = isLessonUnlocked(
    input.openLessonIdsOfModule,
    lesson.id,
    input.completedLessonIds,
    input.moduleSequentialUnlock,
  );
  return unlocked ? null : 'previous_incomplete';
}

/** Comment une leçon se valide : temps de suivi, soumission de l'auto-évaluation, ou présence validée. */
export type LessonCompletionRule = 'watch' | 'quiz' | 'presence';

export function lessonCompletionRule(kind: string): LessonCompletionRule {
  if (kind === 'quiz') return 'quiz';
  if (kind === 'webinar') return 'presence';
  return 'watch';
}

/**
 * Temps de suivi exigé pour valider une leçon : part de sa durée fixée par le réglage
 * (80 % par défaut). Ce temps est constaté par le serveur, jamais déclaré par le navigateur.
 */
export function requiredWatchSeconds(durationMinutes: number, watchRatioPercent: number): number {
  const ratio = Math.min(100, Math.max(0, Number.isFinite(watchRatioPercent) ? watchRatioPercent : 0));
  return Math.max(1, Math.ceil((durationMinutes * 60 * ratio) / 100));
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizFeedback {
  id: string;
  /** Option choisie ; -1 si aucune réponse. */
  selected: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
}

/**
 * Correction d'une auto-évaluation (purement formative : elle ne confère aucune validation
 * académique). Une question sans réponse ou une option inexistante compte comme fausse.
 */
export function gradeQuiz(
  questions: readonly QuizQuestion[],
  answers: Readonly<Record<string, number>>,
): { scorePercent: number; correctCount: number; totalQuestions: number; feedback: QuizFeedback[] } {
  let correctCount = 0;
  const feedback = questions.map((question) => {
    const selected = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
    const isCorrect = selected === question.correctIndex && selected !== undefined;
    if (isCorrect) correctCount += 1;
    return {
      id: question.id,
      selected: selected ?? -1,
      correctIndex: question.correctIndex,
      isCorrect,
      explanation: question.explanation,
    };
  });
  return {
    scorePercent: computeProgressPercent(correctCount, questions.length),
    correctCount,
    totalQuestions: questions.length,
    feedback,
  };
}

// ---------------------------------------------------------------------------
// Présentation
// ---------------------------------------------------------------------------

export function formatCurrencyGnf(amount: number): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(rounded)} GNF`;
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  return PAYMENT_METHOD_LABELS[method] ?? method;
}

/** Numéro de document : préfixe-année-valeur paddée (REC-2026-000001). */
export function formatDocumentNumber(prefix: string, year: number, value: number): string {
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}

export function formatScoreOutOf20(score: number): string {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(score)}/20`;
}
