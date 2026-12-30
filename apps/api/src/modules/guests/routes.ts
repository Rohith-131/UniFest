import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { PrismaClient } from '@prisma/client';
import {
  createInvitationSchema,
  PERMISSIONS,
  respondInvitationSchema,
  updateItinerarySchema,
  uuidParamSchema,
  type CreateInvitationInput,
  type RespondInvitationInput,
  type UpdateItineraryInput,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import { createRequireAuth, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createGuestService, type GuestServiceConfig } from './service.js';

export function createInvitationsRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  config: GuestServiceConfig
): Router {
  const router = Router();
  const guestService = createGuestService(prisma, events, config);
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.GUEST_INVITE),
    validate({ body: createInvitationSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreateInvitationInput;
      const result = await guestService.createInvitation(req.auth!.user, input, req.ip);
      res.status(201).json({ data: result });
    }
  );

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.GUEST_INVITE),
    async (req, res) => {
      const invitations = await guestService.listInvitations(req.auth!.user);
      res.status(200).json({ data: { invitations } });
    }
  );

  router.post(
    '/:id/resend',
    requireAuth,
    requirePermission(PERMISSIONS.GUEST_INVITE),
    validate({ params: uuidParamSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const result = await guestService.resendInvitation(req.auth!.user, id, req.ip);
      res.status(200).json({ data: result });
    }
  );

  router.post(
    '/:id/revoke',
    requireAuth,
    requirePermission(PERMISSIONS.GUEST_INVITE),
    validate({ params: uuidParamSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const invitation = await guestService.revokeInvitation(req.auth!.user, id, req.ip);
      res.status(200).json({ data: { invitation } });
    }
  );

  router.put(
    '/:id/itinerary',
    requireAuth,
    requirePermission(PERMISSIONS.GUEST_INVITE),
    validate({ params: uuidParamSchema, body: updateItinerarySchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const input = req.validated!.body as UpdateItineraryInput;
      const invitation = await guestService.updateItinerary(req.auth!.user, id, input, req.ip);
      res.status(200).json({ data: { invitation } });
    }
  );

  return router;
}

export function createPublicGuestRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  config: GuestServiceConfig,
  rateLimitMax = 120
): Router {
  const router = Router();
  const guestService = createGuestService(prisma, events, config);

  const guestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: rateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many guest link requests. Please wait a moment.',
        },
      });
    },
  });

  router.use(guestLimiter);

  router.get('/:linkToken', async (req, res) => {
    const rawToken = req.params.linkToken;
    const linkToken = typeof rawToken === 'string' ? rawToken : '';
    if (linkToken.length < 16 || linkToken.length > 256) {
      res.status(404).json({
        error: { code: 'INVITATION_NOT_FOUND', message: 'Invitation link is invalid' },
      });
      return;
    }
    const invitation = await guestService.getPublicInvitation(linkToken);
    res.status(200).json({ data: { invitation } });
  });

  router.post(
    '/:linkToken/respond',
    validate({ body: respondInvitationSchema }),
    async (req, res) => {
      const rawToken = req.params.linkToken;
      const linkToken = typeof rawToken === 'string' ? rawToken : '';
      if (linkToken.length < 16 || linkToken.length > 256) {
        res.status(404).json({
          error: { code: 'INVITATION_NOT_FOUND', message: 'Invitation link is invalid' },
        });
        return;
      }
      const input = req.validated!.body as RespondInvitationInput;
      const invitation = await guestService.respondToInvitation(linkToken, input, req.ip);
      res.status(200).json({ data: { invitation } });
    }
  );

  return router;
}

export function createMePassRouter(
  prisma: PrismaClient,
  events: EventPublisher,
  config: GuestServiceConfig
): Router {
  const router = Router();
  const guestService = createGuestService(prisma, events, config);
  const requireAuth = createRequireAuth(prisma);

  router.get('/pass', requireAuth, async (req, res) => {
    const pass = await guestService.getOrIssueStudentPass(req.auth!.user, req.ip);
    res.status(200).json({ data: { pass } });
  });

  return router;
}
