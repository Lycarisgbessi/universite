import { describe, expect, it } from 'vitest';
import {
  buildInstallmentSchedule,
  calculateLockoutDurationMs,
  canRequestOtp,
  computeAttendancePercent,
  computeAuditStatus,
  computeInstallmentAccessBlocked,
  computeProgressPercent,
  evaluateAcademicCompletion,
  formatCurrencyGnf,
  formatDocumentNumber,
  formatScoreOutOf20,
  isLessonUnlocked,
  isOtpExpired,
  validateInternationalPhone,
  validatePasswordPolicy,
} from '../../shared/academicRules.ts';

describe('politique de mot de passe', () => {
  it('exige 12 caractères, majuscule, minuscule, chiffre et caractère spécial', () => {
    expect(validatePasswordPolicy('Court1!').valid).toBe(false);
    expect(validatePasswordPolicy('toutenminuscules123!').valid).toBe(false);
    expect(validatePasswordPolicy('SANSMINUSCULE123!').valid).toBe(false);
    expect(validatePasswordPolicy('SansChiffre!Bonjour').valid).toBe(false);
    expect(validatePasswordPolicy('SansCaractereSpecial2026').valid).toBe(false);
    expect(validatePasswordPolicy('Valmont!Test#2026a').valid).toBe(true);
  });

  it('refuse un mot de passe trop long ou trop répandu', () => {
    expect(validatePasswordPolicy(`Aa1!${'x'.repeat(130)}`).valid).toBe(false);
    expect(validatePasswordPolicy('Password123!').valid).toBe(false);
    expect(validatePasswordPolicy('valmont!2026#edu').valid).toBe(false);
  });
});

describe('téléphone et montants', () => {
  it('accepte les numéros internationaux et refuse le reste', () => {
    expect(validateInternationalPhone('+224 622 45 18 90')).toBe(true);
    expect(validateInternationalPhone('+224664310942')).toBe(true);
    expect(validateInternationalPhone('+33612345678')).toBe(true);
    expect(validateInternationalPhone('622451890')).toBe(false);
    expect(validateInternationalPhone('abc')).toBe(false);
  });

  it('formate les montants en francs guinéens', () => {
    const formatted = formatCurrencyGnf(10500000);
    expect(formatted.endsWith('GNF')).toBe(true);
    expect(formatted).toMatch(/10\s500\s000/);
    expect(formatCurrencyGnf(Number.NaN)).toBe('0 GNF');
  });

  it('formate les numéros de documents et les notes', () => {
    expect(formatDocumentNumber('REC', 2026, 1)).toBe('REC-2026-000001');
    expect(formatDocumentNumber('FAC', 2027, 123456)).toBe('FAC-2027-123456');
    expect(formatScoreOutOf20(16.5)).toBe('16,5/20');
  });
});

describe('verrouillage et limitation des codes', () => {
  it('verrouille de façon progressive après cinq échecs consécutifs', () => {
    expect(calculateLockoutDurationMs(4)).toBe(0);
    expect(calculateLockoutDurationMs(5)).toBe(5 * 60 * 1000);
    expect(calculateLockoutDurationMs(6)).toBe(15 * 60 * 1000);
    expect(calculateLockoutDurationMs(7)).toBe(30 * 60 * 1000);
    expect(calculateLockoutDurationMs(8)).toBe(60 * 60 * 1000);
    expect(calculateLockoutDurationMs(50)).toBe(60 * 60 * 1000);
  });

  it('limite à trois demandes de code par quinze minutes', () => {
    const now = 1_700_000_000_000;
    const blocked = canRequestOtp([now - 60_000, now - 30_000, now - 10_000], now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    const ok = canRequestOtp([now - 60_000, now - 30_000], now);
    expect(ok.allowed).toBe(true);
    expect(ok.remaining).toBe(1);

    expect(isOtpExpired(new Date(now - 1000).toISOString(), now)).toBe(true);
    expect(isOtpExpired(new Date(now + 60_000).toISOString(), now)).toBe(false);
  });
});

describe('voie d’audit', () => {
  const start = '2026-12-01T00:00:00.000Z';

  it('reste active quatorze jours puis expire', () => {
    const day10 = computeAuditStatus(start, 14, Date.parse('2026-12-11T00:00:00.000Z'));
    expect(day10.isActive).toBe(true);
    expect(day10.daysRemaining).toBe(4);

    const day15 = computeAuditStatus(start, 14, Date.parse('2026-12-16T00:00:00.000Z'));
    expect(day15.isActive).toBe(false);
    expect(day15.isExpired).toBe(true);
    expect(day15.daysRemaining).toBe(0);
  });

  it('honore une durée paramétrable', () => {
    expect(computeAuditStatus(start, 30, Date.parse('2026-12-20T00:00:00.000Z')).isExpired).toBe(false);
    expect(computeAuditStatus(start, 7, Date.parse('2026-12-20T00:00:00.000Z')).isExpired).toBe(true);
  });
});

describe('échéanciers', () => {
  it('répartit le total exactement, quel que soit l’arrondi', () => {
    for (const total of [10500000, 13500000, 9000000, 2200000, 1800000, 1, 2, 10000001]) {
      const schedule = buildInstallmentSchedule(total, Date.parse('2026-12-12T00:00:00.000Z'), [0, 45, 90]);
      expect(schedule).toHaveLength(3);
      expect(schedule.reduce((sum, line) => sum + line.amountGnf, 0)).toBe(total);
      expect(schedule[1]!.dueDateIso).toBe('2027-01-26T00:00:00.000Z');
      expect(schedule[2]!.dueDateIso).toBe('2027-03-12T00:00:00.000Z');
    }
  });

  it('ne bloque qu’après la période de grâce', () => {
    const now = Date.parse('2026-12-20T00:00:00.000Z');
    const withinGrace = computeInstallmentAccessBlocked(
      [{ status: 'pending', dueDateIso: '2026-12-16T00:00:00.000Z' }],
      7,
      now,
    );
    expect(withinGrace.blocked).toBe(false);
    expect(withinGrace.maxDaysLate).toBe(4);

    const pastGrace = computeInstallmentAccessBlocked(
      [{ status: 'pending', dueDateIso: '2026-12-10T00:00:00.000Z' }],
      7,
      now,
    );
    expect(pastGrace.blocked).toBe(true);
    expect(pastGrace.maxDaysLate).toBe(10);

    const paidLate = computeInstallmentAccessBlocked(
      [{ status: 'paid', dueDateIso: '2026-12-10T00:00:00.000Z' }],
      7,
      now,
    );
    expect(paidLate.blocked).toBe(false);
  });
});

describe('certification (modèle hybride)', () => {
  it('ignore les quiz en ligne et exige examen présentiel, assiduité et validation', () => {
    const highQuizNoExam = evaluateAcademicCompletion({
      moduleCompletionPercent: 100,
      webcamAttendancePercent: 95,
      minAttendanceRequiredPercent: 75,
      onlineQuizAveragePercent: 100,
      presentialExamScoreOutOf20: null,
      adminValidated: false,
    });
    expect(highQuizNoExam.eligible).toBe(false);

    const passing = evaluateAcademicCompletion({
      moduleCompletionPercent: 100,
      webcamAttendancePercent: 85,
      minAttendanceRequiredPercent: 75,
      onlineQuizAveragePercent: 0,
      presentialExamScoreOutOf20: 15.5,
      adminValidated: true,
    });
    expect(passing.eligible).toBe(true);
    expect(passing.mention).toBe('Bien');
  });

  it('attribue les mentions et refuse en dessous de 10/20', () => {
    const base = {
      moduleCompletionPercent: 100,
      webcamAttendancePercent: 90,
      minAttendanceRequiredPercent: 75,
      onlineQuizAveragePercent: 0,
      presentialExamScoreOutOf20: null as number | null,
      adminValidated: true,
    };
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 17 }).mention).toBe('Très Bien');
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 14 }).mention).toBe('Bien');
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 12 }).mention).toBe('Assez Bien');
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 10 }).mention).toBe('Passable');
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 9.99 }).eligible).toBe(false);
    expect(evaluateAcademicCompletion({ ...base, moduleCompletionPercent: 99 }).eligible).toBe(false);
  });
});

describe('assiduité et progression', () => {
  it('donne 0 % d’assiduité sans aucun suivi', () => {
    expect(computeAttendancePercent(0, 0)).toBe(0);
    expect(computeAttendancePercent(0, 600)).toBe(0);
    expect(computeAttendancePercent(300, 600)).toBe(50);
    expect(computeAttendancePercent(900, 600)).toBe(100);
  });

  it('calcule une progression bornée', () => {
    expect(computeProgressPercent(0, 10)).toBe(0);
    expect(computeProgressPercent(3, 4)).toBe(75);
    expect(computeProgressPercent(10, 10)).toBe(100);
    expect(computeProgressPercent(0, 0)).toBe(0);
  });

  it('applique le déverrouillage séquentiel', () => {
    const order = [1, 2, 3, 4];
    const done = new Set([1]);
    expect(isLessonUnlocked(order, 1, done, true)).toBe(true);
    expect(isLessonUnlocked(order, 2, done, true)).toBe(true);
    expect(isLessonUnlocked(order, 3, done, true)).toBe(false);
    expect(isLessonUnlocked(order, 3, done, false)).toBe(true);
    expect(isLessonUnlocked(order, 99, done, true)).toBe(false);
  });
});
