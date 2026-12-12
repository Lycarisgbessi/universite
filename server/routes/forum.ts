import type { Request, Response, Router } from 'express';
import type { Db } from '../db/client.ts';
import { findProgram } from '../db/repositories/programs.ts';
import * as forum from '../db/repositories/forum.ts';
import { notFound } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams, PageQuery } from '../http/validate.ts';
import { ProgramIdParams } from '../schemas/common.ts';
import {
  PostCreateSchema,
  PostEditSchema,
  ThreadCreateSchema,
  ThreadModerationSchema,
  type PostCreateInput,
  type PostEditInput,
  type ThreadCreateInput,
  type ThreadModerationInput,
} from '../schemas/forum.ts';
import * as service from '../services/forum.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const page = (req: Request): service.Page => validated<service.Page>(req, 'query');

async function programOf(db: Db, programId: number) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  return program;
}

async function threadOf(db: Db, id: number) {
  const thread = await forum.findThread(db, id);
  if (!thread) throw notFound('Discussion introuvable.');
  return thread;
}

const listThreads: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  res.json(await service.listThreads(ctx.db, ctx.user, await programOf(ctx.db, programId), page(req)));
};

const createThread: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const input = validated<ThreadCreateInput>(req, 'body');
  res.status(201).json(await service.createThread(ctx.db, ctx.user, await programOf(ctx.db, programId), input));
};

const getThread: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const thread = await threadOf(ctx.db, id);
  res.json(await service.getThread(ctx.db, ctx.user, await programOf(ctx.db, thread.program_id), thread, page(req)));
};

const moderateThread: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<ThreadModerationInput>(req, 'body');
  const thread = await threadOf(ctx.db, id);
  res.json({
    thread: await service.moderateThread(
      ctx.db,
      { ...ctx.user, ip: ctx.ip },
      await programOf(ctx.db, thread.program_id),
      thread,
      input,
    ),
  });
};

const createPost: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<PostCreateInput>(req, 'body');
  const thread = await threadOf(ctx.db, id);
  res
    .status(201)
    .json(await service.createPost(ctx.db, ctx.user, await programOf(ctx.db, thread.program_id), thread, input));
};

const editPost: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<PostEditInput>(req, 'body');
  const post = await forum.findPost(ctx.db, id);
  if (!post) throw notFound('Message introuvable.');
  res.json(await service.editPost(ctx.db, ctx.user, post, input));
};

const deletePost: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const post = await forum.findPost(ctx.db, id);
  if (!post) throw notFound('Message introuvable.');
  res.json(
    await service.deletePost(ctx.db, { ...ctx.user, ip: ctx.ip }, await programOf(ctx.db, post.program_id), post),
  );
};

export function forumRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/lms/programs/:programId/forum',
      summary: 'Discussions du forum d’une formation',
      tags: ['Salle de cours'],
      auth: 'session',
      params: ProgramIdParams,
      query: PageQuery,
      handler: listThreads,
    },
    {
      method: 'post',
      path: '/api/lms/programs/:programId/forum/threads',
      summary: 'Ouvrir une discussion',
      tags: ['Salle de cours'],
      auth: 'session',
      params: ProgramIdParams,
      body: ThreadCreateSchema,
      handler: createThread,
    },
    {
      method: 'get',
      path: '/api/lms/forum/threads/:id',
      summary: 'Messages d’une discussion',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      query: PageQuery,
      handler: getThread,
    },
    {
      method: 'post',
      path: '/api/lms/forum/threads/:id/posts',
      summary: 'Répondre dans une discussion',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      body: PostCreateSchema,
      handler: createPost,
    },
    {
      method: 'post',
      path: '/api/lms/forum/threads/:id/moderation',
      summary: 'Épingler ou fermer une discussion (modération)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      body: ThreadModerationSchema,
      handler: moderateThread,
    },
    {
      method: 'patch',
      path: '/api/lms/forum/posts/:id',
      summary: 'Modifier son message (dans le quart d’heure)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      body: PostEditSchema,
      handler: editPost,
    },
    {
      method: 'delete',
      path: '/api/lms/forum/posts/:id',
      summary: 'Retirer son message, ou un message quelconque (modération)',
      tags: ['Salle de cours'],
      auth: 'session',
      params: IdParams,
      handler: deletePost,
    },
  ];
}

export function mountForumRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, forumRouteSpecs(), records);
}
