export type UserRole = 'student' | 'auditor' | 'teacher' | 'pedagogical_lead' | 'finance' | 'admin';

export type AcademicStatus = 'prospect' | 'candidat' | 'etudiant_admis' | 'auditeur' | 'diplome';

export type ProgramType = 'cursus' | 'ponctuelle';

export type PaymentMethod =
  | 'orange_money'
  | 'mtn_momo'
  | 'moov_money'
  | 'wave'
  | 'virement'
  | 'carte_stripe';

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

export function validatePasswordPolicy(password: string): PasswordValidationResult {
  const errors: string[] = [];
  if (typeof password !== 'string' || password.length < 12) {
    errors.push('Minimum 12 caractères requis.');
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
  // Progressive temporary lockout starting at 5 failures: 5 min, 15 min, 30 min, 60 min max
  const tier = Math.min(consecutiveFailures - 5, 3);
  const minutesByTier = [5, 15, 30, 60];
  return minutesByTier[tier] * 60 * 1000;
}

export function canRequestOtp(
  recentRequestTimestampsMs: number[],
  nowMs: number,
  maxPerWindow = 3,
  windowMs = 15 * 60 * 1000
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

export interface AuditStatusResult {
  isActive: boolean;
  isExpired: boolean;
  daysRemaining: number;
  expiresAtIso: string;
}

export function computeAuditStatus(
  startedAtIso: string,
  durationDays = 14,
  nowMs = Date.now()
): AuditStatusResult {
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

export interface InstallmentItem {
  index: number;
  label: string;
  amount: number;
  dueDateIso: string;
  status: 'paid' | 'pending' | 'overdue';
}

export function computeInstallmentAccessBlocked(
  installments: Array<{ status: string; dueDateIso: string }>,
  graceDays = 7,
  nowMs = Date.now()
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

/**
 * Pure hybrid pedagogical model:
 * Online quizzes are strictly formative (self-assessment) and NEVER confer academic validation.
 * Only supervised presential exams + verified attendance + admin validation grant certification.
 */
export function evaluateAcademicCompletion(
  input: CertificationEvaluationInput
): CertificationEvaluationResult {
  const reasons: string[] = [];

  if (input.moduleCompletionPercent < 100) {
    reasons.push('Progression des modules inférieure à 100 %.');
  }
  if (input.webcamAttendancePercent < input.minAttendanceRequiredPercent) {
    reasons.push(
      `Assiduité webcam (${input.webcamAttendancePercent}%) inférieure au seuil requis (${input.minAttendanceRequiredPercent}%).`
    );
  }
  if (input.presentialExamScoreOutOf20 === null) {
    reasons.push('Évaluation présentielle non encore passée.');
  } else if (input.presentialExamScoreOutOf20 < 10) {
    reasons.push(`Note présentielle (${input.presentialExamScoreOutOf20}/20) inférieure à 10/20.`);
  }
  if (!input.adminValidated) {
    reasons.push('Validation administrative finale en attente.');
  }

  // Note: input.onlineQuizAveragePercent is intentionally NOT checked for eligibility!
  let mention: string | null = null;
  if (reasons.length === 0 && input.presentialExamScoreOutOf20 !== null) {
    if (input.presentialExamScoreOutOf20 >= 16) mention = 'Très Bien';
    else if (input.presentialExamScoreOutOf20 >= 14) mention = 'Bien';
    else if (input.presentialExamScoreOutOf20 >= 12) mention = 'Assez Bien';
    else mention = 'Passable';
  }

  return {
    eligible: reasons.length === 0,
    mention,
    reasons,
  };
}

export function formatCurrencyGnf(amount: number): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(rounded)} GNF`;
}

// Preserved alias so existing imports remain compatible across frontend and backend
export const formatCurrencyXof = formatCurrencyGnf;

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'orange_money':
      return 'Orange Money Guinée';
    case 'mtn_momo':
      return 'MTN Mobile Money (Guinée)';
    case 'moov_money':
      return 'Moov Money';
    case 'wave':
      return 'Wave / PayCard';
    case 'virement':
      return 'Virement bancaire (Guinée / Int.)';
    case 'carte_stripe':
      return 'Carte bancaire (Stripe)';
  }
}
