import type { Prisma, PrismaClient } from '@prisma/client';

export const AUTH_USER_INCLUDE = {
  role: {
    include: {
      rolePermissions: {
        include: { permission: true },
      },
    },
  },
  userPermissions: {
    include: { permission: true },
  },
  club: {
    select: { id: true, name: true, description: true },
  },
  vendor: {
    select: { id: true, stallName: true, location: true },
  },
} as const;

export function findUserByEmailWithAuth(prisma: PrismaClient, email: string) {
  return prisma.user.findUnique({
    where: { email },
    include: AUTH_USER_INCLUDE,
  });
}

export function findRoleByName(tx: Prisma.TransactionClient, name: string) {
  return tx.role.findUnique({
    where: { name },
  });
}

export function createSessionRecord(
  prisma: PrismaClient | Prisma.TransactionClient,
  data: { userId: string; tokenHash: string; expiresAt: Date }
) {
  return prisma.session.create({ data });
}

export function deleteSessionByTokenHash(prisma: PrismaClient, tokenHash: string) {
  return prisma.session.deleteMany({
    where: { tokenHash },
  });
}
