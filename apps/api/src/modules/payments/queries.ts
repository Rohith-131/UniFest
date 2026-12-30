import type { Prisma, PrismaClient } from '@prisma/client';

export const PAYMENT_REQUEST_INCLUDE = {
  vendor: {
    select: { id: true, ownerUserId: true, stallName: true, location: true },
  },
  payer: {
    select: { id: true, name: true },
  },
  transaction: {
    select: {
      id: true,
      reversedBy: { select: { id: true } },
    },
  },
} as const;

export function findVendorByOwner(prisma: PrismaClient | Prisma.TransactionClient, userId: string) {
  return prisma.vendor.findUnique({
    where: { ownerUserId: userId },
  });
}

export function listVendorPaymentRequests(prisma: PrismaClient, vendorId: string, limit = 100) {
  return prisma.paymentRequest.findMany({
    where: { vendorId },
    include: PAYMENT_REQUEST_INCLUDE,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}
