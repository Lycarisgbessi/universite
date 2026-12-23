import type {
  TeachingLessonDto,
  TeachingModuleDto,
  TeachingProgramDto,
  StreamTicketDto,
} from '../../shared/api/content.ts';
import type { LessonKind } from '../../shared/catalog.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Db } from '../db/client.ts';
import { findProgram } from '../db/repositories/programs.ts';
import * as lessons from '../db/repositories/lessons.ts';
import type { LessonRow, ModuleRow, ProgramLessonRow } from '../db/repositories/lessons.ts';
import { storeEncrypted, deleteMedia, findMedia } from '../media/store.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { issueStreamTicket, streamUrlOf } from '../lib/stream-tickets.ts';
import type { RoomViewer } from './room.ts';
import type { UploadedFile } from '../media/upload.ts';
import { sniffFileType } from '../media/upload.ts';
import { UPLOAD_LIMITS } from '../lib/constants.ts';
import { logAudit } from './audit-log.ts';

/**
 * Portail enseignant : l'édition structurée de la formation (modules, leçons, contenus).
 * Qui anime une formation l'édite ; qui n'y a pas part n'y touche pas. Les versements
 * sont contrôlés par leur contenu réel et conservés chiffrés.
 */

export interface TeachingActor extends RoomViewer {
  ip: string;
}

/** Le droit d'éditer : membre de l'équipe de la formation, ou droit sur toutes. */
export async function assertCanTeach(db: Db, viewer: RoomViewer, programId: number): Promise<void> {
  if (hasPermission(viewer.role, 'courses:edit_all')) return;
  if (!hasPermission(viewer.role, 'courses:edit_own')) throw forbidden();
  const member = await db.one('SELECT 1 FROM program_teachers WHERE program_id = $1 AND user_id = $2', [
    programId,
    viewer.id,
  ]);
  if (!member) throw forbidden('Vous n’êtes pas de l’équipe de cette formation.');
}

async function programOf(db: Db, programId: number) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  return program;
}

async function moduleOf(db: Db, moduleId: number): Promise<ModuleRow> {
  const row = await db.one<ModuleRow & { program_id: number }>(
    'SELECT m.*, m.program_id FROM modules m WHERE m.id = $1',
    [moduleId],
  );
  if (!row) throw notFound('Module introuvable.');
  return row;
}

async function lessonById(db: Db, lessonId: number): Promise<LessonRow & { program_id: number }> {
  const row = await db.one<LessonRow & { program_id: number }>(
    `SELECT l.*, m.program_id FROM lessons l JOIN modules m ON m.id = l.module_id WHERE l.id = $1`,
    [lessonId],
  );
  if (!row) throw notFound('Leçon introuvable.');
  return row;
}

function lessonDtoOf(row: ProgramLessonRow | (LessonRow & { program_id: number })): TeachingLessonDto {
  const quiz = Array.isArray(row.quiz_json) ? (row.quiz_json as unknown[]) : [];
  return {
    id: row.id,
    moduleId: row.module_id,
    orderIndex: row.order_index,
    title: row.title,
    kind: row.kind,
    durationMinutes: row.duration_minutes,
    auditAccessible: row.audit_accessible,
    status: row.status,
    contentBody: row.content_body,
    documentTitle: row.document_title,
    hasVideo: row.video_media_id !== null,
    hasDocument: row.document_media_id !== null,
    externalUrl: row.external_url,
    webinarDate: row.webinar_date,
    quizQuestionCount: quiz.length,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function moduleDtoOf(row: ModuleRow, lessonsOfModule: ProgramLessonRow[]): TeachingModuleDto {
  return {
    id: row.id,
    programId: (row as ModuleRow & { program_id?: number }).program_id ?? 0,
    orderIndex: row.order_index,
    title: row.title,
    description: row.description,
    sequentialUnlock: row.sequential_unlock,
    scormPackageId: row.scorm_package_id,
    lessons: lessonsOfModule.map(lessonDtoOf),
  };
}

/** La formation entière, vue de son équipe : modules et leçons, brouillons compris. */
export async function teachingProgram(db: Db, viewer: RoomViewer, programId: number): Promise<TeachingProgramDto> {
  await assertCanTeach(db, viewer, programId);
  const program = await programOf(db, programId);
  const [modules, rows] = await Promise.all([lessons.listModules(db, programId), lessons.listLessons(db, programId)]);
  const byModule = new Map<number, ProgramLessonRow[]>();
  for (const row of rows) {
    const list = byModule.get(row.module_id) ?? [];
    list.push(row);
    byModule.set(row.module_id, list);
  }
  return {
    program: { id: program.id, code: program.code, title: program.title, type: program.type },
    modules: modules.map((module) => moduleDtoOf(module, byModule.get(module.id) ?? [])),
    orphanLessons: rows.filter((row) => !modules.some((module) => module.id === row.module_id)).map(lessonDtoOf),
  };
}

export async function createModule(
  db: Db,
  actor: TeachingActor,
  programId: number,
  input: { title: string; description?: string; sequentialUnlock?: boolean },
): Promise<TeachingModuleDto> {
  await assertCanTeach(db, actor, programId);
  await programOf(db, programId);
  const last = await db.one<{ order_index: number }>(
    'SELECT order_index FROM modules WHERE program_id = $1 ORDER BY order_index DESC LIMIT 1',
    [programId],
  );
  const row = await db.one<ModuleRow>(
    `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [programId, (last?.order_index ?? 0) + 1, input.title, input.description ?? '', input.sequentialUnlock ?? true],
  );
  if (!row) throw new Error('Module non créé.');
  await logAudit(db, {
    actorId: actor.id,
    action: 'module_created',
    targetType: 'module',
    targetId: row.id,
    details: { programId, title: input.title },
    ip: actor.ip,
  });
  return moduleDtoOf(row, []);
}

export async function updateModule(
  db: Db,
  actor: TeachingActor,
  moduleId: number,
  input: { title?: string; description?: string; sequentialUnlock?: boolean; scormPackageId?: number | null },
): Promise<TeachingModuleDto> {
  const row = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor, row.program_id);
  if (input.scormPackageId !== undefined && input.scormPackageId !== null) {
    const pkg = await db.one<{ program_id: number; module_id: number | null }>(
      'SELECT program_id, module_id FROM scorm_packages WHERE id = $1',
      [input.scormPackageId],
    );
    if (!pkg) throw notFound('Contenu SCORM introuvable.');
    if (pkg.program_id !== row.program_id) throw badRequest('Ce contenu SCORM appartient à une autre formation.');
    if (pkg.module_id !== null && pkg.module_id !== moduleId) {
      throw conflict('Ce contenu SCORM est déjà attaché à un autre module.');
    }
  }
  const nextTitle = input.title ?? row.title;
  const nextDescription = input.description ?? row.description;
  const nextSequential = input.sequentialUnlock ?? row.sequential_unlock;
  const nextScorm = input.scormPackageId === undefined ? row.scorm_package_id : input.scormPackageId;
  await db.execute(
    `UPDATE modules SET title = $2, description = $3, sequential_unlock = $4, scorm_package_id = $5,
       updated_at = now() WHERE id = $1`,
    [row.id, nextTitle, nextDescription, nextSequential, nextScorm],
  );
  if (input.scormPackageId !== undefined && input.scormPackageId !== null) {
    await db.execute('UPDATE scorm_packages SET module_id = $2 WHERE id = $1', [input.scormPackageId, row.id]);
  }
  if (input.scormPackageId === null && row.scorm_package_id) {
    await db.execute('UPDATE scorm_packages SET module_id = NULL WHERE id = $1', [row.scorm_package_id]);
  }
  const lessonsOfModule = (await lessons.listLessons(db, row.program_id)).filter(
    (lesson) => lesson.module_id === row.id,
  );
  const fresh = await moduleOf(db, row.id);
  return moduleDtoOf({ ...fresh, program_id: row.program_id }, lessonsOfModule);
}

export async function deleteModule(db: Db, actor: TeachingActor, moduleId: number): Promise<void> {
  const row = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor, row.program_id);
  const count = await db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM lessons WHERE module_id = $1', [
    moduleId,
  ]);
  if ((count?.count ?? 0) > 0) {
    throw conflict('Ce module contient des leçons : videz-le avant de le supprimer.');
  }
  await db.execute('UPDATE modules SET scorm_package_id = NULL WHERE id = $1 AND scorm_package_id IS NOT NULL', [
    row.id,
  ]);
  await db.execute('DELETE FROM modules WHERE id = $1', [row.id]);
}

export interface LessonInput {
  title?: string;
  orderIndex?: number;
  auditAccessible?: boolean;
  status?: 'draft' | 'published';
  durationMinutes?: number;
  contentBody?: string;
  documentTitle?: string;
  externalUrl?: string;
  webinarDate?: string;
  quiz?: unknown;
}

const LESSON_KINDS: ReadonlySet<LessonKind> = new Set(['video', 'document', 'webinar', 'quiz', 'text', 'link']);

export async function createLesson(
  db: Db,
  actor: TeachingActor,
  moduleId: number,
  input: LessonInput & { kind: LessonKind },
): Promise<TeachingLessonDto> {
  const module = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor, module.program_id);
  if (!LESSON_KINDS.has(input.kind)) throw badRequest('Nature de leçon inconnue.');
  if (input.quiz !== undefined) validateQuiz(input.quiz);
  const last = await db.one<{ order_index: number }>(
    'SELECT order_index FROM lessons WHERE module_id = $1 ORDER BY order_index DESC LIMIT 1',
    [moduleId],
  );
  const row = await db.one<LessonRow>(
    `INSERT INTO lessons (module_id, order_index, title, kind, duration_minutes, audit_accessible, status,
       content_body, document_title, external_url, webinar_date, quiz_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb) RETURNING *`,
    [
      moduleId,
      input.orderIndex ?? (last?.order_index ?? 0) + 1,
      input.title,
      input.kind,
      input.durationMinutes ?? 15,
      input.auditAccessible ?? false,
      input.status ?? 'draft',
      input.contentBody ?? '',
      input.documentTitle ?? null,
      input.externalUrl ?? null,
      input.webinarDate ?? null,
      input.quiz !== undefined ? JSON.stringify(input.quiz) : null,
    ],
  );
  if (!row) throw new Error('Leçon non créée.');
  await logAudit(db, {
    actorId: actor.id,
    action: 'lesson_created',
    targetType: 'lesson',
    targetId: row.id,
    details: { moduleId, kind: input.kind, status: input.status ?? 'draft' },
    ip: actor.ip,
  });
  return lessonDtoOf({ ...row, program_id: module.program_id });
}

export async function updateLesson(
  db: Db,
  actor: TeachingActor,
  lessonId: number,
  input: LessonInput,
): Promise<TeachingLessonDto> {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor, row.program_id);
  if (input.quiz !== undefined) validateQuiz(input.quiz);
  const next = {
    title: input.title ?? row.title,
    orderIndex: input.orderIndex ?? row.order_index,
    auditAccessible: input.auditAccessible ?? row.audit_accessible,
    status: input.status ?? row.status,
    durationMinutes: input.durationMinutes ?? row.duration_minutes,
    contentBody: input.contentBody ?? row.content_body,
    documentTitle: input.documentTitle ?? row.document_title,
    externalUrl: input.externalUrl ?? row.external_url,
    webinarDate: input.webinarDate ?? row.webinar_date,
    quizJson: input.quiz !== undefined ? JSON.stringify(input.quiz) : row.quiz_json,
  };
  if (input.externalUrl !== undefined && input.externalUrl !== '' && !/^https:\/\//i.test(input.externalUrl)) {
    throw badRequest('Un lien externe ne s’ouvre qu’en HTTPS.');
  }
  await db.execute(
    `UPDATE lessons SET title = $2, order_index = $3, audit_accessible = $4, status = $5, duration_minutes = $6,
       content_body = $7, document_title = $8, external_url = $9, webinar_date = $10, quiz_json = $11::jsonb,
       updated_at = now() WHERE id = $1`,
    [
      row.id,
      next.title,
      next.orderIndex,
      next.auditAccessible,
      next.status,
      next.durationMinutes,
      next.contentBody,
      next.documentTitle,
      next.externalUrl,
      next.webinarDate,
      typeof next.quizJson === 'string' ? next.quizJson : JSON.stringify(next.quizJson ?? null),
    ],
  );
  return lessonDtoOf(await lessonById(db, lessonId));
}

export async function deleteLesson(db: Db, actor: TeachingActor, lessonId: number): Promise<void> {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor, row.program_id);
  await db.tx(async (tx) => {
    await tx.execute('DELETE FROM lesson_completions WHERE lesson_id = $1', [row.id]);
    await tx.execute('DELETE FROM quiz_attempts WHERE lesson_id = $1', [row.id]);
    await tx.execute('DELETE FROM attendance_sessions WHERE lesson_id = $1', [row.id]);
    await tx.execute('DELETE FROM lessons WHERE id = $1', [row.id]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'lesson_deleted',
      targetType: 'lesson',
      targetId: row.id,
      details: { title: row.title, programId: row.program_id },
      ip: actor.ip,
    });
  });
}

const QUIZ_SCHEMA: { question: unknown; options: unknown; correctIndex: unknown; explanation: unknown; id: unknown } = {
  question: 'string',
  options: 'array',
  correctIndex: 'number',
  explanation: 'string',
  id: 'string',
};

/** Une auto-évaluation se compose de questions à options, bornées. */
export function validateQuiz(value: unknown): void {
  if (!Array.isArray(value)) throw badRequest('Une auto-évaluation est une liste de questions.');
  if (value.length === 0) throw badRequest('Une auto-évaluation demande au moins une question.');
  if (value.length > 50) throw badRequest('Une auto-évaluation compte au plus 50 questions.');
  value.forEach((question, index) => {
    if (typeof question !== 'object' || question === null) {
      throw badRequest(`Question ${index + 1} : mal formée.`);
    }
    const record = question as Record<string, unknown>;
    for (const field of Object.keys(QUIZ_SCHEMA)) {
      if (record[field] === undefined) throw badRequest(`Question ${index + 1} : champ « ${field} » manquant.`);
    }
    if (typeof record.question !== 'string' || record.question.trim().length === 0 || record.question.length > 500) {
      throw badRequest(`Question ${index + 1} : énoncé requis (500 caractères au plus).`);
    }
    if (
      !Array.isArray(record.options) ||
      record.options.length < 2 ||
      record.options.length > 8 ||
      !record.options.every((option) => typeof option === 'string' && option.length > 0 && option.length <= 200)
    ) {
      throw badRequest(`Question ${index + 1} : deux à huit options, de 200 caractères au plus chacune.`);
    }
    const correct = record.correctIndex;
    if (
      typeof correct !== 'number' ||
      !Number.isInteger(correct) ||
      correct < 0 ||
      correct >= (record.options as string[]).length
    ) {
      throw badRequest(`Question ${index + 1} : l'option correcte doit désigner une des options.`);
    }
    if (typeof record.explanation !== 'string' || record.explanation.length > 1000) {
      throw badRequest(`Question ${index + 1} : explication requise (1 000 caractères au plus).`);
    }
    if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 60) {
      throw badRequest(`Question ${index + 1} : identifiant requis (60 caractères au plus).`);
    }
  });
}

/**
 * Versement du média d'une leçon, contrôlé par son contenu réel. Le média remplace
 * l'ancien, qui est retiré du disque : une leçon n'empile pas les vidéos.
 */
export async function attachLessonMedia(
  db: Db,
  actor: TeachingActor,
  lessonId: number,
  which: 'video' | 'document',
  file: UploadedFile,
): Promise<TeachingLessonDto> {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor, row.program_id);
  const sniffed = await sniffFileType(file.buffer);
  const limit = which === 'video' ? UPLOAD_LIMITS.video : UPLOAD_LIMITS.lessonDocument;
  if (file.buffer.byteLength > limit) {
    throw badRequest(`Fichier trop volumineux : ${Math.round(limit / (1024 * 1024))} Mo au maximum.`);
  }
  const expected: Record<'video' | 'document', string[]> = { video: ['mp4'], document: ['pdf'] };
  if (!sniffed || !expected[which].includes(sniffed)) {
    throw badRequest(
      which === 'video'
        ? 'Ce fichier n’est pas une vidéo MP4 (déterminé d’après son contenu, pas son nom).'
        : 'Ce fichier n’est pas un document PDF (déterminé d’après son contenu, pas son nom).',
    );
  }
  const previousId = which === 'video' ? row.video_media_id : row.document_media_id;
  const media = await storeEncrypted(db, {
    kind: which === 'video' ? 'video' : 'document',
    ownerId: actor.id,
    originalName: file.originalName,
    mime: which === 'video' ? 'video/mp4' : 'application/pdf',
    buffer: file.buffer,
    metadata: { document: which === 'video' ? 'lesson_video' : 'lesson_document', lessonId: row.id },
  });
  await db.execute(
    which === 'video'
      ? 'UPDATE lessons SET video_media_id = $2, updated_at = now() WHERE id = $1'
      : 'UPDATE lessons SET document_media_id = $2, document_title = $3, updated_at = now() WHERE id = $1',
    which === 'video' ? [row.id, media.id] : [row.id, media.id, row.document_title ?? file.originalName.slice(0, 160)],
  );
  // L'ancien média n'appartient qu'à cette leçon : il quitte la base et le disque.
  if (previousId) await deleteMedia(db, previousId);
  await logAudit(db, {
    actorId: actor.id,
    action: which === 'video' ? 'lesson_video_attached' : 'lesson_document_attached',
    targetType: 'lesson',
    targetId: row.id,
    details: { mediaId: media.id, bytes: file.buffer.byteLength },
    ip: actor.ip,
  });
  return lessonDtoOf(await lessonById(db, lessonId));
}

/**
 * Rattachement d'un média déjà téléversé en direct (navigateur → Blob, chiffré côté
 * client). Le média doit appartenir à l'enseignant et être de la bonne nature ; il
 * remplace l'ancien, qui quitte la base et le stockage.
 */
export async function attachLessonMediaFromExisting(
  db: Db,
  actor: TeachingActor,
  lessonId: number,
  which: 'video' | 'document',
  mediaId: number,
): Promise<TeachingLessonDto> {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor, row.program_id);
  const media = await findMedia(db, mediaId);
  if (!media || media.status !== 'ready') throw notFound('Média introuvable ou incomplet.');
  if (media.owner_id !== actor.id) throw forbidden('Ce média n’a pas été téléversé par votre compte.');
  if (media.kind !== which) {
    throw badRequest(
      which === 'video'
        ? 'Ce média n’est pas une vidéo (nature du fichier téléversé inattendue).'
        : 'Ce média n’est pas un document (nature du fichier téléversé inattendue).',
    );
  }
  const previousId = which === 'video' ? row.video_media_id : row.document_media_id;
  await db.execute(
    which === 'video'
      ? 'UPDATE lessons SET video_media_id = $2, updated_at = now() WHERE id = $1'
      : 'UPDATE lessons SET document_media_id = $2, document_title = $3, updated_at = now() WHERE id = $1',
    which === 'video'
      ? [row.id, media.id]
      : [row.id, media.id, row.document_title ?? media.original_name.slice(0, 160)],
  );
  if (previousId) await deleteMedia(db, previousId);
  await logAudit(db, {
    actorId: actor.id,
    action: which === 'video' ? 'lesson_video_attached' : 'lesson_document_attached',
    targetType: 'lesson',
    targetId: row.id,
    details: { mediaId: media.id, bytes: media.size_bytes },
    ip: actor.ip,
  });
  return lessonDtoOf(await lessonById(db, lessonId));
}

/** Ticket de diffusion d'une vidéo de leçon : signé, court, filigrané — et délivré
 * seulement si la leçon est ouverte et déverrouillée pour ce compte. */
export async function streamTicketFor(db: Db, viewer: Express.AuthUser, lessonId: number): Promise<StreamTicketDto> {
  const { resolveLessonContext, assertLessonUnlocked } = await import('./room.ts');
  const context = await resolveLessonContext(db, viewer, lessonId);
  assertLessonUnlocked(context);
  const row = context.lesson;
  if (!row.video_media_id) throw notFound('Cette leçon n’a pas de vidéo.');
  const ticket = issueStreamTicket(row.video_media_id, viewer.id, sessionRefOf(viewer));
  return {
    url: streamUrlOf(ticket),
    expiresAt: ticket.expiresAt.toISOString(),
    watermark: `${viewer.firstName} ${viewer.lastName} · ${viewer.email}`,
  };
}

const sessionRefOf = (viewer: { sessionId?: number }): string => (viewer.sessionId ? String(viewer.sessionId) : '0');
