import {
  canTransitionExamSession,
  certificateDocTypeOf,
  earliestExamStart,
  examRegistrationOpen,
  EXAM_ARRIVAL_MINUTES,
  nextExamReminderStage,
  reminderDaysDescending,
  type ExamSessionStatus,
} from '../../shared/examRules.ts';
import {
  computeAttendancePercent,
  evaluateAcademicCompletion,
  followUpConditions,
  mentionForScore,
} from '../../shared/academicRules.ts';
import type {
  CertificateDto,
  ExamCandidatePageDto,
  ExamReadinessDto,
  ExamRegistrationDto,
  ExamRegistrationPageDto,
  ExamSessionDto,
  ExamSessionPageDto,
  ExamSessionSummaryDto,
  MyExamProgramDto,
  MyExamRegistrationDto,
  MyExamRegistrationsDto,
  MyExamSessionDto,
  MyExamsDto,
} from '../../shared/api/exams.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Settings } from '../../shared/settings.ts';
import { config } from '../config.ts';
import type { Db } from '../db/client.ts';
import * as exams from '../db/repositories/exams.ts';
import type { ExamRegistrationRow, ExamRegistrationViewRow, ExamSessionViewRow } from '../db/repositories/exams.ts';
import * as certificatesRepo from '../db/repositories/certificates.ts';
import type { CertificateViewRow } from '../db/repositories/certificates.ts';
import { attendanceTotals, listEnrollments } from '../db/repositories/enrollments.ts';
import { findProgram, programsById } from '../db/repositories/programs.ts';
import { getSettings } from '../db/settings.ts';
import { badRequest, conflict, conflictReason, forbidden, notFound, unprocessable } from '../errors.ts';
import { renderAttendanceSheetPdf, renderConvocationPdf } from '../lib/academic-pdfs.ts';
import { allocateDocumentNumber } from '../lib/documents.ts';
import { formatLongDateTime } from '../lib/pdf.ts';
import { displayName, type ProgramRow } from '../lib/serializers.ts';
import { logAudit } from './audit-log.ts';
import { ensureCertificatePdf, issueCertificate, toCertificateDto } from './certificates.ts';
import {
  sendCertificateIssued,
  sendConvocation,
  sendExamCancellation,
  sendExamDeregistration,
  sendExamResults,
} from './exam-mails.ts';
import { resolveEnrollmentAccess } from './enrollments.ts';
import { isProgramStaff, requireActiveEnrollment, type RoomViewer } from './room.ts';

/**
 * Examens finaux en présentiel : sessions, inscriptions et convocations, feuille d'émargement,
 * notes des enseignants, publication des résultats, validation par l'administration et
 * délivrance du document signé. Chaque étape décide côté serveur, et laisse une trace.
 */

export interface ExamActor extends RoomViewer {
  ip: string;
  userAgent: string;
  requestId: string;
}

export interface ExamSessionInput {
  programId: number;
  title: string;
  sessionAt: Date;
  durationMinutes: number;
  locationCampus: string;
  roomNumber: string;
  supervisorName: string;
  capacity: number;
  notes: string;
}

export type ExamSessionPatch = Partial<Omit<ExamSessionInput, 'programId'>>;

interface ExamPermissions {
  manage: boolean;
  grade: boolean;
  validate: boolean;
  read: boolean;
}

/** Colonnes dont la modification oblige à convoquer à nouveau les inscrits. */
const LOGISTICAL_COLUMNS = ['session_at', 'location_campus', 'room_number', 'supervisor_name', 'duration_minutes'];
const SESSIONS_SHOWN_PER_PROGRAM = 3;
const MY_REGISTRATIONS_SHOWN = 50;

/** Ce qu'un compte peut faire sur les examens d'une formation. */
async function permissionsOn(db: Db, viewer: RoomViewer, programId: number): Promise<ExamPermissions> {
  const staff = await isProgramStaff(db, viewer, programId);
  const manage = hasPermission(viewer.role, 'exams:manage');
  const grade =
    hasPermission(viewer.role, 'grades:edit_all') || (hasPermission(viewer.role, 'grades:edit_own') && staff);
  const validate = hasPermission(viewer.role, 'certificates:issue');
  return { manage, grade, validate, read: manage || validate || grade };
}

async function permissionsOnSession(db: Db, viewer: RoomViewer, sessionId: number): Promise<ExamPermissions> {
  const session = await exams.findExamSession(db, sessionId);
  if (!session) throw notFound('Session d’examen introuvable.');
  return permissionsOn(db, viewer, session.program_id);
}

/** Verrouille une inscription et la renvoie avec tout son contexte ; 404 si elle n'existe pas. */
async function lockRegistration(tx: Db, registrationId: number): Promise<ExamRegistrationViewRow> {
  const row = await exams.lockExamRegistration(tx, registrationId);
  if (!row) throw notFound('Inscription à l’examen introuvable.');
  return row;
}

// ---------------------------------------------------------------------------
// Représentations renvoyées par l'API
// ---------------------------------------------------------------------------

interface SessionLike {
  id: number;
  title: string;
  session_at: Date;
  duration_minutes: number;
  location_campus: string;
  room_number: string;
  supervisor_name: string;
  status: ExamSessionStatus;
  results_published_at: Date | null;
}

const sessionOf = (row: ExamRegistrationViewRow): SessionLike => ({
  id: row.exam_session_id,
  title: row.session_title,
  session_at: row.session_at,
  duration_minutes: row.duration_minutes,
  location_campus: row.location_campus,
  room_number: row.room_number,
  supervisor_name: row.supervisor_name,
  status: row.session_status,
  results_published_at: row.results_published_at,
});

function sessionSummaryOf(row: SessionLike): ExamSessionSummaryDto {
  return {
    id: row.id,
    title: row.title,
    sessionAt: row.session_at.toISOString(),
    endsAt: new Date(row.session_at.getTime() + row.duration_minutes * 60_000).toISOString(),
    durationMinutes: row.duration_minutes,
    locationCampus: row.location_campus,
    roomNumber: row.room_number,
    supervisorName: row.supervisor_name,
    status: row.status,
    resultsPublishedAt: row.results_published_at ? row.results_published_at.toISOString() : null,
  };
}

const registrationClosesAt = (row: SessionLike, settings: Settings): string =>
  new Date(row.session_at.getTime() - settings.examRegistrationClosesHours * 3_600_000).toISOString();

function sessionDtoOf(row: ExamSessionViewRow, settings: Settings, permissions: ExamPermissions): ExamSessionDto {
  return {
    ...sessionSummaryOf(row),
    program: { id: row.program_id, code: row.program_code, title: row.program_title, type: row.program_type },
    capacity: row.capacity,
    notes: row.notes,
    registrationOpen: examRegistrationOpen(row, settings.examRegistrationClosesHours),
    registrationClosesAt: registrationClosesAt(row, settings),
    seatsTaken: row.seats_taken,
    counts: {
      present: row.present_count,
      graded: row.graded_count,
      validated: row.validated_count,
      absent: row.absent_count,
    },
    permissions: { manage: permissions.manage, grade: permissions.grade, validate: permissions.validate },
  };
}

interface ActorColumns {
  id: number | null;
  first_name: string | null;
  last_name: string | null;
  anonymized_at: Date | null;
}

function actorOf(columns: ActorColumns): { id: number; name: string } | null {
  if (columns.id === null) return null;
  return {
    id: columns.id,
    name: displayName({
      first_name: columns.first_name ?? '',
      last_name: columns.last_name ?? '',
      anonymized_at: columns.anonymized_at,
    }),
  };
}

const nameOf = (row: ExamRegistrationViewRow): string =>
  displayName({
    first_name: row.student_first_name,
    last_name: row.student_last_name,
    anonymized_at: row.student_anonymized_at,
  });

/** Conditions académiques d'un compte, hors note d'examen et validation : progression et assiduité. */
function readinessFrom(
  progressPercent: number,
  minAttendancePercent: number,
  watchedSeconds: number | undefined,
  verifiedSeconds: number | undefined,
): ExamReadinessDto {
  const attendancePercent = computeAttendancePercent(verifiedSeconds ?? 0, watchedSeconds ?? 0);
  const reasons = followUpConditions({
    moduleCompletionPercent: progressPercent,
    webcamAttendancePercent: attendancePercent,
    minAttendanceRequiredPercent: minAttendancePercent,
  });
  return { progressPercent, attendancePercent, minAttendancePercent, eligible: reasons.length === 0, reasons };
}

async function readinessOf(
  db: Db,
  userId: number,
  programId: number,
  progressPercent: number,
  minAttendancePercent: number,
): Promise<ExamReadinessDto> {
  const totals = (await attendanceTotals(db, [userId])).get(`${userId}:${programId}`);
  return readinessFrom(progressPercent, minAttendancePercent, totals?.watched_seconds, totals?.verified_seconds);
}

interface ReadinessSource {
  /** Identifiant du compte. */
  id: number;
  program_id: number;
  progress_percent: number;
  min_attendance_percent: number;
}

/** Conditions académiques de plusieurs comptes en une lecture, rangées par identifiant de ligne. */
async function readinessOfAll(db: Db, rows: readonly ReadinessSource[]): Promise<Map<number, ExamReadinessDto>> {
  const totals = await attendanceTotals(db, [...new Set(rows.map((row) => row.id))]);
  return new Map(
    rows.map((row) => {
      const line = totals.get(`${row.id}:${row.program_id}`);
      return [
        row.id,
        readinessFrom(row.progress_percent, row.min_attendance_percent, line?.watched_seconds, line?.verified_seconds),
      ];
    }),
  );
}

async function registrationDtosOf(db: Db, rows: readonly ExamRegistrationViewRow[]): Promise<ExamRegistrationDto[]> {
  const readiness = await readinessOfAll(
    db,
    rows.map((row) => ({
      id: row.user_id,
      program_id: row.program_id,
      progress_percent: row.progress_percent,
      min_attendance_percent: row.min_attendance_percent,
    })),
  );
  return rows.map((row) => ({
    id: row.id,
    session: sessionSummaryOf(sessionOf(row)),
    program: { id: row.program_id, code: row.program_code, title: row.program_title, type: row.program_type },
    student: {
      id: row.user_id,
      name: nameOf(row),
      email: row.student_anonymized_at ? '' : row.student_email,
    },
    convocationNumber: row.convocation_number,
    status: row.status,
    summonedAt: row.summoned_at ? row.summoned_at.toISOString() : null,
    attendanceSigned: row.attendance_signed,
    signedBy: actorOf({
      id: row.signed_by_id,
      first_name: row.signed_by_first_name,
      last_name: row.signed_by_last_name,
      anonymized_at: row.signed_by_anonymized_at,
    }),
    scoreOver20: row.score_over_20,
    gradedAt: row.graded_at ? row.graded_at.toISOString() : null,
    gradedBy: actorOf({
      id: row.graded_by_id,
      first_name: row.graded_by_first_name,
      last_name: row.graded_by_last_name,
      anonymized_at: row.graded_by_anonymized_at,
    }),
    teacherComment: row.teacher_comment,
    validatedAt: row.admin_validated_at ? row.admin_validated_at.toISOString() : null,
    validatedBy: actorOf({
      id: row.validated_by_id,
      first_name: row.validated_by_first_name,
      last_name: row.validated_by_last_name,
      anonymized_at: row.validated_by_anonymized_at,
    }),
    certificateId: row.certificate_id,
    createdAt: row.created_at.toISOString(),
    readiness: readiness.get(row.user_id)!,
  }));
}

const registrationDtoOf = async (db: Db, row: ExamRegistrationViewRow): Promise<ExamRegistrationDto> =>
  (await registrationDtosOf(db, [row]))[0]!;

/**
 * Ce que l'étudiant voit de sa propre inscription : rien des résultats tant qu'ils ne sont
 * pas publiés — ni la note, ni l'appréciation, ni même le fait que sa copie soit corrigée.
 */
function myRegistrationDtoOf(row: ExamRegistrationViewRow): MyExamRegistrationDto {
  const published = row.results_published_at !== null;
  const score = published ? row.score_over_20 : null;
  return {
    id: row.id,
    status: !published && row.status === 'graded' ? 'registered' : row.status,
    convocationNumber: row.convocation_number,
    exam: sessionSummaryOf(sessionOf(row)),
    program: { id: row.program_id, code: row.program_code, title: row.program_title },
    scoreOver20: score,
    teacherComment: published ? row.teacher_comment || null : null,
    mention: published && row.status === 'validated' && score !== null ? mentionForScore(score) : null,
    certificateId: published ? row.certificate_id : null,
  };
}

// ---------------------------------------------------------------------------
// Sessions : lecture, création, modification, états
// ---------------------------------------------------------------------------

export async function listExamSessionsFor(
  db: Db,
  viewer: RoomViewer,
  filter: { programId?: number; status?: ExamSessionStatus; page: number; limit: number },
): Promise<ExamSessionPageDto> {
  const everywhere = hasPermission(viewer.role, 'exams:manage') || hasPermission(viewer.role, 'certificates:issue');
  if (!everywhere) {
    // Un enseignant lit les examens de ses formations seulement : il en désigne une.
    if (filter.programId === undefined) throw forbidden();
    if (!(await permissionsOn(db, viewer, filter.programId)).read) throw forbidden();
  }
  const [rows, settings] = await Promise.all([
    exams.listExamSessions(db, {
      programId: filter.programId,
      status: filter.status,
      limit: filter.limit,
      offset: (filter.page - 1) * filter.limit,
    }),
    getSettings(db),
  ]);
  const permissions = new Map<number, ExamPermissions>();
  for (const row of rows) {
    if (!permissions.has(row.program_id)) {
      permissions.set(row.program_id, await permissionsOn(db, viewer, row.program_id));
    }
  }
  return {
    sessions: rows.map((row) => sessionDtoOf(row, settings, permissions.get(row.program_id)!)),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit,
  };
}

export async function examSessionFor(db: Db, viewer: RoomViewer, sessionId: number): Promise<ExamSessionDto> {
  const permissions = await permissionsOnSession(db, viewer, sessionId);
  if (!permissions.read) throw forbidden();
  const [row, settings] = await Promise.all([exams.findExamSessionView(db, sessionId), getSettings(db)]);
  if (!row) throw notFound('Session d’examen introuvable.');
  return sessionDtoOf(row, settings, permissions);
}

export async function createExamSession(db: Db, actor: ExamActor, input: ExamSessionInput): Promise<ExamSessionDto> {
  if (!hasPermission(actor.role, 'exams:manage')) throw forbidden();
  const program = await findProgram(db, input.programId);
  if (!program) throw notFound('Formation introuvable.');
  const settings = await getSettings(db);
  const earliest = earliestExamStart(settings.examRegistrationClosesHours);
  if (input.sessionAt.getTime() <= earliest.getTime()) {
    throw badRequest(
      `Une session se planifie au moins ${settings.examRegistrationClosesHours} heures à l’avance, pour laisser aux candidats le temps de s’y inscrire.`,
      { earliestStart: earliest.toISOString() },
    );
  }
  const created = await db.tx(async (tx) => {
    const row = await exams.insertExamSession(tx, {
      program_id: program.id,
      title: input.title,
      session_at: input.sessionAt,
      location_campus: input.locationCampus,
      room_number: input.roomNumber,
      supervisor_name: input.supervisorName,
      capacity: input.capacity,
      status: 'scheduled',
      notes: input.notes,
      duration_minutes: input.durationMinutes,
      created_by: actor.id,
    });
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_session_created',
      targetType: 'exam_session',
      targetId: row.id,
      details: { programId: program.id, title: input.title, sessionAt: input.sessionAt.toISOString() },
      ip: actor.ip,
    });
    return row;
  });
  return examSessionFor(db, actor, created.id);
}

export async function updateExamSession(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  patch: ExamSessionPatch,
): Promise<ExamSessionDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await exams.lockExamSession(tx, sessionId);
    if (!row) throw notFound('Session d’examen introuvable.');
    if (row.status === 'completed' || row.status === 'cancelled') {
      throw conflict('Cette session est terminée ou annulée : elle ne se modifie plus.');
    }
    const values: Record<string, unknown> = {};
    if (patch.title !== undefined) values.title = patch.title;
    if (patch.notes !== undefined) values.notes = patch.notes;
    if (patch.locationCampus !== undefined) values.location_campus = patch.locationCampus;
    if (patch.roomNumber !== undefined) values.room_number = patch.roomNumber;
    if (patch.supervisorName !== undefined) values.supervisor_name = patch.supervisorName;
    if (patch.durationMinutes !== undefined) values.duration_minutes = patch.durationMinutes;
    if (patch.capacity !== undefined) {
      const seats = await tx.one<{ taken: number }>(
        `SELECT COUNT(*)::int AS taken FROM exam_registrations
         WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId],
      );
      if (patch.capacity < (seats?.taken ?? 0)) {
        throw conflict('La capacité ne peut pas descendre sous le nombre d’inscrits.');
      }
      values.capacity = patch.capacity;
    }
    if (patch.sessionAt !== undefined && patch.sessionAt.getTime() !== row.session_at.getTime()) {
      // Une session reportée reste assez tôt pour qu'on puisse encore s'y inscrire.
      if (patch.sessionAt.getTime() <= earliestExamStart(settings.examRegistrationClosesHours).getTime()) {
        throw badRequest(
          `Une session se planifie au moins ${settings.examRegistrationClosesHours} heures à l’avance, pour laisser aux candidats le temps de s’y inscrire.`,
        );
      }
      values.session_at = patch.sessionAt;
    }
    // Seuls les changements effectifs sont écrits : renvoyer une valeur identique ne convoque personne.
    for (const column of Object.keys(values)) {
      const current = (row as unknown as Record<string, unknown>)[column];
      const next = values[column];
      if (next instanceof Date && current instanceof Date ? next.getTime() === current.getTime() : next === current) {
        delete values[column];
      }
    }
    if (Object.keys(values).length === 0) return;

    const columns = Object.keys(values);
    await tx.execute(
      `UPDATE exam_sessions SET ${columns.map((column, index) => `"${column}" = $${index + 1}`).join(', ')}
       WHERE id = $${columns.length + 1}`,
      [...Object.values(values), sessionId],
    );
    const logistical = columns.filter((column) => LOGISTICAL_COLUMNS.includes(column));
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_session_updated',
      targetType: 'exam_session',
      targetId: sessionId,
      details: { changed: columns },
      ip: actor.ip,
    });
    if (logistical.length === 0) return;
    // Date ou lieu modifiés : chaque inscrit est convoqué à nouveau, et les relances repartent.
    const sessionAt = (values.session_at as Date | undefined) ?? row.session_at;
    const stage = nextExamReminderStage(reminderDaysDescending(settings.examSummonDays), sessionAt);
    const resummoned = await tx.execute(
      `UPDATE exam_registrations SET summoned_at = clock_timestamp(), reminder_stage = $2
       WHERE exam_session_id = $1 AND status = 'registered'`,
      [sessionId, stage],
    );
    if ((resummoned.rowCount ?? 0) > 0) {
      for (const registration of await exams.listSummonedRegistrations(tx, sessionId)) {
        if (registration.status === 'registered') await sendConvocation(tx, registration, { updated: true });
      }
    }
  });
  return examSessionFor(db, actor, sessionId);
}

export async function setExamSessionStatus(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  status: ExamSessionStatus,
): Promise<ExamSessionDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await exams.lockExamSession(tx, sessionId);
    if (!row) throw notFound('Session d’examen introuvable.');
    if (!canTransitionExamSession(row.status, status)) {
      throw conflict(
        row.status === 'completed'
          ? 'Cette session est terminée.'
          : row.status === 'cancelled'
            ? 'Cette session est annulée.'
            : status === 'completed'
              ? 'Passez la session « en cours » avant de la clore.'
              : 'Changement d’état impossible.',
      );
    }
    if (status === 'cancelled') {
      const graded = await tx.one<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM exam_registrations
         WHERE exam_session_id = $1 AND status IN ('graded', 'validated')`,
        [sessionId],
      );
      if ((graded?.count ?? 0) > 0) {
        throw conflict('Des copies sont déjà notées : cette session ne peut plus être annulée.');
      }
      for (const registration of await exams.listSummonedRegistrations(tx, sessionId)) {
        if (registration.status === 'registered') await sendExamCancellation(tx, registration, settings);
      }
      await tx.execute(
        `UPDATE exam_registrations SET status = 'cancelled' WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId],
      );
    }
    await tx.execute('UPDATE exam_sessions SET status = $2 WHERE id = $1', [sessionId, status]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_session_status',
      targetType: 'exam_session',
      targetId: sessionId,
      details: { from: row.status, to: status },
      ip: actor.ip,
    });
  });
  return examSessionFor(db, actor, sessionId);
}

// ---------------------------------------------------------------------------
// Inscrits d'une session
// ---------------------------------------------------------------------------

export async function sessionRegistrations(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  filter: { search: string; page: number; limit: number },
): Promise<ExamRegistrationPageDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).read) throw forbidden();
  const rows = await exams.listExamRegistrations(db, sessionId, {
    search: filter.search,
    limit: filter.limit,
    offset: (filter.page - 1) * filter.limit,
  });
  return {
    registrations: await registrationDtosOf(db, rows),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit,
  };
}

/** Inscrits à la voie certifiante qu'on peut encore inscrire à cette session. */
export async function examCandidatesFor(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  search: string,
): Promise<ExamCandidatePageDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  const session = await exams.findExamSession(db, sessionId);
  if (!session) throw notFound('Session d’examen introuvable.');
  const rows = await exams.examCandidates(db, session.program_id, sessionId, search, 20);
  const readiness = await readinessOfAll(
    db,
    rows.map((row) => ({
      id: row.id,
      program_id: session.program_id,
      progress_percent: row.progress_percent,
      min_attendance_percent: row.min_attendance_percent,
    })),
  );
  return {
    candidates: rows.map((row) => ({
      id: row.id,
      name: `${row.first_name} ${row.last_name}`.trim(),
      email: row.email,
      readiness: readiness.get(row.id)!,
    })),
    total: rows[0]?.total ?? 0,
  };
}

/** Feuille d'émargement d'une session : ses inscrits dans l'ordre alphabétique, à faire signer. */
export async function attendanceSheetFor(
  db: Db,
  actor: ExamActor,
  sessionId: number,
): Promise<{ buffer: Buffer; fileName: string }> {
  if (!(await permissionsOnSession(db, actor, sessionId)).read) throw forbidden();
  const session = await exams.findExamSession(db, sessionId);
  if (!session) throw notFound('Session d’examen introuvable.');
  const [program, rows, settings, issuedBy] = await Promise.all([
    findProgram(db, session.program_id),
    exams.listSummonedRegistrations(db, sessionId),
    getSettings(db),
    actorName(db, actor.id),
  ]);
  if (!program) throw notFound('Formation introuvable.');
  const buffer = await renderAttendanceSheetPdf({
    sessionTitle: session.title,
    programTitle: program.title,
    sessionAt: session.session_at,
    durationMinutes: session.duration_minutes,
    locationCampus: session.location_campus,
    roomNumber: session.room_number,
    supervisorName: session.supervisor_name,
    rows: rows
      .map((row) => ({ convocationNumber: row.convocation_number, name: nameOf(row) }))
      .sort((first, second) => first.name.localeCompare(second.name, 'fr')),
    issuedBy,
    settings,
  });
  await logAudit(db, {
    actorId: actor.id,
    action: 'exam_attendance_sheet_printed',
    targetType: 'exam_session',
    targetId: sessionId,
    details: { candidates: rows.length },
    ip: actor.ip,
  });
  return { buffer, fileName: `feuille-emargement-${session.id}.pdf` };
}

async function actorName(db: Db, userId: number): Promise<string> {
  const user = await db.one<{ first_name: string; last_name: string }>(
    'SELECT first_name, last_name FROM users WHERE id = $1',
    [userId],
  );
  return user ? `${user.first_name} ${user.last_name}`.trim() : 'l’équipe pédagogique';
}

/**
 * Inscrit un candidat à une session, dans une transaction : la session est verrouillée, le
 * décompte des places est exact même lors de deux inscriptions simultanées. La convocation
 * part dans la même transaction.
 */
async function registerCandidate(
  db: Db,
  actor: { id: number; ip: string },
  sessionId: number,
  userId: number,
  options: { staff: boolean },
): Promise<ExamRegistrationViewRow> {
  return db.tx(async (tx) => {
    const session = await exams.lockExamSession(tx, sessionId);
    if (!session) throw notFound('Session d’examen introuvable.');
    const settings = await getSettings(tx);
    if (session.status === 'cancelled') throw conflict('Cette session d’examen est annulée.');
    if (session.status !== 'scheduled') {
      throw conflictReason('Les inscriptions à cette session sont closes.', 'REGISTRATION_CLOSED');
    }
    // La scolarité inscrit encore après la clôture ; un candidat, non.
    if (!options.staff && !examRegistrationOpen(session, settings.examRegistrationClosesHours)) {
      throw conflictReason(
        `Les inscriptions à cette session sont closes depuis le ${formatLongDateTime(registrationClosesAt(session, settings))}.`,
        'REGISTRATION_CLOSED',
      );
    }
    const existing = await tx.one<ExamRegistrationRow>(
      'SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE',
      [sessionId, userId],
    );
    if (existing && existing.status !== 'cancelled') {
      throw conflictReason(
        options.staff ? 'Ce candidat est déjà inscrit à cette session.' : 'Vous êtes déjà inscrit à cette session.',
        'ALREADY_REGISTERED',
      );
    }
    // Un candidat reçu à cette formation n'y retourne pas : son évaluation validée fait foi,
    // avec le document qui en découle (dès lors qu'il n'a pas été retiré, ou reste à délivrer).
    const admitted = await tx.one(
      `SELECT r.id FROM exam_registrations r
       LEFT JOIN certificates c ON c.id = r.certificate_id
       WHERE r.user_id = $1 AND r.program_id = $2 AND r.status = 'validated'
         AND (r.certificate_id IS NULL OR c.status = 'valid')`,
      [userId, session.program_id],
    );
    if (admitted) {
      throw conflictReason(
        options.staff
          ? 'Ce candidat a déjà validé l’examen de cette formation : il ne s’y représente pas.'
          : 'Vous avez déjà validé l’examen de cette formation : vous n’avez pas à vous y représenter.',
        'ALREADY_ADMITTED',
      );
    }
    if (!existing) {
      const seats = await tx.one<{ taken: number }>(
        `SELECT COUNT(*)::int AS taken FROM exam_registrations
         WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId],
      );
      if ((seats?.taken ?? 0) >= session.capacity) {
        throw conflictReason('Cette session n’a plus de place disponible.', 'SESSION_FULL');
      }
    }
    const convocationNumber = await allocateDocumentNumber(tx, 'CONV', new Date().getUTCFullYear());
    const reminderStage = nextExamReminderStage(reminderDaysDescending(settings.examSummonDays), session.session_at);
    let registrationId: number;
    if (existing) {
      // Une inscription annulée reprend sa ligne : il n'y a qu'une ligne par candidat et par session.
      await tx.execute(
        `UPDATE exam_registrations SET status = 'registered', convocation_number = $2, reminder_stage = $3,
           summoned_at = clock_timestamp(), attendance_signed = FALSE, signed_by = NULL
         WHERE id = $1`,
        [existing.id, convocationNumber, reminderStage],
      );
      registrationId = existing.id;
    } else {
      const inserted = await exams.insertExamRegistration(tx, {
        exam_session_id: sessionId,
        user_id: userId,
        program_id: session.program_id,
        status: 'registered',
        reminder_stage: reminderStage,
        summoned_at: new Date(),
        attendance_signed: false,
        teacher_comment: '',
        convocation_number: convocationNumber,
      });
      registrationId = inserted.id;
    }
    await logAudit(tx, {
      actorId: actor.id,
      action: options.staff ? 'exam_registration_by_staff' : 'exam_registration',
      targetType: 'exam_registration',
      targetId: registrationId,
      details: { sessionId, userId, convocationNumber },
      ip: actor.ip,
    });
    const view = await exams.findExamRegistration(tx, registrationId);
    if (!view) throw new Error('Inscription à l’examen introuvable après enregistrement.');
    await sendConvocation(tx, view, { updated: false });
    return view;
  });
}

/** Éligibilité d'un compte à l'examen, du point de vue de la scolarité qui l'inscrit. */
async function assertCertifiedCandidate(db: Db, userId: number, program: ProgramRow): Promise<void> {
  const access = await resolveEnrollmentAccess(db, userId, program);
  if (!access.enrollment)
    throw unprocessable('Ce compte n’est pas inscrit à cette formation.', { reason: 'not_enrolled' });
  if (access.enrollment.track !== 'certified') {
    throw unprocessable('Ce compte suit la voie d’audit libre : il ne peut pas se présenter à l’examen.', {
      reason: 'audit_track',
    });
  }
  if (access.blocked) {
    throw unprocessable('L’accès de ce compte à la formation est suspendu : régularisez-le avant de l’inscrire.', {
      reason: access.blocked,
    });
  }
}

export async function registerStudent(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  userId: number,
): Promise<ExamRegistrationDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  const session = await exams.findExamSession(db, sessionId);
  const program = session ? await findProgram(db, session.program_id) : null;
  if (!session || !program) throw notFound('Session d’examen introuvable.');
  await assertCertifiedCandidate(db, userId, program);
  return registrationDtoOf(db, await registerCandidate(db, actor, sessionId, userId, { staff: true }));
}

export async function cancelRegistration(db: Db, actor: ExamActor, sessionId: number, userId: number): Promise<void> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await tx.one<ExamRegistrationRow>(
      'SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE',
      [sessionId, userId],
    );
    if (!row || row.status === 'cancelled') throw notFound('Inscription introuvable.');
    if (row.status !== 'registered') {
      throw conflict('Cette inscription a une présence ou une note constatée : elle ne s’annule plus.');
    }
    await tx.execute(`UPDATE exam_registrations SET status = 'cancelled' WHERE id = $1`, [row.id]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_registration_cancelled_by_staff',
      targetType: 'exam_registration',
      targetId: row.id,
      details: { sessionId, userId },
      ip: actor.ip,
    });
    // Le candidat tient une convocation pour une épreuve à laquelle il n'est plus inscrit : il l'apprend.
    const view = await exams.findExamRegistration(tx, row.id);
    if (view) await sendExamDeregistration(tx, view, settings, { byStaff: true });
  });
}

/**
 * Constate les présences depuis la feuille d'émargement signée : tout inscrit non cité comme
 * absent est présent. Reprenable tant que les copies ne sont pas notées, pour corriger une erreur.
 */
export async function recordAttendance(
  db: Db,
  actor: ExamActor,
  sessionId: number,
  absentUserIds: number[],
): Promise<{ present: number; absent: number }> {
  if (!(await permissionsOnSession(db, actor, sessionId)).grade) throw forbidden();
  const absent = new Set(absentUserIds);
  return db.tx(async (tx) => {
    const session = await exams.lockExamSession(tx, sessionId);
    if (!session) throw notFound('Session d’examen introuvable.');
    if (session.status === 'cancelled') throw conflict('Cette session d’examen est annulée.');
    // La présence se constate à partir de l'heure de l'épreuve, jamais avant.
    const started = await tx.one<{ started: boolean }>('SELECT $1::timestamptz <= clock_timestamp() AS started', [
      session.session_at,
    ]);
    if (!started?.started) throw conflict('La présence se constate à partir de l’heure de l’examen.');
    const rows = await exams.listUnrecordedRegistrations(tx, sessionId);
    const registered = new Set(rows.map((row) => row.user_id));
    for (const userId of absent) {
      if (!registered.has(userId)) throw badRequest('Un compte cité comme absent n’est pas inscrit à cette session.');
    }
    let present = 0;
    for (const row of rows) {
      const isAbsent = absent.has(row.user_id);
      if (isAbsent) {
        await tx.execute(`UPDATE exam_registrations SET status = 'absent' WHERE id = $1`, [row.id]);
      } else {
        await tx.execute(
          `UPDATE exam_registrations SET status = 'registered', attendance_signed = TRUE, signed_by = $2 WHERE id = $1`,
          [row.id, actor.id],
        );
        present += 1;
      }
    }
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_attendance_recorded',
      targetType: 'exam_session',
      targetId: sessionId,
      details: { present, absent: rows.length - present },
      ip: actor.ip,
    });
    return { present, absent: rows.length - present };
  });
}

// ---------------------------------------------------------------------------
// Notes, résultats, validation
// ---------------------------------------------------------------------------

/** Vérifie, hors transaction, que le compte a le droit demandé sur l'inscription visée. */
async function requireRegistrationPermission(
  db: Db,
  actor: RoomViewer,
  registrationId: number,
  permission: 'grade' | 'validate',
): Promise<void> {
  const row = await exams.findExamRegistration(db, registrationId);
  if (!row) throw notFound('Inscription à l’examen introuvable.');
  if (!(await permissionsOn(db, actor, row.program_id))[permission]) throw forbidden();
}

/** Saisit ou corrige la note d'un candidat présent ; la correction reste possible jusqu'à la validation. */
export async function gradeRegistration(
  db: Db,
  actor: ExamActor,
  registrationId: number,
  input: { scoreOver20: number; comment: string },
): Promise<ExamRegistrationDto> {
  await requireRegistrationPermission(db, actor, registrationId, 'grade');
  const score = Number(input.scoreOver20.toFixed(2));
  const row = await db.tx(async (tx) => {
    const current = await lockRegistration(tx, registrationId);
    if (current.session_status === 'cancelled') throw conflict('Cette session d’examen est annulée.');
    if (current.status === 'validated') throw conflict('Cette évaluation est validée : sa note ne se modifie plus.');
    if (current.status === 'absent') throw conflict('Un candidat absent ne peut pas être noté.');
    if (!current.attendance_signed) throw conflict('La présence de ce candidat n’est pas constatée.');
    await tx.execute(
      `UPDATE exam_registrations SET status = 'graded', score_over_20 = $2, teacher_comment = $3,
         graded_by = $4, graded_at = clock_timestamp() WHERE id = $1`,
      [registrationId, score, input.comment, actor.id],
    );
    await logAudit(tx, {
      actorId: actor.id,
      action: current.score_over_20 === null ? 'exam_graded' : 'exam_regraded',
      targetType: 'exam_registration',
      targetId: registrationId,
      details: {
        previousScore: current.score_over_20,
        scoreOver20: score,
      },
      ip: actor.ip,
    });
    return lockRegistration(tx, registrationId);
  });
  return registrationDtoOf(db, row);
}

/** Publie les résultats : chaque candidat noté est prévenu, et seul lui voit sa note. */
export async function publishResults(db: Db, actor: ExamActor, sessionId: number): Promise<ExamSessionDto> {
  if (!(await permissionsOnSession(db, actor, sessionId)).manage) throw forbidden();
  await db.tx(async (tx) => {
    const session = await exams.lockExamSession(tx, sessionId);
    if (!session) throw notFound('Session d’examen introuvable.');
    if (session.status === 'cancelled') throw conflict('Cette session d’examen est annulée.');
    if (session.status !== 'completed') throw conflict('Clôturez la session avant de publier ses résultats.');
    if (session.results_published_at) throw conflict('Les résultats de cette session sont déjà publiés.');
    const ungraded = await exams.listUngradedPresentRegistrations(tx, sessionId);
    if (ungraded.length > 0) {
      throw unprocessable('Des candidats présents n’ont pas encore de note : la publication les attend.', {
        reason: 'ungraded_candidates',
        count: ungraded.length,
      });
    }
    await tx.execute('UPDATE exam_sessions SET results_published_at = clock_timestamp() WHERE id = $1', [sessionId]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_results_published',
      targetType: 'exam_session',
      targetId: sessionId,
      ip: actor.ip,
    });
    for (const registration of await exams.listGradedRegistrations(tx, sessionId)) {
      await sendExamResults(tx, registration);
    }
  });
  return examSessionFor(db, actor, sessionId);
}

/** Délivre le document d'une évaluation réussie, dans la transaction qui la valide. */
async function deliverCertificate(
  tx: Db,
  row: ExamRegistrationViewRow,
  attendancePercent: number,
  score: number,
  actorId: number,
  settings: Settings,
): Promise<CertificateViewRow> {
  const program = (await programsById(tx, [row.program_id])).get(row.program_id);
  if (!program) throw notFound('Formation introuvable.');
  const docType = certificateDocTypeOf(program.type);
  if (await certificatesRepo.findValidCertificate(tx, row.user_id, row.program_id, docType)) {
    throw conflictReason('Ce compte tient déjà un document en vigueur pour cette formation.', 'CERTIFICATE_EXISTS');
  }
  return issueCertificate(tx, {
    docType,
    userId: row.user_id,
    holder: { first_name: row.student_first_name, last_name: row.student_last_name },
    program,
    mention: mentionForScore(score),
    finalScore: score,
    attendanceRate: attendancePercent,
    hoursFollowed: null,
    examDate: row.session_at,
    actorId,
    settings,
  });
}

async function announceCertificate(db: Db, certificate: CertificateViewRow, settings: Settings): Promise<void> {
  await ensureCertificatePdf(db, certificate);
  await sendCertificateIssued(db, certificate, settings);
}

/**
 * Validation administrative d'une évaluation notée : elle ferme le dossier et délivre le
 * document signé (sauf émission manuelle demandée). Refusée, avec ses motifs, si une
 * condition académique manque.
 */
export async function validateRegistration(
  db: Db,
  actor: ExamActor,
  registrationId: number,
): Promise<{ registration: ExamRegistrationDto; certificate: CertificateDto | null }> {
  await requireRegistrationPermission(db, actor, registrationId, 'validate');
  const outcome = await db.tx(async (tx) => {
    const row = await lockRegistration(tx, registrationId);
    if (row.session_status === 'cancelled') throw conflict('Cette session d’examen est annulée.');
    if (row.status === 'validated') throw conflict('Cette évaluation est déjà validée.');
    if (row.status !== 'graded' || row.score_over_20 === null) {
      throw conflict('Cette évaluation n’est pas encore notée.');
    }
    if (row.results_published_at === null) {
      throw conflict('Publiez d’abord les résultats de la session : la validation les rend définitifs.');
    }
    const score = row.score_over_20;
    const readiness = await readinessOf(
      tx,
      row.user_id,
      row.program_id,
      row.progress_percent,
      row.min_attendance_percent,
    );
    const evaluation = evaluateAcademicCompletion({
      moduleCompletionPercent: readiness.progressPercent,
      webcamAttendancePercent: readiness.attendancePercent,
      minAttendanceRequiredPercent: readiness.minAttendancePercent,
      onlineQuizAveragePercent: 0,
      presentialExamScoreOutOf20: score,
      adminValidated: true,
    });
    if (!evaluation.eligible) {
      throw unprocessable('Les conditions de délivrance ne sont pas réunies.', {
        reason: 'conditions_not_met',
        conditions: evaluation.reasons,
      });
    }
    const settings = await getSettings(tx);
    const certificate = settings.certificateAutoIssue
      ? await deliverCertificate(tx, row, readiness.attendancePercent, score, actor.id, settings)
      : null;
    await tx.execute(
      `UPDATE exam_registrations SET status = 'validated', admin_validated_at = clock_timestamp(),
         admin_validated_by = $2, certificate_id = $3 WHERE id = $1`,
      [registrationId, actor.id, certificate?.id ?? null],
    );
    // Document obtenu : les autres inscriptions de ce compte à la même formation n'ont plus d'objet.
    await tx.execute(
      `UPDATE exam_registrations SET status = 'cancelled'
       WHERE user_id = $1 AND program_id = $2 AND id <> $3 AND status = 'registered'`,
      [row.user_id, row.program_id, registrationId],
    );
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_validated',
      targetType: 'exam_registration',
      targetId: registrationId,
      details: {
        scoreOver20: score,
        mention: evaluation.mention,
        certificateId: certificate?.id ?? null,
        autoIssued: settings.certificateAutoIssue,
      },
      ip: actor.ip,
    });
    return { updated: await lockRegistration(tx, registrationId), certificate, settings };
  });
  if (outcome.certificate) await announceCertificate(db, outcome.certificate, outcome.settings);
  return {
    registration: await registrationDtoOf(db, outcome.updated),
    certificate: outcome.certificate ? toCertificateDto(outcome.certificate) : null,
  };
}

/** Émission manuelle du document d'une évaluation validée (émission automatique désactivée). */
export async function issueCertificateFor(db: Db, actor: ExamActor, registrationId: number): Promise<CertificateDto> {
  await requireRegistrationPermission(db, actor, registrationId, 'validate');
  const outcome = await db.tx(async (tx) => {
    const row = await lockRegistration(tx, registrationId);
    if (row.status !== 'validated' || row.score_over_20 === null) {
      throw conflict('Cette évaluation n’est pas validée.');
    }
    if (row.certificate_id !== null) throw conflict('Le document de cette évaluation est déjà délivré.');
    const settings = await getSettings(tx);
    const readiness = await readinessOf(
      tx,
      row.user_id,
      row.program_id,
      row.progress_percent,
      row.min_attendance_percent,
    );
    const certificate = await deliverCertificate(
      tx,
      row,
      readiness.attendancePercent,
      row.score_over_20,
      actor.id,
      settings,
    );
    await tx.execute('UPDATE exam_registrations SET certificate_id = $2 WHERE id = $1', [
      registrationId,
      certificate.id,
    ]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'certificate_issued_manually',
      targetType: 'exam_registration',
      targetId: registrationId,
      details: { certificateId: certificate.id },
      ip: actor.ip,
    });
    return { certificate, settings };
  });
  await announceCertificate(db, outcome.certificate, outcome.settings);
  return toCertificateDto(outcome.certificate);
}

// ---------------------------------------------------------------------------
// Côté candidat
// ---------------------------------------------------------------------------

/** Sessions à venir des formations certifiantes suivies, et conditions de chacun. */
export async function myExams(db: Db, viewer: RoomViewer): Promise<MyExamsDto> {
  const enrollments = (await listEnrollments(db, viewer.id)).filter(
    (enrollment) =>
      enrollment.track === 'certified' && enrollment.status !== 'archived' && enrollment.status !== 'blocked_payment',
  );
  if (enrollments.length === 0) return { programs: [] };
  const programIds = [...new Set(enrollments.map((enrollment) => enrollment.program_id))];
  const sessions = await exams.listUpcomingExamSessions(db, programIds, new Date());
  const [programs, settings, registrations] = await Promise.all([
    programsById(db, programIds),
    getSettings(db),
    exams.listRegistrationsInSessions(
      db,
      viewer.id,
      sessions.map((session) => session.id),
    ),
  ]);
  const programsShown: MyExamProgramDto[] = [];
  for (const enrollment of enrollments) {
    const program = programs.get(enrollment.program_id);
    if (!program) continue;
    const readiness = await readinessOf(
      db,
      viewer.id,
      program.id,
      enrollment.progress_percent,
      program.min_attendance_percent,
    );
    programsShown.push({
      program: { id: program.id, code: program.code, title: program.title, type: program.type },
      readiness,
      sessions: sessions
        .filter((session) => session.program_id === program.id)
        .slice(0, SESSIONS_SHOWN_PER_PROGRAM)
        .map((session): MyExamSessionDto => {
          const mine = registrations.find((registration) => registration.exam_session_id === session.id);
          return {
            ...sessionSummaryOf(session),
            seatsLeft: Math.max(0, session.capacity - session.seats_taken),
            registrationOpen: examRegistrationOpen(session, settings.examRegistrationClosesHours),
            registrationClosesAt: registrationClosesAt(session, settings),
            registration: mine
              ? { id: mine.id, convocationNumber: mine.convocation_number, status: mine.status }
              : null,
          };
        }),
    });
  }
  return { programs: programsShown };
}

export async function myRegistrations(db: Db, viewer: RoomViewer): Promise<MyExamRegistrationsDto> {
  const rows = await exams.listRegistrationsOfUser(db, viewer.id, MY_REGISTRATIONS_SHOWN);
  return { registrations: rows.map(myRegistrationDtoOf) };
}

export async function registerSelf(db: Db, actor: ExamActor, sessionId: number): Promise<MyExamRegistrationDto> {
  const session = await exams.findExamSession(db, sessionId);
  if (!session) throw notFound('Session d’examen introuvable.');
  const program = await findProgram(db, session.program_id);
  if (!program) throw notFound('Formation introuvable.');
  const enrollment = await requireActiveEnrollment(db, actor, program);
  if (enrollment.track !== 'certified') {
    throw forbidden(
      'La voie d’audit libre ne donne pas accès aux examens : passez en voie certifiante pour vous présenter.',
    );
  }
  return myRegistrationDtoOf(await registerCandidate(db, actor, sessionId, actor.id, { staff: false }));
}

export async function cancelSelfRegistration(db: Db, actor: ExamActor, sessionId: number): Promise<void> {
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const session = await exams.lockExamSession(tx, sessionId);
    if (!session) throw notFound('Session d’examen introuvable.');
    const row = await tx.one<ExamRegistrationRow>(
      'SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE',
      [sessionId, actor.id],
    );
    if (!row || row.status === 'cancelled') throw notFound('Inscription introuvable.');
    if (session.status !== 'scheduled') throw conflict('Cette session a commencé : l’inscription ne s’annule plus.');
    if (row.status !== 'registered') {
      throw conflict('Votre présence est déjà constatée : l’inscription ne s’annule plus.');
    }
    await tx.execute(`UPDATE exam_registrations SET status = 'cancelled' WHERE id = $1`, [row.id]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'exam_registration_cancelled',
      targetType: 'exam_registration',
      targetId: row.id,
      ip: actor.ip,
    });
    // Le désistement laisse une trace écrite, au candidat comme à la scolarité.
    const view = await exams.findExamRegistration(tx, row.id);
    if (view) await sendExamDeregistration(tx, view, settings, { byStaff: false });
  });
}

/** Convocation au format PDF, pour son destinataire seulement. */
export async function myConvocationPdf(
  db: Db,
  viewer: RoomViewer,
  registrationId: number,
): Promise<{ buffer: Buffer; fileName: string } | null> {
  const row = await exams.findExamRegistration(db, registrationId);
  if (!row || row.user_id !== viewer.id || row.status === 'cancelled') return null;
  const buffer = await renderConvocationPdf({
    convocationNumber: row.convocation_number,
    examTitle: row.session_title,
    programTitle: row.program_title,
    sessionAt: row.session_at,
    durationMinutes: row.duration_minutes,
    locationCampus: row.location_campus,
    roomNumber: row.room_number,
    supervisorName: row.supervisor_name,
    candidate: { name: nameOf(row), email: row.student_email },
    arrivalMinutes: EXAM_ARRIVAL_MINUTES,
    accountUrl: `${config.APP_URL}/espace-personnel/examens`,
    settings: await getSettings(db),
  });
  return { buffer, fileName: `convocation-${row.convocation_number}.pdf` };
}
