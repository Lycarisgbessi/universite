import type { Db } from '../db/client.ts';
import {
  countPublishedLessons,
  countValidTeachers,
  createProgramRow,
  findProgram,
  replaceProgramTeachers,
  searchTextOf,
  uniqueSlug,
  updateProgramRow,
} from '../db/repositories/programs.ts';
import { conflict, notFound } from '../errors.ts';
import type { ProgramRow } from '../lib/serializers.ts';
import type { ProgramCreateInput, ProgramUpdateInput } from '../schemas/programs.ts';
import { logAudit } from './audit-log.ts';
import type { Actor } from './types.ts';

type ProgramFields = Omit<ProgramCreateInput, 'teacherIds'>;

/** Correspondance entre les champs de l'API et les colonnes de la table. */
const COLUMN_OF: Record<keyof ProgramFields, string> = {
  code: 'code',
  title: 'title',
  type: 'type',
  domain: 'domain',
  level: 'level',
  format: 'format',
  formatLabel: 'format_label',
  durationLabel: 'duration_label',
  totalHours: 'total_hours',
  priceGnf: 'price_gnf',
  applicationFeeGnf: 'application_fee_gnf',
  registrationFeeGnf: 'registration_fee_gnf',
  auditEligible: 'audit_eligible',
  auditDays: 'audit_days',
  isPublished: 'is_published',
  summary: 'summary',
  objectives: 'objectives_json',
  semesters: 'semesters_json',
  internships: 'internships_json',
  practicals: 'practicals_json',
  prerequisites: 'prerequisites',
  scheduleLabel: 'schedule_label',
  minAttendancePercent: 'min_attendance_percent',
};

const COLUMNS = Object.values(COLUMN_OF);
const PRICE_COLUMNS = ['price_gnf', 'application_fee_gnf', 'registration_fee_gnf'];

function toColumns(input: Partial<ProgramFields>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(COLUMN_OF) as Array<[keyof ProgramFields, string]>) {
    const value = input[field];
    if (value !== undefined) values[column] = value;
  }
  return values;
}

/** Une formation ponctuelle n'a ni frais de dossier ni frais d'inscription : un prix unique. */
function applyFeeRule(values: Record<string, unknown>, type: string): void {
  if (type === 'ponctuelle') {
    values.application_fee_gnf = 0;
    values.registration_fee_gnf = 0;
  }
}

async function assertTeachers(db: Db, teacherIds: number[] | undefined): Promise<void> {
  if (!teacherIds) return;
  const valid = await countValidTeachers(db, teacherIds);
  if (valid !== new Set(teacherIds).size) {
    throw conflict('Un des enseignants indiqués n’existe pas ou n’a pas un rôle d’enseignant.');
  }
}

/** Une formation ne peut être publiée que si elle contient au moins une leçon publiée. */
async function assertPublishable(db: Db, programId: number, publish: boolean | undefined): Promise<void> {
  if (!publish) return;
  if ((await countPublishedLessons(db, programId)) === 0) {
    throw conflict('Impossible de publier une formation sans contenu : publiez d’abord au moins une leçon.');
  }
}

interface FieldChange {
  before: unknown;
  after: unknown;
  /** Signale une modification de tarif, à contrôler en priorité. */
  price?: boolean;
}

/** Modifications effectivement appliquées, pour le journal d'administration. */
function diff(before: ProgramRow, after: ProgramRow, columns: string[]): Record<string, FieldChange> {
  const changes: Record<string, FieldChange> = {};
  for (const column of columns) {
    const key = column as keyof ProgramRow;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changes[column] = PRICE_COLUMNS.includes(column)
        ? { before: before[key], after: after[key], price: true }
        : { before: before[key], after: after[key] };
    }
  }
  return changes;
}

export async function createProgram(db: Db, input: ProgramCreateInput, actor: Actor): Promise<ProgramRow> {
  await assertTeachers(db, input.teacherIds);

  const values = toColumns(input);
  // Toute nouvelle formation naît en brouillon : elle est publiée après revue de son contenu.
  values.is_published = false;
  values.slug = await uniqueSlug(db, input.title, input.code);
  values.search_text = searchTextOf(input);
  applyFeeRule(values, input.type);

  const existing = await db.one<{ id: number }>('SELECT id FROM programs WHERE lower(code) = lower($1)', [input.code]);
  if (existing) throw conflict(`Le code ${input.code} est déjà utilisé par une autre formation.`);

  const row = await db.tx(async (tx) => {
    const created = await createProgramRow(tx, values);
    await replaceProgramTeachers(tx, created.id, input.teacherIds);
    return created;
  });
  await logAudit(db, {
    actorId: actor.id,
    action: 'program.create',
    targetType: 'program',
    targetId: row.id,
    details: { code: row.code, title: row.title, type: row.type, priceGnf: row.price_gnf },
    ip: actor.ip,
  });
  return row;
}

export async function updateProgram(db: Db, id: number, input: ProgramUpdateInput, actor: Actor): Promise<ProgramRow> {
  const before = await findProgram(db, id);
  if (!before) throw notFound('Formation introuvable.');
  await assertTeachers(db, input.teacherIds);
  await assertPublishable(db, id, input.isPublished);

  const values = toColumns(input);
  applyFeeRule(values, input.type ?? before.type);
  const searchable = ['title', 'domain', 'level', 'summary'] as const;
  if (searchable.some((field) => input[field] !== undefined)) {
    values.search_text = searchTextOf({
      title: input.title ?? before.title,
      domain: input.domain ?? before.domain,
      level: input.level ?? before.level,
      summary: input.summary ?? before.summary,
    });
  }

  const row = await db.tx(async (tx) => {
    const updated = await updateProgramRow(tx, id, values);
    if (updated && input.teacherIds) await replaceProgramTeachers(tx, id, input.teacherIds);
    return updated;
  });
  if (!row) throw notFound('Formation introuvable.');

  await logAudit(db, {
    actorId: actor.id,
    action: 'program.update',
    targetType: 'program',
    targetId: id,
    details: { code: row.code, changes: diff(before, row, COLUMNS), teacherIds: input.teacherIds },
    ip: actor.ip,
  });
  return row;
}
