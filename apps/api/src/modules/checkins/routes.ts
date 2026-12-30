import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  checkinListQuerySchema,
  createCheckinSchema,
  PERMISSIONS,
  type CheckinListQuery,
  type CreateCheckinInput,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createCheckinService } from './service.js';

export function createCheckinsRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  passPublicKey: string
): Router {
  const router = Router();
  const checkinService = createCheckinService(prisma, events, { passPublicKey });
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.CHECKIN_SCAN),
    validate({ body: createCheckinSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreateCheckinInput;
      const result = await checkinService.scanPass(req.auth!.user, input, req.ip);
      res.status(200).json({ data: result });
    }
  );

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.CHECKIN_SCAN),
    validate({ query: checkinListQuerySchema }),
    async (req, res) => {
      const query = req.validated!.query as CheckinListQuery;
      const result = await checkinService.listCheckins(query);
      res.status(200).json({ data: result });
    }
  );

  return router;
}
