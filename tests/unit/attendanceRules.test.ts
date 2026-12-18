import { describe, expect, it } from 'vitest';
import {
  CAPTURE_POLICIES,
  FLAG_AFTER_INACTIVITY_EVENTS,
  FLAG_AFTER_TAB_SWITCHES,
  MIN_VALID_SESSION_SECONDS,
  challengeDelaySeconds,
  hasAttendanceAnomaly,
  isCaptureRequired,
  isPresent,
  sessionEndStatus,
  signalChanges,
  verifiedAfterPass,
} from '../../shared/attendanceRules.ts';

const clean = { tabSwitches: 0, inactivityEvents: 0, challengesFailed: 0 };

describe('assiduité : signalement d’une séance', () => {
  it('signale une séance dès trois onglets, deux inactivités ou un contrôle non satisfait', () => {
    expect(hasAttendanceAnomaly(clean)).toBe(false);
    expect(hasAttendanceAnomaly({ ...clean, tabSwitches: FLAG_AFTER_TAB_SWITCHES - 1 })).toBe(false);
    expect(hasAttendanceAnomaly({ ...clean, tabSwitches: FLAG_AFTER_TAB_SWITCHES })).toBe(true);
    expect(hasAttendanceAnomaly({ ...clean, inactivityEvents: FLAG_AFTER_INACTIVITY_EVENTS - 1 })).toBe(false);
    expect(hasAttendanceAnomaly({ ...clean, inactivityEvents: FLAG_AFTER_INACTIVITY_EVENTS })).toBe(true);
    expect(hasAttendanceAnomaly({ ...clean, challengesFailed: 1 })).toBe(true);
  });

  it('clôt trop courte, signalée ou valide ; une séance trop courte reste invalidée', () => {
    expect(sessionEndStatus({ watchedSeconds: 0, ...clean })).toBe('invalid');
    expect(sessionEndStatus({ watchedSeconds: MIN_VALID_SESSION_SECONDS - 1, ...clean })).toBe('invalid');
    expect(sessionEndStatus({ watchedSeconds: MIN_VALID_SESSION_SECONDS, ...clean })).toBe('valid');
    // Trop courte : l'anomalie ne change rien, la séance n'est pas une présence.
    expect(sessionEndStatus({ watchedSeconds: 5, tabSwitches: 9, inactivityEvents: 0, challengesFailed: 0 })).toBe(
      'invalid',
    );
    expect(sessionEndStatus({ watchedSeconds: 600, ...clean })).toBe('valid');
    expect(sessionEndStatus({ watchedSeconds: 600, tabSwitches: 3, inactivityEvents: 0, challengesFailed: 0 })).toBe(
      'flagged',
    );
    expect(sessionEndStatus({ watchedSeconds: 600, tabSwitches: 0, inactivityEvents: 0, challengesFailed: 1 })).toBe(
      'flagged',
    );
  });
});

describe('assiduité : temps vérifié', () => {
  it('vérifie, à un contrôle réussi, le temps suivi depuis le contrôle précédent', () => {
    // 40 s suivies, rien de vérifié, dernier contrôle à 0 s.
    expect(verifiedAfterPass(40, 0, 0)).toBe(40);
    // Contrôle réussi 40 s plus tard : ces 40 s s'ajoutent.
    expect(verifiedAfterPass(80, 40, 40)).toBe(80);
    // Contrôle échoué entre-temps (à 80 s) : seul le temps qui le suit redevient vérifiable.
    expect(verifiedAfterPass(120, 40, 80)).toBe(80);
    // Des données incohérentes ne produisent jamais un temps vérifié négatif.
    expect(verifiedAfterPass(30, 40, 40)).toBe(40);
  });
});

describe('assiduité : signaux du navigateur', () => {
  const present = { visible: true, active: true, camera: true };

  it('ne compte comme présent que si l’onglet est visible, l’utilisateur actif et la caméra allumée', () => {
    expect(isPresent(present)).toBe(true);
    expect(isPresent({ ...present, visible: false })).toBe(false);
    expect(isPresent({ ...present, active: false })).toBe(false);
    expect(isPresent({ ...present, camera: false })).toBe(false);
  });

  it('trace chaque changement d’état et ne compte que les pertes', () => {
    const none = { events: [], tabSwitches: 0, inactivityEvents: 0 };
    expect(signalChanges({}, present)).toEqual(none);
    expect(signalChanges(present, present)).toEqual(none);
    const hidden = { ...present, visible: false };
    const away = { ...present, active: false };
    const off = { ...present, camera: false };
    expect(signalChanges(present, hidden)).toEqual({ events: ['tab_hidden'], tabSwitches: 1, inactivityEvents: 0 });
    expect(signalChanges(hidden, present)).toEqual({ events: ['tab_visible'], tabSwitches: 0, inactivityEvents: 0 });
    expect(signalChanges(present, away)).toEqual({ events: ['inactive'], tabSwitches: 0, inactivityEvents: 1 });
    expect(signalChanges(away, present)).toEqual({ events: ['active'], tabSwitches: 0, inactivityEvents: 0 });
    expect(signalChanges(present, off)).toEqual({ events: ['camera_off'], tabSwitches: 0, inactivityEvents: 0 });
    expect(signalChanges(off, present)).toEqual({ events: ['camera_on'], tabSwitches: 0, inactivityEvents: 0 });
    // Tout se coupe d'un coup : trois faits, mais deux compteurs seulement.
    expect(signalChanges(present, { visible: false, active: false, camera: false })).toEqual({
      events: ['tab_hidden', 'inactive', 'camera_off'],
      tabSwitches: 1,
      inactivityEvents: 1,
    });
    // Un état jamais signalé est réputé présent : sa première perte compte.
    expect(signalChanges({ active: true }, hidden)).toEqual({
      events: ['tab_hidden'],
      tabSwitches: 1,
      inactivityEvents: 0,
    });
  });
});

describe('assiduité : contrôles de présence et images', () => {
  it('tire le délai du prochain contrôle entre les bornes des réglages', () => {
    expect(challengeDelaySeconds(60, 180, () => 0)).toBe(60);
    expect(challengeDelaySeconds(60, 180, () => 0.5)).toBe(120);
    expect(challengeDelaySeconds(60, 180, () => 0.999999)).toBe(180);
    // Un tirage hors cadre ne peut pas faire sortir du délai de ses bornes.
    expect(challengeDelaySeconds(60, 180, () => 1)).toBe(180);
    expect(challengeDelaySeconds(60, 180, () => -1)).toBe(60);
    expect(challengeDelaySeconds(90, 90, () => 0.37)).toBe(90);
    // Bornes inversées : le délai minimal tient.
    expect(challengeDelaySeconds(180, 60, () => 0.9)).toBe(180);
  });

  it('ne demande d’image que selon la politique de conservation', () => {
    expect(CAPTURE_POLICIES).toEqual(['anomaly', 'none', 'all']);
    expect(isCaptureRequired('none', false)).toBe(false);
    expect(isCaptureRequired('none', true)).toBe(false);
    expect(isCaptureRequired('anomaly', false)).toBe(true);
    expect(isCaptureRequired('anomaly', true)).toBe(false);
    expect(isCaptureRequired('all', false)).toBe(true);
    expect(isCaptureRequired('all', true)).toBe(true);
  });
});
