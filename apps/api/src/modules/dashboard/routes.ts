import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { dashboardQuerySchema, PERMISSIONS, type DashboardQuery } from '@fest/shared';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createDashboardService } from './service.js';

export function createDashboardRouter(prisma: PrismaClient): Router {
  const router = Router();
  const dashboardService = createDashboardService(prisma);
  const requireAuth = createRequireAuth(prisma);

  router.get(
    '/dashboard',
    requireAuth,
    requirePermission(PERMISSIONS.DASHBOARD_VIEW),
    validate({ query: dashboardQuerySchema }),
    async (req, res) => {
      const { day } = req.validated!.query as DashboardQuery;
      const dashboard = await dashboardService.getAdminDashboard(day);
      res.status(200).json({ data: { dashboard } });
    }
  );

  return router;
}
