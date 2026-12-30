import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { PROOF_SCENARIOS, type ProofRunItem, type ProofScenario } from '@fest/shared';
import { createPrismaClient } from '../../src/db/prisma.js';
import { SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import { ALL_TABLES_FOR_TRUNCATE } from '../../prisma/seed-lib.js';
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

async function snapshotAllTableCounts(prisma: PrismaClient): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ALL_TABLES_FOR_TRUNCATE) {
    const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `SELECT COUNT(*) AS cnt FROM "${table}"`
    );
    out[table] = Number(rows[0]!.cnt);
  }
  return out;
}

async function pollUntilComplete(
  app: Express,
  adminCookie: string,
  runId: string,
  timeoutMs = 25_000
): Promise<ProofRunItem> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app).get(`/api/admin/proof/runs/${runId}`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    const run = res.body.data.run as ProofRunItem;
    if (run.status !== 'running') return run;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Proof run ${runId} did not finish within ${timeoutMs}ms`);
}

describe('Final Slice Part B: Proof Lab (prooflab sandbox, 50 attempts each)', () => {
  let mainPrisma: PrismaClient;
  let proofPrisma: PrismaClient;
  let app: Express;

  beforeAll(() => {
    const proofUrl = process.env.PROOF_DATABASE_URL;
    if (!proofUrl) {
      throw new Error('PROOF_DATABASE_URL must be configured to test Proof Lab');
    }
    mainPrisma = createTestPrisma();
    proofPrisma = createPrismaClient(proofUrl, 30);
    app = createTestApp(mainPrisma, {
      proofPrisma,
      envOverrides: {
        PROOF_DATABASE_URL: proofUrl,
        PROOF_LAB_ENABLED: 'true',
        DB_POOL_SIZE: '30',
      },
    });
  });

  beforeEach(async () => {
    await resetAndSeedTestDb(mainPrisma);
    // Clear previous proof_runs in sandbox for deterministic test assertions
    await proofPrisma.$executeRawUnsafe(`TRUNCATE TABLE "proof_runs" RESTART IDENTITY CASCADE`);
  });

  afterAll(async () => {
    await proofPrisma.$disconnect();
    await mainPrisma.$disconnect();
  });

  it('enforces RBAC (401 anonymous, 403 non-admin), same-DB refusal, and PROOF_LAB_ENABLED=false', async () => {
    const student = await login(app, 'student1@fest.test');
    const club = await login(app, 'club1@fest.test');
    const vendor = await login(app, 'vendor1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    // Anonymous -> 401
    expect((await request(app).get('/api/admin/proof/runs')).status).toBe(401);
    expect(
      (await request(app).post('/api/admin/proof/runs').send({ scenario: 'room_race' })).status
    ).toBe(401);

    // Non-admin -> 403
    for (const c of [student, club, vendor]) {
      expect((await request(app).get('/api/admin/proof/runs').set('Cookie', c)).status).toBe(403);
      expect(
        (
          await request(app)
            .post('/api/admin/proof/runs')
            .set('Cookie', c)
            .send({ scenario: 'room_race', attempts: 10 })
        ).status
      ).toBe(403);
    }

    // Same-DB refusal
    const sameDbApp = createTestApp(mainPrisma, {
      proofPrisma: mainPrisma,
      envOverrides: {
        PROOF_DATABASE_URL: process.env.TEST_DATABASE_URL!,
        PROOF_LAB_ENABLED: 'true',
      },
    });
    const sameDbRes = await request(sameDbApp)
      .post('/api/admin/proof/runs')
      .set('Cookie', admin)
      .send({ scenario: 'room_race', attempts: 5 });
    expect(sameDbRes.status).toBe(409);
    expect(sameDbRes.body.error.code).toBe('PROOF_SANDBOX_MISCONFIGURED');

    // PROOF_LAB_ENABLED=false -> 503
    const disabledApp = createTestApp(mainPrisma, {
      proofPrisma,
      envOverrides: {
        PROOF_DATABASE_URL: process.env.PROOF_DATABASE_URL!,
        PROOF_LAB_ENABLED: 'false',
      },
    });
    const disabledRes = await request(disabledApp)
      .post('/api/admin/proof/runs')
      .set('Cookie', admin)
      .send({ scenario: 'room_race', attempts: 5 });
    expect(disabledRes.status).toBe(503);
    expect(disabledRes.body.error.code).toBe('PROOF_LAB_DISABLED');
  });

  it('passes all 5 scenarios with 50 concurrent attempts and leaves main database row counts 100% identical', async () => {
    const admin = await login(app, 'admin@fest.test');

    // Snapshot EVERY table in main DB (fest_test) BEFORE running all 5 scenarios
    const beforeCounts = await snapshotAllTableCounts(mainPrisma);

    for (const scenario of PROOF_SCENARIOS as readonly ProofScenario[]) {
      const startRes = await request(app)
        .post('/api/admin/proof/runs')
        .set('Cookie', admin)
        .send({ scenario, attempts: 50 });
      expect(startRes.status, `start ${scenario}`).toBe(202);
      const runId = startRes.body.data.runId as string;

      const completed = await pollUntilComplete(app, admin, runId);
      expect(completed.status, `scenario=${scenario}`).toBe('passed');
      expect(completed.results).toBeTruthy();

      const report = completed.results!;
      expect(report.verdict, `verdict ${scenario}`).toBe('passed');
      expect(report.total).toBe(50);
      expect(report.unexpectedErrors).toBe(0);
      expect(report.integrityChecks.every((c) => c.passed)).toBe(true);
      expect(report.tiles).toHaveLength(50);

      if (scenario === 'idempotency_replay') {
        expect(report.successful).toBe(1);
        expect(report.replayed).toBe(49);
        expect(report.rejected).toBe(0);
      } else {
        expect(report.successful).toBe(1);
        expect(report.replayed).toBe(0);
        expect(report.rejected).toBe(49);
      }
    }

    // Recent runs list in prooflab has all 5 runs; main DB proof_runs has 0
    const listRes = await request(app).get('/api/admin/proof/runs').set('Cookie', admin);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.runs).toHaveLength(5);

    const afterCounts = await snapshotAllTableCounts(mainPrisma);
    expect(afterCounts).toEqual(beforeCounts);
    expect(afterCounts.proof_runs).toBe(0);
  }, 90_000);
});
