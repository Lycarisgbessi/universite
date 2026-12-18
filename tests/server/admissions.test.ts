import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdmissionDto } from '../../shared/api/admissions.ts';
import { createProgram, createUser, samplePdf, samplePng, sessionFor, uploadFile } from '../helpers/fixtures.ts';
import { resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

let server: TestServer;

const UPLOAD = '/api/uploads/admission-document';
const NOTE = 'Je souhaite rejoindre ce cursus pour approfondir mes connaissances et servir ma communauté.';
const DOCUMENT_URL = '/api/admin/admission-documents';

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

/** Verse une pièce et renvoie l'identifiant du fichier rangé. */
async function piece(client: TestClient, name = 'piece.png'): Promise<number> {
  const isPdf = name.endsWith('.pdf');
  const uploaded = await uploadFile(client, UPLOAD, {
    name,
    type: isPdf ? 'application/pdf' : 'image/png',
    buffer: isPdf ? samplePdf() : samplePng(),
  });
  expect(uploaded.status).toBe(201);
  return (uploaded.body as { mediaId: number }).mediaId;
}

const attached = (mediaId: number, docType: string) => ({ docType, mediaId });

/** Dépose un dossier complet (les trois pièces requises), prêt à être examiné. */
async function submitDossier(client: TestClient, programId: number): Promise<AdmissionDto> {
  const [diplome, releves, identite] = [await piece(client), await piece(client), await piece(client)];
  const created = await client.post('/api/me/admissions', {
    programId,
    motivationNote: NOTE,
    documents: [attached(diplome, 'diplome'), attached(releves, 'releves'), attached(identite, 'identite')],
  });
  expect(created.status).toBe(201);
  return (created.body as { admission: AdmissionDto }).admission;
}

/** Ouvre une session pour la scolarité (droits de lecture et de décision sur les dossiers). */
const admissionsOffice = async (): Promise<TestClient> =>
  sessionFor(server, (await createUser(server.db, { role: 'pedagogical_lead' })).id);

const mailKeys = async (): Promise<string[]> =>
  (await server.db.many<{ template_key: string }>('SELECT template_key FROM email_jobs ORDER BY id')).map(
    (mail) => mail.template_key,
  );

const auditActions = async (): Promise<string[]> =>
  (await server.db.many<{ action: string }>('SELECT action FROM audit_logs ORDER BY id')).map((row) => row.action);

describe('pièces du dossier d’admission', () => {
  it('range les fichiers versés en chiffré, d’après leur contenu réel et jamais leur nom', async () => {
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);

    expect(
      (await uploadFile(server.client, UPLOAD, { name: 'a.png', type: 'image/png', buffer: samplePng() })).status,
    ).toBe(401);

    const png = await uploadFile(client, UPLOAD, { name: 'diplôme.png', type: 'image/png', buffer: samplePng() });
    expect(png.status).toBe(201);
    // Le nom d'origine (UTF-8) est conservé.
    expect(png.body).toEqual({ mediaId: 1, fileName: 'diplôme.png', sizeBytes: samplePng().byteLength });

    // Ni chemin, ni double extension : l'extension vient du contenu réel.
    const masqueradedName = await uploadFile(client, UPLOAD, {
      name: '..\\..\\releves.certifiés.pdf',
      type: 'application/pdf',
      buffer: samplePdf(),
    });
    expect(masqueradedName.body.fileName).toBe('releves.pdf');

    // Un contenu qui n'est ni un PDF ni une image est refusé, quel que soit son nom.
    const masqueraded = await uploadFile(client, UPLOAD, {
      name: 'identite.png',
      type: 'image/png',
      buffer: Buffer.from('<script>alert(1)</script>'),
    });
    expect(masqueraded.status).toBe(400);
    expect((await client.post(UPLOAD)).status).toBe(400);

    const stored = await server.db.many<{
      kind: string;
      mime: string;
      original_name: string;
      encryption_iv: string | null;
      owner_id: number;
      sha256: string;
    }>('SELECT kind, mime, original_name, encryption_iv, owner_id, sha256 FROM media_assets ORDER BY id');
    expect(stored).toEqual([
      {
        kind: 'admission_document',
        mime: 'image/png',
        original_name: 'diplôme.png',
        encryption_iv: 'UVE1',
        owner_id: student.id,
        sha256: createHash('sha256').update(samplePng()).digest('hex'),
      },
      {
        kind: 'admission_document',
        mime: 'application/pdf',
        original_name: 'releves.pdf',
        encryption_iv: 'UVE1',
        owner_id: student.id,
        sha256: createHash('sha256').update(samplePdf()).digest('hex'),
      },
    ]);
  });
});

describe('dossier d’admission', () => {
  it('accepte un dossier incomplet puis le complète ; un seul dossier ouvert par cursus', async () => {
    const program = await createProgram(server.db);
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const [diplome, releves] = [await piece(client), await piece(client)];

    const submit = (motivationNote: string, documents: unknown[]) =>
      client.post('/api/me/admissions', { programId: program.id, motivationNote, documents });

    expect((await submit('trop court', [])).status).toBe(400);

    const outsider = await sessionFor(server, (await createUser(server.db)).id);
    const foreign = await piece(outsider);
    // La pièce d'un autre compte n'existe pas pour celui-ci.
    expect((await submit(NOTE, [attached(foreign, 'diplome')])).status).toBe(400);
    // Une même pièce ne figure pas deux fois dans la liste.
    expect((await submit(NOTE, [attached(diplome, 'diplome'), attached(diplome, 'releves')])).status).toBe(400);
    const ponctuelle = await createProgram(server.db, { type: 'ponctuelle' });
    expect(
      (await client.post('/api/me/admissions', { programId: ponctuelle.id, motivationNote: NOTE, documents: [] }))
        .status,
    ).toBe(400);
    expect((await server.db.many('SELECT id FROM admissions')).length).toBe(0);

    const created = await submit(NOTE, [attached(diplome, 'diplome'), attached(releves, 'releves')]);
    expect(created.status).toBe(201);
    const admission = created.body.admission as AdmissionDto;
    expect(admission).toMatchObject({
      programId: program.id,
      status: 'incomplete',
      motivationNote: NOTE,
      applicationFeePaid: false,
      applicationFeeGnf: 250_000,
      registrationFeePaid: false,
      registrationFeeGnf: 600_000,
      reviewerComment: null,
    });
    expect(admission.missingDocumentTypes).toEqual(['identite']);
    expect(admission.documents.map((document) => [document.docType, document.status, document.fileName])).toEqual([
      ['diplome', 'pending', 'piece.png'],
      ['releves', 'pending', 'piece.png'],
    ]);
    expect(await server.db.one('SELECT academic_status FROM users WHERE id = $1', [student.id])).toEqual({
      academic_status: 'candidat',
    });

    // Un second dossier pour le même cursus est refusé tant que le premier est ouvert.
    expect((await submit(NOTE, [])).status).toBe(409);

    const identite = await piece(client, 'identite.png');
    const completed = await client.post(`/api/me/admissions/${admission.id}/documents`, {
      documents: [attached(identite, 'identite')],
    });
    expect(completed.body.admission as AdmissionDto).toMatchObject({
      status: 'pending',
      missingDocumentTypes: [],
    });
    expect(((await client.get('/api/me/admissions')).body.admissions as unknown[]).length).toBe(1);

    // Le dossier n'appartient qu'à son titulaire.
    const theirPiece = await piece(outsider);
    expect(
      (
        await outsider.post(`/api/me/admissions/${admission.id}/documents`, {
          documents: [attached(theirPiece, 'autre')],
        })
      ).status,
    ).toBe(403);
    expect((await outsider.get(`/api/me/admissions/${admission.id}`)).status).toBe(403);
    expect((await client.get(`/api/me/admissions/${admission.id + 1}`)).status).toBe(404);
  });

  it('fait examiner chaque pièce par la scolarité, avec un motif à chaque refus', async () => {
    const program = await createProgram(server.db);
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const outsider = await sessionFor(server, (await createUser(server.db)).id);
    const admission = await submitDossier(client, program.id);
    const office = await admissionsOffice();

    // Seule la scolarité (et l'administration) voit les dossiers et les pièces.
    expect((await client.get('/api/admin/admissions')).status).toBe(403);
    const teacher = await sessionFor(server, (await createUser(server.db, { role: 'teacher' })).id);
    expect((await teacher.get('/api/admin/admissions')).status).toBe(403);
    expect((await teacher.get(`${DOCUMENT_URL}/1/file`)).status).toBe(403);

    const listing = await office.get('/api/admin/admissions?status=pending');
    expect(listing.status).toBe(200);
    expect(listing.body.admissions).toEqual([
      expect.objectContaining({
        id: admission.id,
        status: 'pending',
        studentId: student.id,
        studentEmail: student.email,
      }),
    ]);
    const searching = await office.get(`/api/admin/admissions?q=${encodeURIComponent(student.email)}`);
    expect((searching.body.admissions as unknown[]).length).toBe(1);
    const empty = await office.get('/api/admin/admissions?q=aucun-candidat-ainsi');
    expect((empty.body.admissions as unknown[]).length).toBe(0);

    // Les pièces sont téléchargées, jamais affichées comme des pages du site.
    const document = admission.documents.find((candidate) => candidate.docType === 'diplome')!;
    const file = await office.get(`${DOCUMENT_URL}/${document.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(Number(file.headers.get('content-length'))).toBeGreaterThan(0);
    expect(file.headers.get('content-disposition')).toBe(
      `attachment; filename="piece-dossier-dernier-diplome-obtenu-${admission.id}.png"; filename*=UTF-8''piece-dossier-dernier-diplome-obtenu-${admission.id}.png`,
    );
    expect(file.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('cache-control')).toBe('private, no-store');
    // L'étudiant relit sa propre pièce ; celle d'un autre lui est invisible.
    const own = await client.get(`/api/me/admissions/documents/${document.id}/file`);
    expect(own.status).toBe(200);
    expect(own.headers.get('content-disposition')).toContain(
      `filename="ma-piece-dernier-diplome-obtenu-${admission.id}.png"`,
    );
    expect((await outsider.get(`/api/me/admissions/documents/${document.id}/file`)).status).toBe(404);

    // Un refus sans motif est impossible : l'étudiant doit savoir quoi corriger.
    const reviewUrl = `${DOCUMENT_URL}/${document.id}`;
    expect((await office.patch(reviewUrl, { status: 'rejected' })).status).toBe(400);
    const refused = await office.patch(reviewUrl, {
      status: 'rejected',
      comment: 'Photo floue : transmettez un scan lisible.',
    });
    expect(refused.status).toBe(200);
    expect(refused.body.admission).toMatchObject({ status: 'incomplete', missingDocumentTypes: ['diplome'] });
    expect(refused.body.document).toMatchObject({
      id: document.id,
      status: 'rejected',
      reviewComment: 'Photo floue : transmettez un scan lisible.',
    });
    expect(await mailKeys()).toEqual(['admission_document_rejected']);
    expect(await server.db.one('SELECT recipient_email FROM email_jobs')).toEqual({ recipient_email: student.email });

    // L'étudiant remplace la pièce ; la scolarité l'accepte, puis accepte les deux autres.
    const replacement = await piece(client);
    const completed = await client.post(`/api/me/admissions/${admission.id}/documents`, {
      documents: [attached(replacement, 'diplome')],
    });
    expect(completed.body.admission).toMatchObject({ status: 'pending', missingDocumentTypes: [] });
    for (const pending of (completed.body.admission as AdmissionDto).documents.filter(
      (doc) => doc.status === 'pending',
    )) {
      expect((await office.patch(`${DOCUMENT_URL}/${pending.id}`, { status: 'valid' })).status).toBe(200);
    }
    const detail = await office.get(`/api/admin/admissions/${admission.id}`);
    expect((detail.body.admission as AdmissionDto).documents.map((doc) => [doc.docType, doc.status])).toEqual([
      ['diplome', 'rejected'],
      ['releves', 'valid'],
      ['identite', 'valid'],
      ['diplome', 'valid'],
    ]);

    // Tant que le dossier n'est pas clos, la scolarité peut corriger sa décision sur une pièce.
    const corrected = await office.patch(reviewUrl, { status: 'valid' });
    expect(corrected.status).toBe(200);
    expect(corrected.body.document).toMatchObject({ id: document.id, status: 'valid' });
    // Chaque décision de revue est tracée : un refus, trois acceptations, une correction.
    expect(await auditActions()).toEqual(Array(5).fill('admission_document.reviewed'));
  });

  it('ne valide l’admission qu’avec un dossier complet accepté et les frais de dossier acquittés', async () => {
    const program = await createProgram(server.db);
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const admission = await submitDossier(client, program.id);
    const office = await admissionsOffice();
    const decisionUrl = `/api/admin/admissions/${admission.id}/decision`;

    // L'étudiant ne décide pas de son propre dossier.
    expect((await client.post(decisionUrl, { decision: 'validated' })).status).toBe(403);

    // Tant que les pièces ne sont pas acceptées, aucune validation.
    const premature = await office.post(decisionUrl, { decision: 'validated' });
    expect(premature.status).toBe(400);
    for (const document of admission.documents) {
      expect((await office.patch(`${DOCUMENT_URL}/${document.id}`, { status: 'valid' })).status).toBe(200);
    }
    // Dossier complet mais frais de dossier non réglés.
    const unpaid = await office.post(decisionUrl, { decision: 'validated' });
    expect(unpaid.status).toBe(400);
    expect((unpaid.body.error as { message: string }).message).toContain('frais de dossier');

    // Un refus d'admission est toujours motivé.
    expect((await office.post(decisionUrl, { decision: 'rejected' })).status).toBe(400);

    // L'étudiant règle les frais de dossier : la validation devient possible.
    const feeOrder = (
      await client.post('/api/me/orders', {
        programId: program.id,
        purpose: 'application_fee',
        method: 'carte_bancaire',
      })
    ).body.order as { publicId: string };
    expect((await server.client.post(`/api/payments/sandbox/${feeOrder.publicId}`, { outcome: 'paid' })).status).toBe(
      200,
    );
    const overview = await client.get('/api/me/overview');
    expect((overview.body.admissions as AdmissionDto[])[0]?.applicationFeePaid).toBe(true);

    const validated = await office.post(decisionUrl, { decision: 'validated', comment: 'Dossier conforme.' });
    expect(validated.status).toBe(200);
    expect(validated.body.admission).toMatchObject({
      status: 'validated',
      reviewerComment: 'Dossier conforme.',
      applicationFeePaid: true,
      registrationFeePaid: false,
    });
    expect(await server.db.one('SELECT academic_status FROM users WHERE id = $1', [student.id])).toEqual({
      academic_status: 'etudiant_admis',
    });

    // La décision est définitive : le dossier ne se complète plus et ne se décide pas deux fois.
    expect(
      (
        await client.post(`/api/me/admissions/${admission.id}/documents`, {
          documents: [attached(await piece(client), 'autre')],
        })
      ).status,
    ).toBe(409);
    expect((await office.post(decisionUrl, { decision: 'rejected', comment: 'Changement.' })).status).toBe(409);
    expect((await auditActions()).filter((action) => action === 'admission.decided')).toEqual(['admission.decided']);
    expect(await mailKeys()).toContain('admission_decision');
  });

  it('permet de redéposer un dossier après un refus, sans repayer les frais de dossier', async () => {
    const program = await createProgram(server.db);
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const office = await admissionsOffice();
    const first = await submitDossier(client, program.id);

    const feeOrder = (
      await client.post('/api/me/orders', {
        programId: program.id,
        purpose: 'application_fee',
        method: 'carte_bancaire',
      })
    ).body.order as { publicId: string };
    await server.client.post(`/api/payments/sandbox/${feeOrder.publicId}`, { outcome: 'paid' });

    const rejected = await office.post(`/api/admin/admissions/${first.id}/decision`, {
      decision: 'rejected',
      comment: 'Profile insuffisant en mathématiques : une remise à niveau est conseillée.',
    });
    expect(rejected.body.admission).toMatchObject({
      status: 'rejected',
      reviewerComment: 'Profile insuffisant en mathématiques : une remise à niveau est conseillée.',
    });
    expect(await server.db.one('SELECT academic_status FROM users WHERE id = $1', [student.id])).toEqual({
      academic_status: 'candidat',
    });
    const decisionMail = await server.db.one<{ html_body: string }>(
      "SELECT html_body FROM email_jobs WHERE template_key = 'admission_decision'",
    );
    expect(decisionMail?.html_body).toContain('sans acquitter à nouveau les frais de dossier');

    // Nouveau dossier : les frais de dossier déjà acquittés sont reportés.
    const second = await submitDossier(client, program.id);
    expect(second).toMatchObject({ status: 'pending', applicationFeePaid: true });
    expect(second.id).not.toBe(first.id);
    const again = await client.post('/api/me/orders', {
      programId: program.id,
      purpose: 'application_fee',
      method: 'carte_bancaire',
    });
    expect(again.status).toBe(409);
    expect(await server.db.one('SELECT COUNT(*)::int AS count FROM payments')).toEqual({ count: 1 });
  });
});
