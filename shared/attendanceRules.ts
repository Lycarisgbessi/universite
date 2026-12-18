// ---------------------------------------------------------------------------
// Assiduité : règles pures du suivi de présence, partagées par le serveur et l'interface.
// Le temps de suivi est mesuré par le serveur à chaque signal ; ces fonctions décident de ce
// qui compte, de ce qui est signalé à l'équipe et de la cadence des contrôles de présence.
// ---------------------------------------------------------------------------

/** Politique de conservation des images de contrôle. */
export const CAPTURE_POLICIES = ['anomaly', 'none', 'all'] as const;
export type CapturePolicy = (typeof CAPTURE_POLICIES)[number];

/** Une séance plus courte n'est pas retenue comme une présence. */
export const MIN_VALID_SESSION_SECONDS = 30;

/** Anomalies de consultation qui font signaler une séance à l'équipe. */
export const FLAG_AFTER_TAB_SWITCHES = 3;
export const FLAG_AFTER_INACTIVITY_EVENTS = 2;

/** Délai laissé pour répondre à un contrôle de présence, puis pour transmettre son image. */
export const CHALLENGE_RESPONSE_SECONDS = 30;
export const CAPTURE_WINDOW_SECONDS = 60;

/** Consentement explicite au contrôle d'assiduité par webcam : clé et version du texte accepté. */
export const ATTENDANCE_CONSENT_KEY = 'attendance_webcam';
export const ATTENDANCE_CONSENT_VERSION = '2026-12';

export type SessionStatus = 'in_progress' | 'valid' | 'flagged' | 'invalid';

export interface SessionAnomalies {
  tabSwitches: number;
  inactivityEvents: number;
  challengesFailed: number;
}

/** Une séance est signalée dès qu'apparaît une anomalie de consultation ou un contrôle non satisfait. */
export function hasAttendanceAnomaly(session: SessionAnomalies): boolean {
  return (
    session.tabSwitches >= FLAG_AFTER_TAB_SWITCHES ||
    session.inactivityEvents >= FLAG_AFTER_INACTIVITY_EVENTS ||
    session.challengesFailed > 0
  );
}

/** État d'une séance à sa clôture : trop courte, signalée, ou valide. */
export function sessionEndStatus(
  session: { watchedSeconds: number } & SessionAnomalies,
): Exclude<SessionStatus, 'in_progress'> {
  if (session.watchedSeconds < MIN_VALID_SESSION_SECONDS) return 'invalid';
  return hasAttendanceAnomaly(session) ? 'flagged' : 'valid';
}

/**
 * Temps vérifié après un contrôle réussi : le temps suivi depuis le contrôle précédent
 * (réussi, échoué ou expiré). Le temps suivi pendant un contrôle non satisfait n'est jamais vérifié.
 */
export function verifiedAfterPass(
  watchedSeconds: number,
  verifiedSeconds: number,
  verifiedUptoSeconds: number,
): number {
  return verifiedSeconds + Math.max(0, watchedSeconds - verifiedUptoSeconds);
}

/** Une image de contrôle est-elle attendue pour ce contrôle ? */
export function isCaptureRequired(policy: CapturePolicy, passed: boolean): boolean {
  if (policy === 'all') return true;
  return policy === 'anomaly' && !passed;
}

/**
 * Délai avant le prochain contrôle de présence, tiré entre les deux bornes des réglages.
 * Le tirage est injecté pour que les tests soient reproductibles.
 */
export function challengeDelaySeconds(minSec: number, maxSec: number, random: () => number = Math.random): number {
  const low = Math.max(0, Math.ceil(minSec));
  const span = Math.max(0, Math.floor(maxSec) - low);
  const draw = Math.min(1 - Number.EPSILON, Math.max(0, random()));
  return low + Math.floor(draw * (span + 1));
}

export interface PresenceSignals {
  /** L'onglet du cours est visible à l'écran. */
  visible: boolean;
  /** L'utilisateur manipule souris ou clavier. */
  active: boolean;
  /** La caméra est allumée. */
  camera: boolean;
}

export const PRESENT_SIGNALS: Readonly<PresenceSignals> = { visible: true, active: true, camera: true };

/** Le temps ne compte que si l'onglet est visible, l'utilisateur actif et la caméra allumée. */
export function isPresent(signals: PresenceSignals): boolean {
  return signals.visible && signals.active && signals.camera;
}

export type PresenceEvent = 'tab_hidden' | 'tab_visible' | 'inactive' | 'active' | 'camera_off' | 'camera_on';

export interface SignalChanges {
  events: PresenceEvent[];
  tabSwitches: number;
  inactivityEvents: number;
}

/**
 * Changements à enregistrer entre deux signaux de présence. Un état absent du signal
 * précédent (séance antérieure à ce suivi) est réputé présent.
 */
export function signalChanges(previous: Partial<PresenceSignals>, next: PresenceSignals): SignalChanges {
  const before = { ...PRESENT_SIGNALS, ...previous };
  const events: PresenceEvent[] = [];
  let tabSwitches = 0;
  let inactivityEvents = 0;
  if (before.visible && !next.visible) {
    events.push('tab_hidden');
    tabSwitches += 1;
  } else if (!before.visible && next.visible) events.push('tab_visible');
  if (before.active && !next.active) {
    events.push('inactive');
    inactivityEvents += 1;
  } else if (!before.active && next.active) events.push('active');
  if (before.camera && !next.camera) events.push('camera_off');
  else if (!before.camera && next.camera) events.push('camera_on');
  return { events, tabSwitches, inactivityEvents };
}
