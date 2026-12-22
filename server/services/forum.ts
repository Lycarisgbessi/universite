import { hasPermission } from '../../shared/permissions.ts';
import type {
  ForumAuthorDto,
  ForumPageDto,
  ForumPostDto,
  ForumThreadDto,
  ForumThreadPageDto,
} from '../../shared/api/forum.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import type { Db } from '../db/client.ts';
import * as forum from '../db/repositories/forum.ts';
import type {
  ForumAuthorRow,
  ForumPostBasicRow,
  ForumPostRow,
  ForumThreadListRow,
  ForumThreadRow,
} from '../db/repositories/forum.ts';
import { insertRow } from '../db/query-builder.ts';
import { badRequest, forbidden, locked, notFound, tooManyRequests } from '../errors.ts';
import { displayName } from '../lib/serializers.ts';
import type { ProgramRow } from '../lib/serializers.ts';
import { logAudit } from './audit-log.ts';
import { resolveRoomAccess } from './room.ts';
import type { RoomViewer } from './room.ts';

/**
 * Forum d'une formation : inscrits et équipe pédagogique y échangent. Les messages sont du
 * texte brut ; la modération (épingler, fermer, supprimer) est réservée à l'équipe.
 */

/** Délai pendant lequel l'auteur peut modifier son message. */
export const FORUM_EDIT_WINDOW_MS = 15 * 60_000;
const WRITES_PER_MINUTE = 5;
const THREADS_PER_DAY = 5;
const DELETED_BODY = '[Message supprimé]';

export interface ForumAccess {
  canPost: boolean;
  canModerate: boolean;
}

export interface Page {
  page: number;
  limit: number;
}

/**
 * Participe au forum toute personne qui a accès au cours (même règle que la salle de cours) ;
 * seuls les membres de l'équipe qui en ont le droit modèrent.
 */
export async function resolveForumAccess(db: Db, user: RoomViewer, program: ProgramRow): Promise<ForumAccess> {
  const access = await resolveRoomAccess(db, user, program);
  return { canPost: true, canModerate: access.viewer === 'staff' && hasPermission(user.role, 'forum:moderate') };
}

function toAuthor(row: ForumAuthorRow, staff: ReadonlySet<number>): ForumAuthorDto {
  return {
    id: row.author_id,
    name: displayName({
      first_name: row.author_first_name,
      last_name: row.author_last_name,
      anonymized_at: row.author_anonymized_at,
    }),
    role: row.author_role,
    isStaff: staff.has(row.author_id) && !row.author_anonymized_at,
  };
}

function toThread(row: ForumThreadListRow, staff: ReadonlySet<number>, userId: number): ForumThreadDto {
  return {
    id: row.id,
    title: row.title,
    isPinned: row.is_pinned,
    isLocked: row.is_locked,
    author: toAuthor(row, staff),
    createdAt: row.created_at.toISOString(),
    lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
    postCount: row.post_count,
    isMine: row.author_id === userId,
  };
}

interface PostOptions {
  userId: number;
  canModerate: boolean;
  staff: ReadonlySet<number>;
  now: number;
}

/** Un message supprimé ne révèle plus ni son texte ni son auteur. */
function toPost(row: ForumPostBasicRow, author: ForumAuthorRow, options: PostOptions): ForumPostDto {
  const deleted = row.deleted_at !== null;
  const isMine = !deleted && row.author_id === options.userId;
  return {
    id: row.id,
    threadId: row.thread_id,
    parentId: row.parent_id,
    author: deleted ? null : toAuthor(author, options.staff),
    body: deleted ? DELETED_BODY : row.body,
    createdAt: row.created_at.toISOString(),
    editedAt: row.edited_at ? row.edited_at.toISOString() : null,
    deleted,
    isMine,
    canEdit: isMine && options.now - row.created_at.getTime() < FORUM_EDIT_WINDOW_MS,
    canDelete: !deleted && (options.canModerate || (isMine && row.reply_count === 0)),
  };
}

async function authorRow(db: Db, userId: number): Promise<ForumAuthorRow> {
  const row = await db.one<ForumAuthorRow>(
    `SELECT id AS author_id, first_name AS author_first_name, last_name AS author_last_name, role AS author_role,
            teacher_title AS author_title, anonymized_at AS author_anonymized_at
     FROM users WHERE id = $1`,
    [userId],
  );
  if (!row) throw notFound('Compte introuvable.');
  return row;
}

/**
 * Heure de la base de données : c'est elle qui a daté les publications, donc la seule horloge
 * qui compte pour le délai de modification (le serveur applicatif peut être en avance ou en retard).
 */
async function dbNow(db: Db): Promise<number> {
  const row = await db.one<{ now: Date }>('SELECT now() AS now');
  return row?.now.getTime() ?? Date.now();
}

async function threadActivity(db: Db, threadId: number): Promise<{ last_message_at: Date | null; post_count: number }> {
  const row = await db.one<{ last_message_at: Date | null; post_count: number }>(
    `SELECT MAX(created_at) AS last_message_at, COUNT(*)::int AS post_count
     FROM forum_posts WHERE thread_id = $1 AND deleted_at IS NULL`,
    [threadId],
  );
  return row ?? { last_message_at: null, post_count: 0 };
}

/** Un même compte ne peut ni inonder le forum ni multiplier les discussions. */
async function guardAgainstFlooding(db: Db, userId: number, openingThread: boolean): Promise<void> {
  const writes = await consumeRateLimit(db, `forum-write:${userId}`, WRITES_PER_MINUTE, 60_000);
  if (!writes.allowed) {
    throw tooManyRequests(
      'Vous publiez très vite : patientez un instant avant de continuer.',
      writes.retryAfterSeconds,
    );
  }
  if (!openingThread) return;
  const threads = await consumeRateLimit(db, `forum-thread:${userId}`, THREADS_PER_DAY, 24 * 60 * 60_000);
  if (!threads.allowed) {
    throw tooManyRequests(
      'Vous avez ouvert plusieurs discussions aujourd’hui : réessayez demain.',
      threads.retryAfterSeconds,
    );
  }
}

export async function listThreads(db: Db, user: RoomViewer, program: ProgramRow, page: Page): Promise<ForumPageDto> {
  const access = await resolveForumAccess(db, user, program);
  const [rows, total, staff] = await Promise.all([
    forum.listThreads(db, program.id, page.limit, (page.page - 1) * page.limit),
    forum.countThreads(db, program.id),
    forum.programStaffIds(db, program.id),
  ]);
  return {
    threads: rows.map((row) => toThread(row, staff, user.id)),
    total,
    page: page.page,
    limit: page.limit,
    canPost: access.canPost,
    canModerate: access.canModerate,
  };
}

/** Ouvre une discussion : son premier message est publié dans le même acte. */
export async function createThread(
  db: Db,
  user: RoomViewer,
  program: ProgramRow,
  input: { title: string; body: string },
): Promise<{ thread: ForumThreadDto; post: ForumPostDto }> {
  const access = await resolveForumAccess(db, user, program);
  await guardAgainstFlooding(db, user.id, true);

  const created = await db.tx(async (tx) => {
    const thread = await insertRow<ForumThreadRow>(tx, 'forum_threads', {
      program_id: program.id,
      author_id: user.id,
      title: input.title,
    });
    const post = await insertRow<ForumPostBasicRow>(tx, 'forum_posts', {
      thread_id: thread.id,
      author_id: user.id,
      body: input.body,
    });
    return { thread, postId: post.id, createdAt: post.created_at };
  });

  const [staff, author, now] = await Promise.all([
    forum.programStaffIds(db, program.id),
    authorRow(db, user.id),
    dbNow(db),
  ]);
  const options: PostOptions = { userId: user.id, canModerate: access.canModerate, staff, now };
  const firstPost: ForumPostBasicRow = {
    id: created.postId,
    thread_id: created.thread.id,
    author_id: user.id,
    parent_id: null,
    body: input.body,
    created_at: created.createdAt,
    edited_at: null,
    deleted_at: null,
    reply_count: 0,
  };
  return {
    thread: toThread(
      {
        ...created.thread,
        ...author,
        last_message_at: created.createdAt,
        post_count: 1,
      },
      staff,
      user.id,
    ),
    post: toPost(firstPost, author, options),
  };
}

export async function getThread(
  db: Db,
  user: RoomViewer,
  program: ProgramRow,
  thread: ForumThreadRow,
  page: Page,
): Promise<ForumThreadPageDto> {
  if (thread.deleted_at) throw notFound('Discussion introuvable.');
  const access = await resolveForumAccess(db, user, program);
  const [rows, total, staff, author, activity, now] = await Promise.all([
    forum.listPosts(db, thread.id, page.limit, (page.page - 1) * page.limit),
    forum.countPosts(db, thread.id),
    forum.programStaffIds(db, program.id),
    authorRow(db, thread.author_id),
    threadActivity(db, thread.id),
    dbNow(db),
  ]);
  const options: PostOptions = { userId: user.id, canModerate: access.canModerate, staff, now };
  return {
    thread: toThread({ ...thread, ...author, ...activity }, staff, user.id),
    posts: rows.map((row) => toPost(row, row, options)),
    total,
    page: page.page,
    limit: page.limit,
    canPost: access.canPost,
    canModerate: access.canModerate,
  };
}

/** Répond dans une discussion ; une discussion fermée n'accepte plus de réponse, sauf de la modération. */
export async function createPost(
  db: Db,
  user: RoomViewer,
  program: ProgramRow,
  thread: ForumThreadRow,
  input: { body: string; parentId?: number },
): Promise<ForumPostDto> {
  const access = await resolveForumAccess(db, user, program);
  await guardAgainstFlooding(db, user.id, false);
  if (input.parentId) {
    const parent = await db.one<{ thread_id: number; deleted_at: Date | null }>(
      'SELECT thread_id, deleted_at FROM forum_posts WHERE id = $1',
      [input.parentId],
    );
    if (!parent || parent.thread_id !== thread.id || parent.deleted_at) {
      throw badRequest('Le message auquel vous répondez est introuvable.');
    }
  }

  const created = await db.tx(async (tx) => {
    // Les écritures d'une même discussion sont traitées l'une après l'autre.
    const current = await tx.one<ForumThreadRow>('SELECT * FROM forum_threads WHERE id = $1 FOR UPDATE', [thread.id]);
    if (!current || current.deleted_at) throw notFound('Discussion introuvable.');
    if (current.is_locked && !access.canModerate) {
      throw locked('Cette discussion est fermée : vous ne pouvez plus y répondre.');
    }
    const inserted = await insertRow<Omit<ForumPostBasicRow, 'reply_count'>>(tx, 'forum_posts', {
      thread_id: thread.id,
      author_id: user.id,
      parent_id: input.parentId ?? null,
      body: input.body,
    });
    // Tout juste publié, le message n'a reçu aucune réponse.
    const post: ForumPostBasicRow = { ...inserted, reply_count: 0 };
    await tx.execute('UPDATE forum_threads SET updated_at = now() WHERE id = $1', [thread.id]);
    return post;
  });

  const [staff, author, now] = await Promise.all([
    forum.programStaffIds(db, program.id),
    authorRow(db, user.id),
    dbNow(db),
  ]);
  return toPost(created, author, {
    userId: user.id,
    canModerate: access.canModerate,
    staff,
    now,
  });
}

/** Modifie son propre message, dans le quart d'heure qui suit sa publication. */
export async function editPost(
  db: Db,
  user: RoomViewer,
  post: ForumPostRow,
  input: { body: string },
): Promise<ForumPostDto> {
  if (post.thread_deleted_at || post.deleted_at) throw notFound('Message introuvable.');
  if (post.author_id !== user.id) throw forbidden('Seul l’auteur peut modifier son message.');

  // Le délai est apprécié par l'horloge de la base, au moment même de l'écriture.
  const changed = await db.one<{ id: number }>(
    `UPDATE forum_posts SET body = $2, edited_at = now()
     WHERE id = $1 AND deleted_at IS NULL AND created_at > now() - ($3::bigint * interval '1 millisecond')
     RETURNING id`,
    [post.id, input.body, FORUM_EDIT_WINDOW_MS],
  );
  if (!changed) {
    const current = await forum.findPost(db, post.id);
    if (!current || current.deleted_at || current.thread_deleted_at) throw notFound('Message introuvable.');
    throw forbidden(
      `Un message se modifie dans les ${FORUM_EDIT_WINDOW_MS / 60_000} minutes qui suivent sa publication.`,
    );
  }
  const updated = await forum.findPost(db, post.id);
  if (!updated) throw notFound('Message introuvable.');
  const [staff, now] = await Promise.all([forum.programStaffIds(db, post.program_id), dbNow(db)]);
  return toPost(updated, updated, { userId: user.id, canModerate: false, staff, now });
}

/**
 * Retire un message. Son auteur peut retirer un message sans réponse ; la modération retire
 * n'importe quel message. Retirer le premier message d'une discussion retire la discussion.
 */
export async function deletePost(
  db: Db,
  user: RoomViewer & { ip?: string },
  program: ProgramRow,
  post: ForumPostRow,
): Promise<{ threadDeleted: boolean }> {
  const access = await resolveForumAccess(db, user, program);
  if (post.thread_deleted_at || post.deleted_at) throw notFound('Message introuvable.');
  const own = post.author_id === user.id;
  if (!access.canModerate && !(own && post.reply_count === 0)) {
    throw forbidden(
      own ? 'Ce message a reçu des réponses : il ne peut plus être retiré.' : 'Seul l’auteur peut retirer son message.',
    );
  }

  const result = await db.tx(async (tx) => {
    const thread = await tx.one<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM forum_threads WHERE id = $1 FOR UPDATE',
      [post.thread_id],
    );
    if (!thread || thread.deleted_at) throw notFound('Discussion introuvable.');
    const opening = await tx.one<{ id: number }>(
      'SELECT id FROM forum_posts WHERE thread_id = $1 ORDER BY id ASC LIMIT 1',
      [post.thread_id],
    );
    const threadDeleted = opening?.id === post.id;
    await tx.execute('UPDATE forum_posts SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [post.id, user.id]);
    if (threadDeleted) {
      await tx.execute('UPDATE forum_threads SET deleted_at = now() WHERE id = $1', [post.thread_id]);
    }
    return { threadDeleted };
  });

  if (access.canModerate && !own) {
    await logAudit(db, {
      actorId: user.id,
      action: result.threadDeleted ? 'forum_thread.deleted' : 'forum_post.deleted',
      targetType: 'forum_post',
      targetId: post.id,
      ip: user.ip ?? '',
    });
  }
  return result;
}

/** Épingle ou ferme une discussion (modération). */
export async function moderateThread(
  db: Db,
  user: RoomViewer & { ip?: string },
  program: ProgramRow,
  thread: ForumThreadRow,
  input: { pinned?: boolean; locked?: boolean },
): Promise<ForumThreadDto> {
  const access = await resolveForumAccess(db, user, program);
  if (!access.canModerate) throw forbidden();
  if (thread.deleted_at) throw notFound('Discussion introuvable.');
  const updated = await db.one<ForumThreadRow>(
    `UPDATE forum_threads
     SET is_pinned = COALESCE($2, is_pinned), is_locked = COALESCE($3, is_locked), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [thread.id, input.pinned ?? null, input.locked ?? null],
  );
  if (!updated) throw notFound('Discussion introuvable.');
  await logAudit(db, {
    actorId: user.id,
    action: 'forum_thread.moderated',
    targetType: 'forum_thread',
    targetId: thread.id,
    details: { pinned: input.pinned ?? null, locked: input.locked ?? null },
    ip: user.ip ?? '',
  });
  const [staff, author, activity] = await Promise.all([
    forum.programStaffIds(db, program.id),
    authorRow(db, thread.author_id),
    threadActivity(db, thread.id),
  ]);
  return toThread({ ...updated, ...author, ...activity }, staff, user.id);
}
