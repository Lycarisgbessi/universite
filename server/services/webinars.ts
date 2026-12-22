import type { StudentWebinarDto, WebinarDto, WebinarStatus } from '../../shared/api/content.ts';
import type { Db } from '../db/client.ts';
import * as contentRepo from '../db/repositories/content.ts';
import type { WebinarRow } from '../db/repositories/content.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { issueStreamTicket, streamUrlOf } from '../lib/stream-tickets.ts';
import { storeEncrypted, deleteMedia } from '../media/store.ts';
import type { UploadedFile } from '../media/upload.ts';
import { sniffFileType } from '../media/upload.ts';
import { logAudit } from './audit-log.ts';
import type { RoomViewer } from './room.ts';

/**
 * Webinaires : classes virtuelles de la formation. L'adresse de connexion ne se révèle
 * qu'à l'approche de la séance ; l'enregistrement, une fois déposé, se diffuse en ligne
 * et filigrané — jamais en téléchargement.
 */

/** Un quart d'heure avant la séance, l'adresse de connexion apparaît. */
const JOIN_WINDOW_MINUTES = 15;

export interface WebinarActor extends RoomViewer {
  ip: string;
}

export function toWebinarDto(row: WebinarRow): WebinarDto {
  return {
    id: row.id,
    programId: row.program_id,
    moduleId: row.module_id,
    title: row.title,
    description: row.description,
    startsAt: row.starts_at.toISOString(),
    durationMinutes: row.duration_minutes,
    joinUrl: row.join_url,
    status: row.status,
    hasRecording: row.recording_media_id !== null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const toStudentDto = (row: WebinarRow, viewer: Express.AuthUser): StudentWebinarDto => {
  const joinOpensAt = new Date(row.starts_at.getTime() - JOIN_WINDOW_MINUTES * 60_000);
  const joinable = row.status === 'scheduled' || row.status === 'live';
  const revealed = joinable && joinOpensAt.getTime() <= Date.now();
  const recording =
    row.status === 'completed' && row.recording_media_id
      ? (() => {
          const ticket = issueStreamTicket(row.recording_media_id, viewer.id, String(viewer.sessionId ?? 0));
          return {
            url: streamUrlOf(ticket),
            expiresAt: ticket.expiresAt.toISOString(),
            watermark: `${viewer.firstName} ${viewer.lastName} · ${viewer.email}`,
          };
        })()
      : null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    startsAt: row.starts_at.toISOString(),
    durationMinutes: row.duration_minutes,
    status: row.status,
    joinUrl: revealed ? row.join_url : null,
    joinOpensAt: joinOpensAt.toISOString(),
    recording,
  };
};

export async function createWebinar(
  db: Db,
  actor: WebinarActor,
  programId: number,
  input: {
    title: string;
    description: string;
    startsAt: Date;
    durationMinutes: number;
    joinUrl: string;
    moduleId?: number;
  },
): Promise<WebinarDto> {
  if (input.startsAt.getTime() <= Date.now()) {
    throw badRequest('Un webinaire se planifie dans l’avenir.');
  }
  if (input.moduleId !== undefined) {
    const module = await db.one('SELECT program_id FROM modules WHERE id = $1', [input.moduleId]);
    if (!module) throw notFound('Module introuvable.');
  }
  const row = await contentRepo.insertWebinar(db, {
    program_id: programId,
    module_id: input.moduleId ?? null,
    title: input.title,
    description: input.description,
    starts_at: input.startsAt,
    duration_minutes: input.durationMinutes,
    join_url: input.joinUrl,
    created_by: actor.id,
  });
  await logAudit(db, {
    actorId: actor.id,
    action: 'webinar_created',
    targetType: 'webinar',
    targetId: row.id,
    details: { programId, title: input.title, startsAt: input.startsAt.toISOString() },
    ip: actor.ip,
  });
  return toWebinarDto(row);
}

export async function updateWebinar(
  db: Db,
  actor: WebinarActor,
  webinarId: number,
  input: {
    title?: string;
    description?: string;
    startsAt?: Date;
    durationMinutes?: number;
    joinUrl?: string;
    status?: WebinarStatus;
  },
): Promise<WebinarDto> {
  const updated = await db.tx(async (tx) => {
    const row = await contentRepo.lockWebinar(tx, webinarId);
    if (!row) throw notFound('Webinaire introuvable.');
    const nextStatus = input.status ?? row.status;
    if (nextStatus !== row.status && !canTransition(row.status, nextStatus)) {
      throw conflict(`Un webinaire ${row.status} ne passe pas à ${nextStatus}.`);
    }
    if (input.startsAt !== undefined && row.status === 'scheduled' && input.startsAt.getTime() <= Date.now()) {
      throw badRequest('Un webinaire se planifie dans l’avenir.');
    }
    if (nextStatus === 'completed' && row.recording_media_id === null && input.status === 'completed') {
      throw badRequest('Déposez l’enregistrement pour clôturer un webinaire.');
    }
    await tx.execute(
      `UPDATE webinars SET title = $2, description = $3, starts_at = $4, duration_minutes = $5, join_url = $6,
         status = $7, updated_at = now() WHERE id = $1`,
      [
        row.id,
        input.title ?? row.title,
        input.description ?? row.description,
        input.startsAt ?? row.starts_at,
        input.durationMinutes ?? row.duration_minutes,
        input.joinUrl ?? row.join_url,
        nextStatus,
      ],
    );
    const fresh = await contentRepo.findWebinar(tx, webinarId);
    if (!fresh) throw new Error('Webinaire modifié mais introuvable.');
    return fresh;
  });
  await logAudit(db, {
    actorId: actor.id,
    action: 'webinar_updated',
    targetType: 'webinar',
    targetId: webinarId,
    details: { status: updated.status, title: updated.title },
    ip: actor.ip,
  });
  return toWebinarDto(updated);
}

function canTransition(from: WebinarStatus, to: WebinarStatus): boolean {
  return (
    (from === 'scheduled' && (to === 'live' || to === 'cancelled')) ||
    (from === 'live' && (to === 'completed' || to === 'cancelled')) ||
    from === to
  );
}

export async function deleteWebinar(db: Db, actor: WebinarActor, webinarId: number): Promise<void> {
  await db.tx(async (tx) => {
    const row = await contentRepo.lockWebinar(tx, webinarId);
    if (!row) throw notFound('Webinaire introuvable.');
    if (row.status !== 'scheduled') throw conflict('Seul un webinaire encore planifié se supprime.');
    if (row.recording_media_id) await deleteMedia(tx, row.recording_media_id);
    await tx.execute('DELETE FROM webinars WHERE id = $1', [row.id]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'webinar_deleted',
      targetType: 'webinar',
      targetId: webinarId,
      details: { title: row.title },
      ip: actor.ip,
    });
  });
}

export async function attachRecording(
  db: Db,
  actor: WebinarActor,
  webinarId: number,
  file: UploadedFile,
): Promise<WebinarDto> {
  const updated = await db.tx(async (tx) => {
    const row = await contentRepo.lockWebinar(tx, webinarId);
    if (!row) throw notFound('Webinaire introuvable.');
    if (row.status === 'cancelled') throw conflict('Ce webinaire est annulé : rien à enregistrer.');
    const sniffed = await sniffFileType(file.buffer);
    if (sniffed !== 'mp4') {
      throw badRequest('Ce fichier n’est pas une vidéo MP4 (déterminé d’après son contenu, pas son nom).');
    }
    const media = await storeEncrypted(tx, {
      kind: 'video',
      ownerId: actor.id,
      originalName: file.originalName,
      mime: 'video/mp4',
      buffer: file.buffer,
      metadata: { document: 'webinar_recording', webinarId: row.id },
    });
    const previous = row.recording_media_id;
    await tx.execute(
      `UPDATE webinars SET recording_media_id = $2, status = 'completed', updated_at = now() WHERE id = $1`,
      [row.id, media.id],
    );
    if (previous) await deleteMedia(tx, previous);
    const fresh = await contentRepo.findWebinar(tx, webinarId);
    if (!fresh) throw new Error('Webinaire modifié mais introuvable.');
    return fresh;
  });
  await logAudit(db, {
    actorId: actor.id,
    action: 'webinar_recording_attached',
    targetType: 'webinar',
    targetId: webinarId,
    ip: actor.ip,
  });
  return toWebinarDto(updated);
}

/** Webinaires d'une formation, tels qu'un inscrit les voit. */
export async function studentWebinars(
  db: Db,
  viewer: Express.AuthUser,
  programId: number,
): Promise<StudentWebinarDto[]> {
  const rows = await contentRepo.listWebinarsOfProgram(db, programId);
  return rows.map((row) => toStudentDto(row, viewer));
}

export async function teachingWebinars(db: Db, programId: number): Promise<WebinarDto[]> {
  return (await contentRepo.listWebinarsOfProgram(db, programId)).map(toWebinarDto);
}

export const webinarJoinWindowMinutes = JOIN_WINDOW_MINUTES;
