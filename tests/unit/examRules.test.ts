import { describe, expect, it } from 'vitest';
import { mentionForScore } from '../../shared/academicRules.ts';
import {
  canTransitionExamSession,
  certificateDocTypeOf,
  drawVerificationSuffix,
  earliestExamStart,
  examRegistrationOpen,
  hoursFromSeconds,
  nextExamReminderStage,
  parseVerificationCode,
  reminderDaysDescending,
  verificationCodeOf,
} from '../../shared/examRules.ts';

const at = (iso: string): Date => new Date(iso);
const NOW = at('2026-12-18T10:00:00Z');
/** Date à `days` jours de maintenant (négatif : passée). */
const inDays = (days: number): Date => new Date(NOW.getTime() + days * 86_400_000);
const scheduled = (sessionAt: Date) => ({ status: 'scheduled' as const, session_at: sessionAt });

describe('examens : états d’une session', () => {
  it('ne suit que les transitions légales ; terminée ou annulée, une session ne change plus', () => {
    expect(canTransitionExamSession('scheduled', 'ongoing')).toBe(true);
    expect(canTransitionExamSession('scheduled', 'cancelled')).toBe(true);
    expect(canTransitionExamSession('scheduled', 'completed')).toBe(false);
    expect(canTransitionExamSession('ongoing', 'completed')).toBe(true);
    expect(canTransitionExamSession('ongoing', 'cancelled')).toBe(true);
    expect(canTransitionExamSession('ongoing', 'scheduled')).toBe(false);
    for (const status of ['completed', 'cancelled'] as const) {
      for (const target of ['scheduled', 'ongoing', 'completed', 'cancelled'] as const) {
        expect(canTransitionExamSession(status, target)).toBe(false);
      }
    }
  });

  it('délivre un diplôme aux cursus, un certificat aux formations ponctuelles', () => {
    expect(certificateDocTypeOf('cursus')).toBe('diplome');
    expect(certificateDocTypeOf('ponctuelle')).toBe('certificat');
  });

  it('attribue la mention à la note, dans les deux sens de la frontière', () => {
    expect(mentionForScore(9.99)).toBe('Passable');
    expect(mentionForScore(10)).toBe('Passable');
    expect(mentionForScore(11.99)).toBe('Passable');
    expect(mentionForScore(12)).toBe('Assez Bien');
    expect(mentionForScore(13.99)).toBe('Assez Bien');
    expect(mentionForScore(14)).toBe('Bien');
    expect(mentionForScore(15.99)).toBe('Bien');
    expect(mentionForScore(16)).toBe('Très Bien');
    expect(mentionForScore(20)).toBe('Très Bien');
  });
});

describe('examens : fenêtre d’inscription', () => {
  it("s'ouvre jusqu’à la clôture, puis se ferme ; une session démarrée n'inscrit plus", () => {
    expect(examRegistrationOpen(scheduled(inDays(10)), 48, NOW)).toBe(true);
    expect(examRegistrationOpen(scheduled(new Date(NOW.getTime() + 49 * 3_600_000)), 48, NOW)).toBe(true);
    expect(examRegistrationOpen(scheduled(new Date(NOW.getTime() + 47 * 3_600_000)), 48, NOW)).toBe(false);
    expect(examRegistrationOpen(scheduled(inDays(-1)), 48, NOW)).toBe(false);
    expect(examRegistrationOpen({ ...scheduled(inDays(10)), status: 'ongoing' }, 48, NOW)).toBe(false);
    expect(examRegistrationOpen({ ...scheduled(inDays(10)), status: 'cancelled' }, 48, NOW)).toBe(false);
  });

  it('fixe le plus tôt où une session peut se tenir : juste après la clôture', () => {
    expect(earliestExamStart(48, NOW).getTime()).toBe(NOW.getTime() + 48 * 3_600_000);
  });
});

describe('examens : relances de convocation', () => {
  it('n’attend que les paliers dont la date n’est pas encore passée', () => {
    const days = reminderDaysDescending([7, 14]);
    expect(days).toEqual([14, 7]);
    // À 20 jours : rien n’est passé, le premier palier (14 jours) est le prochain.
    expect(nextExamReminderStage(days, inDays(20), NOW)).toBe(0);
    // À 10 jours : le palier de 14 jours est passé, reste celui de 7 jours.
    expect(nextExamReminderStage(days, inDays(10), NOW)).toBe(1);
    // À 5 jours : tout est passé, plus aucune relance — on ne rattrape pas en double.
    expect(nextExamReminderStage(days, inDays(5), NOW)).toBe(2);
    expect(nextExamReminderStage(days, inDays(1), NOW)).toBe(2);
    expect(nextExamReminderStage(days, inDays(-1), NOW)).toBe(2);
  });

  it('ne relance pas d’un palier de zéro jour', () => {
    expect(nextExamReminderStage([14, 0], inDays(3), NOW)).toBe(1);
    expect(nextExamReminderStage([], inDays(3), NOW)).toBe(0);
  });
});

describe('examens : volume horaire', () => {
  it('compte les heures au dixième, et jamais en dessous de zéro', () => {
    expect(hoursFromSeconds(0)).toBe(0);
    // 45 minutes font 0,8 heure ; 1 h 15 s'arrondit à 1,3 ; 12 h 30 tombe juste.
    expect(hoursFromSeconds(2700)).toBe(0.8);
    expect(hoursFromSeconds(4500)).toBe(1.3);
    expect(hoursFromSeconds(45000)).toBe(12.5);
    expect(hoursFromSeconds(3600 * 40 + 1800)).toBe(40.5);
    expect(hoursFromSeconds(-600)).toBe(0);
    expect(hoursFromSeconds(Number.NaN)).toBe(0);
  });
});

describe('certificats : code de vérification', () => {
  it('lit le numéro seul, ou le numéro et son suffixe, sans tenir compte de la casse', () => {
    expect(parseVerificationCode('CERT-2026-000042')).toEqual({ number: 'CERT-2026-000042', suffix: null });
    expect(parseVerificationCode(' cert-2026-000042-AB3CD9 ')).toEqual({
      number: 'CERT-2026-000042',
      suffix: 'AB3CD9',
    });
    expect(verificationCodeOf('CERT-2026-000042', 'AB3CD9')).toBe('CERT-2026-000042-AB3CD9');
  });

  it('refuse tout ce qui n’est pas un numéro de document', () => {
    for (const code of ['', 'CERT-2026-42', 'CERT-2026-000042-', 'XXXX', 'CERT-26-000042', 'CER-2026-000042', 'a/b']) {
      expect(parseVerificationCode(code), code).toBeNull();
    }
  });

  it('tire un suffixe de six signes sans ambiguïté, parmi trente-deux possibles', () => {
    expect(drawVerificationSuffix(() => new Uint8Array(6))).toBe('AAAAAA');
    expect(drawVerificationSuffix(() => new Uint8Array([255, 255, 255, 255, 255, 255]))).toBe('999999');
    expect(drawVerificationSuffix(() => new Uint8Array([32, 0, 0, 0, 0, 0]))).toBe('AAAAAA');
    const drawn = drawVerificationSuffix(() => new Uint8Array([1, 7, 8, 19, 24, 30]));
    expect(drawn).toBe('BHJV28');
    expect(drawn).toHaveLength(6);
  });
});
