import type { Request, Response, Router } from 'express';
import { ADMISSION_DOCUMENT_LABELS } from '../../shared/catalog.ts';
import type { AdmissionDocumentType } from '../../shared/catalog.ts';
import type { AdmissionDto } from '../../shared/api/admissions.ts';
import * as admissions from '../db/repositories/admissions.ts';
import { readEncrypted } from '../media/store.ts';
import { notFound } from '../errors.ts';
import { requestContext, type RequestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import { slugify } from '../lib/slug.ts';
import {
  AdmissionCreateSchema,
  AdmissionDecisionSchema,
  AdmissionDocumentReviewSchema,
  AdmissionDocumentsSchema,
  AdmissionListQuerySchema,
  type AdmissionCreateInput,
  type AdmissionDecisionInput,
  type AdmissionDocumentReviewInput,
  type AdmissionDocumentsInput,
  type AdmissionListQuery,
} from '../schemas/admissions.ts';
import {
  addAdmissionDocuments,
  admissionOwnedBy,
  createAdmission,
  decideAdmission,
  reviewAdmissionDocument,
  toAdmissionDtos,
} from '../services/admissions.ts';
import { logAudit } from '../services/audit-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/** Envoie une pièce versée par un étudiant, déchiffrée pour son propriétaire ou pour la scolarité. */
async function sendDocumentFile(ctx: RequestContext, res: Response, documentId: number, prefix: string): Promise<void> {
  const document = await ctx.db.one<admissions.AdmissionDocumentRow & { user_id: number }>(
    `SELECT d.*, a.user_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id
     WHERE d.id = $1`,
    [documentId],
  );
  if (!document) throw notFound('Pièce justificative introuvable.');
  const file = await readEncrypted(ctx.db, document.media_id);
  if (!file) throw notFound('Pièce justificative indisponible.');
  const label = ADMISSION_DOCUMENT_LABELS[document.doc_type as AdmissionDocumentType] ?? 'piece';
  const name = `${slugify(label) || 'piece'}-${document.admission_id}.${EXTENSIONS[file.record.mime] ?? 'bin'}`;
  sendStoredFile(res, { buffer: file.buffer, mime: file.record.mime, fileName: `${prefix}-${name}` }, 'attachment');
}

const create: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated<AdmissionCreateInput>(req, 'body');
  const row = await createAdmission(ctx.db, ctx.userId, input);
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.status(201).json({ admission });
};

const listMine: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ admissions: await toAdmissionDtos(ctx.db, await admissions.listAdmissionsForUser(ctx.db, ctx.userId)) });
};

const getMine: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const [admission] = await toAdmissionDtos(ctx.db, [await admissionOwnedBy(ctx.db, id, ctx.userId)]);
  res.json({ admission });
};

const addDocuments: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<AdmissionDocumentsInput>(req, 'body');
  const [admission] = await toAdmissionDtos(ctx.db, [
    await addAdmissionDocuments(ctx.db, ctx.userId, id, input.documents),
  ]);
  res.json({ admission });
};

const myDocumentFile: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const document = await ctx.db.one<{ user_id: number }>(
    'SELECT a.user_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id WHERE d.id = $1',
    [id],
  );
  // La pièce d'un autre compte n'existe pas à ses yeux.
  if (!document || document.user_id !== ctx.userId) throw notFound('Pièce justificative introuvable.');
  await sendDocumentFile(ctx, res, id, 'ma-piece');
};

type AdminAdmissionDto = AdmissionDto & { studentId: number; studentName: string; studentEmail: string };

const listForAdmin: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<AdmissionListQuery>(req, 'query');
  const rows = await admissions.listAdmissions(ctx.db, {
    status: query.status,
    programId: query.programId,
    search: query.q,
  });
  const dtos = await toAdmissionDtos(ctx.db, rows);
  res.json({
    admissions: rows.map((row, index): AdminAdmissionDto => ({
      ...dtos[index]!,
      studentId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
    })),
  });
};

const getForAdmin: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const row = await admissions.findAdmissionById(ctx.db, id);
  if (!row) throw notFound('Dossier d’admission introuvable.');
  const student = await ctx.db.one<{ first_name: string; last_name: string; email: string }>(
    'SELECT first_name, last_name, email FROM users WHERE id = $1',
    [row.user_id],
  );
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.json({
    admission: {
      ...admission,
      studentId: row.user_id,
      studentName: student ? `${student.first_name} ${student.last_name}` : 'Compte supprimé',
      studentEmail: student?.email ?? '',
    },
  });
};

const reviewDocument: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<AdmissionDocumentReviewInput>(req, 'body');
  const { admission, document } = await reviewAdmissionDocument(ctx.db, id, input, {
    id: ctx.userId,
    ip: ctx.ip,
  });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: 'admission_document.reviewed',
    targetType: 'admission_document',
    targetId: id,
    details: { admissionId: admission.id, status: input.status, comment: input.comment?.trim() || null },
    ip: ctx.ip,
  });
  const [admissionDto] = await toAdmissionDtos(ctx.db, [admission]);
  res.json({
    admission: admissionDto,
    document: admissionDto?.documents.find((candidate) => candidate.id === document.id) ?? null,
  });
};

const decide: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<AdmissionDecisionInput>(req, 'body');
  const row = await decideAdmission(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: 'admission.decided',
    targetType: 'admission',
    targetId: id,
    details: { decision: input.decision, comment: input.comment?.trim() || null },
    ip: ctx.ip,
  });
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.json({ admission });
};

const adminDocumentFile: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  await sendDocumentFile(ctx, res, id, 'piece-dossier');
};

export function admissionRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/me/admissions',
      summary: 'Déposer un dossier d’admission à un cursus',
      tags: ['Espace personnel'],
      auth: 'session',
      body: AdmissionCreateSchema,
      handler: create,
    },
    {
      method: 'get',
      path: '/api/me/admissions',
      summary: 'Mes dossiers d’admission',
      tags: ['Espace personnel'],
      auth: 'session',
      handler: listMine,
    },
    {
      method: 'get',
      path: '/api/me/admissions/:id',
      summary: 'Un de mes dossiers d’admission',
      tags: ['Espace personnel'],
      auth: 'session',
      params: IdParams,
      handler: getMine,
    },
    {
      method: 'post',
      path: '/api/me/admissions/:id/documents',
      summary: 'Compléter mon dossier avec de nouvelles pièces',
      tags: ['Espace personnel'],
      auth: 'session',
      params: IdParams,
      body: AdmissionDocumentsSchema,
      handler: addDocuments,
    },
    {
      method: 'get',
      path: '/api/me/admissions/documents/:id/file',
      summary: 'Télécharger une pièce de mon dossier',
      tags: ['Espace personnel'],
      auth: 'session',
      params: IdParams,
      handler: myDocumentFile,
    },
    {
      method: 'get',
      path: '/api/admin/admissions',
      summary: 'Dossiers d’admission à examiner (scolarité)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'admissions:read',
      query: AdmissionListQuerySchema,
      handler: listForAdmin,
    },
    {
      method: 'get',
      path: '/api/admin/admissions/:id',
      summary: 'Détail d’un dossier d’admission',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'admissions:read',
      params: IdParams,
      handler: getForAdmin,
    },
    {
      method: 'get',
      path: '/api/admin/admission-documents/:id/file',
      summary: 'Ouvrir une pièce versée par un candidat',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'admissions:read',
      params: IdParams,
      handler: adminDocumentFile,
    },
    {
      method: 'patch',
      path: '/api/admin/admission-documents/:id',
      summary: 'Accepter une pièce, ou la refuser avec un motif',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'admissions:decide',
      params: IdParams,
      body: AdmissionDocumentReviewSchema,
      handler: reviewDocument,
    },
    {
      method: 'post',
      path: '/api/admin/admissions/:id/decision',
      summary: 'Décider d’un dossier : admission validée, ou refus motivé',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'admissions:decide',
      params: IdParams,
      body: AdmissionDecisionSchema,
      handler: decide,
    },
  ];
}

export function mountAdmissionRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, admissionRouteSpecs(), records);
}
