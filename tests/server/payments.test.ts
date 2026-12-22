import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EnrollmentDto } from '../../shared/api/enrollments.ts';
import type { OrderDto } from '../../shared/api/payments.ts';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { config } from '../../server/config.ts';
import { signWebhook } from '../../server/lib/webhooks.ts';
import { createAdmission } from '../../server/services/admissions.ts';
import { sweepEnrollmentBlocking } from '../../server/services/enrollments.ts';
import { processPaymentNotification } from '../../server/services/payment-notifications.ts';
import { createProgram, createUser, sessionFor } from '../helpers/fixtures.ts';
import { resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

let server: TestServer;
const YEAR = new Date().getUTCFullYear();
const SANDBOX_SECRET = 'test-sandbox-webhook-secret-0123456789abcdef';

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

interface OrderBody {
  order?: OrderDto;
  reused?: boolean;
}

const card = (programId: number, purpose: string, extra: Record<string, unknown> = {}) => ({
  programId,
  purpose,
  method: 'carte_bancaire',
  ...extra,
});

/** Commande de règlement d'un cursus ponctuel, prête à être réglée. */
async function cardOrder(client: TestClient, programId: number, extra: Record<string, unknown> = {}) {
  const response = await client.post('/api/me/orders', card(programId, 'ponctuelle', extra));
  expect(response.status).toBe(201);
  return (response.body as OrderBody).order!;
}

/** Le prestataire simulé notifie la plateforme de l'issue choisie par l'acheteur. */
const pay = (publicId: string, outcome: 'paid' | 'failed' | 'cancelled' = 'paid') =>
  server.client.post(`/api/payments/sandbox/${publicId}`, { outcome });

async function myEnrollments(client: TestClient): Promise<EnrollmentDto[]> {
  const response = await client.get('/api/me/enrollments');
  return (response.body as { enrollments: EnrollmentDto[] }).enrollments;
}

async function providerRef(publicId: string): Promise<string> {
  const row = await server.db.one<{ provider_ref: string | null }>(
    'SELECT provider_ref FROM payment_orders WHERE public_id = $1',
    [publicId],
  );
  return row?.provider_ref ?? '';
}

describe('voie d’audit libre', () => {
  it('ouvre un accès d’audit gratuit, une seule fois par formation', async () => {
    const program = await createProgram(server.db, { auditEligible: true });
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);

    expect((await server.client.post('/api/enrollments/audit', { programId: program.id })).status).toBe(401);
    expect((await client.post('/api/enrollments/audit', { programId: program.id }, { noCsrf: true })).status).toBe(403);

    const opened = await client.post('/api/enrollments/audit', { programId: program.id });
    expect(opened.status).toBe(201);
    const enrollment = (opened.body as { enrollment: EnrollmentDto }).enrollment;
    expect(enrollment).toMatchObject({
      programId: program.id,
      track: 'audit',
      status: 'active',
      attendancePercent: 0,
      progressPercent: 0,
    });
    expect(enrollment.audit).toMatchObject({ isActive: true, isExpired: false, daysRemaining: 14 });
    expect(enrollment.installments).toEqual([]);

    expect((await myEnrollments(client)).map((row) => row.id)).toEqual([enrollment.id]);
    const overview = await client.get('/api/me/overview');
    expect((overview.body as { user: { academicStatus: string } }).user.academicStatus).toBe('auditeur');
    // Un accès d'audit ne donne aucun reçu ni aucune commande.
    expect((overview.body as { payments: unknown[]; orders: unknown[] }).payments).toEqual([]);
    expect((overview.body as { payments: unknown[]; orders: unknown[] }).orders).toEqual([]);

    expect((await client.post('/api/enrollments/audit', { programId: program.id })).status).toBe(409);
  });

  it('refuse une formation sans voie d’audit et cache les formations non publiées', async () => {
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const withoutAudit = await createProgram(server.db, { auditEligible: false });
    expect((await client.post('/api/enrollments/audit', { programId: withoutAudit.id })).status).toBe(400);

    const draft = await createProgram(server.db, { isPublished: false });
    const hidden = await client.post('/api/enrollments/audit', { programId: draft.id });
    expect(hidden.status).toBe(404);
    expect((await client.post('/api/enrollments/audit', { programId: 999999 })).status).toBe(404);
  });
});

describe('commandes de règlement', () => {
  it('n’accepte que les moyens de règlement traités, jamais de montant venant du navigateur', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle' });
    const client = await sessionFor(server, (await createUser(server.db)).id);

    const anonymous = await server.client.post('/api/me/orders', card(program.id, 'ponctuelle'));
    expect(anonymous.status).toBe(401);
    expect((await client.post('/api/me/orders', card(program.id, 'ponctuelle'), { noCsrf: true })).status).toBe(403);

    const mobileMoney = await client.post('/api/me/orders', {
      programId: program.id,
      purpose: 'ponctuelle',
      method: 'orange_money',
    });
    expect(mobileMoney.status).toBe(400);
    expect((mobileMoney.body.error as { message: string }).message).toContain('moyen de règlement');

    const forgedAmount = await client.post('/api/me/orders', card(program.id, 'ponctuelle', { amountGnf: 1 }));
    expect(forgedAmount.status).toBe(400);

    const listed = await client.get('/api/me/orders');
    expect(listed.body).toEqual({ orders: [] });
  });

  it('fixe le montant d’après les prix enregistrés et numérote les factures', async () => {
    const first = await createProgram(server.db, { type: 'ponctuelle', priceGnf: 2_200_000 });
    const second = await createProgram(server.db, { type: 'ponctuelle', priceGnf: 1_800_000 });
    const client = await sessionFor(server, (await createUser(server.db)).id);

    const order = await cardOrder(client, first.id);
    expect(order).toMatchObject({
      purpose: 'ponctuelle',
      method: 'carte_bancaire',
      amountGnf: 2_200_000,
      status: 'pending',
      provider: 'sandbox',
      isSandbox: true,
      invoiceNumber: `FAC-${YEAR}-000001`,
      receiptNumber: null,
      receiptUrl: null,
      transfer: null,
      transferProof: null,
      paidAt: null,
    });
    expect(order.publicId).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
    expect(order.paymentUrl).toBe(`${config.APP_URL}/paiement/essai/${order.publicId}`);
    expect(order.invoiceUrl).toBe(`/api/me/invoices/1.pdf`);

    const next = await cardOrder(client, second.id);
    expect(next.amountGnf).toBe(1_800_000);
    expect(next.invoiceNumber).toBe(`FAC-${YEAR}-000002`);

    // La page du prestataire simulé ne révèle que ce dont l'acheteur a besoin.
    const summary = await server.client.get(`/api/payments/sandbox/${order.publicId}`);
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({
      publicId: order.publicId,
      amountGnf: 2_200_000,
      currency: 'GNF',
      status: 'pending',
      label: `Règlement de la formation — ${order.programTitle}`,
      programTitle: order.programTitle,
      merchantName: 'Université Valmont',
      isTest: true,
    });
    // Référence inconnue : 404 ; référence de forme invalide : 400.
    expect((await server.client.get(`/api/payments/sandbox/${'x'.repeat(22)}`)).status).toBe(404);
    expect((await server.client.get('/api/payments/sandbox/abc')).status).toBe(400);
  });

  it('renvoie la commande identique encore ouverte, même lors d’un double clic', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle' });
    const client = await sessionFor(server, (await createUser(server.db)).id);

    const [one, two] = await Promise.all([
      client.post('/api/me/orders', card(program.id, 'ponctuelle')),
      client.post('/api/me/orders', card(program.id, 'ponctuelle')),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 201]);
    const first = (one.body as OrderBody).order!;
    const second = (two.body as OrderBody).order!;
    expect(second.publicId).toBe(first.publicId);
    expect([(one.body as OrderBody).reused, (two.body as OrderBody).reused].sort()).toEqual([false, true]);

    const invoices = await server.db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM invoices');
    expect(invoices?.count).toBe(1);
  });

  it('encaisse un règlement une seule fois, active l’inscription et délivre le reçu', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle', priceGnf: 2_200_000 });
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const order = await cardOrder(client, program.id);

    const settled = await pay(order.publicId);
    expect(settled.status).toBe(200);
    expect(settled.body).toEqual({
      outcome: 'applied',
      paid: true,
      returnUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${order.publicId}&issue=success`,
    });

    const shown = await client.get(`/api/me/orders/${order.publicId}`);
    expect(shown.body.order).toMatchObject({
      status: 'paid',
      receiptNumber: `REC-${YEAR}-000001`,
      paymentUrl: null,
      transfer: null,
    });
    expect(((shown.body as OrderBody).order?.paidAt ?? '').length).toBeGreaterThan(0);

    expect(await myEnrollments(client)).toEqual([
      expect.objectContaining({ programId: program.id, track: 'certified', status: 'active', paymentPlan: 'full' }),
    ]);
    expect(await server.db.many('SELECT id FROM payments')).toHaveLength(1);

    // Une seconde décision sur la même page d'essai est refusée.
    expect((await pay(order.publicId)).status).toBe(409);
    // Une notification renvoyée par le prestataire ne produit pas de second reçu.
    const payload = JSON.stringify({
      eventId: `evt_sandbox_${await providerRef(order.publicId)}`,
      orderPublicId: order.publicId,
      outcome: 'paid',
    });
    const signed = signWebhook(payload, SANDBOX_SECRET);
    const notify = (signature: string) =>
      server.client.request('POST', '/api/webhooks/payments/sandbox', {
        raw: payload,
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': signed.id,
          'webhook-timestamp': signed.timestamp,
          'webhook-signature': signature,
        },
      });
    const replay = await notify(signed.signature);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ received: true, outcome: 'duplicate' });
    // Une signature invalide est refusée avant toute lecture.
    expect((await notify(`${signed.signature.slice(0, -4)}AAAA`)).status).toBe(401);
    expect(await server.db.many('SELECT id FROM payments')).toHaveLength(1);
    // Tant que Stripe n'est pas le prestataire configuré, son adresse de notification reste fermée.
    const stripeNotification = await server.client.request('POST', '/api/webhooks/payments/stripe', {
      raw: '{"id":"evt_1","type":"checkout.session.completed"}',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${signed.timestamp},v1=${'a'.repeat(64)}` },
    });
    expect(stripeNotification.status).toBe(401);

    const receipts = await client.get('/api/me/payments');
    expect(receipts.body.payments).toEqual([
      expect.objectContaining({
        receiptNumber: `REC-${YEAR}-000001`,
        amountGnf: 2_200_000,
        status: 'completed',
        receiptUrl: `/api/me/payments/1/receipt.pdf`,
      }),
    ]);
    const mails = await server.db.many<{ template_key: string }>('SELECT template_key FROM email_jobs');
    expect(mails.map((mail) => mail.template_key)).toEqual(['payment_receipt']);
    const overview = await client.get('/api/me/overview');
    expect((overview.body as { user: { academicStatus: string } }).user.academicStatus).toBe('etudiant_admis');
  });

  it('refuse un règlement d’un montant différent de la commande et le signale', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle', priceGnf: 900_000 });
    const client = await sessionFor(server, (await createUser(server.db)).id);
    const order = await cardOrder(client, program.id);

    const outcome = await processPaymentNotification(server.db, {
      eventId: 'evt_mismatch_1',
      provider: 'sandbox',
      eventType: 'sandbox.paid',
      status: 'paid',
      orderPublicId: order.publicId,
      providerRef: await providerRef(order.publicId),
      amountGnf: 900_001,
      transactionId: 'pi_mismatch',
      payload: '{}',
    });
    expect(outcome).toBe('rejected');
    expect(await server.db.one('SELECT status FROM payment_orders')).toEqual({ status: 'failed' });
    expect(await server.db.many('SELECT id FROM payments')).toEqual([]);
    expect(await server.db.many('SELECT id FROM enrollments')).toEqual([]);
    expect(await server.db.many('SELECT event_type, severity FROM security_logs')).toEqual([
      { event_type: 'payment_amount_mismatch', severity: 'critical' },
    ]);

    // Une notification qui ne correspond à aucune commande est ignorée et signalée.
    const unknown = await processPaymentNotification(server.db, {
      eventId: 'evt_unknown_1',
      provider: 'stripe',
      eventType: 'checkout.session.completed',
      status: 'paid',
      orderPublicId: null,
      providerRef: 'cs_inconnu',
      amountGnf: null,
      transactionId: 'pi_inconnu',
      payload: '{}',
    });
    expect(unknown).toBe('ignored');
    expect(
      (await server.db.many<{ event_type: string }>('SELECT event_type FROM security_logs')).map(
        (row) => row.event_type,
      ),
    ).toContain('payment_notification_unknown_order');
  });

  it('clôt une commande abandonnée : annulation, échec et expiration', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle' });
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);

    const cancelledOrder = await cardOrder(client, program.id);
    const cancelled = await client.post(`/api/me/orders/${cancelledOrder.publicId}/cancel`);
    expect((cancelled.body as OrderBody).order?.status).toBe('cancelled');
    expect((await client.post(`/api/me/orders/${cancelledOrder.publicId}/cancel`)).status).toBe(409);
    const outsider = await sessionFor(server, (await createUser(server.db)).id);
    expect((await outsider.post(`/api/me/orders/${cancelledOrder.publicId}/cancel`)).status).toBe(404);

    const failedOrder = await cardOrder(client, program.id);
    expect((await pay(failedOrder.publicId, 'failed')).body).toEqual({
      outcome: 'applied',
      paid: false,
      returnUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${failedOrder.publicId}&issue=failed`,
    });
    expect((await client.get(`/api/me/orders/${failedOrder.publicId}`)).body.order).toMatchObject({
      status: 'failed',
      paymentUrl: null,
    });

    const staleOrder = await cardOrder(client, program.id);
    await server.db.execute("UPDATE payment_orders SET expires_at = now() - interval '1 minute' WHERE public_id = $1", [
      staleOrder.publicId,
    ]);
    const listing = await client.get('/api/me/orders');
    const statuses = (listing.body.orders as OrderDto[]).map((row) => row.status);
    expect(statuses).toContain('expired');
    expect(await server.db.many('SELECT status FROM payment_orders ORDER BY id')).toEqual([
      { status: 'cancelled' },
      { status: 'failed' },
      { status: 'expired' },
    ]);
    expect(await server.db.many('SELECT id FROM payments')).toEqual([]);
  });

  it('sert les reçus et factures en PDF à leur titulaire et au service financier seulement', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle' });
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const order = await cardOrder(client, program.id);

    // La facture est disponible avant tout règlement.
    const bill = await client.get(order.invoiceUrl!);
    expect(bill.status).toBe(200);
    expect(bill.headers.get('content-type')).toContain('application/pdf');
    expect(bill.text.startsWith('%PDF-')).toBe(true);
    expect(bill.headers.get('cache-control')).toBe('private, no-store');
    expect(bill.headers.get('x-content-type-options')).toBe('nosniff');
    expect(bill.headers.get('content-disposition')).toContain('inline; filename="facture-');

    await pay(order.publicId);
    const paid = (await client.get(`/api/me/orders/${order.publicId}`)).body.order as OrderDto;
    const receipt = await client.get(paid.receiptUrl!);
    expect(receipt.status).toBe(200);
    expect(receipt.text.startsWith('%PDF-')).toBe(true);
    expect(receipt.headers.get('content-disposition')).toContain(`recu-REC-${YEAR}-000001.pdf`);

    // Le lien du reçu dans l'e-mail est absolu : il fonctionne depuis une messagerie.
    const mail = await server.db.one<{ html_body: string }>(
      "SELECT html_body FROM email_jobs WHERE template_key = 'payment_receipt'",
    );
    expect(mail?.html_body).toContain(`href="${config.APP_URL}${paid.receiptUrl}"`);

    const outsider = await sessionFor(server, (await createUser(server.db)).id);
    expect((await outsider.get(paid.receiptUrl!)).status).toBe(404);
    expect((await outsider.get(paid.invoiceUrl!)).status).toBe(404);
    expect((await server.client.get(paid.receiptUrl!)).status).toBe(401);
    const finance = await sessionFor(server, (await createUser(server.db, { role: 'finance' })).id);
    expect((await finance.get(paid.receiptUrl!)).status).toBe(200);

    // Les fichiers officiels sont chiffrés sur disque et jamais servis directement.
    const stored = await server.db.many<{ storage_path: string; encryption_iv: string }>(
      'SELECT storage_path, encryption_iv FROM media_assets',
    );
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => row.encryption_iv === 'UVE1')).toBe(true);
    const direct = await server.client.get(`/media/${stored[0]!.storage_path}`);
    expect(direct.status).toBe(404);
  });

  it('accompagne un cursus : frais de dossier, frais d’inscription, scolarité en trois tranches', async () => {
    const program = await createProgram(server.db, {
      priceGnf: 3_000_000,
      applicationFeeGnf: 250_000,
      registrationFeeGnf: 600_000,
    });
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const tuition = card(program.id, 'tuition');

    // Sans dossier d'admission, aucun règlement de cursus n'est possible.
    expect((await client.post('/api/me/orders', card(program.id, 'application_fee'))).status).toBe(400);
    await createAdmission(server.db, student.id, {
      programId: program.id,
      motivationNote: 'Je souhaite approfondir cette discipline et rejoindre vos locaux.',
      documents: [],
    });
    expect((await client.post('/api/me/orders', tuition)).status).toBe(400);
    expect((await client.post('/api/me/orders', card(program.id, 'registration_fee'))).status).toBe(400);

    const fees = await cardOrder(client, program.id, { purpose: 'application_fee' });
    expect(fees.amountGnf).toBe(250_000);
    await pay(fees.publicId);
    expect(await server.db.one('SELECT application_fee_paid, registration_fee_paid FROM admissions')).toEqual({
      application_fee_paid: true,
      registration_fee_paid: false,
    });
    expect((await client.post('/api/me/orders', card(program.id, 'application_fee'))).status).toBe(409);

    await server.db.execute("UPDATE admissions SET status = 'validated'");
    expect((await client.post('/api/me/orders', tuition)).status).toBe(400);

    const registration = await cardOrder(client, program.id, { purpose: 'registration_fee' });
    expect(registration.amountGnf).toBe(600_000);
    await pay(registration.publicId);
    expect(
      await server.db.one<{ registration_fee_paid: boolean }>('SELECT registration_fee_paid FROM admissions'),
    ).toEqual({ registration_fee_paid: true });

    const created = await client.post('/api/me/orders', { ...tuition, paymentPlan: 'installments' });
    const tuitionOrder = (created.body as OrderBody).order!;
    expect(tuitionOrder).toMatchObject({ amountGnf: 1_000_000, invoiceNumber: `FAC-${YEAR}-000003` });
    await pay(tuitionOrder.publicId);

    const enrollment = (await myEnrollments(client))[0]!;
    expect(enrollment).toMatchObject({ track: 'certified', status: 'active', paymentPlan: 'installments' });
    expect(enrollment.installments.map((line) => [line.index, line.amountGnf, line.status])).toEqual([
      [1, 1_000_000, 'paid'],
      [2, 1_000_000, 'pending'],
      [3, 1_000_000, 'pending'],
    ]);
    expect((await client.post('/api/me/orders', tuition)).status).toBe(409);

    // Échéance en retard au-delà du délai de grâce : accès suspendu, puis rétabli après règlement.
    const secondLine = enrollment.installments.find((line) => line.index === 2)!;
    await server.db.execute("UPDATE installments SET due_at = now() - interval '10 days' WHERE id = $1", [
      secondLine.id,
    ]);
    expect(await sweepEnrollmentBlocking(server.db, DEFAULT_SETTINGS)).toEqual({ blocked: 1, unblocked: 0 });
    expect((await myEnrollments(client))[0]).toMatchObject({
      status: 'blocked_payment',
      blockedReason: expect.stringContaining('échéance'),
    });

    const late = await cardOrder(client, program.id, { purpose: 'installment', installmentId: secondLine.id });
    expect(late.amountGnf).toBe(1_000_000);
    await pay(late.publicId);
    const restored = (await myEnrollments(client))[0]!;
    expect(restored.status).toBe('active');
    expect(restored.installments.map((line) => line.status)).toEqual(['paid', 'paid', 'pending']);
    expect(
      (await client.post('/api/me/orders', { ...tuition, purpose: 'installment', installmentId: secondLine.id }))
        .status,
    ).toBe(409);

    // Les quatre règlements portent des reçus qui se suivent, sans trou.
    const receipts = (await client.get('/api/me/payments')).body.payments as Array<{ receiptNumber: string }>;
    expect(receipts.map((row) => row.receiptNumber)).toEqual([
      `REC-${YEAR}-000004`,
      `REC-${YEAR}-000003`,
      `REC-${YEAR}-000002`,
      `REC-${YEAR}-000001`,
    ]);
  });

  it('enregistre et signale un règlement reçu dont l’effet est devenu impossible', async () => {
    const program = await createProgram(server.db, { type: 'ponctuelle', priceGnf: 500_000 });
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, (await createUser(server.db)).id);

    const stale = await cardOrder(client, program.id);
    await server.db.execute("UPDATE payment_orders SET expires_at = now() - interval '1 hour' WHERE public_id = $1", [
      stale.publicId,
    ]);
    // La commande dépassée est fermée : une nouvelle commande peut être créée et réglée.
    const fresh = await cardOrder(client, program.id);
    expect(fresh.publicId).not.toBe(stale.publicId);
    await pay(fresh.publicId);

    // Le règlement de l'ancienne commande arrive ensuite : l'argent est enregistré, pas l'effet.
    expect((await pay(stale.publicId)).body).toMatchObject({ outcome: 'applied', paid: true });
    expect(await server.db.many('SELECT id FROM payments')).toHaveLength(2);
    expect(await server.db.many('SELECT status FROM enrollments')).toEqual([{ status: 'active' }]);
    const staleRow = await server.db.one<{
      status: string;
      metadata_json: { needsReview?: boolean; reviewReason?: string };
    }>('SELECT status, metadata_json FROM payment_orders WHERE public_id = $1', [stale.publicId]);
    expect(staleRow).toMatchObject({
      status: 'paid',
      metadata_json: { needsReview: true, reviewReason: 'inscription déjà certifiante' },
    });
    expect(await server.db.many("SELECT id FROM security_logs WHERE event_type = 'payment_needs_review'")).toHaveLength(
      1,
    );
    expect(
      await server.db.many("SELECT id FROM email_jobs WHERE template_key = 'security_alert' AND recipient_email = $1", [
        admin.email,
      ]),
    ).toHaveLength(1);
  });
});
