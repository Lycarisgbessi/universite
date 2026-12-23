import type { Request, Response, Router } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { findProgram } from '../db/repositories/programs.ts';
import { findMedia } from '../media/store.ts';
import { getObjectStream } from '../storage/index.ts';
import { getSecrets } from '../crypto/secrets.ts';
import { GcmRangeDecryptStream } from '../lib/range-decrypt.ts';
import { forbidden, notFound } from '../errors.ts';
import { publicContext, requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import {
  ScormIdParams,
  ScormRuntimeSchema,
  type ScormRuntimeInput,
  MessageSendSchema,
  type MessageSendInput,
} from '../schemas/content.ts';
import { ProgramIdParams } from '../schemas/common.ts';
import { IdParams } from '../http/validate.ts';
import { verifyStreamTicket } from '../lib/stream-tickets.ts';
import { streamTicketFor } from '../services/teaching.ts';
import {
  buildLaunchHtml,
  defaultScormRuntime,
  deployedFile,
  findScormLaunchContext,
  mimeOfName,
  normalizeRuntimeOf,
  outcomeOf,
  runtimeApply,
} from '../services/scorm.ts';
import {
  findScormAttempt,
  lockScormAttempt,
  saveScormRuntime,
  upsertScormAttempt,
} from '../db/repositories/content.ts';
import { studentWebinars } from '../services/webinars.ts';
import { sendMessage, studentConversations, studentThread } from '../services/messaging.ts';
import { resolveRoomAccess } from '../services/room.ts';
import { logSecurityEvent } from '../services/security-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Salle de cours';

/** Diffusion d'une vidéo signée : le billet fait foi, la plage demandée est servie en ligne. */
const stream: Handler = async (req, res) => {
  const ctx = publicContext(req, res);
  const claims = verifyStreamTicket(req.params.token as string);
  if (!claims || claims.kind !== 'stream') throw notFound('Billet de diffusion inconnu ou expiré.');
  const record = await findMedia(ctx.db, claims.mediaId);
  if (!record) throw notFound('Média introuvable.');
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  const total = record.size_bytes;
  const start = range && range[1] !== '' ? Number(range[1]) : 0;
  const end = range && range[2] !== '' ? Math.min(Number(range[2]), total - 1) : total - 1;
  if (total <= 0 || start >= total || start > end) {
    res.status(416).set('Content-Range', `bytes */${total}`).end();
    return;
  }

  // L'entête « UVE1 » porte l'IV : une petite requête d'entête suffit, le corps est
  // ensuite déchiffré au fil de l'eau — jamais de fichier entier en mémoire.
  const header = await getObjectStream(record.storage_path, { start: 0, end: 31 });
  if (!header) throw notFound('Média introuvable.');
  const headerParts: Buffer[] = [];
  for await (const part of header.stream) {
    headerParts.push(Buffer.from(part));
  }
  const headerBytes = Buffer.concat(headerParts);
  if (headerBytes.length < 32) throw notFound('Média introuvable.');
  const iv = headerBytes.subarray(4, 16);
  const key = record.direct_key ? Buffer.from(record.direct_key, 'base64') : getSecrets().dataEncryptionKey;

  const fetched = await getObjectStream(record.storage_path, { start: 32 + start, end: 32 + end });
  if (!fetched) throw notFound('Média introuvable.');

  res.status(range ? 206 : 200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', String(end - start + 1));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const source = Readable.fromWeb(fetched.stream as Parameters<typeof Readable.fromWeb>[0]);
  try {
    await pipeline(source, new GcmRangeDecryptStream(key, iv, start), res);
  } catch (error) {
    // Un client qui interrompt la lecture (recherche de position, pause) est un cas normal.
    source.destroy();
    res.destroy();
    if ((error as NodeJS.ErrnoException)?.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      throw error;
    }
  }
};

/** Billet de diffusion de la vidéo d'une leçon ouverte au compte. */
const streamTicket: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const ticket = await streamTicketFor(ctx.db, ctx.user, id);
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: 'lesson_stream_opened',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    details: `Vidéo de la leçon ${id} ouverte en diffusion signée.`,
  });
  res.json(ticket);
};

/** Le lancement SCORM est réservé à la voie certifiante avec accès ouvert. */
async function assertScormAccess(
  db: Parameters<typeof resolveRoomAccess>[0],
  viewer: Parameters<typeof resolveRoomAccess>[1],
  packageId: number,
): Promise<{ programId: number; launchUrl: string; title: string; version: '1.2' | '2004' }> {
  const pkg = await findScormLaunchContext(db, packageId);
  if (!pkg) throw notFound('Contenu SCORM introuvable.');
  const program = await findProgram(db, pkg.program_id);
  if (!program) throw notFound('Formation introuvable.');
  const access = await resolveRoomAccess(db, viewer, program);
  if (access.viewer === 'student' && access.enrollment.track !== 'certified') {
    throw forbidden('Les contenus SCORM sont réservés à la voie certifiante.');
  }
  return { programId: pkg.program_id, launchUrl: pkg.launch_url, title: pkg.title, version: pkg.version };
}

const scormLaunch: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  const info = await assertScormAccess(ctx.db, ctx.user, packageId);
  // L'essai s'ouvre à la première visite ; son runtime est rendu à la coquille.
  const enrollment =
    (await ctx.db.one<{ id: number; track: string }>(
      'SELECT id, track FROM enrollments WHERE user_id = $1 AND program_id = $2',
      [ctx.userId, info.programId],
    )) ?? null;
  if (!enrollment) throw forbidden('Vous n’êtes pas inscrit à cette formation.');
  await ctx.db.tx(async (tx) => upsertScormAttempt(tx, packageId, ctx.userId, enrollment.id));
  const html = buildLaunchHtml({
    title: info.title,
    version: info.version,
    launchUrl: info.launchUrl,
    watermark: `${ctx.user.firstName} ${ctx.user.lastName} · ${ctx.user.email}`,
    csrfToken: ctx.user.csrfToken,
    baseUrl: `/api/lms/scorm/${packageId}`,
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(html);
};

const scormFile: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  // Le joker d'Express 5 capture les segments en tableau : le chemin du colis les réunit.
  const splat = req.params.splat;
  const relative = (Array.isArray(splat) ? splat.join('/') : String(splat ?? '')).replace(/\\/g, '/');
  await assertScormAccess(ctx.db, ctx.user, packageId);
  const content = await deployedFile(ctx.db, packageId, relative);
  if (!content) throw notFound('Fichier introuvable dans ce contenu.');
  res.setHeader('Content-Type', mimeOfName(relative));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "sandbox; default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'",
  );
  res.send(content);
};

const scormRuntime: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated<{ packageId: number }>(req, 'params');
  const input = validated<ScormRuntimeInput>(req, 'body');
  const info = await assertScormAccess(ctx.db, ctx.user, packageId);
  const enrollment = await ctx.db.one<{ id: number }>(
    'SELECT id FROM enrollments WHERE user_id = $1 AND program_id = $2',
    [ctx.userId, info.programId],
  );
  if (!enrollment) throw forbidden('Vous n’êtes pas inscrit à cette formation.');

  if (input.method === 'get') {
    const row = await findScormAttempt(ctx.db, packageId, ctx.userId);
    res.json({
      runtime: { ...defaultScormRuntime(), ...normalizeRuntimeOf(row?.runtime_json) },
    });
    return;
  }
  // commit : les valeurs déclarées s'appliquent, dans les bornes du modèle.
  const outcome = await ctx.db.tx(async (tx) => {
    const row = await lockScormAttempt(tx, packageId, ctx.userId);
    const runtime = normalizeRuntimeOf(row?.runtime_json);
    for (const [key, value] of Object.entries(input.runtime ?? {})) {
      const applied = runtimeApply(runtime, key, value);
      if (!applied.ok) {
        throw forbidden(`Clé SCORM refusée (${applied.errorCode}) : ${key}.`);
      }
    }
    const closed = outcomeOf(runtime);
    await saveScormRuntime(tx, packageId, ctx.userId, runtime, closed.status, closed.scorePercent);
    return closed;
  });
  res.json({ status: outcome.status, scorePercent: outcome.scorePercent });
};

/** Webinaires d'une formation, tels qu'un inscrit les voit (lien à l'approche, enregistrement signé). */
const webinars: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const program = await findProgram(ctx.db, programId);
  if (!program) throw notFound('Formation introuvable.');
  await resolveRoomAccess(ctx.db, ctx.user, program);
  res.json({ webinars: await studentWebinars(ctx.db, ctx.user, programId) });
};

/** Messagerie d'un étudiant avec l'équipe de sa formation. */
const myThread: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  res.json({ messages: await studentThread(ctx.db, ctx.user, programId) });
};

const sendToStaff: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated<{ programId: number }>(req, 'params');
  const input = validated<MessageSendInput>(req, 'body');
  const sent = await sendMessage(ctx.db, { ...ctx.user, ip: ctx.ip }, programId, input.body);
  res.status(201).json(sent.message);
};

const myConversations: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ conversations: await studentConversations(ctx.db, ctx.user) });
};

export function lmsContentRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/lms/stream/:token',
      summary: 'Diffusion signée d’une vidéo (billet court, lecture en ligne, aucune remise de fichier)',
      tags: [TAG],
      auth: 'public',
      handler: stream,
    },
    {
      method: 'post',
      path: '/api/lms/lessons/:id/stream-ticket',
      summary: 'Demander un billet de diffusion signé pour la vidéo d’une leçon',
      tags: [TAG],
      auth: 'session',
      params: IdParams,
      handler: streamTicket,
    },
    {
      method: 'get',
      path: '/api/lms/scorm/:packageId',
      summary: 'Lancer un contenu SCORM (coquille hôte avec API JavaScript)',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      handler: scormLaunch,
    },
    {
      method: 'get',
      path: '/api/lms/scorm/:packageId/files/*splat',
      summary: 'Fichier d’un contenu SCORM déployé',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      handler: scormFile,
    },
    {
      method: 'post',
      path: '/api/lms/scorm/:packageId/runtime',
      summary: 'Runtime SCORM : lecture et enregistrement des déclarations du SCO',
      tags: [TAG],
      auth: 'session',
      params: ScormIdParams,
      body: ScormRuntimeSchema,
      handler: scormRuntime,
    },
    {
      method: 'get',
      path: '/api/lms/programs/:programId/webinars',
      summary: 'Webinaires de la formation, vus d’un inscrit',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      handler: webinars,
    },
    {
      method: 'get',
      path: '/api/lms/programs/:programId/messages',
      summary: 'Ma messagerie avec l’équipe de la formation',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      handler: myThread,
    },
    {
      method: 'post',
      path: '/api/lms/programs/:programId/messages',
      summary: 'Écrire à l’équipe de la formation',
      tags: [TAG],
      auth: 'session',
      params: ProgramIdParams,
      body: MessageSendSchema,
      handler: sendToStaff,
    },
    {
      method: 'get',
      path: '/api/me/conversations',
      summary: 'Mes messageries, formations confondues',
      tags: [TAG],
      auth: 'session',
      handler: myConversations,
    },
  ];
}

export function mountLmsContentRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, lmsContentRouteSpecs(), records);
}
