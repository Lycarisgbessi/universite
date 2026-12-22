import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dataPath } from '../../server/config.ts';
import { runDueTasks } from '../../server/jobs/tasks.ts';
import type { Db } from '../../server/db/client.ts';
import { createProgram, createUser, enrollUser, sampleJpeg, seedCurriculum } from '../helpers/fixtures.ts';
import { mailsOf } from '../helpers/exams.ts';
import { getTestDb, resetDatabase } from '../helpers/test-server.ts';
import { storeEncrypted } from '../../server/media/store.ts';

/**
 * Tâches planifiées : relances d'échéances, de fin d'audit et de webinaires, chacune une
 * seule fois par palier ; blocage automatique des impayés au-delà du délai de grâce ;
 * expiration des commandes échues ; purges ; sauvegarde quotidienne avec sa rétention.
 */

let db: Db;

beforeAll(async () => {
  db = await getTestDb();
});

beforeEach(async () => {
  await resetDatabase();
});

const day = (days: number, from = new Date()): Date => new Date(from.getTime() + days * 86_400_000);

const addInstallment = async (
  enrollmentId: number,
  userId: number,
  programId: number,
  dueAt: Date,
  label: string,
  index = 1,
): Promise<void> => {
  await db.execute(
    `INSERT INTO installments (enrollment_id, user_id, program_id, installment_index, label, amount_gnf, due_at)
     VALUES ($1, $2, $3, $6, $4, 250000, $5)`,
    [enrollmentId, userId, programId, label, dueAt, index],
  );
};

const runKinds = async (now: Date): Promise<string[]> => (await runDueTasks(db, now)).map((run) => run.kind);

describe('relances planifiées', () => {
  it('relance chaque échéance une fois par palier, jamais après la date due, et ne se répète pas', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const student = await createUser(db, { firstName: 'Mariama', lastName: 'Ba' });
    const enrollmentId = await enrollUser(db, student.id, program.id);
    await addInstallment(enrollmentId, student.id, program.id, day(6, now), 'Échéance proche');
    await addInstallment(enrollmentId, student.id, program.id, day(1, now), 'Échéance imminente', 2);
    // Une échéance déjà passée ne se rappelle plus : c'est l'affaire du blocage automatique.
    await addInstallment(enrollmentId, student.id, program.id, day(-2, now), 'Échéance passée', 3);

    expect(await runKinds(now)).toContain('installment-reminders');
    const reminders = (await mailsOf(db)).filter((mail) => mail.template_key === 'installment_reminder');
    expect(reminders.map((mail) => mail.recipient_email)).toEqual([student.email, student.email]);
    expect(reminders.some((mail) => mail.text_body?.includes('Échéance proche'))).toBe(true);
    expect(reminders.some((mail) => mail.text_body?.includes('Échéance imminente'))).toBe(true);
    expect(reminders.some((mail) => mail.text_body?.includes('Échéance passée'))).toBe(false);
    expect(await db.many<{ reminder_stage: number }>('SELECT reminder_stage FROM installments ORDER BY id')).toEqual([
      { reminder_stage: 1 },
      { reminder_stage: 2 },
      { reminder_stage: 0 },
    ]);

    // Fenêtre non écoulée : rien ne repart, même immédiatement.
    expect((await runDueTasks(db, new Date(now.getTime() + 60_000))).map((run) => run.kind)).not.toContain(
      'installment-reminders',
    );
    // Fenêtre écoulée : les paliers atteints ne se rattrapent pas deux fois.
    expect((await runDueTasks(db, day(0.1, now))).find((run) => run.kind === 'installment-reminders')?.result).toEqual({
      sent: 0,
    });
    // Payée, une échéance ne se rappelle plus du tout.
    await db.execute("UPDATE installments SET status = 'paid', paid_at = now()");
    expect((await runDueTasks(db, day(0.2, now))).find((run) => run.kind === 'installment-reminders')?.result).toEqual({
      sent: 0,
    });
  });

  it('relance l’auditeur vers la voie certifiante, une fois par palier, et se tait une fois l’audit expiré', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const auditor = await createUser(db, { role: 'auditor', firstName: 'Ibrahima', lastName: 'Sow' });
    const enrollmentId = await enrollUser(db, auditor.id, program.id, { track: 'audit' });
    await db.execute('UPDATE enrollments SET audit_expires_at = $2 WHERE id = $1', [enrollmentId, day(2, now)]);

    expect(await runKinds(now)).toContain('audit-reminders');
    const conversions = (await mailsOf(db)).filter((mail) => mail.template_key === 'audit_conversion');
    expect(conversions).toHaveLength(1);
    expect(conversions[0]?.recipient_email).toBe(auditor.email);
    expect(conversions[0]?.text_body).toContain('conservez toute votre progression');

    // Palier suivant atteint (plus que quelques heures) : la deuxième relance part.
    const later = day(1.25, now);
    await runDueTasks(db, later);
    expect((await mailsOf(db)).filter((mail) => mail.template_key === 'audit_conversion')).toHaveLength(2);

    // Expirée : plus aucune relance ; la conversion est l'affaire de l'inscription.
    await db.execute('UPDATE enrollments SET audit_expires_at = $2 WHERE id = $1', [enrollmentId, day(-1, later)]);
    await runDueTasks(db, day(1.4, later));
    expect((await mailsOf(db)).filter((mail) => mail.template_key === 'audit_conversion')).toHaveLength(2);
  });

  it('prévient chaque inscrit d’une classe virtuelle du lendemain, une seule fois', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const student = await createUser(db, { firstName: 'Mariama', lastName: 'Ba' });
    const auditor = await createUser(db, { role: 'auditor' });
    await enrollUser(db, student.id, program.id);
    await enrollUser(db, auditor.id, program.id, { track: 'audit' });
    await db.execute(
      `INSERT INTO webinars (program_id, title, starts_at, duration_minutes, join_url)
       VALUES ($1, 'Classe d’ouverture', $2, 60, 'https://classe.exemple.gn/valmont')`,
      [program.id, day(0.4, now)],
    );
    await db.execute(
      `INSERT INTO webinars (program_id, title, starts_at, duration_minutes)
       VALUES ($1, 'Classe lointaine', $2, 60)`,
      [program.id, day(2, now)],
    );

    expect(await runKinds(now)).toContain('webinar-reminders');
    const reminders = (await mailsOf(db)).filter((mail) => mail.template_key === 'notification');
    expect(reminders.map((mail) => mail.recipient_email).sort()).toEqual([auditor.email, student.email].sort());
    expect(reminders[0]?.text_body).toContain('Classe d’ouverture');
    expect(reminders[0]?.text_body).toContain('https://classe.exemple.gn/valmont');
    expect(
      (await db.many<{ reminder_stage: number }>('SELECT reminder_stage FROM webinars ORDER BY id')).map(
        (row) => row.reminder_stage,
      ),
    ).toEqual([1, 0]);
    // Une fois prévenue, on ne l'est plus ; la classe lointaine attend son tour.
    expect((await runDueTasks(db, day(0.1, now))).find((run) => run.kind === 'webinar-reminders')?.result).toEqual({
      sent: 0,
    });
  });
});

describe('entretien automatique', () => {
  it('bloque les impayés au-delà du délai de grâce, respecte les suspensions manuelles, et expire les commandes échues', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const late = await createUser(db, { firstName: 'Fatou', lastName: 'Camara' });
    const manual = await createUser(db, { firstName: 'Ibrahima', lastName: 'Sow' });
    const lateEnrollment = await enrollUser(db, late.id, program.id);
    const manualEnrollment = await enrollUser(db, manual.id, program.id);
    await db.execute("UPDATE enrollments SET payment_plan = 'installments' WHERE id IN ($1, $2)", [
      lateEnrollment,
      manualEnrollment,
    ]);
    await addInstallment(lateEnrollment, late.id, program.id, day(-9, now), 'Échéance dépassée');
    await db.execute(`UPDATE enrollments SET status = 'blocked_payment', blocked_reason = 'manual' WHERE id = $1`, [
      manualEnrollment,
    ]);

    expect(await runKinds(now)).toContain('auto-block');
    expect(
      await db.many<{ id: number; status: string; blocked_reason: string | null }>(
        'SELECT id, status, blocked_reason FROM enrollments ORDER BY id',
      ),
    ).toEqual([
      { id: lateEnrollment, status: 'blocked_payment', blocked_reason: 'late_installment' },
      { id: manualEnrollment, status: 'blocked_payment', blocked_reason: 'manual' },
    ]);
    const notice = (await mailsOf(db)).find((mail) => mail.template_key === 'notification');
    expect(notice).toMatchObject({ recipient_email: late.email });
    expect(notice?.text_body).toContain('suspendu');

    // Commande échue : elle passe en « expired ».
    const order = await db.one<{ id: number }>(
      `INSERT INTO payment_orders (public_id, user_id, program_id, purpose, method, amount_gnf, status, provider,
         idempotency_key, expires_at)
       VALUES ('cmd-expiree', $1, $2, 'tuition', 'orange_money', 500000, 'pending', 'orange_money',
         'idem-expiree', $3) RETURNING id`,
      [late.id, program.id, day(-1, now)],
    );
    await runDueTasks(db, day(0.1, now));
    expect(
      (await db.one<{ status: string }>('SELECT status FROM payment_orders WHERE id = $1', [order!.id]))?.status,
    ).toBe('expired');
  });

  it('balaie les séances silencieuses, purge images, codes et journaux périmés, et garde le reste', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const student = await createUser(db);
    const modules = await seedCurriculum(db, program.id, [
      { lessons: [{ orderIndex: 1, title: 'Intro', durationMinutes: 10 }] },
    ]);
    const lessonId = modules[0]!.lessons[0]!.id;
    await db.execute(
      `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, status, started_at, last_heartbeat_at)
       VALUES ($1, $2, $3, 'in_progress', now() - interval '3 hours', now() - interval '2 hours')`,
      [student.id, program.id, lessonId],
    );
    const capture = await storeEncrypted(db, {
      kind: 'attendance_capture',
      ownerId: student.id,
      originalName: 'controle.jpg',
      mime: 'image/jpeg',
      buffer: await sampleJpeg(4, 4),
    });
    await db.execute("UPDATE media_assets SET created_at = now() - interval '100 days' WHERE id = $1", [capture.id]);
    await db.execute(
      `INSERT INTO security_logs (user_id, event_type, details, created_at)
       VALUES ($1, 'login_failed', 'Ancien', now() - interval '13 months')`,
      [student.id],
    );
    await db.execute(`INSERT INTO security_logs (user_id, event_type, details) VALUES ($1, 'login_failed', 'Récent')`, [
      student.id,
    ]);
    await db.execute(
      `INSERT INTO otp_codes (user_id, purpose, code_hash, attempts, expires_at)
       VALUES ($1, 'password_reset', 'empreinte', 0, now() - interval '3 days')`,
      [student.id],
    );

    expect(await runKinds(now)).toContain('attendance-sweep');
    expect(
      (await db.many<{ status: string }>('SELECT status FROM attendance_sessions WHERE user_id = $1', [student.id]))[0]
        ?.status,
    ).not.toBe('in_progress');
    expect(await db.many('SELECT id FROM media_assets')).toEqual([]);
    expect(
      (await db.many<{ details: string }>('SELECT details FROM security_logs ORDER BY id')).map((row) => row.details),
    ).toEqual(['Récent']);
    expect(await db.many('SELECT id FROM otp_codes')).toEqual([]);
  });
});

describe('sauvegarde quotidienne', () => {
  it('dépose un dump SQL comprimé fidèle, et n’en garde que les plus récents', async () => {
    const now = new Date();
    const program = await createProgram(db);
    const student = await createUser(db, { firstName: 'Mariama', lastName: 'Ba' });
    await enrollUser(db, student.id, program.id);

    const directory = dataPath('backups');
    fs.mkdirSync(directory, { recursive: true });
    // Une ancienne sauvegarde, qui doit disparaître au profit de la rétention.
    const old = path.join(directory, 'valmont-old.sql.gz');
    fs.writeFileSync(old, zlib.gzipSync(Buffer.from('-- ancienne')));
    fs.utimesSync(old, new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() - 30 * 86_400_000));

    expect((await runDueTasks(db, now)).find((run) => run.kind === 'backup')?.result).toMatchObject({
      tables: expect.any(Number),
    });
    const fresh = path.join(directory, `valmont-${now.toISOString().slice(0, 10)}.sql.gz`);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(old)).toBe(false);
    const dump = zlib.gunzipSync(fs.readFileSync(fresh)).toString('utf8');
    expect(dump).toContain('BEGIN;');
    expect(dump).toContain('COMMIT;');
    expect(dump).toContain('INSERT INTO "users"');
    expect(dump).toContain('Mariama');
    // Deuxième passage le même jour : la fenêtre empêche un second dump.
    expect((await runDueTasks(db, day(0.05, now))).map((run) => run.kind)).not.toContain('backup');
  });
});
