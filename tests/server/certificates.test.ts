import { createPublicKey, generateKeyPairSync, verify as verifySignature } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  CertificateDto,
  CertificatePageDto,
  CertificateVerificationDto,
  ExamRegistrationDto,
  MyCertificatesDto,
  VerificationKeyDto,
} from '../../shared/api/exams.ts';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { saveSettings } from '../../server/db/settings.ts';
import {
  bringExamDay,
  conductExam,
  examPath,
  mailsOf,
  makeCandidateReady,
  planExamSession,
  type MailRecord,
} from '../helpers/exams.ts';
import {
  createProgram,
  createUser,
  enrollUser,
  seedCurriculum,
  sessionFor,
  type EnrollmentSeed,
  type UserOverrides,
} from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

/**
 * Documents délivrés : diplômes, certificats et attestations signés électroniquement,
 * téléchargeables par leur porteur, vérifiables par tous, retirable avec motif.
 */

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

interface Member {
  id: number;
  email: string;
  client: TestClient;
}

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}): Promise<Member> {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

async function plantProgram(options: { teacherIds?: number[]; type?: 'cursus' | 'ponctuelle' } = {}) {
  const program = await createProgram(server.db, options);
  const modules = await seedCurriculum(server.db, program.id, [
    { lessons: [{ orderIndex: 1, title: 'Introduction', durationMinutes: 10 }] },
  ]);
  return { programId: program.id, lessonId: modules[0]!.lessons[0]!.id };
}

async function candidate(programId: number, overrides: UserOverrides = {}, seed: EnrollmentSeed = {}): Promise<Member> {
  const student = await member(overrides.role ?? 'student', overrides);
  await enrollUser(server.db, student.id, programId, seed);
  return student;
}

const refused = (status: number, code: string, details?: Record<string, unknown>): Record<string, unknown> => ({
  status,
  body: { error: { code, ...(details ? { details } : {}) } },
});

const verify = async (code: string): Promise<CertificateVerificationDto> =>
  bodyAs<CertificateVerificationDto>(await server.client.get(`/api/verify/${code}`));

const academicStatusOf = async (client: TestClient): Promise<string> =>
  bodyAs<{ user: { academicStatus: string } }>(await client.get('/api/auth/me')).user.academicStatus;

/** Canonisation telle que la plateforme la publie (clés triées, blancs retirés), réécrite pour ne pas dépendre de son code. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Fait passer un candidat de l'inscription au document délivré ; renvoie l'issue de la validation. */
async function graduate(
  lead: Member,
  teacher: Member,
  student: Member,
  programId: number,
  lessonId: number,
  options: { score?: number; type?: 'cursus' | 'ponctuelle'; teacherIds?: number[] } = {},
): Promise<{ registration: ExamRegistrationDto; certificate: CertificateDto }> {
  await makeCandidateReady(server.db, student.id, programId, lessonId);
  const session = await planExamSession(lead.client, { programId });
  expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
  const [graded] = await conductExam(server, lead.client, teacher.client, session.id, [
    { userId: student.id, score: options.score ?? 14.5, comment: 'Bien.' },
  ]);
  const validated = await lead.client.post(`/api/exam/registrations/${graded!.id}/validate`);
  expect(validated.status, validated.text).toBe(200);
  return bodyAs<{ registration: ExamRegistrationDto; certificate: CertificateDto }>(validated);
}

/** Un diplôme délivré, avec tout son contexte, pour les épreuves qui le poursuivent. */
async function issuedDiploma() {
  const lead = await member('pedagogical_lead');
  const teacher = await member('teacher');
  const { programId, lessonId } = await plantProgram({ teacherIds: [teacher.id] });
  const Mariama = await candidate(programId, { firstName: 'Mariama', lastName: 'Ba' });
  const outcome = await graduate(lead, teacher, Mariama, programId, lessonId);
  const examDate = (await server.db.one<{ session_at: Date }>('SELECT session_at FROM exam_sessions WHERE id = $1', [
    outcome.registration.session.id,
  ]))!.session_at
    .toISOString()
    .slice(0, 10);
  return { lead, teacher, programId, lessonId, Mariama, ...outcome, examDate };
}

describe('délivrance', () => {
  it('délivre, à la validation, un diplôme signé et numéroté, que son porteur télécharge librement', async () => {
    const { lead, teacher, programId, Mariama, registration, certificate, examDate } = await issuedDiploma();
    const Ibrahima = await candidate(programId);
    // Un diplôme délivré fait de son porteur un diplômé.
    expect(await academicStatusOf(Mariama.client)).toBe('diplome');
    expect(await academicStatusOf(Ibrahima.client)).toBe('prospect');

    expect(registration).toMatchObject({
      status: 'validated',
      certificateId: certificate.id,
      validatedBy: { id: lead.id },
      validatedAt: expect.any(String),
    });
    expect(certificate).toEqual({
      id: expect.any(Number),
      certificateNumber: 'CERT-2026-000001',
      verificationCode: expect.stringMatching(/^CERT-2026-000001-[A-HJ-NP-Z2-9]{6}$/),
      docType: 'diplome',
      docTitle: 'Diplôme universitaire',
      holderName: 'Mariama Ba',
      program: {
        id: programId,
        code: expect.any(String),
        title: expect.any(String),
        level: expect.any(String),
        type: 'cursus',
      },
      issuedAt: expect.any(String),
      mention: 'Bien',
      finalScore: 14.5,
      totalHours: 40,
      attendanceRate: 83,
      hoursFollowed: null,
      examDate,
      status: 'valid',
      revokedAt: null,
      revocationReason: null,
    });

    // En base : contenu signé, signature Ed25519 (64 octets), suffixe de vérification, PDF chiffré.
    const stored = await server.db.one<{
      signature: string;
      payload_json: Record<string, unknown>;
      verification_suffix: string;
      pdf_media_id: number;
      mention: string;
      final_score: string;
    }>('SELECT signature, payload_json, verification_suffix, pdf_media_id, mention, final_score FROM certificates');
    expect(stored?.signature).toMatch(/^[A-Za-z0-9+/]{86}==$/);
    expect(stored?.payload_json).toMatchObject({
      v: 1,
      number: 'CERT-2026-000001',
      docType: 'diplome',
      holder: 'Mariama Ba',
      program: { code: expect.any(String), type: 'cursus' },
      organization: 'Université Valmont',
      mention: 'Bien',
      finalScore: 14.5,
      totalHours: 40,
      attendanceRate: 83,
      hoursFollowed: null,
      examDate,
    });
    expect(stored?.verification_suffix).toBe(certificate.verificationCode.slice(-6));
    expect(stored?.final_score).toBe(14.5);
    const media = await server.db.one<{
      kind: string;
      mime: string;
      encryption_iv: string | null;
      owner_id: number;
      metadata_json: Record<string, unknown>;
    }>('SELECT kind, mime, encryption_iv, owner_id, metadata_json FROM media_assets WHERE id = $1', [
      stored!.pdf_media_id,
    ]);
    expect(media).toMatchObject({
      kind: 'pdf',
      mime: 'application/pdf',
      encryption_iv: expect.any(String),
      owner_id: Mariama.id,
      metadata_json: {
        document: 'certificate',
        certificateId: certificate.id,
        certificateNumber: 'CERT-2026-000001',
      },
    });

    // Un tiers vérifie la signature sans la plateforme, avec la seule clé publiée.
    const key = bodyAs<VerificationKeyDto>(await server.client.get('/api/verify/key'));
    expect(key).toEqual({
      algorithm: 'Ed25519',
      publicKeyPem: expect.stringMatching(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/),
      fingerprint: expect.stringMatching(/^([0-9A-F]{4} ){15}[0-9A-F]{4}$/),
      canonicalization: expect.any(String),
    });
    // Importée depuis sa forme binaire (SPKI), comme le ferait un service tiers.
    const publicKey = createPublicKey({
      key: createPublicKey(key.publicKeyPem).export({ format: 'der', type: 'spki' }),
      format: 'der',
      type: 'spki',
    });
    const signed = Buffer.from(canonical(stored!.payload_json), 'utf8');
    const signature = Buffer.from(stored!.signature, 'base64');
    expect(verifySignature(null, signed, publicKey, signature)).toBe(true);
    // Une autre clé, même valide, ne vérifie pas ce document ; ni un contenu modifié.
    const { publicKey: otherKey } = generateKeyPairSync('ed25519');
    expect(verifySignature(null, signed, otherKey, signature)).toBe(false);
    expect(
      verifySignature(
        null,
        Buffer.from(canonical({ ...stored!.payload_json, mention: 'Très Bien' }), 'utf8'),
        publicKey,
        signature,
      ),
    ).toBe(false);

    // Le porteur est prévenu, avec le code qui fait vérifier son document.
    const mail = (await mailsOf(server.db)).find((sent) => sent.template_key === 'certificate_issued');
    expect(mail).toMatchObject({ recipient_email: Mariama.email, subject: 'Votre diplôme est disponible' });
    expect(mail?.text_body).toContain(`Code de vérification : ${certificate.verificationCode}`);
    expect(mail?.text_body).toContain('Mention : Bien');

    // Téléchargement libre, à son porteur seulement ; chaque remise est tracée.
    expect(bodyAs<MyCertificatesDto>(await Mariama.client.get('/api/me/certificates'))).toEqual({
      certificates: [certificate],
    });
    const pdfPath = `/api/me/certificates/${certificate.id}/pdf`;
    const pdf = await Mariama.client.get(pdfPath);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('Content-Type')).toBe('application/pdf');
    expect(pdf.headers.get('Content-Disposition')).toContain('attachment; filename="diplome-CERT-2026-000001.pdf"');
    expect(pdf.text.startsWith('%PDF')).toBe(true);
    expect(Number(pdf.headers.get('Content-Length'))).toBeGreaterThan(5000);
    expect((await Mariama.client.get(pdfPath)).status).toBe(200);
    expect(await server.db.many("SELECT id FROM media_assets WHERE kind = 'pdf'")).toHaveLength(1);
    expect(
      await server.db.many("SELECT event_type FROM security_logs WHERE event_type = 'certificate_downloaded'"),
    ).toHaveLength(2);
    expect((await Ibrahima.client.get(pdfPath)).status).toBe(404);
    expect((await Ibrahima.client.get('/api/me/certificates')).body).toEqual({ certificates: [] });
    expect((await teacher.client.get(pdfPath)).status).toBe(404);
    expect((await server.client.get(pdfPath)).status).toBe(401);
    expect((await Mariama.client.get('/api/me/certificates/9999/pdf')).status).toBe(404);
    // La direction pédagogique le relit pour ses archives, à trace distincte.
    expect((await lead.client.get(pdfPath)).status).toBe(200);
    expect(
      await server.db.many("SELECT id FROM security_logs WHERE event_type = 'certificate_opened_by_staff'"),
    ).toHaveLength(1);

    // Le registre de la formation, pour qui délivre les documents.
    const registryPath = `/api/certificates?programId=${programId}`;
    const registry = await lead.client.get(registryPath);
    expect(registry.status).toBe(200);
    expect(bodyAs<CertificatePageDto>(registry)).toMatchObject({
      total: 1,
      certificates: [{ certificateNumber: 'CERT-2026-000001', holderName: 'Mariama Ba' }],
    });
    expect((await teacher.client.get(registryPath)).status).toBe(403);
    expect((await Mariama.client.get(registryPath)).status).toBe(403);
    expect((await lead.client.get('/api/certificates')).status).toBe(400);

    // La formation ponctuelle délivre un certificat, à la numérotation suivante.
    const short = await plantProgram({ type: 'ponctuelle', teacherIds: [teacher.id] });
    const auditor = await candidate(short.programId, { role: 'auditor' });
    const second = await graduate(lead, teacher, auditor, short.programId, short.lessonId, { score: 18 });
    expect(second.certificate).toMatchObject({
      certificateNumber: 'CERT-2026-000002',
      docType: 'certificat',
      docTitle: 'Certificat universitaire de formation',
      mention: 'Très Bien',
      finalScore: 18,
      program: { type: 'ponctuelle' },
    });
  });
});

describe('vérification publique', () => {
  it('confirme publiquement un document, n’en ouvre le détail qu’avec son suffixe, et signale une base altérée', async () => {
    const { certificate, Mariama } = await issuedDiploma();
    const admin = await member('admin');
    const number = certificate.certificateNumber;
    const code = certificate.verificationCode;
    const briefKeys = ['certificateNumber', 'docTitle', 'docType', 'issuedAt', 'programTitle', 'revokedAt'];

    // Le code entier, tel qu'il figure sur le document : tout est confirmé.
    const full = await verify(code);
    expect(full).toMatchObject({ valid: true, status: 'valid' });
    expect(full.certificate).toEqual({
      certificateNumber: number,
      docType: 'diplome',
      docTitle: 'Diplôme universitaire',
      programTitle: certificate.program.title,
      issuedAt: certificate.issuedAt,
      revokedAt: null,
      holderName: 'Mariama Ba',
      mention: 'Bien',
      finalScore: 14.5,
      totalHours: 40,
      attendanceRate: 83,
      hoursFollowed: null,
    });
    // Contenu et signature sont rendus publics : la vérification ne dépend pas de la plateforme.
    expect(full.signature).toMatch(/^[A-Za-z0-9+/]{86}==$/);
    expect(full.payload).toMatchObject({ number, holder: 'Mariama Ba', finalScore: 14.5 });

    // Le numéro seul confirme le document, sans révéler qui le porte ni ce qu'il dit.
    const byNumber = await verify(number);
    expect(byNumber).toMatchObject({ valid: true, status: 'valid' });
    expect(Object.keys(byNumber.certificate!).sort()).toEqual(briefKeys);
    expect(byNumber.certificate?.holderName).toBeUndefined();
    // La saisie tolère la casse et les espaces.
    const typed = await server.client.get(`/api/verify/${encodeURIComponent(`  ${code.toLowerCase()} `)}`);
    expect(typed.status).toBe(200);
    expect(bodyAs<CertificateVerificationDto>(typed)).toMatchObject({ valid: true });

    // Un suffixe fautif ne rend que la confirmation sommaire, et laisse une trace.
    const wrongSuffix = code.slice(-6) === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
    const wrong = await verify(`${number}-${wrongSuffix}`);
    expect(wrong).toMatchObject({ valid: true, status: 'valid' });
    expect(Object.keys(wrong.certificate!).sort()).toEqual(briefKeys);
    expect(
      await server.db.many(
        "SELECT ip_address FROM security_logs WHERE event_type = 'certificate_verification_mismatch'",
      ),
    ).toEqual([{ ip_address: '127.0.0.1' }]);

    // Inconnu ou mal formé : aucun document.
    for (const unknown of ['CERT-2026-999999', 'nimportequoi', `${number}-`, 'CERT-26-000001']) {
      expect((await server.client.get(`/api/verify/${encodeURIComponent(unknown)}`)).status, unknown).toBe(404);
    }

    // Un compte anonymisé cesse d'être nommé publiquement ; le document vérifié reste sinon identique.
    await server.db.execute('UPDATE users SET anonymized_at = now() WHERE id = $1', [Mariama.id]);
    expect(await verify(code)).toMatchObject({ valid: true, certificate: { holderName: 'Compte supprimé' } });
    expect(
      bodyAs<MyCertificatesDto>(await admin.client.get(`/api/certificates?programId=${certificate.program.id}`))
        .certificates[0],
    ).toMatchObject({ holderName: 'Compte supprimé' });
    await server.db.execute('UPDATE users SET anonymized_at = NULL WHERE id = $1', [Mariama.id]);

    // Base altérée : le contenu ne vérifie plus, le document n'est jamais dit authentique, l'administration est alertée.
    await server.db.execute(
      `UPDATE certificates SET payload_json = jsonb_set(payload_json, '{holder}', '"Quelqu’un d’autre"') WHERE certificate_number = $1`,
      [number],
    );
    const tampered = await verify(code);
    expect(tampered).toMatchObject({ valid: false, status: 'invalid' });
    expect(Object.keys(tampered.certificate!).sort()).toEqual(briefKeys);
    expect(tampered.payload).toMatchObject({ holder: 'Quelqu’un d’autre' });
    const alert = (await mailsOf(server.db)).find((sent) => sent.template_key === 'security_alert');
    expect(alert).toMatchObject({ recipient_email: admin.email, subject: expect.stringContaining('Signature') });
    expect(alert?.text_body).toContain(number);
  });
});

describe('retrait', () => {
  it('révoque un document avec motif, prévient son porteur, ferme son téléchargement, et permet d’en délivrer un nouveau', async () => {
    const { lead, teacher, programId, lessonId, Mariama, certificate } = await issuedDiploma();
    const admin = await member('admin');
    const revokePath = `/api/certificates/${certificate.id}/revoke`;
    const reason = 'Diplôme obtenu par usurpation d’identité.';

    // Seul le droit de retrait passe, et toujours avec un motif.
    expect((await lead.client.post(revokePath, { reason })).status).toBe(403);
    expect((await teacher.client.post(revokePath, { reason })).status).toBe(403);
    expect((await Mariama.client.post(revokePath, { reason })).status).toBe(403);
    expect((await admin.client.post(revokePath, { reason: '' })).status).toBe(400);
    expect((await server.client.post(revokePath, { reason })).status).toBe(401);

    const revoked = await admin.client.post(revokePath, { reason });
    expect(revoked.status).toBe(200);
    const withdrawn = bodyAs<{ certificate: CertificateDto }>(revoked).certificate;
    expect(withdrawn).toMatchObject({
      certificateNumber: certificate.certificateNumber,
      status: 'revoked',
      revokedAt: expect.any(String),
      revocationReason: reason,
    });
    expect(
      await server.db.one('SELECT revocation_reason, revoked_by, revoked_at IS NOT NULL AS dated FROM certificates'),
    ).toEqual({ revocation_reason: reason, revoked_by: admin.id, dated: true });
    // Sans diplôme en vigueur, le porteur redevient l'étudiant admis que son inscription fait de lui.
    expect(await academicStatusOf(Mariama.client)).toBe('etudiant_admis');

    // Le porteur apprend le retrait et son motif ; la trace de sécurité est au niveau d'alerte.
    const mail = (await mailsOf(server.db)).find((sent) => sent.template_key === 'certificate_revoked');
    expect(mail).toMatchObject({ recipient_email: Mariama.email, subject: 'Votre diplôme a été retiré' });
    expect(mail?.text_body).toContain(`Motif : ${reason}`);
    expect(await server.db.many("SELECT severity FROM security_logs WHERE event_type = 'certificate_revoked'")).toEqual(
      [{ severity: 'warning' }],
    );
    expect(await server.db.many("SELECT actor_id FROM audit_logs WHERE action = 'certificate_revoked'")).toEqual([
      { actor_id: admin.id },
    ]);

    // Publiquement, le document n'est plus reconnu comme en vigueur ; son porteur le sait.
    expect(await verify(certificate.verificationCode)).toMatchObject({
      valid: false,
      status: 'revoked',
      certificate: {
        certificateNumber: certificate.certificateNumber,
        revokedAt: expect.any(String),
        holderName: 'Mariama Ba',
      },
    });
    expect(await verify(certificate.certificateNumber)).toMatchObject({ valid: false, status: 'revoked' });
    expect(bodyAs<MyCertificatesDto>(await Mariama.client.get('/api/me/certificates')).certificates[0]).toMatchObject({
      status: 'revoked',
      revocationReason: reason,
    });
    // Il ne se remet plus à son porteur ; l'administration le relit.
    expect(await Mariama.client.get(`/api/me/certificates/${certificate.id}/pdf`)).toMatchObject(
      refused(409, 'CONFLICT'),
    );
    expect((await lead.client.get(`/api/me/certificates/${certificate.id}/pdf`)).status).toBe(200);
    // Un retrait ne se réitère pas.
    expect(await admin.client.post(revokePath, { reason })).toMatchObject(refused(409, 'CONFLICT'));
    expect((await admin.client.post('/api/certificates/9999/revoke', { reason })).status).toBe(404);

    // Le porteur repasse l'examen : un nouveau diplôme lui est délivré, à un numéro neuf.
    const again = await graduate(lead, teacher, Mariama, programId, lessonId, { score: 16 });
    expect(again.certificate).toMatchObject({
      id: expect.any(Number),
      certificateNumber: 'CERT-2026-000002',
      status: 'valid',
      mention: 'Très Bien',
    });
    // Le nouveau diplôme le rétablit dans son statut de diplômé.
    expect(await academicStatusOf(Mariama.client)).toBe('diplome');
    expect(await verify(again.certificate.verificationCode)).toMatchObject({ valid: true, status: 'valid' });
    expect(bodyAs<MyCertificatesDto>(await Mariama.client.get('/api/me/certificates')).certificates).toHaveLength(2);
  });

  it('ne délivre qu’un document en vigueur par formation : un candidat reçu ne s’y représente plus', async () => {
    const { lead, teacher, programId, Mariama } = await issuedDiploma();
    const session = await planExamSession(lead.client, { programId });

    // Ni de lui-même, ni par la scolarité : aucune inscription, donc aucune convocation.
    expect(await Mariama.client.post(`/api/me/exams/${session.id}/register`)).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'ALREADY_ADMITTED' }),
    );
    expect(await lead.client.post(`${examPath(session.id)}/registrations`, { userId: Mariama.id })).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'ALREADY_ADMITTED' }),
    );
    expect(
      await server.db.many('SELECT COUNT(*)::int AS count FROM exam_registrations WHERE exam_session_id = $1', [
        session.id,
      ]),
    ).toEqual([{ count: 0 }]);
    expect((await mailsOf(server.db)).filter((mail) => mail.template_key === 'exam_summons')).toHaveLength(1);

    // Garde-fou : une ligne notée qui remonterait malgré tout (document délivré entre-temps, reprise de données)
    // ne valide pas un second document pour la même formation.
    await bringExamDay(server.db, session.id);
    await server.db.execute(
      `UPDATE exam_sessions SET status = 'completed', results_published_at = now() WHERE id = $1`,
      [session.id],
    );
    const stale = await server.db.one<{ id: number }>(
      `INSERT INTO exam_registrations (exam_session_id, user_id, program_id, status, attendance_signed, signed_by,
         score_over_20, graded_by, graded_at, teacher_comment, convocation_number)
       VALUES ($1, $2, $3, 'graded', TRUE, $4, 15, $5, now(), '', 'CONV-2026-999999') RETURNING id`,
      [session.id, Mariama.id, programId, lead.id, teacher.id],
    );
    expect(await lead.client.post(`/api/exam/registrations/${stale!.id}/validate`)).toMatchObject(
      refused(409, 'CONFLICT', { reason: 'CERTIFICATE_EXISTS' }),
    );
    expect(await server.db.many('SELECT certificate_number FROM certificates')).toEqual([
      { certificate_number: 'CERT-2026-000001' },
    ]);
    // L'inscription reste notée : rien n'a été validé.
    expect((await server.db.one('SELECT status FROM exam_registrations WHERE id = $1', [stale!.id]))?.status).toBe(
      'graded',
    );
  });
});

describe('attestation d’assiduité', () => {
  async function expiredAuditor(programId: number, lessonId: number, watched: number, verified: number) {
    const auditor = await member('auditor');
    const enrollmentId = await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    if (watched > 0) await makeCandidateReady(server.db, auditor.id, programId, lessonId, { watched, verified });
    await server.db.execute(
      `UPDATE enrollments SET audit_started_at = now() - interval '20 days',
         audit_expires_at = now() - interval '6 days' WHERE id = $1`,
      [enrollmentId],
    );
    return auditor;
  }

  it('délivre à un auditeur, à l’issue de son audit, une attestation signée de son suivi vérifié', async () => {
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const admin = await member('admin');
    const { programId, lessonId } = await plantProgram();
    const request = '/api/me/attestations';
    const Mariama = await expiredAuditor(programId, lessonId, 7200, 5400);

    // Avant la fin de l'audit, rien ; ni pour qui n'est pas auditeur, ni sans suivi, ni sans inscription.
    const fresh = await member('auditor');
    await enrollUser(server.db, fresh.id, programId, { track: 'audit' });
    expect(await fresh.client.post(request, { programId })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'audit_not_ended' }),
    );
    const student = await candidate(programId);
    expect(await student.client.post(request, { programId })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'not_auditor' }),
    );
    const idle = await expiredAuditor(programId, lessonId, 0, 0);
    expect(await idle.client.post(request, { programId })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'no_attendance' }),
    );
    const elsewhere = await candidate((await plantProgram()).programId);
    expect(await elsewhere.client.post(request, { programId })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'not_enrolled' }),
    );
    expect((await Mariama.client.post(request, { programId: 9999 })).status).toBe(404);
    expect((await server.client.post(request, { programId })).status).toBe(401);
    expect((await Mariama.client.post(request, { programId, extra: true })).status).toBe(400);

    const issued = await Mariama.client.post(request, { programId });
    expect(issued.status, issued.text).toBe(201);
    const attestation = bodyAs<CertificateDto>(issued);
    expect(attestation).toEqual({
      id: expect.any(Number),
      certificateNumber: 'CERT-2026-000001',
      verificationCode: expect.stringMatching(/^CERT-2026-000001-[A-HJ-NP-Z2-9]{6}$/),
      docType: 'attestation_assiduite',
      docTitle: 'Attestation d’assiduité vérifiée',
      holderName: expect.any(String),
      program: {
        id: programId,
        code: expect.any(String),
        title: expect.any(String),
        level: expect.any(String),
        type: 'cursus',
      },
      issuedAt: expect.any(String),
      mention: null,
      finalScore: null,
      totalHours: 40,
      attendanceRate: 75,
      hoursFollowed: 2,
      examDate: null,
      status: 'valid',
      revokedAt: null,
      revocationReason: null,
    });
    // Une demande renouvelée rend la même attestation : rien n'est délivré deux fois.
    const again = await Mariama.client.post(request, { programId });
    expect(again.status).toBe(200);
    expect(bodyAs<CertificateDto>(again).id).toBe(attestation.id);
    expect(await server.db.many('SELECT certificate_number FROM certificates')).toEqual([
      { certificate_number: 'CERT-2026-000001' },
    ]);
    const mails = await mailsOf(server.db);
    expect(mails.map((mail: MailRecord) => mail.template_key)).toEqual(['certificate_issued']);
    expect(mails[0]).toMatchObject({
      recipient_email: Mariama.email,
      subject: 'Votre attestation d’assiduité est disponible',
    });
    expect(mails[0]?.text_body).toContain('Taux d’assiduité vérifié : 75 %');

    // Elle se télécharge et se vérifie comme tout document signé.
    const pdf = await Mariama.client.get(`/api/me/certificates/${attestation.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('Content-Disposition')).toContain(
      `attachment; filename="attestation_assiduite-${attestation.certificateNumber}.pdf"`,
    );
    expect(await verify(attestation.verificationCode)).toMatchObject({
      valid: true,
      certificate: { docType: 'attestation_assiduite', finalScore: null, hoursFollowed: 2, attendanceRate: 75 },
    });
    // Une attestation ne juge aucune réussite : l'auditeur reste auditeur.
    expect(await academicStatusOf(Mariama.client)).toBe('auditeur');

    // L'administration peut la délivrer pour un auditeur, aux mêmes conditions.
    const Ibrahima = await expiredAuditor(programId, lessonId, 9000, 3600);
    expect(
      await teacher.client.post('/api/certificates/attestations', { userId: Ibrahima.id, programId }),
    ).toMatchObject(refused(403, 'FORBIDDEN'));
    const forStaff = await lead.client.post('/api/certificates/attestations', {
      userId: Ibrahima.id,
      programId,
    });
    expect(forStaff.status).toBe(201);
    expect(bodyAs<CertificateDto>(forStaff)).toMatchObject({
      certificateNumber: 'CERT-2026-000002',
      attendanceRate: 40,
      hoursFollowed: 2.5,
    });
    expect(bodyAs<CertificatePageDto>(await admin.client.get(`/api/certificates?programId=${programId}`)).total).toBe(
      2,
    );
    expect(await lead.client.post('/api/certificates/attestations', { userId: idle.id, programId })).toMatchObject(
      refused(422, 'UNPROCESSABLE', { reason: 'no_attendance' }),
    );
  });
});

describe('conditions de délivrance', () => {
  it('refuse la validation tant qu’une condition manque, et laisse émettre le document à la main', async () => {
    await saveSettings(server.db, { ...DEFAULT_SETTINGS, certificateAutoIssue: false }, null);
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const { programId, lessonId } = await plantProgram({ teacherIds: [teacher.id] });
    const Mariama = await candidate(programId, { firstName: 'Mariama', lastName: 'Ba' });
    const Ibrahima = await candidate(programId, { firstName: 'Ibrahima', lastName: 'Sow' });
    // Mariama est inscrite à deux sessions ; Ibrahima à la seconde seulement.
    const first = await planExamSession(lead.client, { programId });
    const second = await planExamSession(lead.client, { programId });
    const planned = [
      { student: Mariama, session: first },
      { student: Mariama, session: second },
      { student: Ibrahima, session: second },
    ];
    for (const { student, session } of planned) {
      expect((await student.client.post(`/api/me/exams/${session.id}/register`)).status).toBe(201);
    }
    // Première session : conduite jusqu'à la publication, Mariama notée 12.
    const [graded] = await conductExam(server, lead.client, teacher.client, first.id, [
      { userId: Mariama.id, score: 12 },
    ]);
    const validatePath = `/api/exam/registrations/${graded!.id}/validate`;
    // Seconde session : résultats non publiés, Ibrahima noté 15.
    await bringExamDay(server.db, second.id);
    await lead.client.post(`${examPath(second.id)}/status`, { status: 'ongoing' });
    await lead.client.post(`${examPath(second.id)}/attendance`, { absentUserIds: [] });
    const secondRows = bodyAs<{ registrations: ExamRegistrationDto[] }>(
      await lead.client.get(`${examPath(second.id)}/registrations`),
    ).registrations;
    const IbrahimaRow = secondRows.find((row) => row.student.id === Ibrahima.id)!;
    expect(
      (await teacher.client.post(`/api/exam/registrations/${IbrahimaRow.id}/grade`, { scoreOver20: 15, comment: '' }))
        .status,
    ).toBe(200);

    // Sans progression ni assiduité, deux motifs ; puis un seul, puis l'autre.
    const conditions = async (): Promise<string[]> =>
      bodyAs<{ error: { details: { conditions: string[] } } }>(await lead.client.post(validatePath)).error.details
        .conditions;
    expect(await conditions()).toEqual([
      'Progression des modules : 0 % sur 100 % requis.',
      'Assiduité vérifiée : 0 % sur 75 % requis.',
    ]);
    await server.db.execute(
      `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, ended_at, watched_seconds, verified_seconds)
       VALUES ($1, $2, $3, 'valid', now(), 7200, 6000)`,
      [Mariama.id, programId, lessonId],
    );
    await server.db.execute('UPDATE enrollments SET progress_percent = 60 WHERE user_id = $1', [Mariama.id]);
    expect(await conditions()).toEqual(['Progression des modules : 60 % sur 100 % requis.']);
    await server.db.execute('UPDATE enrollments SET progress_percent = 100 WHERE user_id = $1', [Mariama.id]);
    await server.db.execute('UPDATE attendance_sessions SET verified_seconds = 3600 WHERE user_id = $1', [Mariama.id]);
    expect(await conditions()).toEqual(['Assiduité vérifiée : 50 % sur 75 % requis.']);
    expect(
      (await server.db.one<{ status: string }>('SELECT status FROM exam_registrations WHERE id = $1', [graded!.id]))
        ?.status,
    ).toBe('graded');

    // Résultats non publiés : la validation attend.
    expect(await lead.client.post(`/api/exam/registrations/${IbrahimaRow.id}/validate`)).toMatchObject(
      refused(409, 'CONFLICT'),
    );

    // Conditions réunies : validée, sans document (émission manuelle demandée).
    await server.db.execute('UPDATE attendance_sessions SET verified_seconds = 6000 WHERE user_id = $1', [Mariama.id]);
    const validated = await lead.client.post(validatePath);
    expect(validated.status).toBe(200);
    expect(bodyAs<{ registration: ExamRegistrationDto; certificate: CertificateDto | null }>(validated)).toMatchObject({
      registration: { status: 'validated', certificateId: null },
      certificate: null,
    });
    // Son inscription à l'autre session n'a plus d'objet : elle est annulée ; celle d'Ibrahima reste.
    expect(
      await server.db.many<{ status: string }>(
        'SELECT status FROM exam_registrations WHERE exam_session_id = $1 ORDER BY id',
        [second.id],
      ),
    ).toEqual([{ status: 'cancelled' }, { status: 'graded' }]);
    expect(
      (
        await server.db.one<{ progress_percent: number }>(
          'SELECT progress_percent FROM enrollments WHERE user_id = $1 AND program_id = $2',
          [Mariama.id, programId],
        )
      )?.progress_percent,
    ).toBe(100);
    // Trois convocations, le résultat publié de la première session, et aucun message de délivrance.
    const soFar = await mailsOf(server.db);
    expect(soFar.map((mail) => mail.template_key).sort()).toEqual([
      'exam_results',
      'exam_summons',
      'exam_summons',
      'exam_summons',
    ]);

    // Émission manuelle, par qui délivre les documents.
    const issuePath = `/api/exam/registrations/${graded!.id}/certificate`;
    expect((await teacher.client.post(issuePath)).status).toBe(403);
    const issued = await lead.client.post(issuePath);
    expect(issued.status).toBe(201);
    const certificate = bodyAs<CertificateDto>(issued);
    expect(certificate).toMatchObject({
      certificateNumber: 'CERT-2026-000001',
      docType: 'diplome',
      mention: 'Assez Bien',
      finalScore: 12,
      attendanceRate: 83,
    });
    expect(await lead.client.post(issuePath)).toMatchObject(refused(409, 'CONFLICT'));
    expect(
      (
        await server.db.one<{ certificate_id: number | null }>(
          'SELECT certificate_id FROM exam_registrations WHERE id = $1',
          [graded!.id],
        )
      )?.certificate_id,
    ).toBe(certificate.id);
    expect((await mailsOf(server.db)).filter((mail) => mail.template_key === 'certificate_issued')).toHaveLength(1);
    // Rien à délivrer pour une évaluation qui n'est pas validée.
    expect((await lead.client.post(`/api/exam/registrations/${IbrahimaRow.id}/certificate`)).status).toBe(409);
  });
});
