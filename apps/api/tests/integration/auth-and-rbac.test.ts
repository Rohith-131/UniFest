import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS, PERMISSIONS, ROLE_PERMISSIONS, type RoleName } from '@fest/shared';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import {
  createTestApp,
  createTestPrisma,
  resetAndSeedTestDb,
  TEST_SEED_PASSWORD,
} from '../helpers/test-db.js';

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error('Expected session cookie to be set');
  return found.split(';')[0]!;
}

async function loginAs(app: Express, email: string, password = TEST_SEED_PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res;
}

describe('authentication, sessions, origin checks, and RBAC (fest_test)', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(() => {
    prisma = createTestPrisma();
    app = createTestApp(prisma, { enableTestPermissionRoutes: true });
  });

  beforeEach(async () => {
    await resetAndSeedTestDb(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('supports login, /api/auth/me, and logout for all four roles without leaking passwordHash', async () => {
    const accounts: Array<{ email: string; role: RoleName }> = [
      { email: 'student2@fest.test', role: 'student' },
      { email: 'club1@fest.test', role: 'club' },
      { email: 'vendor1@fest.test', role: 'vendor' },
      { email: 'admin@fest.test', role: 'admin' },
    ];

    for (const acc of accounts) {
      const loginRes = await loginAs(app, acc.email);
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.role).toBe(acc.role);
      expect(loginRes.body.data.user.passwordHash).toBeUndefined();
      expect(loginRes.body.data.user.password_hash).toBeUndefined();

      const cookie = extractCookie(loginRes.headers['set-cookie']);

      const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.user.email).toBe(acc.email);
      expect(meRes.body.data.user.role).toBe(acc.role);
      expect(meRes.body.data.user.permissions).toEqual([...ROLE_PERMISSIONS[acc.role]].sort());

      const logoutRes = await request(app).post('/api/auth/logout').set('Cookie', cookie);
      expect(logoutRes.status).toBe(200);

      // Deleted session must immediately fail /me
      const afterLogout = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(afterLogout.status).toBe(401);
    }
  });

  it('blocks pending vendor with 403 only after correct password and gives identical 401 for wrong email or wrong password', async () => {
    const wrongEmail = await loginAs(app, 'nobody@fest.test', TEST_SEED_PASSWORD);
    const wrongPass = await loginAs(app, 'student1@fest.test', 'WrongPassword999');
    const pendingWrongPass = await loginAs(app, 'vendor3@fest.test', 'WrongPassword999');

    expect(wrongEmail.status).toBe(401);
    expect(wrongPass.status).toBe(401);
    expect(pendingWrongPass.status).toBe(401);
    expect(wrongEmail.body.error).toEqual(wrongPass.body.error);
    expect(pendingWrongPass.body.error).toEqual(wrongPass.body.error);

    // Correct password on pending vendor -> 403 ACCOUNT_PENDING and NO cookie
    const pendingRightPass = await loginAs(app, 'vendor3@fest.test', TEST_SEED_PASSWORD);
    expect(pendingRightPass.status).toBe(403);
    expect(pendingRightPass.body.error.code).toBe('ACCOUNT_PENDING');
    expect(pendingRightPass.headers['set-cookie']).toBeUndefined();
  });

  it('forbids self-registering admin and registers student (active + wallet) and club/vendor (pending) atomically', async () => {
    const adminReg = await request(app).post('/api/auth/register').send({
      role: 'admin',
      name: 'Rogue Admin',
      email: 'rogue@fest.test',
      password: 'VeryLongPassword123',
    });
    expect(adminReg.status).toBe(400);

    const studentReg = await request(app).post('/api/auth/register').send({
      role: 'student',
      name: 'New Student',
      email: 'newstudent@fest.test',
      password: 'VeryLongPassword123',
    });
    expect(studentReg.status).toBe(201);
    expect(studentReg.body.data.pendingApproval).toBe(false);
    expect(studentReg.body.data.user.status).toBe('active');
    const studentWallet = await prisma.wallet.findUnique({
      where: { ownerUserId: studentReg.body.data.user.id },
    });
    expect(studentWallet?.kind).toBe('user');

    const vendorReg = await request(app).post('/api/auth/register').send({
      role: 'vendor',
      name: 'New Vendor',
      email: 'newvendor@fest.test',
      password: 'VeryLongPassword123',
      stallName: 'Taco Stand',
      location: 'South Lawn',
    });
    expect(vendorReg.status).toBe(201);
    expect(vendorReg.body.data.pendingApproval).toBe(true);
    expect(vendorReg.body.data.user.status).toBe('pending');
    expect(vendorReg.headers['set-cookie']).toBeUndefined();
    const vendorWallet = await prisma.wallet.findUnique({
      where: { ownerUserId: vendorReg.body.data.user.id },
    });
    expect(vendorWallet?.kind).toBe('vendor');
  });

  it('rejects expired sessions', async () => {
    const loginRes = await loginAs(app, 'student2@fest.test');
    const cookie = extractCookie(loginRes.headers['set-cookie']);
    const rawToken = cookie.split('=')[1]!;
    const tokenHash = hashSessionToken(rawToken);

    await prisma.session.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(401);
  });

  it('freezes a user, immediately terminates active sessions, blocks re-login, and writes audit log', async () => {
    const studentLogin = await loginAs(app, 'student2@fest.test');
    const studentCookie = extractCookie(studentLogin.headers['set-cookie']);
    const studentId = studentLogin.body.data.user.id as string;

    const adminLogin = await loginAs(app, 'admin@fest.test');
    const adminCookie = extractCookie(adminLogin.headers['set-cookie']);
    const adminId = adminLogin.body.data.user.id as string;

    // Self-freeze must be rejected
    const selfFreeze = await request(app)
      .patch(`/api/admin/users/${adminId}/status`)
      .set('Cookie', adminCookie)
      .send({ action: 'freeze', reason: 'Self freeze attempt' });
    expect(selfFreeze.status).toBe(400);

    // Freeze student2
    const freezeRes = await request(app)
      .patch(`/api/admin/users/${studentId}/status`)
      .set('Cookie', adminCookie)
      .send({ action: 'freeze', reason: 'Code of conduct review' });
    expect(freezeRes.status).toBe(200);
    expect(freezeRes.body.data.user.status).toBe('frozen');

    // Existing session is immediately rejected
    const studentMeAfterFreeze = await request(app)
      .get('/api/auth/me')
      .set('Cookie', studentCookie);
    expect(studentMeAfterFreeze.status).toBe(401);

    // Re-login reports 403 ACCOUNT_FROZEN
    const reLogin = await loginAs(app, 'student2@fest.test');
    expect(reLogin.status).toBe(403);
    expect(reLogin.body.error.code).toBe('ACCOUNT_FROZEN');

    // Audit log recorded
    const auditRow = await prisma.auditLog.findFirst({
      where: { entityId: studentId, action: 'user.freeze' },
    });
    expect(auditRow).toBeTruthy();
    expect(auditRow?.actorId).toBe(adminId);
  });

  it('rejects foreign Origin header on state-changing requests with 403', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'student1@fest.test', password: TEST_SEED_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('rate limits repeated failed login attempts with 429', async () => {
    const tightApp = createTestApp(prisma, { loginRateLimitMax: 3 });
    for (let i = 0; i < 3; i += 1) {
      const res = await request(tightApp)
        .post('/api/auth/login')
        .send({ email: 'student1@fest.test', password: 'WrongPassword123' });
      expect(res.status).toBe(401);
    }
    const blocked = await request(tightApp)
      .post('/api/auth/login')
      .send({ email: 'student1@fest.test', password: 'WrongPassword123' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('enforces RBAC for every role against every admin endpoint (401 anonymous, 403 wrong role, 200 admin)', async () => {
    const pendingVendor = await prisma.user.findUniqueOrThrow({
      where: { email: 'vendor3@fest.test' },
    });

    const studentCookie = extractCookie((await loginAs(app, 'student2@fest.test')).headers['set-cookie']);
    const clubCookie = extractCookie((await loginAs(app, 'club1@fest.test')).headers['set-cookie']);
    const vendorCookie = extractCookie((await loginAs(app, 'vendor1@fest.test')).headers['set-cookie']);
    const adminCookie = extractCookie((await loginAs(app, 'admin@fest.test')).headers['set-cookie']);

    const nonAdminCookies = [studentCookie, clubCookie, vendorCookie];

    // 1. GET /api/admin/users
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
    for (const c of nonAdminCookies) {
      expect((await request(app).get('/api/admin/users').set('Cookie', c)).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/users').set('Cookie', adminCookie)).status).toBe(200);

    // 2. PATCH /api/admin/users/:id/status
    const statusPath = `/api/admin/users/${pendingVendor.id}/status`;
    const statusBody = { action: 'approve', reason: 'Verified stall paperwork' };
    expect((await request(app).patch(statusPath).send(statusBody)).status).toBe(401);
    for (const c of nonAdminCookies) {
      expect((await request(app).patch(statusPath).set('Cookie', c).send(statusBody)).status).toBe(403);
    }
    expect((await request(app).patch(statusPath).set('Cookie', adminCookie).send(statusBody)).status).toBe(200);

    // 3. PUT /api/admin/users/:id/permissions/gate
    const gatePath = `/api/admin/users/${pendingVendor.id}/permissions/gate`;
    const gateBody = { enabled: true };
    expect((await request(app).put(gatePath).send(gateBody)).status).toBe(401);
    for (const c of nonAdminCookies) {
      expect((await request(app).put(gatePath).set('Cookie', c).send(gateBody)).status).toBe(403);
    }
    expect((await request(app).put(gatePath).set('Cookie', adminCookie).send(gateBody)).status).toBe(200);
  });

  it('enforces requirePermission middleware for every permission code via test-only routes (and hides them in production)', async () => {
    const roleCookies: Record<RoleName, string> = {
      student: extractCookie((await loginAs(app, 'student2@fest.test')).headers['set-cookie']),
      club: extractCookie((await loginAs(app, 'club1@fest.test')).headers['set-cookie']),
      vendor: extractCookie((await loginAs(app, 'vendor1@fest.test')).headers['set-cookie']),
      admin: extractCookie((await loginAs(app, 'admin@fest.test')).headers['set-cookie']),
    };

    for (const perm of ALL_PERMISSIONS) {
      const route = `/api/__test/permissions/${perm.replace(':', '/')}`;
      // Anonymous -> 401
      expect((await request(app).get(route)).status).toBe(401);

      for (const role of Object.keys(roleCookies) as RoleName[]) {
        const expectedStatus = ROLE_PERMISSIONS[role].includes(perm) ? 200 : 403;
        const res = await request(app).get(route).set('Cookie', roleCookies[role]);
        expect(res.status, `role=${role} perm=${perm}`).toBe(expectedStatus);
      }
    }

    // student1 has explicit checkin:scan grant
    const student1Cookie = extractCookie((await loginAs(app, 'student1@fest.test')).headers['set-cookie']);
    const gateGranted = await request(app)
      .get(`/api/__test/permissions/${PERMISSIONS.CHECKIN_SCAN.replace(':', '/')}`)
      .set('Cookie', student1Cookie);
    expect(gateGranted.status).toBe(200);

    // Production app must NEVER expose test-only routes even if flag is passed
    const prodApp = createTestApp(prisma, {
      envOverrides: { NODE_ENV: 'production' },
      enableTestPermissionRoutes: true,
    });
    const prodCheck = await request(prodApp)
      .get(`/api/__test/permissions/${PERMISSIONS.USER_MANAGE.replace(':', '/')}`)
      .set('Cookie', roleCookies.admin);
    expect(prodCheck.status).toBe(404);
  });
});
