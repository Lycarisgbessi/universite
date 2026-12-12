import type { Request, Response, Router } from 'express';
import type { OrderDto } from '../../shared/api/payments.ts';
import { readEncrypted } from '../media/store.ts';
import { notFound } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import {
  AdminOrderQuerySchema,
  TransferConfirmSchema,
  TransferListQuerySchema,
  TransferRejectSchema,
  TransferReviewSchema,
  type AdminOrderQuery,
  type TransferConfirmInput,
  type TransferListQuery,
  type TransferReviewInput,
} from '../schemas/finance.ts';
import * as payments from '../services/payments.ts';
import { confirmTransfer, listTransferProofs, reviewTransferProof } from '../services/transfers.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

type AdminOrderDto = OrderDto & { id: number; userId: number; studentName: string; studentEmail: string };

const listOrders: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<AdminOrderQuery>(req, 'query');
  await payments.expireStaleOrders(ctx.db);
  const rows = await payments.searchOrders(ctx.db, { status: query.status, purpose: query.purpose, search: query.q });
  const dtos = await payments.toOrderDtos(ctx.db, rows);
  res.json({
    orders: rows.map((row, index): AdminOrderDto => ({
      ...dtos[index]!,
      id: row.id,
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
    })),
  });
};

/** Virement constaté sur le relevé bancaire (avec ou sans justificatif transmis). */
const confirmOrderTransfer: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<TransferConfirmInput>(req, 'body');
  const result = await confirmTransfer(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  res.json({
    outcome: result.outcome,
    effectApplied: result.outcome === 'confirmed' ? result.effectApplied : null,
  });
};

interface TransferProofDto {
  id: number;
  status: 'pending' | 'accepted' | 'rejected';
  comment: string | null;
  reference: string;
  uploadedAt: string;
  reviewedAt: string | null;
  orderId: number;
  publicId: string;
  userId: number;
  studentName: string;
  studentEmail: string;
  amountGnf: number;
  programTitle: string;
  orderStatus: payments.OrderRow['status'];
  fileUrl: string;
}

const listTransfers: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { status } = validated<TransferListQuery>(req, 'query');
  const rows = await listTransferProofs(ctx.db, status);
  res.json({
    proofs: rows.map((row): TransferProofDto => ({
      id: row.id,
      status: row.status,
      comment: row.review_comment,
      reference: row.reference,
      uploadedAt: row.uploaded_at.toISOString(),
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
      orderId: row.order_id,
      publicId: row.public_id,
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
      amountGnf: row.amount_gnf,
      programTitle: row.program_title,
      orderStatus: row.order_status,
      fileUrl: `/api/admin/transfers/${row.id}/file`,
    })),
  });
};

const transferFile: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const proof = await ctx.db.one<{ media_id: number; order_id: number }>(
    'SELECT media_id, order_id FROM transfer_proofs WHERE id = $1',
    [id],
  );
  if (!proof) throw notFound('Justificatif introuvable.');
  const file = await readEncrypted(ctx.db, proof.media_id);
  if (!file) throw notFound('Justificatif indisponible.');
  const extension = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[file.record.mime] ?? 'bin';
  sendStoredFile(
    res,
    {
      buffer: file.buffer,
      mime: file.record.mime,
      fileName: `justificatif-virement-${proof.order_id}-${id}.${extension}`,
    },
    'attachment',
  );
};

const acceptTransfer: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<TransferReviewInput>(req, 'body');
  const { proof, confirmation } = await reviewTransferProof(
    ctx.db,
    id,
    { decision: 'accept', ...input },
    { id: ctx.userId, ip: ctx.ip },
  );
  res.json({
    status: proof.status,
    outcome: confirmation?.outcome ?? null,
    // Faux quand le règlement a été encaissé sans pouvoir produire son effet : à examiner.
    effectApplied: confirmation?.outcome === 'confirmed' ? confirmation.effectApplied : null,
  });
};

const rejectTransfer: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<{ comment: string }>(req, 'body');
  const { proof } = await reviewTransferProof(
    ctx.db,
    id,
    { decision: 'reject', comment: input.comment },
    { id: ctx.userId, ip: ctx.ip },
  );
  res.json({ status: proof.status });
};

export function financeRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/admin/orders',
      summary: 'Commandes de règlement (service financier)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:read',
      query: AdminOrderQuerySchema,
      handler: listOrders,
    },
    {
      method: 'post',
      path: '/api/admin/orders/:id/confirm-transfer',
      summary: 'Encaisser un virement constaté sur le relevé bancaire',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:confirm_transfer',
      params: IdParams,
      body: TransferConfirmSchema,
      handler: confirmOrderTransfer,
    },
    {
      method: 'get',
      path: '/api/admin/transfers',
      summary: 'Justificatifs de virement transmis par les étudiants',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:read',
      query: TransferListQuerySchema,
      handler: listTransfers,
    },
    {
      method: 'get',
      path: '/api/admin/transfers/:id/file',
      summary: 'Ouvrir un justificatif de virement',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:read',
      params: IdParams,
      handler: transferFile,
    },
    {
      method: 'post',
      path: '/api/admin/transfers/:id/accept',
      summary: 'Accepter un justificatif : le règlement est encaissé',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:confirm_transfer',
      params: IdParams,
      body: TransferReviewSchema,
      handler: acceptTransfer,
    },
    {
      method: 'post',
      path: '/api/admin/transfers/:id/reject',
      summary: 'Refuser un justificatif, avec un motif communiqué à l’étudiant',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'finance:confirm_transfer',
      params: IdParams,
      body: TransferRejectSchema,
      handler: rejectTransfer,
    },
  ];
}

export function mountFinanceRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, financeRouteSpecs(), records);
}
