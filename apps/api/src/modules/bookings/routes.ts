import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  approveBookingSchema,
  bookingListQuerySchema,
  cancelBookingSchema,
  createBookingSchema,
  PERMISSIONS,
  rejectBookingSchema,
  uuidParamSchema,
  venueAvailabilityQuerySchema,
  type BookingListQuery,
  type CreateBookingInput,
  type VenueAvailabilityQuery,
} from '@fest/shared';
import type { EventPublisher } from '../../events/bus.js';
import {
  createRequireAuth,
  requireAnyPermission,
  requirePermission,
} from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createBookingService } from './service.js';

export function createVenuesRouter(prisma: PrismaClient, events: EventPublisher): Router {
  const router = Router();
  const bookingService = createBookingService(prisma, events);
  const requireAuth = createRequireAuth(prisma);

  router.get('/', requireAuth, async (_req, res) => {
    const venues = await bookingService.listVenues();
    res.status(200).json({ data: { venues } });
  });

  router.get(
    '/:id/availability',
    requireAuth,
    validate({ params: uuidParamSchema, query: venueAvailabilityQuerySchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const { date } = req.validated!.query as VenueAvailabilityQuery;
      const availability = await bookingService.getVenueAvailability(id, date);
      res.status(200).json({ data: availability });
    }
  );

  return router;
}

export function createBookingsRouter(prisma: PrismaClient, events: EventPublisher): Router {
  const router = Router();
  const bookingService = createBookingService(prisma, events);
  const requireAuth = createRequireAuth(prisma);

  router.post(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.BOOKING_REQUEST),
    validate({ body: createBookingSchema }),
    async (req, res) => {
      const input = req.validated!.body as CreateBookingInput;
      const booking = await bookingService.requestBooking(req.auth!.user, input, req.ip);
      res.status(201).json({ data: { booking } });
    }
  );

  router.get(
    '/',
    requireAuth,
    requireAnyPermission([PERMISSIONS.BOOKING_REQUEST, PERMISSIONS.BOOKING_APPROVE]),
    validate({ query: bookingListQuerySchema }),
    async (req, res) => {
      const filters = req.validated!.query as BookingListQuery;
      const bookings = await bookingService.listBookings(req.auth!.user, filters);
      res.status(200).json({ data: { bookings } });
    }
  );

  router.post(
    '/:id/approve',
    requireAuth,
    requirePermission(PERMISSIONS.BOOKING_APPROVE),
    validate({ params: uuidParamSchema, body: approveBookingSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const { note } = req.validated!.body as { note?: string };
      const booking = await bookingService.approveBooking(req.auth!.user, id, note, req.ip);
      res.status(200).json({ data: { booking } });
    }
  );

  router.post(
    '/:id/reject',
    requireAuth,
    requirePermission(PERMISSIONS.BOOKING_APPROVE),
    validate({ params: uuidParamSchema, body: rejectBookingSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const { note } = req.validated!.body as { note: string };
      const booking = await bookingService.rejectBooking(req.auth!.user, id, note, req.ip);
      res.status(200).json({ data: { booking } });
    }
  );

  router.post(
    '/:id/cancel',
    requireAuth,
    requirePermission(PERMISSIONS.BOOKING_CANCEL),
    validate({ params: uuidParamSchema, body: cancelBookingSchema }),
    async (req, res) => {
      const { id } = req.validated!.params as { id: string };
      const { note } = req.validated!.body as { note?: string };
      const booking = await bookingService.cancelBooking(req.auth!.user, id, note, req.ip);
      res.status(200).json({ data: { booking } });
    }
  );

  return router;
}
