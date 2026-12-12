import path from 'node:path';
import type { Request, Response, Router } from 'express';
import { ACTIVE_PAYMENT_METHODS } from '../../shared/payments.ts';
import * as admissions from '../db/repositories/admissions.ts';
import * as enrollments from '../db/repositories/enrollments.ts';
import { getSettings } from '../db/settings.ts';
import { config } from '../config.ts';
import { badRequest } from '../errors.ts';
import { requestContext } from '../http/context.ts';
import { registerRoutes, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { UPLOAD_LIMITS } from '../lib/constants.ts';
import { storeEncrypted } from '../media/store.ts';
import { sniffFileType, uploadMiddleware, uploadedFile, type SniffedType } from '../media/upload.ts';
import { toAdmissionDtos } from '../services/admissions.ts';
import { toEnrollmentDtos } from '../services/enrollments.ts';
import { listOrders, listPayments, toOrderDtos, toPaymentDtos } from '../services/payments.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

/** Vue d'ensemble de l'espace personnel : dossiers, inscriptions, commandes et reçus. */
const overview: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const settings = await getSettings(ctx.db);
  const [admissionRows, enrollmentRows, orderRows, paymentRows] = await Promise.all([
    admissions.listAdmissionsForUser(ctx.db, ctx.userId),
    enrollments.listEnrollments(ctx.db, ctx.userId),
    listOrders(ctx.db, ctx.userId),
    listPayments(ctx.db, ctx.userId),
  ]);
  const [admissionDtos, enrollmentDtos, orderDtos, paymentDtos] = await Promise.all([
    toAdmissionDtos(ctx.db, admissionRows),
    toEnrollmentDtos(ctx.db, ctx.userId, enrollmentRows, settings),
    toOrderDtos(ctx.db, orderRows),
    toPaymentDtos(ctx.db, paymentRows),
  ]);
  res.json({
    user: {
      id: ctx.user.id,
      firstName: ctx.user.firstName,
      lastName: ctx.user.lastName,
      phone: ctx.user.phone,
      email: ctx.user.email,
      role: ctx.user.role,
      academicStatus: ctx.user.academicStatus,
    },
    admissions: admissionDtos,
    enrollments: enrollmentDtos,
    orders: orderDtos,
    payments: paymentDtos,
    paymentOptions: {
      methods: ACTIVE_PAYMENT_METHODS,
      onlineEnabled: config.PAYMENT_PROVIDER !== 'bank_only',
      sandbox: config.PAYMENT_PROVIDER === 'sandbox',
      transferEnabled: Boolean(settings.transferBeneficiary && settings.transferBankAccount),
    },
  });
};

const DOCUMENT_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' } as const;

/** Nom de fichier sûr au téléchargement : nom d'origine nettoyé, extension d'après le contenu réel. */
function downloadName(originalName: string, type: SniffedType): string {
  // Les navigateurs envoient le nom en UTF-8 ; il arrive décodé à tort en Latin-1.
  const decoded = /[\u0080-\u00ff]/.test(originalName)
    ? Buffer.from(originalName, 'latin1').toString('utf8')
    : originalName;
  // Seule la partie significative du nom est gardée : ni chemin, ni double extension.
  const stem = path.basename(decoded).split('.')[0] ?? '';
  const base = stem
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .slice(0, 80);
  return `${base || 'document'}.${type}`;
}

/**
 * Reçoit une pièce justificative (dossier d'admission ou justificatif de virement) et la range
 * chiffrée. Sa nature est déterminée par ses premiers octets, jamais par son nom ni par le type
 * déclaré par le navigateur. Le fichier ne devient utile qu'une fois rattaché à un dossier ou
 * à une commande.
 */
function userDocumentUpload(kind: 'admission_document' | 'transfer_proof', label: string): Handler {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const file = uploadedFile(req);
    const type = await sniffFileType(file.buffer);
    const mime = type && type in DOCUMENT_TYPES ? DOCUMENT_TYPES[type as keyof typeof DOCUMENT_TYPES] : null;
    if (!type || !mime) {
      throw badRequest(`Format non pris en charge pour ${label} : PDF, JPEG ou PNG attendu.`);
    }
    const media = await storeEncrypted(ctx.db, {
      kind,
      ownerId: ctx.userId,
      originalName: downloadName(file.originalName, type),
      mime,
      buffer: file.buffer,
    });
    res.status(201).json({ mediaId: media.id, fileName: media.original_name, sizeBytes: media.size_bytes });
  };
}

export function accountRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/me/overview',
      summary: 'Espace personnel : dossiers d’admission, inscriptions, commandes et reçus',
      tags: ['Espace personnel'],
      auth: 'session',
      handler: overview,
    },
    {
      method: 'post',
      path: '/api/uploads/admission-document',
      summary: 'Verser une pièce de dossier d’admission (PDF, JPEG, PNG ; 5 Mo maximum)',
      tags: ['Espace personnel'],
      auth: 'session',
      middleware: [uploadMiddleware(UPLOAD_LIMITS.admissionDocument, 'file')],
      handler: userDocumentUpload('admission_document', 'la pièce du dossier d’admission'),
    },
    {
      method: 'post',
      path: '/api/uploads/transfer-proof',
      summary: 'Verser un justificatif de virement (PDF, JPEG, PNG ; 5 Mo maximum)',
      tags: ['Espace personnel'],
      auth: 'session',
      middleware: [uploadMiddleware(UPLOAD_LIMITS.transferProof, 'file')],
      handler: userDocumentUpload('transfer_proof', 'le justificatif de virement'),
    },
  ];
}

export function mountAccountRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, accountRouteSpecs(), records);
}
