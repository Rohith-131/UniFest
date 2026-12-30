import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  PERMISSIONS,
  reversePaymentSchema,
  uuidParamSchema,
  verifyReceiptSchema,
  type ReversePaymentInput,
  type VerifyReceiptInput,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { createReceiptService } from './service.js';

export function createReceiptsRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  receiptSecret: string
): Router {
  const router = Router();
  const receiptService = createReceiptService(prisma, events, receiptSecret);
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/verify',
    requireAuth,
    requirePermission(PERMISSIONS.RECEIPT_VERIFY),
    validate({ body: verifyReceiptSchema }),
    async (req, res) => {
      const input = req.validated!.body as VerifyReceiptInput;
      const receipt = await receiptService.verifyReceipt(req.auth!.user, input, req.ip);
      res.status(200).json({ data: { receipt } });
    }
  );

  return router;
}

export function createPaymentsRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  receiptSecret: string
): Router {
  const router = Router();
  const receiptService = createReceiptService(prisma, events, receiptSecret);
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/:id/reverse',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_REVERSE),
    requireIdempotencyKey,
    validate({ params: uuidParamSchema, body: reversePaymentSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const input = req.validated!.body as ReversePaymentInput;
      const reversal = await receiptService.reversePayment(
        req.auth!.user,
        id,
        input,
        req.idempotencyKey!,
        req.ip
      );
      res.status(200).json({ data: { reversal } });
    }
  );

  return router;
}
