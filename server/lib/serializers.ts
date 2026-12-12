/**
 * Conversion des lignes de la base (colonnes en snake_case) vers les objets renvoyés par l'API
 * (champs en camelCase, dates au format ISO). Aucune colonne interne ne franchit cette frontière.
 */
import type {
  CohortDto,
  InternshipDto,
  PracticalDto,
  ProgramAdminDto,
  ProgramDto,
  ProgramTeacherDto,
  SemesterDto,
} from '../../shared/api/programs.ts';
import type { AcademicStatus, Role } from '../../shared/roles.ts';

const isoDate = (value: Date | string | null | undefined): string | null =>
  value === null || value === undefined ? null : new Date(value).toISOString();

const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** Liste d'objets dont on ne garde que les champs attendus (contenu saisi par l'administration). */
function asObjects<K extends string>(value: unknown, keys: readonly K[]): Array<Record<K, string>> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const record = item as Record<string, unknown>;
    const built = {} as Record<K, string>;
    for (const key of keys) {
      const raw = record[key];
      built[key] = typeof raw === 'number' ? String(raw) : asString(raw);
    }
    return [built];
  });
}

const SEMESTER_KEYS = ['semester', 'focus', 'credits'] as const;
const INTERNSHIP_KEYS = ['title', 'duration', 'requirement'] as const;
const PRACTICAL_KEYS = ['title', 'location', 'dates', 'supervisor'] as const;

const toSemesters = (value: unknown): SemesterDto[] =>
  asObjects(value, SEMESTER_KEYS).map((item) => ({
    semester: item.semester,
    focus: item.focus,
    credits: Number(item.credits) || 0,
  }));

const toInternships = (value: unknown): InternshipDto[] =>
  asObjects(value, INTERNSHIP_KEYS).map((item) => ({
    title: item.title,
    duration: item.duration,
    requirement: item.requirement,
  }));

const toPracticals = (value: unknown): PracticalDto[] =>
  asObjects(value, PRACTICAL_KEYS).map((item) => ({
    title: item.title,
    location: item.location,
    dates: item.dates,
    supervisor: item.supervisor,
  }));

export interface ProgramRow {
  id: number;
  code: string;
  slug: string;
  title: string;
  type: 'cursus' | 'ponctuelle';
  domain: string;
  level: string;
  format: 'presentiel' | 'en_ligne' | 'hybride';
  format_label: string;
  duration_label: string;
  total_hours: number;
  price_gnf: number;
  application_fee_gnf: number;
  registration_fee_gnf: number;
  audit_eligible: boolean;
  audit_days: number;
  is_published: boolean;
  image_media_id: number | null;
  image_url: string | null;
  summary: string;
  objectives_json: unknown;
  semesters_json: unknown;
  internships_json: unknown;
  practicals_json: unknown;
  prerequisites: string;
  schedule_label: string;
  min_attendance_percent: number;
  created_at: Date;
  updated_at: Date;
  lesson_count?: number;
  enrolled_count?: number;
}

export interface ProgramTeacherRow {
  id: number;
  first_name: string;
  last_name: string;
  teacher_title: string;
  teaching_role: string;
  is_main: boolean;
}

export interface CohortRow {
  id: number;
  label: string;
  start_date: Date | string;
  application_deadline: Date | string | null;
}

export function toTeacherDto(row: ProgramTeacherRow): ProgramTeacherDto {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    title: row.teacher_title,
    teachingRole: row.teaching_role,
    isMain: row.is_main,
  };
}

export function toCohortDto(row: CohortRow): CohortDto {
  return {
    id: row.id,
    label: row.label,
    startDate: isoDate(row.start_date) ?? '',
    applicationDeadline: isoDate(row.application_deadline),
  };
}

/** Formation visible par tous : aucune colonne interne, aucun tarif masqué. */
export function toProgramDto(
  row: ProgramRow,
  extras: { teachers: ProgramTeacherRow[]; nextCohort: CohortRow | null },
): ProgramDto {
  return {
    id: row.id,
    code: row.code,
    slug: row.slug,
    title: row.title,
    type: row.type,
    domain: row.domain,
    level: row.level,
    format: row.format,
    formatLabel: row.format_label,
    durationLabel: row.duration_label,
    totalHours: row.total_hours,
    priceGnf: row.price_gnf,
    applicationFeeGnf: row.application_fee_gnf,
    registrationFeeGnf: row.registration_fee_gnf,
    auditEligible: row.audit_eligible,
    auditDays: row.audit_days,
    imageUrl: row.image_url,
    summary: row.summary,
    objectives: asStringList(row.objectives_json),
    semesters: toSemesters(row.semesters_json),
    internships: toInternships(row.internships_json),
    practicals: toPracticals(row.practicals_json),
    prerequisites: row.prerequisites,
    scheduleLabel: row.schedule_label,
    minAttendancePercent: row.min_attendance_percent,
    teachers: extras.teachers.map(toTeacherDto),
    nextCohort: extras.nextCohort ? toCohortDto(extras.nextCohort) : null,
  };
}

export function toProgramAdminDto(
  row: ProgramRow,
  extras: { teachers: ProgramTeacherRow[]; nextCohort: CohortRow | null },
): ProgramAdminDto {
  return {
    ...toProgramDto(row, extras),
    isPublished: row.is_published,
    createdAt: isoDate(row.created_at) ?? '',
    updatedAt: isoDate(row.updated_at) ?? '',
    enrolledCount: row.enrolled_count ?? 0,
    lessonCount: row.lesson_count ?? 0,
  };
}

export interface PublicUserRow {
  id: number;
  first_name: string;
  last_name: string;
  role: Role;
  academic_status: AcademicStatus;
  email_verified: boolean;
  is_active: boolean;
  anonymized_at: Date | null;
  teacher_title?: string;
}

/** Nom affichable ; un compte anonymisé ne révèle plus aucun nom. */
export function displayName(row: { first_name: string; last_name: string; anonymized_at?: Date | null }): string {
  if (row.anonymized_at) return 'Compte supprimé';
  return `${row.first_name} ${row.last_name}`.trim();
}
