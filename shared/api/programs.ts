import type { ProgramType, LessonKind } from '../catalog.ts';

/** Formations telles que l'API les expose (champs en camelCase, dates au format ISO). */

export interface SemesterDto {
  semester: string;
  focus: string;
  credits: number;
}

export interface InternshipDto {
  title: string;
  duration: string;
  requirement: string;
}

export interface PracticalDto {
  title: string;
  location: string;
  dates: string;
  supervisor: string;
}

export interface ProgramTeacherDto {
  id: number;
  firstName: string;
  lastName: string;
  /** Titre de l'enseignant (Pr., Dr., Me.) ; vide si non renseigné. */
  title: string;
  teachingRole: string;
  isMain: boolean;
}

export interface CohortDto {
  id: number;
  label: string;
  startDate: string;
  applicationDeadline: string | null;
}

export type ProgramFormat = 'presentiel' | 'en_ligne' | 'hybride';

export interface ProgramDto {
  id: number;
  code: string;
  slug: string;
  title: string;
  type: ProgramType;
  domain: string;
  level: string;
  format: ProgramFormat;
  formatLabel: string;
  durationLabel: string;
  totalHours: number;
  priceGnf: number;
  applicationFeeGnf: number;
  registrationFeeGnf: number;
  auditEligible: boolean;
  auditDays: number;
  imageUrl: string | null;
  summary: string;
  objectives: string[];
  semesters: SemesterDto[];
  internships: InternshipDto[];
  practicals: PracticalDto[];
  prerequisites: string;
  scheduleLabel: string;
  minAttendancePercent: number;
  teachers: ProgramTeacherDto[];
  nextCohort: CohortDto | null;
}

export interface ProgramAdminDto extends ProgramDto {
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  enrolledCount: number;
  lessonCount: number;
}

export interface LessonOutlineDto {
  id: number;
  moduleId: number;
  orderIndex: number;
  title: string;
  kind: LessonKind;
  durationMinutes: number;
  auditAccessible: boolean;
  webinarDate: string | null;
}

export interface ModuleOutlineDto {
  id: number;
  orderIndex: number;
  title: string;
  description: string;
  sequentialUnlock: boolean;
  lessons: LessonOutlineDto[];
}
