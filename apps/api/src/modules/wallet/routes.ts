import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  confirmTopupSchema,
  createTopupSchema,
  PERMISSIONS,
  uuidParamSchema,
  type ConfirmTopupInput,
  type CreateTopupInput,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { createWalletService } from './service.js';

export function createWalletRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  receiptSecret: string
): Router {
  const router = Router();
  const walletService = createWalletService(prisma, events, receiptSecret);
  const requireAuth = createRequireAuth(prisma);

  router.get('/', requireAuth, requirePermission(PERMISSIONS.WALLET_READ), async (req, res) => {
    const wallet = await walletService.getWallet(req.auth!.user);
    res.status(200).json({ data: { wallet } });
  });

  router.get(
    '/transactions',
    requireAuth,
    requirePermission(PERMISSIONS.WALLET_READ),
    async (req, res) => {
      const transactions = await walletService.listTransactions(req.auth!.user);
      res.status(200).json({ data: { transactions } });
    }
  );

  router.post(
    '/topups',
    requireAuth,
    requirePermission(PERMISSIONS.WALLET_USE),
    validate({ body: createTopupSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreateTopupInput;
      const intent = await walletService.createTopup(req.auth!.user, input, req.ip);
      res.status(201).json({ data: { intent } });
    }
  );

  router.post(
    '/topups/:id/confirm',
    requireAuth,
    requirePermission(PERMISSIONS.WALLET_USE),
    requireIdempotencyKey,
    validate({ params: uuidParamSchema, body: confirmTopupSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const input = req.validated!.body as ConfirmTopupInput;
      const result = await walletService.confirmTopup(
        req.auth!.user,
        id,
        input,
        req.idempotencyKey!,
        req.ip
      );
      res.status(200).json({ data: result });
    }
  );

  return router;
}
