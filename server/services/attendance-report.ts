import { computeAttendancePercent, lessonCompletionRule } from '../../shared/academicRules.ts';
import type {
  AttendanceProgramPageDto,
  AttendanceSessionDetailDto,
  AttendanceSessionListItemDto,
  ChallengeRecordDto,
  EnrollmentAttendancePageDto,
  MyAttendanceDto,
} from '../../shared/api/attendance.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import * as repo from '../db/repositories/attendance.ts';
import type {
  AttendanceChallengeRow,
  AttendanceEventRow,
  AttendanceSessionListRow,
} from '../db/repositories/attendance.ts';
import { attendanceTotals, findEnrollment } from '../db/repositories/enrollments.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { trackingLessonsById } from '../db/repositories/lessons.ts';
import { getSettings } from '../db/settings.ts';
import { forbidden, notFound } from '../errors.ts';
import { displayName } from '../lib/serializers.ts';
import { readEncrypted } from '../media/store.ts';
import type { MediaRecord } from '../media/store.ts';
import { hasAttendanceConsent } from './attendance-consent.ts';
import { toSessionDto } from './attendance.ts';
import { isProgramStaff, roomDenied, watchRequirementOf } from './room.ts';
import type { RoomViewer } from './room.ts';

/**
 * Rapport d'assiduité : temps suivi, temps vérifié et anomalies, par étudiant et par séance.
 * L'administration et la direction pédagogique lisent toutes les formations ; un enseignant
 * ne lit que celles qui lui sont rattachées. Un inscrit lit toujours son propre suivi.
 */

export interface AttendanceQuery {
  page: number;
  limit: number;
  search: string;
}

export interface Page {
  page: number;
  limit: number;
}

/** Droit de lire l'assiduité d'une formation : lecture large, ou enseignant rattaché à cette formation. */
export async function canReadAttendance(db: Db, user: RoomViewer, programId: number): Promise<boolean> {
  if (hasPermission(user.role, 'attendance:read_all')) return true;
  return hasPermission(user.role, 'attendance:read_own') && isProgramStaff(db, user, programId);
}

/** Temps de suivi exigé par chaque leçon d'une liste de séances. */
async function requirementsOf(
  db: Db,
  rows: readonly { lesson_id: number }[],
  settings: Settings,
): Promise<Map<number, number>> {
  const lessons = await trackingLessonsById(
    db,
    rows.map((row) => row.lesson_id),
  );
  const requirements = new Map<number, number>();
  for (const [id, lesson] of lessons) {
    requirements.set(id, watchRequirementOf(lessonCompletionRule(lesson.kind), lesson.duration_minutes, settings));
  }
  return requirements;
}

/** Séances prêtes à être renvoyées dans une liste, avec le titre de leur leçon. */
async function toListItems(
  db: Db,
  rows: readonly AttendanceSessionListRow[],
  settings: Settings,
): Promise<AttendanceSessionListItemDto[]> {
  const requirements = await requirementsOf(db, rows, settings);
  return rows.map((row) => ({
    ...toSessionDto(row, {
      requiredSeconds: requirements.get(row.lesson_id) ?? 0,
      heartbeatIntervalSec: settings.heartbeatIntervalSec,
    }),
    lessonTitle: row.lesson_title,
  }));
}

/** Détails d'un fait de séance, tels qu'ils ont été enregistrés. */
function detailsOf(payload: unknown): Record<string, unknown> {
  return typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
}

function toChallengeRecord(row: AttendanceChallengeRow): ChallengeRecordDto {
  return {
    id: row.id,
    issuedAt: row.issued_at.toISOString(),
    deadlineAt: row.deadline_at.toISOString(),
    respondedAt: row.responded_at ? row.responded_at.toISOString() : null,
    passed: row.passed,
    unanswered: row.passed === false && row.responded_at === null,
    livenessScore: row.liveness_score === null ? null : Number(row.liveness_score),
    captureAvailable: row.capture_media_id !== null,
  };
}

/** Rapport d'une formation : une ligne par inscrit, et les cumuls de la formation. */
export async function programAttendanceReport(
  db: Db,
  user: RoomViewer,
  programId: number,
  query: AttendanceQuery,
): Promise<AttendanceProgramPageDto> {
  if (!(await canReadAttendance(db, user, programId))) throw forbidden();
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  const [rows, totals] = await Promise.all([
    repo.programAttendanceRows(db, programId, query.search, query.limit, (query.page - 1) * query.limit),
    repo.programAttendanceTotals(db, programId),
  ]);
  return {
    program: {
      id: program.id,
      code: program.code,
      title: program.title,
      minAttendancePercent: program.min_attendance_percent,
    },
    students: rows.map((row) => ({
      enrollmentId: row.enrollment_id,
      // Un compte supprimé garde sa ligne, pour les cumuls, mais pas son identité.
      student: {
        id: row.student_id,
        name: displayName(row),
        email: row.anonymized_at ? '' : row.email,
      },
      track: row.track,
      sessions: row.sessions,
      watchedSeconds: row.watched_seconds,
      verifiedSeconds: row.verified_seconds,
      attendancePercent: computeAttendancePercent(row.verified_seconds, row.watched_seconds),
      flaggedSessions: row.flagged_sessions,
      tabSwitches: row.tab_switches,
      inactivityEvents: row.inactivity_events,
      challengesTotal: row.challenges_total,
      challengesFailed: row.challenges_failed,
      lastWatchedAt: row.last_watched_at ? row.last_watched_at.toISOString() : null,
    })),
    summary: {
      studentsWithAttendance: totals.students,
      watchedSeconds: totals.watched_seconds,
      verifiedSeconds: totals.verified_seconds,
      attendancePercent: computeAttendancePercent(totals.verified_seconds, totals.watched_seconds),
      flaggedSessions: totals.flagged_sessions,
    },
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit,
  };
}

/** Séances d'un inscrit dans sa formation, avec ses cumuls. */
export async function enrollmentAttendanceSessions(
  db: Db,
  user: RoomViewer,
  enrollmentId: number,
  query: Page,
): Promise<EnrollmentAttendancePageDto> {
  if (!hasPermission(user.role, 'attendance:read_own') && !hasPermission(user.role, 'attendance:read_all')) {
    throw forbidden();
  }
  const enrollment = await repo.findEnrollmentAttendance(db, enrollmentId);
  const program = enrollment ? await findProgram(db, enrollment.program_id) : null;
  const student = enrollment ? await repo.findStudentBrief(db, enrollment.user_id) : null;
  if (!enrollment || !program || !student) {
    // Une inscription introuvable n'est signalée comme telle qu'à qui peut toutes les lire.
    throw hasPermission(user.role, 'attendance:read_all') ? notFound('Inscription introuvable.') : forbidden();
  }
  if (!(await canReadAttendance(db, user, program.id))) throw forbidden();

  const rows = await repo.listSessionsOfEnrollment(
    db,
    enrollment.user_id,
    program.id,
    query.limit,
    (query.page - 1) * query.limit,
  );
  const settings = await getSettings(db);
  const totals = (await attendanceTotals(db, [enrollment.user_id])).get(`${enrollment.user_id}:${program.id}`);
  return {
    enrollment: { id: enrollment.id, track: enrollment.track },
    student: {
      id: student.id,
      name: displayName(student),
      email: student.anonymized_at ? '' : student.email,
    },
    program: { id: program.id, title: program.title, minAttendancePercent: program.min_attendance_percent },
    summary: {
      watchedSeconds: totals?.watched_seconds ?? 0,
      verifiedSeconds: totals?.verified_seconds ?? 0,
      attendancePercent: computeAttendancePercent(totals?.verified_seconds ?? 0, totals?.watched_seconds ?? 0),
    },
    sessions: await toListItems(db, rows, settings),
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit,
  };
}

/**
 * Détail d'une séance : chronologie des faits et résultats des contrôles de présence.
 * `owner` réserve la lecture à l'inscrit concerné ; `staff` l'ouvre à l'équipe habilitée.
 * Une séance qu'on n'a pas le droit de lire n'existe pas.
 */
export async function sessionDetail(
  db: Db,
  viewer: RoomViewer,
  sessionId: number,
  scope: 'staff' | 'owner',
): Promise<AttendanceSessionDetailDto> {
  const row = await repo.findSessionDetail(db, sessionId);
  if (!row) throw notFound('Séance de suivi introuvable.');
  const allowed = scope === 'owner' ? row.user_id === viewer.id : await canReadAttendance(db, viewer, row.program_id);
  if (!allowed) throw notFound('Séance de suivi introuvable.');

  const [events, challenges, settings] = await Promise.all([
    repo.listEvents(db, sessionId),
    repo.listChallenges(db, sessionId),
    getSettings(db),
  ]);
  return {
    session: toSessionDto(row, {
      requiredSeconds: watchRequirementOf(lessonCompletionRule(row.lesson_kind), row.lesson_duration_minutes, settings),
      heartbeatIntervalSec: settings.heartbeatIntervalSec,
    }),
    lesson: { id: row.lesson_id, title: row.lesson_title, kind: row.lesson_kind },
    program: { id: row.program_id, title: row.program_title },
    student: {
      id: row.user_id,
      name: displayName({
        first_name: row.student_first_name,
        last_name: row.student_last_name,
        anonymized_at: row.student_anonymized_at,
      }),
    },
    events: events.map((event: AttendanceEventRow) => ({
      id: event.id,
      kind: event.kind,
      at: event.at.toISOString(),
      details: detailsOf(event.payload_json),
    })),
    challenges: challenges.map(toChallengeRecord),
  };
}

/**
 * Image de contrôle d'un contrôle de présence : son propriétaire, ou l'équipe habilitée de la
 * formation. Nulle si l'image n'existe pas ou si le lecteur n'y a pas droit.
 */
export async function readChallengeCapture(
  db: Db,
  viewer: RoomViewer,
  challengeId: number,
  scope: 'staff' | 'owner',
): Promise<{ buffer: Buffer; record: MediaRecord } | null> {
  const challenge = await repo.findChallenge(db, challengeId);
  const session = challenge ? await repo.findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session || challenge.capture_media_id === null) return null;
  const allowed =
    scope === 'owner' ? session.user_id === viewer.id : await canReadAttendance(db, viewer, session.program_id);
  if (!allowed) return null;
  const file = await readEncrypted(db, challenge.capture_media_id);
  return file && file.record.kind === 'attendance_capture' ? file : null;
}

/** Propre suivi d'un inscrit dans une formation. */
export async function myAttendance(db: Db, viewer: RoomViewer, programId: number): Promise<MyAttendanceDto> {
  const enrollment = await findEnrollment(db, viewer.id, programId);
  if (!enrollment) throw roomDenied('not_enrolled');
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');

  const rows = await repo.listSessionsOfEnrollment(db, viewer.id, programId, 20, 0);
  const settings = await getSettings(db);
  const totals = (await attendanceTotals(db, [viewer.id])).get(`${viewer.id}:${programId}`);
  const watchedSeconds = totals?.watched_seconds ?? 0;
  const verifiedSeconds = totals?.verified_seconds ?? 0;
  const attendancePercent = computeAttendancePercent(verifiedSeconds, watchedSeconds);
  return {
    programId,
    watchedSeconds,
    verifiedSeconds,
    attendancePercent,
    minAttendancePercent: program.min_attendance_percent,
    // Sans aucun suivi, l'exigence n'est jamais réputée satisfaite.
    attendanceRequiredMet: watchedSeconds > 0 && attendancePercent >= program.min_attendance_percent,
    consentGiven: await hasAttendanceConsent(db, viewer.id),
    sessions: await toListItems(db, rows, settings),
  };
}
