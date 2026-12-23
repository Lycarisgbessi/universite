import type { Request, Response, Router } from 'express';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import { publicContext, requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { IdParams } from '../http/validate.ts';
import { notFound, tooManyRequests } from '../errors.ts';
import { sendStoredFile } from '../lib/send-file.ts';
import {
  AttestationRequestSchema,
  CandidateQuerySchema,
  CertificateAttestationSchema,
  CertificateListQuerySchema,
  CertificateRevokeSchema,
  type CertificateRevokeInput,
  ExamAttendanceSchema,
  ExamGradeSchema,
  type ExamGradeInput,
  ExamSessionCreateSchema,
  type ExamSessionCreateInput,
  ExamSessionListQuerySchema,
  type ExamSessionListQuery,
  ExamSessionPatchSchema,
  type ExamSessionPatchInput,
  ExamSessionStatusSchema,
  type ExamSessionStatusInput,
  RegistrationIdParams,
  RegistrationUserSchema,
  SearchQuerySchema,
  type SearchQuery,
  SessionIdParams,
  SessionUserParams,
  VerificationCodeParams,
} from '../schemas/exams.ts';
import {
  attendanceSheetFor,
  cancelRegistration,
  cancelSelfRegistration,
  createExamSession,
  examCandidatesFor,
  type ExamActor,
  examSessionFor,
  gradeRegistration,
  issueCertificateFor,
  listExamSessionsFor,
  myConvocationPdf,
  myExams,
  myRegistrations,
  publishResults,
  recordAttendance,
  registerSelf,
  registerStudent,
  sessionRegistrations,
  setExamSessionStatus,
  updateExamSession,
  validateRegistration,
} from '../services/exams.ts';
import {
  certificatePdfFor,
  issueAttendanceCertificateFor,
  myCertificates,
  programCertificates,
  requestAttendanceCertificate,
  revokeCertificate,
  verificationKey,
  verifyCertificate,
} from '../services/certificates.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

/** Téléchargements de documents par minute et par compte : libre pour un humain, borné pour un programme. */
const DOWNLOADS_PER_MINUTE = 60;

/** Compte agissant, avec ce qu'il faut pour tracer son action. */
const actorOf = (req: Request, res: Response): ExamActor => {
  const ctx = requestContext(req, res);
  return { id: ctx.userId, role: ctx.user.role, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId };
};

/** Document PDF remis en téléchargement : jamais affiché comme une page du site. */
const sendPdf = (res: Response, buffer: Buffer, fileName: string): void =>
  sendStoredFile(res, { buffer, mime: 'application/pdf', fileName }, 'attachment');

// ---------------------------------------------------------------------------
// Sessions d'examen, côté équipe pédagogique
// ---------------------------------------------------------------------------

const sessions: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await listExamSessionsFor(ctx.db, ctx.user, validated<ExamSessionListQuery>(req, 'query')));
};

const create: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res
    .status(201)
    .json(await createExamSession(ctx.db, actorOf(req, res), validated<ExamSessionCreateInput>(req, 'body')));
};

const session: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(await examSessionFor(ctx.db, ctx.user, sessionId));
};

const update: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(
    await updateExamSession(ctx.db, actorOf(req, res), sessionId, validated<ExamSessionPatchInput>(req, 'body')),
  );
};

const status: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(
    await setExamSessionStatus(
      ctx.db,
      actorOf(req, res),
      sessionId,
      validated<ExamSessionStatusInput>(req, 'body').status,
    ),
  );
};

const publish: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(await publishResults(ctx.db, actorOf(req, res), sessionId));
};

const registrations: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(await sessionRegistrations(ctx.db, actorOf(req, res), sessionId, validated<SearchQuery>(req, 'query')));
};

const candidates: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(
    await examCandidatesFor(ctx.db, actorOf(req, res), sessionId, validated<{ search: string }>(req, 'query').search),
  );
};

const sheet: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  const file = await attendanceSheetFor(ctx.db, actorOf(req, res), sessionId);
  sendPdf(res, file.buffer, file.fileName);
};

const registerFor: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res
    .status(201)
    .json(
      await registerStudent(ctx.db, actorOf(req, res), sessionId, validated<{ userId: number }>(req, 'body').userId),
    );
};

const cancelFor: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId, userId } = validated<{ sessionId: number; userId: number }>(req, 'params');
  await cancelRegistration(ctx.db, actorOf(req, res), sessionId, userId);
  res.status(204).end();
};

const attendance: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.json(
    await recordAttendance(
      ctx.db,
      actorOf(req, res),
      sessionId,
      validated<{ absentUserIds: number[] }>(req, 'body').absentUserIds,
    ),
  );
};

const grade: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated<{ registrationId: number }>(req, 'params');
  res.json(await gradeRegistration(ctx.db, actorOf(req, res), registrationId, validated<ExamGradeInput>(req, 'body')));
};

const validate: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated<{ registrationId: number }>(req, 'params');
  res.json(await validateRegistration(ctx.db, actorOf(req, res), registrationId));
};

const issueDocument: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated<{ registrationId: number }>(req, 'params');
  res.status(201).json(await issueCertificateFor(ctx.db, actorOf(req, res), registrationId));
};

// ---------------------------------------------------------------------------
// Côté candidat
// ---------------------------------------------------------------------------

const myExamsHandler: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await myExams(ctx.db, ctx.user));
};

const register: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  res.status(201).json(await registerSelf(ctx.db, actorOf(req, res), sessionId));
};

const withdraw: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated<{ sessionId: number }>(req, 'params');
  await cancelSelfRegistration(ctx.db, actorOf(req, res), sessionId);
  res.status(204).end();
};

const myRegistrationsHandler: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await myRegistrations(ctx.db, ctx.user));
};

const convocation: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated<{ registrationId: number }>(req, 'params');
  const file = await myConvocationPdf(ctx.db, ctx.user, registrationId);
  if (!file) throw notFound('Convocation introuvable.');
  sendPdf(res, file.buffer, file.fileName);
};

// ---------------------------------------------------------------------------
// Documents délivrés
// ---------------------------------------------------------------------------

const certificatesOfUser: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ certificates: await myCertificates(ctx.db, ctx.userId) });
};

const download: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const limit = await consumeRateLimit(ctx.db, `certificate-pdf:${ctx.userId}`, DOWNLOADS_PER_MINUTE, 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de téléchargements rapprochés. Réessayez dans un instant.', limit.retryAfterSeconds);
  }
  const file = await certificatePdfFor(ctx.db, { id: ctx.userId, role: ctx.user.role }, id, {
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
  });
  if (!file) throw notFound('Document introuvable.');
  sendPdf(res, file.buffer, file.fileName);
};

const attestation: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const issued = await requestAttendanceCertificate(
    ctx.db,
    ctx.user,
    validated<{ programId: number }>(req, 'body').programId,
  );
  res.status(issued.issued ? 201 : 200).json(issued.certificate);
};

const certificatesOfProgram: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated<{ programId: number; search: string; page: number; limit: number }>(req, 'query');
  res.json(await programCertificates(ctx.db, ctx.user, query));
};

const attestationFor: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId, programId } = validated<{ userId: number; programId: number }>(req, 'body');
  const issued = await issueAttendanceCertificateFor(ctx.db, actorOf(req, res), userId, programId);
  res.status(issued.issued ? 201 : 200).json(issued.certificate);
};

const revoke: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const { reason } = validated<CertificateRevokeInput>(req, 'body');
  res.json({ certificate: await revokeCertificate(ctx.db, actorOf(req, res), id, reason) });
};

// ---------------------------------------------------------------------------
// Vérification publique
// ---------------------------------------------------------------------------

const key: Handler = async (_req, res) => {
  res.json(verificationKey());
};

const verify: Handler = async (req, res) => {
  const ctx = publicContext(req, res);
  const { code } = validated<{ code: string }>(req, 'params');
  const userAgent = req.headers['user-agent'];
  res.json(
    await verifyCertificate(ctx.db, code, { ip: ctx.ip, userAgent: typeof userAgent === 'string' ? userAgent : '' }),
  );
};

/** Dernière référence du registre : alimente l'exemple réellement vérifiable de la page publique. */
const exemple: Handler = async (req, res) => {
  const ctx = publicContext(req, res);
  const row = await ctx.db.one<{ certificate_number: string }>(
    'SELECT certificate_number FROM certificates ORDER BY issued_at DESC, id DESC LIMIT 1',
  );
  res.json({ reference: row?.certificate_number ?? null });
};

const TAG_EXAMS = ['Examens'];
const TAG_CERTIFICATES = ['Certificats'];

export function examRouteSpecs(): RouteSpec[] {
  return [
    // Sessions d'examen, pour l'équipe pédagogique.
    {
      method: 'get',
      path: '/api/exam/sessions',
      summary: 'Sessions d’examen, d’une formation ou de toutes',
      tags: TAG_EXAMS,
      auth: 'session',
      query: ExamSessionListQuerySchema,
      handler: sessions,
    },
    {
      method: 'post',
      path: '/api/exam/sessions',
      summary: 'Planifier une session d’examen en présentiel',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      body: ExamSessionCreateSchema,
      handler: create,
    },
    {
      method: 'get',
      path: '/api/exam/sessions/:sessionId',
      summary: 'Détail d’une session d’examen',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      handler: session,
    },
    {
      method: 'patch',
      path: '/api/exam/sessions/:sessionId',
      summary: 'Modifier une session ; ses inscrits sont convoqués à nouveau si la date ou le lieu change',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      params: SessionIdParams,
      body: ExamSessionPatchSchema,
      handler: update,
    },
    {
      method: 'post',
      path: '/api/exam/sessions/:sessionId/status',
      summary: 'Démarrer, clore ou annuler une session',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      params: SessionIdParams,
      body: ExamSessionStatusSchema,
      handler: status,
    },
    {
      method: 'post',
      path: '/api/exam/sessions/:sessionId/publish',
      summary: 'Publier les résultats d’une session close et entièrement notée',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      params: SessionIdParams,
      handler: publish,
    },
    {
      method: 'get',
      path: '/api/exam/sessions/:sessionId/registrations',
      summary: 'Inscrits d’une session, pour la feuille d’émargement et les notes',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      query: SearchQuerySchema,
      handler: registrations,
    },
    {
      method: 'get',
      path: '/api/exam/sessions/:sessionId/candidates',
      summary: 'Inscrits à la formation qu’on peut encore inscrire à la session',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      query: CandidateQuerySchema,
      handler: candidates,
    },
    {
      method: 'get',
      path: '/api/exam/sessions/:sessionId/attendance-sheet',
      summary: 'Feuille d’émargement au format PDF',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      handler: sheet,
    },
    {
      method: 'post',
      path: '/api/exam/sessions/:sessionId/registrations',
      summary: 'Inscrire un candidat à la session (scolarité)',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      params: SessionIdParams,
      body: RegistrationUserSchema,
      handler: registerFor,
    },
    {
      method: 'delete',
      path: '/api/exam/sessions/:sessionId/registrations/:userId',
      summary: 'Annuler l’inscription d’un candidat (scolarité)',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'exams:manage',
      params: SessionUserParams,
      handler: cancelFor,
    },
    {
      method: 'post',
      path: '/api/exam/sessions/:sessionId/attendance',
      summary: 'Constater les présences depuis la feuille d’émargement signée',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      body: ExamAttendanceSchema,
      handler: attendance,
    },
    {
      method: 'post',
      path: '/api/exam/registrations/:registrationId/grade',
      summary: 'Saisir ou corriger la note d’un candidat présent',
      tags: TAG_EXAMS,
      auth: 'session',
      params: RegistrationIdParams,
      body: ExamGradeSchema,
      handler: grade,
    },
    {
      method: 'post',
      path: '/api/exam/registrations/:registrationId/validate',
      summary: 'Valider une évaluation et délivrer son document signé',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'certificates:issue',
      params: RegistrationIdParams,
      handler: validate,
    },
    {
      method: 'post',
      path: '/api/exam/registrations/:registrationId/certificate',
      summary: 'Délivrer le document d’une évaluation validée (émission manuelle)',
      tags: TAG_EXAMS,
      auth: 'permission',
      permission: 'certificates:issue',
      params: RegistrationIdParams,
      handler: issueDocument,
    },

    // Côté candidat.
    {
      method: 'get',
      path: '/api/me/exams',
      summary: 'Sessions d’examen à venir de mes formations, et mes conditions',
      tags: TAG_EXAMS,
      auth: 'session',
      handler: myExamsHandler,
    },
    {
      method: 'post',
      path: '/api/me/exams/:sessionId/register',
      summary: 'S’inscrire à une session d’examen ; la convocation part par e-mail',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      handler: register,
    },
    {
      method: 'delete',
      path: '/api/me/exams/:sessionId/register',
      summary: 'Se désister d’une session d’examen',
      tags: TAG_EXAMS,
      auth: 'session',
      params: SessionIdParams,
      handler: withdraw,
    },
    {
      method: 'get',
      path: '/api/me/exam-registrations',
      summary: 'Mes inscriptions aux examens, résultats compris une fois publiés',
      tags: TAG_EXAMS,
      auth: 'session',
      handler: myRegistrationsHandler,
    },
    {
      method: 'get',
      path: '/api/me/exam-registrations/:registrationId/convocation',
      summary: 'Ma convocation au format PDF',
      tags: TAG_EXAMS,
      auth: 'session',
      params: RegistrationIdParams,
      handler: convocation,
    },

    // Documents délivrés.
    {
      method: 'get',
      path: '/api/me/certificates',
      summary: 'Mes diplômes, certificats et attestations',
      tags: TAG_CERTIFICATES,
      auth: 'session',
      handler: certificatesOfUser,
    },
    {
      method: 'get',
      path: '/api/me/certificates/:id/pdf',
      summary: 'Télécharger un de mes documents signés',
      tags: TAG_CERTIFICATES,
      auth: 'session',
      params: IdParams,
      handler: download,
    },
    {
      method: 'post',
      path: '/api/me/attestations',
      summary: 'Demander mon attestation d’assiduité (voie d’audit)',
      tags: TAG_CERTIFICATES,
      auth: 'session',
      body: AttestationRequestSchema,
      handler: attestation,
    },
    {
      method: 'get',
      path: '/api/certificates',
      summary: 'Registre des documents délivrés d’une formation',
      tags: TAG_CERTIFICATES,
      auth: 'permission',
      permission: 'certificates:issue',
      query: CertificateListQuerySchema,
      handler: certificatesOfProgram,
    },
    {
      method: 'post',
      path: '/api/certificates/attestations',
      summary: 'Délivrer l’attestation d’assiduité d’un auditeur',
      tags: TAG_CERTIFICATES,
      auth: 'permission',
      permission: 'certificates:issue',
      body: CertificateAttestationSchema,
      handler: attestationFor,
    },
    {
      method: 'post',
      path: '/api/certificates/:id/revoke',
      summary: 'Révoquer un document délivré, avec motif',
      tags: TAG_CERTIFICATES,
      auth: 'permission',
      permission: 'certificates:revoke',
      params: IdParams,
      body: CertificateRevokeSchema,
      handler: revoke,
    },

    // Vérification publique. La clé est déclarée avant le code : sinon « key » serait pris pour un numéro.
    {
      method: 'get',
      path: '/api/verify/key',
      summary: 'Clé publique de signature des documents, pour vérifier hors plateforme',
      tags: ['Vérification'],
      auth: 'public',
      handler: key,
    },
    {
      method: 'get',
      path: '/api/verify/exemple',
      summary: 'Dernière référence du registre public, pour l’exemple de la page de vérification',
      tags: ['Vérification'],
      auth: 'public',
      handler: exemple,
    },
    {
      method: 'get',
      path: '/api/verify/:code',
      summary: 'Vérifier publiquement un diplôme, un certificat ou une attestation',
      tags: ['Vérification'],
      auth: 'public',
      params: VerificationCodeParams,
      handler: verify,
    },
  ];
}

export function mountExamRoutes(api: Router, records: RouteRecord[]): void {
  registerRoutes(api, examRouteSpecs(), records);
}
