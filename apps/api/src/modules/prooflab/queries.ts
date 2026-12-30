import type { PrismaClient } from '@prisma/client';

export const SANDBOX_TABLES_EXCEPT_PROOF_RUNS = [
  'audit_logs',
  'notifications',
  'scan_attempts',
  'checkins',
  'passes',
  'itinerary_items',
  'guest_invitations',
  'guests',
  'payment_requests',
  'topup_intents',
  'ledger_entries',
  'ledger_transactions',
  'wallets',
  'event_registrations',
  'events',
  'bookings',
  'venues',
  'vendors',
  'clubs',
  'sessions',
  'user_permissions',
  'users',
  'role_permissions',
  'permissions',
  'roles',
] as const;

export async function truncateSandboxTables(proofPrisma: PrismaClient): Promise<void> {
  const list = SANDBOX_TABLES_EXCEPT_PROOF_RUNS.map((t) => `"${t}"`).join(', ');
  await proofPrisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export async function expireStaleProofRuns(
  proofPrisma: PrismaClient,
  staleMs = 3 * 60 * 1000
): Promise<void> {
  const cutoff = new Date(Date.now() - staleMs);
  await proofPrisma.proofRun.updateMany({
    where: {
      status: 'running',
      createdAt: { lt: cutoff },
    },
    data: {
      status: 'error',
      results: {
        errorMessage: 'Run expired after exceeding maximum runtime',
      },
    },
  });
}

export async function listRecentProofRuns(proofPrisma: PrismaClient, limit = 20) {
  return proofPrisma.proofRun.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function findProofRunById(proofPrisma: PrismaClient, id: string) {
  return proofPrisma.proofRun.findUnique({
    where: { id },
  });
}
