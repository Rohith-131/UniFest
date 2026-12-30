import type { Prisma, PrismaClient } from '@prisma/client';

export const INVITATION_INCLUDE = {
  guest: {
    select: { id: true, name: true, email: true, kind: true },
  },
  club: {
    select: { id: true, name: true },
  },
  pass: {
    select: {
      id: true,
      shortCode: true,
      validFrom: true,
      validTo: true,
      version: true,
      status: true,
    },
  },
  itineraryItems: {
    orderBy: { startsAt: 'asc' as const },
  },
} as const;

export function findClubByOwner(prisma: PrismaClient | Prisma.TransactionClient, userId: string) {
  return prisma.club.findUnique({
    where: { ownerUserId: userId },
    select: { id: true, name: true },
  });
}

export function listInvitationsQuery(prisma: PrismaClient, clubId?: string) {
  return prisma.guestInvitation.findMany({
    where: clubId ? { clubId } : undefined,
    include: INVITATION_INCLUDE,
    orderBy: { createdAt: 'desc' },
  });
}
