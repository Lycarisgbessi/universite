import {
  computeProgressPercent,
  isLessonOpenToTrack,
  lessonCompletionRule,
  lessonLockReason,
  requiredWatchSeconds,
} from '../../shared/academicRules.ts';
import type { LessonCompletionRule, LessonLockReason, LessonTrack } from '../../shared/academicRules.ts';
import type { RoomDto, RoomModuleDto } from '../../shared/api/lms.ts';
import type { Role } from '../../shared/roles.ts';
import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import { forumStats } from '../db/repositories/forum.ts';
import * as enrollmentRepo from '../db/repositories/enrollments.ts';
import type { EnrollmentRow } from '../db/repositories/enrollments.ts';
import * as lessons from '../db/repositories/lessons.ts';
import { toRuleLesson } from '../db/repositories/lessons.ts';
import { findProgram, teachersByProgram } from '../db/repositories/programs.ts';
import { getSettings } from '../db/settings.ts';
import { ApiError, notFound } from '../errors.ts';
import type { ProgramRow } from '../lib/serializers.ts';
import { toTeacherDto } from '../lib/serializers.ts';
import { hasAttendanceConsent } from './attendance-consent.ts';
import { resolveEnrollmentAccess, toEnrollmentDtos } from './enrollments.ts';
import type { EnrollmentAccess } from './enrollments.ts';

/**
 * Salle de cours : l'accès à une formation et à chacune de ses leçons est décidé ici, côté
 * serveur, à chaque demande. Rien de ce qu'envoie le navigateur ne contourne un verrouillage.
 */

/** Compte qui consulte : seuls son identifiant et son rôle importent aux règles d'accès. */
export interface RoomViewer {
  id: number;
  role: Role;
}

export type RoomDeniedReason = 'not_enrolled' | 'audit_expired' | 'payment_blocked' | 'archived';

const DENIALS: Record<RoomDeniedReason, { status: number; code: string; message: string }> = {
  not_enrolled: {
    status: 403,
    code: 'ENROLLMENT_REQUIRED',
    message: 'Vous devez être inscrit à cette formation pour accéder à la salle de cours.',
  },
  audit_expired: {
    status: 423,
    code: 'ACCESS_SUSPENDED',
    message: 'Votre période d’audit libre est terminée. Passez en voie certifiante pour conserver votre progression.',
  },
  payment_blocked: {
    status: 423,
    code: 'ACCESS_SUSPENDED',
    message: 'Votre accès est suspendu : régularisez votre situation depuis votre espace personnel.',
  },
  archived: {
    status: 423,
    code: 'ACCESS_SUSPENDED',
    message: 'Cette inscription est archivée : l’accès au cours est fermé.',
  },
};

export const roomDenied = (reason: RoomDeniedReason): ApiError => {
  const denial = DENIALS[reason];
  return new ApiError(denial.status, denial.message, denial.code, { reason });
};

/** Enseignant rattaché à la formation, responsable pédagogique ou administrateur. */
export async function isProgramStaff(db: Db, user: RoomViewer, programId: number): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'pedagogical_lead') return true;
  if (user.role !== 'teacher') return false;
  const attached = await db.one('SELECT 1 FROM program_teachers WHERE program_id = $1 AND user_id = $2', [
    programId,
    user.id,
  ]);
  return attached !== null;
}

/** Motif de refus d'un compte sans accès au contenu ; null si son inscription lui donne accès. */
function denialOf(access: EnrollmentAccess): RoomDeniedReason | null {
  if (!access.enrollment) return 'not_enrolled';
  if (access.blocked === 'audit_expired') return 'audit_expired';
  if (access.blocked === 'payment') return 'payment_blocked';
  if (access.blocked === 'archived') return 'archived';
  return null;
}

/**
 * Inscription d'un compte à une formation, si elle lui donne accès au contenu : renvoie 403 sans
 * inscription, 423 si l'accès est suspendu, expiré ou archivé.
 */
export async function requireActiveEnrollment(db: Db, user: RoomViewer, program: ProgramRow): Promise<EnrollmentRow> {
  const access = await resolveEnrollmentAccess(db, user.id, program);
  const denial = denialOf(access);
  if (denial || !access.enrollment) throw roomDenied(denial ?? 'not_enrolled');
  return access.enrollment;
}

export type RoomAccess = { viewer: 'staff' } | { viewer: 'student'; enrollment: EnrollmentRow };

/**
 * Droit d'entrer dans la salle : membre de l'équipe de la formation, ou inscrit dont l'accès n'est
 * ni suspendu ni expiré. Une formation non publiée n'existe pas pour qui n'y est pas inscrit ;
 * un inscrit, lui, conserve l'accès au cours qu'il a payé.
 */
export async function resolveRoomAccess(db: Db, user: RoomViewer, program: ProgramRow): Promise<RoomAccess> {
  if (await isProgramStaff(db, user, program.id)) return { viewer: 'staff' };
  if (!program.is_published && !(await enrollmentRepo.findEnrollment(db, user.id, program.id))) {
    throw notFound('Formation introuvable.');
  }
  return { viewer: 'student', enrollment: await requireActiveEnrollment(db, user, program) };
}

export interface PlannedLesson {
  module: lessons.ModuleRow;
  lesson: lessons.ProgramLessonRow;
  lockedReason: LessonLockReason | null;
}

/**
 * Leçons ouvertes à une voie d'inscription, dans l'ordre du cursus, avec leur verrou éventuel.
 * Un module sans contenu ouvert n'apparaît pas ; le verrouillage séquentiel ne dépend que des
 * leçons ouvertes, une leçon réservée ne bloque donc jamais la suite.
 */
export function planOpenLessons(
  moduleRows: readonly lessons.ModuleRow[],
  lessonRows: readonly lessons.ProgramLessonRow[],
  track: LessonTrack,
  completedLessonIds: ReadonlySet<number>,
): PlannedLesson[] {
  const plan: PlannedLesson[] = [];
  for (const module of moduleRows) {
    const open = lessonRows.filter(
      (lesson) => lesson.module_id === module.id && isLessonOpenToTrack(toRuleLesson(lesson), track),
    );
    const openLessonIdsOfModule = open.map((lesson) => lesson.id);
    for (const lesson of open) {
      plan.push({
        module,
        lesson,
        lockedReason: lessonLockReason({
          lesson: toRuleLesson(lesson),
          track,
          moduleSequentialUnlock: module.sequential_unlock,
          openLessonIdsOfModule,
          completedLessonIds,
        }),
      });
    }
  }
  return plan;
}

/** Première leçon accessible, non verrouillée et non terminée du cursus. */
export async function nextOpenLessonId(
  db: Db,
  programId: number,
  track: LessonTrack,
  completedLessonIds: readonly number[],
): Promise<number | null> {
  const completed = new Set(completedLessonIds);
  const plan = planOpenLessons(
    await lessons.listModules(db, programId),
    await lessons.listLessons(db, programId),
    track,
    completed,
  );
  return plan.find((item) => !completed.has(item.lesson.id) && item.lockedReason === null)?.lesson.id ?? null;
}

/** Temps de suivi exigé pour valider une leçon : rien pour une auto-évaluation ou une classe virtuelle. */
export function watchRequirementOf(
  rule: LessonCompletionRule,
  durationMinutes: number,
  settings: Pick<Settings, 'lessonWatchRatioPercent'>,
): number {
  return rule === 'watch' ? requiredWatchSeconds(durationMinutes, settings.lessonWatchRatioPercent) : 0;
}

export interface LessonContext {
  user: RoomViewer;
  program: ProgramRow;
  lesson: lessons.LessonContextRow;
  access: RoomAccess;
  track: LessonTrack;
  /** La leçon existe pour ce compte (publiée, ouverte à sa voie). */
  open: boolean;
  lockedReason: LessonLockReason | null;
  completed: boolean;
  completedLessonIds: ReadonlySet<number>;
  rule: LessonCompletionRule;
  watchedSeconds: number;
  requiredSeconds: number;
  heartbeatIntervalSec: number;
}

/**
 * Charge une leçon et applique les règles d'accès : inscription, voie, publication, contenu
 * réservé, déverrouillage séquentiel. Une leçon qui n'existe pas pour ce compte (brouillon,
 * réservée à l'autre voie) renvoie 404, exactement comme une leçon absente ; un compte non
 * inscrit apprend qu'il doit s'inscrire, pas ce que contient la leçon.
 */
export async function resolveLessonContext(db: Db, user: RoomViewer, lessonId: number): Promise<LessonContext> {
  const lesson = await lessons.findLesson(db, lessonId);
  if (!lesson) throw notFound('Leçon introuvable.');
  const program = await findProgram(db, lesson.program_id);
  if (!program) throw notFound('Formation introuvable.');

  const access = await resolveRoomAccess(db, user, program);
  const track: LessonTrack = access.viewer === 'student' ? access.enrollment.track : 'certified';
  // L'équipe relit tout, brouillons compris ; un inscrit n'ouvre que les leçons publiées de sa voie.
  if (lesson.status !== 'published' && access.viewer !== 'staff') throw notFound('Leçon introuvable.');
  const open =
    access.viewer === 'staff' || (lesson.status === 'published' && isLessonOpenToTrack(toRuleLesson(lesson), track));

  const completed = new Set(
    access.viewer === 'student'
      ? ((await enrollmentRepo.completedLessonIds(db, [access.enrollment.id])).get(access.enrollment.id) ?? [])
      : [],
  );
  const settings = await getSettings(db);
  const rule = lessonCompletionRule(lesson.kind);

  let lockedReason: LessonLockReason | null = null;
  if (open && access.viewer === 'student') {
    const plan = planOpenLessons(
      await lessons.listModules(db, program.id),
      await lessons.listLessons(db, program.id),
      track,
      completed,
    );
    lockedReason = plan.find((item) => item.lesson.id === lesson.id)?.lockedReason ?? null;
  }

  return {
    user,
    program,
    lesson,
    access,
    track,
    open,
    lockedReason,
    completed: completed.has(lesson.id),
    completedLessonIds: completed,
    rule,
    watchedSeconds:
      open && access.viewer === 'student'
        ? ((await lessons.watchedSecondsByLesson(db, user.id, [lesson.id])).get(lesson.id) ?? 0)
        : 0,
    requiredSeconds: watchRequirementOf(rule, lesson.duration_minutes, settings),
    heartbeatIntervalSec: settings.heartbeatIntervalSec,
  };
}

const LOCK_MESSAGES: Record<LessonLockReason, string> = {
  previous_incomplete: 'Terminez d’abord les leçons précédentes de ce module.',
  audit_locked: 'Cette leçon est réservée à la voie certifiante.',
  quiz_in_audit: 'Les auto-évaluations ne sont pas incluses dans la voie d’audit libre.',
};

/** Une leçon fermée pour ce compte ne se consulte ni ne se valide. */
export function assertLessonUnlocked(context: LessonContext): void {
  if (!context.open) throw notFound('Leçon introuvable.');
  if (context.lockedReason) {
    throw new ApiError(423, LOCK_MESSAGES[context.lockedReason], 'LESSON_LOCKED', { reason: context.lockedReason });
  }
}

/** Contenu de la salle de cours pour un compte : leçons ouvertes, leur état et leurs verrous. */
export async function buildRoom(db: Db, user: RoomViewer, program: ProgramRow, access: RoomAccess): Promise<RoomDto> {
  const [moduleRows, lessonRows, settings, teachers, stats] = await Promise.all([
    lessons.listModules(db, program.id),
    lessons.listLessons(db, program.id),
    getSettings(db),
    teachersByProgram(db, [program.id]),
    forumStats(db, program.id),
  ]);
  const enrollment = access.viewer === 'student' ? access.enrollment : null;
  const track: LessonTrack = enrollment?.track ?? 'certified';
  const completed = new Set(
    enrollment ? ((await enrollmentRepo.completedLessonIds(db, [enrollment.id])).get(enrollment.id) ?? []) : [],
  );
  const watched = await lessons.watchedSecondsByLesson(
    db,
    user.id,
    enrollment ? lessonRows.map((lesson) => lesson.id) : [],
  );

  // L'équipe de la formation voit toutes les leçons publiées, sans verrou ; un inscrit ne voit
  // que les leçons ouvertes à sa voie.
  const plan = planOpenLessons(moduleRows, lessonRows, track, completed).map((item): PlannedLesson =>
    access.viewer === 'staff' ? { ...item, lockedReason: null } : item,
  );
  const modules: RoomModuleDto[] = [];
  for (const item of plan) {
    const last = modules.at(-1);
    if (!last || last.id !== item.module.id) {
      modules.push({
        id: item.module.id,
        orderIndex: item.module.order_index,
        title: item.module.title,
        description: item.module.description,
        sequentialUnlock: item.module.sequential_unlock,
        lessons: [],
      });
    }
    const { lesson } = item;
    modules.at(-1)!.lessons.push({
      id: lesson.id,
      moduleId: item.module.id,
      orderIndex: lesson.order_index,
      title: lesson.title,
      kind: lesson.kind,
      durationMinutes: lesson.duration_minutes,
      auditAccessible: lesson.audit_accessible,
      completed: completed.has(lesson.id),
      lockedReason: item.lockedReason,
      watchedSeconds: watched.get(lesson.id) ?? 0,
      requiredSeconds: watchRequirementOf(lessonCompletionRule(lesson.kind), lesson.duration_minutes, settings),
      hasDocument: lesson.document_media_id !== null,
      hasVideo: lesson.video_media_id !== null,
      externalUrl: lesson.external_url,
      webinarDate: lesson.webinar_date,
    });
  }

  const openLessons = modules.flatMap((module) => module.lessons);
  const enrollmentDtos = enrollment ? await toEnrollmentDtos(db, user.id, [enrollment], settings) : [];
  return {
    program: {
      id: program.id,
      code: program.code,
      slug: program.slug,
      title: program.title,
      type: program.type,
      totalHours: program.total_hours,
      minAttendancePercent: program.min_attendance_percent,
      teachers: (teachers.get(program.id) ?? []).map(toTeacherDto),
    },
    viewer: access.viewer,
    enrollment: enrollmentDtos[0] ?? null,
    modules,
    progressPercent: computeProgressPercent(
      openLessons.filter((lesson) => lesson.completed).length,
      openLessons.length,
    ),
    nextLessonId: openLessons.find((lesson) => !lesson.completed && lesson.lockedReason === null)?.id ?? null,
    settings: {
      heartbeatIntervalSec: settings.heartbeatIntervalSec,
      lessonWatchRatioPercent: settings.lessonWatchRatioPercent,
    },
    // L'interface ne demande l'accord au contrôle d'assiduité qu'à qui ne l'a pas encore donné.
    attendanceConsent: enrollment ? await hasAttendanceConsent(db, user.id) : true,
    forum: { threadCount: stats.threadCount, postCount: stats.postCount },
  };
}
