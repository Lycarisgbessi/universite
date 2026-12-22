import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { OrderDto } from '../../shared/api/payments.ts';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { saveSettings } from '../../server/db/settings.ts';
import { sweepEnrollmentBlocking } from '../../server/services/enrollments.ts';
import { createProgram, createUser, samplePng, sessionFor, uploadFile } from '../helpers/fixtures.ts';
import { resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

let server: TestServer;
const YEAR = new Date().getUTCFullYear();
const PROOF_UPLOAD = '/api/uploads/transfer-proof';
const BANK_DETAILS = {
  transferBeneficiary: 'Université Valmont',
  transferBankName: 'Banque Centrale de la République',
  transferBankAccount: 'GN 00 123 456 789',
};

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

/** Ouvre une session du service financier et d'un étudiant, avec le virement bancaire configuré. */
async function financeDesk() {
  await saveSettings(server.db, { ...DEFAULT_SETTINGS, ...BANK_DETAILS }, null);
  const agent = await createUser(server.db, { role: 'finance', firstName: 'Aïssatou', lastName: 'Diallo' });
  const student = await createUser(server.db, { firstName: 'Mamadou', lastName: 'Bah' });
  return {
    student,
    agent,
    finance: await sessionFor(server, agent.id),
    client: await sessionFor(server, student.id),
    program: await createProgram(server.db, { type: 'ponctuelle', priceGnf: 700_000 }),
  };
}

/** Commande de règlement par virement bancaire, prête à recevoir un justificatif. */
async function transferOrder(client: TestClient, programId: number): Promise<OrderDto> {
  const created = await client.post('/api/me/orders', {
    programId,
    purpose: 'ponctuelle',
    method: 'virement',
  });
  expect(created.status).toBe(201);
  return (created.body as { order: OrderDto }).order;
}

/** Verse un justificatif de virement et le rattache à la commande. */
async function sendProof(client: TestClient, publicId: string, reference = 'VIRM 450012') {
  const uploaded = await uploadFile(client, PROOF_UPLOAD, {
    name: 'preuve.png',
    type: 'image/png',
    buffer: samplePng(),
  });
  expect(uploaded.status).toBe(201);
  const attached = await client.post(`/api/me/orders/${publicId}/transfer-proof`, {
    mediaId: (uploaded.body as { mediaId: number }).mediaId,
    reference,
  });
  expect(attached.status).toBe(201);
  return (attached.body as { transferProof: { id: number; status: string } }).transferProof;
}

const shownOrder = async (client: TestClient, publicId: string): Promise<OrderDto> =>
  (await client.get(`/api/me/orders/${publicId}`)).body.order as OrderDto;

const orderIdOf = async (publicId: string): Promise<number> =>
  (await server.db.one<{ id: number }>('SELECT id FROM payment_orders WHERE public_id = $1', [publicId]))!.id;

const mailKeys = async (): Promise<string[]> =>
  (await server.db.many<{ template_key: string }>('SELECT template_key FROM email_jobs ORDER BY id')).map(
    (mail) => mail.template_key,
  );

const auditActions = async (): Promise<string[]> =>
  (await server.db.many<{ action: string }>('SELECT action FROM audit_logs ORDER BY id')).map((row) => row.action);

describe('virement bancaire', () => {
  it('n’est proposé que lorsque les coordonnées bancaires de l’établissement sont configurées', async () => {
    const student = await createUser(server.db);
    const client = await sessionFor(server, student.id);
    const program = await createProgram(server.db, { type: 'ponctuelle' });

    const before = await client.get('/api/me/overview');
    expect(before.body.paymentOptions).toEqual({
      methods: ['virement', 'carte_bancaire'],
      onlineEnabled: true,
      sandbox: true,
      transferEnabled: false,
    });
    const refused = await client.post('/api/me/orders', {
      programId: program.id,
      purpose: 'ponctuelle',
      method: 'virement',
    });
    expect(refused.status).toBe(400);
    expect((refused.body.error as { message: string }).message).toContain('coordonnées bancaires');
    expect(await server.db.many('SELECT id FROM payment_orders')).toEqual([]);

    await saveSettings(server.db, { ...DEFAULT_SETTINGS, ...BANK_DETAILS }, null);
    const after = await client.get('/api/me/overview');
    expect((after.body.paymentOptions as { transferEnabled: boolean }).transferEnabled).toBe(true);
    expect(
      (
        await client.post('/api/me/orders', {
          programId: program.id,
          purpose: 'ponctuelle',
          method: 'virement',
        })
      ).status,
    ).toBe(201);
  });

  it('enregistre la commande en attente, remet les coordonnées et n’accorde rien avant encaissement', async () => {
    const { student, client, program } = await financeDesk();
    const order = await transferOrder(client, program.id);

    expect(order).toMatchObject({
      status: 'awaiting_transfer',
      amountGnf: 700_000,
      paymentUrl: null,
      isSandbox: false,
    });
    expect(order.transfer).toEqual({
      reference: order.invoiceNumber,
      beneficiary: 'Université Valmont',
      bank: 'Banque Centrale de la République',
      account: 'GN 00 123 456 789',
    });
    // Aucun droit n'est accordé, aucun encaissement n'est enregistré.
    expect(await server.db.many('SELECT id FROM enrollments')).toEqual([]);
    expect(await server.db.many('SELECT id FROM payments')).toEqual([]);
    expect((await client.get('/api/me/payments')).body).toEqual({ payments: [] });

    // Les coordonnées sont rappelées par e-mail, avec la référence à faire figurer.
    const instructions = await server.db.one<{
      template_key: string;
      recipient_email: string;
      text_body: string;
    }>('SELECT template_key, recipient_email, text_body FROM email_jobs');
    expect(instructions).toMatchObject({
      template_key: 'transfer_instructions',
      recipient_email: student.email,
    });
    expect(instructions?.text_body).toContain('GN 00 123 456 789');
    expect(instructions?.text_body).toContain(order.invoiceNumber);
    expect(instructions?.text_body).toContain(formatCurrencyGnf(700_000));

    // La facture (PDF) est disponible dès à présent.
    const bill = await client.get(order.invoiceUrl!);
    expect(bill.status).toBe(200);
    expect(bill.text.startsWith('%PDF-')).toBe(true);

    // Une commande qui se règle en ligne ne reçoit aucun justificatif de virement.
    const online = await createProgram(server.db, { type: 'ponctuelle' });
    const cardOrder = (
      await client.post('/api/me/orders', { programId: online.id, purpose: 'ponctuelle', method: 'carte_bancaire' })
    ).body.order as OrderDto;
    const own = await uploadFile(client, PROOF_UPLOAD, {
      name: 'preuve.png',
      type: 'image/png',
      buffer: samplePng(),
    });
    expect(
      (
        await client.post(`/api/me/orders/${cardOrder.publicId}/transfer-proof`, {
          mediaId: (own.body as { mediaId: number }).mediaId,
        })
      ).status,
    ).toBe(400);

    // Le justificatif d'un autre compte est refusé ; la commande d'un autre compte est introuvable.
    const outsider = await sessionFor(server, (await createUser(server.db)).id);
    const foreign = await uploadFile(outsider, PROOF_UPLOAD, {
      name: 'preuve.png',
      type: 'image/png',
      buffer: samplePng(),
    });
    expect(
      (
        await client.post(`/api/me/orders/${order.publicId}/transfer-proof`, {
          mediaId: (foreign.body as { mediaId: number }).mediaId,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await outsider.post(`/api/me/orders/${order.publicId}/transfer-proof`, {
          mediaId: (foreign.body as { mediaId: number }).mediaId,
        })
      ).status,
    ).toBe(404);
  });

  it('n’encaisse le virement qu’à l’acceptation du justificatif par le service financier', async () => {
    const { student, agent, finance, client, program } = await financeDesk();
    const order = await transferOrder(client, program.id);
    const proof = await sendProof(client, order.publicId);

    // Un seul justificatif à la fois par commande.
    const again = await uploadFile(client, PROOF_UPLOAD, {
      name: 'preuve2.png',
      type: 'image/png',
      buffer: samplePng(),
    });
    expect(
      (
        await client.post(`/api/me/orders/${order.publicId}/transfer-proof`, {
          mediaId: (again.body as { mediaId: number }).mediaId,
        })
      ).status,
    ).toBe(409);
    expect(await shownOrder(client, order.publicId)).toMatchObject({
      status: 'awaiting_transfer',
      transferProof: { status: 'pending', comment: null },
    });

    // Le service financier est prévenu.
    expect(await server.db.many('SELECT recipient_email, template_key FROM email_jobs')).toEqual([
      { recipient_email: student.email, template_key: 'transfer_instructions' },
      { recipient_email: agent.email, template_key: 'notification' },
    ]);

    // Les justificatifs sont réservés au service financier et à l'administration.
    const teacher = await sessionFor(server, (await createUser(server.db, { role: 'teacher' })).id);
    const admin = await sessionFor(server, (await createUser(server.db, { role: 'admin' })).id);
    for (const refused of [client, teacher]) {
      expect((await refused.get('/api/admin/transfers')).status).toBe(403);
      expect((await refused.get(`/api/admin/transfers/${proof.id}/file`)).status).toBe(403);
      expect((await refused.post(`/api/admin/transfers/${proof.id}/accept`, {})).status).toBe(403);
      expect((await refused.get('/api/admin/orders')).status).toBe(403);
    }
    expect((await server.client.get('/api/admin/transfers')).status).toBe(401);
    expect((await admin.get('/api/admin/transfers')).status).toBe(200);

    const listing = await finance.get('/api/admin/transfers');
    expect(listing.body.proofs).toEqual([
      expect.objectContaining({
        id: proof.id,
        status: 'pending',
        reference: 'VIRM 450012',
        publicId: order.publicId,
        userId: student.id,
        studentName: 'Mamadou Bah',
        studentEmail: student.email,
        amountGnf: 700_000,
        programTitle: order.programTitle,
        orderStatus: 'awaiting_transfer',
        fileUrl: `/api/admin/transfers/${proof.id}/file`,
      }),
    ]);
    const file = await finance.get(`/api/admin/transfers/${proof.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('content-disposition')).toContain('; filename="justificatif-virement-');
    expect(file.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    // Une recherche par référence de commande retrouve la commande à encaisser.
    const orders = await finance.get(`/api/admin/orders?q=${order.publicId}`);
    expect(orders.body.orders).toEqual([
      expect.objectContaining({ publicId: order.publicId, status: 'awaiting_transfer', studentEmail: student.email }),
    ]);

    // Acceptation : le règlement est encaissé, daté du relevé bancaire, et l'inscription activée.
    const bankDate = new Date(Date.now() - 3_600_000);
    const accepted = await finance.post(`/api/admin/transfers/${proof.id}/accept`, {
      comment: 'Virement visible sur le relevé de ce matin.',
      receivedAt: bankDate.toISOString(),
    });
    expect(accepted.body).toEqual({ status: 'accepted', outcome: 'confirmed', effectApplied: true });

    const settled = await shownOrder(client, order.publicId);
    expect(settled).toMatchObject({ status: 'paid', transfer: null, receiptNumber: `REC-${YEAR}-000001` });
    expect(settled.transferProof).toEqual({
      status: 'accepted',
      comment: 'Virement visible sur le relevé de ce matin.',
    });
    const payment = await server.db.one<{
      provider: string;
      provider_txn_id: string;
      payer_account: string;
      confirmed_by: number;
      received_at: Date;
    }>('SELECT provider, provider_txn_id, payer_account, confirmed_by, received_at FROM payments');
    expect(payment).toMatchObject({
      provider: 'virement',
      provider_txn_id: `VIR-${proof.id}`,
      payer_account: 'VIRM 450012',
      confirmed_by: agent.id,
    });
    expect(Math.abs(payment!.received_at.getTime() - bankDate.getTime())).toBeLessThan(1_000);
    expect(await server.db.many('SELECT track, status FROM enrollments')).toEqual([
      { track: 'certified', status: 'active' },
    ]);
    expect(await auditActions()).toEqual(['transfer_proof.accepted']);
    expect(await mailKeys()).toEqual(['transfer_instructions', 'notification', 'payment_receipt']);
    expect((await finance.get('/api/admin/transfers?status=accepted')).body.proofs).toEqual([
      expect.objectContaining({ id: proof.id, status: 'accepted' }),
    ]);

    // Un justificatif examiné ne se réexamine pas ; la commande ne se règle pas deux fois.
    expect((await finance.post(`/api/admin/transfers/${proof.id}/accept`, {})).status).toBe(409);
    expect((await finance.post(`/api/admin/transfers/${proof.id}/reject`, { comment: 'Trop tard.' })).status).toBe(409);
    expect(await server.db.many('SELECT id FROM payments')).toHaveLength(1);
  });

  it('communique le motif d’un refus et accepte un nouveau justificatif', async () => {
    const { student, finance, client, program } = await financeDesk();
    const order = await transferOrder(client, program.id);
    const first = await sendProof(client, order.publicId);

    // Le refus est toujours motivé.
    expect((await finance.post(`/api/admin/transfers/${first.id}/reject`, {})).status).toBe(400);
    const rejected = await finance.post(`/api/admin/transfers/${first.id}/reject`, {
      comment: 'Le montant sur le justificatif ne correspond pas.',
    });
    expect(rejected.body).toEqual({ status: 'rejected' });
    expect(await shownOrder(client, order.publicId)).toMatchObject({
      status: 'awaiting_transfer',
      transferProof: { status: 'rejected', comment: 'Le montant sur le justificatif ne correspond pas.' },
    });
    expect(await server.db.many('SELECT id FROM payments')).toEqual([]);
    expect(await auditActions()).toEqual(['transfer_proof.rejected']);

    const refusal = await server.db.one<{ template_key: string; recipient_email: string; text_body: string }>(
      "SELECT template_key, recipient_email, text_body FROM email_jobs WHERE template_key = 'transfer_proof_rejected'",
    );
    expect(refusal).toMatchObject({ template_key: 'transfer_proof_rejected', recipient_email: student.email });
    expect(refusal?.text_body).toContain('Le montant sur le justificatif ne correspond pas.');
    expect(refusal?.text_body).toContain(formatCurrencyGnf(700_000));

    // L'étudiant transmet un nouveau justificatif, qui est cette fois accepté.
    const second = await sendProof(client, order.publicId, 'VIRM 450099');
    expect(second.id).not.toBe(first.id);
    const listing = await finance.get('/api/admin/transfers?status=all');
    expect((listing.body.proofs as Array<{ id: number; status: string }>).map((p) => [p.id, p.status])).toEqual([
      [second.id, 'pending'],
      [first.id, 'rejected'],
    ]);
    const accepted = await finance.post(`/api/admin/transfers/${second.id}/accept`, {});
    expect(accepted.body).toEqual({ status: 'accepted', outcome: 'confirmed', effectApplied: true });
    expect(await shownOrder(client, order.publicId)).toMatchObject({
      status: 'paid',
      receiptNumber: `REC-${YEAR}-000001`,
    });
  });

  it('encaisse un virement constaté sur le relevé bancaire, avec ou sans justificatif', async () => {
    const { finance, client, program } = await financeDesk();
    const order = await transferOrder(client, program.id);
    const orderId = await orderIdOf(order.publicId);
    const confirmUrl = `/api/admin/orders/${orderId}/confirm-transfer`;

    expect((await finance.post('/api/admin/orders/999999/confirm-transfer', {})).status).toBe(404);
    // Une date d'encaissance future est refusée.
    expect(
      (await finance.post(confirmUrl, { receivedAt: new Date(Date.now() + 10 * 86_400_000).toISOString() })).status,
    ).toBe(400);

    // Sans justificatif : le service financier encaisse ce qu'il voit en banque.
    const confirmed = await finance.post(confirmUrl, {
      reference: 'VIR 7741',
      comment: 'Crédit visible sur le relevé du jour.',
    });
    expect(confirmed.body).toEqual({ outcome: 'confirmed', effectApplied: true });
    const repeated = await finance.post(confirmUrl, {});
    expect(repeated.body).toEqual({ outcome: 'already_paid', effectApplied: null });
    expect(await server.db.many('SELECT id FROM payments')).toHaveLength(1);
    expect(await auditActions()).toEqual(['transfer.confirmed', 'transfer.confirmed']);
    expect((await finance.get('/api/admin/orders?status=paid')).body.orders).toEqual([
      expect.objectContaining({
        id: orderId,
        publicId: order.publicId,
        status: 'paid',
        receiptNumber: `REC-${YEAR}-000001`,
      }),
    ]);

    // Une commande qui se règle en ligne n'est pas un virement.
    const cardProgram = await createProgram(server.db, { type: 'ponctuelle' });
    const cardOrder = (
      await client.post('/api/me/orders', {
        programId: cardProgram.id,
        purpose: 'ponctuelle',
        method: 'carte_bancaire',
      })
    ).body.order as OrderDto;
    expect(
      (await finance.post(`/api/admin/orders/${await orderIdOf(cardOrder.publicId)}/confirm-transfer`, {})).status,
    ).toBe(400);

    // Avec un justificatif en attente : l'encaissement vaut acceptation de ce justificatif.
    const proofProgram = await createProgram(server.db, { type: 'ponctuelle' });
    const thirdOrder = await transferOrder(client, proofProgram.id);
    const proof = await sendProof(client, thirdOrder.publicId);
    expect(
      (
        await finance.post(`/api/admin/orders/${await orderIdOf(thirdOrder.publicId)}/confirm-transfer`, {
          comment: 'Vu en banque.',
        })
      ).body,
    ).toEqual({ outcome: 'confirmed', effectApplied: true });
    expect(await server.db.one('SELECT status, review_comment FROM transfer_proofs WHERE id = $1', [proof.id])).toEqual(
      {
        status: 'accepted',
        review_comment: 'Vu en banque.',
      },
    );
    expect(await auditActions()).toEqual(['transfer.confirmed', 'transfer.confirmed', 'transfer_proof.accepted']);
  });

  it('suspend et rétablit manuellement l’accès d’une inscription, avec trace', async () => {
    const { finance, client, program } = await financeDesk();
    const student = await createUser(server.db);
    const enrolled = await sessionFor(server, student.id);
    const certified = await server.db.one<{ id: number }>(
      `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, progress_percent)
       VALUES ($1, $2, 'certified', 'active', 'full', 20) RETURNING id`,
      [student.id, program.id],
    );
    const auditTrack = await server.db.one<{ id: number }>(
      `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, audit_started_at, audit_expires_at)
       VALUES ($1, $2, 'audit', 'active', 'full', now(), now() + interval '14 days') RETURNING id`,
      [(await createUser(server.db)).id, program.id],
    );
    const blockUrl = `/api/admin/enrollments/${certified!.id}/block`;

    // Seuls le service financier et l'administration agissent sur les inscriptions.
    expect((await enrolled.post(blockUrl, { blocked: true, comment: 'Impayé' })).status).toBe(403);
    expect((await client.post(blockUrl, { blocked: true, comment: 'Impayé' })).status).toBe(403);
    expect((await enrolled.get('/api/admin/enrollments')).status).toBe(403);
    expect((await finance.post(blockUrl, { blocked: true })).status).toBe(400);

    const blocked = await finance.post(blockUrl, {
      blocked: true,
      comment: 'Échéance contestée par la banque : suspension pendant la vérification.',
    });
    expect(blocked.body).toEqual({
      enrollmentId: certified!.id,
      status: 'blocked_payment',
      blockedReason: 'manual',
      stillBlocked: true,
    });
    expect((await enrolled.get('/api/me/enrollments')).body.enrollments).toEqual([
      expect.objectContaining({
        status: 'blocked_payment',
        blockedReason: expect.stringContaining('service financier'),
      }),
    ]);
    expect(
      (await finance.get(`/api/admin/enrollments?q=${encodeURIComponent(student.email)}`)).body.enrollments,
    ).toEqual([
      expect.objectContaining({
        id: certified!.id,
        userId: student.id,
        status: 'blocked_payment',
        studentEmail: student.email,
      }),
    ]);
    expect((await finance.post(blockUrl, { blocked: true, comment: 'Déjà fait.' })).status).toBe(409);
    // Une voie d'audit ne se suspend pas pour motif financier.
    expect(
      (await finance.post(`/api/admin/enrollments/${auditTrack!.id}/block`, { blocked: true, comment: 'Non due' }))
        .status,
    ).toBe(400);

    const lifted = await finance.post(blockUrl, { blocked: false });
    expect(lifted.body).toEqual({
      enrollmentId: certified!.id,
      status: 'active',
      blockedReason: null,
      stillBlocked: false,
    });
    expect((await finance.post(blockUrl, { blocked: false })).status).toBe(409);
    expect(await auditActions()).toEqual(['enrollment.block', 'enrollment.unblock']);
  });

  it('ne lève jamais automatiquement une suspension manuelle et laisse le relais au blocage automatique', async () => {
    const { finance, program } = await financeDesk();
    const student = await createUser(server.db);
    const enrollment = await server.db.one<{ id: number }>(
      `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, progress_percent)
       VALUES ($1, $2, 'certified', 'active', 'installments', 10) RETURNING id`,
      [student.id, program.id],
    );
    const id = enrollment!.id;
    await server.db.execute(
      `INSERT INTO installments (enrollment_id, user_id, program_id, installment_index, label, amount_gnf, due_at, status)
       VALUES ($1, $2, $3, 2, 'Échéance 2 / 3 — Scolarité', 200000, now() - interval '20 days', 'pending')`,
      [id, student.id, program.id],
    );
    const blockUrl = `/api/admin/enrollments/${id}/block`;

    await finance.post(blockUrl, { blocked: true, comment: 'Litige en cours.' });
    // Le passage périodique ne touche pas aux suspensions manuelles.
    expect(await sweepEnrollmentBlocking(server.db, DEFAULT_SETTINGS)).toEqual({ blocked: 0, unblocked: 0 });
    expect(await server.db.one('SELECT status, blocked_reason FROM enrollments WHERE id = $1', [id])).toEqual({
      status: 'blocked_payment',
      blocked_reason: 'manual',
    });

    // À la levée, une échéance au-delà du délai de grâce prend le relais : l'accès reste suspendu.
    const lifted = await finance.post(blockUrl, { blocked: false });
    expect(lifted.body).toEqual({
      enrollmentId: id,
      status: 'blocked_payment',
      blockedReason: 'late_installment',
      stillBlocked: true,
    });

    // Situation régularisée : le passage périodique rétablit l'accès.
    await server.db.execute("UPDATE installments SET status = 'paid' WHERE enrollment_id = $1", [id]);
    expect(await sweepEnrollmentBlocking(server.db, DEFAULT_SETTINGS)).toEqual({ blocked: 0, unblocked: 1 });
    expect(await server.db.one('SELECT status, blocked_reason FROM enrollments WHERE id = $1', [id])).toEqual({
      status: 'active',
      blocked_reason: null,
    });
  });
});
