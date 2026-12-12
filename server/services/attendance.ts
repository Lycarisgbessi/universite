import type { AttendanceSessionDto, HeartbeatDto } from '../../shared/api/lms.ts';
import { lessonCompletionRule } from '../../shared/academicRules.ts';
import type { Db } from '../db/client.ts';
import { findLesson } from '../db/repositories/lessons.ts';
import { getSettings } from '../db/settings.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { assertLessonUnlocked, resolveLessonContext, watchRequirementOf } from './room.ts';
import type { RoomViewer } from './room.ts';

/**
 * Suivi de présence : le temps de suivi est mesuré par le serveur, signal par signal, à partir
 * de l'horloge de la base et de la cadence attendue. Le navigateur annonce qu'il est là ;
 * il ne dit jamais combien de temps compter.
 */

export interface AttendanceSessionRow {
  id: number;
  user_id: number;
  program_id: number;
  lesson_id: number;
  login_session_id: number | null;
  status: 'in_progress' | 'valid' | 'flagged' | 'invalid';
  started_at: Date;
  last_heartbeat_at: Date | null;
  ended_at: Date | null;
  watched_seconds: number;
  verified_seconds: number;
  heartbeats_total: number;
  heartbeats_face_ok: number;
  challenges_total: number;
  challenges_failed: number;
  tab_switches: number;
  inactivity_events: number;
  initial_check_passed: boolean;
}

/** Compte connecté dont la séance de suivi est rattachée à sa session de connexion. */
export interface AttendingUser extends RoomViewer {
  sessionId: number;
}

/** Un silence plus long que trois intervalles n'est pas du suivi (onglet en veille, appareil suspendu). */
const MAX_SILENCE_MULTIPLIER = 3;
/** Temps de suivi crédité au plus trois fois la durée de la leçon (révisions comprises). */
const MAX_WATCH_MULTIPLIER = 3;
/** Une séance plus courte n'est pas retenue comme une présence. */
const MIN_VALID_SECONDS = 30;

const OPEN_SESSION_SQL = `SELECT * FROM attendance_sessions
  WHERE user_id = $1 AND lesson_id = $2 AND status = 'in_progress' ORDER BY id DESC LIMIT 1`;

export interface Tracking {
  /** Temps de suivi exigé pour valider la leçon. */
  requiredSeconds: number;
  /** Cadence à laquelle le navigateur doit signaler sa présence. */
  heartbeatIntervalSec: number;
}

function toSessionDto(row: AttendanceSessionRow, tracking: Tracking): AttendanceSessionDto {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    watchedSeconds: row.watched_seconds,
    requiredSeconds: tracking.requiredSeconds,
    heartbeatIntervalSec: tracking.heartbeatIntervalSec,
  };
}

/** Temps exigé et cadence de signalement pour une leçon, d'après les réglages en vigueur. */
async function trackingOf(db: Db, lessonId: number): Promise<Tracking> {
  const [lesson, settings] = await Promise.all([findLesson(db, lessonId), getSettings(db)]);
  if (!lesson) throw notFound('Leçon introuvable.');
  return {
    requiredSeconds: watchRequirementOf(lessonCompletionRule(lesson.kind), lesson.duration_minutes, settings),
    heartbeatIntervalSec: settings.heartbeatIntervalSec,
  };
}

/**
 * Ouvre le suivi de présence d'une leçon, ou reprend la séance déjà ouverte.
 * La leçon doit être accessible et déverrouillée pour ce compte.
 */
export async function startAttendanceSession(
  db: Db,
  user: AttendingUser,
  lessonId: number,
): Promise<AttendanceSessionDto> {
  const context = await resolveLessonContext(db, user, lessonId);
  if (context.access.viewer !== 'student') {
    throw forbidden('Le suivi de présence est réservé aux personnes inscrites.');
  }
  assertLessonUnlocked(context);
  if (context.rule === 'quiz') {
    throw badRequest('Une auto-évaluation se valide en la soumettant : aucun suivi de présence n’est nécessaire.');
  }
  const silenceLimitSec = context.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER;

  // Une seule séance ouverte à la fois par compte et par leçon, même lors de deux clics simultanés.
  const session = await db.tx(async (tx) => {
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const open = await tx.one<AttendanceSessionRow>(OPEN_SESSION_SQL, [user.id, lessonId]);
    if (!open) {
      return tx.one<AttendanceSessionRow>(
        `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, login_session_id, status, last_heartbeat_at)
         VALUES ($1, $2, $3, $4, 'in_progress', clock_timestamp()) RETURNING *`,
        [user.id, context.program.id, context.lesson.id, user.sessionId],
      );
    }
    // Séance reprise après un long silence : le temps d'absence ne sera pas crédité au signal suivant.
    const restarted = await tx.one<AttendanceSessionRow>(
      `UPDATE attendance_sessions SET last_heartbeat_at = clock_timestamp()
       WHERE id = $1 AND COALESCE(last_heartbeat_at, started_at) < clock_timestamp() - ($2::int * interval '1 second')
       RETURNING *`,
      [open.id, silenceLimitSec],
    );
    return restarted ?? open;
  });
  if (!session) throw new Error('Ouverture de la séance de suivi impossible.');
  return toSessionDto(session, {
    requiredSeconds: context.requiredSeconds,
    heartbeatIntervalSec: context.heartbeatIntervalSec,
  });
}

/**
 * Signal de présence : le temps écoulé depuis le signal précédent est crédité, dans la limite
 * de trois intervalles (au-delà, le silence n'est pas du suivi) et de trois fois la durée de la leçon.
 * Un compte ne suit qu'une leçon à la fois : le temps crédité à toutes ses séances réunies ne
 * dépasse jamais le temps réel écoulé, quels que soient les onglets ou les appareils.
 */
export async function heartbeatAttendance(db: Db, user: AttendingUser, sessionId: number): Promise<HeartbeatDto> {
  const session = await db.one<AttendanceSessionRow>('SELECT * FROM attendance_sessions WHERE id = $1', [sessionId]);
  if (!session || session.user_id !== user.id) throw notFound('Séance de suivi introuvable.');
  if (session.status !== 'in_progress') {
    throw conflict('Cette séance de suivi est terminée. Ouvrez à nouveau la leçon pour reprendre.');
  }

  // L'accès peut avoir été suspendu depuis l'ouverture de la séance : il est revérifié à chaque signal.
  const context = await resolveLessonContext(db, user, session.lesson_id);
  assertLessonUnlocked(context);

  // Les signaux d'un même compte sont traités l'un après l'autre. Chacun part du plus récent
  // des signaux du compte (cette séance ou une autre encore ouverte) : deux signaux simultanés,
  // sur une même séance ou sur deux, ne comptent jamais deux fois le même instant. Un écart
  // négatif (horloges de transactions croisées) est ramené à zéro.
  const updated = await db.tx(async (tx) => {
    await tx.exec('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    return tx.one<AttendanceSessionRow>(
      `UPDATE attendance_sessions s SET
          watched_seconds = LEAST(
            $2::int,
            watched_seconds + GREATEST(0, FLOOR(LEAST(
              EXTRACT(EPOCH FROM (clock_timestamp() - COALESCE(s.last_heartbeat_at, s.started_at))),
              EXTRACT(EPOCH FROM (clock_timestamp() - GREATEST(
                COALESCE(s.last_heartbeat_at, s.started_at),
                (SELECT MAX(o.last_heartbeat_at) FROM attendance_sessions o
                 WHERE o.user_id = s.user_id AND o.id <> s.id AND o.status = 'in_progress')
              ))),
              $3::double precision
            )))::int
          ),
          heartbeats_total = heartbeats_total + 1,
          last_heartbeat_at = clock_timestamp()
       WHERE s.id = $1 AND s.status = 'in_progress'
       RETURNING s.*`,
      [
        sessionId,
        context.lesson.duration_minutes * 60 * MAX_WATCH_MULTIPLIER,
        context.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER,
      ],
    );
  });
  if (!updated) {
    throw conflict('Cette séance de suivi est terminée. Ouvrez à nouveau la leçon pour reprendre.');
  }

  const watched = await db.one<{ watched: number }>(
    `SELECT COALESCE(SUM(watched_seconds), 0)::int AS watched FROM attendance_sessions
     WHERE user_id = $1 AND lesson_id = $2 AND status IN ('in_progress', 'valid', 'flagged')`,
    [user.id, session.lesson_id],
  );
  return { sessionId, watchedSeconds: watched?.watched ?? 0, requiredSeconds: context.requiredSeconds };
}

/** Clôt la séance de suivi ouverte ; une séance trop courte n'est pas retenue comme présence. */
export async function endAttendanceSession(
  db: Db,
  user: AttendingUser,
  sessionId: number,
): Promise<AttendanceSessionDto> {
  const session = await db.one<AttendanceSessionRow>('SELECT * FROM attendance_sessions WHERE id = $1', [sessionId]);
  if (!session || session.user_id !== user.id) throw notFound('Séance de suivi introuvable.');
  const tracking = await trackingOf(db, session.lesson_id);

  const ended = await db.one<AttendanceSessionRow>(
    `UPDATE attendance_sessions
     SET status = CASE WHEN watched_seconds >= $2 THEN 'valid' ELSE 'invalid' END, ended_at = now()
     WHERE id = $1 AND status = 'in_progress'
     RETURNING *`,
    [sessionId, MIN_VALID_SECONDS],
  );
  if (!ended) throw conflict('Cette séance de suivi est déjà terminée.');
  return toSessionDto(ended, tracking);
}
