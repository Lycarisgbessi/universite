-- ---------------------------------------------------------------------------
-- Examens et certificats : durée des sessions, numéros de convocation, vérification publique.
-- Ajoutée après la mise en service du socle : ne jamais modifier une migration appliquée.
-- ---------------------------------------------------------------------------

-- Durée prévue de l'épreuve, pour la convocation et la feuille d'émargement.
ALTER TABLE exam_sessions ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 120
  CHECK (duration_minutes BETWEEN 15 AND 480);

-- Chaque inscription reçoit un numéro de convocation (document CONV-AAAA-NNNNNN).
ALTER TABLE exam_registrations ADD COLUMN convocation_number TEXT NOT NULL;
CREATE UNIQUE INDEX exam_registrations_convocation_idx
  ON exam_registrations (convocation_number) WHERE convocation_number <> '';
-- Places occupées d'une session : décomptées à chaque inscription, sous verrou.
CREATE INDEX exam_registrations_session_status_idx ON exam_registrations (exam_session_id, status);

-- Un diplôme révoqué reste dans le registre : il ne doit pas interdire d'en délivrer un nouveau.
ALTER TABLE certificates DROP CONSTRAINT certificates_user_id_program_id_doc_type_key;
CREATE UNIQUE INDEX certificates_one_valid_idx
  ON certificates (user_id, program_id, doc_type) WHERE status = 'valid';

-- Suffixe du code de vérification : seul le document le porte, il ouvre le détail public.
ALTER TABLE certificates ADD COLUMN verification_suffix TEXT NOT NULL
  CONSTRAINT certificates_verification_suffix_check CHECK (verification_suffix ~ '^[A-Z0-9]{6}$');

-- L'attestation d'assiduité mentionne un volume suivi au dixième d'heure : 45 minutes font 0,8 heure.
ALTER TABLE certificates ALTER COLUMN hours_followed TYPE NUMERIC(5,1);

COMMENT ON COLUMN exam_sessions.duration_minutes IS 'Durée prévue de l’épreuve, en minutes.';
COMMENT ON COLUMN exam_registrations.convocation_number IS 'Numéro de la convocation remise au candidat.';
COMMENT ON COLUMN certificates.verification_suffix IS 'Secret du code de vérification imprimé sur le document.';
COMMENT ON COLUMN certificates.hours_followed IS 'Volume horaire suivi, au dixième d’heure (attestation d’assiduité).';
