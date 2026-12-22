import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ForumPageDto, ForumPostDto, ForumThreadDto, ForumThreadPageDto } from '../../shared/api/forum.ts';
import type { RoomDto } from '../../shared/api/lms.ts';
import { createProgram, createUser, enrollUser, sessionFor } from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

interface Board {
  programId: number;
  /** Adresse du forum et des discussions de la formation. */
  path: string;
  threads: string;
  student: TestClient;
  studentId: number;
  mate: TestClient;
  mateId: number;
  teacher: TestClient;
  teacherId: number;
}

/** Deux inscrits et l'enseignant de la formation. */
async function plantBoard(): Promise<Board> {
  const teacher = await createUser(server.db, {
    role: 'teacher',
    firstName: 'Awa',
    lastName: 'Diallo',
    teacherTitle: 'Dr',
  });
  const program = await createProgram(server.db, { teacherIds: [teacher.id] });
  const [student, mate] = [await createUser(server.db), await createUser(server.db)];
  for (const user of [student, mate]) await enrollUser(server.db, user.id, program.id);
  const path = `/api/lms/programs/${program.id}/forum`;
  return {
    programId: program.id,
    path,
    threads: `${path}/threads`,
    student: await sessionFor(server, student.id),
    studentId: student.id,
    mate: await sessionFor(server, mate.id),
    mateId: mate.id,
    teacher: await sessionFor(server, teacher.id),
    teacherId: teacher.id,
  };
}

const threadPath = (threadId: number): string => `/api/lms/forum/threads/${threadId}`;
const postPath = (postId: number): string => `/api/lms/forum/posts/${postId}`;

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

/** Ouvre une discussion et renvoie ce que l'API a créé. */
async function openThread(
  client: TestClient,
  threads: string,
  title = 'Une question',
): Promise<{ thread: ForumThreadDto; post: ForumPostDto }> {
  const created = await client.post(threads, { title, body: 'Quelqu’un peut-il m’éclairer ?' });
  expect(created.status).toBe(201);
  return created.body as unknown as { thread: ForumThreadDto; post: ForumPostDto };
}

const auditActions = async (): Promise<string[]> =>
  (await server.db.many<{ action: string }>('SELECT action FROM audit_logs ORDER BY id')).map((row) => row.action);

describe('accès au forum', () => {
  it('n’ouvre le forum qu’à ceux qui ont accès au cours ; les enseignants seuls modèrent', async () => {
    const board = await plantBoard();
    const question = { title: 'Bonjour', body: 'Quelqu’un peut-il m’aider ?' };

    expect((await server.client.get(board.path)).status).toBe(401);
    const stranger = await sessionFor(server, (await createUser(server.db)).id);
    const required = refused(403, 'ENROLLMENT_REQUIRED');
    expect(await stranger.get(board.path)).toMatchObject(required);
    expect(await stranger.post(board.threads, question)).toMatchObject(required);

    expect((await board.student.get(board.path)).body).toEqual({
      threads: [],
      total: 0,
      page: 1,
      limit: 20,
      canPost: true,
      canModerate: false,
    });
    expect(await board.teacher.get(board.path)).toMatchObject({ body: { canPost: true, canModerate: true } });

    // Un accès suspendu au cours ferme aussi son forum.
    await server.db.execute("UPDATE enrollments SET status = 'blocked_payment' WHERE user_id = $1", [board.mateId]);
    expect(await board.mate.get(board.path)).toMatchObject(
      refused(423, 'ACCESS_SUSPENDED', { reason: 'payment_blocked' }),
    );
  });

  it('masque l’auteur d’un compte anonymisé', async () => {
    const board = await plantBoard();
    await openThread(board.mate, board.threads);

    await server.db.execute('UPDATE users SET anonymized_at = now() WHERE id = $1', [board.mateId]);
    const page = bodyAs<ForumPageDto>(await board.student.get(board.path));
    expect(page.threads[0]!.author).toEqual({
      id: board.mateId,
      name: 'Compte supprimé',
      role: 'student',
      isStaff: false,
    });
  });
});

describe('discussions et messages', () => {
  it('publie discussions et réponses, dans l’ordre, avec leur auteur', async () => {
    const board = await plantBoard();
    const QUESTION = 'Quelqu’un connaît le calendrier ?';
    const created = await board.student.post(board.threads, { title: 'Dates des contrôles', body: QUESTION });
    const { thread, post } = created.body as unknown as { thread: ForumThreadDto; post: ForumPostDto };
    expect(created.body).toMatchObject({
      thread: {
        id: thread.id,
        title: 'Dates des contrôles',
        isPinned: false,
        isLocked: false,
        author: { id: board.studentId, role: 'student', isStaff: false },
        createdAt: expect.any(String),
        lastMessageAt: expect.any(String),
        postCount: 1,
        isMine: true,
      },
      post: {
        id: post.id,
        threadId: thread.id,
        parentId: null,
        body: QUESTION,
        author: { id: board.studentId, role: 'student', isStaff: false },
        editedAt: null,
        deleted: false,
        isMine: true,
        canEdit: true,
        canDelete: true,
      },
    });

    // Par un autre inscrit : la discussion figure dans la liste, sans être sienne.
    const listed = bodyAs<ForumPageDto>(await board.mate.get(board.path));
    expect(listed.threads).toMatchObject([
      { id: thread.id, title: 'Dates des contrôles', postCount: 1, isMine: false },
    ]);

    // Réponse au premier message, puis réponse de l'enseignant, reconnaissable à sa qualité.
    const replies = `${threadPath(thread.id)}/posts`;
    const ANSWER = 'Le calendrier est dans la salle de cours.';
    const reply = await board.mate.post(replies, { body: ANSWER, parentId: post.id });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      threadId: thread.id,
      parentId: post.id,
      body: ANSWER,
      author: { id: board.mateId, role: 'student', isStaff: false },
      isMine: true,
      canEdit: true,
      canDelete: true,
    });
    const staffReply = await board.teacher.post(replies, { body: 'Je confirme.' });
    expect(staffReply.body).toMatchObject({
      author: { id: board.teacherId, name: 'Awa Diallo', role: 'teacher', isStaff: true },
    });

    const page = bodyAs<ForumThreadPageDto>(await board.student.get(threadPath(thread.id)));
    expect(page).toMatchObject({
      total: 3,
      page: 1,
      limit: 20,
      canPost: true,
      canModerate: false,
      thread: { id: thread.id, postCount: 3 },
    });
    // Vue par l'auteur : seul son message se modifie ; son premier message a reçu une réponse.
    expect(page.posts.map((message) => [message.body, message.canEdit, message.canDelete])).toEqual([
      [QUESTION, true, false],
      [ANSWER, false, false],
      ['Je confirme.', false, false],
    ]);
    const secondPage = bodyAs<ForumThreadPageDto>(await board.student.get(`${threadPath(thread.id)}?limit=2&page=2`));
    expect(secondPage).toMatchObject({ total: 3, page: 2, limit: 2 });
    expect(secondPage.posts.map((message) => message.body)).toEqual(['Je confirme.']);

    // La salle de cours annonce l'activité du forum.
    const room = bodyAs<RoomDto>(await board.student.get(`/api/lms/programs/${board.programId}/room`));
    expect(room.forum).toEqual({ threadCount: 1, postCount: 3 });
  });

  it('refuse une réponse qui ne désigne pas un message de la même discussion', async () => {
    const board = await plantBoard();
    const first = await openThread(board.student, board.threads);
    const second = await openThread(board.mate, board.threads, 'Autre sujet');

    for (const parentId of [9999, second.post.id]) {
      const reply = await board.mate.post(`${threadPath(first.thread.id)}/posts`, {
        body: 'Une réponse.',
        parentId,
      });
      expect(reply.status, `message ${parentId}`).toBe(400);
    }
    // Un message retiré ne se cite plus.
    const own = await openThread(board.mate, board.threads, 'Pour retrait');
    await board.mate.delete(postPath(own.post.id));
    expect(
      (await board.student.post(`${threadPath(own.thread.id)}/posts`, { body: 'Une réponse.', parentId: own.post.id }))
        .status,
    ).toBe(400);
    expect(await server.db.many('SELECT id FROM forum_posts')).toHaveLength(3);
  });

  it('permet à l’auteur de modifier son message dans le quart d’heure, et à personne d’autre', async () => {
    const board = await plantBoard();
    const { thread, post } = await openThread(board.student, board.threads);
    const edit = postPath(post.id);

    // Trop court, vide d'espaces, ou hors champ : refusés sans effet.
    expect((await board.student.patch(edit, { body: 'x' })).status).toBe(400);
    expect((await board.student.patch(edit, { body: '   ' })).status).toBe(400);
    expect((await board.student.patch(edit, { body: 'Corrigé.', sticky: true })).status).toBe(400);
    // Ni un autre inscrit, ni l'équipe : la modération retire, elle ne réécrit pas.
    expect((await board.mate.patch(edit, { body: 'Ce n’est pas mon message.' })).status).toBe(403);
    expect((await board.teacher.patch(edit, { body: 'Réécrit.' })).status).toBe(403);

    const edited = await board.student.patch(edit, { body: 'Message corrigé.' });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      id: post.id,
      body: 'Message corrigé.',
      editedAt: expect.any(String),
      isMine: true,
      canEdit: true,
    });

    // Passé un quart d'heure : le délai est apprécié par l'horloge qui a daté la publication.
    await server.db.execute("UPDATE forum_posts SET created_at = created_at - interval '16 minutes' WHERE id = $1", [
      post.id,
    ]);
    expect((await board.student.patch(edit, { body: 'Trop tard.' })).status).toBe(403);
    expect((await server.db.one<{ body: string }>('SELECT body FROM forum_posts WHERE id = $1', [post.id]))?.body).toBe(
      'Message corrigé.',
    );
    // L'interface le sait avant d'essayer.
    const page = bodyAs<ForumThreadPageDto>(await board.student.get(threadPath(thread.id)));
    expect(page.posts[0]).toMatchObject({ canEdit: false, editedAt: expect.any(String) });
  });

  it('retire un message à son auteur s’il est sans réponse, à la modération dans tous les cas', async () => {
    const board = await plantBoard();
    const { thread, post } = await openThread(board.student, board.threads);
    const replies = `${threadPath(thread.id)}/posts`;
    const answer = bodyAs<ForumPostDto>(await board.mate.post(replies, { body: 'Une réponse.' }));
    const comment = bodyAs<ForumPostDto>(await board.student.post(replies, { body: 'Merci !' }));
    const echo = bodyAs<ForumPostDto>(await board.mate.post(replies, { body: 'Avec plaisir !', parentId: comment.id }));

    // Un message qui a reçu des réponses ne se retire pas ; on ne retire pas celui d'un autre.
    const forbidden = refused(403, 'FORBIDDEN');
    for (const blocked of [post, answer, comment]) {
      expect(await board.student.delete(postPath(blocked.id)), `message ${blocked.id}`).toMatchObject(forbidden);
    }
    // L'interface ne propose le retrait d'aucun d'eux.
    const before = bodyAs<ForumThreadPageDto>(await board.student.get(threadPath(thread.id)));
    expect(before.posts.map((message) => message.canDelete)).toEqual([false, false, false, false]);

    // Son auteur retire sa réponse : texte et auteur disparaissent, la discussion reste lisible.
    expect(await board.mate.delete(postPath(echo.id))).toMatchObject({
      status: 200,
      body: { threadDeleted: false },
    });
    const afterOwn = bodyAs<ForumThreadPageDto>(await board.student.get(threadPath(thread.id)));
    expect(afterOwn).toMatchObject({ total: 4, thread: { postCount: 3 } });
    expect(afterOwn.posts[3]).toMatchObject({
      deleted: true,
      body: '[Message supprimé]',
      author: null,
      isMine: false,
      canEdit: false,
      canDelete: false,
    });
    expect((await board.mate.delete(postPath(echo.id))).status).toBe(404);

    // La modération retire n'importe quel message d'un tiers, et chaque retrait reste tracé.
    expect(await board.teacher.delete(postPath(comment.id))).toMatchObject({
      status: 200,
      body: { threadDeleted: false },
    });
    expect(await board.teacher.delete(postPath(post.id))).toMatchObject({
      status: 200,
      body: { threadDeleted: true },
    });
    // Retirer le premier message retire la discussion.
    expect((await board.student.get(threadPath(thread.id))).status).toBe(404);
    expect(bodyAs<ForumPageDto>(await board.student.get(board.path)).total).toBe(0);
    expect(await auditActions()).toEqual(['forum_post.deleted', 'forum_thread.deleted']);

    // L'auteur retire sa propre discussion tant qu'elle n'a pas de réponse : rien à tracer.
    const own = await openThread(board.mate, board.threads, 'Pour retrait');
    expect(await board.mate.delete(postPath(own.post.id))).toMatchObject({
      status: 200,
      body: { threadDeleted: true },
    });
    expect(await auditActions()).toHaveLength(2);
  });

  it('ferme et épingle une discussion : seuls les modérateurs y répondent ensuite', async () => {
    const board = await plantBoard();
    const { thread } = await openThread(board.student, board.threads);
    const moderation = `${threadPath(thread.id)}/moderation`;

    expect(await board.student.post(moderation, { locked: true })).toMatchObject(refused(403, 'FORBIDDEN'));
    expect((await board.teacher.post(moderation, {})).status).toBe(400);
    expect((await board.teacher.post(moderation, { locked: 'oui' })).status).toBe(400);

    const closed = await board.teacher.post(moderation, { locked: true });
    expect(closed.body).toMatchObject({ thread: { id: thread.id, isLocked: true, isPinned: false } });
    expect(await board.student.post(`${threadPath(thread.id)}/posts`, { body: 'Encore une question.' })).toMatchObject(
      refused(423, 'LOCKED'),
    );
    expect(
      (await board.teacher.post(`${threadPath(thread.id)}/posts`, { body: 'La discussion est close.' })).status,
    ).toBe(201);
    expect(bodyAs<ForumPageDto>(await board.student.get(board.path)).threads[0]).toMatchObject({
      isLocked: true,
      postCount: 2,
    });

    // Une discussion épinglée passe en tête, même moins récente.
    const other = await openThread(board.mate, board.threads, 'Plus récente');
    expect(bodyAs<ForumPageDto>(await board.student.get(board.path)).threads.map((item) => item.id)).toEqual([
      other.thread.id,
      thread.id,
    ]);
    const pinned = await board.teacher.post(moderation, { pinned: true });
    expect(pinned.body).toMatchObject({ thread: { id: thread.id, isPinned: true, isLocked: true } });
    expect(bodyAs<ForumPageDto>(await board.student.get(board.path)).threads.map((item) => item.id)).toEqual([
      thread.id,
      other.thread.id,
    ]);
    expect(await auditActions()).toEqual(['forum_thread.moderated', 'forum_thread.moderated']);
  });

  it('n’accepte que du texte borné, et limite le rythme de publication', async () => {
    const board = await plantBoard();
    const valid = { title: 'Une question', body: 'Quelqu’un peut-il m’éclairer ?' };

    // Titre ou message trop courts ou trop longs, champ inconnu, caractère de contrôle.
    expect((await board.student.post(board.threads, { ...valid, title: 'a' })).status).toBe(400);
    expect((await board.student.post(board.threads, { ...valid, title: 'x'.repeat(121) })).status).toBe(400);
    expect((await board.student.post(board.threads, { ...valid, body: 'x'.repeat(5001) })).status).toBe(400);
    expect((await board.student.post(board.threads, { ...valid, isPinned: true })).status).toBe(400);
    expect((await board.student.post(board.threads, { ...valid, body: 'Ligne\u0000piégée' })).status).toBe(400);
    expect(await server.db.many('SELECT id FROM forum_threads')).toEqual([]);

    // Du HTML est conservé tel quel : c'est du texte, que l'afficheur ne doit jamais interpréter.
    const script = '<script>alert(1)</script>';
    const posted = await board.student.post(board.threads, { ...valid, body: `${script} Et voilà.` });
    expect(posted.status).toBe(201);
    expect(posted.body.post).toMatchObject({ body: `${script} Et voilà.` });
    // Les extrémités sont nettoyées ; retours à la ligne et tabulations sont conservés.
    const replies = `${threadPath((posted.body.thread as ForumThreadDto).id)}/posts`;
    const formatted = await board.student.post(replies, { body: '  Première ligne\nDeuxième\tligne  ' });
    expect(formatted.body).toMatchObject({ body: 'Première ligne\nDeuxième\tligne' });

    // Deux publications déjà : trois autres passent, la sixième de la minute est refusée.
    for (let write = 3; write <= 5; write += 1) {
      expect((await board.student.post(replies, { body: `Message ${write}.` })).status).toBe(201);
    }
    const flooded = await board.student.post(replies, { body: 'Trop vite.' });
    expect(flooded.status).toBe(429);
    expect(flooded.headers.get('Retry-After')).toBeTruthy();

    // Au plus cinq discussions ouvertes par jour, même en espaçant les publications.
    for (let count = 1; count <= 5; count += 1) {
      await openThread(board.mate, board.threads, `Sujet ${count}`);
      await server.db.execute("UPDATE rate_limits SET reset_at = now() - interval '1 second' WHERE key = $1", [
        `forum-write:${board.mateId}`,
      ]);
    }
    const tooMany = await board.mate.post(board.threads, { ...valid, title: 'Sixième sujet' });
    expect(tooMany.status).toBe(429);
    expect(await server.db.many('SELECT id FROM forum_threads')).toHaveLength(6);
  });
});
