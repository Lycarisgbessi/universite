-- ---------------------------------------------------------------------------
-- Assiduité : signaux du navigateur, cadence des contrôles de présence, temps vérifié.
-- Ajoutée après la mise en service du socle : ne jamais modifier une migration appliquée.
-- ---------------------------------------------------------------------------

-- Dernier état signalé par le navigateur à chaque signal de présence (visible, actif, caméra).
ALTER TABLE attendance_sessions ADD COLUMN signals_json JSONB NOT NULL DEFAULT '{}'::jsonb;
-- Instant à partir duquel le prochain signal crédite du temps : remis à zéro (NULL) dès qu'un
-- signal annonce un onglet caché, un utilisateur inactif ou une caméra coupée.
ALTER TABLE attendance_sessions ADD COLUMN last_credit_at TIMESTAMPTZ;
-- Échéance du prochain contrôle de présence ; NULL tant qu'un contrôle attend sa réponse.
ALTER TABLE attendance_sessions ADD COLUMN next_challenge_at TIMESTAMPTZ;
-- Temps suivi au dernier contrôle (réussi, échoué ou expiré) : base de la fenêtre à vérifier.
ALTER TABLE attendance_sessions ADD COLUMN verified_upto_seconds INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN attendance_sessions.last_credit_at IS 'Origine du crédit de temps ; NULL quand la consultation est interrompue.';
COMMENT ON COLUMN attendance_sessions.next_challenge_at IS 'Échéance du prochain contrôle de présence (NULL : contrôle en attente de réponse).';
COMMENT ON COLUMN attendance_sessions.verified_upto_seconds IS 'Temps suivi déjà couvert par un contrôle, réussi ou non.';
COMMENT ON COLUMN attendance_sessions.signals_json IS 'Dernier état signalé : visible, active, camera.';

-- Rapport d'assiduité d'une formation : séances rangées par étudiant.
CREATE INDEX attendance_sessions_program_idx ON attendance_sessions (program_id, user_id);
