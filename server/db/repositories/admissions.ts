import type { Db } from '../client.ts';

export interface AdmissionRow {
  id: number;
  user_id: number;
  program_id: number;
  status: 'pending' | 'incomplete' | 'validated' | 'rejected';
  motivation_note: string;
  reviewer_comment: string | null;
  reviewed_by: number | null;
  reviewed_at: Date | null;
  application_fee_paid: boolean;
  registration_fee_paid: boolean;
  decision_notified_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface AdmissionDocumentRow {
  id: number;
  admission_id: number;
  doc_type: string;
  media_id: number;
  status: 'pending' | 'valid' | 'rejected';
  review_comment: string | null;
  reviewed_by: number | null;
  reviewed_at: Date | null;
  uploaded_at: Date;
}

/** Fichier attaché à un dossier, avec ce que le réviseur doit en connaître. */
export interface AdmissionMediaRow {
  id: number;
  owner_id: number | null;
  original_name: string;
  mime: string;
  size_bytes: number;
  kind: string;
}

export function findAdmissionById(db: Db, id: number): Promise<AdmissionRow | null> {
  return db.one<AdmissionRow>('SELECT * FROM admissions WHERE id = $1', [id]);
}

export function listAdmissionsForUser(db: Db, userId: number): Promise<AdmissionRow[]> {
  return db.many<AdmissionRow>('SELECT * FROM admissions WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [
    userId,
  ]);
}

export interface AdmissionListFilter {
  status?: 'pending' | 'incomplete' | 'validated' | 'rejected';
  programId?: number;
  search?: string;
}

export type AdmissionListRow = AdmissionRow & { student_name: string; student_email: string };

/** Dossiers visibles par la scolarité : ceux à examiner d'abord, les plus récents en tête. */
export async function listAdmissions(db: Db, filter: AdmissionListFilter): Promise<AdmissionListRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (filter.status) {
    params.push(filter.status);
    conditions.push(`a.status = $${params.length}`);
  }
  if (filter.programId) {
    params.push(filter.programId);
    conditions.push(`a.program_id = $${params.length}`);
  }
  if (filter.search) {
    params.push(`%${filter.search.trim().toLowerCase()}%`);
    conditions.push(
      `(lower(u.first_name || ' ' || u.last_name) LIKE $${params.length}
        OR lower(u.email) LIKE $${params.length} OR lower(p.title) LIKE $${params.length})`,
    );
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return db.many<AdmissionListRow>(
    `SELECT a.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM admissions a JOIN users u ON u.id = a.user_id JOIN programs p ON p.id = a.program_id
     ${where}
     ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'incomplete' THEN 1 ELSE 2 END, a.created_at DESC
     LIMIT 500`,
    params,
  );
}

export async function documentsByAdmission(
  db: Db,
  admissionIds: number[],
): Promise<Map<number, AdmissionDocumentRow[]>> {
  const map = new Map<number, AdmissionDocumentRow[]>();
  const wanted = [...new Set(admissionIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many<AdmissionDocumentRow>(
    'SELECT * FROM admission_documents WHERE admission_id = ANY($1::bigint[]) ORDER BY id ASC',
    [wanted],
  );
  for (const row of rows) {
    const list = map.get(row.admission_id) ?? [];
    list.push(row);
    map.set(row.admission_id, list);
  }
  return map;
}

export async function admissionMedia(db: Db, mediaIds: number[]): Promise<Map<number, AdmissionMediaRow>> {
  const map = new Map<number, AdmissionMediaRow>();
  const wanted = [...new Set(mediaIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many<AdmissionMediaRow>(
    'SELECT id, owner_id, original_name, mime, size_bytes, kind FROM media_assets WHERE id = ANY($1::bigint[])',
    [wanted],
  );
  for (const row of rows) map.set(row.id, row);
  return map;
}
