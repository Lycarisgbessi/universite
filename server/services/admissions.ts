import { ADMISSION_DOCUMENT_LABELS, REQUIRED_ADMISSION_DOCUMENTS } from '../../shared/catalog.ts';
import type { AdmissionDocumentType } from '../../shared/catalog.ts';
import type { AdmissionDocumentDto, AdmissionDto } from '../../shared/api/admissions.ts';
import type { Db } from '../db/client.ts';
import * as admissions from '../db/repositories/admissions.ts';
import type { AdmissionDocumentRow, AdmissionRow } from '../db/repositories/admissions.ts';
import { findProgram } from '../db/repositories/programs.ts';
import { insertRow, updateRow } from '../db/query-builder.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';

export interface AdmissionDocumentInput {
  docType: AdmissionDocumentType;
  mediaId: number;
}

export interface Reviewer {
  id: number;
  ip: string;
}

/**
 * Chaque pièce doit avoir été versée par l'étudiant lui-même, ne pas servir déjà dans un
 * dossier, et n'être attachée qu'une seule fois dans la liste soumise.
 */
export async function assertAttachableDocuments(
  db: Db,
  userId: number,
  documents: AdmissionDocumentInput[],
): Promise<void> {
  const seen = new Set<number>();
  for (const document of documents) {
    const label = ADMISSION_DOCUMENT_LABELS[document.docType];
    if (seen.has(document.mediaId)) {
      throw badRequest(`La pièce « ${label} » figure deux fois dans la liste.`);
    }
    seen.add(document.mediaId);
    const media = await db.one<{ kind: string; owner_id: number | null }>(
      'SELECT kind, owner_id FROM media_assets WHERE id = $1',
      [document.mediaId],
    );
    if (!media || media.kind !== 'admission_document' || media.owner_id !== userId) {
      throw badRequest(`La pièce « ${label} » est inconnue : versez-la à nouveau.`);
    }
    const used = await db.one('SELECT 1 FROM admission_documents WHERE media_id = $1', [document.mediaId]);
    if (used) throw badRequest(`La pièce « ${label} » est déjà utilisée dans un autre dossier.`);
  }
}

/** Types de pièces indispensables encore absents (ou refusés) du dossier. */
export function missingDocumentTypes(documents: AdmissionDocumentRow[]): AdmissionDocumentType[] {
  return REQUIRED_ADMISSION_DOCUMENTS.filter(
    (type) => !documents.some((document) => document.doc_type === type && document.status !== 'rejected'),
  );
}

/** Un dossier ne peut être validé que si chaque pièce requise a été acceptée par la scolarité. */
export function allRequiredDocumentsValid(documents: AdmissionDocumentRow[]): boolean {
  return REQUIRED_ADMISSION_DOCUMENTS.every((type) =>
    documents.some((document) => document.doc_type === type && document.status === 'valid'),
  );
}

/** Après ajout ou revue d'une pièce, replace le dossier dans l'état qui correspond à son contenu. */
export async function refreshAdmissionStatus(db: Db, admissionId: number): Promise<AdmissionRow> {
  const admission = await admissions.findAdmissionById(db, admissionId);
  if (!admission) throw notFound('Dossier d’admission introuvable.');
  if (admission.status !== 'pending' && admission.status !== 'incomplete') return admission;

  const documents = (await admissions.documentsByAdmission(db, [admissionId])).get(admissionId) ?? [];
  const status = missingDocumentTypes(documents).length === 0 ? 'pending' : 'incomplete';
  if (status === admission.status) return admission;
  const updated = await updateRow<AdmissionRow>(db, 'admissions', admissionId, { status });
  if (!updated) throw notFound('Dossier d’admission introuvable.');
  return updated;
}

/** Dépose un dossier d'admission : aucun frais n'est encaissé ici, une facture est créée séparément. */
export async function createAdmission(
  db: Db,
  userId: number,
  input: { programId: number; motivationNote: string; documents: AdmissionDocumentInput[] },
): Promise<AdmissionRow> {
  const program = await findProgram(db, input.programId);
  if (!program || !program.is_published) throw notFound('Formation introuvable.');
  if (program.type !== 'cursus') {
    throw badRequest('Le dossier d’admission ne concerne que les cursus diplômants.');
  }

  return db.tx(async (tx) => {
    await tx.execute('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const open = await tx.one(
      `SELECT 1 FROM admissions WHERE user_id = $1 AND program_id = $2
       AND status IN ('pending', 'incomplete', 'validated') LIMIT 1`,
      [userId, program.id],
    );
    if (open) throw conflict('Un dossier d’admission est déjà en cours (ou validé) pour ce cursus.');
    await assertAttachableDocuments(tx, userId, input.documents);

    // Après un refus, l'étudiant ne repaye pas les frais de dossier déjà acquittés.
    const previous = await tx.one<{ application_fee_paid: boolean }>(
      `SELECT application_fee_paid FROM admissions
       WHERE user_id = $1 AND program_id = $2 AND status = 'rejected' ORDER BY id DESC LIMIT 1`,
      [userId, program.id],
    );

    const admission = await insertRow<AdmissionRow>(tx, 'admissions', {
      user_id: userId,
      program_id: program.id,
      status: 'incomplete',
      motivation_note: input.motivationNote,
      application_fee_paid: previous?.application_fee_paid ?? false,
    });
    for (const document of input.documents) {
      await insertRow(tx, 'admission_documents', {
        admission_id: admission.id,
        doc_type: document.docType,
        media_id: document.mediaId,
        status: 'pending',
      });
    }
    await tx.execute(
      "UPDATE users SET academic_status = 'candidat', updated_at = now() WHERE id = $1 AND academic_status = 'prospect'",
      [userId],
    );
    return refreshAdmissionStatus(tx, admission.id);
  });
}

/** Complète un dossier en cours avec de nouvelles pièces. */
export async function addAdmissionDocuments(
  db: Db,
  userId: number,
  admissionId: number,
  documents: AdmissionDocumentInput[],
): Promise<AdmissionRow> {
  const admission = await admissionOwnedBy(db, admissionId, userId);
  if (admission.status !== 'pending' && admission.status !== 'incomplete') {
    throw conflict('Ce dossier a reçu une décision : il ne peut plus être complété.');
  }
  const count = await db.one<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM admission_documents WHERE admission_id = $1',
    [admissionId],
  );
  if ((count?.count ?? 0) + documents.length > 30) {
    throw badRequest('Un dossier ne peut comporter plus de 30 pièces.');
  }

  await db.tx(async (tx) => {
    await assertAttachableDocuments(tx, userId, documents);
    for (const document of documents) {
      await insertRow(tx, 'admission_documents', {
        admission_id: admissionId,
        doc_type: document.docType,
        media_id: document.mediaId,
        status: 'pending',
      });
    }
  });
  return refreshAdmissionStatus(db, admissionId);
}

/** Revue d'une pièce : acceptée, ou refusée avec un motif communiqué à l'étudiant. */
export async function reviewAdmissionDocument(
  db: Db,
  documentId: number,
  input: { status: 'valid' | 'rejected'; comment?: string },
  reviewer: Reviewer,
): Promise<{ admission: AdmissionRow; document: AdmissionDocumentRow }> {
  const document = await db.one<AdmissionDocumentRow & { user_id: number; program_title: string }>(
    `SELECT d.*, a.user_id, p.title AS program_title FROM admission_documents d
     JOIN admissions a ON a.id = d.admission_id JOIN programs p ON p.id = a.program_id
     WHERE d.id = $1`,
    [documentId],
  );
  if (!document) throw notFound('Pièce justificative introuvable.');
  const current = await admissions.findAdmissionById(db, document.admission_id);
  if (!current || (current.status !== 'pending' && current.status !== 'incomplete')) {
    throw conflict('Ce dossier a déjà reçu une décision.');
  }

  const saved = await updateRow<AdmissionDocumentRow>(
    db,
    'admission_documents',
    documentId,
    {
      status: input.status,
      review_comment: input.comment?.trim() || null,
      reviewed_by: reviewer.id,
      reviewed_at: new Date(),
    },
    { touch: false },
  );

  if (input.status === 'rejected') {
    await notifyDocumentRejected(db, document.user_id, document.program_title, document.doc_type, input.comment);
  }
  return { admission: await refreshAdmissionStatus(db, document.admission_id), document: saved! };
}

async function notifyDocumentRejected(
  db: Db,
  userId: number,
  programTitle: string,
  docType: string,
  comment: string | undefined,
): Promise<void> {
  const user = await db.one<{ first_name: string; email: string }>(
    'SELECT first_name, email FROM users WHERE id = $1',
    [userId],
  );
  if (!user) return;
  const content = renderEmail({
    title: `Pièce à remplacer — ${programTitle}`,
    greetingName: user.first_name,
    intro: 'Une des pièces de votre dossier d’admission n’a pas pu être acceptée.',
    details: [
      { label: 'Pièce concernée', value: ADMISSION_DOCUMENT_LABELS[docType as AdmissionDocumentType] ?? 'Pièce' },
      { label: 'Motif', value: comment?.trim() || 'Document illisible ou non conforme.' },
    ],
    paragraphs: [
      'Déposez une nouvelle version de cette pièce depuis votre espace personnel : votre dossier sera réexaminé dès sa réception.',
    ],
    buttonLabel: 'Compléter mon dossier',
    buttonUrl: '/espace-personnel',
    note: 'Aucun frais supplémentaire n’est demandé pour compléter un dossier.',
  });
  await enqueueEmail(db, {
    recipientEmail: user.email,
    recipientName: user.first_name,
    templateKey: 'admission_document_rejected',
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody,
  });
}

/** Décision finale sur un dossier : admission validée, ou refus motivé notifié à l'étudiant. */
export async function decideAdmission(
  db: Db,
  admissionId: number,
  input: { decision: 'validated' | 'rejected'; comment?: string },
  reviewer: Reviewer,
): Promise<AdmissionRow> {
  const admission = await admissions.findAdmissionById(db, admissionId);
  if (!admission) throw notFound('Dossier d’admission introuvable.');
  if (admission.status === 'validated' || admission.status === 'rejected') {
    throw conflict('Ce dossier a déjà reçu une décision.');
  }

  const program = await findProgram(db, admission.program_id);
  const documents = (await admissions.documentsByAdmission(db, [admissionId])).get(admissionId) ?? [];
  if (input.decision === 'validated') {
    if (!allRequiredDocumentsValid(documents)) {
      throw badRequest('Impossible de valider : chaque pièce requise doit avoir été acceptée.');
    }
    if (program && program.application_fee_gnf > 0 && !admission.application_fee_paid) {
      throw badRequest('Impossible de valider : les frais de dossier n’ont pas été acquittés.');
    }
  }

  const decided = await db.tx(async (tx) => {
    const comment = input.comment?.trim() || null;
    const updated = await updateRow<AdmissionRow>(tx, 'admissions', admissionId, {
      status: input.decision,
      reviewer_comment: comment,
      reviewed_by: reviewer.id,
      reviewed_at: new Date(),
      decision_notified_at: new Date(),
    });
    if (!updated) throw notFound('Dossier d’admission introuvable.');
    if (input.decision === 'validated') {
      await tx.execute(
        `UPDATE users SET academic_status = 'etudiant_admis', updated_at = now()
         WHERE id = $1 AND academic_status IN ('prospect', 'candidat')`,
        [admission.user_id],
      );
    }
    return updated;
  });

  const student = await db.one<{ first_name: string; email: string }>(
    'SELECT first_name, email FROM users WHERE id = $1',
    [admission.user_id],
  );
  if (student) {
    const accepted = input.decision === 'validated';
    const content = renderEmail({
      title: `${accepted ? 'Admission validée' : 'Décision sur votre candidature'} — ${program?.title ?? 'Cursus'}`,
      greetingName: student.first_name,
      intro: accepted
        ? 'Votre dossier d’admission a été examiné : vous êtes admis dans ce cursus.'
        : 'Votre dossier d’admission a été examiné avec attention. Il ne peut malheureusement pas être retenu en l’état.',
      details: [
        {
          label: 'Commentaire de la commission',
          value: input.comment?.trim() || (accepted ? 'Dossier conforme.' : '—'),
        },
      ],
      paragraphs: accepted
        ? [
            'Pour confirmer votre inscription, réglez les frais d’inscription annuels depuis votre espace personnel, puis vos frais de scolarité.',
          ]
        : ['Vous pouvez déposer un nouveau dossier pour ce cursus, sans acquitter à nouveau les frais de dossier.'],
      buttonLabel: accepted ? 'Finaliser mon inscription' : 'Déposer un nouveau dossier',
      buttonUrl: '/espace-personnel',
      note: 'Pour toute question, contactez la scolarité.',
    });
    await enqueueEmail(db, {
      recipientEmail: student.email,
      recipientName: student.first_name,
      templateKey: 'admission_decision',
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
    });
  }
  return decided;
}

/** Vérifie qu'un dossier appartient bien à un compte, puis le renvoie. */
export async function admissionOwnedBy(db: Db, admissionId: number, userId: number): Promise<AdmissionRow> {
  const admission = await admissions.findAdmissionById(db, admissionId);
  if (!admission) throw notFound('Dossier d’admission introuvable.');
  if (admission.user_id !== userId) throw forbidden();
  return admission;
}

/** Dossiers prêts à être renvoyés par l'API ; aucune colonne interne ne filtre. */
export async function toAdmissionDtos(db: Db, rows: AdmissionRow[]): Promise<AdmissionDto[]> {
  const programs = new Map(
    (
      await db.many<{
        id: number;
        title: string;
        code: string;
        slug: string;
        application_fee_gnf: number;
        registration_fee_gnf: number;
      }>(
        'SELECT id, title, code, slug, application_fee_gnf, registration_fee_gnf FROM programs WHERE id = ANY($1::bigint[])',
        [rows.map((row) => row.program_id)],
      )
    ).map((program) => [program.id, program]),
  );
  const documents = await admissions.documentsByAdmission(
    db,
    rows.map((row) => row.id),
  );
  const media = await admissions.admissionMedia(
    db,
    [...documents.values()].flat().map((document) => document.media_id),
  );

  return rows.map((row) => {
    const program = programs.get(row.program_id);
    const rowDocuments = documents.get(row.id) ?? [];
    return {
      id: row.id,
      programId: row.program_id,
      programTitle: program?.title ?? 'Formation supprimée',
      programCode: program?.code ?? '—',
      programSlug: program?.slug ?? '',
      status: row.status,
      motivationNote: row.motivation_note,
      reviewerComment: row.reviewer_comment,
      applicationFeeGnf: program?.application_fee_gnf ?? 0,
      applicationFeePaid: row.application_fee_paid,
      registrationFeeGnf: program?.registration_fee_gnf ?? 0,
      registrationFeePaid: row.registration_fee_paid,
      documents: rowDocuments.map((document): AdmissionDocumentDto => ({
        id: document.id,
        docType: document.doc_type as AdmissionDocumentType,
        status: document.status,
        fileName: media.get(document.media_id)?.original_name ?? 'pièce',
        reviewComment: document.review_comment,
        uploadedAt: document.uploaded_at.toISOString(),
        reviewedAt: document.reviewed_at ? document.reviewed_at.toISOString() : null,
      })),
      missingDocumentTypes: missingDocumentTypes(rowDocuments),
      createdAt: row.created_at.toISOString(),
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    };
  });
}
