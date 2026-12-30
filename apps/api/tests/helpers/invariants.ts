import { expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';

/**
 * Verifies every Slice 2 database-wide invariant after a test:
 * 1. Every ledger transaction's entries sum to zero (and has >= 2 entries).
 * 2. Every wallet balance equals the exact SUM(amount) of its ledger entries.
 * 3. No student ('user') or vendor ('vendor') wallet has a negative balance.
 * 4. No two approved bookings overlap on the same venue.
 */
export async function assertAllDbInvariants(prisma: PrismaClient): Promise<void> {
  const unbalanced = await prisma.$queryRaw<Array<{ id: string; sum: bigint; cnt: bigint }>>`
    SELECT lt.id,
           COALESCE(SUM(le.amount), 0) AS sum,
           COUNT(le.id) AS cnt
    FROM ledger_transactions lt
    LEFT JOIN ledger_entries le ON le.transaction_id = lt.id
    GROUP BY lt.id
    HAVING COALESCE(SUM(le.amount), 0) <> 0 OR COUNT(le.id) < 2
  `;
  expect(unbalanced, 'Unbalanced ledger transactions detected').toHaveLength(0);

  const mismatchedWallets = await prisma.$queryRaw<
    Array<{ id: string; balance: bigint; ledger_sum: bigint }>
  >`
    SELECT w.id,
           w.balance,
           COALESCE(SUM(le.amount), 0) AS ledger_sum
    FROM wallets w
    LEFT JOIN ledger_entries le ON le.wallet_id = w.id
    GROUP BY w.id, w.balance
    HAVING w.balance <> COALESCE(SUM(le.amount), 0)
  `;
  expect(mismatchedWallets, 'Wallet balance does not match ledger entries').toHaveLength(0);

  const negativeWallets = await prisma.$queryRaw<Array<{ id: string; kind: string; balance: bigint }>>`
    SELECT id, kind, balance
    FROM wallets
    WHERE kind IN ('user', 'vendor') AND balance < 0
  `;
  expect(negativeWallets, 'Negative user/vendor wallet balance detected').toHaveLength(0);

  const overlappingApproved = await prisma.$queryRaw<Array<{ a_id: string; b_id: string }>>`
    SELECT a.id AS a_id, b.id AS b_id
    FROM bookings a
    JOIN bookings b
      ON a.venue_id = b.venue_id
     AND a.id < b.id
     AND a.status = 'approved'
     AND b.status = 'approved'
     AND tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(b.starts_at, b.ends_at, '[)')
  `;
  expect(overlappingApproved, 'Overlapping approved bookings detected').toHaveLength(0);
}
