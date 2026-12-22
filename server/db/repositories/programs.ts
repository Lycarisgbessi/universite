import type { Db } from '../client.ts';
import type { LessonOutlineDto, ModuleOutlineDto } from '../../../shared/api/programs.ts';
import type { CatalogQuery } from '../../schemas/programs.ts';
import type { CohortRow, ProgramRow, ProgramTeacherRow } from '../../lib/serializers.ts';
import { likePattern, SqlFilter, insertRow, updateRow } from '../query-builder.ts';
import { slugify } from '../../lib/slug.ts';

const PROGRAM_JSON_COLUMNS = ['objectives_json', 'semesters_json', 'internships_json', 'practicals_json'];

/** Colonnes d'une formation utilisées par l'API. */
const PROGRAM_COLUMNS = `p.id, p.code, p.slug, p.title, p.type, p.domain, p.level, p.format, p.format_label,
  p.duration_label, p.total_hours, p.price_gnf, p.application_fee_gnf, p.registration_fee_gnf,
  p.audit_eligible, p.audit_days, p.is_published, p.image_media_id, p.summary, p.objectives_json,
  p.semesters_json, p.internships_json, p.practicals_json, p.prerequisites, p.schedule_label,
  p.min_attendance_percent, p.created_at, p.updated_at`;

/** Texte de recherche : titre, domaine, niveau et résumé, sans accents ni majuscules. */
export function searchTextOf(input: { title: string; domain: string; level: string; summary: string }): string {
  return slugify(`${input.title} ${input.domain} ${input.level} ${input.summary.slice(0, 300)}`).replace(/-/g, ' ');
}

/** Liste des enseignants rattachés à des formations, en une seule requête. */
export async function teachersByProgram(db: Db, programIds: number[]): Promise<Map<number, ProgramTeacherRow[]>> {
  const map = new Map<number, ProgramTeacherRow[]>();
  if (programIds.length === 0) return map;
  const rows = await db.many<ProgramTeacherRow & { program_id: number }>(
    `SELECT pt.program_id, u.id, u.first_name, u.last_name, u.teacher_title, pt.teaching_role, pt.is_main
     FROM program_teachers pt JOIN users u ON u.id = pt.user_id
     WHERE pt.program_id = ANY($1::bigint[])
     ORDER BY pt.is_main DESC, pt.sort_order ASC, u.last_name ASC`,
    [programIds],
  );
  for (const { program_id, ...teacher } of rows) {
    const list = map.get(program_id) ?? [];
    list.push(teacher);
    map.set(program_id, list);
  }
  return map;
}

/** Prochaine rentrée à venir de chaque formation (date de début la plus proche, non dépassée). */
export async function nextCohortsByProgram(db: Db, programIds: number[]): Promise<Map<number, CohortRow>> {
  const map = new Map<number, CohortRow>();
  if (programIds.length === 0) return map;
  const rows = await db.many<CohortRow & { program_id: number }>(
    `SELECT DISTINCT ON (c.program_id) c.program_id, c.id, c.label, c.start_date, c.application_deadline
     FROM cohorts c
     WHERE c.program_id = ANY($1::bigint[]) AND c.start_date >= CURRENT_DATE
     ORDER BY c.program_id, c.start_date ASC`,
    [programIds],
  );
  for (const { program_id, ...cohort } of rows) map.set(program_id, cohort);
  return map;
}

/** Adresses publiques des visuels, par identifiant de média. */
export async function imageUrlsByMedia(db: Db, mediaIds: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const wanted = [...new Set(mediaIds.filter((id): id is number => id !== null))];
  if (wanted.length === 0) return map;
  const rows = await db.many<{ id: number; storage_path: string }>(
    'SELECT id, storage_path FROM media_assets WHERE id = ANY($1::bigint[])',
    [wanted],
  );
  for (const row of rows) {
    map.set(row.id, `/media/${row.storage_path.replace(/^public\//, '')}`);
  }
  return map;
}

/** Rattache l'adresse du visuel à chaque formation. */
export async function withImageUrls(db: Db, rows: ProgramRow[]): Promise<void> {
  const urls = await imageUrlsByMedia(
    db,
    rows.map((row) => row.image_media_id).filter((id): id is number => id !== null),
  );
  for (const row of rows) {
    row.image_url = (row.image_media_id !== null && urls.get(row.image_media_id)) || null;
  }
}

export interface ProgramListFilter extends CatalogQuery {
  includeUnpublished: boolean;
}

/**
 * Catalogue des formations avec ses filtres (type, domaine, niveau, format, durée, prix, audit libre, recherche).
 * La recherche porte sur un texte stocké sans accents : « gestion » retrouve « Gestion ».
 */
export async function listPrograms(db: Db, filter: ProgramListFilter): Promise<{ rows: ProgramRow[]; total: number }> {
  const sql = new SqlFilter();
  if (!filter.includeUnpublished) sql.where('p.is_published = TRUE');
  if (filter.type) sql.where(`p.type = ${sql.bind(filter.type)}`);
  if (filter.format) sql.where(`p.format = ${sql.bind(filter.format)}`);
  if (filter.domain) sql.where(`p.domain = ${sql.bind(filter.domain)}`);
  if (filter.level) sql.where(`p.level = ${sql.bind(filter.level)}`);
  if (filter.auditOnly) sql.where('p.audit_eligible = TRUE');
  if (filter.minPrice !== undefined) sql.where(`p.price_gnf >= ${sql.bind(filter.minPrice)}`);
  if (filter.maxPrice !== undefined) sql.where(`p.price_gnf <= ${sql.bind(filter.maxPrice)}`);
  if (filter.duration === 'courte') sql.where('p.total_hours < 50');
  if (filter.duration === 'moyenne') sql.where('p.total_hours >= 50 AND p.total_hours < 200');
  if (filter.duration === 'longue') sql.where('p.total_hours >= 200');
  if (filter.q) {
    for (const word of searchTextOf({ title: filter.q, domain: '', level: '', summary: '' })
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 5)) {
      // Les jokers saisis (% _) cherchent le caractère littéral : « 100 % » ne fait pas tout apparaître.
      sql.where(`p.search_text LIKE ${sql.bind(likePattern(word))}`);
    }
  }

  const order = {
    relevance: 'p.type ASC, p.id ASC',
    price_asc: 'p.price_gnf ASC, p.title ASC',
    price_desc: 'p.price_gnf DESC, p.title ASC',
    title: 'p.title ASC',
  }[filter.sort];

  const rows = await db.many<ProgramRow>(
    `SELECT ${PROGRAM_COLUMNS}, COALESCE(s.lesson_count, 0) AS lesson_count
     FROM programs p
     LEFT JOIN (
       SELECT m.program_id, COUNT(*)::int AS lesson_count
       FROM lessons l JOIN modules m ON m.id = l.module_id
       WHERE l.status = 'published' GROUP BY m.program_id
     ) s ON s.program_id = p.id
     ${sql.clause}
     ORDER BY ${order}
     LIMIT ${sql.bind(filter.limit)} OFFSET ${sql.bind((filter.page - 1) * filter.limit)}`,
    sql.params,
  );
  const total = await db.one<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM programs p ${sql.clause}`,
    sql.params.slice(0, -2),
  );
  return { rows, total: total?.count ?? 0 };
}

export function findProgram(db: Db, id: number): Promise<ProgramRow | null> {
  return db.one<ProgramRow>(`SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.id = $1`, [id]);
}

/** Recherche par identifiant d'URL ou, à défaut, par code (ARC-L3). */
export function findProgramBySlug(db: Db, slug: string): Promise<ProgramRow | null> {
  return db.one<ProgramRow>(
    `SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.slug = $1 OR lower(p.code) = lower($1) LIMIT 1`,
    [slug],
  );
}

/** Formations recherchées par identifiant, en une seule requête. */
export async function programsById(db: Db, ids: number[]): Promise<Map<number, ProgramRow>> {
  const map = new Map<number, ProgramRow>();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return map;
  const rows = await db.many<ProgramRow>(`SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.id = ANY($1::bigint[])`, [
    wanted,
  ]);
  for (const row of rows) map.set(row.id, row);
  return map;
}

export async function uniqueSlug(db: Db, title: string, code: string): Promise<string> {
  const base = slugify(title) || slugify(code) || 'formation';
  let candidate = base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const taken = await db.one('SELECT 1 FROM programs WHERE slug = $1', [candidate]);
    if (!taken) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${slugify(code)}`;
}

export function createProgramRow(db: Db, values: Record<string, unknown>): Promise<ProgramRow> {
  return insertRow<ProgramRow>(db, 'programs', values, {
    jsonColumns: PROGRAM_JSON_COLUMNS,
    returning: PROGRAM_COLUMNS.replace(/\bp\./g, ''),
  });
}

export function updateProgramRow(db: Db, id: number, values: Record<string, unknown>): Promise<ProgramRow | null> {
  return updateRow<ProgramRow>(db, 'programs', id, values, {
    jsonColumns: PROGRAM_JSON_COLUMNS,
    returning: PROGRAM_COLUMNS.replace(/\bp\./g, ''),
  });
}

/** Remplace la liste des enseignants d'une formation ; le premier cité est l'enseignant principal. */
export async function replaceProgramTeachers(db: Db, programId: number, teacherIds: number[]): Promise<void> {
  await db.execute('DELETE FROM program_teachers WHERE program_id = $1', [programId]);
  for (const [index, userId] of [...new Set(teacherIds)].entries()) {
    await db.execute(
      `INSERT INTO program_teachers (program_id, user_id, is_main, sort_order, teaching_role)
       VALUES ($1, $2, $3, $4, '')`,
      [programId, userId, index === 0, index],
    );
  }
}

/** On ne peut rattacher que des comptes enseignants (ou responsables pédagogiques) actifs. */
export async function countValidTeachers(db: Db, userIds: number[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const row = await db.one<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM users
     WHERE id = ANY($1::bigint[]) AND role IN ('teacher', 'pedagogical_lead', 'admin') AND is_active`,
    [userIds],
  );
  return row?.count ?? 0;
}

/** Nombre de leçons publiées d'une formation : une formation vide ne doit pas être publiée. */
export async function countPublishedLessons(db: Db, programId: number): Promise<number> {
  const row = await db.one<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1 AND l.status = 'published'`,
    [programId],
  );
  return row?.count ?? 0;
}

export function listCohorts(db: Db, programId: number): Promise<CohortRow[]> {
  return db.many<CohortRow>(
    'SELECT id, label, start_date, application_deadline FROM cohorts WHERE program_id = $1 ORDER BY start_date ASC',
    [programId],
  );
}

export function insertCohort(
  db: Db,
  programId: number,
  input: { label: string; startDate: string; applicationDeadline?: string },
): Promise<CohortRow> {
  return insertRow<CohortRow>(db, 'cohorts', {
    program_id: programId,
    label: input.label,
    start_date: input.startDate,
    application_deadline: input.applicationDeadline ?? null,
  });
}

export async function deleteCohort(db: Db, programId: number, cohortId: number): Promise<boolean> {
  const result = await db.execute('DELETE FROM cohorts WHERE id = $1 AND program_id = $2', [cohortId, programId]);
  return (result.rowCount ?? 0) > 0;
}

/** Toutes les formations, avec le nombre d'inscrits et de leçons publiées (administration). */
export async function listAllPrograms(db: Db): Promise<ProgramRow[]> {
  const rows = await db.many<ProgramRow>(
    `SELECT ${PROGRAM_COLUMNS},
       (SELECT COUNT(*)::int FROM enrollments e WHERE e.program_id = p.id) AS enrolled_count,
       (SELECT COUNT(*)::int FROM lessons l JOIN modules m ON m.id = l.module_id
         WHERE m.program_id = p.id AND l.status = 'published') AS lesson_count
     FROM programs p ORDER BY p.is_published DESC, p.type ASC, p.id ASC`,
  );
  await withImageUrls(db, rows);
  return rows;
}

interface ModuleOutlineRow {
  id: number;
  order_index: number;
  title: string;
  description: string;
  sequential_unlock: boolean;
}

interface LessonOutlineRow {
  id: number;
  module_id: number;
  order_index: number;
  title: string;
  kind: string;
  duration_minutes: number;
  audit_accessible: boolean;
  webinar_date: string | null;
}

/** Plan d'une formation tel que présenté au public : modules et leçons publiées, dans l'ordre du cursus. */
export async function listModuleOutlines(db: Db, programId: number): Promise<ModuleOutlineDto[]> {
  const modules = await db.many<ModuleOutlineRow>(
    `SELECT m.id, m.order_index, m.title, m.description, m.sequential_unlock
     FROM modules m WHERE m.program_id = $1 ORDER BY m.order_index ASC, m.id ASC`,
    [programId],
  );
  const lessons = await db.many<LessonOutlineRow>(
    `SELECT l.id, l.module_id, l.order_index, l.title, l.kind, l.duration_minutes, l.audit_accessible, l.webinar_date
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1 AND l.status = 'published'
     ORDER BY l.order_index ASC, l.id ASC`,
    [programId],
  );
  const outline: ModuleOutlineDto[] = [];
  for (const module of modules) {
    const moduleLessons = lessons.filter((lesson) => lesson.module_id === module.id);
    // Un module sans leçon publiée n'apparaît pas dans le plan public.
    if (moduleLessons.length === 0) continue;
    outline.push({
      id: module.id,
      orderIndex: module.order_index,
      title: module.title,
      description: module.description,
      sequentialUnlock: module.sequential_unlock,
      lessons: moduleLessons.map((lesson) => ({
        id: lesson.id,
        moduleId: lesson.module_id,
        orderIndex: lesson.order_index,
        title: lesson.title,
        kind: lesson.kind as LessonOutlineDto['kind'],
        durationMinutes: lesson.duration_minutes,
        auditAccessible: lesson.audit_accessible,
        webinarDate: lesson.webinar_date,
      })),
    });
  }
  return outline;
}

/** Valeurs distinctes proposées par les filtres du catalogue. */
export async function catalogFacets(db: Db): Promise<{ domains: string[]; levels: string[]; maxPriceGnf: number }> {
  const rows = await db.many<{ domain: string; level: string; price_gnf: number }>(
    'SELECT domain, level, price_gnf FROM programs WHERE is_published',
  );
  const sort = (a: string, b: string) => a.localeCompare(b, 'fr');
  return {
    domains: [...new Set(rows.map((row) => row.domain))].sort(sort),
    levels: [...new Set(rows.map((row) => row.level))].sort(sort),
    maxPriceGnf: rows.reduce((max, row) => Math.max(max, row.price_gnf), 0),
  };
}
