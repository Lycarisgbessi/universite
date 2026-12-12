import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePasswordPolicy,
  validateInternationalPhone,
  calculateLockoutDurationMs,
  canRequestOtp,
  isOtpExpired,
  computeAuditStatus,
  computeInstallmentAccessBlocked,
  evaluateAcademicCompletion,
  formatCurrencyGnf,
} from './academicRules';

test('password policy enforces 12+ chars, upper, lower, digit, special', () => {
  assert.equal(validatePasswordPolicy('Short1!').valid, false);
  assert.equal(validatePasswordPolicy('alllowercase123!').valid, false);
  assert.equal(validatePasswordPolicy('NoSpecialChar123').valid, false);
  assert.equal(validatePasswordPolicy('Valmont!2026#Edu').valid, true);
});

test('international phone validation accepts Guinean +224 and E.164 formats and rejects invalid ones', () => {
  assert.equal(validateInternationalPhone('+224 622 45 18 90'), true);
  assert.equal(validateInternationalPhone('+224664310942'), true);
  assert.equal(validateInternationalPhone('+33612345678'), true);
  assert.equal(validateInternationalPhone('622451890'), false);
  assert.equal(validateInternationalPhone('abc'), false);
});

test('Guinean franc (GNF) formatter outputs tabular readable amounts in GNF', () => {
  const formatted = formatCurrencyGnf(10500000);
  assert.equal(formatted.endsWith('GNF'), true);
  assert.equal(formatted.includes('10') && formatted.includes('500') && formatted.includes('000'), true);
});

test('brute-force lockout escalates after 5 consecutive failures', () => {
  assert.equal(calculateLockoutDurationMs(4), 0);
  assert.equal(calculateLockoutDurationMs(5), 5 * 60 * 1000);
  assert.equal(calculateLockoutDurationMs(6), 15 * 60 * 1000);
  assert.equal(calculateLockoutDurationMs(8), 60 * 60 * 1000);
});

test('OTP regeneration limits to 3 requests per 15 minutes', () => {
  const now = 1_700_000_000_000;
  const threeRecent = [now - 60_000, now - 30_000, now - 10_000];
  const blocked = canRequestOtp(threeRecent, now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  const twoRecent = [now - 60_000, now - 30_000];
  const ok = canRequestOtp(twoRecent, now);
  assert.equal(ok.allowed, true);
  assert.equal(ok.remaining, 1);

  assert.equal(isOtpExpired(new Date(now - 1000).toISOString(), now), true);
  assert.equal(isOtpExpired(new Date(now + 60000).toISOString(), now), false);
});

test('14-day audit track expires cleanly after 14 days', () => {
  const start = '2026-12-01T00:00:00.000Z';
  const day10 = Date.parse('2026-12-11T00:00:00.000Z');
  const active = computeAuditStatus(start, 14, day10);
  assert.equal(active.isActive, true);
  assert.equal(active.daysRemaining, 4);

  const day15 = Date.parse('2026-12-16T00:00:00.000Z');
  const expired = computeAuditStatus(start, 14, day15);
  assert.equal(expired.isActive, false);
  assert.equal(expired.isExpired, true);
  assert.equal(expired.daysRemaining, 0);
});

test('installment overdue blocking triggers only past grace days', () => {
  const now = Date.parse('2026-12-20T00:00:00.000Z');
  const withinGrace = computeInstallmentAccessBlocked(
    [{ status: 'pending', dueDateIso: '2026-12-16T00:00:00.000Z' }],
    7,
    now
  );
  assert.equal(withinGrace.blocked, false);
  assert.equal(withinGrace.maxDaysLate, 4);

  const pastGrace = computeInstallmentAccessBlocked(
    [{ status: 'pending', dueDateIso: '2026-12-10T00:00:00.000Z' }],
    7,
    now
  );
  assert.equal(pastGrace.blocked, true);
  assert.equal(pastGrace.maxDaysLate, 10);
});

test('hybrid academic completion ignores online quizzes and requires presential exam + webcam + admin', () => {
  const highQuizNoExam = evaluateAcademicCompletion({
    moduleCompletionPercent: 100,
    webcamAttendancePercent: 95,
    minAttendanceRequiredPercent: 75,
    onlineQuizAveragePercent: 100,
    presentialExamScoreOutOf20: null,
    adminValidated: false,
  });
  assert.equal(highQuizNoExam.eligible, false);

  const zeroQuizPassingExam = evaluateAcademicCompletion({
    moduleCompletionPercent: 100,
    webcamAttendancePercent: 85,
    minAttendanceRequiredPercent: 75,
    onlineQuizAveragePercent: 0,
    presentialExamScoreOutOf20: 15.5,
    adminValidated: true,
  });
  assert.equal(zeroQuizPassingExam.eligible, true);
  assert.equal(zeroQuizPassingExam.mention, 'Bien');
});
