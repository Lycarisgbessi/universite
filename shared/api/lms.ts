import type { LessonKind, ProgramType } from '../catalog.ts';
import type { LessonLockReason } from '../academicRules.ts';
import type { EnrollmentDto } from './enrollments.ts';
import type { ProgramTeacherDto } from './programs.ts';

/** Salle de cours, telle que l'API la renvoie. */
export type { LessonLockReason };

export interface RoomLessonDto {
  id: number;
  moduleId: number;
  orderIndex: number;
  title: string;
  kind: LessonKind;
  durationMinutes: number;
  auditAccessible: boolean;
  completed: boolean;
  lockedReason: LessonLockReason | null;
  /** Temps de suivi constaté par le serveur, et temps exigé pour valider la leçon. */
  watchedSeconds: number;
  requiredSeconds: number;
  hasDocument: boolean;
  hasVideo: boolean;
  externalUrl: string | null;
  webinarDate: string | null;
}

export interface RoomModuleDto {
  id: number;
  orderIndex: number;
  title: string;
  description: string;
  sequentialUnlock: boolean;
  lessons: RoomLessonDto[];
}

export interface RoomProgramDto {
  id: number;
  code: string;
  slug: string;
  title: string;
  type: ProgramType;
  totalHours: number;
  minAttendancePercent: number;
  teachers: ProgramTeacherDto[];
}

export interface RoomDto {
  program: RoomProgramDto;
  /** staff : enseignant de la formation, responsable pédagogique ou administrateur (consultation, sans progression). */
  viewer: 'student' | 'staff';
  enrollment: EnrollmentDto | null;
  modules: RoomModuleDto[];
  progressPercent: number;
  /** Première leçon accessible, non verrouillée et non terminée. */
  nextLessonId: number | null;
  settings: { heartbeatIntervalSec: number; lessonWatchRatioPercent: number };
  forum: { threadCount: number; postCount: number };
}

export interface QuizQuestionDto {
  id: string;
  question: string;
  options: string[];
}

export interface LessonDto {
  id: number;
  moduleId: number;
  moduleTitle: string;
  orderIndex: number;
  title: string;
  kind: LessonKind;
  durationMinutes: number;
  contentBody: string;
  /** Document protégé : son téléchargement est contrôlé à chaque demande (accès et verrou revérifiés). */
  document: { title: string; url: string } | null;
  /** Vidéo du cours : disponible quand la leçon en a une. */
  video: { available: boolean; url: string | null };
  externalUrl: string | null;
  webinarDate: string | null;
  /** Questions de l'auto-évaluation, sans leur corrigé (communiqué après soumission). */
  quiz: QuizQuestionDto[] | null;
  completed: boolean;
  lockedReason: LessonLockReason | null;
  watchedSeconds: number;
  requiredSeconds: number;
  attemptsCount: number;
  bestScorePercent: number | null;
  program: { id: number; title: string; slug: string };
}

export interface QuizFeedbackDto {
  id: string;
  selected: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
}

export interface QuizResultDto {
  attemptId: number;
  scorePercent: number;
  correctCount: number;
  totalQuestions: number;
  feedback: QuizFeedbackDto[];
  /** Toujours faux : une auto-évaluation en ligne ne confère jamais de validation académique. */
  academicValidationConferred: false;
  notice: string;
  completed: boolean;
  progressPercent: number;
  nextLessonId: number | null;
}

/** Correction d'une auto-évaluation déjà soumise, que son auteur peut relire. */
export interface QuizReviewDto {
  attemptId: number;
  attemptedAt: string;
  scorePercent: number;
  correctCount: number;
  totalQuestions: number;
  feedback: QuizFeedbackDto[];
  /** Toujours faux : une auto-évaluation en ligne ne confère jamais de validation académique. */
  academicValidationConferred: false;
  notice: string;
}

export interface LessonCompletionDto {
  lessonId: number;
  completed: true;
  progressPercent: number;
  completedLessonIds: number[];
  nextLessonId: number | null;
}

export interface AttendanceSessionDto {
  id: number;
  lessonId: number;
  status: 'in_progress' | 'valid' | 'flagged' | 'invalid';
  startedAt: string;
  endedAt: string | null;
  watchedSeconds: number;
  requiredSeconds: number;
  /** Cadence à laquelle le navigateur doit signaler sa présence. */
  heartbeatIntervalSec: number;
}

export interface HeartbeatDto {
  sessionId: number;
  watchedSeconds: number;
  requiredSeconds: number;
}
