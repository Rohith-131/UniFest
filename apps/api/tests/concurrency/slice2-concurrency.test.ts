import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { hashPassword, SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import { generateShortCode } from '../../src/lib/tokens.js';
import { ROLE_IDS } from '../../prisma/seed-lib.js';
import { assertAllDbInvariants } from '../helpers/invariants.js';
import {
  createTestApp,
  createTestPrisma,
  resetAndSeedTestDb,
  TEST_SEED_PASSWORD,
} from '../helpers/test-db.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const found = list.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error('Expected session cookie');
  return found.split(';')[0]!;
}

async function login(app: Express, email: string, password = TEST_SEED_PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return extractCookie(res.headers['set-cookie']);
}

async function topUp(app: Express, cookie: string, amountPaise: number) {
  const c = await request(app)
    .post('/api/wallet/topups')
    .set('Cookie', cookie)
    .send({ amount: amountPaise });
  expect(c.status).toBe(201);
  const conf = await request(app)
    .post(`/api/wallet/topups/${c.body.data.intent.id}/confirm`)
    .set('Cookie', cookie)
    .set('Idempotency-Key', crypto.randomUUID())
    .send({ outcome: 'success' });
  expect(conf.status).toBe(200);
}

describe('Slice 2 Real Concurrency Suite (fest_test)', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(() => {
    prisma = createTestPrisma();
    app = createTestApp(prisma, { loginRateLimitMax: 500 });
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

  it('concurrency #2: 20 students authorise one payment request in parallel -> exactly 1 payment succeeds', async () => {
    const vendor1 = await login(app, 'vendor1@fest.test');
    const pwHash = await hashPassword(TEST_SEED_PASSWORD);

    // Create 20 active students with wallets and fund each with ₹500
    const studentCookies: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const email = `race_student_${i}@fest.test`;
      const u = await prisma.user.create({
        data: {
          email,
          name: `Race Student ${i}`,
          passwordHash: pwHash,
          roleId: ROLE_IDS.student,
          status: 'active',
        },
      });
      await prisma.wallet.create({
        data: { kind: 'user', ownerUserId: u.id, balance: 0n },
      });
      const cookie = await login(app, email);
      await topUp(app, cookie, 50000);
      studentCookies.push(cookie);
    }

    const prRes = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 10000, note: 'Single Chai Order', createKey: crypto.randomUUID() });
    expect(prRes.status).toBe(201);
    const prId = prRes.body.data.paymentRequest.id as string;
    const token = prRes.body.data.token as string;

    const results = await Promise.all(
      studentCookies.map((cookie) =>
        request(app)
          .post(`/api/payment-requests/${prId}/authorise`)
          .set('Cookie', cookie)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ token, expectedAmount: 10000 })
      )
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);

    expect(await prisma.ledgerTransaction.count({ where: { type: 'payment' } })).toBe(1);
    const v1Wallet = await request(app).get('/api/wallet').set('Cookie', vendor1);
    expect(v1Wallet.body.data.wallet.balance).toBe(10000);
  });

  it('concurrency #3: balance ₹100, 20 requests of ₹100 across vendors authorised in parallel -> exactly 1 succeeds, balance 0', async () => {
    const student1 = await login(app, 'student1@fest.test');
    await topUp(app, student1, 10000); // Exact ₹100

    const vendors = await prisma.vendor.findMany({
      where: { owner: { status: 'active' } },
      orderBy: { stallName: 'asc' },
    });
    expect(vendors.length).toBeGreaterThanOrEqual(2);

    // Insert 20 pending ₹100 payment requests directly across active vendors
    const requestsData: Array<{ id: string; shortCode: string }> = [];
    for (let i = 0; i < 20; i += 1) {
      const v = vendors[i % vendors.length]!;
      const shortCode = generateShortCode(8);
      const pr = await prisma.paymentRequest.create({
        data: {
          vendorId: v.id,
          amount: 10000n,
          note: `Parallel Spend #${i + 1}`,
          createKey: crypto.randomUUID(),
          shortCode,
          expiresAt: new Date(Date.now() + 120_000),
          status: 'pending',
        },
      });
      requestsData.push({ id: pr.id, shortCode: pr.shortCode });
    }

    const results = await Promise.all(
      requestsData.map((r) =>
        request(app)
          .post(`/api/payment-requests/${r.id}/authorise`)
          .set('Cookie', student1)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ shortCode: r.shortCode, expectedAmount: 10000 })
      )
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(
      results.filter((r) => r.status === 409 && r.body.error.code === 'INSUFFICIENT_BALANCE')
    ).toHaveLength(19);

    const s1Wallet = await request(app).get('/api/wallet').set('Cookie', student1);
    expect(s1Wallet.body.data.wallet.balance).toBe(0);
    expect(await prisma.paymentRequest.count({ where: { status: 'paid' } })).toBe(1);
    expect(await prisma.paymentRequest.count({ where: { status: 'pending' } })).toBe(19);
  });

  it('concurrency #4: same idempotency key 20 times in parallel -> 1 transaction, 20 identical receipts', async () => {
    const student1 = await login(app, 'student1@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    await topUp(app, student1, 50000);

    const prRes = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 7500, note: 'Idempotent Chai', createKey: crypto.randomUUID() });
    const prId = prRes.body.data.paymentRequest.id as string;
    const token = prRes.body.data.token as string;
    const sharedIdemKey = crypto.randomUUID();

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app)
          .post(`/api/payment-requests/${prId}/authorise`)
          .set('Cookie', student1)
          .set('Idempotency-Key', sharedIdemKey)
          .send({ token, expectedAmount: 7500 })
      )
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    const txIds = new Set(results.map((r) => r.body.data.payment.transactionId));
    const receipts = new Set(results.map((r) => r.body.data.payment.receiptToken));
    expect(txIds.size).toBe(1);
    expect(receipts.size).toBe(1);
    expect(await prisma.ledgerTransaction.count({ where: { type: 'payment' } })).toBe(1);

    // Same idempotency key with a DIFFERENT payment request returns 409 IDEMPOTENCY_CONFLICT
    const prRes2 = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 5000, createKey: crypto.randomUUID() });
    const conflictRes = await request(app)
      .post(`/api/payment-requests/${prRes2.body.data.paymentRequest.id}/authorise`)
      .set('Cookie', student1)
      .set('Idempotency-Key', sharedIdemKey)
      .send({ token: prRes2.body.data.token, expectedAmount: 5000 });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('concurrency #5: cancel vs authorise AND receipt verify vs reversal in parallel never produce inconsistent states', async () => {
    const student1 = await login(app, 'student1@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    await topUp(app, student1, 500000);

    // 5a: 10 parallel rounds of cancel vs authorise
    for (let i = 0; i < 10; i += 1) {
      const prRes = await request(app)
        .post('/api/payment-requests')
        .set('Cookie', vendor1)
        .send({ amount: 2500, note: `CancelRace #${i}`, createKey: crypto.randomUUID() });
      const prId = prRes.body.data.paymentRequest.id as string;
      const token = prRes.body.data.token as string;

      const [cancelRes, authRes] = await Promise.all([
        request(app).post(`/api/payment-requests/${prId}/cancel`).set('Cookie', vendor1).send({}),
        request(app)
          .post(`/api/payment-requests/${prId}/authorise`)
          .set('Cookie', student1)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ token, expectedAmount: 2500 }),
      ]);

      // Exactly one of cancel or authorise must succeed — never both!
      const okCount = [cancelRes, authRes].filter((r) => r.status === 200).length;
      expect(okCount).toBe(1);

      const dbRow = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: prId } });
      if (authRes.status === 200) {
        expect(dbRow.status).toBe('paid');
      } else {
        expect(dbRow.status).toBe('cancelled');
      }
    }

    // 5b: 10 parallel rounds of verify vs reverse
    for (let i = 0; i < 10; i += 1) {
      const prRes = await request(app)
        .post('/api/payment-requests')
        .set('Cookie', vendor1)
        .send({ amount: 3000, note: `VerifyRevRace #${i}`, createKey: crypto.randomUUID() });
      const prId = prRes.body.data.paymentRequest.id as string;
      const authRes = await request(app)
        .post(`/api/payment-requests/${prId}/authorise`)
        .set('Cookie', student1)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ token: prRes.body.data.token, expectedAmount: 3000 });
      expect(authRes.status).toBe(200);
      const txnId = authRes.body.data.payment.transactionId as string;
      const receiptToken = authRes.body.data.payment.receiptToken as string;

      const [verifyRes, reverseRes] = await Promise.all([
        request(app)
          .post('/api/receipts/verify')
          .set('Cookie', vendor1)
          .send({ token: receiptToken }),
        request(app)
          .post(`/api/payments/${txnId}/reverse`)
          .set('Cookie', vendor1)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ reason: 'Parallel race' }),
      ]);

      // Reversal always succeeds (either before verify, or after verify)
      expect(reverseRes.status).toBe(200);

      const dbRow = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: prId } });
      if (verifyRes.status === 200) {
        // Verify happened BEFORE reverse -> allowed, collected_at is set
        expect(dbRow.collectedAt).not.toBeNull();
      } else {
        // Reverse happened BEFORE verify -> verify MUST fail with 409 PAYMENT_REVERSED and collected_at stays NULL
        expect(verifyRes.status).toBe(409);
        expect(verifyRes.body.error.code).toBe('PAYMENT_REVERSED');
        expect(dbRow.collectedAt).toBeNull();
      }
    }

    // 5c: Deterministic check — verification AFTER reversal MUST fail
    const prSeq = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 4000, createKey: crypto.randomUUID() });
    const paidSeq = await request(app)
      .post(`/api/payment-requests/${prSeq.body.data.paymentRequest.id}/authorise`)
      .set('Cookie', student1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ token: prSeq.body.data.token, expectedAmount: 4000 });
    expect(paidSeq.status).toBe(200);

    const revSeq = await request(app)
      .post(`/api/payments/${paidSeq.body.data.payment.transactionId}/reverse`)
      .set('Cookie', vendor1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({});
    expect(revSeq.status).toBe(200);

    const verifyAfterRev = await request(app)
      .post('/api/receipts/verify')
      .set('Cookie', vendor1)
      .send({ token: paidSeq.body.data.payment.receiptToken });
    expect(verifyAfterRev.status).toBe(409);
    expect(verifyAfterRev.body.error.code).toBe('PAYMENT_REVERSED');
  });

  it('concurrency #6: 20 parallel receipt verifications -> exactly 1 collects, 19 return ALREADY_COLLECTED', async () => {
    const student1 = await login(app, 'student1@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    await topUp(app, student1, 50000);

    const prRes = await request(app)
      .post('/api/payment-requests')
      .set('Cookie', vendor1)
      .send({ amount: 8500, createKey: crypto.randomUUID() });
    const paidRes = await request(app)
      .post(`/api/payment-requests/${prRes.body.data.paymentRequest.id}/authorise`)
      .set('Cookie', student1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ token: prRes.body.data.token, expectedAmount: 8500 });
    expect(paidRes.status).toBe(200);
    const receiptToken = paidRes.body.data.payment.receiptToken as string;

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app)
          .post('/api/receipts/verify')
          .set('Cookie', vendor1)
          .send({ token: receiptToken })
      )
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const already = results.filter(
      (r) => r.status === 409 && r.body.error.code === 'ALREADY_COLLECTED'
    );
    expect(already).toHaveLength(19);
    expect(already.every((r) => Boolean(r.body.error.details?.collectedAt))).toBe(true);
  });
});
