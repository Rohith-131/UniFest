import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import {
  getIstDateString,
  signPassToken,
  signPayReqToken,
} from '../../src/lib/tokens.js';
import { seedSlice2Activity } from '../../prisma/seed-slice2.js';
import { seedSlice3Activity } from '../../prisma/seed-slice3.js';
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

describe('Slice 3: Guests, Ed25519 Passes, Gate Check-in & Admin Dashboard (fest_test)', () => {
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

  it('concurrency: 20 parallel scans of one pass -> exactly 1 admitted, 19 duplicate, 20 scan_attempts recorded', async () => {
    const student2 = await login(app, 'student2@fest.test');
    const student1Gate = await login(app, 'student1@fest.test'); // student1 has checkin:scan grant

    const passRes = await request(app).get('/api/me/pass').set('Cookie', student2);
    expect(passRes.status).toBe(200);
    const passToken = passRes.body.data.pass.token as string;
    const passId = passRes.body.data.pass.id as string;

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        request(app)
          .post('/api/checkins')
          .set('Cookie', student1Gate)
          .send({ token: passToken, gate: i % 2 === 0 ? 'Main Gate' : 'North Gate' })
      )
    );

    const admitted = results.filter((r) => r.status === 200);
    const duplicates = results.filter(
      (r) => r.status === 409 && r.body.error.code === 'CHECKIN_DUPLICATE'
    );

    expect(admitted).toHaveLength(1);
    expect(duplicates).toHaveLength(19);
    expect(
      duplicates.every(
        (d) =>
          Boolean(d.body.error.details?.firstGate) && Boolean(d.body.error.details?.firstCheckinAt)
      )
    ).toBe(true);

    expect(await prisma.checkin.count({ where: { passId } })).toBe(1);
    expect(await prisma.scanAttempt.count({ where: { passId, result: 'admitted' } })).toBe(1);
    expect(await prisma.scanAttempt.count({ where: { passId, result: 'duplicate' } })).toBe(19);
  });

  it('rejects forged, wrong-type, revoked, expired, and old-version passes and records every scan_attempt', async () => {
    const env = getTestEnv();
    const student2 = await login(app, 'student2@fest.test');
    const student1Gate = await login(app, 'student1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    // Non-gate student cannot scan (403)
    expect(
      (
        await request(app)
          .post('/api/checkins')
          .set('Cookie', student2)
          .send({ shortCode: 'ABCDEFGH', gate: 'Main Gate' })
      ).status
    ).toBe(403);

    const passRes = await request(app).get('/api/me/pass').set('Cookie', student2);
    const passId = passRes.body.data.pass.id as string;
    const validToken = passRes.body.data.pass.token as string;
    const shortCode = passRes.body.data.pass.shortCode as string;

    // 1. Forged signature -> 400 + scan_attempt invalid
    const forgedToken = `${validToken.split('.')[0]}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    const forgedRes = await request(app)
      .post('/api/checkins')
      .set('Cookie', student1Gate)
      .send({ token: forgedToken, gate: 'Main Gate' });
    expect(forgedRes.status).toBe(400);

    // 2. Wrong-type token (HMAC payreq token passed to checkins) -> 400 + scan_attempt invalid
    const wrongTypeToken = signPayReqToken(
      { rid: passId, exp: Math.floor(Date.now() / 1000) + 120 },
      env.PAY_SECRET
    );
    const wrongTypeRes = await request(app)
      .post('/api/checkins')
      .set('Cookie', student1Gate)
      .send({ token: wrongTypeToken, gate: 'Main Gate' });
    expect(wrongTypeRes.status).toBe(400);

    // 3. Old-version pass token (bump pass.version to 2 in DB, scan v1 token) -> 400 PASS_VERSION_MISMATCH
    await prisma.pass.update({ where: { id: passId }, data: { version: 2 } });
    const oldVerRes = await request(app)
      .post('/api/checkins')
      .set('Cookie', admin)
      .send({ token: validToken, gate: 'Main Gate' });
    expect(oldVerRes.status).toBe(400);
    expect(oldVerRes.body.error.code).toBe('PASS_VERSION_MISMATCH');

    // 4. Expired pass window -> 409 PASS_EXPIRED
    await prisma.pass.update({
      where: { id: passId },
      data: {
        version: 1,
        validFrom: new Date(Date.now() - 48 * 60 * 60 * 1000),
        validTo: new Date(Date.now() - 60 * 1000),
      },
    });
    const expiredRes = await request(app)
      .post('/api/checkins')
      .set('Cookie', admin)
      .send({ token: validToken, gate: 'Main Gate' });
    expect(expiredRes.status).toBe(409);
    expect(expiredRes.body.error.code).toBe('PASS_EXPIRED');

    // 5. Revoked pass -> 403 PASS_REVOKED (tested via shortCode too)
    await prisma.pass.update({
      where: { id: passId },
      data: {
        validFrom: new Date(Date.now() - 60_000),
        validTo: new Date(Date.now() + 24 * 60 * 60 * 1000),
        status: 'revoked',
      },
    });
    const revokedRes = await request(app)
      .post('/api/checkins')
      .set('Cookie', admin)
      .send({ shortCode, gate: 'Main Gate' });
    expect(revokedRes.status).toBe(403);
    expect(revokedRes.body.error.code).toBe('PASS_REVOKED');

    // Verify all outcomes persisted in scan_attempts
    expect(await prisma.scanAttempt.count({ where: { result: 'invalid' } })).toBe(3);
    expect(await prisma.scanAttempt.count({ where: { result: 'expired' } })).toBe(1);
    expect(await prisma.scanAttempt.count({ where: { result: 'revoked' } })).toBe(1);

    // Extra check: Ed25519 token with wrong typ signed by real private key is also rejected
    const fakePayloadB64 = Buffer.from(
      JSON.stringify({ v: 1, typ: 'other', passId, ver: 1 }),
      'utf8'
    ).toString('base64url');
    const fakeSig = crypto
      .sign(null, Buffer.from(fakePayloadB64, 'utf8'), env.PASS_PRIVATE_KEY)
      .toString('base64url');
    expect(
      (
        await request(app)
          .post('/api/checkins')
          .set('Cookie', admin)
          .send({ token: `${fakePayloadB64}.${fakeSig}`, gate: 'Main Gate' })
      ).status
    ).toBe(400);

    // Ensure valid v2 token passes when reactivated
    await prisma.pass.update({ where: { id: passId }, data: { status: 'active', version: 2 } });
    const v2Token = signPassToken({ passId, ver: 2 }, env.PASS_PRIVATE_KEY);
    expect(
      (
        await request(app)
          .post('/api/checkins')
          .set('Cookie', admin)
          .send({ token: v2Token, gate: 'Main Gate' })
      ).status
    ).toBe(200);
  });

  it('enforces invitation ownership (404), role checks, one active per host, rotated & expired links, double response, and revoke revoking pass', async () => {
    const club1 = await login(app, 'club1@fest.test');
    const club2 = await login(app, 'club2@fest.test');
    const student2 = await login(app, 'student2@fest.test');
    const vendor1 = await login(app, 'vendor1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    // Role checks: student & vendor cannot invite or list invitations
    for (const c of [student2, vendor1]) {
      expect(
        (
          await request(app)
            .post('/api/invitations')
            .set('Cookie', c)
            .send({ name: 'X', email: 'x@example.com', kind: 'guest' })
        ).status
      ).toBe(403);
      expect((await request(app).get('/api/invitations').set('Cookie', c)).status).toBe(403);
    }
    // Non-student cannot call /api/me/pass
    expect((await request(app).get('/api/me/pass').set('Cookie', club1)).status).toBe(403);

    // Club1 invites guest
    const invRes = await request(app)
      .post('/api/invitations')
      .set('Cookie', club1)
      .send({ name: 'Maya Singer', email: 'maya@example.com', kind: 'performer' });
    expect(invRes.status).toBe(201);
    const invId = invRes.body.data.invitation.id as string;
    const token1 = invRes.body.data.linkToken as string;

    // Duplicate active invitation for same guest & same host -> 409
    const dupInv = await request(app)
      .post('/api/invitations')
      .set('Cookie', club1)
      .send({ name: 'Maya Singer', email: 'maya@example.com', kind: 'performer' });
    expect(dupInv.status).toBe(409);

    // Club2 cannot see, resend, edit itinerary, or revoke Club1's invitation (404)
    const club2List = await request(app).get('/api/invitations').set('Cookie', club2);
    expect(club2List.body.data.invitations).toHaveLength(0);
    expect(
      (await request(app).post(`/api/invitations/${invId}/resend`).set('Cookie', club2).send({}))
        .status
    ).toBe(404);
    expect(
      (
        await request(app)
          .put(`/api/invitations/${invId}/itinerary`)
          .set('Cookie', club2)
          .send({ items: [] })
      ).status
    ).toBe(404);
    expect(
      (await request(app).post(`/api/invitations/${invId}/revoke`).set('Cookie', club2).send({}))
        .status
    ).toBe(404);

    // Resend rotates link token: old token1 returns 404, new token2 works
    const resendRes = await request(app)
      .post(`/api/invitations/${invId}/resend`)
      .set('Cookie', club1)
      .send({});
    expect(resendRes.status).toBe(200);
    const token2 = resendRes.body.data.linkToken as string;
    expect(token2).not.toBe(token1);

    expect((await request(app).get(`/api/guest/${token1}`)).status).toBe(404);
    expect((await request(app).get(`/api/guest/${token2}`)).status).toBe(200);

    // Expired link rejected (409)
    await prisma.guestInvitation.update({
      where: { id: invId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    expect((await request(app).get(`/api/guest/${token2}`)).status).toBe(409);
    expect(
      (await request(app).post(`/api/guest/${token2}/respond`).send({ decision: 'accept' })).status
    ).toBe(409);

    // Restore expiry -> accept issues pass; double response fails (409)
    await prisma.guestInvitation.update({
      where: { id: invId },
      data: { expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
    });
    const acceptRes = await request(app)
      .post(`/api/guest/${token2}/respond`)
      .send({ decision: 'accept' });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.invitation.pass.token).toBeTruthy();
    const guestPassToken = acceptRes.body.data.invitation.pass.token as string;

    const doubleRes = await request(app)
      .post(`/api/guest/${token2}/respond`)
      .send({ decision: 'decline' });
    expect(doubleRes.status).toBe(409);

    // Revoking invitation ALSO revokes the issued pass -> gate scan returns 403 PASS_REVOKED
    const revokeRes = await request(app)
      .post(`/api/invitations/${invId}/revoke`)
      .set('Cookie', club1)
      .send({});
    expect(revokeRes.status).toBe(200);

    const scanRevoked = await request(app)
      .post('/api/checkins')
      .set('Cookie', admin)
      .send({ token: guestPassToken, gate: 'Main Gate' });
    expect(scanRevoked.status).toBe(403);
    expect(scanRevoked.body.error.code).toBe('PASS_REVOKED');
  });

  it('aggregates Admin Dashboard accurately (footfall per day split student/guest, net sales matching ledger) and seeds Slice 3 idempotently', async () => {
    const env = getTestEnv();
    await seedSlice2Activity(prisma, {
      paySecret: env.PAY_SECRET,
      receiptSecret: env.RECEIPT_SECRET,
    });
    const firstS3 = await seedSlice3Activity(prisma, {
      passPrivateKey: env.PASS_PRIVATE_KEY,
      passPublicKey: env.PASS_PUBLIC_KEY,
    });
    expect(firstS3).toEqual({ seededGuests: true, seededCheckins: true });

    // Second run skips cleanly
    const secondS3 = await seedSlice3Activity(prisma, {
      passPrivateKey: env.PASS_PRIVATE_KEY,
      passPublicKey: env.PASS_PUBLIC_KEY,
    });
    expect(secondS3).toEqual({ seededGuests: false, seededCheckins: false });

    const student1 = await login(app, 'student1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    // RBAC on dashboard
    expect((await request(app).get('/api/admin/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/admin/dashboard').set('Cookie', student1)).status).toBe(403);

    const todayStr = getIstDateString();
    const dashRes = await request(app)
      .get(`/api/admin/dashboard?day=${todayStr}`)
      .set('Cookie', admin);
    expect(dashRes.status).toBe(200);

    const dash = dashRes.body.data.dashboard;

    // Footfall today: student1 (1 student) + Neha + Prof. Dev (2 guests) = 3 total
    expect(dash.counts.footfallTotal).toBe(3);
    expect(dash.counts.footfallStudents).toBe(1);
    expect(dash.counts.footfallGuests).toBe(2);

    // Verify net sales matches direct SQL sum of payments - reversals from ledger_transactions
    const ledgerNet = await prisma.$queryRaw<Array<{ net: bigint }>>`
      SELECT COALESCE(
        SUM(CASE WHEN type = 'payment' THEN amount WHEN type = 'reversal' THEN -amount ELSE 0 END),
        0
      ) AS net
      FROM ledger_transactions
      WHERE type IN ('payment', 'reversal')
    `;
    expect(dash.counts.netSalesPaise).toBe(Number(ledgerNet[0]!.net));
    expect(dash.counts.pendingBookings).toBe(3);
    expect(dash.counts.pendingAccounts).toBe(1);
    expect(dash.hourly).toHaveLength(24);
    expect(dash.recentActivity.length).toBeGreaterThan(0);

    // Check previous day footfall (day - 1 had 2 students + 2 guests = 4)
    const yesterdayStr = getIstDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));
    const yestDash = await request(app)
      .get(`/api/admin/dashboard?day=${yesterdayStr}`)
      .set('Cookie', admin);
    expect(yestDash.status).toBe(200);
    expect(yestDash.body.data.dashboard.counts.footfallTotal).toBe(4);
    expect(yestDash.body.data.dashboard.counts.footfallStudents).toBe(2);
    expect(yestDash.body.data.dashboard.counts.footfallGuests).toBe(2);
  });
});
