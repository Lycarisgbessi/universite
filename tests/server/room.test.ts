import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AttendanceSessionDto,
  ChallengeDto,
  HeartbeatDto,
  PresenceSignalsDto,
  StartAttendanceDto,
} from '../../shared/api/attendance.ts';
import type { LessonDto, QuizResultDto, QuizReviewDto, RoomDto } from '../../shared/api/lms.ts';
import type { Db } from '../../server/db/client.ts';
import { storeEncrypted } from '../../server/media/store.ts';
import {
  createProgram,
  consentToAttendance,
  createUser,
  enrollUser,
  samplePdf,
  seedCurriculum,
  sessionFor,
  type SeededModule,
} from '../helpers/fixtures.ts';
import {
  bodyAs,
  resetDatabase,
  startTestServer,
  type TestClient,
  type TestResponse,
  type TestServer,
} from '../helpers/test-server.ts';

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

const QUIZ = [
  {
    id: 'q1',
    question: 'Quel est le terme exact ?',
    options: ['Terme approximatif', 'Terme exact'],
    correctIndex: 1,
    explanation: 'La précision du vocabulaire compte.',
  },
  {
    id: 'q2',
    question: 'Un brouillon est-il visible des inscrits ?',
    options: ['Oui', 'Non'],
    correctIndex: 1,
    explanation: 'Seule l’équipe de la formation le voit.',
  },
];

interface Curriculum {
  programId: number;
  modules: SeededModule[];
}

/**
 * Cursus d'essai. « Fondations » réserve son deuxième chapitre à la voie certifiante ;
 * « Évaluation » commence par une auto-évaluation ; « Ressources » est en accès libre et cache
 * un brouillon ; « Annexes » n'a qu'un contenu réservé. Sept leçons sont ouvertes en voie certifiante.
 */
async function plantCurriculum(db: Db, options: { teacherIds?: number[] } = {}): Promise<Curriculum> {
  const program = await createProgram(db, { teacherIds: options.teacherIds });
  const modules = await seedCurriculum(db, program.id, [
    {
      title: 'Fondations',
      lessons: [
        { orderIndex: 1, title: 'Bienvenue', kind: 'text', durationMinutes: 2, auditAccessible: true },
        { orderIndex: 2, title: 'Chapitre réservé', kind: 'text', durationMinutes: 2, auditAccessible: false },
        { orderIndex: 3, title: 'Chapitre suivant', kind: 'text', durationMinutes: 2, auditAccessible: true },
      ],
    },
    {
      title: 'Évaluation',
      lessons: [
        { orderIndex: 1, title: 'Auto-évaluation', kind: 'quiz', auditAccessible: true, quiz: QUIZ },
        { orderIndex: 2, title: 'Classe virtuelle', kind: 'webinar', auditAccessible: true },
      ],
    },
    {
      title: 'Ressources',
      sequentialUnlock: false,
      lessons: [
        { orderIndex: 1, title: 'Lecture libre', kind: 'text', durationMinutes: 2, auditAccessible: true },
        { orderIndex: 2, title: 'Brouillon', kind: 'text', status: 'draft' },
      ],
    },
    {
      title: 'Annexes',
      lessons: [{ orderIndex: 1, title: 'Annexe réservée', kind: 'text', durationMinutes: 2, auditAccessible: false }],
    },
  ]);
  return { programId: program.id, modules };
}

const lessonAt = (modules: SeededModule[], moduleIndex: number, lessonIndex: number): number =>
  modules[moduleIndex]!.lessons[lessonIndex]!.id;

/** Identifiant de chaque leçon du cursus, par titre. */
const lessonIds = (modules: SeededModule[]): Record<string, number> =>
  Object.fromEntries(modules.flatMap((module) => module.lessons.map((lesson) => [lesson.title, lesson.id])));

/** Inscrit un nouvel étudiant en voie certifiante et ouvre sa session. */
async function newStudent(programId: number): Promise<{ client: TestClient; userId: number }> {
  const user = await createUser(server.db);
  await enrollUser(server.db, user.id, programId);
  const client = await sessionFor(server, user.id);
  await consentToAttendance(client);
  return { client, userId: user.id };
}

const roomOf = async (client: TestClient, programId: number): Promise<RoomDto> =>
  bodyAs<RoomDto>(await client.get(`/api/lms/programs/${programId}/room`));

/** Titres des leçons de la salle, module par module. */
const titlesOf = (room: RoomDto): string[][] =>
  room.modules.map((module) => module.lessons.map((lesson) => lesson.title));

/** Verrous de la salle, par titre de leçon. */
const locksOf = (room: RoomDto): Record<string, string | null> =>
  Object.fromEntries(
    room.modules.flatMap((module) => module.lessons.map((lesson) => [lesson.title, lesson.lockedReason])),
  );

/** Temps de suivi crédité, tel que le serveur le renvoie après un signal. */
const watchedOf = (response: TestResponse): number => bodyAs<HeartbeatDto>(response).watchedSeconds;

/** État déclaré par un navigateur qui suit normalement : onglet visible, utilisateur actif, caméra allumée. */
const PRESENT: PresenceSignalsDto = { visible: true, active: true, camera: true };
const beatOf = (client: TestClient, sessionId: number): Promise<TestResponse> =>
  client.post(beatPath(sessionId), PRESENT);

/**
 * Le temps est mesuré par le serveur entre deux appels : sur une machine chargée, une fraction
 * de seconde à deux secondes peuvent s'écouler en plus du temps simulé.
 */
const TOLERANCE_SECONDS = 2;
const expectAbout = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(TOLERANCE_SECONDS);
};

/** Fait reculer l'horloge du dernier signal de présence, comme si le temps avait passé. */
async function elapse(db: Db, sessionId: number, seconds: number): Promise<void> {
  await db.execute(
    `UPDATE attendance_sessions
     SET last_heartbeat_at = last_heartbeat_at - ($2::int * interval '1 second'),
         last_credit_at = last_credit_at - ($2::int * interval '1 second')
     WHERE id = $1`,
    [sessionId, seconds],
  );
}

const START = '/api/lms/attendance/sessions';
const beatPath = (sessionId: number): string => `${START}/${sessionId}/heartbeat`;
const endPath = (sessionId: number): string => `${START}/${sessionId}/end`;

/** Suit une leçon jusqu'à sa validation : des signaux réguliers, puis la validation et la clôture. */
async function watchLesson(db: Db, client: TestClient, lessonId: number): Promise<void> {
  const opened = await client.post(START, { lessonId });
  expect(opened.status).toBe(201);
  const session = opened.body.session as AttendanceSessionDto;
  let watched = 0;
  for (let signal = 0; watched < session.requiredSeconds && signal < 100; signal += 1) {
    await elapse(db, session.id, 40);
    const beat = await beatOf(client, session.id);
    expect(beat.status).toBe(200);
    watched = watchedOf(beat);
  }
  expect(watched).toBeGreaterThanOrEqual(session.requiredSeconds);
  expect((await client.post(`/api/lms/lessons/${lessonId}/complete`)).status).toBe(200);
  expect((await client.post(endPath(session.id))).status).toBe(200);
}

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});
const insufficient = (watchedSeconds: number, requiredSeconds: number): Record<string, unknown> =>
  refused(422, 'UNPROCESSABLE', { reason: 'watch_time_insufficient', watchedSeconds, requiredSeconds });

const securityEvents = async (db: Db): Promise<{ event_type: string; severity: string; user_id: number }[]> =>
  db.many('SELECT event_type, severity, user_id FROM security_logs ORDER BY id');

describe('accès à la salle de cours', () => {
  it('exige une session, puis une inscription dont l’accès n’est ni suspendu ni expiré', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const roomPath = `/api/lms/programs/${programId}/room`;
    const lessonId = lessonAt(modules, 0, 0);
    const lessonPath = `/api/lms/lessons/${lessonId}`;

    expect((await server.client.get(roomPath)).status).toBe(401);

    // Sans inscription : il faut s'inscrire, sans rien apprendre du contenu de la leçon.
    const stranger = await sessionFor(server, (await createUser(server.db)).id);
    const required = refused(403, 'ENROLLMENT_REQUIRED');
    expect(await stranger.get(roomPath)).toMatchObject(required);
    expect(await stranger.get(lessonPath)).toMatchObject(required);
    expect(await stranger.get(`${lessonPath}/document`)).toMatchObject(required);
    expect(await stranger.post(START, { lessonId })).toMatchObject(required);

    // Voie d'audit expirée, paiement en retard, inscription archivée : accès suspendu, motif distinct.
    const suspended = [
      { seed: { track: 'audit', auditAgeDays: 20 } as const, reason: 'audit_expired' },
      { seed: { status: 'blocked_payment' } as const, reason: 'payment_blocked' },
      { seed: { status: 'archived' } as const, reason: 'archived' },
    ];
    for (const { seed, reason } of suspended) {
      const user = await createUser(server.db);
      await enrollUser(server.db, user.id, programId, seed);
      const client = await sessionFor(server, user.id);
      const suspension = refused(423, 'ACCESS_SUSPENDED', { reason });
      expect(await client.get(roomPath), reason).toMatchObject(suspension);
      expect(await client.get(lessonPath), reason).toMatchObject(suspension);
      expect(await client.post(`${lessonPath}/complete`), reason).toMatchObject(suspension);
      expect(await client.post(START, { lessonId }), reason).toMatchObject(suspension);
    }

    // La voie d'audit en cours ouvre la salle.
    const auditor = await createUser(server.db, { role: 'auditor', academicStatus: 'auditeur' });
    await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    expect((await (await sessionFor(server, auditor.id)).get(roomPath)).status).toBe(200);
  });

  it('cache une formation non publiée à tout autre que son équipe et ses inscrits', async () => {
    const draft = await createProgram(server.db, { isPublished: false });
    const modules = await seedCurriculum(server.db, draft.id, [
      { lessons: [{ orderIndex: 1, title: 'Leçon à paraître' }] },
    ]);
    const roomPath = `/api/lms/programs/${draft.id}/room`;
    const lessonId = lessonAt(modules, 0, 0);

    const stranger = await sessionFor(server, (await createUser(server.db)).id);
    expect(await stranger.get(roomPath)).toMatchObject(refused(404, 'NOT_FOUND'));
    expect(await stranger.get(`/api/lms/lessons/${lessonId}`)).toMatchObject(refused(404, 'NOT_FOUND'));
    expect(await stranger.post(START, { lessonId })).toMatchObject(refused(404, 'NOT_FOUND'));

    // Un inscrit conserve l'accès au cours qu'il a payé ; l'équipe le consulte.
    const { client } = await newStudent(draft.id);
    expect((await client.get(roomPath)).status).toBe(200);
    const admin = await sessionFor(server, (await createUser(server.db, { role: 'admin' })).id);
    expect((await admin.get(roomPath)).status).toBe(200);
  });

  it('ouvre la salle à l’équipe de la formation, pour consultation sans progression', async () => {
    const teacher = await createUser(server.db, {
      role: 'teacher',
      firstName: 'Awa',
      lastName: 'Diallo',
      teacherTitle: 'Dr',
    });
    const { programId, modules } = await plantCurriculum(server.db, { teacherIds: [teacher.id] });
    const staff = await sessionFor(server, teacher.id);
    const roomPath = `/api/lms/programs/${programId}/room`;

    // Un enseignant rattaché à une autre formation, ou la finance, reste un visiteur.
    const visitor = await sessionFor(server, (await createUser(server.db, { role: 'teacher' })).id);
    expect((await visitor.get(roomPath)).status).toBe(403);
    const finance = await sessionFor(server, (await createUser(server.db, { role: 'finance' })).id);
    expect((await finance.get(roomPath)).status).toBe(403);

    const admin = await sessionFor(server, (await createUser(server.db, { role: 'admin' })).id);
    for (const member of [staff, admin]) {
      const room = await roomOf(member, programId);
      expect(room).toMatchObject({ viewer: 'staff', enrollment: null, progressPercent: 0 });
      expect(titlesOf(room)).toEqual([
        ['Bienvenue', 'Chapitre réservé', 'Chapitre suivant'],
        ['Auto-évaluation', 'Classe virtuelle'],
        ['Lecture libre'],
        ['Annexe réservée'],
      ]);
      // Aucun verrou pour l'équipe, y compris sur le contenu réservé.
      expect(Object.values(locksOf(room)).every((reason) => reason === null)).toBe(true);
      expect(room.nextLessonId).toBe(lessonAt(modules, 0, 0));
      expect(room.program.teachers).toMatchObject([{ firstName: 'Awa', lastName: 'Diallo', title: 'Dr' }]);
      // Le brouillon ne se consulte qu'à son adresse, par l'équipe.
      expect((await member.get(`/api/lms/lessons/${lessonAt(modules, 2, 1)}`)).status).toBe(200);
    }

    // L'équipe ne progresse pas : ni validation, ni suivi de présence, ni auto-évaluation.
    const first = lessonAt(modules, 0, 0);
    expect((await staff.post(`/api/lms/lessons/${first}/complete`)).status).toBe(403);
    expect((await staff.post(START, { lessonId: first })).status).toBe(403);
    expect(
      (await staff.post(`/api/lms/lessons/${lessonAt(modules, 1, 0)}/quiz-attempts`, { answers: { q1: 1 } })).status,
    ).toBe(403);
    expect(await server.db.many('SELECT lesson_id FROM lesson_completions')).toEqual([]);
    expect(await server.db.many('SELECT id FROM attendance_sessions')).toEqual([]);
    expect(await server.db.many('SELECT id FROM quiz_attempts')).toEqual([]);
  });

  it('ne montre à la voie d’audit ni le contenu réservé ni les auto-évaluations', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const auditor = await createUser(server.db, { role: 'auditor', academicStatus: 'auditeur' });
    await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    const client = await sessionFor(server, auditor.id);

    const room = await roomOf(client, programId);
    // « Annexes » n'a aucun contenu ouvert à cette voie : il n'apparaît pas.
    expect(titlesOf(room)).toEqual([['Bienvenue', 'Chapitre suivant'], ['Classe virtuelle'], ['Lecture libre']]);
    expect(room.enrollment).toMatchObject({ track: 'audit', status: 'active', progressPercent: 0 });

    // Le contenu fermé n'existe pas davantage à son adresse directe.
    for (const title of ['Chapitre réservé', 'Auto-évaluation', 'Annexe réservée', 'Brouillon']) {
      const id = lessonIds(modules)[title]!;
      const absent = refused(404, 'NOT_FOUND');
      expect(await client.get(`/api/lms/lessons/${id}`), title).toMatchObject(absent);
      expect(await client.get(`/api/lms/lessons/${id}/document`), title).toMatchObject(absent);
      expect(await client.post(`/api/lms/lessons/${id}/complete`), title).toMatchObject(absent);
      expect(await client.post(`/api/lms/lessons/${id}/quiz-attempts`, { answers: {} }), title).toMatchObject(absent);
    }
  });
});

describe('déverrouillage des leçons', () => {
  it('ouvre chaque module dans l’ordre, sans laisser une leçon réservée bloquer la suite', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const id = lessonIds(modules);
    const { client, userId } = await newStudent(programId);

    const initial = await roomOf(client, programId);
    expect(locksOf(initial)).toEqual({
      Bienvenue: null,
      'Chapitre réservé': 'previous_incomplete',
      'Chapitre suivant': 'previous_incomplete',
      'Auto-évaluation': null,
      'Classe virtuelle': 'previous_incomplete',
      'Lecture libre': null,
      'Annexe réservée': null,
    });
    expect(initial).toMatchObject({ viewer: 'student', progressPercent: 0, nextLessonId: id['Bienvenue'] });
    expect(initial.settings).toEqual({ heartbeatIntervalSec: 15, lessonWatchRatioPercent: 80 });
    expect(initial.forum).toEqual({ threadCount: 0, postCount: 0 });
    expect(initial.modules[0]).toMatchObject({ id: modules[0]!.id, title: 'Fondations', sequentialUnlock: true });
    expect(initial.modules[0]!.lessons[0]).toMatchObject({
      id: id['Bienvenue'],
      moduleId: modules[0]!.id,
      orderIndex: 1,
      kind: 'text',
      durationMinutes: 2,
      auditAccessible: true,
      completed: false,
      lockedReason: null,
      watchedSeconds: 0,
      requiredSeconds: 96,
      hasDocument: false,
      hasVideo: false,
      externalUrl: null,
      webinarDate: null,
    });

    // Une leçon verrouillée ne se lit, ne se télécharge, ne se suit et ne se valide pas.
    const lockedPath = `/api/lms/lessons/${id['Chapitre réservé']}`;
    const lock = refused(423, 'LESSON_LOCKED', { reason: 'previous_incomplete' });
    expect(await client.get(lockedPath)).toMatchObject(lock);
    expect(await client.get(`${lockedPath}/document`)).toMatchObject(lock);
    expect(await client.post(`${lockedPath}/complete`)).toMatchObject(lock);
    expect(await client.post(START, { lessonId: id['Chapitre réservé'] })).toMatchObject(lock);
    expect(await client.post(`${lockedPath}/quiz-attempts`, { answers: {} })).toMatchObject(lock);

    // La validation ne s'obtient pas en la déclarant : le temps de suivi fait défaut.
    expect(await client.post(`/api/lms/lessons/${id['Bienvenue']}/complete`, { watchedSeconds: 9999 })).toMatchObject(
      insufficient(0, 96),
    );

    await watchLesson(server.db, client, id['Bienvenue']!);
    const afterOne = await roomOf(client, programId);
    expect(locksOf(afterOne)).toMatchObject({ 'Chapitre réservé': null, 'Chapitre suivant': 'previous_incomplete' });
    expect(afterOne).toMatchObject({ progressPercent: 14, nextLessonId: id['Chapitre réservé'] });
    expect(afterOne.enrollment).toMatchObject({ progressPercent: 14, completedLessonIds: [id['Bienvenue']] });
    expect(
      (
        await server.db.one<{ progress_percent: number }>(
          'SELECT progress_percent FROM enrollments WHERE user_id = $1',
          [userId],
        )
      )?.progress_percent,
    ).toBe(14);

    // En voie d'audit, le chapitre réservé est sauté : le suivant s'ouvre dès le premier terminé.
    const auditor = await createUser(server.db, { role: 'auditor' });
    await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    const auditClient = await sessionFor(server, auditor.id);
    await consentToAttendance(auditClient);
    expect(locksOf(await roomOf(auditClient, programId))).toMatchObject({ 'Chapitre suivant': 'previous_incomplete' });
    await watchLesson(server.db, auditClient, id['Bienvenue']!);
    const auditRoom = await roomOf(auditClient, programId);
    expect(locksOf(auditRoom)).toMatchObject({ 'Chapitre suivant': null });
    // La progression se mesure sur les quatre leçons ouvertes à cette voie.
    expect(auditRoom.progressPercent).toBe(25);
  });
});

describe('validation des leçons', () => {
  it('ne valide une leçon que sur un temps de suivi constaté par le serveur', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const lessonId = lessonAt(modules, 0, 0);
    const { client } = await newStudent(programId);
    const completePath = `/api/lms/lessons/${lessonId}/complete`;

    // Un temps de suivi déclaré par le navigateur n'est jamais pris en compte.
    expect(await client.post(completePath, { watchedSeconds: 9999 })).toMatchObject(insufficient(0, 96));

    // Une séance de suivi s'ouvre ; rouvrir la leçon la reprend au lieu d'en ouvrir une seconde.
    const opened = await client.post(START, { lessonId });
    expect(opened.status).toBe(201);
    const session = opened.body.session as AttendanceSessionDto;
    expect(session).toMatchObject({
      lessonId,
      status: 'in_progress',
      watchedSeconds: 0,
      requiredSeconds: 96,
      heartbeatIntervalSec: 15,
      endedAt: null,
    });
    const reopened = await client.post(START, { lessonId });
    expect((reopened.body.session as AttendanceSessionDto).id).toBe(session.id);
    expect(await server.db.many('SELECT id FROM attendance_sessions')).toHaveLength(1);

    // Un signal reçu sans délai ne crédite rien…
    expectAbout(watchedOf(await beatOf(client, session.id)), 0);
    expect(await client.post(completePath)).toMatchObject(insufficient(0, 96));

    // …vingt secondes de suivi créditeront vingt secondes…
    await elapse(server.db, session.id, 20);
    const twenty = watchedOf(await beatOf(client, session.id));
    expectAbout(twenty, 20);
    expect(await client.post(completePath)).toMatchObject(insufficient(twenty, 96));

    // …dix minutes de silence, trois intervalles tout au plus…
    await elapse(server.db, session.id, 600);
    const capped = watchedOf(await beatOf(client, session.id));
    expect(capped - twenty).toBe(45);

    // …et le temps exigé atteint, la leçon se valide.
    await elapse(server.db, session.id, 40);
    const enough = watchedOf(await beatOf(client, session.id));
    expectAbout(enough, capped + 40);
    const done = await client.post(completePath);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      lessonId,
      completed: true,
      progressPercent: 14,
      completedLessonIds: [lessonId],
      nextLessonId: lessonAt(modules, 0, 1),
    });

    // Répéter la validation ne change rien.
    expect((await client.post(completePath)).body).toEqual(done.body);
    expect(await server.db.many('SELECT * FROM lesson_completions')).toMatchObject([
      { enrollment_id: expect.any(Number), lesson_id: lessonId, watched_seconds: enough },
    ]);
    expect(
      await server.db.many<{ watched_seconds: number; heartbeats_total: number }>(
        'SELECT watched_seconds, heartbeats_total FROM attendance_sessions',
      ),
    ).toEqual([{ watched_seconds: enough, heartbeats_total: 4 }]);
    expect((await client.get(`/api/lms/lessons/${lessonId}`)).body).toMatchObject({
      completed: true,
      watchedSeconds: enough,
      requiredSeconds: 96,
      lockedReason: null,
    });
  });

  it('ne crédite ni l’absence avant reprise, ni deux signaux simultanés, ni une séance trop courte', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const lessonId = lessonAt(modules, 2, 0);
    const { client } = await newStudent(programId);
    const start = async (): Promise<StartAttendanceDto> => {
      const opened = await client.post(START, { lessonId });
      expect(opened.status).toBe(201);
      return bodyAs<StartAttendanceDto>(opened);
    };
    /** Répond au contrôle de présence lancé, comme le fait le navigateur d'un étudiant présent. */
    const answer = async (challenge: ChallengeDto): Promise<void> => {
      const passed = await client.post(`/api/lms/attendance/challenges/${challenge.id}/response`, {
        nonce: challenge.nonce,
        passed: true,
      });
      expect(passed.status).toBe(200);
    };

    // Reprise après une longue absence : l'absence n'est pas du suivi, et la présence y est
    // contrôlée à nouveau par un nouveau contrôle.
    const first = await start();
    await answer(first.challenge!);
    await elapse(server.db, first.session.id, 600);
    const resumed = await start();
    expect(resumed.session.id).toBe(first.session.id);
    expect(resumed.challenge?.id).not.toBe(first.challenge!.id);
    await answer(resumed.challenge!);
    expectAbout(watchedOf(await beatOf(client, first.session.id)), 0);

    // Trois signaux envoyés en même temps ne comptent qu'une fois le temps écoulé.
    await elapse(server.db, first.session.id, 40);
    const beats = await Promise.all([
      beatOf(client, first.session.id),
      beatOf(client, first.session.id),
      beatOf(client, first.session.id),
    ]);
    expect(beats.map((beat) => beat.status)).toEqual([200, 200, 200]);
    const watched = watchedOf(beats[2]!);
    expectAbout(watched, 40);

    // Une séance terminée ne reçoit plus ni signal ni nouvelle clôture.
    const ended = await client.post(endPath(first.session.id));
    expect(ended.status).toBe(200);
    const closed = bodyAs<{ session: AttendanceSessionDto }>(ended).session;
    expect(closed).toMatchObject({
      id: first.session.id,
      status: 'valid',
      flagged: false,
      initialCheckPassed: true,
      challengesTotal: 2,
      challengesFailed: 0,
      endedAt: expect.any(String),
    });
    expectAbout(closed.watchedSeconds, 40);
    expect((await beatOf(client, first.session.id)).status).toBe(409);
    expect((await client.post(endPath(first.session.id))).status).toBe(409);

    // Une séance trop courte n'est pas une présence : son temps ne compte pas.
    const brief = await start();
    expect(brief.session.id).not.toBe(first.session.id);
    expect(await client.post(endPath(brief.session.id))).toMatchObject({
      status: 200,
      body: { session: { id: brief.session.id, status: 'invalid' } },
    });
    const lesson = bodyAs<LessonDto>(await client.get(`/api/lms/lessons/${lessonId}`));
    expect(lesson.watchedSeconds).toBe(closed.watchedSeconds);

    // La séance d'un autre compte n'existe pas.
    const other = await newStudent(programId);
    expect((await beatOf(other.client, brief.session.id)).status).toBe(404);
    expect((await other.client.post(endPath(brief.session.id))).status).toBe(404);
  });

  it('ne crédite jamais à un compte plus de temps que le temps réel, même sur plusieurs leçons à la fois', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const { client } = await newStudent(programId);
    const sessionOf = async (lessonId: number): Promise<AttendanceSessionDto> =>
      (await client.post(START, { lessonId })).body.session as AttendanceSessionDto;
    const [first, second] = [await sessionOf(lessonAt(modules, 2, 0)), await sessionOf(lessonAt(modules, 0, 0))];

    // Quarante secondes s'écoulent ; les deux séances signalent : quarante secondes créditées en tout.
    await elapse(server.db, first.id, 40);
    await elapse(server.db, second.id, 40);
    expectAbout(watchedOf(await beatOf(client, first.id)), 40);
    expectAbout(watchedOf(await beatOf(client, second.id)), 0);

    // Quarante secondes de plus, signalées par les deux : autant en plus, jamais le double.
    await elapse(server.db, first.id, 40);
    await elapse(server.db, second.id, 40);
    expectAbout(watchedOf(await beatOf(client, second.id)), 40);
    expectAbout(watchedOf(await beatOf(client, first.id)), 40);

    // Une séance qui se réveille après un long silence ne rattrape pas le temps crédité ailleurs.
    await elapse(server.db, first.id, 600);
    expectAbout(watchedOf(await beatOf(client, first.id)), 40);
    const total = await server.db.one<{ watched: number }>(
      'SELECT SUM(watched_seconds)::int AS watched FROM attendance_sessions',
    );
    expect(total?.watched).toBe(80);
  });

  it('vérifie l’accès à chaque signal de présence', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const lessonId = lessonAt(modules, 2, 0);
    const { client, userId } = await newStudent(programId);
    const session = (await client.post(START, { lessonId })).body.session as AttendanceSessionDto;

    // L'accès se suspend après l'ouverture de la séance : le temps n'avance plus.
    await server.db.execute("UPDATE enrollments SET status = 'blocked_payment' WHERE user_id = $1", [userId]);
    await elapse(server.db, session.id, 40);
    expect(await beatOf(client, session.id)).toMatchObject(
      refused(423, 'ACCESS_SUSPENDED', { reason: 'payment_blocked' }),
    );
    const stored = await server.db.one<{ watched_seconds: number }>('SELECT watched_seconds FROM attendance_sessions');
    expect(stored?.watched_seconds).toBe(0);

    // Situation régularisée : le suivi reprend, dans la limite de trois intervalles.
    await server.db.execute("UPDATE enrollments SET status = 'active' WHERE user_id = $1", [userId]);
    const resumed = watchedOf(await beatOf(client, session.id));
    expect(resumed).toBeGreaterThanOrEqual(40);
    expect(resumed).toBeLessThanOrEqual(45 + TOLERANCE_SECONDS);
  });

  it('valide une auto-évaluation à sa soumission, corrigé caché avant et relisible après', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const id = lessonIds(modules);
    const quizId = id['Auto-évaluation']!;
    const { client } = await newStudent(programId);
    const base = `/api/lms/lessons/${quizId}`;
    const attempts = `${base}/quiz-attempts`;

    // Avant toute soumission : les questions, jamais le corrigé.
    const lesson = bodyAs<LessonDto>(await client.get(base));
    expect(lesson.quiz).toEqual(
      QUIZ.map(({ id: questionId, question, options }) => ({ id: questionId, question, options })),
    );
    expect(lesson).toMatchObject({
      kind: 'quiz',
      completed: false,
      attemptsCount: 0,
      bestScorePercent: null,
      requiredSeconds: 0,
    });
    const shown = JSON.stringify(lesson);
    expect(shown).not.toContain('correctIndex');
    for (const { explanation } of QUIZ) expect(shown).not.toContain(explanation);
    expect((await client.get(`${attempts}/latest`)).body).toBeNull();

    // Elle ne se valide ni par déclaration, ni par du temps de suivi.
    expect(await client.post(`${base}/complete`)).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'quiz_required' }),
    );
    expect((await client.post(START, { lessonId: quizId })).status).toBe(400);

    // Réponses mal formées.
    expect((await client.post(attempts, { answers: { q1: 'une' } })).status).toBe(400);
    expect((await client.post(attempts, { answers: { q1: 1 }, note: 20 })).status).toBe(400);
    expect((await client.post(attempts)).status).toBe(400);

    const submitted = await client.post(attempts, { answers: { q1: 1, q2: 0 } });
    expect(submitted.status).toBe(201);
    expect(submitted.body).toMatchObject({
      attemptId: expect.any(Number),
      scorePercent: 50,
      correctCount: 1,
      totalQuestions: 2,
      feedback: [
        { id: 'q1', selected: 1, correctIndex: 1, isCorrect: true, explanation: QUIZ[0]!.explanation },
        { id: 'q2', selected: 0, correctIndex: 1, isCorrect: false, explanation: QUIZ[1]!.explanation },
      ],
      academicValidationConferred: false,
      completed: true,
      progressPercent: 14,
      nextLessonId: id['Bienvenue'],
    });
    const result = bodyAs<QuizResultDto>(submitted);
    expect(result.notice).toContain('formative');

    // La correction reste relisible ; la leçon est validée et la suivante du module déverrouillée.
    const review = bodyAs<QuizReviewDto>(await client.get(`${attempts}/latest`));
    expect(review).toMatchObject({
      attemptId: result.attemptId,
      scorePercent: 50,
      correctCount: 1,
      totalQuestions: 2,
      feedback: result.feedback,
      academicValidationConferred: false,
    });
    expect(review.attemptedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(locksOf(await roomOf(client, programId))).toMatchObject({ 'Classe virtuelle': null });
    expect((await client.get(base)).body).toMatchObject({ completed: true, attemptsCount: 1, bestScorePercent: 50 });

    // Une question sans réponse compte comme fausse ; seule la dernière tentative est relisible.
    const partial = await client.post(attempts, { answers: { q1: 1 } });
    expect(partial.body).toMatchObject({
      scorePercent: 50,
      correctCount: 1,
      feedback: [
        { id: 'q1', selected: 1, isCorrect: true },
        { id: 'q2', selected: -1, correctIndex: 1, isCorrect: false },
      ],
    });
    expect(bodyAs<QuizReviewDto>(await client.get(`${attempts}/latest`)).attemptId).toBe(partial.body.attemptId);

    // Une leçon qui n'est pas une auto-évaluation n'accepte ni soumission ni relecture.
    const other = `/api/lms/lessons/${id['Bienvenue']}/quiz-attempts`;
    expect((await client.post(other, { answers: {} })).status).toBe(400);
    expect((await client.get(`${other}/latest`)).status).toBe(400);

    // Les tentatives rapprochées sont bornées : vingt par tranche de dix minutes.
    for (let attempt = 2; attempt < 20; attempt += 1) {
      expect((await client.post(attempts, { answers: {} })).status).toBe(201);
    }
    const limited = await client.post(attempts, { answers: {} });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();

    // Ce qui est enregistré : les réponses telles que soumises, une seule validation de la leçon.
    const stored = await server.db.many<{ score_percent: number; answers_json: unknown }>(
      'SELECT score_percent, answers_json FROM quiz_attempts ORDER BY id',
    );
    expect(stored).toHaveLength(20);
    expect(stored[0]).toEqual({ score_percent: 50, answers_json: { q1: 1, q2: 0 } });
    expect(await server.db.many('SELECT lesson_id, watched_seconds FROM lesson_completions')).toEqual([
      { lesson_id: quizId, watched_seconds: 0 },
    ]);
  });

  it('réserve la validation d’une classe virtuelle à la présence, validée par l’enseignant', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const id = lessonIds(modules);
    const { client } = await newStudent(programId);
    // La classe virtuelle suit l'auto-évaluation dans son module.
    expect((await client.post(`/api/lms/lessons/${id['Classe virtuelle']}/complete`)).status).toBe(423);
    await client.post(`/api/lms/lessons/${id['Auto-évaluation']}/quiz-attempts`, { answers: {} });

    const webinar = `/api/lms/lessons/${id['Classe virtuelle']}`;
    expect((await client.get(webinar)).body).toMatchObject({ kind: 'webinar', requiredSeconds: 0, completed: false });
    const presence = refused(422, 'UNPROCESSABLE', { reason: 'presence_required' });
    expect(await client.post(`${webinar}/complete`)).toMatchObject(presence);

    // Beaucoup de temps de suivi ne tient pas lieu de présence.
    const session = (await client.post(START, { lessonId: id['Classe virtuelle'] })).body
      .session as AttendanceSessionDto;
    await elapse(server.db, session.id, 1800);
    expect((await beatOf(client, session.id)).status).toBe(200);
    expect(await client.post(`${webinar}/complete`)).toMatchObject(presence);
    expect(
      await server.db.many('SELECT lesson_id FROM lesson_completions WHERE lesson_id = $1', [id['Classe virtuelle']]),
    ).toEqual([]);
  });
});

describe('documents et signalements', () => {
  it('ne remet un document protégé qu’à qui peut lire la leçon, sans cache et avec trace', async () => {
    const { programId, modules } = await plantCurriculum(server.db);
    const id = lessonIds(modules);
    const media = await storeEncrypted(server.db, {
      kind: 'document',
      originalName: 'Support de cours.pdf',
      mime: 'application/pdf',
      buffer: samplePdf(),
    });
    await server.db.execute(
      "UPDATE lessons SET document_media_id = $2, document_title = 'Support de cours' WHERE id = $1",
      [id['Lecture libre'], media.id],
    );
    await server.db.execute('UPDATE lessons SET document_media_id = $2 WHERE id = $1', [
      id['Chapitre réservé'],
      media.id,
    ]);

    const { client, userId } = await newStudent(programId);
    const free = `/api/lms/lessons/${id['Lecture libre']}`;

    const listed = (await roomOf(client, programId)).modules.flatMap((module) => module.lessons);
    expect(listed.find((lesson) => lesson.title === 'Lecture libre')).toMatchObject({
      hasDocument: true,
      hasVideo: false,
    });
    expect((await client.get(free)).body).toMatchObject({
      contentBody: 'Contenu de la leçon',
      document: { title: 'Support de cours', url: `${free}/document` },
      video: { available: false, url: null },
    });

    const file = await client.get(`${free}/document`);
    expect(file.status).toBe(200);
    expect(file.text).toBe(samplePdf().toString('utf8'));
    expect(file.headers.get('Content-Type')).toBe('application/pdf');
    expect(file.headers.get('Content-Length')).toBe(String(samplePdf().byteLength));
    expect(file.headers.get('Content-Disposition')).toContain('inline; filename="support-de-cours.pdf"');
    expect(file.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(file.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await securityEvents(server.db)).toEqual([
      { event_type: 'lesson_document_opened', severity: 'info', user_id: userId },
    ]);

    // Leçon verrouillée, leçon sans document, compte non inscrit : rien n'est remis ni tracé.
    expect(await client.get(`/api/lms/lessons/${id['Chapitre réservé']}/document`)).toMatchObject(
      refused(423, 'LESSON_LOCKED'),
    );
    expect((await client.get(`/api/lms/lessons/${id['Bienvenue']}/document`)).status).toBe(404);
    const stranger = await sessionFor(server, (await createUser(server.db)).id);
    expect((await stranger.get(`${free}/document`)).status).toBe(403);
    expect(await securityEvents(server.db)).toHaveLength(1);

    // Fichier disparu du disque : signalé comme absent, sans erreur interne.
    await server.db.execute('UPDATE media_assets SET storage_path = $2 WHERE id = $1', [
      media.id,
      'files/document/absent.bin',
    ]);
    expect((await client.get(`${free}/document`)).status).toBe(404);
  });

  it('trace les signalements du lecteur de cours, sans en faire une porte d’entrée', async () => {
    const { client, userId } = await newStudent((await createProgram(server.db)).id);
    const path = '/api/lms/security-alert';

    expect((await server.client.post(path, { eventType: 'capture_attempt' })).status).toBe(401);
    expect(
      (await client.post(path, { eventType: 'capture_attempt', details: 'Capture d’écran tentée pendant la vidéo.' }))
        .body,
    ).toEqual({ logged: true });
    expect(await securityEvents(server.db)).toEqual([
      { event_type: 'course_capture_attempt', severity: 'warning', user_id: userId },
    ]);
    expect(
      await server.db.one<{ details: string; ip_address: string; request_id: string }>(
        'SELECT details, ip_address, request_id FROM security_logs',
      ),
    ).toEqual({
      details: 'Capture d’écran tentée pendant la vidéo.',
      ip_address: '127.0.0.1',
      request_id: expect.any(String),
    });

    // Type inconnu, champ inconnu, texte trop long.
    expect((await client.post(path, { eventType: 'screen_grab' })).status).toBe(400);
    expect((await client.post(path, { lessonId: 4 })).status).toBe(400);
    expect((await client.post(path, { details: 'x'.repeat(301) })).status).toBe(400);

    // Au-delà de vingt par heure, le signalement est refusé.
    for (let index = 1; index < 20; index += 1) {
      expect((await client.post(path)).status).toBe(200);
    }
    expect((await client.post(path)).status).toBe(429);
    expect(await securityEvents(server.db)).toHaveLength(20);
  });
});
