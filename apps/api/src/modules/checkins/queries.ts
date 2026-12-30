import type { PrismaClient } from '@prisma/client';

export function listCheckinsQuery(prisma: PrismaClient, festDay: Date, gate?: string) {
  return prisma.checkin.findMany({
    where: {
      festDay,
      ...(gate ? { gate } : {}),
    },
    include: {
      scanner: { select: { name: true } },
      pass: {
        include: {
          user: { select: { name: true } },
          invitation: {
            include: {
              guest: { select: { name: true, kind: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}
