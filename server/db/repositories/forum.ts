import type { Role } from '../../../shared/roles.ts';
import type { Db } from '../client.ts';

/** Colonnes d'un auteur de message, telles que les jointures les apportent. */
export interface ForumAuthorRow {
  author_id: number;
  author_first_name: string;
  author_last_name: string;
  author_role: Role;
  author_title: string;
  author_anonymized_at: Date | null;
}

const AUTHOR_COLUMNS = `a.id AS author_id, a.first_name AS author_first_name, a.last_name AS author_last_name,
  a.role AS author_role, a.teacher_title AS author_title, a.anonymized_at AS author_anonymized_at`;

/**
 * Réponses visibles d'un message : celles qui le citent, et — s'il ouvre la discussion — tout
 * autre message visible de celle-ci. Un auteur ne retire pas un message qui a suscité des réponses.
 */
const REPLY_COUNT = `(SELECT COUNT(*)::int FROM forum_posts r
  WHERE r.deleted_at IS NULL AND r.id <> p.id AND r.thread_id = p.thread_id
    AND (r.parent_id = p.id OR p.id = (SELECT MIN(f.id) FROM forum_posts f WHERE f.thread_id = p.thread_id)))`;

export interface ForumThreadRow {
  id: number;
  program_id: number;
  author_id: number;
  title: string;
  is_pinned: boolean;
  is_locked: boolean;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export type ForumThreadListRow = ForumThreadRow & ForumAuthorRow & { last_message_at: Date | null; post_count: number };

/** Ce qu'on retient d'un message, indépendamment de son auteur. */
export interface ForumPostBasicRow {
  id: number;
  thread_id: number;
  author_id: number;
  parent_id: number | null;
  body: string;
  edited_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
  reply_count: number;
}

export type ForumPostListRow = ForumPostBasicRow & ForumAuthorRow;

export type ForumPostRow = ForumPostBasicRow &
  ForumAuthorRow & {
    deleted_by: number | null;
    program_id: number;
    thread_deleted_at: Date | null;
  };

export function forumStats(db: Db, programId: number): Promise<{ threadCount: number; postCount: number }> {
  return db
    .one<{ threads: number; posts: number }>(
      `SELECT (SELECT COUNT(*)::int FROM forum_threads t WHERE t.program_id = $1 AND t.deleted_at IS NULL) AS threads,
              (SELECT COUNT(*)::int FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id
                WHERE t.program_id = $1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL) AS posts`,
      [programId],
    )
    .then((row) => ({ threadCount: row?.threads ?? 0, postCount: row?.posts ?? 0 }));
}

/** Discussions d'une formation : épinglées d'abord, puis de la plus récemment alimentée à la plus ancienne. */
export function listThreads(db: Db, programId: number, limit: number, offset: number): Promise<ForumThreadListRow[]> {
  return db.many<ForumThreadListRow>(
    `SELECT t.id, t.program_id, t.author_id, t.title, t.is_pinned, t.is_locked, t.deleted_at, t.created_at,
            t.updated_at, ${AUTHOR_COLUMNS},
            (SELECT MAX(p.created_at) FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL) AS last_message_at,
            (SELECT COUNT(*)::int FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL) AS post_count
     FROM forum_threads t JOIN users a ON a.id = t.author_id
     WHERE t.program_id = $1 AND t.deleted_at IS NULL
     ORDER BY t.is_pinned DESC,
              COALESCE((SELECT MAX(p.created_at) FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL),
                       t.created_at) DESC,
              t.id DESC
     LIMIT $2 OFFSET $3`,
    [programId, limit, offset],
  );
}

export function countThreads(db: Db, programId: number): Promise<number> {
  return db
    .one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM forum_threads WHERE program_id = $1 AND deleted_at IS NULL',
      [programId],
    )
    .then((row) => row?.count ?? 0);
}

export function findThread(db: Db, id: number): Promise<ForumThreadRow | null> {
  return db.one<ForumThreadRow>('SELECT * FROM forum_threads WHERE id = $1', [id]);
}

/** Messages d'une discussion, du plus ancien au plus récent, avec leur auteur. */
export function listPosts(db: Db, threadId: number, limit: number, offset: number): Promise<ForumPostListRow[]> {
  return db.many<ForumPostListRow>(
    `SELECT p.id, p.thread_id, p.author_id, p.parent_id, p.body, p.edited_at, p.deleted_at, p.created_at,
            ${REPLY_COUNT} AS reply_count, ${AUTHOR_COLUMNS}
     FROM forum_posts p JOIN users a ON a.id = p.author_id
     WHERE p.thread_id = $1
     ORDER BY p.created_at ASC, p.id ASC
     LIMIT $2 OFFSET $3`,
    [threadId, limit, offset],
  );
}

export function countPosts(db: Db, threadId: number): Promise<number> {
  return db
    .one<{ count: number }>('SELECT COUNT(*)::int AS count FROM forum_posts WHERE thread_id = $1', [threadId])
    .then((row) => row?.count ?? 0);
}

/** Un message avec son auteur et l'état de sa discussion. */
export function findPost(db: Db, id: number): Promise<ForumPostRow | null> {
  return db.one<ForumPostRow>(
    `SELECT p.id, p.thread_id, p.author_id, p.parent_id, p.body, p.edited_at, p.deleted_at, p.deleted_by, p.created_at,
            ${REPLY_COUNT} AS reply_count, ${AUTHOR_COLUMNS}, t.program_id, t.deleted_at AS thread_deleted_at
     FROM forum_posts p
     JOIN forum_threads t ON t.id = p.thread_id
     JOIN users a ON a.id = p.author_id
     WHERE p.id = $1`,
    [id],
  );
}

/** Enseignants rattachés à une formation : leurs messages portent la mention de l'équipe. */
export async function programStaffIds(db: Db, programId: number): Promise<Set<number>> {
  const rows = await db.many<{ id: number }>(
    `SELECT u.id FROM users u
     WHERE u.role IN ('admin', 'pedagogical_lead')
        OR u.id IN (SELECT pt.user_id FROM program_teachers pt WHERE pt.program_id = $1)`,
    [programId],
  );
  return new Set(rows.map((row) => row.id));
}
