import type { NextFunction, Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { AuthUser, PermissionCode, RoleName, UserStatus } from '@fest/shared';
import { PERMISSIONS } from '@fest/shared';
import { AppError } from '../lib/errors.js';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../lib/crypto.js';

export function buildAuthUser(raw: {
  id: string;
  email: string;
  name: string;
  status: string;
  role: {
    name: string;
    rolePermissions: Array<{ permission: { code: string } }>;
  };
  userPermissions: Array<{ permission: { code: string } }>;
  club: { id: string; name: string; description: string | null } | null;
  vendor: { id: string; stallName: string; location: string } | null;
}): AuthUser {
  const permSet = new Set<PermissionCode>();
  for (const rp of raw.role.rolePermissions) {
    permSet.add(rp.permission.code as PermissionCode);
  }
  let hasGateGrant = false;
  for (const up of raw.userPermissions) {
    const code = up.permission.code as PermissionCode;
    permSet.add(code);
    if (code === PERMISSIONS.CHECKIN_SCAN) {
      hasGateGrant = true;
    }
  }

  return {
    id: raw.id,
    email: raw.email,
    name: raw.name,
    role: raw.role.name as RoleName,
    status: raw.status as UserStatus,
    permissions: Array.from(permSet).sort(),
    hasGateGrant,
    club: raw.club,
    vendor: raw.vendor,
  };
}

export function createRequireAuth(prisma: PrismaClient) {
  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken !== 'string' || rawToken.length < 16) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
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
          },
        },
      },
    });

    if (!session || session.expiresAt.getTime() <= Date.now()) {
      next(new AppError(401, 'SESSION_INVALID', 'Session expired or invalid'));
      return;
    }

    // Account status check immediately after session validation
    if (session.user.status !== 'active') {
      next(
        new AppError(
          403,
          `ACCOUNT_${session.user.status.toUpperCase()}`,
          `Account is ${session.user.status} and cannot access this resource`
        )
      );
      return;
    }

    req.auth = {
      sessionId: session.id,
      user: buildAuthUser(session.user),
    };

    next();
  };
}

export function requirePermission(permission: PermissionCode) {
  return function permissionGuard(req: Request, _res: Response, next: NextFunction): void {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    if (!req.auth.user.permissions.includes(permission)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action'
        )
      );
      return;
    }

    next();
  };
}

export function requireAnyPermission(permissions: readonly PermissionCode[]) {
  return function anyPermissionGuard(req: Request, _res: Response, next: NextFunction): void {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    const hasAny = permissions.some((p) => req.auth!.user.permissions.includes(p));
    if (!hasAny) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action'
        )
      );
      return;
    }

    next();
  };
}
