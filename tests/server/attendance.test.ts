import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AttendanceConsentDto,
  AttendanceProgramPageDto,
  AttendanceSessionDetailDto,
  CaptureStoredDto,
  ChallengeResponseDto,
  EnrollmentAttendancePageDto,
  HeartbeatDto,
  MyAttendanceDto,
  PresenceSignalsDto,
  StartAttendanceDto,
} from '../../shared/api/attendance.ts';
import type { EnrollmentDto } from '../../shared/api/enrollments.ts';
import type { RoomDto } from '../../shared/api/lms.ts';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { saveSettings } from '../../server/db/settings.ts';
import { readEncrypted } from '../../server/media/store.ts';
import { purgeAttendanceCaptures, sweepStaleAttendanceSessions } from '../../server/services/attendance.ts';
import {
  consentToAttendance,
  createProgram,
  createUser,
  elapseSinceLastSignal,
  enrollUser,
  sampleJpeg,
  seedCurriculum,
  sessionFor,
  uploadFile,
  type UserOverrides,
} from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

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

interface Pupil {
  id: number;
  client: TestClient;
}

async function pupil(overrides: UserOverrides = {}): Promise<Pupil> {
  const user = await createUser(server.db, overrides);
  return { id: user.id, client: await sessionFor(server, user.id) };
}

/** Une formation à deux leçons en accès libre : aucun verrou ne gêne le suivi. */
async function plantProgram(options: { teacherIds?: number[]; title?: string } = {}) {
  const program = await createProgram(server.db, { teacherIds: options.teacherIds, title: options.title });
  const modules = await seedCurriculum(server.db, program.id, [
    {
      sequentialUnlock: false,
      lessons: [
        { orderIndex: 1, title: 'Introduction', durationMinutes: 2 },
        { orderIndex: 2, title: 'Approfondissement', durationMinutes: 2 },
      ],
    },
  ]);
  return { programId: program.id, lessons: modules[0]!.lessons.map((lesson) => lesson.id) };
}

/** Inscrit un compte à une formation et lui fait accepter le contrôle d'assiduité. */
async function enrollStudent(programId: number, overrides: UserOverrides = {}): Promise<Pupil> {
  const student = await pupil(overrides);
  await enrollUser(server.db, student.id, programId);
  await consentToAttendance(student.client);
  return student;
}

/**
 * Le temps est mesuré par le serveur entre deux appels : sur une machine chargée, une fraction
 * de seconde à deux secondes peuvent s'écouler en plus du temps simulé.
 */
const expectAbout = (actual: number, expected: number, tolerance = 2): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
};

const START = '/api/lms/attendance/sessions';
const CONSENT = '/api/me/attendance-consent';
const beatPath = (sessionId: number): string => `${START}/${sessionId}/heartbeat`;
const endPath = (sessionId: number): string => `${START}/${sessionId}/end`;
const challengePath = (challengeId: number): string => `/api/lms/attendance/challenges/${challengeId}`;

const PRESENT: PresenceSignalsDto = { visible: true, active: true, camera: true };
const HIDDEN: PresenceSignalsDto = { visible: false, active: true, camera: true };
const AWAY: PresenceSignalsDto = { visible: true, active: false, camera: true };
const NO_CAMERA: PresenceSignalsDto = { visible: true, active: true, camera: false };

async function start(client: TestClient, lessonId: number): Promise<StartAttendanceDto> {
  const opened = await client.post(START, { lessonId });
  expect(opened.status).toBe(201);
  return bodyAs<StartAttendanceDto>(opened);
}

/** Ouvre une séance et en valide le premier contrôle de présence : elle commence sans anomalie. */
async function startClean(client: TestClient, lessonId: number): Promise<StartAttendanceDto> {
  const opened = await start(client, lessonId);
  expect((await answer(client, opened.challenge!.id, opened.challenge!.nonce, true)).status).toBe(200);
  return opened;
}

async function beatOf(
  client: TestClient,
  sessionId: number,
  signals: PresenceSignalsDto = PRESENT,
): Promise<HeartbeatDto> {
  const beat = await client.post(beatPath(sessionId), signals);
  expect(beat.status).toBe(200);
  return bodyAs<HeartbeatDto>(beat);
}

const answer = (client: TestClient, challengeId: number, nonce: string, passed: boolean, livenessScore?: number) =>
  client.post(`${challengePath(challengeId)}/response`, { nonce, passed, livenessScore });

/** Simule 40 s de présence : le temps passe, puis le navigateur signale. */
async function watchForty(client: TestClient, sessionId: number): Promise<HeartbeatDto> {
  await elapseSinceLastSignal(server.db, sessionId, 40);
  return beatOf(client, sessionId);
}

/** Rend le prochain contrôle de présence immédiatement exigible. */
const makeChallengeDue = (sessionId: number): Promise<unknown> =>
  server.db.execute(
    `UPDATE attendance_sessions SET next_challenge_at = clock_timestamp() - interval '1 second' WHERE id = $1`,
    [sessionId],
  );

/** Fait passer l'échéance d'un contrôle lancé. */
const letExpire = (challengeId: number): Promise<unknown> =>
  server.db.execute(
    `UPDATE attendance_challenges SET deadline_at = clock_timestamp() - interval '1 second' WHERE id = $1`,
    [challengeId],
  );

interface SessionRow {
  id: number;
  status: string;
  watched_seconds: number;
  verified_seconds: number;
  verified_upto_seconds: number;
  challenges_total: number;
  challenges_failed: number;
  tab_switches: number;
  inactivity_events: number;
  initial_check_passed: boolean;
  heartbeats_total: number;
  next_challenge_at: Date | null;
  last_heartbeat_at: Date | null;
  ended_at: Date | null;
}

const SESSION_COLUMNS = `id, status, watched_seconds, verified_seconds, verified_upto_seconds, challenges_total,
  challenges_failed, tab_switches, inactivity_events, initial_check_passed, heartbeats_total,
  next_challenge_at, last_heartbeat_at, ended_at`;

async function sessionRow(sessionId: number): Promise<SessionRow> {
  const row = await server.db.one<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM attendance_sessions WHERE id = $1`, [
    sessionId,
  ]);
  if (!row) throw new Error('Séance de suivi absente.');
  return row;
}

interface ChallengeRow {
  id: number;
  nonce: string;
  passed: boolean | null;
  responded_at: Date | null;
  capture_media_id: number | null;
}

async function challengeRow(challengeId: number): Promise<ChallengeRow> {
  const row = await server.db.one<ChallengeRow>(
    'SELECT id, nonce, passed, responded_at, capture_media_id FROM attendance_challenges WHERE id = $1',
    [challengeId],
  );
  if (!row) throw new Error('Contrôle de présence absent.');
  return row;
}

const eventsOf = async (sessionId: number): Promise<string[]> =>
  (
    await server.db.many<{ kind: string }>(
      'SELECT kind FROM attendance_events WHERE attendance_session_id = $1 ORDER BY id',
      [sessionId],
    )
  ).map((row) => row.kind);

/** Verse une image de contrôle pour un contrôle de présence. */
const uploadCapture = (client: TestClient, challengeId: number, buffer: Buffer) =>
  uploadFile(client, `${challengePath(challengeId)}/capture`, { name: 'controle.jpg', type: 'image/jpeg', buffer });

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

describe('accord au contrôle d’assiduité', () => {
  it('n’ouvre le suivi qu’avec l’accord explicite du compte, et ferme la caméra au retrait', async () => {
    const { programId, lessons } = await plantProgram();
    const [first, second] = [lessons[0]!, lessons[1]!];
    const student = await pupil({ firstName: 'Mariama', lastName: 'Ba' });
    await enrollUser(server.db, student.id, programId);
    const roomPath = `/api/lms/programs/${programId}/room`;

    expect((await server.client.post(CONSENT, { accepted: true })).status).toBe(401);
    // Sans accord : la salle le signale, et aucun suivi ne s'ouvre.
    expect(bodyAs<RoomDto>(await student.client.get(roomPath)).attendanceConsent).toBe(false);
    const required = refused(422, 'UNPROCESSABLE', { reason: 'consent_required' });
    expect(await student.client.post(START, { lessonId: first })).toMatchObject(required);
    expect(await server.db.many('SELECT id FROM attendance_sessions')).toEqual([]);

    // La décision doit être exprimée telle quelle.
    expect((await student.client.post(CONSENT)).status).toBe(400);
    expect((await student.client.post(CONSENT, { accepted: 'oui' })).status).toBe(400);

    const given = await student.client.post(CONSENT, { accepted: true });
    expect(given.status).toBe(201);
    expect(Number.isNaN(Date.parse(bodyAs<AttendanceConsentDto>(given).recordedAt))).toBe(false);
    // L'accord est daté, localisé et rattaché à la version du texte présenté.
    expect(await server.db.many('SELECT consent_key, version, granted, ip_address, user_agent FROM consents')).toEqual([
      {
        consent_key: 'attendance_webcam',
        version: '2026-12',
        granted: true,
        ip_address: '127.0.0.1',
        user_agent: 'Test-Navigateur/1.0',
      },
    ]);
    expect(bodyAs<RoomDto>(await student.client.get(roomPath)).attendanceConsent).toBe(true);
    const opened = await start(student.client, first);

    // Retrait : daté comme l'accord ; plus aucun suivi ne s'ouvre, et la caméra ne reste pas allumée.
    expect(await student.client.post(CONSENT, { accepted: false })).toMatchObject({
      status: 201,
      body: { given: false },
    });
    expect(await student.client.post(START, { lessonId: second })).toMatchObject(required);
    expect(bodyAs<RoomDto>(await student.client.get(roomPath)).attendanceConsent).toBe(false);
    expect(await student.client.post(beatPath(opened.session.id), PRESENT)).toMatchObject(required);
    // Caméra coupée : le signal passe, mais ne crédite rien.
    expect(await beatOf(student.client, opened.session.id, NO_CAMERA)).toMatchObject({
      credited: false,
      watchedSeconds: 0,
    });
    expect(await server.db.many('SELECT granted FROM consents ORDER BY id')).toEqual([
      { granted: true },
      { granted: false },
    ]);
  });
});

describe('signaux de présence', () => {
  it('ne crédite du temps que si l’onglet est visible, l’utilisateur actif et la caméra allumée', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const opened = await start(student.client, lessons[0]!);
    const { session } = opened;
    const sessionId = session.id;

    // Un contrôle de présence est lancé dès l'ouverture, et les règles du suivi sont communiquées.
    expect(opened.tracking).toEqual({
      challengeIntervalMinSec: 60,
      challengeIntervalMaxSec: 180,
      challengeResponseSec: 30,
      capturePolicy: 'anomaly',
      captureRetentionDays: 90,
    });
    expect(session).toMatchObject({
      lessonId: lessons[0],
      status: 'in_progress',
      watchedSeconds: 0,
      verifiedSeconds: 0,
      requiredSeconds: 96,
      heartbeatIntervalSec: 15,
      tabSwitches: 0,
      inactivityEvents: 0,
      challengesTotal: 1,
      challengesFailed: 0,
      flagged: false,
      endedAt: null,
    });
    expect(opened.challenge?.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const window = opened.challenge
      ? Date.parse(opened.challenge.deadlineAt) - Date.parse(opened.challenge.issuedAt)
      : 0;
    expect(window).toBeGreaterThanOrEqual(29_900);
    expect(window).toBeLessThanOrEqual(30_100);
    expect(await sessionRow(sessionId)).toMatchObject({ challenges_total: 1, next_challenge_at: null });
    expect(await eventsOf(sessionId)).toEqual(['started', 'challenge_issued']);

    // L'état doit être déclaré en entier : un état omis ne vaut pas état favorable.
    expect((await student.client.post(beatPath(sessionId), { visible: true, active: true })).status).toBe(400);
    expect((await student.client.post(beatPath(sessionId), { ...PRESENT, focused: true })).status).toBe(400);

    // Onglet caché : rien n'est crédité, le changement est tracé et compté.
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId, HIDDEN)).toMatchObject({
      credited: false,
      watchedSeconds: 0,
      verifiedSeconds: 0,
      challenge: null,
    });
    expect((await sessionRow(sessionId)).tab_switches).toBe(1);
    // À la reprise, le signal ne rattrape pas l'interruption…
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId)).toMatchObject({ credited: false, watchedSeconds: 0 });
    // …puis le temps compte de nouveau.
    await elapseSinceLastSignal(server.db, sessionId, 20);
    let beat = await beatOf(student.client, sessionId);
    expect(beat).toMatchObject({ credited: true, verifiedSeconds: 0 });
    expectAbout(beat.watchedSeconds, 20);

    // Utilisateur inactif, puis de nouveau actif.
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId, AWAY)).toMatchObject({ credited: false });
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId)).toMatchObject({ credited: false });
    await elapseSinceLastSignal(server.db, sessionId, 20);
    beat = await beatOf(student.client, sessionId);
    expectAbout(beat.watchedSeconds, 40);

    // Caméra coupée : signalée une seule fois tant qu'elle le reste.
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId, NO_CAMERA)).toMatchObject({ credited: false });
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId, NO_CAMERA)).toMatchObject({ credited: false });
    await elapseSinceLastSignal(server.db, sessionId, 20);
    expect(await beatOf(student.client, sessionId)).toMatchObject({ credited: false });
    await elapseSinceLastSignal(server.db, sessionId, 20);
    beat = await beatOf(student.client, sessionId);
    expectAbout(beat.watchedSeconds, 60);

    expect(await eventsOf(sessionId)).toEqual([
      'started',
      'challenge_issued',
      'tab_hidden',
      'tab_visible',
      'inactive',
      'active',
      'camera_off',
      'camera_on',
    ]);
    expect(await sessionRow(sessionId)).toMatchObject({ tab_switches: 1, inactivity_events: 1, heartbeats_total: 10 });

    // Aucun contrôle n'est lancé tant que la consultation est interrompue.
    const first = opened.challenge!;
    expect((await answer(student.client, first.id, first.nonce, true)).status).toBe(200);
    await makeChallengeDue(sessionId);
    expect(await beatOf(student.client, sessionId, HIDDEN)).toMatchObject({ challenge: null });
    expect((await sessionRow(sessionId)).challenges_total).toBe(1);
    expect((await beatOf(student.client, sessionId)).challenge?.id).not.toBe(first.id);

    // La séance d'un autre compte n'existe pas.
    const other = await enrollStudent(programId);
    expect((await other.client.post(beatPath(sessionId), PRESENT)).status).toBe(404);
  });

  it('signale la séance dès trois onglets, deux inactivités ou un contrôle non satisfait', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const lessonId = lessons[0]!;
    type Ended = { session: { status: string; flagged: boolean; tabSwitches: number; inactivityEvents: number } };

    /** Ouvre une séance sans anomalie et y suit 40 secondes. */
    const follow = async (): Promise<number> => {
      const { session } = await startClean(student.client, lessonId);
      await watchForty(student.client, session.id);
      return session.id;
    };

    // Trois onglets ouverts pendant le cours.
    const tabs = await follow();
    for (let round = 0; round < 3; round += 1) {
      await beatOf(student.client, tabs, HIDDEN);
      await beatOf(student.client, tabs);
    }
    // La séance est signalée dès l'anomalie, avant même sa clôture.
    expect(
      bodyAs<AttendanceSessionDetailDto>(await student.client.get(`/api/me/attendance/sessions/${tabs}`)).session,
    ).toMatchObject({ status: 'in_progress', flagged: true, tabSwitches: 3 });
    expect(bodyAs<Ended>(await student.client.post(endPath(tabs))).session).toMatchObject({
      status: 'flagged',
      flagged: true,
      tabSwitches: 3,
    });

    // Deux inactivités prolongées.
    const away = await follow();
    for (let round = 0; round < 2; round += 1) {
      await beatOf(student.client, away, AWAY);
      await beatOf(student.client, away);
    }
    expect(bodyAs<Ended>(await student.client.post(endPath(away))).session).toMatchObject({
      status: 'flagged',
      flagged: true,
      inactivityEvents: 2,
    });

    // Une séance sans anomalie est valide, et se clôt par un dernier fait.
    const clean = await follow();
    expect(bodyAs<Ended>(await student.client.post(endPath(clean))).session).toMatchObject({
      status: 'valid',
      flagged: false,
    });
    expect((await eventsOf(clean)).at(-1)).toBe('ended');

    // Une séance trop courte n'est pas une présence, anomalie ou non.
    const brief = await start(student.client, lessonId);
    expect(bodyAs<Ended>(await student.client.post(endPath(brief.session.id))).session.status).toBe('invalid');
  });
});

describe('contrôles de présence', () => {
  it('vérifie, à chaque contrôle réussi, le temps suivi depuis le contrôle précédent', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const { session, challenge: first } = await start(student.client, lessons[0]!);
    const sessionId = session.id;

    // Le temps se suit sans être vérifié tant que le contrôle attend sa réponse.
    let beat = await watchForty(student.client, sessionId);
    expect(beat).toMatchObject({ verifiedSeconds: 0, credited: true, challenge: null });
    expectAbout(beat.watchedSeconds, 40);

    const passed = bodyAs<ChallengeResponseDto>(await answer(student.client, first!.id, first!.nonce, true, 0.93));
    expect(passed.challenge).toMatchObject({ id: first!.id, passed: true });
    expect(passed).toMatchObject({ captureRequired: false });
    expect(passed.session).toMatchObject({ challengesFailed: 0, flagged: false, initialCheckPassed: true });
    expectAbout(passed.session.verifiedSeconds, beat.watchedSeconds);
    expect(await sessionRow(sessionId)).toMatchObject({ initial_check_passed: true, challenges_failed: 0 });
    expect((await eventsOf(sessionId)).at(-1)).toBe('challenge_passed');
    expect(
      await server.db.many<{ payload_json: { challengeId: number; livenessScore: number } }>(
        'SELECT payload_json FROM attendance_events WHERE attendance_session_id = $1 ORDER BY id DESC LIMIT 1',
        [sessionId],
      ),
    ).toEqual([{ payload_json: { challengeId: first!.id, livenessScore: 0.93 } }]);
    // Le contrôle suivant vient à un moment tiré au sort entre les deux bornes des réglages.
    const gap = await server.db.one<{ seconds: number }>(
      `SELECT EXTRACT(EPOCH FROM (s.next_challenge_at - c.responded_at))::float8 AS seconds
       FROM attendance_sessions s JOIN attendance_challenges c ON c.id = $2 WHERE s.id = $1`,
      [sessionId, first!.id],
    );
    expect(gap?.seconds).toBeGreaterThanOrEqual(59);
    expect(gap?.seconds).toBeLessThanOrEqual(181);

    beat = await watchForty(student.client, sessionId);
    expectAbout(beat.watchedSeconds, 80);
    expectAbout(beat.verifiedSeconds, 40);
    // Avant l'heure, aucun contrôle n'est lancé.
    expect(beat.challenge).toBeNull();

    // À l'heure, un nouveau contrôle : il faut avoir reçu son jeton pour répondre.
    await makeChallengeDue(sessionId);
    const second = (await beatOf(student.client, sessionId)).challenge!;
    expect(second.id).not.toBe(first!.id);
    expect((await challengeRow(second.id)).nonce).toBe(first!.nonce === second.nonce ? '' : second.nonce);
    expect((await sessionRow(sessionId)).challenges_total).toBe(2);
    expect((await answer(student.client, second.id, 'un-jeton-qui-ne-vient-pas-du-serveur', false)).status).toBe(400);

    // Contrôle échoué : le temps déjà suivi n'est pas vérifié, la séance est signalée, une image est attendue.
    const failed = bodyAs<ChallengeResponseDto>(await answer(student.client, second.id, second.nonce, false));
    expect(failed).toMatchObject({ challenge: { id: second.id, passed: false }, captureRequired: true });
    expect(failed.session).toMatchObject({ challengesFailed: 1, flagged: true });
    expectAbout(failed.session.verifiedSeconds, 40);
    expectAbout((await sessionRow(sessionId)).verified_upto_seconds, 80);

    // Un contrôle réussi après un échec ne vérifie que le temps suivi depuis cet échec :
    // les 40 s vérifiées avant lui, plus les 40 s qui le suivent — jamais les 40 s non vérifiées.
    await makeChallengeDue(sessionId);
    const third = (await watchForty(student.client, sessionId)).challenge!;
    const recovered = bodyAs<ChallengeResponseDto>(await answer(student.client, third.id, third.nonce, true));
    expectAbout(recovered.session.watchedSeconds, 120, 6);
    expectAbout(recovered.session.verifiedSeconds, 80, 6);
    expect((await sessionRow(sessionId)).verified_upto_seconds).toBe(recovered.session.watchedSeconds);

    // Un contrôle ne reçoit qu'une réponse.
    expect((await answer(student.client, third.id, third.nonce, true)).status).toBe(409);
    expect((await answer(student.client, first!.id, first!.nonce, true)).status).toBe(409);
    expect((await sessionRow(sessionId)).challenges_total).toBe(3);
  });

  it('compte pour échoué un contrôle resté sans réponse, et refuse la réponse tardive', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const { session, challenge } = await start(student.client, lessons[0]!);
    const sessionId = session.id;

    await letExpire(challenge!.id);
    const beat = await watchForty(student.client, sessionId);
    // Le signal qui constate l'expiration ne vérifie rien ; l'étudiant voit sa séance signalée.
    expect(beat).toMatchObject({ verifiedSeconds: 0, challenge: null });
    expectAbout(beat.watchedSeconds, 40);
    expect(await challengeRow(challenge!.id)).toMatchObject({ passed: false, responded_at: null });
    expect(await sessionRow(sessionId)).toMatchObject({ challenges_failed: 1 });
    expect(
      bodyAs<AttendanceSessionDetailDto>(await student.client.get(`/api/me/attendance/sessions/${sessionId}`)).session,
    ).toMatchObject({ status: 'in_progress', challengesFailed: 1, flagged: true });
    expectAbout((await sessionRow(sessionId)).verified_upto_seconds, 40);
    expect((await eventsOf(sessionId)).at(-1)).toBe('challenge_expired');
    expect((await answer(student.client, challenge!.id, challenge!.nonce, true)).status).toBe(409);

    // Le temps suivi avant l'expiration ne redevient pas vérifié ; celui qui suit, oui.
    await makeChallengeDue(sessionId);
    const next = (await watchForty(student.client, sessionId)).challenge!;
    const recovered = bodyAs<ChallengeResponseDto>(await answer(student.client, next.id, next.nonce, true));
    expectAbout(recovered.session.verifiedSeconds, 40);

    // L'étudiant relit ses contrôles.
    const detail = bodyAs<AttendanceSessionDetailDto>(
      await student.client.get(`/api/me/attendance/sessions/${sessionId}`),
    );
    expect(detail).toMatchObject({
      lesson: { id: lessons[0], title: 'Introduction', kind: 'text' },
      program: { id: programId },
      student: { id: student.id },
      // Le contrôle suivant a été réussi : celui de l'ouverture, non, et cela reste écrit.
      session: { id: sessionId, flagged: true, challengesTotal: 2, challengesFailed: 1, initialCheckPassed: false },
    });
    expect(detail.challenges).toMatchObject([
      { passed: false, respondedAt: null, unanswered: true, livenessScore: null, captureAvailable: false },
      { passed: true, respondedAt: expect.any(String), unanswered: false, captureAvailable: false },
    ]);
    expect(detail.events.map((event) => event.kind)).toEqual([
      'started',
      'challenge_issued',
      'challenge_expired',
      'challenge_issued',
      'challenge_passed',
    ]);
  });

  it('redonne à la reprise un contrôle en attente, et en lance un nouveau après une longue absence', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const { session, challenge } = await start(student.client, lessons[0]!);

    // Page rechargée pendant un contrôle : le navigateur le retrouve, avec le délai qui lui reste.
    const reloaded = await start(student.client, lessons[0]!);
    expect(reloaded.session.id).toBe(session.id);
    expect(reloaded.challenge).toMatchObject({ id: challenge!.id, nonce: challenge!.nonce });
    expect(await sessionRow(session.id)).toMatchObject({ challenges_total: 1, initial_check_passed: false });
    expect((await answer(student.client, challenge!.id, challenge!.nonce, true)).status).toBe(200);
    expect(await sessionRow(session.id)).toMatchObject({
      initial_check_passed: true,
      next_challenge_at: expect.any(Date),
    });

    await elapseSinceLastSignal(server.db, session.id, 600);
    const resumed = await start(student.client, lessons[0]!);
    expect(resumed.session.id).toBe(session.id);
    expect(resumed.challenge?.id).not.toBe(challenge!.id);
    // L'absence n'est pas du suivi : la présence est contrôlée à nouveau avant que le temps compte.
    expectAbout((await watchForty(student.client, session.id)).watchedSeconds, 40);
    expect((await answer(student.client, resumed.challenge!.id, resumed.challenge!.nonce, true)).status).toBe(200);

    const own = bodyAs<MyAttendanceDto>(await student.client.get(`/api/me/attendance?programId=${programId}`));
    expect(own.sessions).toHaveLength(1);
    expectAbout(own.verifiedSeconds, 40);
  });
});

describe('images de contrôle', () => {
  it('ne conserve qu’une vignette chiffrée, et seulement quand la politique l’exige', async () => {
    const teacher = await createUser(server.db, { role: 'teacher' });
    const { programId, lessons } = await plantProgram({ teacherIds: [teacher.id] });
    const student = await enrollStudent(programId);
    const staff = await sessionFor(server, teacher.id);
    const { session, challenge: first } = await start(student.client, lessons[0]!);
    const sessionId = session.id;

    // Politique « anomalie » (réglage par défaut) : aucune image pour un contrôle réussi.
    expect((await uploadCapture(student.client, first!.id, await sampleJpeg(96, 96))).status).toBe(400);
    expect((await answer(student.client, first!.id, first!.nonce, true)).status).toBe(200);
    expect((await uploadCapture(student.client, first!.id, await sampleJpeg(96, 96))).status).toBe(400);
    expect(await server.db.many('SELECT id FROM media_assets')).toEqual([]);

    // Contrôle échoué : une image est attendue, dans le délai qui suit la réponse.
    await makeChallengeDue(sessionId);
    const second = (await beatOf(student.client, sessionId)).challenge!;
    const failed = bodyAs<ChallengeResponseDto>(await answer(student.client, second.id, second.nonce, false));
    expect(failed.captureRequired).toBe(true);
    expect(Date.parse(failed.captureDeadlineAt ?? '') - Date.parse(failed.challenge.respondedAt)).toBe(60_000);

    // Seule une image lisible est acceptée.
    expect((await uploadCapture(student.client, second.id, Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    const uploaded = await uploadCapture(student.client, second.id, await sampleJpeg(1600, 1200));
    expect(uploaded.status).toBe(201);
    const stored = bodyAs<CaptureStoredDto>(uploaded);
    expect(stored.challengeId).toBe(second.id);
    expect(Date.parse(stored.deletedAfter) - Date.parse(stored.capturedAt)).toBe(90 * 86_400_000);

    // Rangée chiffrée, avec sa provenance ; réduite à une vignette, débarrassée de ses métadonnées.
    const mediaId = (await challengeRow(second.id)).capture_media_id!;
    expect(await server.db.many('SELECT kind, mime, encryption_iv, owner_id, metadata_json FROM media_assets')).toEqual(
      [
        {
          kind: 'attendance_capture',
          mime: 'image/jpeg',
          encryption_iv: 'UVE1',
          owner_id: student.id,
          metadata_json: { challengeId: second.id, sessionId, programId },
        },
      ],
    );
    const file = await readEncrypted(server.db, mediaId);
    const thumbnail = await sharp(file!.buffer).metadata();
    expect(thumbnail).toMatchObject({ format: 'jpeg', width: 480, height: 360 });
    expect(thumbnail.exif).toBeUndefined();
    expect((await eventsOf(sessionId)).at(-1)).toBe('capture_stored');

    // Une seule image par contrôle, et elle n'appartient qu'à son auteur.
    expect((await uploadCapture(student.client, second.id, await sampleJpeg(64, 64))).status).toBe(409);
    const mate = await enrollStudent(programId);
    expect((await uploadCapture(mate.client, second.id, await sampleJpeg(64, 64))).status).toBe(404);
    expect(await server.db.many('SELECT id FROM media_assets')).toHaveLength(1);

    // Lecture : l'équipe de la formation et l'intéressé, personne d'autre ; chaque ouverture est tracée.
    const staffPath = `/api/attendance/challenges/${second.id}/capture`;
    const ownPath = `/api/me/attendance/challenges/${second.id}/capture`;
    const opened = await staff.get(staffPath);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('Content-Type')).toBe('image/jpeg');
    expect(Number(opened.headers.get('Content-Length'))).toBe(file!.buffer.byteLength);
    expect(opened.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(opened.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await student.client.get(ownPath)).status).toBe(200);
    expect((await mate.client.get(ownPath)).status).toBe(404);
    expect((await mate.client.get(staffPath)).status).toBe(403);
    const outsider = await sessionFor(server, (await createUser(server.db, { role: 'teacher' })).id);
    expect((await outsider.get(staffPath)).status).toBe(404);
    const finance = await sessionFor(server, (await createUser(server.db, { role: 'finance' })).id);
    expect((await finance.get(staffPath)).status).toBe(403);
    expect((await staff.get('/api/attendance/challenges/9999/capture')).status).toBe(404);
    expect(
      await server.db.many(
        "SELECT user_id FROM security_logs WHERE event_type = 'attendance_capture_opened' ORDER BY id",
      ),
    ).toEqual([{ user_id: teacher.id }, { user_id: student.id }]);

    // Politique « aucune image » : même un contrôle échoué n'en demande pas.
    await saveSettings(server.db, { ...DEFAULT_SETTINGS, attendanceCapturePolicy: 'none' }, null);
    await makeChallengeDue(sessionId);
    const third = (await beatOf(student.client, sessionId)).challenge!;
    const unanswered = bodyAs<ChallengeResponseDto>(await answer(student.client, third.id, third.nonce, false));
    expect(unanswered.captureRequired).toBe(false);
    expect((await uploadCapture(student.client, third.id, await sampleJpeg(64, 64))).status).toBe(400);

    // Politique « toutes » : même un contrôle réussi en demande une.
    await saveSettings(server.db, { ...DEFAULT_SETTINGS, attendanceCapturePolicy: 'all' }, null);
    await makeChallengeDue(sessionId);
    const fourth = (await beatOf(student.client, sessionId)).challenge!;
    expect((await uploadCapture(student.client, fourth.id, await sampleJpeg(64, 64))).status).toBe(400);
    const everyOne = bodyAs<ChallengeResponseDto>(await answer(student.client, fourth.id, fourth.nonce, true));
    expect(everyOne.captureRequired).toBe(true);
    expect((await uploadCapture(student.client, fourth.id, await sampleJpeg(64, 64))).status).toBe(201);
    expect(await server.db.many('SELECT id FROM media_assets')).toHaveLength(2);
  });

  it('détruit l’image transmise trop tard, puis les images au terme de leur conservation', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const { session, challenge: first } = await start(student.client, lessons[0]!);
    const sessionId = session.id;
    expect((await answer(student.client, first!.id, first!.nonce, false)).status).toBe(200);

    /** Fait échouer le prochain contrôle de présence et renvoie son identifiant. */
    const failNext = async (): Promise<number> => {
      await makeChallengeDue(sessionId);
      const challenge = (await beatOf(student.client, sessionId)).challenge!;
      expect((await answer(student.client, challenge.id, challenge.nonce, false)).status).toBe(200);
      return challenge.id;
    };

    const [kept, second] = [first!.id, await failNext()];
    expect((await uploadCapture(student.client, kept, await sampleJpeg(64, 64))).status).toBe(201);
    expect((await uploadCapture(student.client, second, await sampleJpeg(64, 64))).status).toBe(201);

    // Au-delà du délai, l'image est refusée et celle qu'on avait commencé à ranger n'est pas conservée.
    const late = await failNext();
    await server.db.execute(
      `UPDATE attendance_challenges SET responded_at = responded_at - interval '2 minutes' WHERE id = $1`,
      [late],
    );
    expect((await uploadCapture(student.client, late, await sampleJpeg(64, 64))).status).toBe(409);
    expect(await server.db.many('SELECT id FROM media_assets')).toHaveLength(2);
    expect((await challengeRow(late)).capture_media_id).toBeNull();

    // Au terme de la conservation : fichier et description disparaissent, la trace du contrôle reste.
    const firstImage = (await challengeRow(kept)).capture_media_id!;
    await server.db.execute(`UPDATE media_assets SET created_at = now() - interval '91 days' WHERE id = $1`, [
      firstImage,
    ]);
    expect(await purgeAttendanceCaptures(server.db, 90)).toBe(1);
    expect(await server.db.many('SELECT id FROM media_assets')).toHaveLength(1);
    expect((await challengeRow(kept)).capture_media_id).toBeNull();
    expect((await challengeRow(second)).capture_media_id).not.toBeNull();
    expect(await purgeAttendanceCaptures(server.db, 90)).toBe(0);
  });
});

describe('clôture des séances', () => {
  it('clôt les séances abandonnées à leur dernier signal, et compte leur contrôle pour échoué', async () => {
    const { programId, lessons } = await plantProgram();
    const lessonId = lessons[0]!;
    const [diligent, absent, present] = [
      await enrollStudent(programId),
      await enrollStudent(programId),
      await enrollStudent(programId),
    ];
    const clean = await startClean(diligent.client, lessonId);
    await watchForty(diligent.client, clean.session.id);
    // Contrôle lancé, jamais répondu, échéance non encore passée.
    const abandoned = await start(absent.client, lessonId);
    await watchForty(absent.client, abandoned.session.id);
    const active = await startClean(present.client, lessonId);
    await watchForty(present.client, active.session.id);

    // Plus de trois intervalles sans signal pour deux d'entre elles.
    const goSilent = (sessionId: number): Promise<unknown> =>
      server.db.execute(
        `UPDATE attendance_sessions SET last_heartbeat_at = last_heartbeat_at - interval '10 minutes' WHERE id = $1`,
        [sessionId],
      );
    await goSilent(clean.session.id);
    await goSilent(abandoned.session.id);

    expect(await sweepStaleAttendanceSessions(server.db)).toEqual({ closed: 2, expired: 1 });

    const closed = await sessionRow(clean.session.id);
    expect(closed.status).toBe('valid');
    expect(closed.ended_at?.getTime()).toBe(closed.last_heartbeat_at?.getTime());
    const last = await server.db.many<{ kind: string; payload_json: unknown }>(
      'SELECT kind, payload_json FROM attendance_events WHERE attendance_session_id = $1 ORDER BY id DESC LIMIT 1',
      [clean.session.id],
    );
    expect(last).toEqual([{ kind: 'ended', payload_json: { reason: 'silent', status: 'valid' } }]);

    expect(await sessionRow(abandoned.session.id)).toMatchObject({ status: 'flagged', challenges_failed: 1 });
    expect(await challengeRow(abandoned.challenge!.id)).toMatchObject({ passed: false, responded_at: null });
    expect(await sessionRow(active.session.id)).toMatchObject({ status: 'in_progress' });

    // Une séance clôture par le balayage ne reçoit plus de signal ; un nouveau passage ne trouve rien.
    expect((await diligent.client.post(beatPath(clean.session.id), PRESENT)).status).toBe(409);
    expect(await sweepStaleAttendanceSessions(server.db)).toEqual({ closed: 0, expired: 0 });
  });
});

describe('rapport d’assiduité', () => {
  it('rapporte l’assiduité de chaque étudiant à l’équipe de la formation, et à elle seule', async () => {
    const teacher = await createUser(server.db, { role: 'teacher', firstName: 'Awa', lastName: 'Diallo' });
    const { programId, lessons } = await plantProgram({ teacherIds: [teacher.id], title: 'Audit interne' });
    const lessonId = lessons[0]!;
    const [regular, absent, restless] = [
      await enrollStudent(programId, { firstName: 'Mariama', lastName: 'Ba', email: 'mariama@exemple.gn' }),
      await enrollStudent(programId, { firstName: 'Ibrahima', lastName: 'Sow' }),
      await enrollStudent(programId, { firstName: 'Fatou', lastName: 'Camara' }),
    ];

    // Mariama : deux minutes suivies, dont une vérifiée par deux contrôles réussis.
    const followed = await start(regular.client, lessonId);
    await watchForty(regular.client, followed.session.id);
    expect((await answer(regular.client, followed.challenge!.id, followed.challenge!.nonce, true)).status).toBe(200);
    await makeChallengeDue(followed.session.id);
    const challenge = (await beatOf(regular.client, followed.session.id)).challenge!;
    await watchForty(regular.client, followed.session.id);
    expect((await answer(regular.client, challenge.id, challenge.nonce, true)).status).toBe(200);
    await watchForty(regular.client, followed.session.id);
    expect((await regular.client.post(endPath(followed.session.id))).status).toBe(200);

    // Fatou : trois onglets ouverts, contrôle jamais répondu.
    const disturbed = await start(restless.client, lessonId);
    for (let round = 0; round < 3; round += 1) {
      await beatOf(restless.client, disturbed.session.id, HIDDEN);
      await beatOf(restless.client, disturbed.session.id);
    }
    await watchForty(restless.client, disturbed.session.id);
    expect((await restless.client.post(endPath(disturbed.session.id))).status).toBe(200);

    const staff = await sessionFor(server, teacher.id);
    const reportPath = `/api/attendance/programs/${programId}/students`;
    const report = bodyAs<AttendanceProgramPageDto>(await staff.get(reportPath));
    expect(report.program).toEqual({
      id: programId,
      code: expect.any(String),
      title: 'Audit interne',
      minAttendancePercent: 75,
    });
    expect(report).toMatchObject({ total: 3, page: 1, limit: 20 });
    // Dans l'ordre alphabétique ; qui n'a rien suivi figure aussi.
    const [ba, camara, sow] = report.students;
    expect(ba).toMatchObject({
      enrollmentId: expect.any(Number),
      student: { id: regular.id, name: 'Mariama Ba', email: 'mariama@exemple.gn' },
      track: 'certified',
      sessions: 1,
      attendancePercent: expect.any(Number),
      flaggedSessions: 0,
      tabSwitches: 0,
      inactivityEvents: 0,
      challengesTotal: 2,
      challengesFailed: 0,
      lastWatchedAt: expect.any(String),
    });
    expectAbout(ba!.watchedSeconds, 120, 6);
    expectAbout(ba!.verifiedSeconds, 80, 4);
    expect(ba!.attendancePercent).toBeGreaterThanOrEqual(60);
    expect(ba!.attendancePercent).toBeLessThanOrEqual(75);
    expect(camara).toMatchObject({
      student: { id: restless.id },
      sessions: 1,
      verifiedSeconds: 0,
      attendancePercent: 0,
      flaggedSessions: 1,
      tabSwitches: 3,
      challengesTotal: 1,
      challengesFailed: 1,
    });
    expectAbout(camara!.watchedSeconds, 40);
    expect(sow).toMatchObject({
      student: { id: absent.id, name: 'Ibrahima Sow', email: expect.any(String) },
      sessions: 0,
      watchedSeconds: 0,
      verifiedSeconds: 0,
      attendancePercent: 0,
      flaggedSessions: 0,
      lastWatchedAt: null,
    });
    expect(report.summary).toMatchObject({ studentsWithAttendance: 2, flaggedSessions: 1 });
    expectAbout(report.summary.watchedSeconds, 160, 8);
    expectAbout(report.summary.verifiedSeconds, 80, 4);
    expect(report.summary.attendancePercent).toBeGreaterThanOrEqual(45);
    expect(report.summary.attendancePercent).toBeLessThanOrEqual(55);

    // Recherche par nom ou adresse, sans casse ; les jokers SQL ne sont pas des jokers de recherche.
    const search = async (term: string): Promise<AttendanceProgramPageDto> =>
      bodyAs<AttendanceProgramPageDto>(await staff.get(`${reportPath}?search=${encodeURIComponent(term)}`));
    expect((await search('mariama')).total).toBe(1);
    expect((await search('MARIAMA@EXEMPLE')).students[0]?.student.id).toBe(regular.id);
    expect((await search('a')).total).toBe(3);
    expect((await search('%')).total).toBe(0);
    expect((await search('_')).total).toBe(0);
    expect((await search('zz')).total).toBe(0);
    const page = bodyAs<AttendanceProgramPageDto>(await staff.get(`${reportPath}?limit=1&page=2`));
    expect(page).toMatchObject({ total: 3, page: 2, limit: 1 });
    expect(page.students.map((row) => row.student.id)).toEqual([restless.id]);

    // Les séances d'un inscrit, puis le détail de l'une d'elles.
    const list = bodyAs<EnrollmentAttendancePageDto>(
      await staff.get(`/api/attendance/enrollments/${ba!.enrollmentId}/sessions`),
    );
    expect(list).toMatchObject({
      enrollment: { id: ba!.enrollmentId, track: 'certified' },
      student: { id: regular.id, name: 'Mariama Ba', email: 'mariama@exemple.gn' },
      program: { id: programId, title: 'Audit interne', minAttendancePercent: 75 },
      total: 1,
      page: 1,
      limit: 20,
    });
    expect(list.summary.attendancePercent).toBe(ba!.attendancePercent);
    expect(list.sessions[0]).toMatchObject({
      lessonTitle: 'Introduction',
      status: 'valid',
      flagged: false,
      tabSwitches: 0,
      challengesTotal: 2,
      challengesFailed: 0,
    });
    const detail = bodyAs<AttendanceSessionDetailDto>(
      await staff.get(`/api/attendance/sessions/${disturbed.session.id}`),
    );
    expect(detail).toMatchObject({
      lesson: { id: lessonId, title: 'Introduction', kind: 'text' },
      program: { id: programId, title: 'Audit interne' },
      student: { id: restless.id, name: 'Fatou Camara' },
      session: { status: 'flagged', flagged: true, tabSwitches: 3, challengesFailed: 1 },
    });
    expect(detail.events.map((event) => event.kind)).toEqual([
      'started',
      'challenge_issued',
      'tab_hidden',
      'tab_visible',
      'tab_hidden',
      'tab_visible',
      'tab_hidden',
      'tab_visible',
      'challenge_expired',
      'ended',
    ]);
    expect(detail.challenges).toMatchObject([{ passed: false, unanswered: true, captureAvailable: false }]);

    // Un enseignant d'une autre formation, le service financier, un étudiant ou un visiteur : aucun accès.
    const guarded: [string, number][] = [
      [reportPath, 403],
      [`/api/attendance/enrollments/${ba!.enrollmentId}/sessions`, 403],
      [`/api/attendance/sessions/${disturbed.session.id}`, 404],
      ['/api/attendance/challenges/1/capture', 404],
    ];
    const outsider = await sessionFor(server, (await createUser(server.db, { role: 'teacher' })).id);
    const finance = await sessionFor(server, (await createUser(server.db, { role: 'finance' })).id);
    for (const [path, status] of guarded) {
      expect((await outsider.get(path)).status, path).toBe(status);
      expect((await finance.get(path)).status, path).toBe(403);
      expect((await regular.client.get(path)).status, path).toBe(403);
      expect((await server.client.get(path)).status, path).toBe(401);
    }
    // Une inscription qui n'existe pas n'est pas distinguée d'une inscription interdite.
    expect((await outsider.get('/api/attendance/enrollments/9999/sessions')).status).toBe(403);
    // La direction pédagogique et l'administration lisent toutes les formations.
    for (const role of ['pedagogical_lead', 'admin'] as const) {
      const lead = await sessionFor(server, (await createUser(server.db, { role })).id);
      expect((await lead.get(reportPath)).status).toBe(200);
      expect((await lead.get(`/api/attendance/sessions/${disturbed.session.id}`)).status).toBe(200);
      expect((await lead.get('/api/attendance/enrollments/9999/sessions')).status).toBe(404);
    }
  });

  it('masque l’identité d’un compte supprimé, dans le rapport comme dans ses séances', async () => {
    const teacher = await createUser(server.db, { role: 'teacher' });
    const { programId, lessons } = await plantProgram({ teacherIds: [teacher.id] });
    const gone = await enrollStudent(programId, {
      firstName: 'Mariama',
      lastName: 'Ba',
      email: 'mariama@exemple.gn',
    });
    const opened = await start(gone.client, lessons[0]!);
    await watchForty(gone.client, opened.session.id);
    const enrollmentId = (await server.db.one<{ id: number }>('SELECT id FROM enrollments WHERE user_id = $1', [
      gone.id,
    ]))!.id;
    await server.db.execute('UPDATE users SET anonymized_at = now() WHERE id = $1', [gone.id]);

    const staff = await sessionFor(server, teacher.id);
    const report = bodyAs<AttendanceProgramPageDto>(await staff.get(`/api/attendance/programs/${programId}/students`));
    expect(report.students).toHaveLength(1);
    expect(report.students[0]?.student).toEqual({ id: gone.id, name: 'Compte supprimé', email: '' });
    // Son temps compte toujours dans les cumuls de la formation.
    expect(report.summary.studentsWithAttendance).toBe(1);
    expectAbout(report.summary.watchedSeconds, 40);

    const sessions = bodyAs<EnrollmentAttendancePageDto>(
      await staff.get(`/api/attendance/enrollments/${enrollmentId}/sessions`),
    );
    expect(sessions.student).toEqual({ id: gone.id, name: 'Compte supprimé', email: '' });
    const detail = bodyAs<AttendanceSessionDetailDto>(await staff.get(`/api/attendance/sessions/${opened.session.id}`));
    expect(detail.student).toEqual({ id: gone.id, name: 'Compte supprimé' });
  });

  it('montre à l’étudiant son propre suivi, et rien que le sien', async () => {
    const { programId, lessons } = await plantProgram();
    const student = await enrollStudent(programId);
    const stranger = await pupil();
    const ownPath = `/api/me/attendance?programId=${programId}`;

    expect(await stranger.client.get(ownPath)).toMatchObject(refused(403, 'ENROLLMENT_REQUIRED'));
    expect((await student.client.get('/api/me/attendance?programId=9999')).status).toBe(403);
    expect((await student.client.get('/api/me/attendance')).status).toBe(400);

    // Sans aucun suivi, l'exigence d'assiduité n'est jamais réputée satisfaite.
    expect(bodyAs<MyAttendanceDto>(await student.client.get(ownPath))).toEqual({
      programId,
      watchedSeconds: 0,
      verifiedSeconds: 0,
      attendancePercent: 0,
      minAttendancePercent: 75,
      attendanceRequiredMet: false,
      consentGiven: true,
      sessions: [],
    });

    // Une séance entièrement vérifiée : chaque tranche de 40 s est couverte par un contrôle réussi.
    const { session, challenge } = await start(student.client, lessons[0]!);
    let current = challenge!;
    for (let round = 0; round < 3; round += 1) {
      await watchForty(student.client, session.id);
      expect((await answer(student.client, current.id, current.nonce, true)).status).toBe(200);
      await makeChallengeDue(session.id);
      current = (await beatOf(student.client, session.id)).challenge!;
    }

    const mine = bodyAs<MyAttendanceDto>(await student.client.get(ownPath));
    expect(mine).toMatchObject({
      programId,
      attendancePercent: 100,
      minAttendancePercent: 75,
      attendanceRequiredMet: true,
      consentGiven: true,
    });
    expectAbout(mine.watchedSeconds, 120, 6);
    expectAbout(mine.verifiedSeconds, 120, 6);
    expect(mine.sessions[0]).toMatchObject({
      id: session.id,
      lessonTitle: 'Introduction',
      status: 'in_progress',
      flagged: false,
    });

    // L'inscription porte le même taux, dans l'espace personnel comme dans la salle de cours.
    const enrollments = bodyAs<{ enrollments: EnrollmentDto[] }>(
      await student.client.get('/api/me/enrollments'),
    ).enrollments;
    expect(enrollments).toHaveLength(1);
    expect(enrollments[0]?.attendancePercent).toBe(100);
    const room = bodyAs<RoomDto>(await student.client.get(`/api/lms/programs/${programId}/room`));
    expect(room.enrollment?.attendancePercent).toBe(100);

    // Ses séances : les siennes seulement.
    expect((await student.client.get(`/api/me/attendance/sessions/${session.id}`)).status).toBe(200);
    expect((await stranger.client.get(`/api/me/attendance/sessions/${session.id}`)).status).toBe(404);
  });
});
