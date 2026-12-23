-- Téléversements directs navigateur → stockage objet (Vercel Blob) :
-- clé de chiffrement par fichier sur les médias concernés, et enregistrements en
-- attente entre la délivrance du jeton d'envoi et la confirmation du navigateur.
ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS direct_key TEXT;

CREATE TABLE pending_uploads (
  pathname TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (
    kind IN ('video', 'document', 'image', 'scorm', 'admission_document', 'transfer_proof', 'attendance_capture', 'pdf')
  ),
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size_bytes BIGINT NOT NULL,
  content_type TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '',
  file_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pending_uploads_created_idx ON pending_uploads (created_at);
