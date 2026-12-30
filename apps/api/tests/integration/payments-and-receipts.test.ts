import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import { signPayReqToken, signReceiptToken } from '../../src/lib/tokens.js';
import { seedSlice2Activity } from '../../prisma/seed-slice2.js';
import { assertAllDbInvariants } from '../helpers/invariants.js';
import {
  createTestApp,
  createTestPrisma,
  getTestEnv,
  resetAndSeedTestDb,
  TEST_SEED_PASSWORD,
} from '../helpers/test-db.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const found = list.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error('Expected session cookie');
  return found.split(';')[0]!;
}

async function login(app: Express, email: string) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_SEED_PASSWORD });
  expect(res.status).toBe(200);
  return extractCookie(res.headers['set-cookie']);
}

async function topUpStudent(app: Express, cookie: string, amountPaise: number) {
  const created = await request(app)
    .post('/api/wallet/topups')
    .set('Cookie', cookie)
    .send({ amount: amountPaise });
  expect(created.status).toBe(201);
  const confirmed = await request(app)
    .post(`/api/wallet/topups/${created.body.data.intent.id}/confirm`)
    .set('Cookie', cookie)
    .set('Idempotency-Key', crypto.randomUUID())
    .send({ outcome: 'success' });
  expect(confirmed.status).toBe(200);
}

describe('Parts C & D: Token Security, Ownership, RBAC, Reversals & Slice 2 Seed (fest_test)', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(() => {
    prisma = createTestPrisma();
    app = createTestApp(prisma);
  });

  beforeEach(async () => {
    await resetAndSeedTestDb(prisma);
  });

  afterEach(async () => {
    await assertAllDbInvariants(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('test #7a: rejects forged, expired, wrong-type, and wrong-stall tokens and enforces ownership/RBAC on all payment & receipt endpoints', async () => {
    const env = getTestEnv();
    const student1 = await login(app, 'student1@fest.test');
    const student2 = await login(app, 'student2@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    const vendor2 = await login(app, 'vendor2@fest.test');
    const club1 = await login(app, 'club1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    await topUpStudent(app, student1, 50000); // ₹500

    // Anonymous rejected on every new endpoint (401)
    expect((await request(app).post('/api/payment-requests').send({})).status).toBe(401);
    expect((await request(app).post('/api/payment-requests/resolve').send({})).status).toBe(401);
    expect((await request(app).post('/api/receipts/verify').send({})).status).toBe(401);

    // Non-vendors cannot create payment requests; vendors/clubs/admins cannot authorise payments
    for (const c of [student1, club1, admin]) {
      expect(
        (
          await request(app)
            .post('/api/payment-requests')
            .set('Cookie', c)
            .send({ amount: 5000, createKey: crypto.randomUUID() })
        ).status
      ).toBe(403);
    }

    // Vendor1 creates first request, then second -> first is auto-cancelled
    const req1 = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 5000, note: 'First chai', createKey: crypto.randomUUID() });
    expect(req1.status).toBe(201);

    const req2 = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 12000, note: 'Second combo', createKey: crypto.randomUUID() });
    expect(req2.status).toBe(201);

    const firstReloaded = await prisma.paymentRequest.findUniqueOrThrow({
      where: { id: req1.body.data.paymentRequest.id },
    });
    expect(firstReloaded.status).toBe('cancelled');

    const prId = req2.body.data.paymentRequest.id as string;
    const validPayToken = req2.body.data.token as string;
    const shortCode = req2.body.data.paymentRequest.shortCode as string;

    // Vendor cannot debit a student (403 on resolve & authorise)
    expect(
      (
        await request(app)
          .post('/api/payment-requests/resolve')
          .set('Cookie', vendor1)
          .send({ token: validPayToken })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/payment-requests/${prId}/authorise`)
          .set('Cookie', vendor1)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ token: validPayToken, expectedAmount: 12000 })
      ).status
    ).toBe(403);

    // Ownership 404: vendor2 cannot view or cancel vendor1's payment request
    expect(
      (await request(app).get(`/api/payment-requests/${prId}`).set('Cookie', vendor2)).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/payment-requests/${prId}/cancel`)
          .set('Cookie', vendor2)
          .send({})
      ).status
    ).toBe(404);

    // Forged payreq token rejected (400)
    const forgedPayToken = `${validPayToken.split('.')[0]}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    expect(
      (
        await request(app)
          .post('/api/payment-requests/resolve')
          .set('Cookie', student1)
          .send({ token: forgedPayToken })
      ).status
    ).toBe(400);

    // Expired payreq token rejected (409)
    const expiredPayToken = signPayReqToken(
      { rid: prId, exp: Math.floor(Date.now() / 1000) - 10 },
      env.PAY_SECRET
    );
    expect(
      (
        await request(app)
          .post('/api/payment-requests/resolve')
          .set('Cookie', student1)
          .send({ token: expiredPayToken })
      ).status
    ).toBe(409);

    // Wrong-type token: receipt token passed to resolve -> 400
    const fakeReceiptSignedWithPay = signReceiptToken(
      { txnId: crypto.randomUUID(), vendorId: req2.body.data.paymentRequest.vendorId, amount: 12000 },
      env.PAY_SECRET
    );
    expect(
      (
        await request(app)
          .post('/api/payment-requests/resolve')
          .set('Cookie', student1)
          .send({ token: fakeReceiptSignedWithPay })
      ).status
    ).toBe(400);

    // Insufficient balance (student2 has ₹0) rolls back everything & leaves request PENDING
    const lowBalRes = await request(app)
      .post(`/api/payment-requests/${prId}/authorise`)
      .set('Cookie', student2)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ shortCode, expectedAmount: 12000 });
    expect(lowBalRes.status).toBe(409);
    expect(lowBalRes.body.error.code).toBe('INSUFFICIENT_BALANCE');

    const stillPending = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: prId } });
    expect(stillPending.status).toBe('pending');

    // Student1 authorises valid payment request
    const authRes = await request(app)
      .post(`/api/payment-requests/${prId}/authorise`)
      .set('Cookie', student1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ token: validPayToken, expectedAmount: 12000 });
    expect(authRes.status).toBe(200);
    const receiptToken = authRes.body.data.payment.receiptToken as string;
    const txnId = authRes.body.data.payment.transactionId as string;

    // Student2 cannot read student1's paid request (404)
    expect(
      (await request(app).get(`/api/payment-requests/${prId}`).set('Cookie', student2)).status
    ).toBe(404);
    // Student1 & Vendor1 CAN read it (200)
    expect(
      (await request(app).get(`/api/payment-requests/${prId}`).set('Cookie', student1)).status
    ).toBe(200);
    const vPoll = await request(app).get(`/api/payment-requests/${prId}`).set('Cookie', vendor1);
    expect(vPoll.status).toBe(200);
    expect(vPoll.body.data.paymentRequest.payerName).toBe('Diya Nair');

    // Forged receipt token rejected (400)
    expect(
      (
        await request(app)
          .post('/api/receipts/verify')
          .set('Cookie', vendor1)
          .send({ token: `${receiptToken.split('.')[0]}.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB` })
      ).status
    ).toBe(400);

    // Wrong-type token: payreq token passed to receipts/verify -> 400
    const payTokenWithReceiptSecret = signPayReqToken(
      { rid: prId, exp: Math.floor(Date.now() / 1000) + 120 },
      env.RECEIPT_SECRET
    );
    expect(
      (
        await request(app)
          .post('/api/receipts/verify')
          .set('Cookie', vendor1)
          .send({ token: payTokenWithReceiptSecret })
      ).status
    ).toBe(400);

    // Wrong-stall receipt token: vendor2 cannot verify vendor1's receipt -> 403 WRONG_STALL
    const wrongStall = await request(app)
      .post('/api/receipts/verify')
      .set('Cookie', vendor2)
      .send({ token: receiptToken });
    expect(wrongStall.status).toBe(403);
    expect(wrongStall.body.error.code).toBe('WRONG_STALL');

    // Student & club cannot verify receipts (403)
    expect(
      (
        await request(app)
          .post('/api/receipts/verify')
          .set('Cookie', student1)
          .send({ token: receiptToken })
      ).status
    ).toBe(403);

    // Vendor1 verifies receipt -> 200; second verify -> 409 ALREADY_COLLECTED with collectedAt
    const verify1 = await request(app)
      .post('/api/receipts/verify')
      .set('Cookie', vendor1)
      .send({ token: receiptToken });
    expect(verify1.status).toBe(200);
    expect(verify1.body.data.receipt.verified).toBe(true);

    const verify2 = await request(app)
      .post('/api/receipts/verify')
      .set('Cookie', vendor1)
      .send({ shortCode });
    expect(verify2.status).toBe(409);
    expect(verify2.body.error.code).toBe('ALREADY_COLLECTED');
    expect(verify2.body.error.details.collectedAt).toBeTruthy();

    // Reversal ownership: vendor2 gets 404; student gets 403
    expect(
      (
        await request(app)
          .post(`/api/payments/${txnId}/reverse`)
          .set('Cookie', vendor2)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({})
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/payments/${txnId}/reverse`)
          .set('Cookie', student1)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({})
      ).status
    ).toBe(403);

    // Simulate > 15 min elapsed -> vendor1 blocked (403 REVERSAL_WINDOW_EXPIRED), admin succeeds!
    await prisma.paymentRequest.update({
      where: { id: prId },
      data: { paidAt: new Date(Date.now() - 20 * 60 * 1000) },
    });

    const lateVendorRev = await request(app)
      .post(`/api/payments/${txnId}/reverse`)
      .set('Cookie', vendor1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ reason: 'Late refund' });
    expect(lateVendorRev.status).toBe(403);
    expect(lateVendorRev.body.error.code).toBe('REVERSAL_WINDOW_EXPIRED');

    const adminRev = await request(app)
      .post(`/api/payments/${txnId}/reverse`)
      .set('Cookie', admin)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ reason: 'Admin approved refund' });
    expect(adminRev.status).toBe(200);
    expect(adminRev.body.data.reversal.amount).toBe(12000);

    // Second reversal MUST fail (409 ALREADY_REVERSED)
    const secondRev = await request(app)
      .post(`/api/payments/${txnId}/reverse`)
      .set('Cookie', admin)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({});
    expect(secondRev.status).toBe(409);
    expect(secondRev.body.error.code).toBe('ALREADY_REVERSED');
  });

  it('seeds Slice 2 activity through services idempotently (bookings, top-ups, 15 payments, 1 reversal)', async () => {
    const env = getTestEnv();
    const first = await seedSlice2Activity(prisma, {
      paySecret: env.PAY_SECRET,
      receiptSecret: env.RECEIPT_SECRET,
    });
    expect(first).toEqual({ seededBookings: true, seededPayments: true });

    // Second call must skip since data already exists
    const second = await seedSlice2Activity(prisma, {
      paySecret: env.PAY_SECRET,
      receiptSecret: env.RECEIPT_SECRET,
    });
    expect(second).toEqual({ seededBookings: false, seededPayments: false });

    expect(await prisma.booking.count()).toBe(5);
    expect(await prisma.booking.count({ where: { status: 'approved' } })).toBe(1);
    expect(await prisma.booking.count({ where: { status: 'pending' } })).toBe(3);
    expect(await prisma.booking.count({ where: { status: 'rejected' } })).toBe(1);

    expect(await prisma.ledgerTransaction.count({ where: { type: 'topup' } })).toBe(2);
    expect(await prisma.ledgerTransaction.count({ where: { type: 'payment' } })).toBe(15);
    expect(await prisma.ledgerTransaction.count({ where: { type: 'reversal' } })).toBe(1);

    // student2 should have low balance ₹50 (5000 paise)
    const student2 = await prisma.user.findUniqueOrThrow({ where: { email: 'student2@fest.test' } });
    const s2Wallet = await prisma.wallet.findUniqueOrThrow({ where: { ownerUserId: student2.id } });
    expect(Number(s2Wallet.balance)).toBe(5000);
  });
});
