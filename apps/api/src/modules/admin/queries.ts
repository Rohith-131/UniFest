import type { Prisma, PrismaClient } from '@prisma/client';
import type { AdminUserListQuery } from '@fest/shared';
import { PERMISSIONS } from '@fest/shared';

export const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  status: true,
  createdAt: true,
  role: {
    select: { name: true },
  },
  userPermissions: {
    where: {
      permission: { code: PERMISSIONS.CHECKIN_SCAN },
    },
    select: {
      permission: { select: { code: true } },
    },
  },
  club: {
    select: { id: true, name: true, description: true },
  },
  vendor: {
    select: { id: true, stallName: true, location: true },
  },
} as const;

export function listUsersQuery(prisma: PrismaClient, filters: AdminUserListQuery) {
  const where: Prisma.UserWhereInput = {};
  if (filters.status) {
    where.status = filters.status;
  }
  if (filters.role) {
    where.role = { name: filters.role };
  }

  return prisma.user.findMany({
    where,
    select: ADMIN_USER_SELECT,
    orderBy: [{ createdAt: 'desc' }, { email: 'asc' }],
  });
}

export function findUserForAdmin(tx: Prisma.TransactionClient, userId: string) {
  return tx.user.findUnique({
    where: { id: userId },
    select: ADMIN_USER_SELECT,
  });
}

export function createAuditLog(
  tx: Prisma.TransactionClient,
  entry: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    data: Prisma.InputJsonValue;
    ip: string | null;
  }
) {
  return tx.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      data: entry.data,
      ip: entry.ip,
    },
  });
}
