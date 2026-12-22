import { gradeQuiz } from '../../shared/academicRules.ts';
import type { LessonCompletionDto, QuizResultDto, QuizReviewDto } from '../../shared/api/lms.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import type { Db } from '../db/client.ts';
import * as enrollments from '../db/repositories/enrollments.ts';
import { insertRow } from '../db/query-builder.ts';
import type { EnrollmentRow } from '../db/repositories/enrollments.ts';
import { badRequest, forbidden, tooManyRequests, unprocessable } from '../errors.ts';
import { logger } from '../logger.ts';
import { QuizSchema, QuizSubmissionSchema, type Quiz, type QuizSubmission } from '../schemas/lms.ts';
import { refreshProgress } from './enrollments.ts';
import { assertLessonUnlocked, nextOpenLessonId } from './room.ts';
import type { LessonContext } from './room.ts';

/**
 * Validation des leçons : décidée par le serveur à partir de ce qu'il a constaté (temps de
 * suivi, auto-évaluation soumise), jamais à partir de ce que déclare le navigateur.
 */

const QUIZ_ATTEMPTS_PER_10_MINUTES = 20;
const QUIZ_NOTICE =
  'Auto-évaluation formative uniquement : elle ne confère aucune validation académique ni crédit ECTS.';

/** Un inscrit seul progresse : l'équipe consulte le contenu sans suivi. */
function enrollmentOf(context: LessonContext): EnrollmentRow {
  if (context.access.viewer !== 'student') {
    throw forbidden('La progression et le suivi de présence sont réservés aux personnes inscrites.');
  }
  return context.access.enrollment;
}

/** L'auto-évaluation telle qu'elle est enregistrée avec la leçon ; indisponible si elle est mal formée. */
function quizOf(context: LessonContext): Quiz {
  const parsed = QuizSchema.safeParse(context.lesson.quiz_json);
  if (!parsed.success) {
    // Contenu mal formé : c'est à l'équipe pédagogique de le corriger, pas à l'étudiant.
    logger.error({ lessonId: context.lesson.id }, 'Auto-évaluation mal formée');
    throw unprocessable('Cette auto-évaluation est temporairement indisponible.', {
      reason: 'quiz_unavailable',
    });
  }
  return parsed.data;
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds} s`;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds}`;
}

interface ProgressUpdate {
  completedLessonIds: number[];
  progressPercent: number;
}

/** Termine la leçon (sans doublon) et recalcule la progression, dans la même transaction. */
async function recordCompletion(db: Db, context: LessonContext): Promise<ProgressUpdate> {
  const enrollment = enrollmentOf(context);
  return db.tx(async (tx) => {
    // Les validations d'un même compte sont traitées l'une après l'autre.
    await tx.execute('SELECT id FROM enrollments WHERE id = $1 FOR UPDATE', [enrollment.id]);
    await tx.execute(
      `INSERT INTO lesson_completions (enrollment_id, lesson_id, watched_seconds)
       VALUES ($1, $2, $3) ON CONFLICT (enrollment_id, lesson_id) DO NOTHING`,
      [enrollment.id, context.lesson.id, context.watchedSeconds],
    );
    const progressPercent = await refreshProgress(tx, enrollment.id);
    return {
      completedLessonIds: (await enrollments.completedLessonIds(tx, [enrollment.id])).get(enrollment.id) ?? [],
      progressPercent,
    };
  });
}

/**
 * Termine une leçon exigeant du temps de suivi : le temps constaté par le serveur doit atteindre
 * la part de la durée fixée par le réglage. Les auto-évaluations se valident en les soumettant,
 * et la présence aux classes virtuelles est validée par l'enseignant.
 */
export async function completeLesson(db: Db, context: LessonContext): Promise<LessonCompletionDto> {
  enrollmentOf(context);
  assertLessonUnlocked(context);

  if (context.rule === 'quiz') {
    throw unprocessable('Cette auto-évaluation se valide en la soumettant.', { reason: 'quiz_required' });
  }
  if (context.rule === 'presence') {
    throw unprocessable('La présence à cette classe virtuelle est validée par l’enseignant : elle ne se déclare pas.', {
      reason: 'presence_required',
    });
  }
  if (context.watchedSeconds < context.requiredSeconds) {
    throw unprocessable(
      `Le temps de suivi constaté est insuffisant : il reste encore ${formatDuration(
        context.requiredSeconds - context.watchedSeconds,
      )} avant de pouvoir valider cette leçon.`,
      {
        reason: 'watch_time_insufficient',
        watchedSeconds: context.watchedSeconds,
        requiredSeconds: context.requiredSeconds,
      },
    );
  }

  const update = await recordCompletion(db, context);
  return {
    lessonId: context.lesson.id,
    completed: true,
    progressPercent: update.progressPercent,
    completedLessonIds: update.completedLessonIds,
    nextLessonId: await nextOpenLessonId(db, context.program.id, context.track, update.completedLessonIds),
  };
}

/** Corrige une auto-évaluation soumise, l'enregistre et valide la leçon. */
export async function submitQuizAttempt(
  db: Db,
  context: LessonContext,
  submission: QuizSubmission,
): Promise<QuizResultDto> {
  const enrollment = enrollmentOf(context);
  assertLessonUnlocked(context);
  if (context.lesson.kind !== 'quiz') {
    throw badRequest('Cette leçon n’est pas une auto-évaluation.');
  }

  const quiz = quizOf(context);

  const limit = await consumeRateLimit(
    db,
    `quiz-attempt:${context.user.id}:${context.lesson.id}`,
    QUIZ_ATTEMPTS_PER_10_MINUTES,
    10 * 60_000,
  );
  if (!limit.allowed) {
    throw tooManyRequests('Trop de tentatives rapprochées. Réessayez dans un instant.', limit.retryAfterSeconds);
  }

  const graded = gradeQuiz(quiz, submission.answers);
  const saved = await db.tx(async (tx) => {
    await tx.execute('SELECT id FROM enrollments WHERE id = $1 FOR UPDATE', [enrollment.id]);
    const attempt = await insertRow<{ id: number }>(
      tx,
      'quiz_attempts',
      {
        user_id: context.user.id,
        enrollment_id: enrollment.id,
        lesson_id: context.lesson.id,
        program_id: context.program.id,
        score_percent: graded.scorePercent,
        answers_json: submission.answers,
      },
      { jsonColumns: ['answers_json'], returning: 'id' },
    );
    await tx.execute(
      `INSERT INTO lesson_completions (enrollment_id, lesson_id, watched_seconds)
       VALUES ($1, $2, 0) ON CONFLICT (enrollment_id, lesson_id) DO NOTHING`,
      [enrollment.id, context.lesson.id],
    );
    const progressPercent = await refreshProgress(tx, enrollment.id);
    return {
      attemptId: attempt.id,
      progressPercent,
      completedLessonIds: (await enrollments.completedLessonIds(tx, [enrollment.id])).get(enrollment.id) ?? [],
    };
  });

  return {
    attemptId: saved.attemptId,
    scorePercent: graded.scorePercent,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    feedback: graded.feedback,
    academicValidationConferred: false,
    notice: QUIZ_NOTICE,
    completed: true,
    progressPercent: saved.progressPercent,
    nextLessonId: await nextOpenLessonId(db, context.program.id, context.track, saved.completedLessonIds),
  };
}

/**
 * Correction de la dernière tentative, recalculée à partir des réponses enregistrées : son
 * auteur peut relire son corrigé après coup. Aucune valeur renvoyée tant que rien n'a été soumis.
 */
export async function reviewLatestQuizAttempt(db: Db, context: LessonContext): Promise<QuizReviewDto | null> {
  const enrollment = enrollmentOf(context);
  assertLessonUnlocked(context);
  if (context.lesson.kind !== 'quiz') {
    throw badRequest('Cette leçon n’est pas une auto-évaluation.');
  }
  const quiz = quizOf(context);

  const attempt = await db.one<{ id: number; created_at: Date; answers_json: unknown }>(
    `SELECT id, created_at, answers_json FROM quiz_attempts
     WHERE user_id = $1 AND enrollment_id = $2 AND lesson_id = $3 ORDER BY id DESC LIMIT 1`,
    [context.user.id, enrollment.id, context.lesson.id],
  );
  if (!attempt) return null;

  const stored = QuizSubmissionSchema.safeParse({ answers: attempt.answers_json });
  const graded = gradeQuiz(quiz, stored.success ? stored.data.answers : {});
  return {
    attemptId: attempt.id,
    attemptedAt: attempt.created_at.toISOString(),
    scorePercent: graded.scorePercent,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    feedback: graded.feedback,
    academicValidationConferred: false,
    notice: QUIZ_NOTICE,
  };
}
