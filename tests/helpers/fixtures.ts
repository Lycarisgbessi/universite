import sharp from 'sharp';
import { hashPassword } from '../../server/auth/password.ts';
import { createSession } from '../../server/auth/session.ts';
import { searchTextOf } from '../../server/db/repositories/programs.ts';
import type { Db } from '../../server/db/client.ts';
import { TEST_PASSWORD, type TestClient, type TestResponse, type TestServer } from './test-server.ts';

/**
 * Données d'essai prêtes à l'emploi. Les tests insèrent directement les lignes dont ils ont
 * besoin, puis ouvrent une session sans passer par le code à usage unique (testé ailleurs).
 */

export const TEST_PASSWORD_HASH: string = await hashPassword(TEST_PASSWORD);

export interface UserOverrides {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  role?: 'student' | 'auditor' | 'teacher' | 'pedagogical_lead' | 'finance' | 'admin';
  academicStatus?: 'prospect' | 'candidat' | 'etudiant_admis' | 'auditeur' | 'diplome';
  emailVerified?: boolean;
  isActive?: boolean;
  teacherTitle?: string;
}

let userCounter = 0;

export async function createUser(db: Db, overrides: UserOverrides = {}): Promise<{ id: number; email: string }> {
  userCounter += 1;
  const role = overrides.role ?? 'student';
  const email = overrides.email ?? `utilisateur-${userCounter}@exemple.gn`;
  const row = await db.one<{ id: number }>(
    `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status,
       email_verified, is_active, teacher_title)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      overrides.firstName ?? 'Prénom',
      overrides.lastName ?? `Nom-${userCounter}`,
      overrides.phone ?? `+2246220000${String(userCounter).padStart(2, '0')}`,
      email,
      TEST_PASSWORD_HASH,
      role,
      overrides.academicStatus ?? (role === 'auditor' ? 'auditeur' : 'prospect'),
      overrides.emailVerified ?? true,
      overrides.isActive ?? true,
      overrides.teacherTitle ?? '',
    ],
  );
  return { id: row!.id!, email };
}

const SESSION_HEADERS = { 'User-Agent': 'Test-Navigateur/1.0', 'Accept-Language': 'fr-FR' };

/**
 * Ouvre une session valide pour un utilisateur et la pose sur un nouveau client HTTP.
 * Le client envoie les mêmes en-têtes de navigateur que lors de l'ouverture : la session
 * est en effet liée à l'environnement de navigation (détection du partage de session).
 */
export async function sessionFor(server: TestServer, userId: number): Promise<TestClient> {
  const client = server.client.fork();
  const session = await createSession(server.db, userId, {
    ip: '127.0.0.1',
    userAgent: SESSION_HEADERS['User-Agent'],
    acceptLanguage: SESSION_HEADERS['Accept-Language'],
  });
  client.extraHeaders = { ...SESSION_HEADERS };
  client.adoptSession(`valmont_session=${session.token}`, session.csrfToken);
  return client;
}

export interface ProgramOverrides {
  code?: string;
  title?: string;
  type?: 'cursus' | 'ponctuelle';
  priceGnf?: number;
  applicationFeeGnf?: number;
  registrationFeeGnf?: number;
  auditEligible?: boolean;
  isPublished?: boolean;
  teacherIds?: number[];
}

let programCounter = 0;

export async function createProgram(db: Db, overrides: ProgramOverrides = {}): Promise<{ id: number; slug: string }> {
  programCounter += 1;
  const type = overrides.type ?? 'cursus';
  const code = overrides.code ?? `TST-${programCounter}`;
  const slug = `test-${programCounter}`;
  const title = overrides.title ?? `Formation de test ${programCounter}`;
  const row = await db.one<{ id: number }>(
    `INSERT INTO programs (code, slug, title, type, domain, level, format_label, duration_label, total_hours,
       price_gnf, application_fee_gnf, registration_fee_gnf, audit_eligible, is_published, summary,
       objectives_json, semesters_json, internships_json, practicals_json, prerequisites, schedule_label,
       min_attendance_percent, search_text)
     VALUES ($1, $2, $3, $4, 'Test', 'Niveau test', 'Hybride', '8 semaines', 40, $5, $6, $7, $8, $9,
       'Formation de test', '[]', '[]', '[]', '[]', 'Aucun', 'Continu', 75, $10)
     RETURNING id`,
    [
      code,
      slug,
      title,
      type,
      overrides.priceGnf ?? 1_000_000,
      type === 'ponctuelle' ? 0 : (overrides.applicationFeeGnf ?? 250_000),
      type === 'ponctuelle' ? 0 : (overrides.registrationFeeGnf ?? 600_000),
      overrides.auditEligible ?? true,
      overrides.isPublished ?? true,
      searchTextOf({ title, domain: 'Test', level: 'Niveau test', summary: 'Formation de test' }),
    ],
  );
  if (!row) throw new Error('Formation de test non créée.');
  const id = row.id;
  if (overrides.teacherIds?.length) {
    for (const [index, userId] of overrides.teacherIds.entries()) {
      await db.exec('INSERT INTO program_teachers (program_id, user_id, is_main, sort_order) VALUES ($1, $2, $3, $4)', [
        id,
        userId,
        index === 0,
        index,
      ]);
    }
  }
  return { id, slug };
}

export interface LessonSeed {
  orderIndex: number;
  title: string;
  kind?: 'video' | 'document' | 'webinar' | 'quiz' | 'text' | 'link';
  auditAccessible?: boolean;
  status?: 'draft' | 'published';
  durationMinutes?: number;
  quiz?: unknown;
}

export async function createModule(
  db: Db,
  programId: number,
  lessons: LessonSeed[] = [],
  options: { title?: string; orderIndex?: number; sequentialUnlock?: boolean } = {},
): Promise<number> {
  const module = await db.one<{ id: number }>(
    `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, $2, $3, 'Module de test', $4) RETURNING id`,
    [programId, options.orderIndex ?? 1, options.title ?? 'Module de test', options.sequentialUnlock ?? true],
  );
  const moduleId = module!.id!;
  for (const lesson of lessons) {
    await db.exec(
      `INSERT INTO lessons (module_id, order_index, title, kind, duration_minutes, audit_accessible, status,
         content_body, quiz_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Contenu de la leçon', $8::jsonb)`,
      [
        moduleId,
        lesson.orderIndex,
        lesson.title,
        lesson.kind ?? 'text',
        lesson.durationMinutes ?? 15,
        lesson.auditAccessible ?? false,
        lesson.status ?? 'published',
        lesson.quiz ? JSON.stringify(lesson.quiz) : null,
      ],
    );
  }
  return moduleId;
}

export interface SeededLesson {
  id: number;
  orderIndex: number;
  title: string;
}

export interface SeededModule {
  id: number;
  lessons: SeededLesson[];
}

export interface ModuleSeed {
  title?: string;
  sequentialUnlock?: boolean;
  lessons: LessonSeed[];
}

/**
 * Implante un cursus (modules et leçons, dans l'ordre donné) et renvoie l'identifiant de chaque
 * module et de chaque leçon, pour les désigner dans les tests.
 */
export async function seedCurriculum(db: Db, programId: number, modules: ModuleSeed[]): Promise<SeededModule[]> {
  const seeded: SeededModule[] = [];
  for (const [index, seed] of modules.entries()) {
    const id = await createModule(db, programId, seed.lessons, {
      title: seed.title,
      orderIndex: index + 1,
      sequentialUnlock: seed.sequentialUnlock ?? true,
    });
    const rows = await db.many<{ id: number; order_index: number; title: string }>(
      'SELECT id, order_index, title FROM lessons WHERE module_id = $1 ORDER BY order_index ASC, id ASC',
      [id],
    );
    seeded.push({
      id,
      lessons: rows.map((row) => ({ id: row.id, orderIndex: row.order_index, title: row.title })),
    });
  }
  return seeded;
}

export interface EnrollmentSeed {
  track?: 'audit' | 'certified';
  status?: 'active' | 'blocked_payment' | 'completed' | 'archived';
  /** Âge de la voie d'audit, en jours (au-delà de la durée de la formation, elle est expirée). */
  auditAgeDays?: number;
}

/** Inscrit un compte à une formation, sans passer par l'admission ni le paiement (testés ailleurs). */
export async function enrollUser(
  db: Db,
  userId: number,
  programId: number,
  seed: EnrollmentSeed = {},
): Promise<number> {
  const track = seed.track ?? 'certified';
  const row = await db.one<{ id: number }>(
    `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, audit_started_at, audit_expires_at)
     VALUES ($1, $2, $3, $4, 'full',
             CASE WHEN $3::text = 'audit' THEN now() - ($5::int * interval '1 day') END,
             CASE WHEN $3::text = 'audit' THEN now() - ($5::int * interval '1 day')
                   + (SELECT audit_days FROM programs WHERE id = $2) * interval '1 day' END)
     RETURNING id`,
    [userId, programId, track, seed.status ?? 'active', seed.auditAgeDays ?? 0],
  );
  return row!.id!;
}

/** Fait accepter à un compte le contrôle d'assiduité par webcam, requis avant tout suivi de présence. */
export async function consentToAttendance(client: TestClient): Promise<void> {
  const recorded = await client.post('/api/me/attendance-consent', { accepted: true });
  if (recorded.status !== 201) throw new Error('Accord au contrôle d’assiduité non enregistré.');
}

/**
 * Fait reculer l'horloge du dernier signal de présence, comme si le temps avait passé.
 * Le serveur crédite le temps à partir de cette horloge, jamais d'après le navigateur.
 */
export async function elapseSinceLastSignal(db: Db, sessionId: number, seconds: number): Promise<void> {
  await db.exec(
    `UPDATE attendance_sessions
     SET last_heartbeat_at = last_heartbeat_at - ($2::int * interval '1 second'),
         last_credit_at = last_credit_at - ($2::int * interval '1 second')
     WHERE id = $1`,
    [sessionId, seconds],
  );
}

/** Image photographique de test (uniforme), pour les versements que le serveur re-encode. */
export async function sampleJpeg(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 96, g: 128, b: 160 } } })
    .jpeg({ quality: 90 })
    .toBuffer();
}
export function samplePng(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
}

/** Petit fichier PDF (structure minimale), reconnu à son en-tête « %PDF ». */
export function samplePdf(): Buffer {
  return Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n' +
      'trailer<</Root 1 0 R/Size 3>>\n%%EOF\n',
    'latin1',
  );
}

/** Envoie un versement de fichier (formulaire multipart, comme le fait le navigateur). */
export function uploadFile(
  client: TestClient,
  path: string,
  file: { name: string; type: string; buffer: Buffer },
): Promise<TestResponse> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.type }), file.name);
  return client.request('POST', path, { body: form });
}
