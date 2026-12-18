import type { ConversationDto, MessageDto } from '../../shared/api/content.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import type { Db } from '../db/client.ts';
import * as contentRepo from '../db/repositories/content.ts';
import type { ConversationRow } from '../db/repositories/content.ts';
import { badRequest, forbidden, notFound, tooManyRequests } from '../errors.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { displayName } from '../lib/serializers.ts';
import { isProgramStaff, resolveRoomAccess, type RoomViewer } from './room.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { logAudit } from './audit-log.ts';

/**
 * Messagerie entre un étudiant et l'équipe de sa formation. Un fil par formation ;
 * l'équipe y répond, le rythme d'envoi est borné, chacun est prévenu par e-mail.
 */

const MAX_BODY_LENGTH = 2000;
const MESSAGES_PER_MINUTE = 30;

const nameOf = (row: { first_name: string | null; last_name: string | null; anonymized_at: Date | null }): string =>
  displayName({ first_name: row.first_name ?? '', last_name: row.last_name ?? '', anonymized_at: row.anonymized_at });

const toMessageDto = (row: contentRepo.MessageRow, senderName: string, senderIsStaff: boolean): MessageDto => ({
  id: row.id,
  senderId: row.sender_id,
  senderName,
  senderIsStaff,
  body: row.body,
  readAt: row.read_at ? row.read_at.toISOString() : null,
  createdAt: row.created_at.toISOString(),
});

const senderNameOf = async (db: Db, senderId: number): Promise<string> => {
  const row = await db.one<{ first_name: string; last_name: string; anonymized_at: Date | null }>(
    'SELECT first_name, last_name, anonymized_at FROM users WHERE id = $1',
    [senderId],
  );
  return row ? nameOf(row) : 'Compte supprimé';
};

const isStaff = (viewer: RoomViewer): boolean => hasPermission(viewer.role, 'messaging:read_program');

/** Accès au fil d'une formation : l'étudiant y a accès, l'équipe l'anime. */
async function assertConversationAccess(
  db: Db,
  viewer: RoomViewer,
  conversation: ConversationRow,
): Promise<'student' | 'staff'> {
  const program = await findProgram(db, conversation.program_id);
  if (!program) throw notFound('Formation introuvable.');
  if (conversation.student_id === viewer.id) {
    const access = await resolveRoomAccess(db, viewer, program);
    if (access.viewer === 'staff') return 'staff';
    return 'student';
  }
  if (isStaff(viewer) && (await isProgramStaff(db, viewer, conversation.program_id))) return 'staff';
  throw forbidden('Cette messagerie ne vous est pas destinée.');
}

async function conversationOf(db: Db, programId: number, studentId: number): Promise<ConversationRow> {
  const existing = await contentRepo.findConversation(db, programId, studentId);
  if (existing) return existing;
  const created = await contentRepo.insertConversation(db, programId, studentId);
  if (!created) throw new Error('Conversation non ouverte.');
  return created;
}

/** Fil d'un étudiant avec l'équipe d'une formation. */
export async function studentThread(db: Db, viewer: RoomViewer, programId: number): Promise<MessageDto[]> {
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  const access = await resolveRoomAccess(db, viewer, program);
  if (access.viewer !== 'student') return [];
  const conversation = await conversationOf(db, programId, viewer.id);
  await contentRepo.markConversationRead(db, conversation.id, viewer.id);
  const rows = await contentRepo.listMessages(db, conversation.id);
  const messages: MessageDto[] = [];
  for (const row of rows) {
    messages.push(toMessageDto(row, await senderNameOf(db, row.sender_id), row.sender_id !== viewer.id));
  }
  return messages;
}

/** Fil d'un étudiant, tel que l'équipe le lit, marqué lu. */
export async function staffThread(
  db: Db,
  viewer: RoomViewer,
  programId: number,
  studentId: number,
): Promise<MessageDto[]> {
  const conversation = await contentRepo.findConversation(db, programId, studentId);
  if (!conversation) throw notFound('Aucune messagerie pour cet étudiant dans cette formation.');
  await assertConversationAccess(db, viewer, conversation);
  await contentRepo.markConversationRead(db, conversation.id, viewer.id);
  const rows = await contentRepo.listMessages(db, conversation.id);
  const messages: MessageDto[] = [];
  for (const row of rows) {
    // Un message de l'étudiant vient de l'équipe vue du fil : l'attributions suivent le titulaire du fil.
    messages.push(toMessageDto(row, await senderNameOf(db, row.sender_id), row.sender_id !== conversation.student_id));
  }
  return messages;
}

export interface SentMessage {
  message: MessageDto;
  conversationId: number;
}

/** Envoi d'un message, borné en rythme, avec prévenu de l'autre bord. */
export async function sendMessage(
  db: Db,
  viewer: RoomViewer & { ip: string },
  programId: number,
  body: string,
  studentId?: number,
): Promise<SentMessage> {
  const trimmed = body.trim();
  if (trimmed.length === 0) throw badRequest('Un message vide ne s’envoie pas.');
  if (trimmed.length > MAX_BODY_LENGTH) {
    throw badRequest(`Un message compte au plus ${MAX_BODY_LENGTH} caractères.`);
  }
  const staffSending = studentId !== undefined;
  let conversation: ConversationRow;
  if (staffSending) {
    const existing = await contentRepo.findConversation(db, programId, studentId);
    if (!existing) throw notFound('Aucune messagerie pour cet étudiant dans cette formation.');
    await assertConversationAccess(db, viewer, existing);
    conversation = existing;
  } else {
    const program = await findProgram(db, programId);
    if (!program) throw notFound('Formation introuvable.');
    const access = await resolveRoomAccess(db, viewer, program);
    if (access.viewer !== 'student') throw forbidden('L’équipe écrit depuis son propre écran.');
    conversation = await conversationOf(db, programId, viewer.id);
  }
  const limit = await consumeRateLimit(db, `messaging:${conversation.id}:${viewer.id}`, MESSAGES_PER_MINUTE, 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de messages en un instant : laissez filer un peu de temps.', limit.retryAfterSeconds);
  }
  const outcome = await db.tx(async (tx) => {
    await contentRepo.lockConversation(tx, conversation.id);
    const inserted = await contentRepo.insertMessage(tx, conversation.id, viewer.id, trimmed);
    await contentRepo.touchConversation(tx, conversation.id);
    await logAudit(tx, {
      actorId: viewer.id,
      action: 'message_sent',
      targetType: 'conversation',
      targetId: conversation.id,
      ip: viewer.ip,
    });
    const recipient = await tx.one<{ email: string; first_name: string }>(
      `SELECT u.email, u.first_name FROM conversations c
       JOIN users u ON u.id = CASE WHEN $2 = c.student_id
         THEN (SELECT pt.user_id FROM program_teachers pt WHERE pt.program_id = c.program_id ORDER BY pt.is_main DESC, pt.user_id LIMIT 1)
         ELSE c.student_id END
       WHERE c.id = $1`,
      [conversation.id, viewer.id],
    );
    if (recipient) {
      const sender = await senderNameOf(db, viewer.id);
      const rendered = renderEmail({
        title: staffSending ? 'Réponse de votre formation' : 'Nouveau message d’un étudiant',
        greetingName: recipient.first_name,
        intro: `${sender} vous a écrit dans la messagerie de votre formation.`,
        paragraphs: [trimmed.slice(0, 300)],
        buttonLabel: 'Ouvrir la messagerie',
        buttonUrl: '/espace-personnel/messagerie',
      });
      await enqueueEmail(tx, {
        recipientEmail: recipient.email,
        recipientName: recipient.first_name,
        templateKey: 'notification',
        subject: rendered.subject,
        htmlBody: rendered.htmlBody,
        textBody: rendered.textBody,
      });
    }
    return inserted;
  });
  return {
    message: toMessageDto(outcome, await senderNameOf(db, viewer.id), staffSending),
    conversationId: conversation.id,
  };
}

/** Conversations d'un étudiant, toutes formations. */
export async function studentConversations(db: Db, viewer: RoomViewer): Promise<ConversationDto[]> {
  const rows = await contentRepo.listConversationsOfStudent(db, viewer.id);
  return rows.map((row) => ({
    programId: row.program_id,
    programTitle: row.program_title,
    programCode: row.program_code,
    studentId: viewer.id,
    studentName: '',
    studentEmail: '',
    lastMessageAt: row.last_message_at.toISOString(),
    unreadCount: row.unread_count,
  }));
}

/** Conversations d'une formation, pour l'équipe qui la conduit. */
export async function staffConversations(db: Db, viewer: RoomViewer, programId: number): Promise<ConversationDto[]> {
  if (!isStaff(viewer) || !(await isProgramStaff(db, viewer, programId))) {
    throw forbidden('Seule l’équipe de cette formation lit ses messageries.');
  }
  const rows = await contentRepo.listConversationsOfProgram(db, programId);
  return rows.map((row) => ({
    programId: row.program_id,
    programTitle: row.program_title,
    programCode: row.program_code,
    studentId: row.student_id,
    studentName: nameOf({
      first_name: row.student_first_name,
      last_name: row.student_last_name,
      anonymized_at: row.student_anonymized_at,
    }),
    studentEmail: row.student_email ?? '',
    lastMessageAt: row.last_message_at.toISOString(),
    unreadCount: row.unread_count,
  }));
}
