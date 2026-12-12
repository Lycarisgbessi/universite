-- 0001_init.sql — schéma initial de la plateforme Université Valmont.
-- Toutes les sommes sont en francs guinéens (GNF). Les identifiants exposés à l'extérieur
-- (reçus, factures, certificats) viennent de compteurs ou de tirages aléatoires à haute entropie.

-- ---------------------------------------------------------------------------
-- Comptes, consentements, codes, sessions, limitation de débit
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  first_name TEXT NOT NULL CHECK (char_length(first_name) BETWEEN 1 AND 80),
  last_name TEXT NOT NULL CHECK (char_length(last_name) BETWEEN 1 AND 80),
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student'
    CHECK (role IN ('student', 'auditor', 'teacher', 'pedagogical_lead', 'finance', 'admin')),
  academic_status TEXT NOT NULL DEFAULT 'prospect'
    CHECK (academic_status IN ('prospect', 'candidat', 'etudiant_admis', 'auditeur', 'diplome')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  deactivation_reason TEXT,
  anonymized_at TIMESTAMPTZ,
  teacher_title TEXT NOT NULL DEFAULT '',
  teacher_bio TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_unique_idx ON users (lower(email));
CREATE INDEX users_role_idx ON users (role);
CREATE INDEX users_created_idx ON users (created_at DESC);

CREATE TABLE consents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_key TEXT NOT NULL,
  version TEXT NOT NULL,
  granted BOOLEAN NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX consents_user_idx ON consents (user_id, consent_key, created_at DESC);

CREATE TABLE otp_codes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login_2fa', 'password_reset')),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  pending_profile_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_active_idx ON otp_codes (user_id, purpose, id DESC) WHERE used_at IS NULL;
CREATE INDEX otp_codes_recent_idx ON otp_codes (user_id, purpose, created_at DESC);
CREATE INDEX otp_codes_expiry_idx ON otp_codes (expires_at);

CREATE TABLE sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  device_label TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  user_agent TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT
);
CREATE INDEX sessions_user_active_idx ON sessions (user_id, last_active_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expiry_idx ON sessions (expires_at) WHERE revoked_at IS NULL;

-- Compteurs persistants de limitation de débit (par compte, par adresse e-mail), partagés entre instances.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits (reset_at);

-- ---------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------
CREATE TABLE media_assets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind TEXT NOT NULL CHECK (
    kind IN ('video', 'document', 'image', 'scorm', 'admission_document', 'transfer_proof', 'attendance_capture', 'pdf')
  ),
  owner_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  encryption_iv TEXT,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  error TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX media_assets_kind_status_idx ON media_assets (kind, status);
CREATE INDEX media_assets_owner_idx ON media_assets (owner_id);

CREATE TABLE programs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('cursus', 'ponctuelle')),
  domain TEXT NOT NULL,
  level TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'hybride' CHECK (format IN ('presentiel', 'en_ligne', 'hybride')),
  format_label TEXT NOT NULL,
  duration_label TEXT NOT NULL,
  total_hours INTEGER NOT NULL CHECK (total_hours > 0),
  price_gnf INTEGER NOT NULL CHECK (price_gnf >= 0),
  application_fee_gnf INTEGER NOT NULL DEFAULT 0 CHECK (application_fee_gnf >= 0),
  registration_fee_gnf INTEGER NOT NULL DEFAULT 0 CHECK (registration_fee_gnf >= 0),
  audit_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  audit_days INTEGER NOT NULL DEFAULT 14 CHECK (audit_days BETWEEN 1 AND 90),
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  image_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  summary TEXT NOT NULL DEFAULT '',
  objectives_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  semesters_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  internships_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  practicals_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  prerequisites TEXT NOT NULL DEFAULT '',
  schedule_label TEXT NOT NULL DEFAULT '',
  min_attendance_percent INTEGER NOT NULL DEFAULT 75 CHECK (min_attendance_percent BETWEEN 0 AND 100),
  -- Texte de recherche : titre, domaine et résumé sans accents ni majuscules (recherche insensible aux accents).
  search_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX programs_published_idx ON programs (type, id) WHERE is_published;

CREATE TABLE program_teachers (
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_main BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  teaching_role TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (program_id, user_id)
);
CREATE INDEX program_teachers_user_idx ON program_teachers (user_id);

CREATE TABLE cohorts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  start_date DATE NOT NULL,
  application_deadline DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cohorts_program_idx ON cohorts (program_id, start_date);

CREATE TABLE modules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sequential_unlock BOOLEAN NOT NULL DEFAULT TRUE,
  scorm_package_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX modules_program_idx ON modules (program_id, order_index);

CREATE TABLE lessons (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  module_id BIGINT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'document', 'webinar', 'quiz', 'text', 'link')),
  duration_minutes INTEGER NOT NULL DEFAULT 15 CHECK (duration_minutes > 0),
  audit_accessible BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  content_body TEXT NOT NULL DEFAULT '',
  document_title TEXT,
  document_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  video_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  external_url TEXT,
  webinar_date TEXT,
  quiz_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lessons_module_idx ON lessons (module_id, order_index);
CREATE INDEX lessons_video_idx ON lessons (video_media_id) WHERE video_media_id IS NOT NULL;
CREATE INDEX lessons_document_idx ON lessons (document_media_id) WHERE document_media_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Admissions et inscriptions
-- ---------------------------------------------------------------------------
CREATE TABLE admissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'incomplete', 'validated', 'rejected')),
  motivation_note TEXT NOT NULL,
  reviewer_comment TEXT,
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  application_fee_paid BOOLEAN NOT NULL DEFAULT FALSE,
  registration_fee_paid BOOLEAN NOT NULL DEFAULT FALSE,
  decision_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Un seul dossier ouvert par utilisateur et par cursus ; un nouveau dossier reste possible après un refus.
CREATE UNIQUE INDEX admissions_open_unique_idx
  ON admissions (user_id, program_id) WHERE status IN ('pending', 'incomplete', 'validated');
CREATE INDEX admissions_status_idx ON admissions (status, created_at DESC);

CREATE TABLE admission_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admission_id BIGINT NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('diplome', 'releves', 'identite', 'autre')),
  media_id BIGINT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'valid', 'rejected')),
  review_comment TEXT,
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admission_documents_admission_idx ON admission_documents (admission_id);

CREATE TABLE enrollments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  track TEXT NOT NULL CHECK (track IN ('audit', 'certified')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'blocked_payment', 'completed', 'archived')),
  payment_plan TEXT NOT NULL DEFAULT 'full' CHECK (payment_plan IN ('full', 'installments')),
  audit_started_at TIMESTAMPTZ,
  audit_expires_at TIMESTAMPTZ,
  audit_reminder_stage INTEGER NOT NULL DEFAULT 0,
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  watched_seconds INTEGER NOT NULL DEFAULT 0,
  verified_seconds INTEGER NOT NULL DEFAULT 0,
  blocked_reason TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, program_id)
);
CREATE INDEX enrollments_program_idx ON enrollments (program_id, status);
CREATE INDEX enrollments_audit_expiry_idx ON enrollments (audit_expires_at) WHERE track = 'audit';

CREATE TABLE lesson_completions (
  enrollment_id BIGINT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  lesson_id BIGINT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  watched_seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (enrollment_id, lesson_id)
);
CREATE INDEX lesson_completions_lesson_idx ON lesson_completions (lesson_id);

-- ---------------------------------------------------------------------------
-- Paiements, factures, échéanciers
-- ---------------------------------------------------------------------------
CREATE TABLE document_counters (
  kind TEXT NOT NULL,
  year INTEGER NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, year)
);

CREATE TABLE invoices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  total_amount_gnf INTEGER NOT NULL CHECK (total_amount_gnf >= 0),
  paid_amount_gnf INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount_gnf >= 0),
  status TEXT NOT NULL DEFAULT 'outstanding' CHECK (status IN ('outstanding', 'paid', 'cancelled', 'refunded')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at TIMESTAMPTZ,
  -- PDF de la facture, chiffré au repos (régénéré à la demande s'il manque).
  pdf_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL
);
CREATE INDEX invoices_user_idx ON invoices (user_id, issued_at DESC);
CREATE INDEX invoices_status_idx ON invoices (status) WHERE status = 'outstanding';

CREATE TABLE payment_orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL
    CHECK (purpose IN ('application_fee', 'registration_fee', 'tuition', 'ponctuelle', 'installment')),
  enrollment_id BIGINT REFERENCES enrollments(id) ON DELETE SET NULL,
  installment_id BIGINT,
  invoice_id BIGINT REFERENCES invoices(id) ON DELETE RESTRICT,
  method TEXT NOT NULL,
  amount_gnf INTEGER NOT NULL CHECK (amount_gnf > 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'awaiting_transfer', 'paid', 'failed', 'cancelled', 'expired', 'refunded')),
  provider TEXT NOT NULL,
  provider_ref TEXT,
  provider_session_url TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  status_checked_at TIMESTAMPTZ,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_orders_provider_ref_idx ON payment_orders (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX payment_orders_user_idx ON payment_orders (user_id, created_at DESC);
CREATE INDEX payment_orders_open_idx ON payment_orders (status) WHERE status IN ('pending', 'processing', 'awaiting_transfer');

CREATE TABLE payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL UNIQUE REFERENCES payment_orders(id) ON DELETE RESTRICT,
  invoice_id BIGINT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  enrollment_id BIGINT REFERENCES enrollments(id) ON DELETE SET NULL,
  receipt_number TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL,
  method TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_txn_id TEXT,
  amount_gnf INTEGER NOT NULL CHECK (amount_gnf > 0),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded', 'partially_refunded')),
  payer_account TEXT NOT NULL DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  -- PDF du reçu, chiffré au repos (régénéré à la demande s'il manque).
  receipt_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_provider_txn_idx ON payments (provider, provider_txn_id) WHERE provider_txn_id IS NOT NULL;
CREATE INDEX payments_user_idx ON payments (user_id, received_at DESC);
CREATE INDEX payments_received_idx ON payments (received_at DESC);

CREATE TABLE installments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enrollment_id BIGINT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  invoice_id BIGINT REFERENCES invoices(id) ON DELETE SET NULL,
  installment_index INTEGER NOT NULL,
  label TEXT NOT NULL,
  amount_gnf INTEGER NOT NULL CHECK (amount_gnf >= 0),
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled')),
  reminder_stage INTEGER NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ,
  payment_id BIGINT REFERENCES payments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, installment_index)
);
CREATE INDEX installments_pending_idx ON installments (due_at) WHERE status = 'pending';
ALTER TABLE payment_orders
  ADD CONSTRAINT payment_orders_installment_fk FOREIGN KEY (installment_id) REFERENCES installments(id) ON DELETE SET NULL;

CREATE TABLE transfer_proofs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES payment_orders(id) ON DELETE CASCADE,
  media_id BIGINT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  review_comment TEXT,
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transfer_proofs_pending_idx ON transfer_proofs (order_id) WHERE status = 'pending';

CREATE TABLE refunds (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id BIGINT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  amount_gnf INTEGER NOT NULL CHECK (amount_gnf > 0),
  reason TEXT NOT NULL,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- État du prestataire simulé (mode test uniquement).
CREATE TABLE sandbox_payments (
  ref TEXT PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES payment_orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'expired')),
  amount_gnf INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Assiduité
-- ---------------------------------------------------------------------------
CREATE TABLE attendance_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  lesson_id BIGINT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  login_session_id BIGINT REFERENCES sessions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'valid', 'flagged', 'invalid')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  watched_seconds INTEGER NOT NULL DEFAULT 0,
  verified_seconds INTEGER NOT NULL DEFAULT 0,
  heartbeats_total INTEGER NOT NULL DEFAULT 0,
  heartbeats_face_ok INTEGER NOT NULL DEFAULT 0,
  challenges_total INTEGER NOT NULL DEFAULT 0,
  challenges_failed INTEGER NOT NULL DEFAULT 0,
  tab_switches INTEGER NOT NULL DEFAULT 0,
  inactivity_events INTEGER NOT NULL DEFAULT 0,
  initial_check_passed BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX attendance_sessions_user_idx ON attendance_sessions (user_id, program_id);
CREATE INDEX attendance_sessions_lesson_idx ON attendance_sessions (lesson_id);
CREATE INDEX attendance_sessions_open_idx ON attendance_sessions (last_heartbeat_at) WHERE status = 'in_progress';

CREATE TABLE attendance_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attendance_session_id BIGINT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX attendance_events_session_idx ON attendance_events (attendance_session_id, at);

CREATE TABLE attendance_challenges (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attendance_session_id BIGINT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deadline_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ,
  passed BOOLEAN,
  liveness_score NUMERIC(6,4),
  capture_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL
);
CREATE INDEX attendance_challenges_session_idx ON attendance_challenges (attendance_session_id);
CREATE INDEX attendance_challenges_pending_idx ON attendance_challenges (deadline_at) WHERE responded_at IS NULL;

CREATE TABLE quiz_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enrollment_id BIGINT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  lesson_id BIGINT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  score_percent INTEGER NOT NULL CHECK (score_percent BETWEEN 0 AND 100),
  answers_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX quiz_attempts_lesson_user_idx ON quiz_attempts (lesson_id, user_id);

-- ---------------------------------------------------------------------------
-- Examens et certificats
-- ---------------------------------------------------------------------------
CREATE TABLE exam_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  session_at TIMESTAMPTZ NOT NULL,
  location_campus TEXT NOT NULL,
  room_number TEXT NOT NULL DEFAULT '',
  supervisor_name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 40 CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'ongoing', 'completed', 'cancelled')),
  results_published_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX exam_sessions_program_idx ON exam_sessions (program_id, session_at);
CREATE INDEX exam_sessions_upcoming_idx ON exam_sessions (session_at) WHERE status = 'scheduled';

CREATE TABLE certificates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  certificate_number TEXT NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('diplome', 'certificat', 'attestation_assiduite')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  mention TEXT,
  final_score NUMERIC(4,2),
  total_hours INTEGER NOT NULL,
  attendance_rate INTEGER NOT NULL,
  hours_followed INTEGER,
  payload_json JSONB NOT NULL,
  signature TEXT NOT NULL,
  pdf_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'revoked')),
  revocation_reason TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, program_id, doc_type)
);
CREATE INDEX certificates_user_idx ON certificates (user_id, issued_at DESC);

CREATE TABLE exam_registrations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  exam_session_id BIGINT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'registered'
    CHECK (status IN ('registered', 'absent', 'graded', 'validated', 'cancelled')),
  reminder_stage INTEGER NOT NULL DEFAULT 0,
  summoned_at TIMESTAMPTZ,
  attendance_signed BOOLEAN NOT NULL DEFAULT FALSE,
  signed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  score_over_20 NUMERIC(4,2) CHECK (score_over_20 IS NULL OR (score_over_20 >= 0 AND score_over_20 <= 20)),
  graded_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  graded_at TIMESTAMPTZ,
  teacher_comment TEXT NOT NULL DEFAULT '',
  admin_validated_at TIMESTAMPTZ,
  admin_validated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  certificate_id BIGINT REFERENCES certificates(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_session_id, user_id)
);
CREATE INDEX exam_registrations_user_idx ON exam_registrations (user_id);
CREATE INDEX exam_registrations_summon_idx ON exam_registrations (id) WHERE reminder_stage = 0 AND status = 'registered';

-- ---------------------------------------------------------------------------
-- Forum, messagerie, webinaires, SCORM
-- ---------------------------------------------------------------------------
CREATE TABLE forum_threads (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  author_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX forum_threads_program_idx ON forum_threads (program_id, is_pinned DESC, created_at DESC);

CREATE TABLE forum_posts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id BIGINT NOT NULL REFERENCES forum_threads(id) ON DELETE CASCADE,
  author_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id BIGINT REFERENCES forum_posts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  deleted_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX forum_posts_thread_idx ON forum_posts (thread_id, created_at);

CREATE TABLE conversations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (program_id, student_id)
);

CREATE TABLE messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);

CREATE TABLE webinars (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  module_id BIGINT REFERENCES modules(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
  join_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed', 'cancelled')),
  reminder_stage INTEGER NOT NULL DEFAULT 0,
  recording_media_id BIGINT REFERENCES media_assets(id) ON DELETE SET NULL,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX webinars_program_idx ON webinars (program_id, starts_at);

CREATE TABLE scorm_packages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id BIGINT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  module_id BIGINT REFERENCES modules(id) ON DELETE CASCADE,
  media_id BIGINT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  original_name TEXT NOT NULL,
  title TEXT NOT NULL,
  version TEXT NOT NULL CHECK (version IN ('1.2', '2004')),
  launch_url TEXT NOT NULL,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE modules
  ADD CONSTRAINT modules_scorm_fk FOREIGN KEY (scorm_package_id) REFERENCES scorm_packages(id) ON DELETE SET NULL;

CREATE TABLE scorm_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  package_id BIGINT NOT NULL REFERENCES scorm_packages(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enrollment_id BIGINT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  runtime_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'incomplete',
  score_percent NUMERIC(6,2),
  last_access_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (package_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Réglages, journaux, e-mails, tâches
-- ---------------------------------------------------------------------------
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Journal de sécurité : sans clé étrangère, pour survivre à l'anonymisation d'un compte.
CREATE TABLE security_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT,
  email TEXT,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  ip_address TEXT NOT NULL DEFAULT '',
  device_info TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX security_logs_created_idx ON security_logs (created_at DESC);
CREATE INDEX security_logs_user_idx ON security_logs (user_id, created_at DESC);
CREATE INDEX security_logs_event_idx ON security_logs (event_type, created_at DESC);

-- Journal des actions d'administration : en ajout seul, impossible à modifier ou effacer depuis l'application.
CREATE TABLE audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id BIGINT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs est un journal en ajout seul';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_mutation
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();

-- File d'envoi des e-mails. Les corps ne sont conservés que pour les modèles sans secret :
-- les e-mails contenant un code ne laissent aucune trace de ce code.
CREATE TABLE email_jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_email TEXT NOT NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  template_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  html_body TEXT,
  text_body TEXT,
  params_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled', 'bounced', 'suppressed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Date de réservation du message par un worker ; un envoi resté « sending » trop longtemps est remis en file.
  claimed_at TIMESTAMPTZ,
  provider_id TEXT,
  error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_jobs_pending_idx ON email_jobs (next_attempt_at) WHERE status = 'queued';
CREATE INDEX email_jobs_created_idx ON email_jobs (created_at DESC);

CREATE TABLE email_suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'dead')),
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);
CREATE INDEX jobs_due_idx ON jobs (run_at) WHERE status = 'queued';
CREATE INDEX jobs_lease_idx ON jobs (locked_at) WHERE status = 'running';

CREATE TABLE recurring_runs (
  kind TEXT PRIMARY KEY,
  last_run_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhook_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT '',
  payload_json JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
