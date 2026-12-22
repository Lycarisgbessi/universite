import type { WebinarStatus } from '../../../shared/api/content.ts';
import type { Db } from '../client.ts';

/** Webinaires, packages SCORM et essais, conversations de la messagerie. */

export interface WebinarRow {
  id: number;
  program_id: number;
  module_id: number | null;
  title: string;
  description: string;
  starts_at: Date;
  duration_minutes: number;
  join_url: string;
  status: WebinarStatus;
  reminder_stage: number;
  recording_media_id: number | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
}

export function insertWebinar(db: Db, row: Record<string, unknown>): Promise<WebinarRow> {
  return db.one<WebinarRow>(
    `INSERT INTO webinars (program_id, module_id, title, description, starts_at, duration_minutes, join_url, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      row.program_id,
      row.module_id ?? null,
      row.title,
      row.description ?? '',
      row.starts_at,
      row.duration_minutes,
      row.join_url ?? '',
      row.created_by ?? null,
    ],
  ) as Promise<WebinarRow>;
}

export function findWebinar(db: Db, id: number): Promise<WebinarRow | null> {
  return db.one<WebinarRow>('SELECT * FROM webinars WHERE id = $1', [id]);
}

/** Verrouille un webinaire pour une transaction (état, enregistrement). */
export function lockWebinar(tx: Db, id: number): Promise<WebinarRow | null> {
  return tx.one<WebinarRow>('SELECT * FROM webinars WHERE id = $1 FOR UPDATE', [id]);
}

export function listWebinarsOfProgram(db: Db, programId: number): Promise<WebinarRow[]> {
  return db.many<WebinarRow>('SELECT * FROM webinars WHERE program_id = $1 ORDER BY starts_at ASC, id ASC', [
    programId,
  ]);
}

// ---------------------------------------------------------------------------
// SCORM
// ---------------------------------------------------------------------------

export interface ScormPackageRow {
  id: number;
  program_id: number;
  module_id: number | null;
  media_id: number;
  original_name: string;
  title: string;
  version: '1.2' | '2004';
  launch_url: string;
  items_json: unknown;
  uploaded_by: number | null;
  created_at: Date;
}

export function insertScormPackage(db: Db, row: Record<string, unknown>): Promise<ScormPackageRow> {
  return db.one<ScormPackageRow>(
    `INSERT INTO scorm_packages (program_id, media_id, original_name, title, version, launch_url, items_json, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) RETURNING *`,
    [
      row.program_id,
      row.media_id,
      row.original_name,
      row.title,
      row.version,
      row.launch_url,
      JSON.stringify(row.items_json ?? []),
      row.uploaded_by ?? null,
    ],
  ) as Promise<ScormPackageRow>;
}

export function findScormPackage(db: Db, id: number): Promise<ScormPackageRow | null> {
  return db.one<ScormPackageRow>('SELECT * FROM scorm_packages WHERE id = $1', [id]);
}

export function listScormPackagesOfProgram(db: Db, programId: number): Promise<ScormPackageRow[]> {
  return db.many<ScormPackageRow>(
    'SELECT * FROM scorm_packages WHERE program_id = $1 ORDER BY created_at DESC, id DESC',
    [programId],
  );
}

export function attachScormToModule(db: Db, moduleId: number, packageId: number | null): Promise<void> {
  void db.execute('UPDATE modules SET scorm_package_id = $2, updated_at = now() WHERE id = $1', [moduleId, packageId]);
  return Promise.resolve();
}

export interface ScormAttemptRow {
  id: number;
  package_id: number;
  user_id: number;
  enrollment_id: number;
  runtime_json: unknown;
  status: string;
  score_percent: number | null;
  last_access_at: Date;
  created_at: Date;
}

export function findScormAttempt(db: Db, packageId: number, userId: number): Promise<ScormAttemptRow | null> {
  return db.one<ScormAttemptRow>('SELECT * FROM scorm_attempts WHERE package_id = $1 AND user_id = $2', [
    packageId,
    userId,
  ]);
}

/** Verrouille l'essai d'un utilisateur : un seul écrivain à la fois sur son runtime. */
export function lockScormAttempt(tx: Db, packageId: number, userId: number): Promise<ScormAttemptRow | null> {
  return tx.one<ScormAttemptRow>('SELECT * FROM scorm_attempts WHERE package_id = $1 AND user_id = $2 FOR UPDATE', [
    packageId,
    userId,
  ]);
}

export function upsertScormAttempt(
  tx: Db,
  packageId: number,
  userId: number,
  enrollmentId: number,
): Promise<ScormAttemptRow> {
  return tx.one<ScormAttemptRow>(
    `INSERT INTO scorm_attempts (package_id, user_id, enrollment_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (package_id, user_id) DO UPDATE SET last_access_at = now()
     RETURNING *`,
    [packageId, userId, enrollmentId],
  ) as Promise<ScormAttemptRow>;
}

export function saveScormRuntime(
  tx: Db,
  packageId: number,
  userId: number,
  runtime: Record<string, string>,
  status: string,
  scorePercent: number | null,
): Promise<void> {
  void tx.execute(
    `UPDATE scorm_attempts SET runtime_json = $3::jsonb, status = $4, score_percent = $5, last_access_at = now()
     WHERE package_id = $1 AND user_id = $2`,
    [packageId, userId, JSON.stringify(runtime), status, scorePercent],
  );
  return Promise.resolve();
}

export interface ScormAttemptListRow extends ScormAttemptRow {
  student_first_name: string;
  student_last_name: string;
  student_anonymized_at: Date | null;
}

export function listScormAttempts(db: Db, packageId: number): Promise<ScormAttemptListRow[]> {
  return db.many<ScormAttemptListRow>(
    `SELECT a.*, u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at
     FROM scorm_attempts a JOIN users u ON u.id = a.user_id
     WHERE a.package_id = $1 ORDER BY a.last_access_at DESC, a.id DESC`,
    [packageId],
  );
}

// ---------------------------------------------------------------------------
// Messagerie
// ---------------------------------------------------------------------------

export interface ConversationRow {
  id: number;
  program_id: number;
  student_id: number;
  last_message_at: Date;
  created_at: Date;
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  sender_id: number;
  body: string;
  read_at: Date | null;
  created_at: Date;
}

export function findConversation(db: Db, programId: number, studentId: number): Promise<ConversationRow | null> {
  return db.one<ConversationRow>('SELECT * FROM conversations WHERE program_id = $1 AND student_id = $2', [
    programId,
    studentId,
  ]);
}

export function findConversationById(db: Db, id: number): Promise<ConversationRow | null> {
  return db.one<ConversationRow>('SELECT * FROM conversations WHERE id = $1', [id]);
}

export function insertConversation(db: Db, programId: number, studentId: number): Promise<ConversationRow> {
  return db.one<ConversationRow>('INSERT INTO conversations (program_id, student_id) VALUES ($1, $2) RETURNING *', [
    programId,
    studentId,
  ]) as Promise<ConversationRow>;
}

export function insertMessage(db: Db, conversationId: number, senderId: number, body: string): Promise<MessageRow> {
  return db.one<MessageRow>(`INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING *`, [
    conversationId,
    senderId,
    body,
  ]) as Promise<MessageRow>;
}

export function touchConversation(db: Db, conversationId: number): Promise<void> {
  void db.execute('UPDATE conversations SET last_message_at = now() WHERE id = $1', [conversationId]);
  return Promise.resolve();
}

/** Verrouille la conversation : deux messages simultanés arrivent dans un ordre total. */
export function lockConversation(tx: Db, id: number): Promise<ConversationRow | null> {
  return tx.one<ConversationRow>('SELECT * FROM conversations WHERE id = $1 FOR UPDATE', [id]);
}

export function listMessages(db: Db, conversationId: number, limit = 200): Promise<MessageRow[]> {
  return db.many<MessageRow>(
    `SELECT * FROM (
       SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2
     ) recent ORDER BY created_at ASC, id ASC`,
    [conversationId, limit],
  );
}

export function markConversationRead(db: Db, conversationId: number, readerId: number): Promise<number> {
  return db
    .execute(
      `UPDATE messages SET read_at = now()
     WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
      [conversationId, readerId],
    )
    .then((result) => result.rowCount ?? 0);
}

export interface ConversationListRow extends ConversationRow {
  program_title: string;
  program_code: string;
  student_first_name: string;
  student_last_name: string;
  student_anonymized_at: Date | null;
  student_email: string | null;
  unread_count: number;
}

/** Conversations d'un étudiant, avec le dernier échange de chacune. */
export function listConversationsOfStudent(db: Db, studentId: number): Promise<ConversationListRow[]> {
  return db.many<ConversationListRow>(
    `SELECT c.*, p.title AS program_title, p.code AS program_code,
            (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> $1 AND m.read_at IS NULL) AS unread_count,
            '' AS student_first_name, '' AS student_last_name, NULL::timestamptz AS student_anonymized_at, NULL::text AS student_email
     FROM conversations c JOIN programs p ON p.id = c.program_id
     WHERE c.student_id = $1
     ORDER BY c.last_message_at DESC, c.id DESC`,
    [studentId],
  );
}

/** Conversations d'une formation, pour l'équipe qui l'anime. */
export function listConversationsOfProgram(db: Db, programId: number): Promise<ConversationListRow[]> {
  return db.many<ConversationListRow>(
    `SELECT c.*, p.title AS program_title, p.code AS program_code,
            (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id = c.student_id AND m.read_at IS NULL) AS unread_count,
            u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at, u.email AS student_email
     FROM conversations c
     JOIN programs p ON p.id = c.program_id
     JOIN users u ON u.id = c.student_id
     WHERE c.program_id = $1
     ORDER BY c.last_message_at DESC, c.id DESC`,
    [programId],
  );
}
