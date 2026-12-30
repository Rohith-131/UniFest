import type { PrismaClient } from '@prisma/client';

export function findWalletByOwner(prisma: PrismaClient, userId: string) {
  return prisma.wallet.findUnique({
    where: { ownerUserId: userId },
  });
}

export function listWalletEntries(prisma: PrismaClient, walletId: string, limit = 100) {
  return prisma.ledgerEntry.findMany({
    where: { walletId },
    orderBy: { id: 'desc' },
    take: limit,
    include: {
      transaction: {
        include: {
          reversedBy: { select: { id: true } },
          paymentRequest: {
            include: {
              vendor: { select: { id: true, stallName: true } },
              payer: { select: { id: true, name: true } },
            },
          },
          reverses: {
            include: {
              paymentRequest: {
                include: {
                  vendor: { select: { id: true, stallName: true } },
                  payer: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      },
    },
  });
}
