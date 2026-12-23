import type { LessonKind } from '../../../shared/catalog.ts';
import type { Db } from '../client.ts';

export interface ModuleRow {
  id: number;
  program_id: number;
  order_index: number;
  title: string;
  description: string;
  sequential_unlock: boolean;
  scorm_package_id: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface LessonRow {
  id: number;
  module_id: number;
  order_index: number;
  title: string;
  kind: LessonKind;
  duration_minutes: number;
  audit_accessible: boolean;
  status: 'draft' | 'published';
  content_body: string;
  document_title: string | null;
  document_media_id: number | null;
  video_media_id: number | null;
  external_url: string | null;
  webinar_date: string | null;
  quiz_json: unknown;
  created_at: Date;
  updated_at: Date;
}

/** Une leçon dans son module et sa formation : tout ce dont les règles d'accès ont besoin. */
export interface LessonContextRow extends LessonRow {
  program_id: number;
  module_title: string;
  module_sequential_unlock: boolean;
}

const LESSON_COLUMNS = `l.id, l.module_id, l.order_index, l.title, l.kind, l.duration_minutes, l.audit_accessible,
  l.status, l.content_body, l.document_title, l.document_media_id, l.video_media_id, l.external_url,
  l.webinar_date, l.quiz_json, l.created_at, l.updated_at`;

export function listModules(db: Db, programId: number): Promise<ModuleRow[]> {
  return db.many<ModuleRow>('SELECT * FROM modules WHERE program_id = $1 ORDER BY order_index ASC, id ASC', [
    programId,
  ]);
}

/** Une leçon d'une formation, avec la position de son module dans le cursus. */
export type ProgramLessonRow = LessonRow & { module_order_index: number };

/** Toutes les leçons d'une formation (brouillons compris), dans l'ordre du cursus. */
export function listLessons(db: Db, programId: number): Promise<ProgramLessonRow[]> {
  return db.many<ProgramLessonRow>(
    `SELECT ${LESSON_COLUMNS}, m.order_index AS module_order_index
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1
     ORDER BY m.order_index ASC, m.id ASC, l.order_index ASC, l.id ASC`,
    [programId],
  );
}

export function findLesson(db: Db, id: number): Promise<LessonContextRow | null> {
  return db.one<LessonContextRow>(
    `SELECT ${LESSON_COLUMNS}, m.program_id, m.title AS module_title, m.sequential_unlock AS module_sequential_unlock
     FROM lessons l
     JOIN modules m ON m.id = l.module_id
     WHERE l.id = $1`,
    [id],
  );
}

/**
 * Temps de suivi constaté d'un utilisateur sur des leçons : séances validées, signalées
 * pour anomalie ou encore en cours ; les séances invalidées ne comptent pas.
 */
export async function watchedSecondsByLesson(
  db: Db,
  userId: number,
  lessonIds: number[],
): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const wanted = [...new Set(lessonIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many<{ lesson_id: number; watched: number }>(
    `SELECT lesson_id, SUM(watched_seconds)::int AS watched FROM attendance_sessions
     WHERE user_id = $1 AND lesson_id = ANY($2::bigint[]) AND status IN ('in_progress', 'valid', 'flagged')
     GROUP BY lesson_id`,
    [userId, wanted],
  );
  for (const row of rows) map.set(row.lesson_id, row.watched);
  return map;
}

/**
 * Leçon telle que les règles d'accès partagées la lisent : mêmes informations que la rangée,
 * noms en camelCase comme le reste de l'API.
 */
export interface RuleLesson {
  id: number;
  kind: string;
  auditAccessible: boolean;
  status: string;
}

export function toRuleLesson(row: Pick<LessonRow, 'id' | 'kind' | 'audit_accessible' | 'status'>): RuleLesson {
  return { id: row.id, kind: row.kind, auditAccessible: row.audit_accessible, status: row.status };
}

/** Leçons publiées de plusieurs formations : sert à mesurer la progression de chaque inscription. */
export async function publishedLessonsByProgram(db: Db, programIds: number[]): Promise<Map<number, RuleLesson[]>> {
  const grouped = new Map<number, RuleLesson[]>();
  const wanted = [...new Set(programIds)];
  if (wanted.length === 0) return grouped;
  const rows = await db.many<{ program_id: number } & Omit<RuleLesson, 'status'>>(
    `SELECT m.program_id, l.id, l.audit_accessible AS "auditAccessible", l.kind
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = ANY($1::bigint[]) AND l.status = 'published'
     ORDER BY l.id ASC`,
    [wanted],
  );
  for (const { program_id, ...lesson } of rows) {
    grouped.set(program_id, [...(grouped.get(program_id) ?? []), { ...lesson, status: 'published' }]);
  }
  return grouped;
}

/** Nature et durée de leçons, pour connaître le temps de suivi qu'elles exigent. */
export async function trackingLessonsById(
  db: Db,
  ids: number[],
): Promise<Map<number, Pick<LessonRow, 'id' | 'kind' | 'duration_minutes'>>> {
  const lessons = new Map<number, Pick<LessonRow, 'id' | 'kind' | 'duration_minutes'>>();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return lessons;
  const rows = await db.many<Pick<LessonRow, 'id' | 'kind' | 'duration_minutes'>>(
    'SELECT id, kind, duration_minutes FROM lessons WHERE id = ANY($1::bigint[])',
    [wanted],
  );
  for (const row of rows) lessons.set(row.id, row);
  return lessons;
}
