import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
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

async function login(app: Express, email: string) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_SEED_PASSWORD });
  expect(res.status).toBe(200);
  return extractCookie(res.headers['set-cookie']);
}

describe('Part B: Wallet & Double-Entry Top-ups (fest_test)', () => {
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

  it('handles top-up creation, idempotent confirm (success/fail), ownership 404, idempotency conflict 409, and RBAC', async () => {
    const student1 = await login(app, 'student1@fest.test');
    const student2 = await login(app, 'student2@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    const club1 = await login(app, 'club1@fest.test');

    // RBAC: club cannot read wallet; vendor can read wallet but cannot top up
    expect((await request(app).get('/api/wallet').set('Cookie', club1)).status).toBe(403);
    expect((await request(app).get('/api/wallet').set('Cookie', vendor1)).status).toBe(200);
    expect(
      (await request(app).post('/api/wallet/topups').set('Cookie', vendor1).send({ amount: 10000 }))
        .status
    ).toBe(403);

    // Bounds validation: < ₹10 (999) or > ₹5,000 (500001) rejected
    expect(
      (await request(app).post('/api/wallet/topups').set('Cookie', student1).send({ amount: 999 }))
        .status
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/wallet/topups')
          .set('Cookie', student1)
          .send({ amount: 500001 })
      ).status
    ).toBe(400);

    // Create top-up of ₹250 (25000 paise)
    const createRes = await request(app)
      .post('/api/wallet/topups')
      .set('Cookie', student1)
      .send({ amount: 25000 });
    expect(createRes.status).toBe(201);
    const intentId = createRes.body.data.intent.id as string;

    // Missing Idempotency-Key -> 400
    expect(
      (
        await request(app)
          .post(`/api/wallet/topups/${intentId}/confirm`)
          .set('Cookie', student1)
          .send({ outcome: 'success' })
      ).status
    ).toBe(400);

    // Another student confirming student1's intent -> 404
    expect(
      (
        await request(app)
          .post(`/api/wallet/topups/${intentId}/confirm`)
          .set('Cookie', student2)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ outcome: 'success' })
      ).status
    ).toBe(404);

    // Confirm success twice with SAME idempotency key -> idempotent single credit
    const idemKey = crypto.randomUUID();
    const c1 = await request(app)
      .post(`/api/wallet/topups/${intentId}/confirm`)
      .set('Cookie', student1)
      .set('Idempotency-Key', idemKey)
      .send({ outcome: 'success' });
    expect(c1.status).toBe(200);
    expect(c1.body.data.balance).toBe(25000);
    expect(c1.body.data.intent.status).toBe('paid');

    const c2 = await request(app)
      .post(`/api/wallet/topups/${intentId}/confirm`)
      .set('Cookie', student1)
      .set('Idempotency-Key', idemKey)
      .send({ outcome: 'success' });
    expect(c2.status).toBe(200);
    expect(c2.body.data.balance).toBe(25000);
    expect(c2.body.data.intent.transactionId).toBe(c1.body.data.intent.transactionId);

    // Reuse same key with DIFFERENT intent -> 409 IDEMPOTENCY_CONFLICT
    const secondIntent = await request(app)
      .post('/api/wallet/topups')
      .set('Cookie', student1)
      .send({ amount: 10000 });
    const conflict = await request(app)
      .post(`/api/wallet/topups/${secondIntent.body.data.intent.id}/confirm`)
      .set('Cookie', student1)
      .set('Idempotency-Key', idemKey)
      .send({ outcome: 'success' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Mock gateway failure does not change balance
    const failConfirm = await request(app)
      .post(`/api/wallet/topups/${secondIntent.body.data.intent.id}/confirm`)
      .set('Cookie', student1)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ outcome: 'fail' });
    expect(failConfirm.status).toBe(200);
    expect(failConfirm.body.data.intent.status).toBe('failed');
    expect(failConfirm.body.data.balance).toBe(25000);

    // Verify wallet & transaction history
    const walletRes = await request(app).get('/api/wallet').set('Cookie', student1);
    expect(walletRes.body.data.wallet.balance).toBe(25000);

    const txRes = await request(app).get('/api/wallet/transactions').set('Cookie', student1);
    expect(txRes.status).toBe(200);
    expect(txRes.body.data.transactions).toHaveLength(1);
    expect(txRes.body.data.transactions[0].signedAmount).toBe(25000);
  });
});
