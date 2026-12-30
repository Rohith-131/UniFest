import type { Prisma, PrismaClient } from '@prisma/client';
import {
  PERMISSIONS,
  type AuthUser,
  type BookingConflictSuggestion,
  type BookingItem,
  type BookingListQuery,
  type BusyBlock,
  type CreateBookingInput,
  type VenueItem,
} from '@fest/shared';
import { getPgErrorCode, withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError } from '../../lib/errors.js';
import {
  BOOKING_INCLUDE,
  findApprovedBusyBlocks,
  findClubByOwner,
  findVenueById,
  listActiveVenues,
  listBookingsQuery,
} from './queries.js';

const MIN_DURATION_MS = 30 * 60 * 1000;
const MAX_DURATION_MS = 12 * 60 * 60 * 1000;

function getIstDayBoundsUtc(dateStr?: string): { date: string; startUtc: Date; endUtc: Date } {
  const resolvedDate =
    dateStr ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

  const startUtc = new Date(`${resolvedDate}T00:00:00+05:30`);
  if (Number.isNaN(startUtc.getTime())) {
    throw new AppError(400, 'INVALID_DATE', 'Invalid date format; expected YYYY-MM-DD');
  }
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { date: resolvedDate, startUtc, endUtc };
}

function mapBooking(row: {
  id: string;
  venueId: string;
  clubId: string;
  requestedBy: string;
  purpose: string;
  startsAt: Date;
  endsAt: Date;
  headcount: number;
  requiredFacilities: string[];
  requirements: string | null;
  status: string;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  venue: { id: string; name: string; building: string; capacity: number };
  club: { id: string; name: string };
}): BookingItem {
  return {
    id: row.id,
    venueId: row.venueId,
    venueName: row.venue.name,
    venueBuilding: row.venue.building,
    venueCapacity: row.venue.capacity,
    clubId: row.clubId,
    clubName: row.club.name,
    requestedBy: row.requestedBy,
    purpose: row.purpose,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    headcount: row.headcount,
    requiredFacilities: row.requiredFacilities,
    requirements: row.requirements,
    status: row.status as BookingItem['status'],
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
  };
}

function intervalsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function toIstDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

async function computeConflictSuggestions(
  tx: Prisma.TransactionClient,
  params: {
    venue: { id: string; name: string; building: string; capacity: number };
    startsAt: Date;
    endsAt: Date;
    headcount: number;
    requiredFacilities: string[];
  }
): Promise<BookingConflictSuggestion[]> {
  const MAX_SUGGESTIONS = 3;
  const suggestions: BookingConflictSuggestion[] = [];

  // 1. Other active rooms free at the requested time with enough capacity & required facilities (smallest first)
  const candidateVenues = await tx.venue.findMany({
    where: {
      active: true,
      id: { not: params.venue.id },
      capacity: { gte: params.headcount },
    },
    orderBy: [{ capacity: 'asc' }, { name: 'asc' }],
  });

  const matchingVenues = candidateVenues.filter((v) =>
    params.requiredFacilities.every((fac) => v.facilities.includes(fac))
  );

  if (matchingVenues.length > 0) {
    const busyRows = await tx.booking.findMany({
      where: {
        venueId: { in: matchingVenues.map((v) => v.id) },
        status: 'approved',
        startsAt: { lt: params.endsAt },
        endsAt: { gt: params.startsAt },
      },
      select: { venueId: true },
    });
    const busyVenueIds = new Set(busyRows.map((b) => b.venueId));

    for (const v of matchingVenues) {
      if (suggestions.length >= MAX_SUGGESTIONS) break;
      if (busyVenueIds.has(v.id)) continue;
      suggestions.push({
        kind: 'alternate_venue',
        venueId: v.id,
        venueName: v.name,
        venueBuilding: v.building,
        venueCapacity: v.capacity,
        startsAt: params.startsAt.toISOString(),
        endsAt: params.endsAt.toISOString(),
        reason: `Free at requested time · Capacity ${v.capacity}`,
      });
    }
  }

  if (suggestions.length >= MAX_SUGGESTIONS) {
    return suggestions;
  }

  // 2. Nearest free times of the same duration in the same room on that IST day
  const istDate = toIstDateString(params.startsAt);
  const { startUtc: dayStartUtc, endUtc: dayEndUtc } = getIstDayBoundsUtc(istDate);
  const sameRoomBusy = await tx.booking.findMany({
    where: {
      venueId: params.venue.id,
      status: 'approved',
      startsAt: { lt: dayEndUtc },
      endsAt: { gt: dayStartUtc },
    },
    select: { startsAt: true, endsAt: true },
    orderBy: { startsAt: 'asc' },
  });

  const durationMs = params.endsAt.getTime() - params.startsAt.getTime();
  const stepMs = 30 * 60 * 1000;
  const minFutureMs = Date.now() + 60 * 1000;
  const targetStartMs = params.startsAt.getTime();

  const campusStartMs = new Date(`${istDate}T08:00:00+05:30`).getTime();
  const campusEndMs = new Date(`${istDate}T22:00:00+05:30`).getTime();

  const collectSlots = (windowStartMs: number, windowEndMs: number) => {
    const candidates: Array<{ startMs: number; endMs: number; distance: number }> = [];
    for (let s = windowStartMs; s + durationMs <= windowEndMs; s += stepMs) {
      if (s <= minFutureMs) continue;
      const sDate = new Date(s);
      const eDate = new Date(s + durationMs);
      const overlapsBusy = sameRoomBusy.some((b) => intervalsOverlap(sDate, eDate, b.startsAt, b.endsAt));
      if (!overlapsBusy) {
        candidates.push({ startMs: s, endMs: s + durationMs, distance: Math.abs(s - targetStartMs) });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.startMs - b.startMs);
    return candidates;
  };

  const pickedIntervals: Array<{ startMs: number; endMs: number }> = [];
  const tryPickFrom = (
    candidates: Array<{ startMs: number; endMs: number; distance: number }>,
    allowOverlapPicked: boolean
  ) => {
    for (const c of candidates) {
      if (suggestions.length >= MAX_SUGGESTIONS) break;
      const duplicateStart = pickedIntervals.some((p) => p.startMs === c.startMs);
      if (duplicateStart) continue;
      if (
        !allowOverlapPicked &&
        pickedIntervals.some((p) => c.startMs < p.endMs && c.endMs > p.startMs)
      ) {
        continue;
      }
      pickedIntervals.push({ startMs: c.startMs, endMs: c.endMs });
      suggestions.push({
        kind: 'alternate_time',
        venueId: params.venue.id,
        venueName: params.venue.name,
        venueBuilding: params.venue.building,
        venueCapacity: params.venue.capacity,
        startsAt: new Date(c.startMs).toISOString(),
        endsAt: new Date(c.endMs).toISOString(),
        reason: `Nearest free slot in ${params.venue.name} on ${istDate}`,
      });
    }
  };

  // Prefer campus hours (08:00–22:00 IST) with non-overlapping slots first, then full IST day
  const campusCandidates = collectSlots(campusStartMs, campusEndMs);
  tryPickFrom(campusCandidates, false);
  if (suggestions.length < MAX_SUGGESTIONS) {
    const fullDayCandidates = collectSlots(dayStartUtc.getTime(), dayEndUtc.getTime());
    tryPickFrom(fullDayCandidates, false);
    if (suggestions.length < MAX_SUGGESTIONS) {
      tryPickFrom(campusCandidates, true);
      tryPickFrom(fullDayCandidates, true);
    }
  }

  return suggestions.slice(0, MAX_SUGGESTIONS);
}

export function createBookingService(prisma: PrismaClient, events: EventPublisher) {
  return {
    async listVenues(): Promise<VenueItem[]> {
      const venues = await listActiveVenues(prisma);
      return venues.map((v) => ({
        id: v.id,
        name: v.name,
        building: v.building,
        capacity: v.capacity,
        facilities: v.facilities,
        active: v.active,
      }));
    },

    async getVenueAvailability(
      venueId: string,
      dateStr?: string
    ): Promise<{ venue: VenueItem; date: string; busyBlocks: BusyBlock[] }> {
      const venue = await findVenueById(prisma, venueId);
      if (!venue || !venue.active) {
        throw new AppError(404, 'VENUE_NOT_FOUND', 'Venue not found');
      }

      const { date, startUtc, endUtc } = getIstDayBoundsUtc(dateStr);
      const blocks = await findApprovedBusyBlocks(prisma, venueId, startUtc, endUtc);

      return {
        venue: {
          id: venue.id,
          name: venue.name,
          building: venue.building,
          capacity: venue.capacity,
          facilities: venue.facilities,
          active: venue.active,
        },
        date,
        // Clubs see ONLY busy intervals — never another club's name, purpose, or notes.
        busyBlocks: blocks.map((b) => ({
          startsAt: b.startsAt.toISOString(),
          endsAt: b.endsAt.toISOString(),
        })),
      };
    },

    async requestBooking(
      actor: AuthUser,
      input: CreateBookingInput,
      ip?: string
    ): Promise<BookingItem> {
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);

      if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
        throw new AppError(400, 'INVALID_TIME_RANGE', 'Invalid start or end timestamp');
      }
      if (startsAt.getTime() <= Date.now()) {
        throw new AppError(400, 'BOOKING_IN_PAST', 'Booking start time must be in the future');
      }
      const durationMs = endsAt.getTime() - startsAt.getTime();
      if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
        throw new AppError(
          400,
          'INVALID_DURATION',
          'Booking duration must be between 30 minutes and 12 hours'
        );
      }

      const created = await withRetryTx(prisma, async (tx) => {
        const club = await findClubByOwner(tx, actor.id);
        if (!club) {
          throw new AppError(403, 'CLUB_PROFILE_REQUIRED', 'Only club accounts can request bookings');
        }

        const venue = await findVenueById(tx, input.venueId);
        if (!venue || !venue.active) {
          throw new AppError(404, 'VENUE_NOT_FOUND', 'Venue not found or inactive');
        }

        if (input.headcount > venue.capacity) {
          throw new AppError(
            400,
            'EXCEEDS_CAPACITY',
            `Headcount (${input.headcount}) exceeds venue capacity (${venue.capacity})`
          );
        }

        const missingFacilities = input.requiredFacilities.filter(
          (f) => !venue.facilities.includes(f)
        );
        if (missingFacilities.length > 0) {
          throw new AppError(
            400,
            'FACILITIES_UNAVAILABLE',
            `Venue does not offer required facilities: ${missingFacilities.join(', ')}`
          );
        }

        // Check for overlap against ALREADY approved bookings (overlapping pending requests are allowed)
        const approvedOverlap = await tx.booking.findFirst({
          where: {
            venueId: venue.id,
            status: 'approved',
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
          select: { id: true },
        });
        if (approvedOverlap) {
          const suggestions = await computeConflictSuggestions(tx, {
            venue,
            startsAt,
            endsAt,
            headcount: input.headcount,
            requiredFacilities: input.requiredFacilities,
          });
          throw new AppError(
            409,
            'BOOKING_CONFLICT',
            'This slot overlaps an already approved booking for the selected venue',
            { suggestions }
          );
        }

        const booking = await tx.booking.create({
          data: {
            venueId: venue.id,
            clubId: club.id,
            requestedBy: actor.id,
            purpose: input.purpose,
            startsAt,
            endsAt,
            headcount: input.headcount,
            requiredFacilities: input.requiredFacilities,
            requirements: input.requirements ?? null,
            status: 'pending',
          },
          include: BOOKING_INCLUDE,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'booking.requested',
          entityType: 'booking',
          entityId: booking.id,
          data: {
            venueId: venue.id,
            clubId: club.id,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            headcount: input.headcount,
          },
          ip,
        });

        return mapBooking(booking);
      });

      events.emit('booking.requested', {
        bookingId: created.id,
        venueId: created.venueId,
        clubId: created.clubId,
      });

      return created;
    },

    async listBookings(actor: AuthUser, filters: BookingListQuery): Promise<BookingItem[]> {
      const isAdmin = actor.permissions.includes(PERMISSIONS.BOOKING_APPROVE);

      if (!isAdmin) {
        const club = await findClubByOwner(prisma, actor.id);
        if (!club) return [];
        const rows = await listBookingsQuery(prisma, { ...filters, clubId: club.id });
        return rows.map(mapBooking);
      }

      const rows = await listBookingsQuery(prisma, filters);
      // Compute clash warnings for pending bookings across all active (approved + pending) bookings
      const activeBookings = await prisma.booking.findMany({
        where: { status: { in: ['approved', 'pending'] } },
        select: { id: true, venueId: true, startsAt: true, endsAt: true, status: true },
      });

      return rows.map((row) => {
        const item = mapBooking(row);
        if (row.status === 'pending') {
          let clashesWithApproved = false;
          let overlappingPendingCount = 0;
          for (const other of activeBookings) {
            if (other.id === row.id || other.venueId !== row.venueId) continue;
            if (!intervalsOverlap(row.startsAt, row.endsAt, other.startsAt, other.endsAt)) continue;
            if (other.status === 'approved') {
              clashesWithApproved = true;
            } else if (other.status === 'pending') {
              overlappingPendingCount += 1;
            }
          }
          item.clashesWithApproved = clashesWithApproved;
          item.overlappingPendingCount = overlappingPendingCount;
        }
        return item;
      });
    },

    async approveBooking(
      actor: AuthUser,
      bookingId: string,
      note?: string,
      ip?: string
    ): Promise<BookingItem> {
      try {
        const approved = await withRetryTx(prisma, async (tx) => {
          const locked = await tx.$queryRaw<
            Array<{ id: string; venue_id: string; status: string }>
          >`
            SELECT id, venue_id, status
            FROM bookings
            WHERE id = ${bookingId}::uuid
            FOR UPDATE
          `;

          const row = locked[0];
          if (!row) {
            throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
          }
          if (row.status !== 'pending') {
            throw new AppError(
              409,
              'INVALID_BOOKING_STATUS',
              `Cannot approve a booking with status "${row.status}"`
            );
          }

          const updated = await tx.booking.update({
            where: { id: bookingId },
            data: {
              status: 'approved',
              decidedBy: actor.id,
              decidedAt: new Date(),
              decisionNote: note ?? null,
            },
            include: BOOKING_INCLUDE,
          });

          await writeAuditLog(tx, {
            actorId: actor.id,
            action: 'booking.approved',
            entityType: 'booking',
            entityId: bookingId,
            data: {
              venueId: row.venue_id,
              note: note ?? null,
            },
            ip,
          });

          return mapBooking(updated);
        });

        events.emit('booking.approved', {
          bookingId: approved.id,
          venueId: approved.venueId,
          actorId: actor.id,
        });

        return approved;
      } catch (err) {
        if (getPgErrorCode(err) === '23P01') {
          throw new AppError(
            409,
            'BOOKING_CONFLICT',
            'Another booking for this venue and time slot has already been approved'
          );
        }
        throw err;
      }
    },

    async rejectBooking(
      actor: AuthUser,
      bookingId: string,
      note: string,
      ip?: string
    ): Promise<BookingItem> {
      const rejected = await withRetryTx(prisma, async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string; venue_id: string; status: string }>
        >`
          SELECT id, venue_id, status
          FROM bookings
          WHERE id = ${bookingId}::uuid
          FOR UPDATE
        `;

        const row = locked[0];
        if (!row) {
          throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
        }
        if (row.status !== 'pending') {
          throw new AppError(
            409,
            'INVALID_BOOKING_STATUS',
            `Cannot reject a booking with status "${row.status}"`
          );
        }

        const updated = await tx.booking.update({
          where: { id: bookingId },
          data: {
            status: 'rejected',
            decidedBy: actor.id,
            decidedAt: new Date(),
            decisionNote: note,
          },
          include: BOOKING_INCLUDE,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'booking.rejected',
          entityType: 'booking',
          entityId: bookingId,
          data: { venueId: row.venue_id, note },
          ip,
        });

        return mapBooking(updated);
      });

      events.emit('booking.rejected', {
        bookingId: rejected.id,
        venueId: rejected.venueId,
        actorId: actor.id,
      });

      return rejected;
    },

    async cancelBooking(
      actor: AuthUser,
      bookingId: string,
      note?: string,
      ip?: string
    ): Promise<BookingItem> {
      const isAdmin = actor.permissions.includes(PERMISSIONS.BOOKING_APPROVE);

      const cancelled = await withRetryTx(prisma, async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string; venue_id: string; club_id: string; status: string }>
        >`
          SELECT id, venue_id, club_id, status
          FROM bookings
          WHERE id = ${bookingId}::uuid
          FOR UPDATE
        `;

        const row = locked[0];
        if (!row) {
          throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
        }

        if (!isAdmin) {
          const club = await findClubByOwner(tx, actor.id);
          // Another owner's record returns 404
          if (!club || club.id !== row.club_id) {
            throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
          }
        }

        if (row.status !== 'pending' && row.status !== 'approved') {
          throw new AppError(
            409,
            'INVALID_BOOKING_STATUS',
            `Cannot cancel a booking with status "${row.status}"`
          );
        }

        const updated = await tx.booking.update({
          where: { id: bookingId },
          data: {
            status: 'cancelled',
            decidedBy: isAdmin ? actor.id : undefined,
            decidedAt: isAdmin ? new Date() : undefined,
            decisionNote: note ?? undefined,
          },
          include: BOOKING_INCLUDE,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'booking.cancelled',
          entityType: 'booking',
          entityId: bookingId,
          data: {
            venueId: row.venue_id,
            previousStatus: row.status,
            note: note ?? null,
          },
          ip,
        });

        return mapBooking(updated);
      });

      events.emit('booking.cancelled', {
        bookingId: cancelled.id,
        venueId: cancelled.venueId,
        actorId: actor.id,
      });

      return cancelled;
    },
  };
}
