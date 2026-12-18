import sharp from 'sharp';
import { lessonCompletionRule } from '../../shared/academicRules.ts';
import {
  CAPTURE_WINDOW_SECONDS,
  CHALLENGE_RESPONSE_SECONDS,
  PRESENT_SIGNALS,
  challengeDelaySeconds,
  hasAttendanceAnomaly,
  isCaptureRequired,
  isPresent,
  sessionEndStatus,
  signalChanges,
  verifiedAfterPass,
} from '../../shared/attendanceRules.ts';
import type { CapturePolicy, PresenceSignals, SessionAnomalies } from '../../shared/attendanceRules.ts';
import type {
  AttendanceSessionDto,
  CaptureStoredDto,
  ChallengeDto,
  ChallengeResponseDto,
  HeartbeatDto,
  StartAttendanceDto,
  TrackingDto,
} from '../../shared/api/attendance.ts';
import type { Settings } from '../../shared/settings.ts';
import type { Db } from '../db/client.ts';
import * as repo from '../db/repositories/attendance.ts';
import type { AttendanceChallengeRow, AttendanceSessionRow } from '../db/repositories/attendance.ts';
import { findLesson } from '../db/repositories/lessons.ts';
import { getSettings } from '../db/settings.ts';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../errors.ts';
import { randomToken } from '../lib/ids.ts';
import { deleteMedia, storeEncrypted } from '../media/store.ts';
import { hasAttendanceConsent } from './attendance-consent.ts';
import { assertLessonUnlocked, resolveLessonContext, watchRequirementOf } from './room.ts';
import type { RoomViewer } from './room.ts';

/**
 * Suivi de présence : le temps est mesuré par le serveur, signal par signal, à partir de
 * l'horloge de la base. Le navigateur annonce son état (onglet visible, utilisateur actif,
 * caméra allumée) ; il ne dit jamais combien de temps compter. Le temps suivi ne devient
 * « vérifié » que par un contrôle de présence réussi, lancé par le serveur à des moments
 * aléatoires : c'est ce temps vérifié qui mesure l'assiduité exigée pour la certification.
 */

/** Compte connecté dont la séance de suivi est rattachée à sa session de connexion. */
export interface AttendingUser extends RoomViewer {
  sessionId: number;
}

export interface ChallengeAnswer {
  nonce: string;
  passed: boolean;
  livenessScore?: number;
}

/** Tout ce qui régit le suivi d'une leçon, d'après sa nature et les réglages en vigueur. */
export interface Tracking {
  /** Temps de suivi exigé pour valider la leçon. */
  requiredSeconds: number;
  /** Cadence à laquelle le navigateur doit signaler sa présence. */
  heartbeatIntervalSec: number;
  challengeIntervalMinSec: number;
  challengeIntervalMaxSec: number;
  capturePolicy: CapturePolicy;
  captureRetentionDays: number;
}

/** Un silence plus long que trois intervalles n'est pas du suivi (onglet en veille, appareil suspendu). */
const MAX_SILENCE_MULTIPLIER = 3;
/** Temps de suivi crédité au plus trois fois la durée de la leçon (révisions comprises). */
const MAX_WATCH_MULTIPLIER = 3;
/** Côté maximal de l'image de contrôle conservée. */
const CAPTURE_MAX_DIMENSION = 480;
/** Séances abandonnées clôturées à chaque passage du balayage. */
const SWEEP_BATCH = 200;
/** Images de contrôle détruites à chaque passage de la purge. */
const PURGE_BATCH = 500;

const ENDED = 'Cette séance de suivi est terminée. Ouvrez à nouveau la leçon pour reprendre.';
const CONSENT_REQUIRED = 'Le contrôle d’assiduité par webcam nécessite votre accord explicite.';

function trackingOf(lesson: { kind: string; duration_minutes: number }, settings: Settings): Tracking {
  return {
    requiredSeconds: watchRequirementOf(lessonCompletionRule(lesson.kind), lesson.duration_minutes, settings),
    heartbeatIntervalSec: settings.heartbeatIntervalSec,
    challengeIntervalMinSec: settings.challengeIntervalMinSec,
    challengeIntervalMaxSec: settings.challengeIntervalMaxSec,
    capturePolicy: settings.attendanceCapturePolicy,
    captureRetentionDays: settings.captureRetentionDays,
  };
}

async function trackingOfSession(db: Db, session: AttendanceSessionRow): Promise<Tracking> {
  const [lesson, settings] = await Promise.all([findLesson(db, session.lesson_id), getSettings(db)]);
  return trackingOf(lesson ?? { kind: 'text', duration_minutes: 0 }, settings);
}

const anomaliesOf = (row: AttendanceSessionRow): SessionAnomalies => ({
  tabSwitches: row.tab_switches,
  inactivityEvents: row.inactivity_events,
  challengesFailed: row.challenges_failed,
});

/** Séance telle que l'API la renvoie ; une séance en cours est déjà « signalée » dès sa première anomalie. */
export function toSessionDto(
  row: AttendanceSessionRow,
  tracking: Pick<Tracking, 'requiredSeconds' | 'heartbeatIntervalSec'>,
): AttendanceSessionDto {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    watchedSeconds: row.watched_seconds,
    verifiedSeconds: row.verified_seconds,
    requiredSeconds: tracking.requiredSeconds,
    heartbeatIntervalSec: tracking.heartbeatIntervalSec,
    tabSwitches: row.tab_switches,
    inactivityEvents: row.inactivity_events,
    challengesTotal: row.challenges_total,
    challengesFailed: row.challenges_failed,
    initialCheckPassed: row.initial_check_passed,
    flagged: row.status === 'flagged' || (row.status === 'in_progress' && hasAttendanceAnomaly(anomaliesOf(row))),
  };
}

const toChallengeDto = (row: AttendanceChallengeRow): ChallengeDto => ({
  id: row.id,
  nonce: row.nonce,
  issuedAt: row.issued_at.toISOString(),
  deadlineAt: row.deadline_at.toISOString(),
});

const toTrackingDto = (tracking: Tracking): TrackingDto => ({
  challengeIntervalMinSec: tracking.challengeIntervalMinSec,
  challengeIntervalMaxSec: tracking.challengeIntervalMaxSec,
  challengeResponseSec: CHALLENGE_RESPONSE_SECONDS,
  capturePolicy: tracking.capturePolicy,
  captureRetentionDays: tracking.captureRetentionDays,
});

/** Délai avant le prochain contrôle de présence, tiré entre les bornes des réglages. */
const nextChallengeDelay = (settings: Pick<Settings, 'challengeIntervalMinSec' | 'challengeIntervalMaxSec'>): number =>
  challengeDelaySeconds(settings.challengeIntervalMinSec, settings.challengeIntervalMaxSec);

/** Dernier état signalé d'une séance ; ce qui n'a jamais été signalé est réputé présent. */
function readSignals(row: AttendanceSessionRow): Partial<PresenceSignals> {
  const stored = row.signals_json;
  return typeof stored === 'object' && stored !== null ? (stored as Partial<PresenceSignals>) : {};
}

/**
 * Constate l'échec des contrôles restés sans réponse : ceux dont l'échéance est passée, ou
 * tous ceux en attente quand la séance se clôt. Chacun compte pour échoué, et le temps suivi
 * depuis le contrôle précédent ne sera pas vérifié. Renvoie leur nombre. L'échéance du
 * contrôle suivant est fixée ici, sauf quand l'appelant s'en charge ou que la séance se clôt.
 */
async function failUnansweredChallenges(
  tx: Db,
  sessionId: number,
  options: { all?: boolean; rescheduleInSeconds?: number },
): Promise<number> {
  const failed = await tx.many<{ id: number }>(
    `UPDATE attendance_challenges SET passed = false
     WHERE attendance_session_id = $1 AND responded_at IS NULL AND passed IS NULL
       AND ($2::boolean OR deadline_at < clock_timestamp())
     RETURNING id`,
    [sessionId, options.all ?? false],
  );
  if (failed.length === 0) return 0;
  await tx.exec(
    `UPDATE attendance_sessions
     SET challenges_failed = challenges_failed + $2::int, verified_upto_seconds = watched_seconds,
         next_challenge_at = CASE WHEN $3::int IS NULL THEN next_challenge_at
                                  ELSE clock_timestamp() + ($3::int * interval '1 second') END
     WHERE id = $1`,
    [sessionId, failed.length, options.rescheduleInSeconds ?? null],
  );
  for (const { id } of failed) await repo.insertEvent(tx, sessionId, 'challenge_expired', { challengeId: id });
  return failed.length;
}

/**
 * Lance un contrôle de présence si son échéance est atteinte et qu'aucun n'attend de réponse.
 * L'échéance et le nombre de contrôles sont mis à jour d'un seul tenant : deux signaux
 * simultanés ne lancent jamais deux contrôles.
 */
async function issueChallengeIfDue(tx: Db, sessionId: number): Promise<AttendanceChallengeRow | null> {
  const due = await tx.one<{ id: number }>(
    `UPDATE attendance_sessions SET next_challenge_at = NULL, challenges_total = challenges_total + 1
     WHERE id = $1 AND next_challenge_at IS NOT NULL AND next_challenge_at <= clock_timestamp()
       AND NOT EXISTS (SELECT 1 FROM attendance_challenges c
                       WHERE c.attendance_session_id = $1 AND c.responded_at IS NULL AND c.passed IS NULL
                         AND c.deadline_at >= clock_timestamp())
     RETURNING id`,
    [sessionId],
  );
  if (!due) return null;
  const challenge = await tx.one<AttendanceChallengeRow>(
    `WITH clock AS (SELECT clock_timestamp() AS now)
     INSERT INTO attendance_challenges (attendance_session_id, nonce, issued_at, deadline_at)
     SELECT $1, $2, clock.now, clock.now + ($3::int * interval '1 second') FROM clock
     RETURNING *`,
    [sessionId, randomToken(16), CHALLENGE_RESPONSE_SECONDS],
  );
  if (!challenge) throw new Error('Lancement du contrôle de présence impossible.');
  await repo.insertEvent(tx, sessionId, 'challenge_issued', { challengeId: challenge.id });
  return challenge;
}

/** Fixe l'échéance du prochain contrôle de présence. */
const scheduleNextChallenge = (tx: Db, sessionId: number, delaySeconds: number): Promise<unknown> =>
  tx.exec(
    `UPDATE attendance_sessions SET next_challenge_at = clock_timestamp() + ($2::int * interval '1 second')
     WHERE id = $1`,
    [sessionId, delaySeconds],
  );

/**
 * Clôt une séance : son état dépend de sa durée et de ses anomalies. Un contrôle encore en
 * attente ne recevra jamais de réponse : il compte pour échoué. L'heure de fin est celle du
 * dernier signal, le silence qui a suivi n'ayant jamais été du suivi.
 */
async function closeSession(
  tx: Db,
  sessionId: number,
  reason: 'user' | 'silent',
): Promise<AttendanceSessionRow | null> {
  const row = await repo.lockSession(tx, sessionId);
  if (!row || row.status !== 'in_progress') return null;
  const failed = await failUnansweredChallenges(tx, sessionId, { all: true });
  const status = sessionEndStatus({
    watchedSeconds: row.watched_seconds,
    ...anomaliesOf({ ...row, challenges_failed: row.challenges_failed + failed }),
  });
  const closed = await tx.one<AttendanceSessionRow>(
    `UPDATE attendance_sessions SET status = $2, ended_at = $3, next_challenge_at = NULL
     WHERE id = $1 AND status = 'in_progress' RETURNING *`,
    [sessionId, status, row.last_heartbeat_at ?? row.started_at],
  );
  if (closed) await repo.insertEvent(tx, sessionId, 'ended', { reason, status });
  return closed;
}

/**
 * Ouvre le suivi de présence d'une leçon, ou reprend la séance déjà ouverte.
 * La leçon doit être accessible et déverrouillée pour ce compte, et le compte avoir accepté
 * le contrôle d'assiduité. Un contrôle de présence est lancé dès l'ouverture.
 */
export async function startAttendanceSession(
  db: Db,
  user: AttendingUser,
  lessonId: number,
): Promise<StartAttendanceDto> {
  const context = await resolveLessonContext(db, user, lessonId);
  if (context.access.viewer !== 'student') {
    throw forbidden('Le suivi de présence est réservé aux personnes inscrites.');
  }
  assertLessonUnlocked(context);
  if (context.rule === 'quiz') {
    throw badRequest('Une auto-évaluation se valide en la soumettant : aucun suivi de présence n’est nécessaire.');
  }
  // La caméra ne s'active qu'avec l'accord explicite du compte.
  if (!(await hasAttendanceConsent(db, user.id))) {
    throw unprocessable(CONSENT_REQUIRED, { reason: 'consent_required' });
  }
  const settings = await getSettings(db);
  const tracking = trackingOf(context.lesson, settings);
  const silenceLimitSec = tracking.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER;

  const started = await db.tx(async (tx) => {
    // Une seule séance ouverte à la fois par compte et par leçon, même lors de deux clics simultanés.
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    let session = await repo.openSession(tx, user.id, lessonId);
    if (session) {
      // Séance reprise après un long silence : l'absence n'est pas du suivi, et la présence est
      // contrôlée à nouveau avant que le temps compte.
      await tx.exec(
        `UPDATE attendance_sessions
         SET last_heartbeat_at = clock_timestamp(), last_credit_at = clock_timestamp(),
             signals_json = $3::jsonb, next_challenge_at = clock_timestamp()
         WHERE id = $1
           AND COALESCE(last_heartbeat_at, started_at) < clock_timestamp() - ($2::int * interval '1 second')`,
        [session.id, silenceLimitSec, JSON.stringify(PRESENT_SIGNALS)],
      );
    } else {
      session = await tx.one<AttendanceSessionRow>(
        `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, login_session_id, status,
           last_heartbeat_at, last_credit_at, next_challenge_at, signals_json)
         VALUES ($1, $2, $3, $4, 'in_progress', clock_timestamp(), clock_timestamp(), clock_timestamp(), $5::jsonb)
         RETURNING *`,
        [user.id, context.program.id, context.lesson.id, user.sessionId, JSON.stringify(PRESENT_SIGNALS)],
      );
      if (!session) throw new Error('Ouverture de la séance de suivi impossible.');
      await repo.insertEvent(tx, session.id, 'started', {});
    }
    await failUnansweredChallenges(tx, session.id, { rescheduleInSeconds: 0 });
    // Un contrôle encore en attente (page rechargée, navigateur rouvert) est redonné tel quel au
    // navigateur, avec le délai qui lui reste : ce n'est pas un silence de la part de l'étudiant.
    const challenge = (await repo.pendingChallenge(tx, session.id)) ?? (await issueChallengeIfDue(tx, session.id));
    const current = await repo.lockSession(tx, session.id);
    if (!current) throw new Error('Séance de suivi introuvable après ouverture.');
    return { session: current, challenge };
  });

  return {
    session: toSessionDto(started.session, tracking),
    challenge: started.challenge ? toChallengeDto(started.challenge) : null,
    tracking: toTrackingDto(tracking),
  };
}

/**
 * Signal de présence. Le temps écoulé depuis le dernier signal est crédité si l'onglet est
 * visible, l'utilisateur actif et la caméra allumée, dans la limite de trois intervalles et de
 * trois fois la durée de la leçon. Un compte ne suit qu'une leçon à la fois : le temps crédité
 * à toutes ses séances réunies ne dépasse jamais le temps réel écoulé. Les changements d'état
 * sont tracés et comptés ; un contrôle de présence est lancé quand vient son heure.
 */
export async function heartbeatAttendance(
  db: Db,
  user: AttendingUser,
  sessionId: number,
  signals: PresenceSignals,
): Promise<HeartbeatDto> {
  const session = await repo.findSession(db, sessionId);
  if (!session || session.user_id !== user.id) throw notFound('Séance de suivi introuvable.');
  if (session.status !== 'in_progress') throw conflict(ENDED);

  // L'accès peut avoir été suspendu depuis l'ouverture de la séance : il est revérifié à chaque signal.
  const context = await resolveLessonContext(db, user, session.lesson_id);
  assertLessonUnlocked(context);
  const settings = await getSettings(db);
  const present = isPresent(signals);
  // La caméra ne reste allumée qu'avec l'accord du compte : un accord retiré suspend le crédit.
  if (signals.camera && !(await hasAttendanceConsent(db, user.id))) {
    throw unprocessable(CONSENT_REQUIRED, { reason: 'consent_required' });
  }

  const beat = await db.tx(async (tx) => {
    // Les signaux d'un même compte sont traités l'un après l'autre.
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const current = await repo.lockSession(tx, sessionId);
    if (!current || current.status !== 'in_progress') return null;

    // Changements d'état depuis le signal précédent : tracés, et comptés pour le signalement.
    const changes = signalChanges(readSignals(current), signals);
    for (const event of changes.events) await repo.insertEvent(tx, sessionId, event);

    // Chaque signal part du plus récent instant créditable du compte : cette séance, ou une
    // autre encore ouverte qui vient de créditer. Une séance interrompue (origine de crédit
    // nulle) ne crédite rien à la reprise : l'interruption n'est pas du suivi.
    const updated = await tx.one<AttendanceSessionRow>(
      `UPDATE attendance_sessions s SET
          watched_seconds = LEAST(
            $2::int,
            watched_seconds + (CASE WHEN $5::boolean AND s.last_credit_at IS NOT NULL
              THEN GREATEST(0, FLOOR(LEAST(
                     EXTRACT(EPOCH FROM (clock_timestamp() - s.last_credit_at)),
                     EXTRACT(EPOCH FROM (clock_timestamp() - (SELECT MAX(o.last_credit_at) FROM attendance_sessions o
                       WHERE o.user_id = s.user_id AND o.id <> s.id AND o.status = 'in_progress'
                         AND o.last_credit_at IS NOT NULL))),
                     $3::double precision)))::int
              ELSE 0 END)
          ),
          last_credit_at = CASE WHEN $5::boolean THEN clock_timestamp() ELSE NULL END,
          last_heartbeat_at = clock_timestamp(),
          heartbeats_total = heartbeats_total + 1,
          tab_switches = tab_switches + $6::int,
          inactivity_events = inactivity_events + $7::int,
          signals_json = $4::jsonb
       WHERE s.id = $1
       RETURNING s.*`,
      [
        sessionId,
        context.lesson.duration_minutes * 60 * MAX_WATCH_MULTIPLIER,
        context.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER,
        JSON.stringify(signals),
        present,
        changes.tabSwitches,
        changes.inactivityEvents,
      ],
    );
    if (!updated) throw new Error('Mise à jour de la séance de suivi impossible.');

    // Un contrôle resté sans réponse est constaté une fois le temps de ce signal crédité : ni le
    // temps suivi avant son échéance, ni celui qui la suit, ne pourra être vérifié.
    await failUnansweredChallenges(tx, sessionId, { rescheduleInSeconds: nextChallengeDelay(settings) });
    // Aucun contrôle n'est lancé tant que la consultation est interrompue.
    const challenge = present ? await issueChallengeIfDue(tx, sessionId) : null;
    return { updated, challenge, credited: present && current.last_credit_at !== null };
  });
  if (!beat) throw conflict(ENDED);

  const watched = await db.one<{ watched: number }>(
    `SELECT COALESCE(SUM(watched_seconds), 0)::int AS watched FROM attendance_sessions
     WHERE user_id = $1 AND lesson_id = $2 AND status IN ('in_progress', 'valid', 'flagged')`,
    [user.id, session.lesson_id],
  );
  return {
    sessionId,
    watchedSeconds: watched?.watched ?? 0,
    verifiedSeconds: beat.updated.verified_seconds,
    requiredSeconds: context.requiredSeconds,
    credited: beat.credited,
    challenge: beat.challenge ? toChallengeDto(beat.challenge) : null,
  };
}

/** Clôt la séance de suivi ouverte ; un contrôle resté sans réponse alors compte pour échoué. */
export async function endAttendanceSession(
  db: Db,
  user: AttendingUser,
  sessionId: number,
): Promise<AttendanceSessionDto> {
  const session = await repo.findSession(db, sessionId);
  if (!session || session.user_id !== user.id) throw notFound('Séance de suivi introuvable.');
  const tracking = await trackingOfSession(db, session);

  const ended = await db.tx(async (tx) => {
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const current = await repo.lockSession(tx, sessionId);
    if (!current || current.status !== 'in_progress') return null;
    return closeSession(tx, sessionId, 'user');
  });
  if (!ended) throw conflict('Cette séance de suivi est déjà terminée.');
  return toSessionDto(ended, tracking);
}

type ChallengeOutcome =
  | { kind: 'closed' }
  | { kind: 'answered' }
  | { kind: 'nonce' }
  | { kind: 'expired' }
  | { kind: 'recorded'; challenge: AttendanceChallengeRow; session: AttendanceSessionRow };

/**
 * Réponse du navigateur à un contrôle de présence. Un contrôle réussi vérifie le temps suivi
 * depuis le contrôle précédent ; un contrôle échoué ou expiré le laisse non vérifié.
 */
export async function respondToChallenge(
  db: Db,
  user: AttendingUser,
  challengeId: number,
  answer: ChallengeAnswer,
): Promise<ChallengeResponseDto> {
  const challenge = await repo.findChallenge(db, challengeId);
  const session = challenge ? await repo.findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session || session.user_id !== user.id) {
    throw notFound('Contrôle de présence introuvable.');
  }
  if (session.status !== 'in_progress') throw conflict(ENDED);
  if (!(await hasAttendanceConsent(db, user.id))) throw unprocessable(CONSENT_REQUIRED, { reason: 'consent_required' });
  const settings = await getSettings(db);

  const outcome = await db.tx(async (tx): Promise<ChallengeOutcome> => {
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const current = await repo.lockSession(tx, session.id);
    if (!current || current.status !== 'in_progress') return { kind: 'closed' };
    const locked = await tx.one<AttendanceChallengeRow>(
      'SELECT * FROM attendance_challenges WHERE id = $1 FOR UPDATE',
      [challengeId],
    );
    if (!locked || locked.attendance_session_id !== session.id) throw notFound('Contrôle de présence introuvable.');
    if (locked.responded_at !== null || locked.passed !== null) return { kind: 'answered' };
    if (locked.nonce !== answer.nonce) return { kind: 'nonce' };

    // L'échéance est appréciée par l'horloge de la base, au moment même de l'écriture.
    const answered = await tx.one<AttendanceChallengeRow>(
      `UPDATE attendance_challenges SET responded_at = clock_timestamp(), passed = $2, liveness_score = $3
       WHERE id = $1 AND responded_at IS NULL AND passed IS NULL AND deadline_at >= clock_timestamp()
       RETURNING *`,
      [challengeId, answer.passed, answer.livenessScore ?? null],
    );
    if (!answered) {
      await failUnansweredChallenges(tx, session.id, { rescheduleInSeconds: nextChallengeDelay(settings) });
      return { kind: 'expired' };
    }

    const passed = answered.passed === true;
    await tx.exec(
      `UPDATE attendance_sessions s SET verified_seconds = $2, verified_upto_seconds = watched_seconds,
         challenges_failed = challenges_failed + $3::int,
         initial_check_passed = initial_check_passed OR ($4::boolean AND NOT EXISTS (
           SELECT 1 FROM attendance_challenges c WHERE c.attendance_session_id = s.id AND c.id < $5))
       WHERE s.id = $1`,
      [
        session.id,
        passed
          ? verifiedAfterPass(current.watched_seconds, current.verified_seconds, current.verified_upto_seconds)
          : current.verified_seconds,
        passed ? 0 : 1,
        passed,
        challengeId,
      ],
    );
    await scheduleNextChallenge(tx, session.id, nextChallengeDelay(settings));
    await repo.insertEvent(tx, session.id, passed ? 'challenge_passed' : 'challenge_failed', {
      challengeId,
      livenessScore: answered.liveness_score === null ? null : Number(answered.liveness_score),
    });
    const updatedSession = await repo.lockSession(tx, session.id);
    if (!updatedSession) throw new Error('Séance de suivi introuvable après le contrôle.');
    return { kind: 'recorded', challenge: answered, session: updatedSession };
  });

  if (outcome.kind === 'closed') throw conflict(ENDED);
  if (outcome.kind === 'answered') throw conflict('Ce contrôle de présence a déjà reçu une réponse.');
  if (outcome.kind === 'nonce') throw badRequest('Réponse incohérente avec le contrôle de présence en cours.');
  if (outcome.kind === 'expired') throw conflict('Le délai de réponse à ce contrôle de présence est dépassé.');

  const respondedAt = outcome.challenge.responded_at;
  if (!respondedAt) throw new Error('Réponse au contrôle de présence non datée.');
  const passed = outcome.challenge.passed === true;
  return {
    challenge: { id: outcome.challenge.id, passed, respondedAt: respondedAt.toISOString() },
    session: toSessionDto(outcome.session, await trackingOfSession(db, outcome.session)),
    captureRequired: isCaptureRequired(settings.attendanceCapturePolicy, passed),
    captureDeadlineAt: new Date(respondedAt.getTime() + CAPTURE_WINDOW_SECONDS * 1000).toISOString(),
  };
}

/** Vignette de contrôle : redressée, ramenée à 480 pixels de côté au plus, sans métadonnées. */
async function renderCapture(buffer: Buffer): Promise<Buffer> {
  try {
    return await sharp(buffer, { failOn: 'error', limitInputPixels: 24_000_000 })
      .rotate()
      .resize({ width: CAPTURE_MAX_DIMENSION, height: CAPTURE_MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch {
    throw badRequest('Image de contrôle illisible.');
  }
}

/**
 * Image de contrôle d'un contrôle de présence : une seule, dans le délai qui suit la réponse,
 * et seulement si la politique de conservation en demande une pour ce contrôle. Elle est
 * rangée chiffrée, sous forme de vignette nettoyée.
 */
export async function storeChallengeCapture(
  db: Db,
  user: AttendingUser,
  challengeId: number,
  image: { buffer: Buffer },
): Promise<CaptureStoredDto> {
  const challenge = await repo.findChallenge(db, challengeId);
  const session = challenge ? await repo.findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session || session.user_id !== user.id) {
    throw notFound('Contrôle de présence introuvable.');
  }
  if (challenge.responded_at === null || challenge.passed === null) {
    throw badRequest('Répondez d’abord au contrôle de présence avant de transmettre son image.');
  }
  if (challenge.capture_media_id !== null) throw conflict('Une image a déjà été transmise pour ce contrôle.');
  const settings = await getSettings(db);
  if (!isCaptureRequired(settings.attendanceCapturePolicy, challenge.passed)) {
    throw badRequest('Aucune image de contrôle n’est attendue pour ce contrôle.');
  }
  if (!(await hasAttendanceConsent(db, user.id))) throw unprocessable(CONSENT_REQUIRED, { reason: 'consent_required' });

  const media = await storeEncrypted(db, {
    kind: 'attendance_capture',
    ownerId: user.id,
    originalName: `controle-${challengeId}.jpg`,
    mime: 'image/jpeg',
    buffer: await renderCapture(image.buffer),
    metadata: { challengeId, sessionId: session.id, programId: session.program_id },
  });
  const linked = await db.tx(async (tx) => {
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    // Le délai est apprécié par l'horloge de la base, et une seule image peut être rangée.
    const attached = await tx.one<{ id: number }>(
      `UPDATE attendance_challenges SET capture_media_id = $2
       WHERE id = $1 AND capture_media_id IS NULL AND responded_at IS NOT NULL
         AND clock_timestamp() <= responded_at + ($3::int * interval '1 second')
       RETURNING id`,
      [challengeId, media.id, CAPTURE_WINDOW_SECONDS],
    );
    if (!attached) return false;
    await repo.insertEvent(tx, session.id, 'capture_stored', { challengeId, mediaId: media.id });
    return true;
  });
  if (!linked) {
    // Trop tard, ou doublon : le fichier rangé n'a aucune raison d'être conservé.
    await deleteMedia(db, media.id);
    throw conflict('Le délai de transmission de l’image est dépassé, ou une image a déjà été transmise.');
  }
  return {
    challengeId,
    capturedAt: media.created_at.toISOString(),
    deletedAfter: new Date(media.created_at.getTime() + settings.captureRetentionDays * 86_400_000).toISOString(),
  };
}

/**
 * Clôt les séances abandonnées (onglet fermé sans clôture, appareil en panne) : sans signal
 * depuis plus de trois intervalles, la séance se termine à son dernier signal et le contrôle
 * resté sans réponse compte pour échoué. À lancer périodiquement ; chaque passage traite un lot.
 */
export async function sweepStaleAttendanceSessions(db: Db): Promise<{ closed: number; expired: number }> {
  const settings = await getSettings(db);
  const silenceLimitSec = settings.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER;
  return db.tx(async (tx) => {
    const stale = await tx.many<AttendanceSessionRow>(
      `SELECT * FROM attendance_sessions
       WHERE status = 'in_progress'
         AND COALESCE(last_heartbeat_at, started_at) < clock_timestamp() - ($1::int * interval '1 second')
       ORDER BY id LIMIT ${SWEEP_BATCH} FOR UPDATE`,
      [silenceLimitSec],
    );
    let expired = 0;
    for (const row of stale) {
      expired += await failUnansweredChallenges(tx, row.id, { all: true });
      await closeSession(tx, row.id, 'silent');
    }
    return { closed: stale.length, expired };
  });
}

/**
 * Détruit les images de contrôle arrivées au terme de leur conservation : le fichier chiffré
 * d'abord, puis sa description (le contrôle garde la trace de l'image, sans l'image).
 */
export async function purgeAttendanceCaptures(db: Db, retentionDays: number, now: Date = new Date()): Promise<number> {
  const media = await db.many<{ id: number }>(
    `SELECT id FROM media_assets
     WHERE kind = 'attendance_capture' AND created_at < $1
     ORDER BY id LIMIT ${PURGE_BATCH}`,
    [new Date(now.getTime() - retentionDays * 86_400_000)],
  );
  for (const row of media) await deleteMedia(db, row.id);
  return media.length;
}
