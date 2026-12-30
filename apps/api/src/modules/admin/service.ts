import net from 'node:net';
import type { PrismaClient } from '@prisma/client';
import {
  PERMISSIONS,
  type AdminUserItem,
  type AdminUserListQuery,
  type AdminUserStatusAction,
  type RoleName,
  type UpdateGatePermissionInput,
  type UpdateUserStatusInput,
  type UserStatus,
} from '@fest/shared';
import { domainEvents } from '../../events/bus.js';
import { AppError } from '../../lib/errors.js';
import { createAuditLog, findUserForAdmin, listUsersQuery } from './queries.js';

function normalizeIp(rawIp: string | undefined): string | null {
  if (!rawIp) return null;
  const candidate = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
  return net.isIP(candidate) !== 0 ? candidate : null;
}

function mapAdminUser(raw: {
  id: string;
  email: string;
  name: string;
  status: string;
  createdAt: Date;
  role: { name: string };
  userPermissions: Array<{ permission: { code: string } }>;
  club: { id: string; name: string; description: string | null } | null;
  vendor: { id: string; stallName: string; location: string } | null;
}): AdminUserItem {
  return {
    id: raw.id,
    email: raw.email,
    name: raw.name,
    role: raw.role.name as RoleName,
    status: raw.status as UserStatus,
    hasGateGrant: raw.userPermissions.some((up) => up.permission.code === PERMISSIONS.CHECKIN_SCAN),
    createdAt: raw.createdAt.toISOString(),
    club: raw.club,
    vendor: raw.vendor,
  };
}

const ALLOWED_TRANSITIONS: Record<
  AdminUserStatusAction,
  { from: readonly UserStatus[]; to: UserStatus }
> = {
  approve: { from: ['pending'], to: 'active' },
  reject: { from: ['pending'], to: 'rejected' },
  freeze: { from: ['active'], to: 'frozen' },
  reactivate: { from: ['frozen', 'rejected'], to: 'active' },
};

export function createAdminService(prisma: PrismaClient) {
  return {
    async listUsers(filters: AdminUserListQuery): Promise<AdminUserItem[]> {
      const rows = await listUsersQuery(prisma, filters);
      return rows.map(mapAdminUser);
    },

    async updateUserStatus(
      actorId: string,
      targetUserId: string,
      input: UpdateUserStatusInput,
      rawIp: string | undefined
    ): Promise<AdminUserItem> {
      if (actorId === targetUserId) {
        throw new AppError(400, 'SELF_ACTION_FORBIDDEN', 'You cannot change your own account status');
      }

      const transition = ALLOWED_TRANSITIONS[input.action];
      const ip = normalizeIp(rawIp);

      const updated = await prisma.$transaction(async (tx) => {
        const target = await findUserForAdmin(tx, targetUserId);
        if (!target) {
          throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
        }

        const currentStatus = target.status as UserStatus;
        if (!transition.from.includes(currentStatus)) {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Cannot ${input.action} a user with status "${currentStatus}"`
          );
        }

        await tx.user.update({
          where: { id: targetUserId },
          data: { status: transition.to },
        });

        let deletedSessions = 0;
        if (input.action === 'freeze') {
          const del = await tx.session.deleteMany({
            where: { userId: targetUserId },
          });
          deletedSessions = del.count;
        }

        await createAuditLog(tx, {
          actorId,
          action: `user.${input.action}`,
          entityType: 'user',
          entityId: targetUserId,
          data: {
            previousStatus: currentStatus,
            newStatus: transition.to,
            reason: input.reason,
            deletedSessions,
          },
          ip,
        });

        const reloaded = await findUserForAdmin(tx, targetUserId);
        return mapAdminUser(reloaded!);
      });

      domainEvents.emit('user.status_changed', {
        userId: targetUserId,
        actorId,
        newStatus: updated.status,
      });

      return updated;
    },

    async setGatePermission(
      actorId: string,
      targetUserId: string,
      input: UpdateGatePermissionInput,
      rawIp: string | undefined
    ): Promise<AdminUserItem> {
      const ip = normalizeIp(rawIp);

      const updated = await prisma.$transaction(async (tx) => {
        const target = await findUserForAdmin(tx, targetUserId);
        if (!target) {
          throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
        }

        if (target.role.name === 'admin') {
          throw new AppError(
            400,
            'ROLE_ALREADY_HAS_PERMISSION',
            'Admin accounts already include gate scanning permission by role'
          );
        }

        const gatePerm = await tx.permission.findUnique({
          where: { code: PERMISSIONS.CHECKIN_SCAN },
        });
        if (!gatePerm) {
          throw new AppError(500, 'PERMISSION_NOT_SEEDED', 'Gate permission reference missing');
        }

        if (input.enabled) {
          await tx.userPermission.upsert({
            where: {
              userId_permissionId: {
                userId: targetUserId,
                permissionId: gatePerm.id,
              },
            },
            update: { grantedBy: actorId },
            create: {
              userId: targetUserId,
              permissionId: gatePerm.id,
              grantedBy: actorId,
            },
          });
        } else {
          await tx.userPermission.deleteMany({
            where: {
              userId: targetUserId,
              permissionId: gatePerm.id,
            },
          });
        }

        await createAuditLog(tx, {
          actorId,
          action: input.enabled ? 'user.gate_grant.enabled' : 'user.gate_grant.revoked',
          entityType: 'user',
          entityId: targetUserId,
          data: {
            permission: PERMISSIONS.CHECKIN_SCAN,
            enabled: input.enabled,
          },
          ip,
        });

        const reloaded = await findUserForAdmin(tx, targetUserId);
        return mapAdminUser(reloaded!);
      });

      domainEvents.emit('user.gate_permission_changed', {
        userId: targetUserId,
        actorId,
        enabled: input.enabled,
      });

      return updated;
    },
  };
}
