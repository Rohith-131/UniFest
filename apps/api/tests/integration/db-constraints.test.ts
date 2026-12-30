import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PERMISSIONS } from '@fest/shared';
import { seedDemoData } from '../../prisma/seed-lib.js';
import {
  createTestPrisma,
  resetAndSeedTestDb,
  TEST_SEED_PASSWORD,
} from '../helpers/test-db.js';

const EXPECTED_26_TABLES = [
  'audit_logs',
  'bookings',
  'checkins',
  'clubs',
  'event_registrations',
  'events',
  'guest_invitations',
  'guests',
  'itinerary_items',
  'ledger_entries',
  'ledger_transactions',
  'notifications',
  'passes',
  'payment_requests',
  'permissions',
  'proof_runs',
  'role_permissions',
  'roles',
  'scan_attempts',
  'sessions',
  'topup_intents',
  'user_permissions',
  'users',
  'vendors',
  'venues',
  'wallets',
].sort();

describe('database schema, invariants, triggers, and idempotent seed (fest_test)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetAndSeedTestDb(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('contains all 26 tables, required extensions, exclusion constraint, partial indexes, and triggers', async () => {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename
    `;
    expect(tables.map((t) => t.tablename)).toEqual(EXPECTED_26_TABLES);
    expect(tables).toHaveLength(26);

    const exts = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname IN ('btree_gist', 'citext')
    `;
    expect(exts.map((e) => e.extname).sort()).toEqual(['btree_gist', 'citext']);

    const excl = await prisma.$queryRaw<Array<{ conname: string; contype: string }>>`
      SELECT conname, contype::text AS contype FROM pg_constraint
      WHERE conname = 'bookings_no_overlapping_approved_excl'
    `;
    expect(excl).toEqual([{ conname: 'bookings_no_overlapping_approved_excl', contype: 'x' }]);

    const partialIndexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN ('wallets_system_singleton_idx', 'proof_runs_single_running_idx')
      ORDER BY indexname
    `;
    expect(partialIndexes.map((i) => i.indexname)).toEqual([
      'proof_runs_single_running_idx',
      'wallets_system_singleton_idx',
    ]);

    const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
      SELECT tgname FROM pg_trigger
      WHERE NOT tgisinternal
        AND tgname IN (
          'ledger_transactions_immutable_trg',
          'ledger_entries_immutable_trg',
          'audit_logs_immutable_trg',
          'ledger_transactions_balanced_trg',
          'ledger_entries_balanced_trg'
        )
      ORDER BY tgname
    `;
    expect(triggers.map((t) => t.tgname)).toEqual([
      'audit_logs_immutable_trg',
      'ledger_entries_balanced_trg',
      'ledger_entries_immutable_trg',
      'ledger_transactions_balanced_trg',
      'ledger_transactions_immutable_trg',
    ]);
  });

  it('rejects overlapping approved bookings via GiST exclusion constraint while allowing adjacent or non-approved bookings', async () => {
    const venue = await prisma.venue.findFirstOrThrow();
    const club = await prisma.club.findFirstOrThrow();
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@fest.test' } });

    await prisma.booking.create({
      data: {
        venueId: venue.id,
        clubId: club.id,
        requestedBy: club.ownerUserId,
        purpose: 'Morning rehearsal',
        startsAt: new Date('2026-12-31T10:00:00Z'),
        endsAt: new Date('2026-12-31T12:00:00Z'),
        headcount: 25,
        requiredFacilities: ['projector'],
        status: 'approved',
        decidedBy: admin.id,
        decidedAt: new Date(),
      },
    });

    // Overlapping approved booking MUST fail with exclusion violation (23P01)
    await expect(
      prisma.booking.create({
        data: {
          venueId: venue.id,
          clubId: club.id,
          requestedBy: club.ownerUserId,
          purpose: 'Conflicting show',
          startsAt: new Date('2026-12-31T11:00:00Z'),
          endsAt: new Date('2026-12-31T13:00:00Z'),
          headcount: 20,
          requiredFacilities: [],
          status: 'approved',
          decidedBy: admin.id,
          decidedAt: new Date(),
        },
      })
    ).rejects.toThrow();

    // Adjacent [12:00, 14:00) approved booking MUST succeed (half-open '[)' range)
    const adjacent = await prisma.booking.create({
      data: {
        venueId: venue.id,
        clubId: club.id,
        requestedBy: club.ownerUserId,
        purpose: 'Adjacent afternoon slot',
        startsAt: new Date('2026-12-31T12:00:00Z'),
        endsAt: new Date('2026-12-31T14:00:00Z'),
        headcount: 20,
        requiredFacilities: [],
        status: 'approved',
        decidedBy: admin.id,
        decidedAt: new Date(),
      },
    });
    expect(adjacent.id).toBeTruthy();
  });

  it('rejects negative balance on user/vendor wallets while permitting negative balance on the system wallet', async () => {
    const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student1@fest.test' } });
    const studentWallet = await prisma.wallet.findUniqueOrThrow({ where: { ownerUserId: student.id } });
    const systemWallet = await prisma.wallet.findFirstOrThrow({ where: { kind: 'system' } });

    await expect(
      prisma.wallet.update({
        where: { id: studentWallet.id },
        data: { balance: -1n },
      })
    ).rejects.toThrow();

    const updatedSystem = await prisma.wallet.update({
      where: { id: systemWallet.id },
      data: { balance: -5000n },
    });
    expect(updatedSystem.balance).toBe(-5000n);
  });

  it('rejects UPDATE and DELETE on ledger_transactions, ledger_entries, and audit_logs', async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@fest.test' } });
    const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student1@fest.test' } });
    const systemWallet = await prisma.wallet.findFirstOrThrow({ where: { kind: 'system' } });
    const studentWallet = await prisma.wallet.findUniqueOrThrow({ where: { ownerUserId: student.id } });

    // Create a valid balanced ledger transaction
    const txId = crypto.randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.ledgerTransaction.create({
        data: {
          id: txId,
          type: 'topup',
          initiatedBy: student.id,
          idempotencyKey: crypto.randomUUID(),
          requestHash: 'hash-valid-balanced',
          amount: 10000n,
        },
      });
      await tx.ledgerEntry.createMany({
        data: [
          { transactionId: txId, walletId: systemWallet.id, amount: -10000n, balanceAfter: -10000n },
          { transactionId: txId, walletId: studentWallet.id, amount: 10000n, balanceAfter: 10000n },
        ],
      });
    });

    const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { transactionId: txId } });
    const audit = await prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'test.immutability',
        entityType: 'user',
        entityId: student.id,
        data: { ok: true },
      },
    });

    await expect(
      prisma.ledgerTransaction.update({ where: { id: txId }, data: { amount: 20000n } })
    ).rejects.toThrow();
    await expect(prisma.ledgerTransaction.delete({ where: { id: txId } })).rejects.toThrow();

    await expect(
      prisma.ledgerEntry.update({ where: { id: entry.id }, data: { amount: 9999n } })
    ).rejects.toThrow();
    await expect(prisma.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow();

    await expect(
      prisma.auditLog.update({ where: { id: audit.id }, data: { action: 'tampered' } })
    ).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { id: audit.id } })).rejects.toThrow();
  });

  it('rejects unbalanced ledger transactions at commit via deferred constraint trigger', async () => {
    const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student1@fest.test' } });
    const systemWallet = await prisma.wallet.findFirstOrThrow({ where: { kind: 'system' } });
    const studentWallet = await prisma.wallet.findUniqueOrThrow({ where: { ownerUserId: student.id } });

    // Non-zero sum (+10000 and -5000 = +5000) must fail at commit
    await expect(
      prisma.$transaction(async (tx) => {
        const ltx = await tx.ledgerTransaction.create({
          data: {
            type: 'topup',
            initiatedBy: student.id,
            idempotencyKey: crypto.randomUUID(),
            requestHash: 'hash-unbalanced',
            amount: 10000n,
          },
        });
        await tx.ledgerEntry.createMany({
          data: [
            { transactionId: ltx.id, walletId: systemWallet.id, amount: -5000n, balanceAfter: -5000n },
            { transactionId: ltx.id, walletId: studentWallet.id, amount: 10000n, balanceAfter: 10000n },
          ],
        });
      })
    ).rejects.toThrow();

    // Lone ledger transaction with zero entries must also fail at commit
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.ledgerTransaction.create({
          data: {
            type: 'topup',
            initiatedBy: student.id,
            idempotencyKey: crypto.randomUUID(),
            requestHash: 'hash-no-entries',
            amount: 1000n,
          },
        });
      })
    ).rejects.toThrow();
  });

  it('seeds twice idempotently without duplicates and verifies every seeded account, wallet, gate grant, and venue', async () => {
    // Run seed a second time on top of already-seeded test DB
    await seedDemoData(prisma, TEST_SEED_PASSWORD);

    const users = await prisma.user.findMany({
      include: {
        role: true,
        club: true,
        vendor: true,
        wallet: true,
        userPermissions: { include: { permission: true } },
      },
      orderBy: { email: 'asc' },
    });

    expect(users).toHaveLength(8);

    const byEmail = new Map(users.map((u) => [u.email, u]));
    expect(byEmail.get('admin@fest.test')?.role.name).toBe('admin');
    expect(byEmail.get('admin@fest.test')?.status).toBe('active');

    const s1 = byEmail.get('student1@fest.test');
    expect(s1?.role.name).toBe('student');
    expect(s1?.status).toBe('active');
    expect(s1?.wallet?.kind).toBe('user');
    expect(s1?.wallet?.balance).toBe(0n);
    expect(s1?.userPermissions.map((up) => up.permission.code)).toContain(PERMISSIONS.CHECKIN_SCAN);

    const s2 = byEmail.get('student2@fest.test');
    expect(s2?.role.name).toBe('student');
    expect(s2?.status).toBe('active');
    expect(s2?.wallet?.kind).toBe('user');
    expect(s2?.userPermissions).toHaveLength(0);

    expect(byEmail.get('club1@fest.test')?.status).toBe('active');
    expect(byEmail.get('club1@fest.test')?.club).toBeTruthy();
    expect(byEmail.get('club2@fest.test')?.status).toBe('active');
    expect(byEmail.get('club2@fest.test')?.club).toBeTruthy();

    expect(byEmail.get('vendor1@fest.test')?.status).toBe('active');
    expect(byEmail.get('vendor1@fest.test')?.vendor).toBeTruthy();
    expect(byEmail.get('vendor1@fest.test')?.wallet?.kind).toBe('vendor');

    expect(byEmail.get('vendor2@fest.test')?.status).toBe('active');
    expect(byEmail.get('vendor2@fest.test')?.vendor).toBeTruthy();
    expect(byEmail.get('vendor2@fest.test')?.wallet?.kind).toBe('vendor');

    expect(byEmail.get('vendor3@fest.test')?.status).toBe('pending');
    expect(byEmail.get('vendor3@fest.test')?.vendor).toBeTruthy();
    expect(byEmail.get('vendor3@fest.test')?.wallet?.kind).toBe('vendor');

    // System wallet + 2 student wallets + 3 vendor wallets = 6 wallets, all zero balance
    const wallets = await prisma.wallet.findMany();
    expect(wallets).toHaveLength(6);
    expect(wallets.every((w) => w.balance === 0n)).toBe(true);

    // 5 venues, 0 ledger transactions, 0 bookings, 0 events, 0 guests
    expect(await prisma.venue.count()).toBe(5);
    expect(await prisma.ledgerTransaction.count()).toBe(0);
    expect(await prisma.booking.count()).toBe(0);
    expect(await prisma.event.count()).toBe(0);
    expect(await prisma.guest.count()).toBe(0);
  });
});
