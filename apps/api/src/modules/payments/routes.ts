import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  authorisePaymentSchema,
  createPaymentRequestSchema,
  PERMISSIONS,
  resolvePaymentRequestSchema,
  uuidParamSchema,
  type AuthorisePaymentInput,
  type CreatePaymentRequestInput,
  type ResolvePaymentRequestInput,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { validate } from '../../middleware/validate.js';
import { createPaymentService, type PaymentSecrets } from './service.js';

export function createPaymentRequestsRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  secrets: PaymentSecrets
): Router {
  const router = Router();
  const paymentService = createPaymentService(prisma, events, secrets);
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_REQUEST),
    validate({ body: createPaymentRequestSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreatePaymentRequestInput;
      const result = await paymentService.createPaymentRequest(req.auth!.user, input, req.ip);
      res.status(201).json({ data: result });
    }
  );

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_REQUEST),
    async (req, res) => {
      const paymentRequests = await paymentService.listVendorSales(req.auth!.user);
      res.status(200).json({ data: { paymentRequests } });
    }
  );

  router.post(
    '/resolve',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_AUTHORISE),
    validate({ body: resolvePaymentRequestSchema }),
    async (req, res) => {
      const input = req.validated!.body as ResolvePaymentRequestInput;
      const paymentRequest = await paymentService.resolvePaymentRequest(req.auth!.user, input);
      res.status(200).json({ data: { paymentRequest } });
    }
  );

  router.get(
    '/:id',
    requireAuth,
    validate({ params: uuidParamSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const paymentRequest = await paymentService.getPaymentRequest(req.auth!.user, id);
      res.status(200).json({ data: { paymentRequest } });
    }
  );

  router.post(
    '/:id/authorise',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_AUTHORISE),
    requireIdempotencyKey,
    validate({ params: uuidParamSchema, body: authorisePaymentSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const input = req.validated!.body as AuthorisePaymentInput;
      const payment = await paymentService.authorisePayment(
        req.auth!.user,
        id,
        input,
        req.idempotencyKey!,
        req.ip
      );
      res.status(200).json({ data: { payment } });
    }
  );

  router.post(
    '/:id/cancel',
    requireAuth,
    requirePermission(PERMISSIONS.PAYMENT_REQUEST),
    validate({ params: uuidParamSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const paymentRequest = await paymentService.cancelPaymentRequest(req.auth!.user, id, req.ip);
      res.status(200).json({ data: { paymentRequest } });
    }
  );

  return router;
}
