import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  ExamCandidatePageDto,
  ExamRegistrationDto,
  ExamRegistrationPageDto,
  ExamSessionDto,
  ExamSessionPageDto,
  MyExamProgramDto,
  MyExamRegistrationDto,
  MyExamRegistrationsDto,
} from '../../shared/api/exams.ts';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { insertExamSession } from '../../server/db/repositories/exams.ts';
import { sendExamReminders } from '../../server/services/exam-mails.ts';
import {
  bringExamDay,
  daysAhead,
  examPath,
  gradePath,
  mailsOf,
  makeCandidateReady,
  planExamSession,
  SESSIONS,
  type SessionSeed,
} from '../helpers/exams.ts';
import {
  createProgram,
  createUser,
  enrollUser,
  seedCurriculum,
  sessionFor,
  type EnrollmentSeed,
  type UserOverrides,
} from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

/**
 * Examens finaux en présentiel : de la planification de la session à la publication des
 * résultats, chaque étape décidée par le serveur, convocations comprises.
 */

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

interface Member {
  id: number;
  email: string;
  client: TestClient;
}

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}): Promise<Member> {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

/** Une formation et sa leçon, pour y rattacher le suivi d'assiduité des candidats. */
async function plantProgram(options: { teacherIds?: number[] } = {}) {
  const program = await createProgram(server.db, options);
  const modules = await seedCurriculum(server.db, program.id, [
    { lessons: [{ orderIndex: 1, title: 'Introduction', durationMinutes: 10 }] },
  ]);
  return { programId: program.id, lessonId: modules[0]!.lessons[0]!.id };
}

/** Inscrit à la voie certifiante, accès actif sauf précision contraire. */
async function candidate(programId: number, overrides: UserOverrides = {}, seed: EnrollmentSeed = {}): Promise<Member> {
  const student = await member(overrides.role ?? 'student', overrides);
  await enrollUser(server.db, student.id, programId, seed);
  return student;
}

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

const auditActions = async (): Promise<string[]> =>
  (await server.db.many<{ action: string }>('SELECT action FROM audit_logs ORDER BY id')).map((row) => row.action);

const registrationsOf = async (lead: Member, sessionId: number): Promise<ExamRegistrationDto[]> =>
  bodyAs<ExamRegistrationPageDto>(await lead.client.get(`${examPath(sessionId)}/registrations`)).registrations;

const myPrograms = async (client: TestClient): Promise<MyExamProgramDto[]> =>
  bodyAs<{ programs: MyExamProgramDto[] }>(await client.get('/api/me/exams')).programs;

const myRegistrations = async (client: TestClient): Promise<MyExamRegistrationDto[]> =>
  bodyAs<MyExamRegistrationsDto>(await client.get('/api/me/exam-registrations')).registrations;

describe('sessions d’examen', () => {
  it('réserve la planification à qui gère les examens, et ne planifie que l’avenir lointain', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const finance = await member('finance');
    const { programId } = await plantProgram({ teacherIds: [teacher.id] });
    const student = await candidate(programId);
    const seed: SessionSeed = {
      programId,
      title: 'Examen final — Architecture',
      sessionAt: daysAhead(10),
      locationCampus: 'Campus de Conakry',
      roomNumber: 'Bâtiment B, salle 12',
      supervisorName: 'Mme Kaba',
      capacity: 30,
    };

    // Sans compte, sans droit applicatif, ou enseignant : rien ne se planifie.
    expect((await server.client.post(SESSIONS, seed)).status).toBe(401);
    expect((await student.client.post(SESSIONS, seed)).status).toBe(403);
    expect((await teacher.client.post(SESSIONS, seed)).status).toBe(403);
    expect((await finance.client.post(SESSIONS, seed)).status).toBe(403);
    expect(await server.db.many('SELECT id FROM exam_sessions')).toEqual([]);

    // Formulaire : chaque champ est borné, aucun champ inconnu ne passe.
    const refuse = async (patch: Record<string, unknown>, status = 400): Promise<void> => {
      const response = await lead.client.post(SESSIONS, { ...seed, ...patch });
      expect(response.status, JSON.stringify(patch)).toBe(status);
    };
    await refuse({ programId: 9999 }, 404);
    await refuse({ title: '' });
    await refuse({ sessionAt: 'pas une date' });
    await refuse({ durationMinutes: 10 });
    await refuse({ capacity: 0 });
    await refuse({ supervisorName: '   ' });
    await refuse({ inconnu: true });

    // Trop proche : le refus dit le plus tôt possible, juste après la clôture des inscriptions.
    const tooSoon = await lead.client.post(SESSIONS, { ...seed, sessionAt: daysAhead(1) });
    expect(tooSoon.status).toBe(400);
    const earliest = Date.parse(
      bodyAs<{ error: { details: { earliestStart: string } } }>(tooSoon).error.details.earliestStart,
    );
    expect(earliest - Date.now()).toBeGreaterThanOrEqual(47.9 * 3_600_000);
    expect(earliest - Date.now()).toBeLessThanOrEqual(48.1 * 3_600_000);

    const created = await planExamSession(lead.client, { ...seed, notes: 'Convocation à imprimer' });
    expect(created).toMatchObject({
      program: { id: programId, code: expect.any(String), title: expect.any(String), type: 'cursus' },
      title: 'Examen final — Architecture',
      sessionAt: seed.sessionAt,
      endsAt: new Date(Date.parse(seed.sessionAt!) + 120 * 60_000).toISOString(),
      durationMinutes: 120,
      locationCampus: 'Campus de Conakry',
      roomNumber: 'Bâtiment B, salle 12',
      supervisorName: 'Mme Kaba',
      capacity: 30,
      notes: 'Convocation à imprimer',
      status: 'scheduled',
      resultsPublishedAt: null,
      registrationOpen: true,
      registrationClosesAt: new Date(Date.parse(seed.sessionAt!) - 48 * 3_600_000).toISOString(),
      seatsTaken: 0,
      counts: { present: 0, graded: 0, validated: 0, absent: 0 },
      permissions: { manage: true, grade: true, validate: true },
    });

    // Lecture : l'équipe de la formation, chacune avec ses droits ; personne d'autre.
    const byProgram = `${SESSIONS}?programId=${programId}`;
    const listed = bodyAs<ExamSessionPageDto>(await lead.client.get(byProgram));
    expect(listed).toMatchObject({ total: 1, page: 1, limit: 20 });
    expect(listed.sessions.map((session) => session.id)).toEqual([created.id]);
    expect(bodyAs<ExamSessionDto>(await lead.client.get(examPath(created.id))).id).toBe(created.id);
    expect(bodyAs<ExamSessionPageDto>(await teacher.client.get(byProgram)).sessions[0]?.permissions).toEqual({
      manage: false,
      grade: true,
      validate: false,
    });
    // Un enseignant lit les examens de ses formations : il en désigne une.
    expect((await teacher.client.get(SESSIONS)).status).toBe(403);
    const outsider = await member('teacher');
    expect((await outsider.client.get(byProgram)).status).toBe(403);
    expect((await outsider.client.get(examPath(created.id))).status).toBe(403);
    expect((await student.client.get(byProgram)).status).toBe(403);
    expect((await finance.client.get(byProgram)).status).toBe(403);
    expect((await server.client.get(SESSIONS)).status).toBe(401);
    expect((await lead.client.get(examPath(9999))).status).toBe(404);
    // L'administration lit tout sans nommer de formation ; le filtre par état tient.
    const admin = await member('admin');
    expect(bodyAs<ExamSessionPageDto>(await admin.client.get(SESSIONS)).total).toBe(1);
    expect(bodyAs<ExamSessionPageDto>(await lead.client.get(`${byProgram}&status=ongoing`)).total).toBe(0);
    expect(await auditActions()).toEqual(['exam_session_created']);
  });

  it('convoque à nouveau les inscrits quand la date ou le lieu change, et seulement dans ce cas', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId } = await plantProgram({ teacherIds: [teacher.id] });
    const student = await candidate(programId);
    const session = await planExamSession(lead.client, { programId });
    expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    expect((await mailsOf(server.db)).map((mail) => mail.subject)).toEqual([
      expect.stringMatching(/^Convocation à l’examen du /),
    ]);

    // Un changement sans effet sur l'organisation ne convoque personne…
    const retitled = await lead.client.patch(examPath(session.id), { title: 'Examen final — Architecture' });
    expect(retitled.status).toBe(200);
    expect(bodyAs<ExamSessionDto>(retitled).title).toBe('Examen final — Architecture');
    // …ni renvoyer une valeur identique.
    expect((await lead.client.patch(examPath(session.id), { roomNumber: session.roomNumber })).status).toBe(200);
    expect(await mailsOf(server.db)).toHaveLength(1);

    // Date et salle changent : chaque inscrit reçoit une convocation à jour.
    const later = daysAhead(20);
    const moved = await lead.client.patch(examPath(session.id), { sessionAt: later, roomNumber: 'Amphi 2' });
    expect(moved.status).toBe(200);
    expect(bodyAs<ExamSessionDto>(moved).registrationClosesAt).toBe(
      new Date(Date.parse(later) - 48 * 3_600_000).toISOString(),
    );
    const mails = await mailsOf(server.db);
    expect(mails).toHaveLength(2);
    expect(mails[1]).toMatchObject({
      template_key: 'exam_summons',
      recipient_email: student.email,
      subject: expect.stringMatching(/^Convocation modifiée : examen du /),
    });
    expect(mails[1]?.text_body).toContain('Amphi 2');
    // Même inscription, même numéro de convocation ; les relances repartent pour la nouvelle date.
    expect(await server.db.many('SELECT convocation_number, reminder_stage FROM exam_registrations')).toEqual([
      { convocation_number: 'CONV-2026-000001', reminder_stage: 0 },
    ]);

    // Refus : capacité nulle ou sous les inscrits, date trop proche, formation immuable, champs inconnus.
    expect(await lead.client.patch(examPath(session.id), { capacity: 0 })).toMatchObject(
      refused(400, 'VALIDATION_ERROR'),
    );
    const second = await candidate(programId);
    expect((await second.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    expect(await lead.client.patch(examPath(session.id), { capacity: 1 })).toMatchObject(refused(409, 'CONFLICT'));
    expect((await lead.client.patch(examPath(session.id), { sessionAt: daysAhead(1) })).status).toBe(400);
    expect((await lead.client.patch(examPath(session.id), { programId: 9999 })).status).toBe(400);
    expect((await lead.client.patch(examPath(session.id), { inconnu: true })).status).toBe(400);
    expect((await teacher.client.patch(examPath(session.id), { notes: 'Pas à moi' })).status).toBe(403);
    // Deux modifications effectives seulement : les traces le disent.
    expect((await auditActions()).filter((action) => action === 'exam_session_updated')).toHaveLength(2);
  });

  it('suit les états d’une session, et n’annule que tant qu’aucune copie n’est notée', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId } = await plantProgram({ teacherIds: [teacher.id] });
    const [first, second] = [await candidate(programId), await candidate(programId)];
    const session = await planExamSession(lead.client, { programId });
    for (const student of [first, second]) {
      expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    }
    const statusPath = `${examPath(session.id)}/status`;

    expect((await teacher.client.post(statusPath, { status: 'ongoing' })).status).toBe(403);
    expect((await first.client.post(statusPath, { status: 'ongoing' })).status).toBe(403);
    expect(await lead.client.post(statusPath, { status: 'completed' })).toMatchObject(refused(409, 'CONFLICT'));
    expect(await lead.client.post(statusPath, { status: 'demain' })).toMatchObject(refused(400, 'VALIDATION_ERROR'));

    // Démarrée, la session n'inscrit plus.
    const started = await lead.client.post(statusPath, { status: 'ongoing' });
    expect(started.status).toBe(200);
    expect(bodyAs<ExamSessionDto>(started)).toMatchObject({ status: 'ongoing', registrationOpen: false });
    const late = await candidate(programId);
    expect(await late.client.post(`/api/me/exams/${session.id}/register`)).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'REGISTRATION_CLOSED' }),
    );
    expect(await lead.client.post(statusPath, { status: 'scheduled' })).toMatchObject(refused(409, 'CONFLICT'));

    // Une copie notée : la session ne s'annule plus ; elle se clôt.
    await bringExamDay(server.db, session.id);
    expect((await lead.client.post(`${examPath(session.id)}/attendance`, { absentUserIds: [] })).status).toBe(200);
    const graded = (await registrationsOf(lead, session.id))[0]!;
    expect((await teacher.client.post(gradePath(graded.id), { scoreOver20: 12, comment: 'Solide' })).status).toBe(200);
    expect(await lead.client.post(statusPath, { status: 'cancelled' })).toMatchObject({
      status: 409,
      body: { error: { message: expect.stringContaining('notées') } },
    });
    const closed = await lead.client.post(statusPath, { status: 'completed' });
    expect(closed.status).toBe(200);
    expect(bodyAs<ExamSessionDto>(closed).counts).toMatchObject({ present: 2, graded: 1 });
    expect(await lead.client.post(statusPath, { status: 'ongoing' })).toMatchObject(refused(409, 'CONFLICT'));
    expect(await lead.client.patch(examPath(session.id), { notes: 'Trop tard' })).toMatchObject(
      refused(409, 'CONFLICT'),
    );

    // Autre session, annulée à temps : chaque inscrit en est prévenu, et les places se libèrent.
    const other = await planExamSession(lead.client, { programId, capacity: 2 });
    for (const student of [first, late]) {
      expect((await student.client.post(`/api/me/exams/${other.id}/register`)).status).toBe(201);
    }
    const cancelled = await lead.client.post(`${examPath(other.id)}/status`, { status: 'cancelled' });
    expect(cancelled.status).toBe(200);
    expect(bodyAs<ExamSessionDto>(cancelled)).toMatchObject({ status: 'cancelled', seatsTaken: 0 });
    const mails = await mailsOf(server.db);
    expect(mails.slice(-2).map((mail) => [mail.template_key, mail.recipient_email, mail.subject])).toEqual([
      ['exam_summons', first.email, 'Session d’examen annulée : Examen final'],
      ['exam_summons', late.email, 'Session d’examen annulée : Examen final'],
    ]);
    expect(
      await server.db.many<{ status: string }>(
        'SELECT status FROM exam_registrations WHERE exam_session_id = $1 ORDER BY id',
        [other.id],
      ),
    ).toEqual([{ status: 'cancelled' }, { status: 'cancelled' }]);
    expect(await lead.client.post(`${examPath(other.id)}/status`, { status: 'ongoing' })).toMatchObject(
      refused(409, 'CONFLICT'),
    );
    expect(await late.client.post(`/api/me/exams/${other.id}/register`)).toMatchObject(refused(409, 'CONFLICT'));
    expect(await lead.client.post(`${examPath(other.id)}/publish`)).toMatchObject(refused(409, 'CONFLICT'));
    expect((await auditActions()).filter((action) => action === 'exam_session_status')).toHaveLength(3);
  });
});

describe('inscriptions et convocations', () => {
  it('inscrit un candidat de la voie certifiante dans la fenêtre, lui envoie sa convocation, et tient les places', async () => {
    const lead = await member('pedagogical_lead');
    const { programId } = await plantProgram();
    const session = await planExamSession(lead.client, { programId, capacity: 2 });
    const registerPath = `/api/me/exams/${session.id}/register`;

    // Sans inscription certifiante à accès actif, rien : ni auditeur, ni suspendu, ni non inscrit.
    const auditor = await member('auditor');
    await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    expect(await auditor.client.post(registerPath)).toMatchObject(refused(403, 'FORBIDDEN'));
    const blocked = await candidate(programId, {}, { status: 'blocked_payment' });
    expect(await blocked.client.post(registerPath)).toMatchObject(refused(423, 'ACCESS_SUSPENDED'));
    const elsewhere = await candidate((await plantProgram()).programId);
    expect(await elsewhere.client.post(registerPath)).toMatchObject(refused(403, 'ENROLLMENT_REQUIRED'));
    expect((await server.client.post(registerPath)).status).toBe(401);
    expect((await elsewhere.client.post('/api/me/exams/9999/register')).status).toBe(404);

    const [first, second] = [await candidate(programId), await candidate(programId)];
    expect(await myRegistrations(first.client)).toEqual([]);

    // Sa formation, les sessions à venir, et ce qui lui manque pour être certifié.
    const mine = await myPrograms(first.client);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      program: { id: programId, type: 'cursus' },
      readiness: {
        progressPercent: 0,
        attendancePercent: 0,
        minAttendancePercent: 75,
        eligible: false,
        reasons: ['Progression des modules : 0 % sur 100 % requis.', 'Assiduité vérifiée : 0 % sur 75 % requis.'],
      },
    });
    expect(mine[0]?.sessions[0]).toMatchObject({
      id: session.id,
      seatsLeft: 2,
      registrationOpen: true,
      registration: null,
    });
    // L'auditeur et le suspendu n'ont aucun examen proposé.
    for (const excluded of [auditor, blocked]) {
      expect(await myPrograms(excluded.client)).toEqual([]);
    }

    // Inscription : convocation numérotée, expédiée dans la même transaction.
    const registered = await first.client.post(registerPath);
    expect(registered.status).toBe(201);
    const registration = bodyAs<MyExamRegistrationDto>(registered);
    expect(registration).toMatchObject({
      id: expect.any(Number),
      status: 'registered',
      convocationNumber: 'CONV-2026-000001',
      program: { id: programId },
      scoreOver20: null,
      teacherComment: null,
      mention: null,
      certificateId: null,
    });
    expect(registration.exam).toMatchObject({
      id: session.id,
      title: 'Examen final',
      locationCampus: 'Campus de Conakry',
      roomNumber: 'Bâtiment B, salle 12',
      supervisorName: 'Mme Kaba',
      status: 'scheduled',
      resultsPublishedAt: null,
    });
    const [mail] = await mailsOf(server.db);
    expect(mail).toMatchObject({ template_key: 'exam_summons', recipient_email: first.email });
    expect(mail?.subject).toMatch(/^Convocation à l’examen du .+$/);
    expect(mail?.text_body).toContain('Convocation n° : CONV-2026-000001');
    expect(mail?.text_body).toContain('Présence exigée : 30 minutes avant le début');
    expect(mail?.text_body).toContain('Campus de Conakry');
    expect(mail?.text_body).toContain('Bâtiment B, salle 12');

    // Deux fois le même candidat : refusé.
    expect(await first.client.post(registerPath)).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'ALREADY_REGISTERED' }),
    );
    // Sa convocation s'imprime, et n'appartient qu'à lui.
    const convocationPath = `/api/me/exam-registrations/${registration.id}/convocation`;
    const convocation = await first.client.get(convocationPath);
    expect(convocation.status).toBe(200);
    expect(convocation.headers.get('Content-Type')).toBe('application/pdf');
    expect(convocation.headers.get('Content-Disposition')).toContain(
      'attachment; filename="convocation-CONV-2026-000001.pdf"',
    );
    expect(convocation.text.startsWith('%PDF')).toBe(true);
    expect(Number(convocation.headers.get('Content-Length'))).toBeGreaterThan(1000);
    expect((await second.client.get(convocationPath)).status).toBe(404);

    // Places : deux prises, la troisième attend.
    expect((await second.client.post(registerPath)).status).toBe(201);
    const third = await candidate(programId);
    expect(await third.client.post(registerPath)).toMatchObject(refused(409, 'CONFLICT', { reason: 'SESSION_FULL' }));
    expect((await myPrograms(first.client))[0]?.sessions[0]).toMatchObject({
      seatsLeft: 0,
      registration: { id: registration.id, convocationNumber: 'CONV-2026-000001', status: 'registered' },
    });
    // Le premier se désiste : sa place revient, sa convocation disparaît, il en garde la trace écrite, et peut revenir.
    expect((await first.client.delete(registerPath)).status).toBe(204);
    expect((await first.client.get(convocationPath)).status).toBe(404);
    expect(await myRegistrations(first.client)).toMatchObject([{ id: registration.id, status: 'cancelled' }]);
    const withdrawn = (await mailsOf(server.db)).at(-1);
    expect(withdrawn).toMatchObject({
      template_key: 'exam_summons',
      recipient_email: first.email,
      subject: expect.stringContaining('Inscription annulée : examen du'),
    });
    expect(withdrawn?.text_body).toContain('Vous avez annulé votre inscription');
    expect((await first.client.delete(registerPath)).status).toBe(404);
    expect((await third.client.post(registerPath)).status).toBe(201);
    const back = await first.client.post(registerPath);
    expect(back.status).toBe(201);
    // Une inscription reprise garde sa ligne, avec une convocation neuve.
    expect(bodyAs<MyExamRegistrationDto>(back)).toMatchObject({
      id: registration.id,
      convocationNumber: 'CONV-2026-000004',
    });
    expect(await server.db.many('SELECT COUNT(*)::int AS count FROM exam_registrations')).toEqual([{ count: 3 }]);
    // Quatre convocations émises, sans trou : 1, 2, 3 (au troisième), 4 (reprise du premier).
    expect(await server.db.many('SELECT next_value FROM document_counters WHERE kind = $1', ['CONV'])).toEqual([
      { next_value: 5 },
    ]);

    // Hors fenêtre (moins de 48 heures) : le candidat est refusé, la scolarité passe encore.
    const soon = await insertExamSession(server.db, {
      program_id: programId,
      title: 'Session rapprochée',
      session_at: new Date(Date.now() + 36 * 3_600_000),
      location_campus: 'Campus de Conakry',
      supervisor_name: 'M. Diallo',
      capacity: 5,
      duration_minutes: 60,
    });
    const latecomer = await candidate(programId);
    const closed = await latecomer.client.post(`/api/me/exams/${soon.id}/register`);
    expect(closed).toMatchObject(refused(409, 'CONFLICT', { reason: 'REGISTRATION_CLOSED' }));
    expect(bodyAs<{ error: { message: string } }>(closed).error.message).toContain('closes depuis le');
    expect((await lead.client.post(`${examPath(soon.id)}/registrations`, { userId: latecomer.id })).status).toBe(201);

    expect((await auditActions()).filter((action) => action.startsWith('exam_registration'))).toEqual([
      'exam_registration',
      'exam_registration',
      'exam_registration_cancelled',
      'exam_registration',
      'exam_registration',
      'exam_registration_by_staff',
    ]);
  });

  it('inscrit un candidat depuis la scolarité, parmi ceux de la voie certifiante dont l’accès n’est pas suspendu', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId, lessonId } = await plantProgram({ teacherIds: [teacher.id] });
    const session = await planExamSession(lead.client, { programId });
    const [Mariama, Ibrahima, Fatou] = [
      await candidate(programId, { firstName: 'Mariama', lastName: 'Ba' }),
      await candidate(programId, { firstName: 'Ibrahima', lastName: 'Sow' }),
      await candidate(programId, { firstName: 'Fatou', lastName: 'Camara' }),
    ];
    await makeCandidateReady(server.db, Ibrahima.id, programId, lessonId);
    const auditor = await member('auditor');
    await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    const blocked = await candidate(programId, {}, { status: 'blocked_payment' });
    const registerPath = `${examPath(session.id)}/registrations`;
    const notReady = {
      progressPercent: 0,
      attendancePercent: 0,
      minAttendancePercent: 75,
      eligible: false,
      reasons: expect.any(Array),
    };

    // Seuls les candidats possibles sont proposés, dans l'ordre alphabétique, avec leurs conditions.
    const candidatesPath = `${examPath(session.id)}/candidates`;
    const listed = bodyAs<ExamCandidatePageDto>(await lead.client.get(candidatesPath));
    expect(listed).toEqual({
      total: 3,
      candidates: [
        { id: Mariama.id, name: 'Mariama Ba', email: Mariama.email, readiness: notReady },
        { id: Fatou.id, name: 'Fatou Camara', email: Fatou.email, readiness: notReady },
        {
          id: Ibrahima.id,
          name: 'Ibrahima Sow',
          email: Ibrahima.email,
          readiness: {
            progressPercent: 100,
            attendancePercent: 83,
            minAttendancePercent: 75,
            eligible: true,
            reasons: [],
          },
        },
      ],
    });
    const search = bodyAs<ExamCandidatePageDto>(await lead.client.get(`${candidatesPath}?search=SOW`));
    expect(search.candidates.map((row) => row.id)).toEqual([Ibrahima.id]);
    expect(bodyAs<ExamCandidatePageDto>(await lead.client.get(`${candidatesPath}?search=zz`)).total).toBe(0);

    // Sans droit de gestion : ni liste, ni inscription.
    expect((await teacher.client.get(candidatesPath)).status).toBe(403);
    expect((await teacher.client.post(registerPath, { userId: Mariama.id })).status).toBe(403);

    expect(await lead.client.post(registerPath, { userId: auditor.id })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'audit_track' }),
    );
    expect(await lead.client.post(registerPath, { userId: blocked.id })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'payment' }),
    );
    expect(await lead.client.post(registerPath, { userId: 9999 })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'not_enrolled' }),
    );
    expect((await lead.client.post(registerPath, {})).status).toBe(400);

    const registered = await lead.client.post(registerPath, { userId: Ibrahima.id });
    expect(registered.status).toBe(201);
    expect(bodyAs<ExamRegistrationDto>(registered)).toMatchObject({
      student: { id: Ibrahima.id, name: 'Ibrahima Sow', email: Ibrahima.email },
      session: { id: session.id, status: 'scheduled' },
      program: { id: programId },
      status: 'registered',
      convocationNumber: 'CONV-2026-000001',
      readiness: { eligible: true, reasons: [] },
      attendanceSigned: false,
      signedBy: null,
      scoreOver20: null,
      gradedBy: null,
      gradedAt: null,
      validatedBy: null,
      validatedAt: null,
      certificateId: null,
    });
    expect((await mailsOf(server.db))[0]?.recipient_email).toBe(Ibrahima.email);
    expect(await lead.client.post(registerPath, { userId: Ibrahima.id })).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'ALREADY_REGISTERED' }),
    );
    // Il ne figure plus parmi les candidats.
    expect(bodyAs<ExamCandidatePageDto>(await lead.client.get(candidatesPath)).total).toBe(2);

    // La scolarité peut annuler une inscription tant qu'aucune présence n'est constatée ; le candidat l'apprend.
    expect((await lead.client.delete(`${registerPath}/${Ibrahima.id}`)).status).toBe(204);
    expect((await lead.client.delete(`${registerPath}/${Ibrahima.id}`)).status).toBe(404);
    expect((await lead.client.delete(`${registerPath}/9999`)).status).toBe(404);
    const struck = (await mailsOf(server.db)).at(-1);
    expect(struck).toMatchObject({
      template_key: 'exam_summons',
      recipient_email: Ibrahima.email,
      subject: expect.stringContaining('Inscription annulée : examen du'),
    });
    expect(struck?.text_body).toContain('La scolarité a annulé votre inscription');
    expect(bodyAs<ExamCandidatePageDto>(await lead.client.get(candidatesPath)).total).toBe(3);
    expect((await registrationsOf(lead, session.id)).map((row) => row.status)).toEqual(['cancelled']);
  });

  it('relance chaque candidat à chaque palier des réglages, une seule fois', async () => {
    const lead = await member('pedagogical_lead');
    const { programId } = await plantProgram();
    const session = await planExamSession(lead.client, { programId, sessionAt: daysAhead(30) });
    const [first, second] = [await candidate(programId), await candidate(programId)];
    for (const student of [first, second]) {
      expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    }
    const remind = (now: Date): Promise<number> => sendExamReminders(server.db, DEFAULT_SETTINGS, now);
    const before = (days: number): Date => new Date(Date.parse(session.sessionAt) - days * 86_400_000);

    // À un mois, puis à quinze jours : aucun palier n'est dû.
    expect(await remind(new Date())).toBe(0);
    expect(await remind(before(15))).toBe(0);

    // À dix jours : le palier de 14 jours est dû, celui de 7 jours non.
    expect(await remind(before(10))).toBe(2);
    expect((await mailsOf(server.db)).slice(2).map((mail) => [mail.recipient_email, mail.subject])).toEqual([
      [first.email, 'Rappel : votre examen a lieu dans 10 jours'],
      [second.email, 'Rappel : votre examen a lieu dans 10 jours'],
    ]);
    // Relancé, le palier ne revient pas.
    expect(await remind(before(10))).toBe(0);
    expect(await remind(before(9))).toBe(0);

    // À cinq jours : le dernier palier, une fois ; la veille, plus rien.
    expect(await remind(before(5))).toBe(2);
    expect(await remind(before(5))).toBe(0);
    expect(await remind(before(1))).toBe(0);
    const subjects = (await mailsOf(server.db)).map((mail) => mail.subject);
    expect(subjects.slice(4)).toEqual([
      'Rappel : votre examen a lieu dans 5 jours',
      'Rappel : votre examen a lieu dans 5 jours',
    ]);
    expect(subjects).toHaveLength(6);
    expect(await server.db.many('SELECT reminder_stage FROM exam_registrations ORDER BY id')).toEqual([
      { reminder_stage: 2 },
      { reminder_stage: 2 },
    ]);
    // Le texte de la relance redonne l'essentiel de la convocation.
    expect((await mailsOf(server.db))[2]?.text_body).toContain('Convocation n° : CONV-2026-000001');
  });
});

describe('présences et feuille d’émargement', () => {
  it('édite la feuille d’émargement, et constate les présences à partir de l’heure de l’épreuve', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId } = await plantProgram({ teacherIds: [teacher.id] });
    const [Mariama, Fatou, Ibrahima] = [
      await candidate(programId, { firstName: 'Mariama', lastName: 'Ba' }),
      await candidate(programId, { firstName: 'Fatou', lastName: 'Camara' }),
      await candidate(programId, { firstName: 'Ibrahima', lastName: 'Sow' }),
    ];
    const session = await planExamSession(lead.client, { programId });
    for (const student of [Mariama, Fatou, Ibrahima]) {
      expect((await lead.client.post(`${examPath(session.id)}/registrations`, { userId: student.id })).status).toBe(
        201,
      );
    }
    const sheetPath = `${examPath(session.id)}/attendance-sheet`;
    const attendancePath = `${examPath(session.id)}/attendance`;

    // La feuille se lit par l'équipe, jamais par un candidat ou un enseignant d'ailleurs.
    const sheet = await teacher.client.get(sheetPath);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('Content-Type')).toBe('application/pdf');
    expect(sheet.headers.get('Content-Disposition')).toContain('attachment; filename="feuille-emargement-');
    expect(sheet.text.startsWith('%PDF')).toBe(true);
    expect(Number(sheet.headers.get('Content-Length'))).toBeGreaterThan(1000);
    expect((await Mariama.client.get(sheetPath)).status).toBe(403);
    expect((await (await member('teacher')).client.get(sheetPath)).status).toBe(403);
    expect((await lead.client.get(`${examPath(9999)}/attendance-sheet`)).status).toBe(404);
    expect((await auditActions()).filter((action) => action === 'exam_attendance_sheet_printed')).toHaveLength(1);

    // Les inscrits, dans l'ordre de la feuille, avec leurs numéros de convocation.
    expect((await registrationsOf(lead, session.id)).map((row) => [row.student.name, row.convocationNumber])).toEqual([
      ['Mariama Ba', 'CONV-2026-000001'],
      ['Fatou Camara', 'CONV-2026-000002'],
      ['Ibrahima Sow', 'CONV-2026-000003'],
    ]);
    const search = bodyAs<ExamRegistrationPageDto>(
      await lead.client.get(`${examPath(session.id)}/registrations?search=camara`),
    );
    expect(search.total).toBe(1);
    expect(search.registrations[0]?.student.id).toBe(Fatou.id);

    // Avant l'heure, rien ne se constate.
    expect(await lead.client.post(attendancePath, { absentUserIds: [] })).toMatchObject(refused(409, 'CONFLICT'));
    expect((await Mariama.client.post(attendancePath, { absentUserIds: [] })).status).toBe(403);

    await bringExamDay(server.db, session.id);
    expect((await lead.client.post(`${examPath(session.id)}/status`, { status: 'ongoing' })).status).toBe(200);
    // Un compte cité absent doit être inscrit à la session.
    expect(await lead.client.post(attendancePath, { absentUserIds: [9999] })).toMatchObject(
      refused(400, 'BAD_REQUEST'),
    );
    expect(await lead.client.post(attendancePath, { absentUserIds: [Mariama.id], extra: true })).toMatchObject(
      refused(400, 'VALIDATION_ERROR'),
    );

    // Fatou est absente ; les deux autres sont là, présences constatées par l'enseignant.
    const recorded = await teacher.client.post(attendancePath, { absentUserIds: [Fatou.id] });
    expect(recorded.status).toBe(200);
    expect(bodyAs<{ present: number; absent: number }>(recorded)).toEqual({ present: 2, absent: 1 });
    expect(
      (await registrationsOf(lead, session.id)).map((row) => [
        row.student.id,
        row.status,
        row.attendanceSigned,
        row.signedBy?.id ?? null,
      ]),
    ).toEqual([
      [Mariama.id, 'registered', true, teacher.id],
      [Fatou.id, 'absent', false, null],
      [Ibrahima.id, 'registered', true, teacher.id],
    ]);
    expect(bodyAs<ExamSessionDto>(await lead.client.get(examPath(session.id))).counts).toEqual({
      present: 2,
      graded: 0,
      validated: 0,
      absent: 1,
    });

    // Erreur de saisie : la feuille se reprend tant que rien n'est noté.
    const corrected = await teacher.client.post(attendancePath, { absentUserIds: [] });
    expect(bodyAs<{ present: number; absent: number }>(corrected)).toEqual({ present: 3, absent: 0 });
    expect((await registrationsOf(lead, session.id)).find((row) => row.student.id === Fatou.id)).toMatchObject({
      status: 'registered',
      attendanceSigned: true,
      signedBy: { id: teacher.id },
    });
    expect((await auditActions()).filter((action) => action === 'exam_attendance_recorded')).toHaveLength(2);
  });
});

describe('notes et résultats', () => {
  it('réserve les notes à l’équipe de la formation, les tait jusqu’à la publication, puis prévient chaque candidat', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId, lessonId } = await plantProgram({ teacherIds: [teacher.id] });
    const [Mariama, Ibrahima, Fatou] = [
      await candidate(programId, { firstName: 'Mariama', lastName: 'Ba' }),
      await candidate(programId, { firstName: 'Ibrahima', lastName: 'Sow' }),
      await candidate(programId, { firstName: 'Fatou', lastName: 'Camara' }),
    ];
    await makeCandidateReady(server.db, Mariama.id, programId, lessonId);
    await makeCandidateReady(server.db, Ibrahima.id, programId, lessonId);
    const session = await planExamSession(lead.client, { programId });
    for (const student of [Mariama, Ibrahima, Fatou]) {
      expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    }
    await bringExamDay(server.db, session.id);
    expect((await lead.client.post(`${examPath(session.id)}/status`, { status: 'ongoing' })).status).toBe(200);
    expect((await lead.client.post(`${examPath(session.id)}/attendance`, { absentUserIds: [Fatou.id] })).status).toBe(
      200,
    );
    const byStudent = new Map((await registrationsOf(lead, session.id)).map((row) => [row.student.id, row]));
    const pathOf = (student: Member): string => `/api/exam/registrations/${byStudent.get(student.id)!.id}`;
    const silent = { scoreOver20: null, teacherComment: null, mention: null, certificateId: null };

    // Notes : bornées, au centième, par l'équipe de la formation seulement.
    expect((await server.client.post(`${pathOf(Mariama)}/grade`, { scoreOver20: 12, comment: '' })).status).toBe(401);
    expect((await Mariama.client.post(`${pathOf(Mariama)}/grade`, { scoreOver20: 20, comment: 'Génial' })).status).toBe(
      403,
    );
    expect(
      (await (await member('teacher')).client.post(`${pathOf(Mariama)}/grade`, { scoreOver20: 12, comment: '' }))
        .status,
    ).toBe(403);
    for (const scoreOver20 of [-1, 20.5, 12.345, '12']) {
      const refusedGrade = await teacher.client.post(`${pathOf(Mariama)}/grade`, { scoreOver20, comment: '' });
      expect(refusedGrade.status, String(scoreOver20)).toBe(400);
    }
    // Un absent n'a pas de copie à noter.
    expect(await teacher.client.post(`${pathOf(Fatou)}/grade`, { scoreOver20: 12, comment: '' })).toMatchObject(
      refused(409, 'CONFLICT'),
    );

    const graded = await teacher.client.post(`${pathOf(Mariama)}/grade`, {
      scoreOver20: 15.5,
      comment: 'Très bonne copie.',
    });
    expect(graded.status).toBe(200);
    expect(bodyAs<ExamRegistrationDto>(graded)).toMatchObject({
      status: 'graded',
      scoreOver20: 15.5,
      teacherComment: 'Très bonne copie.',
      gradedBy: { id: teacher.id, name: expect.any(String) },
      gradedAt: expect.any(String),
      readiness: { eligible: true },
    });
    // Une note se corrige, avec trace de l'ancienne.
    expect(
      bodyAs<ExamRegistrationDto>(
        await teacher.client.post(`${pathOf(Mariama)}/grade`, { scoreOver20: 15.75, comment: 'Après vérification.' }),
      ).scoreOver20,
    ).toBe(15.75);

    // Rien ne filtre avant la publication.
    expect((await myRegistrations(Mariama.client))[0]).toMatchObject({ status: 'registered', ...silent });

    // Publication : session close d'abord, puis chaque présent noté.
    expect(await lead.client.post(`${examPath(session.id)}/publish`)).toMatchObject(refused(409, 'CONFLICT'));
    expect((await teacher.client.post(`${examPath(session.id)}/status`, { status: 'completed' })).status).toBe(403);
    expect((await lead.client.post(`${examPath(session.id)}/status`, { status: 'completed' })).status).toBe(200);
    expect(await lead.client.post(`${examPath(session.id)}/publish`)).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'ungraded_candidates', count: 1 }),
    );
    expect(await mailsOf(server.db)).toHaveLength(3);
    // La direction pédagogique note aussi.
    expect((await lead.client.post(`${pathOf(Ibrahima)}/grade`, { scoreOver20: 9.5, comment: '' })).status).toBe(200);

    const before = Date.now();
    const published = await lead.client.post(`${examPath(session.id)}/publish`);
    expect(published.status).toBe(200);
    const publishedAt = Date.parse(bodyAs<ExamSessionDto>(published).resultsPublishedAt!);
    expect(publishedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(publishedAt).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await lead.client.post(`${examPath(session.id)}/publish`)).toMatchObject(refused(409, 'CONFLICT'));

    // Chaque candidat noté est prévenu ; l'absent, non.
    const results = (await mailsOf(server.db)).filter((mail) => mail.template_key === 'exam_results');
    expect(results.map((mail) => [mail.recipient_email, mail.subject])).toEqual([
      [Mariama.email, 'Résultat de l’examen : Examen final'],
      [Ibrahima.email, 'Résultat de l’examen : Examen final'],
    ]);
    expect(results[0]?.text_body).toContain('Note : 15,75/20');
    expect(results[0]?.text_body).toContain('Appréciation : Après vérification.');
    expect(results[0]?.text_body).toContain('Vous êtes reçu à cette épreuve');
    expect(results[1]?.text_body).toContain('Note : 9,5/20');
    expect(results[1]?.text_body).toContain('Vous n’êtes pas reçu');

    // Désormais, chacun lit son résultat — et rien que le sien.
    expect(await myRegistrations(Mariama.client)).toMatchObject([
      {
        status: 'graded',
        scoreOver20: 15.75,
        teacherComment: 'Après vérification.',
        mention: null,
        certificateId: null,
      },
    ]);
    expect(await myRegistrations(Ibrahima.client)).toMatchObject([{ status: 'graded', scoreOver20: 9.5 }]);
    expect(await myRegistrations(Fatou.client)).toMatchObject([{ status: 'absent', ...silent }]);

    // Une note reste corrigeable après publication.
    expect((await teacher.client.post(`${pathOf(Ibrahima)}/grade`, { scoreOver20: 9.75, comment: '' })).status).toBe(
      200,
    );
    // Validation : publiée et notée, mais sous 10/20 : refusée, avec son seul motif.
    expect((await teacher.client.post(`${pathOf(Ibrahima)}/validate`)).status).toBe(403);
    const failed = await lead.client.post(`${pathOf(Ibrahima)}/validate`);
    expect(failed).toMatchObject(refused(422, 'UNPROCESSABLE', { reason: 'conditions_not_met' }));
    expect(bodyAs<{ error: { details: { conditions: string[] } } }>(failed).error.details.conditions).toEqual([
      'Note à l’examen : 9,75/20 ; 10/20 requis pour valider.',
    ]);

    // Une évaluation validée ne se note plus, ni ne se valide deux fois.
    const validated = await lead.client.post(`${pathOf(Mariama)}/validate`);
    expect(validated.status).toBe(200);
    expect(bodyAs<{ registration: ExamRegistrationDto }>(validated).registration).toMatchObject({
      status: 'validated',
      certificateId: expect.any(Number),
      validatedBy: { id: lead.id },
    });
    expect(await teacher.client.post(`${pathOf(Mariama)}/grade`, { scoreOver20: 16, comment: '' })).toMatchObject(
      refused(409, 'CONFLICT'),
    );
    expect(await lead.client.post(`${pathOf(Mariama)}/validate`)).toMatchObject(refused(409, 'CONFLICT'));

    const grading = (await auditActions()).filter(
      (action) => action.includes('grad') || action === 'exam_results_published' || action === 'exam_validated',
    );
    expect(grading).toEqual([
      'exam_graded',
      'exam_regraded',
      'exam_graded',
      'exam_results_published',
      'exam_regraded',
      'exam_validated',
    ]);
  });
});
