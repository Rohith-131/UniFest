import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  createProofRunSchema,
  PERMISSIONS,
  uuidParamSchema,
  type CreateProofRunInput,
} from '@fest/shared';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createProofLabService, type ProofLabConfig } from './service.js';

export function createProofLabRouter(
  mainPrisma: PrismaClient,
  proofPrisma: PrismaClient | null,
  config: ProofLabConfig
): Router {
  const router = Router();
  const proofService = createProofLabService(proofPrisma, config);
  const requireAuth = createRequireAuth(mainPrisma);

  router.get(
    '/runs',
    requireAuth,
    requirePermission(PERMISSIONS.PROOFLAB_RUN),
    async (_req, res) => {
      const runs = await proofService.listRuns();
      res.status(200).json({ data: { enabled: proofService.isEnabled(), runs } });
    }
  );

  router.post(
    '/runs',
    requireAuth,
    requirePermission(PERMISSIONS.PROOFLAB_RUN),
    validate({ body: createProofRunSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreateProofRunInput;
      const result = await proofService.startRun(req.auth!.user, input);
      res.status(202).json({ data: result });
    }
  );

  router.get(
    '/runs/:id',
    requireAuth,
    requirePermission(PERMISSIONS.PROOFLAB_RUN),
    validate({ params: uuidParamSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const run = await proofService.getRun(id);
      res.status(200).json({ data: { run } });
    }
  );

  return router;
}
