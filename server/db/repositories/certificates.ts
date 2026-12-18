import type { CertificateDocType, CertificateStatus } from '../../../shared/examRules.ts';
import type { Db } from '../client.ts';
import { insertRow, likePattern } from '../query-builder.ts';

/**
 * Certificats, diplômes et attestations délivrés. Chacun porte un contenu signé (Ed25519) :
 * le document public est la preuve cryptographique, jamais la seule ligne de base.
 */

export interface CertificateRow {
  id: number;
  certificate_number: string;
  user_id: number;
  program_id: number;
  doc_type: CertificateDocType;
  issued_at: Date;
  mention: string | null;
  /** Note finale sur 20 ; nulle pour une attestation, qui ne juge pas une réussite. */
  final_score: number | null;
  total_hours: number;
  attendance_rate: number;
  hours_followed: number | null;
  /** Contenu signé, dans sa forme canonique. */
  payload_json: unknown;
  /** Signature Ed25519 du contenu, en base 64. */
  signature: string;
  pdf_media_id: number | null;
  status: CertificateStatus;
  revocation_reason: string | null;
  revoked_at: Date | null;
  revoked_by: number | null;
  /** Secret du code de vérification imprimé sur le document. */
  verification_suffix: string;
  created_at: Date;
}

/** Certificat avec ce qu'affichent les documents : porteur et formation. */
export interface CertificateViewRow extends CertificateRow {
  program_code: string;
  program_title: string;
  program_level: string;
  program_type: 'cursus' | 'ponctuelle';
  holder_first_name: string;
  holder_last_name: string;
  holder_email: string;
  holder_anonymized_at: Date | null;
}

const CERTIFICATE_VIEW = `SELECT c.*,
    p.code AS program_code, p.title AS program_title, p.level AS program_level, p.type AS program_type,
    u.first_name AS holder_first_name, u.last_name AS holder_last_name, u.email AS holder_email,
    u.anonymized_at AS holder_anonymized_at
  FROM certificates c
  JOIN programs p ON p.id = c.program_id
  JOIN users u ON u.id = c.user_id`;

export function findCertificateView(db: Db, id: number): Promise<CertificateViewRow | null> {
  return db.one<CertificateViewRow>(`${CERTIFICATE_VIEW} WHERE c.id = $1`, [id]);
}

/** Verrouille un certificat le temps d'une transaction (retrait, remise du document). */
export function lockCertificate(tx: Db, id: number): Promise<CertificateViewRow | null> {
  return tx.one<CertificateViewRow>(`${CERTIFICATE_VIEW} WHERE c.id = $1 FOR UPDATE OF c`, [id]);
}

/** Recherche par le numéro exact, tel qu'il figure sur le document. */
export function findCertificateByNumber(db: Db, number: string): Promise<CertificateViewRow | null> {
  return db.one<CertificateViewRow>(`${CERTIFICATE_VIEW} WHERE c.certificate_number = $1`, [number]);
}

/** Certificat en vigueur d'un compte pour une formation et une nature de document : au plus un. */
export function findValidCertificate(
  db: Db,
  userId: number,
  programId: number,
  docType: CertificateDocType,
): Promise<CertificateViewRow | null> {
  return db.one<CertificateViewRow>(
    `${CERTIFICATE_VIEW}
     WHERE c.user_id = $1 AND c.program_id = $2 AND c.doc_type = $3 AND c.status = 'valid'`,
    [userId, programId, docType],
  );
}

export function listCertificatesOfUser(db: Db, userId: number): Promise<CertificateViewRow[]> {
  return db.many<CertificateViewRow>(`${CERTIFICATE_VIEW} WHERE c.user_id = $1 ORDER BY c.issued_at DESC, c.id DESC`, [
    userId,
  ]);
}

export interface CertificateListFilter {
  programId?: number;
  search: string;
  limit: number;
  offset: number;
}

/** Certificats d'une formation, les plus récents d'abord, pour l'administration. */
export async function listCertificates(
  db: Db,
  filter: CertificateListFilter,
): Promise<Array<CertificateViewRow & { total: number }>> {
  return db.many<CertificateViewRow & { total: number }>(
    `SELECT listed.*, COUNT(*) OVER () AS total FROM (
       ${CERTIFICATE_VIEW}
       WHERE c.program_id = $1
         AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2
              OR c.certificate_number LIKE $2)
     ) listed
     ORDER BY listed.issued_at DESC, listed.id DESC
     LIMIT $3 OFFSET $4`,
    [filter.programId ?? 0, filter.search.trim() ? likePattern(filter.search) : '', filter.limit, filter.offset],
  );
}

export const insertCertificate = (db: Db, row: Record<string, unknown>): Promise<CertificateRow> =>
  insertRow<CertificateRow>(db, 'certificates', row, { jsonColumns: ['payload_json'] });
