import type { Prisma } from '@prisma/client';

export function findVendorForUser(tx: Prisma.TransactionClient, userId: string) {
  return tx.vendor.findUnique({
    where: { ownerUserId: userId },
    select: { id: true, ownerUserId: true, stallName: true },
  });
}

export function findReversalForTransaction(tx: Prisma.TransactionClient, origTxId: string) {
  return tx.ledgerTransaction.findUnique({
    where: { reversesId: origTxId },
    select: { id: true, amount: true, createdAt: true },
  });
}
