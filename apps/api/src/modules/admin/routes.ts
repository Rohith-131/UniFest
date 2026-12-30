import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  adminUserListQuerySchema,
  PERMISSIONS,
  updateGatePermissionSchema,
  updateUserStatusSchema,
  uuidParamSchema,
  type AdminUserListQuery,
  type UpdateGatePermissionInput,
  type UpdateUserStatusInput,
} from '@fest/shared';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createAdminService } from './service.js';

export function createAdminRouter(prisma: PrismaClient): Router {
  const router = Router();
  const adminService = createAdminService(prisma);
  const requireAuth = createRequireAuth(prisma);

  // Middleware order: session -> account status -> permission -> strict Zod validation
  router.get(
    '/users',
    requireAuth,
    requirePermission(PERMISSIONS.USER_MANAGE),
    validate({ query: adminUserListQuerySchema }),
    async (req, res) => {
      const filters = req.validated!.query as AdminUserListQuery;
      const users = await adminService.listUsers(filters);
      res.status(200).json({ data: { users } });
    }
  );

  router.patch(
    '/users/:id/status',
    requireAuth,
    requirePermission(PERMISSIONS.USER_MANAGE),
    validate({ params: uuidParamSchema, body: updateUserStatusSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const body = req.validated!.body as UpdateUserStatusInput;
      const user = await adminService.updateUserStatus(req.auth!.user.id, id, body, req.ip);
      res.status(200).json({ data: { user } });
    }
  );

  router.put(
    '/users/:id/permissions/gate',
    requireAuth,
    requirePermission(PERMISSIONS.USER_MANAGE),
    validate({ params: uuidParamSchema, body: updateGatePermissionSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const body = req.validated!.body as UpdateGatePermissionInput;
      const user = await adminService.setGatePermission(req.auth!.user.id, id, body, req.ip);
      res.status(200).json({ data: { user } });
    }
  );

  return router;
}
