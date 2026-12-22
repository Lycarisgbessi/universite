import type { ExamRegistrationDto, ExamRegistrationPageDto, ExamSessionDto } from '../../shared/api/exams.ts';
import type { Db } from '../../server/db/client.ts';
import { bodyAs, type TestClient, type TestServer } from './test-server.ts';

/**
 * Outils des épreuves d'examens : planifier une session, faire venir le jour de l'épreuve,
 * préparer un candidat, dérouler une session jusqu'à la publication de ses résultats.
 * Les dates sont librement reculées en base : le serveur les lit, il ne les devine jamais.
 */

export const SESSIONS = '/api/exam/sessions';
export const examPath = (sessionId: number): string => `${SESSIONS}/${sessionId}`;
export const gradePath = (registrationId: number): string => `/api/exam/registrations/${registrationId}/grade`;

/** Date à `days` jours de maintenant, au format attendu par l'API. */
export const daysAhead = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString();

export interface SessionSeed {
  programId: number;
  title?: string;
  sessionAt?: string;
  locationCampus?: string;
  roomNumber?: string;
  supervisorName?: string;
  capacity?: number;
  durationMinutes?: number;
  notes?: string;
}

/** Planifie une session dix jours à l'avance (au-delà de la clôture des inscriptions), par qui gère les examens. */
export async function planExamSession(client: TestClient, seed: SessionSeed): Promise<ExamSessionDto> {
  const response = await client.post(SESSIONS, {
    title: 'Examen final',
    sessionAt: daysAhead(10),
    locationCampus: 'Campus de Conakry',
    roomNumber: 'Bâtiment B, salle 12',
    supervisorName: 'Mme Kaba',
    capacity: 30,
    durationMinutes: 120,
    notes: '',
    ...seed,
  });
  if (response.status !== 201) {
    throw new Error(`Session d’examen non planifiée (${response.status}) : ${response.text}`);
  }
  return bodyAs<ExamSessionDto>(response);
}

/** Fait passer le temps : l'épreuve a commencé depuis deux heures. */
export const bringExamDay = (db: Db, sessionId: number): Promise<unknown> =>
  db.execute(`UPDATE exam_sessions SET session_at = now() - interval '2 hours' WHERE id = $1`, [sessionId]);

/**
 * Prépare un candidat à la certification : modules terminés, et une séance de suivi valide.
 * Par défaut deux heures suivies dont 83 % vérifiées, au-dessus du seuil de 75 %.
 */
export async function makeCandidateReady(
  db: Db,
  userId: number,
  programId: number,
  lessonId: number,
  attendance: { watched?: number; verified?: number } = {},
): Promise<void> {
  await db.execute(
    `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, ended_at, watched_seconds, verified_seconds)
     VALUES ($1, $2, $3, 'valid', now(), $4, $5)`,
    [userId, programId, lessonId, attendance.watched ?? 7200, attendance.verified ?? 6000],
  );
  await db.execute('UPDATE enrollments SET progress_percent = 100 WHERE user_id = $1 AND program_id = $2', [
    userId,
    programId,
  ]);
}

export interface GradeSeed {
  userId: number;
  /** Note sur 20 ; absent si omise. */
  score?: number;
  comment?: string;
}

/**
 * Déroule une épreuve jusqu'à la publication de ses résultats : jour J, session ouverte,
 * présences constatées (absents : ceux sans note), notes saisies par l'enseignant, clôture,
 * publication. Renvoie les inscriptions après publication.
 */
export async function conductExam(
  server: TestServer,
  lead: TestClient,
  teacher: TestClient,
  sessionId: number,
  grades: readonly GradeSeed[],
): Promise<ExamRegistrationDto[]> {
  const step = async (response: Promise<{ status: number; text: string }>, label: string): Promise<void> => {
    const done = await response;
    if (done.status !== 200) throw new Error(`${label} : statut ${done.status} — ${done.text}`);
  };
  await bringExamDay(server.db, sessionId);
  await step(lead.post(`${examPath(sessionId)}/status`, { status: 'ongoing' }), 'ouverture de la session');
  await step(
    lead.post(`${examPath(sessionId)}/attendance`, {
      absentUserIds: grades.filter((grade) => grade.score === undefined).map((grade) => grade.userId),
    }),
    'constat des présences',
  );
  const listed = bodyAs<ExamRegistrationPageDto>(await lead.get(`${examPath(sessionId)}/registrations`)).registrations;
  for (const grade of grades) {
    const registration = listed.find((row) => row.student.id === grade.userId);
    if (!registration) throw new Error('Inscription introuvable pour la notation.');
    if (grade.score !== undefined) {
      await step(
        teacher.post(gradePath(registration.id), { scoreOver20: grade.score, comment: grade.comment ?? '' }),
        'notation',
      );
    }
  }
  await step(lead.post(`${examPath(sessionId)}/status`, { status: 'completed' }), 'clôture de la session');
  await step(lead.post(`${examPath(sessionId)}/publish`), 'publication des résultats');
  return bodyAs<ExamRegistrationPageDto>(await lead.get(`${examPath(sessionId)}/registrations`)).registrations;
}

export interface MailRecord {
  template_key: string;
  recipient_email: string;
  subject: string;
  text_body: string | null;
}

/** Messages mis en file d'envoi, dans l'ordre. */
export const mailsOf = (db: Db): Promise<MailRecord[]> =>
  db.many<MailRecord>('SELECT template_key, recipient_email, subject, text_body FROM email_jobs ORDER BY id');
