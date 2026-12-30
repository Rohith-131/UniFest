import type { Prisma, PrismaClient } from '@prisma/client';
import type { BookingListQuery } from '@fest/shared';

export const BOOKING_INCLUDE = {
  venue: {
    select: { id: true, name: true, building: true, capacity: true },
  },
  club: {
    select: { id: true, name: true },
  },
} as const;

export function listActiveVenues(prisma: PrismaClient) {
  return prisma.venue.findMany({
    where: { active: true },
    orderBy: [{ capacity: 'desc' }, { name: 'asc' }],
  });
}

export function findVenueById(prisma: PrismaClient | Prisma.TransactionClient, venueId: string) {
  return prisma.venue.findUnique({
    where: { id: venueId },
  });
}

export function findApprovedBusyBlocks(
  prisma: PrismaClient,
  venueId: string,
  dayStartUtc: Date,
  dayEndUtc: Date
) {
  return prisma.booking.findMany({
    where: {
      venueId,
      status: 'approved',
      startsAt: { lt: dayEndUtc },
      endsAt: { gt: dayStartUtc },
    },
    select: {
      startsAt: true,
      endsAt: true,
    },
    orderBy: { startsAt: 'asc' },
  });
}

export function findClubByOwner(tx: Prisma.TransactionClient | PrismaClient, userId: string) {
  return tx.club.findUnique({
    where: { ownerUserId: userId },
  });
}

export function listBookingsQuery(
  prisma: PrismaClient,
  filters: BookingListQuery & { clubId?: string }
) {
  const where: Prisma.BookingWhereInput = {};
  if (filters.status) where.status = filters.status;
  if (filters.venueId) where.venueId = filters.venueId;
  if (filters.clubId) where.clubId = filters.clubId;

  return prisma.booking.findMany({
    where,
    include: BOOKING_INCLUDE,
    orderBy: [{ startsAt: 'asc' }, { createdAt: 'desc' }],
  });
}
