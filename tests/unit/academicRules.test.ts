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
  followUpConditions,
  formatCurrencyGnf,
  formatDocumentNumber,
  formatScoreOutOf20,
  gradeQuiz,
  isLessonOpenToTrack,
  isLessonUnlocked,
  isOtpExpired,
  lessonCompletionRule,
  lessonLockReason,
  requiredWatchSeconds,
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

  it('énonce chaque motif avec la valeur relevée et le seuil exigé, sans en oublier ni en doubler', () => {
    const base = {
      moduleCompletionPercent: 100,
      webcamAttendancePercent: 90,
      minAttendanceRequiredPercent: 75,
      onlineQuizAveragePercent: 0,
      presentialExamScoreOutOf20: 14 as number | null,
      adminValidated: true,
    };
    // Tout est réuni : aucun motif.
    expect(followUpConditions({ ...base, moduleCompletionPercent: 100 })).toEqual([]);
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 12 }).reasons).toEqual([]);
    // Chaque condition manque tour à tour, et dit ce qu'il faudrait.
    expect(evaluateAcademicCompletion({ ...base, moduleCompletionPercent: 60 }).reasons).toEqual([
      'Progression des modules : 60 % sur 100 % requis.',
    ]);
    expect(evaluateAcademicCompletion({ ...base, webcamAttendancePercent: 50 }).reasons).toEqual([
      'Assiduité vérifiée : 50 % sur 75 % requis.',
    ]);
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 9.75 }).reasons).toEqual([
      'Note à l’examen : 9,75/20 ; 10/20 requis pour valider.',
    ]);
    expect(evaluateAcademicCompletion({ ...base, adminValidated: false }).reasons).toEqual([
      'Validation administrative finale en attente.',
    ]);
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: null }).reasons).toEqual([
      'Évaluation présentielle non encore passée.',
    ]);
    // Un seuil atteint exactement n'est pas un motif.
    expect(
      followUpConditions({
        moduleCompletionPercent: 100,
        webcamAttendancePercent: 75,
        minAttendanceRequiredPercent: 75,
      }),
    ).toEqual([]);
    expect(evaluateAcademicCompletion({ ...base, presentialExamScoreOutOf20: 10 }).eligible).toBe(true);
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

describe('salle de cours : leçons ouvertes et verrous', () => {
  const lesson = { id: 3, kind: 'text', auditAccessible: true, status: 'published' };

  it('n’ouvre à la voie d’audit ni le contenu réservé, ni les auto-évaluations, ni aucun brouillon', () => {
    expect(isLessonOpenToTrack({ kind: 'video', auditAccessible: true }, 'certified')).toBe(true);
    expect(isLessonOpenToTrack({ kind: 'video', auditAccessible: false }, 'certified')).toBe(true);
    expect(isLessonOpenToTrack({ kind: 'quiz', auditAccessible: false }, 'certified')).toBe(true);
    expect(isLessonOpenToTrack({ kind: 'video', auditAccessible: true }, 'audit')).toBe(true);
    expect(isLessonOpenToTrack({ kind: 'video', auditAccessible: false }, 'audit')).toBe(false);
    expect(isLessonOpenToTrack({ kind: 'quiz', auditAccessible: true }, 'audit')).toBe(false);
    // Statut absent : publié par défaut ; brouillon : jamais ouvert, quelle que soit la voie.
    expect(isLessonOpenToTrack({ kind: 'text', auditAccessible: true }, 'audit')).toBe(true);
    for (const track of ['audit', 'certified'] as const) {
      expect(isLessonOpenToTrack({ ...lesson, status: 'draft' }, track)).toBe(false);
    }
  });

  it('verrouille dans l’ordre du module, en ne comptant que les leçons ouvertes à la voie', () => {
    const done = new Set([1]);
    const lockOf = (track: 'audit' | 'certified', openLessonIdsOfModule: number[], moduleSequentialUnlock = true) =>
      lessonLockReason({
        lesson,
        track,
        moduleSequentialUnlock,
        openLessonIdsOfModule,
        completedLessonIds: done,
      });
    // Chapitre 2 réservé : ouvert en voie certifiante, il bloque le chapitre 3…
    expect(lockOf('certified', [1, 2, 3])).toBe('previous_incomplete');
    // …sauté en voie d'audit, il ne bloque plus rien.
    expect(lockOf('audit', [1, 3])).toBeNull();
    // Sans déverrouillage séquentiel, tout le module est ouvert.
    expect(lockOf('certified', [1, 2, 3], false)).toBeNull();
    // Une leçon hors du module n'est jamais accessible par défaut.
    expect(lockOf('certified', [1, 2])).toBe('previous_incomplete');
  });

  it('distingue un contenu fermé à la voie d’une étape précédente non terminée', () => {
    // Le chapitre 3 suit deux chapitres terminés : il est ouvert, sauf si la voie le lui ferme.
    const input = {
      track: 'audit' as const,
      openLessonIdsOfModule: [1, 2, 3],
      completedLessonIds: new Set([1, 2]),
    };
    expect(lessonLockReason({ ...input, lesson, moduleSequentialUnlock: true })).toBeNull();
    // Une étape précédente non terminée : verrou de séquence…
    expect(lessonLockReason({ ...input, completedLessonIds: new Set([1]), lesson, moduleSequentialUnlock: true })).toBe(
      'previous_incomplete',
    );
    // …tandis qu'un contenu fermé à la voie porte son propre motif, quoi qu'il en soit de la séquence.
    expect(
      lessonLockReason({ ...input, lesson: { ...lesson, auditAccessible: false }, moduleSequentialUnlock: true }),
    ).toBe('audit_locked');
    expect(
      lessonLockReason({
        ...input,
        completedLessonIds: new Set<number>(),
        lesson: { ...lesson, kind: 'quiz' },
        moduleSequentialUnlock: true,
      }),
    ).toBe('quiz_in_audit');
  });

  it('fixe le temps de suivi exigé à une part de la durée, jamais moins d’une seconde', () => {
    expect(requiredWatchSeconds(15, 80)).toBe(720);
    expect(requiredWatchSeconds(2, 80)).toBe(96);
    expect(requiredWatchSeconds(2, 33)).toBe(40);
    // Un réglage hors bornes ne peut ni annuler ni dépasser la durée de la leçon.
    expect(requiredWatchSeconds(10, 150)).toBe(600);
    expect(requiredWatchSeconds(1, 0)).toBe(1);
    expect(requiredWatchSeconds(10, Number.NaN)).toBe(1);
  });

  it('valide par le temps, par la soumission ou par la présence selon la nature de la leçon', () => {
    expect(lessonCompletionRule('video')).toBe('watch');
    expect(lessonCompletionRule('document')).toBe('watch');
    expect(lessonCompletionRule('text')).toBe('watch');
    expect(lessonCompletionRule('link')).toBe('watch');
    expect(lessonCompletionRule('quiz')).toBe('quiz');
    expect(lessonCompletionRule('webinar')).toBe('presence');
  });
});

describe('salle de cours : correction d’une auto-évaluation', () => {
  const questions = [
    { id: 'q1', question: 'A ?', options: ['a', 'b'], correctIndex: 1, explanation: 'Parce que A.' },
    { id: 'q2', question: 'B ?', options: ['a', 'b', 'c'], correctIndex: 0, explanation: 'Parce que B.' },
    { id: 'q3', question: 'C ?', options: ['a', 'b'], correctIndex: 1, explanation: 'Parce que C.' },
  ];

  it('corrige chaque question et rend son explication', () => {
    const graded = gradeQuiz(questions, { q1: 1, q2: 2, q3: 99 });
    expect(graded).toMatchObject({ scorePercent: 33, correctCount: 1, totalQuestions: 3 });
    expect(graded.feedback).toEqual([
      { id: 'q1', selected: 1, correctIndex: 1, isCorrect: true, explanation: 'Parce que A.' },
      { id: 'q2', selected: 2, correctIndex: 0, isCorrect: false, explanation: 'Parce que B.' },
      { id: 'q3', selected: 99, correctIndex: 1, isCorrect: false, explanation: 'Parce que C.' },
    ]);
  });

  it('compte fausse toute question sans réponse, sans jamais lire une propriété héritée', () => {
    const none = gradeQuiz(questions, {});
    expect(none).toMatchObject({ scorePercent: 0, correctCount: 0, totalQuestions: 3 });
    expect(none.feedback.map((item) => item.selected)).toEqual([-1, -1, -1]);

    const inherited: Record<string, number> = Object.create({ q1: 1, q2: 0, q3: 1 });
    expect(gradeQuiz(questions, inherited).correctCount).toBe(0);
    expect(gradeQuiz(questions, { q1: 1 }).feedback.map((item) => item.isCorrect)).toEqual([true, false, false]);
  });
});
