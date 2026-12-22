import { enqueueEmail } from '../../server/email/queue.ts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DashboardDto } from '../../shared/api/admin.ts';
import {
  createUser,
  enrollUser,
  createProgram,
  seedCurriculum,
  sessionFor,
  type UserOverrides,
} from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

/**
 * Tableau de bord et exports : chaque rôle n'y voit que son affaire, les chiffres sont
 * ceux du moment, et chaque export est tracé au journal.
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

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}) {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

const PATH = '/api/admin/dashboard';

async function seedWorld() {
  const db = server.db;
  const course = await createProgram(db, { code: 'ARCH-L1', title: 'Licence d’architecture' });
  const workshop = await createProgram(db, { code: 'ATELIER', title: 'Atelier ponctuel' });
  const modules = await seedCurriculum(db, course.id, [
    { lessons: [{ orderIndex: 1, title: 'Introduction', durationMinutes: 60 }] },
  ]);
  const lessonId = modules[0]!.lessons[0]!.id;
  const Mariama = await createUser(db, { firstName: 'Mariama', lastName: 'Ba' });
  const Ibrahima = await createUser(db, { role: 'auditor', firstName: 'Ibrahima', lastName: 'Sow' });
  const enrollmentId = await enrollUser(db, Mariama.id, course.id);
  const auditId = await enrollUser(db, Ibrahima.id, workshop.id, { track: 'audit' });
  await db.execute('UPDATE enrollments SET progress_percent = 80 WHERE id = $1', [enrollmentId]);
  await db.execute('UPDATE enrollments SET progress_percent = 20 WHERE id = $1', [auditId]);
  await db.execute(
    `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, ended_at, watched_seconds, verified_seconds)
     VALUES ($1, $2, $3, 'valid', now(), 3600, 2700)`,
    [Mariama.id, course.id, lessonId],
  );
  const invoice = await db.one<{ id: number }>(
    `INSERT INTO invoices (invoice_number, user_id, program_id, label, total_amount_gnf, paid_amount_gnf, status)
     VALUES ('FAC-2026-000001', $1, $2, 'Inscription', 500000, 500000, 'paid') RETURNING id`,
    [Mariama.id, course.id],
  );
  const order = await db.one<{ id: number }>(
    `INSERT INTO payment_orders (public_id, user_id, program_id, purpose, method, amount_gnf, status, provider,
       invoice_id, idempotency_key, expires_at, paid_at)
     VALUES ('cmd-0001', $1, $2, 'registration_fee', 'orange_money', 500000, 'paid', 'orange_money',
       $3, 'idem-0001', now() + interval '1 day', now()) RETURNING id`,
    [Mariama.id, course.id, invoice!.id],
  );
  await db.execute(
    `INSERT INTO payments (order_id, invoice_id, user_id, program_id, receipt_number, purpose, method, provider, amount_gnf)
     VALUES ($1, $2, $3, $4, 'REC-2026-000001', 'registration_fee', 'orange_money', 'orange_money', 500000)`,
    [order!.id, invoice!.id, Mariama.id, course.id],
  );
  await db.execute(
    `INSERT INTO payment_orders (public_id, user_id, program_id, purpose, method, amount_gnf, status, provider,
       idempotency_key, expires_at)
     VALUES ('cmd-0002', $1, $2, 'tuition', 'bank_transfer', 1500000, 'awaiting_transfer', 'transfer',
       'idem-0002', now() + interval '1 day')`,
    [Mariama.id, course.id],
  );
  await db.execute(
    `INSERT INTO exam_sessions (program_id, title, session_at, location_campus, supervisor_name, capacity)
     VALUES ($1, 'Examen final', now() + interval '10 days', 'Campus', 'Surveillant', 30)`,
    [course.id],
  );
  return { course, workshop, Mariama, Ibrahima, enrollmentId, auditId, lessonId };
}

describe('tableau de bord', () => {
  it('est réservé aux rôles qui y ont un accès, et rend chaque partie à qui la lit', async () => {
    const admin = await member('admin');
    const teacher = await member('teacher');
    const student = await member('student');
    await seedWorld();

    expect((await teacher.client.get(PATH)).status).toBe(403);
    expect((await student.client.get(PATH)).status).toBe(403);
    expect((await server.client.get(PATH)).status).toBe(401);

    const view = bodyAs<DashboardDto>(await admin.client.get(PATH));
    expect(view.generatedAt).toBeTruthy();
    expect(view.revenue).toMatchObject({
      totalGnf: 500000,
      paymentsCount: 1,
      monthGnf: 500000,
      pendingOrders: 1,
      proofsToReview: 0,
      byMethod: [{ method: 'orange_money', count: 1, totalGnf: 500000 }],
    });
    expect(view.enrollments).toMatchObject({
      active: 2,
      auditors: 1,
      averageProgressPercent: 50,
      // À égalité d'effectifs, par titre croissant.
      byProgram: [
        { code: 'ATELIER', students: 1, averageProgressPercent: 20 },
        { code: 'ARCH-L1', students: 1, averageProgressPercent: 80 },
      ],
    });
    expect(view.attendance).toMatchObject({
      averageVerifiedPercent: 75,
      flaggedSessions: 0,
    });
    expect(view.activity).toMatchObject({
      // L'administrateur, l'enseignant et l'étudiant des épreuves, plus les deux inscrits du monde d'essai.
      users: 5,
      students: 2,
      auditors: 1,
      staff: 2,
      upcomingExamSessions: 1,
      certificatesIssued: 0,
    });
  });

  it('masque à la direction pédagogique les revenus, au service financier les détails de suivi', async () => {
    await seedWorld();
    const lead = await member('pedagogical_lead');
    const finance = await member('finance');

    const forLead = bodyAs<DashboardDto>(await lead.client.get(PATH));
    expect(forLead.revenue).toMatchObject({ totalGnf: 0, paymentsCount: 0, byMethod: [] });
    expect(forLead.enrollments.active).toBe(2);
    expect(forLead.activity.certificatesIssued).toBe(0);
    expect(forLead.activity.users).toBeGreaterThan(0);

    const forFinance = bodyAs<DashboardDto>(await finance.client.get(PATH));
    expect(forFinance.revenue.totalGnf).toBe(500000);
    expect(forFinance.enrollments).toMatchObject({ active: 0, byProgram: [] });
    expect(forFinance.attendance).toMatchObject({ averageVerifiedPercent: 0 });
    expect(forFinance.activity.students).toBe(0);
  });

  it('reste exact au fil des faits : une inscription suspendue, une séance suspecte, un message en échec', async () => {
    const admin = await member('admin');
    const { course, Mariama, enrollmentId, lessonId } = await seedWorld();
    await server.db.execute(
      "UPDATE enrollments SET status = 'blocked_payment', blocked_reason = 'Échéance dépassée' WHERE id = $1",
      [enrollmentId],
    );
    await server.db.execute(
      `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, watched_seconds, verified_seconds)
       VALUES ($1, $2, $3, 'flagged', 600, 0)`,
      [Mariama.id, course.id, lessonId],
    );
    await enqueueEmail(server.db, {
      recipientEmail: 'personne@exemple.gn',
      recipientName: 'Personne',
      templateKey: 'notification',
      subject: 'À envoyer',
      htmlBody: '<p>À envoyer</p>',
      textBody: 'À envoyer',
    });
    await server.db.execute(`UPDATE email_jobs SET status = 'failed', error = 'Prestataire absent'`);
    const view = bodyAs<DashboardDto>(await admin.client.get(PATH));
    expect(view.enrollments).toMatchObject({ active: 1, blockedPayment: 1, averageProgressPercent: 20 });
    // La séance suspecte entre dans le total suivi (4200 s) mais n'apporte aucune vérification (2700 s).
    expect(view.attendance).toMatchObject({ flaggedSessions: 1, averageVerifiedPercent: 64 });
    expect(view.activity.emailsFailed).toBe(1);
  });
});

describe('exports', () => {
  it('livre les encaissements en CSV au service financier, avec les citations qui conviennent', async () => {
    await seedWorld();
    const finance = await member('finance');
    const lead = await member('pedagogical_lead');

    expect((await lead.client.get('/api/admin/exports/payments.csv')).status).toBe(403);
    expect((await server.client.get('/api/admin/exports/payments.csv')).status).toBe(401);
    const csv = await finance.client.get('/api/admin/exports/payments.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('Content-Type')).toContain('text/csv');
    expect(csv.headers.get('Content-Disposition')).toContain('attachment; filename="encaissements.csv"');
    // Le lecteur de la réponse décode l'UTF-8 : la marque d'ordre des octets a fait son office.
    const text = csv.text;
    expect(text.startsWith('Numéro de reçu')).toBe(true);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'Numéro de reçu,Reçu le,Objet,Moyen,Prestataire,Montant (GNF),État,Compte du payeur,Code formation,Formation,Étudiant,Adresse e-mail',
    );
    expect(lines[1]).toContain('REC-2026-000001');
    expect(lines[1]).toContain('500000');
    expect(lines[1]).toContain('orange_money');
    expect(lines[1]).toContain('Licence d’architecture');
    expect(lines).toHaveLength(3);
    // Chaque export laisse une trace.
    expect(
      await server.db.many("SELECT actor_id, target_id FROM audit_logs WHERE action = 'payments_csv_exported'"),
    ).toEqual([{ actor_id: finance.id, target_id: '1' }]);
  });

  it('livre les inscriptions en CSV à la direction pédagogique, sans les comptes anonymisés', async () => {
    const { enrollmentId, Mariama } = await seedWorld();
    const finance = await member('finance');
    expect((await finance.client.get('/api/admin/exports/enrollments.csv')).status).toBe(403);

    const lead = await member('pedagogical_lead');
    // Un compte effacé ne figure plus dans aucun export.
    await server.db.execute('UPDATE users SET anonymized_at = now() WHERE id = $1', [Mariama.id]);
    const csv = await lead.client.get('/api/admin/exports/enrollments.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('Content-Disposition')).toContain('attachment; filename="inscriptions.csv"');
    const rows = csv.text.split('\r\n').slice(0, -1);
    expect(rows[0]).toBe(
      'N° inscription,Créée le,État,Voie,Échéancier,Progression (%),Temps suivi (s),Temps vérifié (s),Motif de suspension,Code formation,Formation,Étudiant,Adresse e-mail',
    );
    // Une seule inscription : celle du compte anonymisé n'est plus exportée.
    expect(rows).toHaveLength(2);
    expect(csv.text).not.toContain('Mariama');
    expect(await server.db.many("SELECT target_id FROM audit_logs WHERE action = 'enrollments_csv_exported'")).toEqual([
      { target_id: '1' },
    ]);
    expect((await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM enrollments'))?.count).toBe(2);
    expect(enrollmentId).toBeGreaterThan(0);
  });

  it('livre la synthèse du tableau de bord en PDF, datée et tracée', async () => {
    const admin = await member('admin');
    const { course } = await seedWorld();
    const teacher = await member('teacher');
    expect((await teacher.client.get(`${PATH}.pdf`)).status).toBe(403);

    const pdf = await admin.client.get(`${PATH}.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('Content-Type')).toBe('application/pdf');
    expect(pdf.headers.get('Content-Disposition')).toContain('attachment; filename="tableau-de-bord-');
    expect(pdf.text.startsWith('%PDF')).toBe(true);
    expect(Number(pdf.headers.get('Content-Length'))).toBeGreaterThan(1000);
    expect(await server.db.many("SELECT actor_id FROM audit_logs WHERE action = 'dashboard_pdf_exported'")).toEqual([
      { actor_id: admin.id },
    ]);
    expect(course.id).toBeGreaterThan(0);
  });
});
