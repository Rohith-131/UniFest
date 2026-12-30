import crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
  type AuthUser,
  type CreateProofRunInput,
  type ProofIntegrityCheck,
  type ProofRunItem,
  type ProofRunReport,
  type ProofScenario,
  type ProofTileOutcome,
  type RoleName,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { AppError, isPrismaUniqueError } from '../../lib/errors.js';
import { generateShortCode } from '../../lib/tokens.js';
import { buildAuthUser } from '../../middleware/auth.js';
import { AUTH_USER_INCLUDE } from '../auth/queries.js';
import { createBookingService } from '../bookings/service.js';
import { createWalletService } from '../wallet/service.js';
import { createPaymentService } from '../payments/service.js';
import { createGuestService } from '../guests/service.js';
import { createCheckinService } from '../checkins/service.js';
import {
  expireStaleProofRuns,
  findProofRunById,
  listRecentProofRuns,
  truncateSandboxTables,
} from './queries.js';

const silentEvents: EventPublisher = {
  emit: () => {},
};

// One precomputed inert placeholder hash (sandbox users are invoked through services, never HTTP login)
const SANDBOX_PRECOMPUTED_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c2FuZGJveHByb29mbGFiMTI$7pX2oT9y9c1r8hJ6n8L3w2Q5v0M4k9B1x2C3v4N5m6Q';

const ROLE_IDS: Record<RoleName, number> = {
  student: 1,
  club: 2,
  vendor: 3,
  admin: 4,
};

export interface ProofLabConfig {
  enabled: boolean;
  databaseUrl: string;
  proofDatabaseUrl: string;
  poolSize: number;
  paySecret: string;
  receiptSecret: string;
  passPrivateKey: string;
  passPublicKey: string;
  festStartDate?: string;
  festEndDate?: string;
}

export function isSameDatabaseTarget(urlA: string, urlB: string): boolean {
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    const hostA = a.hostname.toLowerCase().replace(/-pooler\./, '.');
    const hostB = b.hostname.toLowerCase().replace(/-pooler\./, '.');
    const portA = a.port || '5432';
    const portB = b.port || '5432';
    const dbA = a.pathname.replace(/^\//, '').toLowerCase();
    const dbB = b.pathname.replace(/^\//, '').toLowerCase();
    return hostA === hostB && portA === portB && dbA === dbB;
  } catch {
    return urlA.trim() === urlB.trim();
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]!);
}

function mapProofRun(row: {
  id: string;
  scenario: string;
  startedBy: string;
  params: Prisma.JsonValue;
  results: Prisma.JsonValue | null;
  status: string;
  createdAt: Date;
}): ProofRunItem {
  const params = (row.params ?? {}) as { attempts?: number };
  const rawResults = row.results as (ProofRunReport & { errorMessage?: string }) | null;
  const hasFullReport = rawResults && typeof rawResults.verdict === 'string';

  return {
    id: row.id,
    scenario: row.scenario as ProofScenario,
    startedBy: row.startedBy,
    attempts: typeof params.attempts === 'number' ? params.attempts : 50,
    status: row.status as ProofRunItem['status'],
    results: hasFullReport ? (rawResults as ProofRunReport) : null,
    errorMessage: !hasFullReport && rawResults?.errorMessage ? rawResults.errorMessage : null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function seedSandboxBase(proofPrisma: PrismaClient) {
  await proofPrisma.role.createMany({
    data: ROLES.map((name) => ({ id: ROLE_IDS[name], name })),
  });
  await proofPrisma.permission.createMany({
    data: ALL_PERMISSIONS.map((code, idx) => ({ id: idx + 1, code })),
  });
  const permIdByCode = new Map(ALL_PERMISSIONS.map((code, idx) => [code, idx + 1]));
  const rpRows: Array<{ roleId: number; permissionId: number }> = [];
  for (const roleName of ROLES) {
    for (const code of ROLE_PERMISSIONS[roleName]) {
      rpRows.push({ roleId: ROLE_IDS[roleName], permissionId: permIdByCode.get(code)! });
    }
  }
  await proofPrisma.rolePermission.createMany({ data: rpRows });
  await proofPrisma.wallet.create({
    data: { kind: 'system', ownerUserId: null, balance: 0n },
  });

  const adminRow = await proofPrisma.user.create({
    data: {
      email: 'admin@proof.test',
      name: 'Sandbox Admin',
      passwordHash: SANDBOX_PRECOMPUTED_HASH,
      roleId: ROLE_IDS.admin,
      status: 'active',
    },
    include: AUTH_USER_INCLUDE,
  });

  const clubUserRow = await proofPrisma.user.create({
    data: {
      email: 'club@proof.test',
      name: 'Sandbox Club Lead',
      passwordHash: SANDBOX_PRECOMPUTED_HASH,
      roleId: ROLE_IDS.club,
      status: 'active',
      club: { create: { name: 'Sandbox Club' } },
    },
    include: AUTH_USER_INCLUDE,
  });

  const vendor1Row = await proofPrisma.user.create({
    data: {
      email: 'vendor1@proof.test',
      name: 'Sandbox Vendor 1',
      passwordHash: SANDBOX_PRECOMPUTED_HASH,
      roleId: ROLE_IDS.vendor,
      status: 'active',
      vendor: { create: { stallName: 'Sandbox Chai Stall', location: 'Courtyard A1' } },
      wallet: { create: { kind: 'vendor', balance: 0n } },
    },
    include: AUTH_USER_INCLUDE,
  });

  const vendor2Row = await proofPrisma.user.create({
    data: {
      email: 'vendor2@proof.test',
      name: 'Sandbox Vendor 2',
      passwordHash: SANDBOX_PRECOMPUTED_HASH,
      roleId: ROLE_IDS.vendor,
      status: 'active',
      vendor: { create: { stallName: 'Sandbox Coffee Cart', location: 'Plaza B2' } },
      wallet: { create: { kind: 'vendor', balance: 0n } },
    },
    include: AUTH_USER_INCLUDE,
  });

  const venue = await proofPrisma.venue.create({
    data: {
      name: 'Sandbox Main Auditorium',
      building: 'Central Block',
      capacity: 500,
      facilities: ['stage', 'sound_system', 'projector', 'ac'],
      active: true,
    },
  });

  return {
    admin: buildAuthUser(adminRow),
    club: buildAuthUser(clubUserRow),
    vendor1: buildAuthUser(vendor1Row),
    vendor2: buildAuthUser(vendor2Row),
    vendor1Id: vendor1Row.vendor!.id,
    vendor2Id: vendor2Row.vendor!.id,
    venue,
  };
}

async function createSandboxStudents(
  proofPrisma: PrismaClient,
  count: number
): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  for (let i = 0; i < count; i += 1) {
    const u = await proofPrisma.user.create({
      data: {
        email: `student_${i + 1}@proof.test`,
        name: `Sandbox Student ${i + 1}`,
        passwordHash: SANDBOX_PRECOMPUTED_HASH,
        roleId: ROLE_IDS.student,
        status: 'active',
        wallet: { create: { kind: 'user', balance: 0n } },
      },
      include: AUTH_USER_INCLUDE,
    });
    users.push(buildAuthUser(u));
  }
  return users;
}

async function runCoreIntegrityQueries(proofPrisma: PrismaClient): Promise<ProofIntegrityCheck[]> {
  const [unbalanced, mismatchedWallets, negativeWallets, overlappingApproved] = await Promise.all([
    proofPrisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt FROM (
        SELECT lt.id
        FROM ledger_transactions lt
        LEFT JOIN ledger_entries le ON le.transaction_id = lt.id
        GROUP BY lt.id
        HAVING COALESCE(SUM(le.amount), 0) <> 0 OR COUNT(le.id) < 2
      ) t
    `,
    proofPrisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt FROM (
        SELECT w.id
        FROM wallets w
        LEFT JOIN ledger_entries le ON le.wallet_id = w.id
        GROUP BY w.id, w.balance
        HAVING w.balance <> COALESCE(SUM(le.amount), 0)
      ) t
    `,
    proofPrisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt FROM wallets
      WHERE kind IN ('user', 'vendor') AND balance < 0
    `,
    proofPrisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt
      FROM bookings a
      JOIN bookings b
        ON a.venue_id = b.venue_id
       AND a.id < b.id
       AND a.status = 'approved'
       AND b.status = 'approved'
       AND tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(b.starts_at, b.ends_at, '[)')
    `,
  ]);

  const unb = Number(unbalanced[0]!.cnt);
  const mis = Number(mismatchedWallets[0]!.cnt);
  const neg = Number(negativeWallets[0]!.cnt);
  const ovl = Number(overlappingApproved[0]!.cnt);

  return [
    {
      name: 'All ledger transactions sum to zero',
      expected: '0 unbalanced',
      actual: `${unb} unbalanced`,
      passed: unb === 0,
    },
    {
      name: 'Every wallet balance matches ledger sum',
      expected: '0 mismatches',
      actual: `${mis} mismatches`,
      passed: mis === 0,
    },
    {
      name: 'No negative student or vendor wallet',
      expected: '0 negative wallets',
      actual: `${neg} negative wallets`,
      passed: neg === 0,
    },
    {
      name: 'No overlapping approved bookings',
      expected: '0 overlaps',
      actual: `${ovl} overlaps`,
      passed: ovl === 0,
    },
  ];
}

export function createProofLabService(
  proofPrisma: PrismaClient | null,
  config: ProofLabConfig
) {
  function assertReady(): PrismaClient {
    if (!config.enabled) {
      throw new AppError(503, 'PROOF_LAB_DISABLED', 'Proof Lab is disabled in this environment');
    }
    if (isSameDatabaseTarget(config.databaseUrl, config.proofDatabaseUrl)) {
      throw new AppError(
        409,
        'PROOF_SANDBOX_MISCONFIGURED',
        'PROOF_DATABASE_URL points to the same database as DATABASE_URL; refusing to run Proof Lab'
      );
    }
    if (!proofPrisma) {
      throw new AppError(
        503,
        'PROOF_SANDBOX_UNAVAILABLE',
        'Proof Lab sandbox client is not initialized'
      );
    }
    return proofPrisma;
  }

  async function executeScenario(
    sandbox: PrismaClient,
    scenario: ProofScenario,
    attempts: number
  ): Promise<ProofRunReport> {
    await truncateSandboxTables(sandbox);
    const base = await seedSandboxBase(sandbox);

    const bookingService = createBookingService(sandbox, silentEvents);
    const walletService = createWalletService(sandbox, silentEvents, config.receiptSecret);
    const paymentService = createPaymentService(sandbox, silentEvents, {
      paySecret: config.paySecret,
      receiptSecret: config.receiptSecret,
    });
    const guestService = createGuestService(sandbox, silentEvents, {
      passPrivateKey: config.passPrivateKey,
      festStartDate: config.festStartDate,
      festEndDate: config.festEndDate,
    });
    const checkinService = createCheckinService(sandbox, silentEvents, {
      passPublicKey: config.passPublicKey,
    });

    const tiles: ProofTileOutcome[] = [];
    const rejectedByReason: Record<string, number> = {};
    let successful = 0;
    let replayed = 0;
    let rejected = 0;
    let unexpectedErrors = 0;
    let durationMs = 0;
    const scenarioChecks: ProofIntegrityCheck[] = [];

    const recordRejection = (code: string) => {
      rejected += 1;
      rejectedByReason[code] = (rejectedByReason[code] ?? 0) + 1;
    };

    const runTimed = async <T>(
      index: number,
      fn: () => Promise<T>
    ): Promise<{ index: number; latencyMs: number; value?: T; error?: unknown }> => {
      const t0 = performance.now();
      try {
        const value = await fn();
        return { index, latencyMs: Math.round(performance.now() - t0), value };
      } catch (error) {
        return { index, latencyMs: Math.round(performance.now() - t0), error };
      }
    };

    if (scenario === 'room_race') {
      const startUtc = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const endUtc = new Date(startUtc.getTime() + 2 * 60 * 60 * 1000);
      const bookingIds: string[] = [];
      for (let i = 0; i < attempts; i += 1) {
        const b = await bookingService.requestBooking(base.club, {
          venueId: base.venue.id,
          purpose: `Proof Race Booking #${i + 1}`,
          startsAt: startUtc.toISOString(),
          endsAt: endUtc.toISOString(),
          headcount: 100,
          requiredFacilities: ['stage'],
        });
        bookingIds.push(b.id);
      }

      const tStart = performance.now();
      const outcomes = await Promise.all(
        bookingIds.map((id, i) =>
          runTimed(i, () => bookingService.approveBooking(base.admin, id))
        )
      );
      durationMs = Math.round(performance.now() - tStart);

      for (const o of outcomes) {
        if (!o.error) {
          successful += 1;
          tiles.push({
            index: o.index,
            outcome: 'succeeded',
            code: 'APPROVED',
            message: 'Booking approved cleanly',
            latencyMs: o.latencyMs,
          });
        } else if (o.error instanceof AppError && o.error.code === 'BOOKING_CONFLICT') {
          recordRejection(o.error.code);
          tiles.push({
            index: o.index,
            outcome: 'rejected',
            code: o.error.code,
            message: o.error.message,
            latencyMs: o.latencyMs,
          });
        } else {
          unexpectedErrors += 1;
          tiles.push({
            index: o.index,
            outcome: 'error',
            code: o.error instanceof AppError ? o.error.code : 'UNEXPECTED_ERROR',
            message: o.error instanceof Error ? o.error.message : 'Unexpected error',
            latencyMs: o.latencyMs,
          });
        }
      }

      const approvedCount = await sandbox.booking.count({ where: { status: 'approved' } });
      scenarioChecks.push({
        name: 'Exactly 1 booking approved in DB',
        expected: '1 approved',
        actual: `${approvedCount} approved`,
        passed: approvedCount === 1,
      });
    } else if (scenario === 'many_payers_one_request') {
      const students = await createSandboxStudents(sandbox, attempts);
      for (const s of students) {
        const topup = await walletService.createTopup(s, { amount: 50000 });
        await walletService.confirmTopup(s, topup.id, { outcome: 'success' }, crypto.randomUUID());
      }
      const pr = await paymentService.createPaymentRequest(base.vendor1, {
        amount: 10000,
        note: 'Proof single request',
        createKey: crypto.randomUUID(),
      });

      const tStart = performance.now();
      const outcomes = await Promise.all(
        students.map((s, i) =>
          runTimed(i, () =>
            paymentService.authorisePayment(
              s,
              pr.paymentRequest.id,
              { token: pr.token, expectedAmount: 10000 },
              crypto.randomUUID()
            )
          )
        )
      );
      durationMs = Math.round(performance.now() - tStart);

      for (const o of outcomes) {
        if (!o.error) {
          successful += 1;
          tiles.push({
            index: o.index,
            outcome: 'succeeded',
            code: 'PAID',
            message: 'Authorised payment succeeded',
            latencyMs: o.latencyMs,
          });
        } else if (
          o.error instanceof AppError &&
          (o.error.code === 'PAYMENT_REQUEST_NOT_PENDING' || o.error.code === 'PAYMENT_CLAIM_FAILED')
        ) {
          recordRejection(o.error.code);
          tiles.push({
            index: o.index,
            outcome: 'rejected',
            code: o.error.code,
            message: o.error.message,
            latencyMs: o.latencyMs,
          });
        } else {
          unexpectedErrors += 1;
          tiles.push({
            index: o.index,
            outcome: 'error',
            code: o.error instanceof AppError ? o.error.code : 'UNEXPECTED_ERROR',
            message: o.error instanceof Error ? o.error.message : 'Unexpected error',
            latencyMs: o.latencyMs,
          });
        }
      }

      const payCount = await sandbox.ledgerTransaction.count({ where: { type: 'payment' } });
      const vendorWallet = await sandbox.wallet.findUniqueOrThrow({
        where: { ownerUserId: base.vendor1.id },
      });
      scenarioChecks.push(
        {
          name: 'Exactly 1 payment transaction recorded',
          expected: '1 payment',
          actual: `${payCount} payment(s)`,
          passed: payCount === 1,
        },
        {
          name: 'Vendor wallet credited exactly ₹100 (10000 paise)',
          expected: '10000 paise',
          actual: `${Number(vendorWallet.balance)} paise`,
          passed: vendorWallet.balance === 10000n,
        }
      );
    } else if (scenario === 'double_spend') {
      const [student] = await createSandboxStudents(sandbox, 1);
      const topup = await walletService.createTopup(student!, { amount: 10000 }); // ₹100
      await walletService.confirmTopup(
        student!,
        topup.id,
        { outcome: 'success' },
        crypto.randomUUID()
      );

      // Insert N pending ₹100 requests across both vendors
      const reqs: Array<{ id: string; shortCode: string }> = [];
      for (let i = 0; i < attempts; i += 1) {
        const pr = await sandbox.paymentRequest.create({
          data: {
            vendorId: i % 2 === 0 ? base.vendor1Id : base.vendor2Id,
            amount: 10000n,
            note: `Double spend attempt #${i + 1}`,
            createKey: crypto.randomUUID(),
            shortCode: generateShortCode(8),
            expiresAt: new Date(Date.now() + 120_000),
            status: 'pending',
          },
        });
        reqs.push({ id: pr.id, shortCode: pr.shortCode });
      }

      const tStart = performance.now();
      const outcomes = await Promise.all(
        reqs.map((r, i) =>
          runTimed(i, () =>
            paymentService.authorisePayment(
              student!,
              r.id,
              { shortCode: r.shortCode, expectedAmount: 10000 },
              crypto.randomUUID()
            )
          )
        )
      );
      durationMs = Math.round(performance.now() - tStart);

      for (const o of outcomes) {
        if (!o.error) {
          successful += 1;
          tiles.push({
            index: o.index,
            outcome: 'succeeded',
            code: 'PAID',
            message: 'Single ₹100 spend succeeded',
            latencyMs: o.latencyMs,
          });
        } else if (o.error instanceof AppError && o.error.code === 'INSUFFICIENT_BALANCE') {
          recordRejection(o.error.code);
          tiles.push({
            index: o.index,
            outcome: 'rejected',
            code: o.error.code,
            message: o.error.message,
            latencyMs: o.latencyMs,
          });
        } else {
          unexpectedErrors += 1;
          tiles.push({
            index: o.index,
            outcome: 'error',
            code: o.error instanceof AppError ? o.error.code : 'UNEXPECTED_ERROR',
            message: o.error instanceof Error ? o.error.message : 'Unexpected error',
            latencyMs: o.latencyMs,
          });
        }
      }

      const studentWallet = await sandbox.wallet.findUniqueOrThrow({
        where: { ownerUserId: student!.id },
      });
      const paidCount = await sandbox.paymentRequest.count({ where: { status: 'paid' } });
      const pendingCount = await sandbox.paymentRequest.count({ where: { status: 'pending' } });
      scenarioChecks.push(
        {
          name: 'Student final balance is exactly ₹0',
          expected: '0 paise',
          actual: `${Number(studentWallet.balance)} paise`,
          passed: studentWallet.balance === 0n,
        },
        {
          name: 'Exactly 1 request paid and N-1 rolled back to pending',
          expected: `1 paid, ${attempts - 1} pending`,
          actual: `${paidCount} paid, ${pendingCount} pending`,
          passed: paidCount === 1 && pendingCount === attempts - 1,
        }
      );
    } else if (scenario === 'idempotency_replay') {
      const [student] = await createSandboxStudents(sandbox, 1);
      const topup = await walletService.createTopup(student!, { amount: 50000 });
      await walletService.confirmTopup(
        student!,
        topup.id,
        { outcome: 'success' },
        crypto.randomUUID()
      );
      const pr = await paymentService.createPaymentRequest(base.vendor1, {
        amount: 7500,
        note: 'Idempotency stress test',
        createKey: crypto.randomUUID(),
      });
      const sharedIdemKey = crypto.randomUUID();

      const tStart = performance.now();
      const outcomes = await Promise.all(
        Array.from({ length: attempts }, (_, i) =>
          runTimed(i, () =>
            paymentService.authorisePayment(
              student!,
              pr.paymentRequest.id,
              { token: pr.token, expectedAmount: 7500 },
              sharedIdemKey
            )
          )
        )
      );
      durationMs = Math.round(performance.now() - tStart);

      const txIds = new Set<string>();
      const receiptTokens = new Set<string>();
      let firstWinnerAssigned = false;

      for (const o of outcomes) {
        if (!o.error && o.value) {
          txIds.add(o.value.transactionId);
          receiptTokens.add(o.value.receiptToken);
          if (!firstWinnerAssigned) {
            firstWinnerAssigned = true;
            successful += 1;
            tiles.push({
              index: o.index,
              outcome: 'succeeded',
              code: 'PAID_PRIMARY',
              message: `Created transaction ${o.value.transactionId.slice(0, 8)}`,
              latencyMs: o.latencyMs,
            });
          } else {
            replayed += 1;
            tiles.push({
              index: o.index,
              outcome: 'replayed',
              code: 'IDEMPOTENCY_REPLAY',
              message: `Returned identical receipt (${o.value.transactionId.slice(0, 8)})`,
              latencyMs: o.latencyMs,
            });
          }
        } else {
          unexpectedErrors += 1;
          tiles.push({
            index: o.index,
            outcome: 'error',
            code: o.error instanceof AppError ? o.error.code : 'UNEXPECTED_ERROR',
            message: o.error instanceof Error ? o.error.message : 'Unexpected error',
            latencyMs: o.latencyMs,
          });
        }
      }

      const payTxCount = await sandbox.ledgerTransaction.count({ where: { type: 'payment' } });
      scenarioChecks.push(
        {
          name: 'Exactly 1 payment ledger transaction created',
          expected: '1 transaction',
          actual: `${payTxCount} transaction(s)`,
          passed: payTxCount === 1,
        },
        {
          name: 'All responses returned identical receipt & transaction ID',
          expected: '1 unique receipt, 1 unique txnId',
          actual: `${receiptTokens.size} receipt(s), ${txIds.size} txnId(s)`,
          passed: receiptTokens.size === 1 && txIds.size === 1,
        }
      );
    } else if (scenario === 'gate_race') {
      const [student] = await createSandboxStudents(sandbox, 1);
      const pass = await guestService.getOrIssueStudentPass(student!);

      const tStart = performance.now();
      const outcomes = await Promise.all(
        Array.from({ length: attempts }, (_, i) =>
          runTimed(i, () =>
            checkinService.scanPass(base.admin, {
              token: pass.token!,
              gate: i % 2 === 0 ? 'Main Gate' : 'North Gate',
            })
          )
        )
      );
      durationMs = Math.round(performance.now() - tStart);

      for (const o of outcomes) {
        if (!o.error) {
          successful += 1;
          tiles.push({
            index: o.index,
            outcome: 'succeeded',
            code: 'ADMITTED',
            message: 'Admitted on first scan',
            latencyMs: o.latencyMs,
          });
        } else if (o.error instanceof AppError && o.error.code === 'CHECKIN_DUPLICATE') {
          recordRejection(o.error.code);
          tiles.push({
            index: o.index,
            outcome: 'rejected',
            code: o.error.code,
            message: o.error.message,
            latencyMs: o.latencyMs,
          });
        } else {
          unexpectedErrors += 1;
          tiles.push({
            index: o.index,
            outcome: 'error',
            code: o.error instanceof AppError ? o.error.code : 'UNEXPECTED_ERROR',
            message: o.error instanceof Error ? o.error.message : 'Unexpected error',
            latencyMs: o.latencyMs,
          });
        }
      }

      const checkinsCount = await sandbox.checkin.count();
      const admittedAttempts = await sandbox.scanAttempt.count({ where: { result: 'admitted' } });
      const dupAttempts = await sandbox.scanAttempt.count({ where: { result: 'duplicate' } });
      scenarioChecks.push(
        {
          name: 'Exactly 1 check-in row admitted for the day',
          expected: '1 check-in',
          actual: `${checkinsCount} check-in(s)`,
          passed: checkinsCount === 1,
        },
        {
          name: 'scan_attempts recorded 1 admitted and N-1 duplicate',
          expected: `1 admitted, ${attempts - 1} duplicate`,
          actual: `${admittedAttempts} admitted, ${dupAttempts} duplicate`,
          passed: admittedAttempts === 1 && dupAttempts === attempts - 1,
        }
      );
    }

    const coreChecks = await runCoreIntegrityQueries(sandbox);
    const integrityChecks = [...coreChecks, ...scenarioChecks];

    const latencies = tiles.map((t) => t.latencyMs).sort((a, b) => a - b);
    const medianLatencyMs = percentile(latencies, 50);
    const p95LatencyMs = percentile(latencies, 95);

    const expectedCountsMatch =
      scenario === 'idempotency_replay'
        ? successful === 1 && replayed === attempts - 1 && rejected === 0
        : successful === 1 && replayed === 0 && rejected === attempts - 1;

    const allChecksPass = integrityChecks.every((c) => c.passed);
    const verdict: 'passed' | 'failed' =
      expectedCountsMatch && unexpectedErrors === 0 && allChecksPass ? 'passed' : 'failed';

    return {
      total: attempts,
      successful,
      replayed,
      rejected,
      rejectedByReason,
      unexpectedErrors,
      durationMs,
      medianLatencyMs,
      p95LatencyMs,
      poolSize: config.poolSize,
      tiles: tiles.sort((a, b) => a.index - b.index),
      integrityChecks,
      verdict,
    };
  }

  return {
    isEnabled(): boolean {
      return config.enabled && !isSameDatabaseTarget(config.databaseUrl, config.proofDatabaseUrl);
    },

    async listRuns(): Promise<ProofRunItem[]> {
      const sandbox = assertReady();
      await expireStaleProofRuns(sandbox);
      const rows = await listRecentProofRuns(sandbox);
      return rows.map(mapProofRun);
    },

    async getRun(runId: string): Promise<ProofRunItem> {
      const sandbox = assertReady();
      const row = await findProofRunById(sandbox, runId);
      if (!row) {
        throw new AppError(404, 'PROOF_RUN_NOT_FOUND', 'Proof run not found');
      }
      return mapProofRun(row);
    },

    async startRun(
      actor: AuthUser,
      input: CreateProofRunInput
    ): Promise<{ runId: string; run: ProofRunItem }> {
      const sandbox = assertReady();
      await expireStaleProofRuns(sandbox);

      let created;
      try {
        created = await sandbox.proofRun.create({
          data: {
            scenario: input.scenario,
            startedBy: actor.id,
            params: { attempts: input.attempts },
            status: 'running',
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new AppError(
            409,
            'PROOF_RUN_ALREADY_ACTIVE',
            'Another Proof Lab simulation is currently running. Wait for it to finish.'
          );
        }
        throw err;
      }

      const runId = created.id;
      const runItem = mapProofRun(created);

      // Launch simulation asynchronously so HTTP returns runId immediately and survives proxy timeouts
      void (async () => {
        try {
          const report = await executeScenario(sandbox, input.scenario, input.attempts);
          await sandbox.proofRun.update({
            where: { id: runId },
            data: {
              status: report.verdict,
              results: report as unknown as Prisma.InputJsonValue,
            },
          });
        } catch (err) {
          await sandbox.proofRun
            .update({
              where: { id: runId },
              data: {
                status: 'error',
                results: {
                  errorMessage: err instanceof Error ? err.message : 'Proof run failed unexpectedly',
                },
              },
            })
            .catch(() => {
              // Ignore secondary DB failure on error write
            });
        }
      })();

      return { runId, run: runItem };
    },
  };
}
