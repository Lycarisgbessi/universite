import { z } from 'zod';
import { PositiveId } from './common.ts';

/** Une question d'auto-évaluation, telle qu'elle est enregistrée avec la leçon. */
export const QuizQuestionSchema = z.object({
  id: z.string().trim().min(1, 'Identifiant de question obligatoire.').max(40),
  question: z.string().trim().min(1, 'Énoncé de la question obligatoire.').max(1000),
  options: z.array(z.string().trim().min(1).max(500)).min(2, 'Au moins deux options sont requises.').max(10),
  correctIndex: z.number({ error: 'Réponse correcte invalide.' }).int().min(0).max(9),
  explanation: z.string().trim().max(1000).default(''),
});

export const QuizSchema = z
  .array(QuizQuestionSchema)
  .min(1, 'Une auto-évaluation comporte au moins une question.')
  .max(50)
  .refine((questions) => new Set(questions.map((question) => question.id)).size === questions.length, {
    error: 'Les identifiants de questions doivent être uniques.',
    path: [],
  })
  .refine((questions) => questions.every((question) => question.correctIndex < question.options.length), {
    error: 'La réponse correcte doit désigner une option existante.',
    path: [],
  });
export type Quiz = z.infer<typeof QuizSchema>;

/** Réponses soumises : numéro de l'option choisie, pour chaque question. */
export const QuizSubmissionSchema = z
  .object({
    answers: z.record(z.string().max(40), z.number({ error: 'Réponse invalide.' }).int().min(0).max(99)),
  })
  .strict();
export type QuizSubmission = z.infer<typeof QuizSubmissionSchema>;

export const AttendanceStartSchema = z.object({ lessonId: PositiveId }).strict();

/** Signalements du lecteur de cours (tentative de capture, téléchargement bloqué…). */
export const SECURITY_ALERT_TYPES = ['capture_attempt', 'download_blocked', 'devtools_opened', 'other'] as const;

export const SecurityAlertSchema = z
  .object({
    eventType: z.enum(SECURITY_ALERT_TYPES, { error: 'Type d’événement inconnu.' }).default('other'),
    details: z.string().trim().max(300).default(''),
  })
  .strict();
export type SecurityAlertInput = z.infer<typeof SecurityAlertSchema>;
