import type { Request, Response, Router } from 'express';
import { hasPermission } from '../../shared/permissions.ts';
import { config } from '../config.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { getSettings } from '../db/settings.ts';
import { notFound } from '../errors.ts';
import { publicContext, requestContext, type RequestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import { findSandboxSession, sandboxEnabled } from '../payments/sandbox.ts';
import { PublicIdParams } from '../schemas/common.ts';
import {
  OrderCreateSchema,
  SandboxOutcomeSchema,
  TransferProofSchema,
  type OrderCreateInput,
} from '../schemas/payments.ts';
import { simulateSandboxPayment, type SandboxOutcome } from '../services/payment-notifications.ts';
import * as payments from '../services/payments.ts';
import { attachTransferProof } from '../services/transfers.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const createOrder: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated<OrderCreateInput>(req, 'body');
  const { order, reused } = await payments.createOrder(ctx.db, ctx.userId, input);
  const [orderDto] = await payments.toOrderDtos(ctx.db, [order]);
  // Une commande identique déjà ouverte est renvoyée sans en créer une seconde.
  res.status(reused ? 200 : 201).json({ order: orderDto, reused });
};

const listMyOrders: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  await payments.expireStaleOrders(ctx.db);
  res.json({ orders: await payments.toOrderDtos(ctx.db, await payments.listOrders(ctx.db, ctx.userId)) });
};

/** Commande de l'utilisateur connecté : celle d'un autre compte n'existe pas à ses yeux. */
async function ownOrder(ctx: RequestContext, publicId: string): Promise<payments.OrderRow> {
  const order = await payments.findOrderByPublicId(ctx.db, publicId);
  if (!order || order.user_id !== ctx.userId) throw notFound('Commande introuvable.');
  return order;
}

const getMyOrder: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated<{ publicId: string }>(req, 'params');
  await payments.expireStaleOrders(ctx.db);
  const [orderDto] = await payments.toOrderDtos(ctx.db, [await ownOrder(ctx, publicId)]);
  res.json({ order: orderDto });
};

const cancelMyOrder: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated<{ publicId: string }>(req, 'params');
  const [orderDto] = await payments.toOrderDtos(ctx.db, [await payments.cancelOrder(ctx.db, ctx.userId, publicId)]);
  res.json({ order: orderDto });
};

const addTransferProof: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated<{ publicId: string }>(req, 'params');
  const input = validated<{ mediaId: number; reference?: string }>(req, 'body');
  const proof = await attachTransferProof(ctx.db, ctx.userId, publicId, input);
  res.status(201).json({ transferProof: { id: proof.id, status: proof.status } });
};

const listMyPayments: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ payments: await payments.toPaymentDtos(ctx.db, await payments.listPayments(ctx.db, ctx.userId)) });
};

/** Le reçu appartient à son titulaire ; le service financier peut le consulter. */
const receiptPdf: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const payment = await payments.findPaymentById(ctx.db, id);
  if (!payment || (payment.user_id !== ctx.userId && !hasPermission(ctx.user.role, 'finance:read'))) {
    throw notFound('Reçu introuvable.');
  }
  const { receiptMediaId } = await payments.ensurePaymentDocuments(ctx.db, payment.id);
  const pdf = await payments.readOfficialPdf(ctx.db, receiptMediaId);
  if (!pdf) throw notFound('Reçu indisponible.');
  sendStoredFile(res, { ...pdf, mime: 'application/pdf' }, 'inline');
};

/** La facture (avec les coordonnées de virement le cas échéant) appartient à son titulaire. */
const invoicePdf: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const invoice = await payments.findInvoiceById(ctx.db, id);
  if (!invoice || (invoice.user_id !== ctx.userId && !hasPermission(ctx.user.role, 'finance:read'))) {
    throw notFound('Facture introuvable.');
  }
  const pdf = await payments.readOfficialPdf(ctx.db, await payments.ensureInvoiceDocument(ctx.db, invoice.id));
  if (!pdf) throw notFound('Facture indisponible.');
  sendStoredFile(res, { ...pdf, mime: 'application/pdf' }, 'inline');
};

/** Page du prestataire simulé : ce qu'il affiche à l'acheteur, d'après son propre registre. */
const sandboxSummary: Handler = async (req, res) => {
  const { db } = publicContext(req, res);
  const { publicId } = validated<{ publicId: string }>(req, 'params');
  if (!sandboxEnabled()) throw notFound('Page introuvable.');
  const session = await findSandboxSession(db, publicId);
  const order = await payments.findOrderByPublicId(db, publicId);
  if (!session || !order) throw notFound('Paiement d’essai introuvable.');
  const [program, invoice, settings] = await Promise.all([
    findProgram(db, order.program_id),
    db.one<{ label: string }>('SELECT label FROM invoices WHERE id = $1', [order.invoice_id]),
    getSettings(db),
  ]);
  res.json({
    publicId,
    amountGnf: session.amount_gnf,
    currency: 'GNF',
    status: session.status,
    label: invoice?.label ?? 'Règlement',
    programTitle: program?.title ?? '',
    merchantName: settings.organizationName,
    isTest: true,
  });
};

/** Issue choisie sur la page du prestataire simulé ; la plateforme est ensuite notifiée comme avec un vrai prestataire. */
const sandboxPay: Handler = async (req, res) => {
  const { db } = publicContext(req, res);
  const { publicId } = validated<{ publicId: string }>(req, 'params');
  const { outcome } = validated<{ outcome: SandboxOutcome }>(req, 'body');
  const result = await simulateSandboxPayment(db, publicId, outcome);
  res.json({
    outcome: result.outcome,
    paid: result.paid,
    returnUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${publicId}&issue=${
      result.paid ? 'success' : outcome
    }`,
  });
};

export function paymentRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/me/orders',
      summary:
        'Créer une commande de règlement (montant fixé par le serveur) ; une commande identique ouverte est renvoyée',
      tags: ['Espace personnel'],
      auth: 'session',
      body: OrderCreateSchema,
      handler: createOrder,
    },
    {
      method: 'get',
      path: '/api/me/orders',
      summary: 'Mes commandes de règlement et leur état',
      tags: ['Espace personnel'],
      auth: 'session',
      handler: listMyOrders,
    },
    {
      method: 'get',
      path: '/api/me/orders/:publicId',
      summary: 'Une de mes commandes (suivi du règlement)',
      tags: ['Espace personnel'],
      auth: 'session',
      params: PublicIdParams,
      handler: getMyOrder,
    },
    {
      method: 'post',
      path: '/api/me/orders/:publicId/cancel',
      summary: 'Annuler ma commande non réglée',
      tags: ['Espace personnel'],
      auth: 'session',
      params: PublicIdParams,
      handler: cancelMyOrder,
    },
    {
      method: 'post',
      path: '/api/me/orders/:publicId/transfer-proof',
      summary: 'Transmettre le justificatif d’un virement bancaire',
      tags: ['Espace personnel'],
      auth: 'session',
      params: PublicIdParams,
      body: TransferProofSchema,
      handler: addTransferProof,
    },
    {
      method: 'get',
      path: '/api/me/payments',
      summary: 'Mes règlements encaissés et leurs reçus',
      tags: ['Espace personnel'],
      auth: 'session',
      handler: listMyPayments,
    },
    {
      method: 'get',
      path: '/api/me/payments/:id/receipt.pdf',
      summary: 'Reçu officiel au format PDF',
      tags: ['Espace personnel'],
      auth: 'session',
      params: IdParams,
      handler: receiptPdf,
    },
    {
      method: 'get',
      path: '/api/me/invoices/:id.pdf',
      summary: 'Facture au format PDF',
      tags: ['Espace personnel'],
      auth: 'session',
      params: IdParams,
      handler: invoicePdf,
    },
    {
      method: 'get',
      path: '/api/payments/sandbox/:publicId',
      summary: 'Prestataire simulé : récapitulatif du paiement d’essai (démonstration et tests uniquement)',
      tags: ['Prestataire simulé'],
      auth: 'public',
      params: PublicIdParams,
      handler: sandboxSummary,
    },
    {
      method: 'post',
      path: '/api/payments/sandbox/:publicId',
      summary: 'Prestataire simulé : issue du paiement d’essai, puis notification signée à la plateforme',
      tags: ['Prestataire simulé'],
      auth: 'public',
      params: PublicIdParams,
      body: SandboxOutcomeSchema,
      handler: sandboxPay,
    },
  ];
}

export function mountPaymentRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, paymentRouteSpecs(), records);
}
