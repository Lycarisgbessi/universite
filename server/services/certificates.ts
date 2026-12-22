import { randomBytes } from 'node:crypto';
import {
  CERTIFICATE_TITLES,
  drawVerificationSuffix,
  hoursFromSeconds,
  parseVerificationCode,
  verificationCodeOf,
  type CertificateDocType,
} from '../../shared/examRules.ts';
import { computeAttendancePercent } from '../../shared/academicRules.ts';
import type {
  CertificateDto,
  CertificatePayloadDto as CertificatePayload,
  CertificateVerificationDto,
  VerificationKeyDto,
} from '../../shared/api/exams.ts';
import { hasPermission } from '../../shared/permissions.ts';
import type { Settings } from '../../shared/settings.ts';
import { config } from '../config.ts';
import {
  derivePublicKeyPem,
  payloadHash,
  publicKeyFingerprint,
  signJson,
  verifyJsonSignature,
} from '../crypto/signatures.ts';
import { getSecrets } from '../crypto/secrets.ts';
import type { Db } from '../db/client.ts';
import * as certificates from '../db/repositories/certificates.ts';
import type { CertificateViewRow } from '../db/repositories/certificates.ts';
import { attendanceTotals, findEnrollment } from '../db/repositories/enrollments.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { getSettings } from '../db/settings.ts';
import { conflict, forbidden, notFound, unprocessable } from '../errors.ts';
import { renderCertificatePdf } from '../lib/academic-pdfs.ts';
import { allocateDocumentNumber } from '../lib/documents.ts';
import { displayName, type ProgramRow } from '../lib/serializers.ts';
import { findMedia, readEncrypted, storeEncrypted } from '../media/store.ts';
import { logAudit } from './audit-log.ts';
import { sendCertificateIssued, sendCertificateRevoked } from './exam-mails.ts';
import { alertAdmins, logSecurityEvent } from './security-log.ts';
import type { RoomViewer } from './room.ts';

/**
 * Certificats, diplômes et attestations : délivrés par la plateforme, signés électroniquement
 * (Ed25519), vérifiables par tous. La clé privée ne quitte jamais le serveur ; la clé publique
 * est publiée, pour qui veut vérifier un document sans dépendre de la plateforme.
 */

export interface CertificateFacts {
  docType: CertificateDocType;
  userId: number;
  holder: { first_name: string; last_name: string };
  program: ProgramRow;
  mention: string | null;
  finalScore: number | null;
  attendanceRate: number;
  hoursFollowed: number | null;
  examDate: Date | null;
  /** Membre de l'équipe qui autorise la délivrance ; l'intéressé lui-même pour une attestation. */
  actorId: number | null;
  settings: Settings;
}

const publicKeyPem = (): string => derivePublicKeyPem(getSecrets().certificateSigningKey);

export function verificationKey(): VerificationKeyDto {
  const publicKey = publicKeyPem();
  return {
    algorithm: 'Ed25519',
    publicKeyPem: publicKey,
    fingerprint: publicKeyFingerprint(publicKey),
    canonicalization: 'JSON canonique (clés triées, sans espacement), encodé en UTF-8 ; signature Ed25519 en base 64.',
  };
}

/**
 * Délivre et signe un certificat, dans la transaction qui l'autorise. Le document PDF en est
 * dérivé ensuite : il se régénère à l'identique, le certificat signé reste la référence.
 */
export async function issueCertificate(tx: Db, facts: CertificateFacts): Promise<CertificateViewRow> {
  const issuedAt = new Date();
  const number = await allocateDocumentNumber(tx, 'CERT', issuedAt.getUTCFullYear());
  const payload: CertificatePayload = {
    v: 1,
    number,
    docType: facts.docType,
    holder: displayName(facts.holder),
    program: {
      code: facts.program.code,
      title: facts.program.title,
      level: facts.program.level,
      type: facts.program.type,
    },
    organization: facts.settings.organizationName,
    issuedAt: issuedAt.toISOString(),
    mention: facts.mention,
    finalScore: facts.finalScore,
    totalHours: facts.program.total_hours,
    attendanceRate: facts.attendanceRate,
    hoursFollowed: facts.hoursFollowed,
    examDate: facts.examDate ? facts.examDate.toISOString().slice(0, 10) : null,
  };
  const row = await certificates.insertCertificate(tx, {
    certificate_number: number,
    user_id: facts.userId,
    program_id: facts.program.id,
    doc_type: facts.docType,
    issued_at: issuedAt,
    mention: facts.mention,
    final_score: facts.finalScore,
    total_hours: facts.program.total_hours,
    attendance_rate: facts.attendanceRate,
    hours_followed: facts.hoursFollowed,
    payload_json: payload,
    signature: signJson(payload, getSecrets().certificateSigningKey),
    verification_suffix: drawVerificationSuffix((count) => randomBytes(count)),
  });
  const view = await certificates.findCertificateView(tx, row.id);
  if (!view) throw new Error('Certificat délivré mais introuvable.');
  // Un diplôme ou un certificat délivré fait de son porteur un diplômé ; une attestation
  // ne juge aucune réussite et ne change rien à son statut.
  if (facts.docType !== 'attestation_assiduite') {
    await tx.execute(
      `UPDATE users SET academic_status = 'diplome', updated_at = now()
       WHERE id = $1 AND academic_status <> 'diplome'`,
      [facts.userId],
    );
  }
  await logAudit(tx, {
    actorId: facts.actorId,
    action: 'certificate_issued',
    targetType: 'certificate',
    targetId: view.id,
    details: { number, docType: facts.docType, userId: facts.userId, programId: facts.program.id },
  });
  return view;
}

/** Vérifie qu'un contenu signé est bien celui qu'a signé la clé de l'établissement. */
export function signatureIsValid(row: { payload_json: unknown; signature: string }): boolean {
  return verifyJsonSignature(row.payload_json, row.signature, publicKeyPem());
}

export const contentHashOf = (row: { payload_json: unknown }): string => payloadHash(row.payload_json);

export const verificationUrlOf = (row: { certificate_number: string; verification_suffix: string }): string =>
  `${config.APP_URL}/verifier?code=${encodeURIComponent(verificationCodeOf(row.certificate_number, row.verification_suffix))}`;

/** Produit le PDF d'un certificat s'il manque (délivrance, ou régénération après incident). */
export async function ensureCertificatePdf(db: Db, row: CertificateViewRow): Promise<number> {
  if (row.pdf_media_id && (await findMedia(db, row.pdf_media_id))) return row.pdf_media_id;
  const payload = row.payload_json as CertificatePayload;
  const pdf = await renderCertificatePdf({
    certificateNumber: row.certificate_number,
    verificationCode: verificationCodeOf(row.certificate_number, row.verification_suffix),
    verificationUrl: verificationUrlOf(row),
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    holderName: payload.holder,
    programTitle: payload.program.title,
    programLevel: payload.program.level,
    issuedAt: row.issued_at,
    mention: row.mention,
    finalScore: row.final_score,
    totalHours: row.total_hours,
    attendanceRate: row.attendance_rate,
    hoursFollowed: row.hours_followed,
    examDate: payload.examDate ? new Date(`${payload.examDate}T12:00:00Z`) : null,
    keyFingerprint: publicKeyFingerprint(publicKeyPem()),
    contentHash: contentHashOf(row),
    settings: await getSettings(db),
  });
  const media = await storeEncrypted(db, {
    kind: 'pdf',
    ownerId: row.user_id,
    originalName: `${row.doc_type}-${row.certificate_number}.pdf`,
    mime: 'application/pdf',
    buffer: pdf,
    metadata: { document: 'certificate', certificateId: row.id, certificateNumber: row.certificate_number },
  });
  await db.execute('UPDATE certificates SET pdf_media_id = $2 WHERE id = $1', [row.id, media.id]);
  return media.id;
}

export function toCertificateDto(row: CertificateViewRow): CertificateDto {
  const payload = row.payload_json as CertificatePayload;
  return {
    id: row.id,
    certificateNumber: row.certificate_number,
    verificationCode: verificationCodeOf(row.certificate_number, row.verification_suffix),
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    holderName: displayName({
      first_name: row.holder_first_name,
      last_name: row.holder_last_name,
      anonymized_at: row.holder_anonymized_at,
    }),
    program: {
      id: row.program_id,
      code: row.program_code,
      title: row.program_title,
      level: row.program_level,
      type: row.program_type,
    },
    issuedAt: row.issued_at.toISOString(),
    mention: row.mention,
    finalScore: row.final_score,
    totalHours: row.total_hours,
    attendanceRate: row.attendance_rate,
    hoursFollowed: row.hours_followed,
    examDate: payload.examDate,
    status: row.status,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    revocationReason: row.status === 'revoked' ? row.revocation_reason : null,
  };
}

/** Certificats d'un compte, tels qu'il les retrouve dans son espace personnel. */
export async function myCertificates(db: Db, userId: number): Promise<CertificateDto[]> {
  return (await certificates.listCertificatesOfUser(db, userId)).map(toCertificateDto);
}

/** Registre des certificats d'une formation, pour la direction pédagogique et l'administration. */
export async function programCertificates(
  db: Db,
  viewer: RoomViewer,
  filter: { programId: number; search: string; page: number; limit: number },
): Promise<{ certificates: CertificateDto[]; total: number; page: number; limit: number }> {
  if (!hasPermission(viewer.role, 'certificates:issue')) throw forbidden();
  const rows = await certificates.listCertificates(db, {
    programId: filter.programId,
    search: filter.search,
    limit: filter.limit,
    offset: (filter.page - 1) * filter.limit,
  });
  return {
    certificates: rows.map(toCertificateDto),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit,
  };
}

/**
 * PDF d'un certificat : son porteur, ou qui peut délivrer les certificats. Rien sinon.
 * Chaque remise du document est tracée.
 */
export async function certificatePdfFor(
  db: Db,
  viewer: RoomViewer,
  certificateId: number,
  trace: { ip: string; userAgent: string; requestId: string },
): Promise<{ buffer: Buffer; fileName: string; mime: string } | null> {
  const row = await certificates.findCertificateView(db, certificateId);
  if (!row) return null;
  const own = row.user_id === viewer.id;
  if (!own && !hasPermission(viewer.role, 'certificates:issue')) return null;
  // Un document retiré ne se remet plus à son porteur : il n'est plus en vigueur.
  // L'administration le relit pour ses archives.
  if (row.status === 'revoked' && own) {
    throw conflict('Ce document a été retiré : il n’est plus en vigueur.');
  }
  const file = await readEncrypted(db, await ensureCertificatePdf(db, row));
  if (!file) throw new Error(`Document du certificat ${row.certificate_number} introuvable.`);
  await logSecurityEvent(db, {
    userId: viewer.id,
    eventType: own ? 'certificate_downloaded' : 'certificate_opened_by_staff',
    details: `Certificat ${row.certificate_number} (${row.doc_type}) : ${own ? 'téléchargé par son porteur' : 'ouvert par un membre de l’équipe'}.`,
    ip: trace.ip,
    userAgent: trace.userAgent,
    requestId: trace.requestId,
  });
  return { buffer: file.buffer, fileName: `${row.doc_type}-${row.certificate_number}.pdf`, mime: file.record.mime };
}

/**
 * Retire un certificat (fraude, erreur de délivrance) : il reste au registre, marqué révoqué,
 * et la vérification publique ne le reconnaît plus. Un nouveau pourra être délivré.
 */
export async function revokeCertificate(
  db: Db,
  actor: RoomViewer & { ip: string; userAgent: string; requestId: string },
  certificateId: number,
  reason: string,
): Promise<CertificateDto> {
  const revoked = await db.tx(async (tx) => {
    const row = await certificates.lockCertificate(tx, certificateId);
    if (!row) throw notFound('Certificat introuvable.');
    if (row.status === 'revoked') throw conflict('Ce certificat est déjà révoqué.');
    await tx.execute(
      `UPDATE certificates SET status = 'revoked', revocation_reason = $2, revoked_at = clock_timestamp(),
         revoked_by = $3 WHERE id = $1`,
      [certificateId, reason, actor.id],
    );
    // Sans autre diplôme ou certificat en vigueur, le porteur n'est plus diplômé : il reprend
    // le statut que lui confère son inscription.
    const stillGraduated = await tx.one(
      `SELECT 1 FROM certificates
       WHERE user_id = $1 AND status = 'valid' AND doc_type <> 'attestation_assiduite'`,
      [row.user_id],
    );
    if (!stillGraduated) {
      await tx.execute(
        `UPDATE users SET academic_status = CASE
             WHEN EXISTS (SELECT 1 FROM enrollments WHERE user_id = $1 AND track = 'certified' AND status <> 'archived')
               THEN 'etudiant_admis'
             WHEN EXISTS (SELECT 1 FROM enrollments WHERE user_id = $1 AND track = 'audit' AND status <> 'archived')
               THEN 'auditeur'
             ELSE 'prospect'
           END,
           updated_at = now()
         WHERE id = $1 AND academic_status = 'diplome'`,
        [row.user_id],
      );
    }
    await logAudit(tx, {
      actorId: actor.id,
      action: 'certificate_revoked',
      targetType: 'certificate',
      targetId: certificateId,
      details: {
        number: row.certificate_number,
        docType: row.doc_type,
        userId: row.user_id,
        programId: row.program_id,
        reason,
      },
      ip: actor.ip,
    });
    const updated = await certificates.findCertificateView(tx, certificateId);
    if (!updated) throw new Error('Certificat révoqué mais introuvable.');
    return updated;
  });
  await logSecurityEvent(db, {
    userId: actor.id,
    eventType: 'certificate_revoked',
    severity: 'warning',
    details: `Certificat ${revoked.certificate_number} révoqué : ${reason}`,
    ip: actor.ip,
    userAgent: actor.userAgent,
    requestId: actor.requestId,
  });
  // Le porteur apprend le retrait, et son motif, par le même canal que la délivrance.
  await sendCertificateRevoked(db, revoked, await getSettings(db));
  return toCertificateDto(revoked);
}

/**
 * Vérification publique. Le numéro seul confirme l'existence, la vigueur et l'authenticité ;
 * le suffixe imprimé sur le document ouvre le détail. Un contenu qui ne vérifie plus contre
 * la clé de l'établissement n'est jamais présenté comme authentique, et l'administration est
 * alertée : c'est le signe d'une base altérée ou d'une clé remplacée.
 */
export async function verifyCertificate(
  db: Db,
  code: string,
  source: { ip: string; userAgent: string },
): Promise<CertificateVerificationDto> {
  const parsed = parseVerificationCode(code);
  const row = parsed ? await certificates.findCertificateByNumber(db, parsed.number) : null;
  if (!parsed || !row) throw notFound('Aucun document ne correspond à ce code de vérification.');

  const payload = row.payload_json as CertificatePayload;
  // Le nom rendu publiquement est celui du compte, pas celui du contenu signé : un compte anonymisé
  // ne se réinscrit dans aucun registre public, alors même que le document signé garde le sien.
  const holderName = displayName({
    first_name: row.holder_first_name,
    last_name: row.holder_last_name,
    anonymized_at: row.holder_anonymized_at,
  });
  const brief = {
    certificateNumber: row.certificate_number,
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    programTitle: row.program_title,
    issuedAt: row.issued_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
  };
  const signed = signatureIsValid(row);
  if (!signed) {
    await alertAdmins(db, {
      key: 'certificate-signature',
      title: 'Signature de certificat non reconnue',
      text: `Le certificat ${row.certificate_number} ne vérifie plus contre la clé de signature de la plateforme.`,
    });
    return { valid: false, status: 'invalid', payload, signature: row.signature, certificate: brief };
  }
  // Un suffixe fautif ressemble à une tentative de lecture indue : il est tracé.
  const suffixMatches = parsed.suffix !== null && parsed.suffix === row.verification_suffix;
  if (parsed.suffix !== null && !suffixMatches) {
    await logSecurityEvent(db, {
      eventType: 'certificate_verification_mismatch',
      ip: source.ip,
      userAgent: source.userAgent,
      details: `Suffixe de vérification erroné pour le certificat ${row.certificate_number}.`,
    });
  }
  const certificate = suffixMatches
    ? {
        ...brief,
        holderName,
        mention: row.mention,
        finalScore: row.final_score,
        totalHours: row.total_hours,
        attendanceRate: row.attendance_rate,
        hoursFollowed: row.hours_followed,
      }
    : brief;
  if (row.status === 'revoked') {
    return { valid: false, status: 'revoked', payload, signature: row.signature, certificate };
  }
  return { valid: true, status: 'valid', payload, signature: row.signature, certificate };
}

export type AttendanceCertificateRefusal = 'not_enrolled' | 'not_auditor' | 'audit_not_ended' | 'no_attendance';

export interface AttendanceCertificateConditions {
  granted: boolean;
  refusal: AttendanceCertificateRefusal | null;
  watchedSeconds: number;
  verifiedSeconds: number;
}

const ATTENDANCE_REFUSALS: Record<AttendanceCertificateRefusal, string> = {
  not_enrolled: 'Vous n’êtes pas inscrit à cette formation.',
  not_auditor: 'L’attestation d’assiduité est réservée à la voie d’audit libre.',
  audit_not_ended: 'Votre période d’audit n’est pas terminée : l’attestation est délivrée à son issue.',
  no_attendance: 'Aucun suivi vérifiable n’est enregistré pour cette formation.',
};

/**
 * Conditions de délivrance d'une attestation d'assiduité, telles que la plateforme les constate :
 * auditeur de la formation, période d'audit terminée, suivi constaté.
 */
export async function attendanceCertificateConditions(
  db: Db,
  userId: number,
  program: ProgramRow,
): Promise<AttendanceCertificateConditions> {
  const none = { granted: false, watchedSeconds: 0, verifiedSeconds: 0 };
  const enrollment = await findEnrollment(db, userId, program.id);
  if (!enrollment) return { ...none, refusal: 'not_enrolled' };
  if (enrollment.track !== 'audit') return { ...none, refusal: 'not_auditor' };
  const totals = (await attendanceTotals(db, [userId])).get(`${userId}:${program.id}`);
  const watchedSeconds = totals?.watched_seconds ?? 0;
  const verifiedSeconds = totals?.verified_seconds ?? 0;
  const period = await db.one<{ ended: boolean }>(
    'SELECT audit_expires_at <= clock_timestamp() AS ended FROM enrollments WHERE id = $1',
    [enrollment.id],
  );
  if (!period?.ended) return { granted: false, refusal: 'audit_not_ended', watchedSeconds, verifiedSeconds };
  if (watchedSeconds <= 0) return { granted: false, refusal: 'no_attendance', watchedSeconds, verifiedSeconds };
  return { granted: true, refusal: null, watchedSeconds, verifiedSeconds };
}

/**
 * Délivre l'attestation d'assiduité d'un auditeur, ou renvoie celle qu'il tient déjà.
 * À appeler dans une transaction : l'inscription est verrouillée, deux demandes simultanées
 * ne délivrent qu'une attestation. Elle atteste du volume suivi et du taux vérifié par la
 * webcam — jamais d'une réussite académique.
 */
export async function issueAttendanceCertificate(
  tx: Db,
  userId: number,
  program: ProgramRow,
  settings: Settings,
): Promise<{ row: CertificateViewRow; issued: boolean }> {
  await tx.execute('SELECT id FROM enrollments WHERE user_id = $1 AND program_id = $2 FOR UPDATE', [
    userId,
    program.id,
  ]);
  const conditions = await attendanceCertificateConditions(tx, userId, program);
  if (!conditions.granted) {
    const refusal: AttendanceCertificateRefusal = conditions.refusal ?? 'not_enrolled';
    throw unprocessable(ATTENDANCE_REFUSALS[refusal], { reason: refusal });
  }
  const existing = await certificates.findValidCertificate(tx, userId, program.id, 'attestation_assiduite');
  if (existing) return { row: existing, issued: false };
  const holder = await tx.one<{ first_name: string; last_name: string }>(
    'SELECT first_name, last_name FROM users WHERE id = $1',
    [userId],
  );
  if (!holder) throw notFound('Compte introuvable.');
  const row = await issueCertificate(tx, {
    docType: 'attestation_assiduite',
    userId,
    holder,
    program,
    mention: null,
    finalScore: null,
    attendanceRate: computeAttendancePercent(conditions.verifiedSeconds, conditions.watchedSeconds),
    hoursFollowed: hoursFromSeconds(conditions.watchedSeconds),
    examDate: null,
    // Une attestation ne constate qu'un suivi : l'intéressé peut la demander lui-même.
    actorId: userId,
    settings,
  });
  return { row, issued: true };
}

/**
 * Attestation demandée par l'auditeur lui-même : délivrée si les conditions sont réunies,
 * ou renvoyée s'il la tient déjà. Rien n'est délivré deux fois.
 */
export async function requestAttendanceCertificate(
  db: Db,
  viewer: RoomViewer,
  programId: number,
): Promise<{ certificate: CertificateDto; issued: boolean }> {
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  const settings = await getSettings(db);
  const outcome = await db.tx(async (tx) => {
    const result = await issueAttendanceCertificate(tx, viewer.id, program, settings);
    if (result.issued) {
      await logAudit(tx, {
        actorId: viewer.id,
        action: 'attendance_certificate_requested',
        targetType: 'certificate',
        targetId: result.row.id,
        details: { programId },
      });
    }
    return result;
  });
  return deliverAttendanceCertificate(db, outcome.row, outcome.issued, settings);
}

/** Attestation délivrée par l'administration pour un auditeur, aux mêmes conditions. */
export async function issueAttendanceCertificateFor(
  db: Db,
  actor: RoomViewer & { ip: string },
  userId: number,
  programId: number,
): Promise<{ certificate: CertificateDto; issued: boolean }> {
  if (!hasPermission(actor.role, 'certificates:issue')) throw forbidden();
  const program = await findProgram(db, programId);
  if (!program) throw notFound('Formation introuvable.');
  const settings = await getSettings(db);
  const outcome = await db.tx(async (tx) => {
    const result = await issueAttendanceCertificate(tx, userId, program, settings);
    if (result.issued) {
      await logAudit(tx, {
        actorId: actor.id,
        action: 'attendance_certificate_issued_by_staff',
        targetType: 'certificate',
        targetId: result.row.id,
        details: { userId, programId },
        ip: actor.ip,
      });
    }
    return result;
  });
  return deliverAttendanceCertificate(db, outcome.row, outcome.issued, settings);
}

async function deliverAttendanceCertificate(
  db: Db,
  row: CertificateViewRow,
  issued: boolean,
  settings: Settings,
): Promise<{ certificate: CertificateDto; issued: boolean }> {
  if (issued) {
    await ensureCertificatePdf(db, row);
    await sendCertificateIssued(db, row, settings);
  }
  const current = await certificates.findCertificateView(db, row.id);
  if (!current) throw new Error('Attestation délivrée mais introuvable.');
  return { certificate: toCertificateDto(current), issued };
}
