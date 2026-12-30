import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { SESSION_COOKIE_NAME } from '../../src/lib/crypto.js';
import { assertAllDbInvariants } from '../helpers/invariants.js';
import {
  createTestApp,
  createTestPrisma,
  resetAndSeedTestDb,
  TEST_SEED_PASSWORD,
} from '../helpers/test-db.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const found = list.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error('Expected session cookie');
  return found.split(';')[0]!;
}

async function login(app: Express, email: string) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_SEED_PASSWORD });
  expect(res.status).toBe(200);
  return extractCookie(res.headers['set-cookie']);
}

function futureSlot(daysAhead: number, startHourUtc: number, durationHours: number) {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + daysAhead);
  base.setUTCHours(startHourUtc, 0, 0, 0);
  const end = new Date(base.getTime() + durationHours * 60 * 60 * 1000);
  return { startsAt: base.toISOString(), endsAt: end.toISOString() };
}

describe('Part A: Venues & Room Bookings (fest_test)', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(() => {
    prisma = createTestPrisma();
    app = createTestApp(prisma);
  });

  beforeEach(async () => {
    await resetAndSeedTestDb(prisma);
  });

  afterEach(async () => {
    await assertAllDbInvariants(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('enforces validation, club ownership (404 on other club cancel), role checks, and private busy blocks', async () => {
    const club1 = await login(app, 'club1@fest.test');
    const club2 = await login(app, 'club2@fest.test');
    const student = await login(app, 'student1@fest.test');
    const vendor = await login(app, 'vendor1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    // Anonymous rejected
    expect((await request(app).get('/api/venues')).status).toBe(401);
    expect((await request(app).get('/api/bookings')).status).toBe(401);

    const venuesRes = await request(app).get('/api/venues').set('Cookie', club1);
    expect(venuesRes.status).toBe(200);
    const room = venuesRes.body.data.venues.find((v: { name: string }) => v.name === 'Room 201');
    expect(room).toBeTruthy();

    // Student & vendor cannot request bookings or list bookings
    const slot = futureSlot(2, 5, 2);
    for (const c of [student, vendor]) {
      expect(
        (
          await request(app)
            .post('/api/bookings')
            .set('Cookie', c)
            .send({
              venueId: room.id,
              purpose: 'Unauthorized booking',
              ...slot,
              headcount: 10,
              requiredFacilities: [],
            })
        ).status
      ).toBe(403);
      expect((await request(app).get('/api/bookings').set('Cookie', c)).status).toBe(403);
    }

    // Invalid duration (<30m), exceeds capacity, missing facility rejected
    expect(
      (
        await request(app)
          .post('/api/bookings')
          .set('Cookie', club1)
          .send({
            venueId: room.id,
            purpose: 'Too short',
            startsAt: slot.startsAt,
            endsAt: new Date(new Date(slot.startsAt).getTime() + 15 * 60 * 1000).toISOString(),
            headcount: 10,
            requiredFacilities: [],
          })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/bookings')
          .set('Cookie', club1)
          .send({
            venueId: room.id,
            purpose: 'Over capacity',
            ...slot,
            headcount: room.capacity + 1,
            requiredFacilities: [],
          })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/bookings')
          .set('Cookie', club1)
          .send({
            venueId: room.id,
            purpose: 'Missing stage',
            ...slot,
            headcount: 20,
            requiredFacilities: ['stage'],
          })
      ).status
    ).toBe(400);

    // Valid overlapping pending requests from two clubs BOTH succeed
    const b1 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club1)
      .send({
        venueId: room.id,
        purpose: 'Club 1 Secret Rehearsal',
        ...slot,
        headcount: 30,
        requiredFacilities: ['projector'],
      });
    expect(b1.status).toBe(201);

    const b2 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club2)
      .send({
        venueId: room.id,
        purpose: 'Club 2 Robotics Demo',
        ...slot,
        headcount: 25,
        requiredFacilities: ['whiteboard'],
      });
    expect(b2.status).toBe(201);

    // Club1 sees only its own booking; Club2 trying to cancel Club1's booking gets 404
    const club1List = await request(app).get('/api/bookings').set('Cookie', club1);
    expect(club1List.body.data.bookings).toHaveLength(1);
    expect(club1List.body.data.bookings[0].id).toBe(b1.body.data.booking.id);

    const crossCancel = await request(app)
      .post(`/api/bookings/${b1.body.data.booking.id}/cancel`)
      .set('Cookie', club2)
      .send({});
    expect(crossCancel.status).toBe(404);

    // Non-admin cannot approve/reject
    expect(
      (
        await request(app)
          .post(`/api/bookings/${b1.body.data.booking.id}/approve`)
          .set('Cookie', club1)
          .send({})
      ).status
    ).toBe(403);

    // Admin sees clash warning on pending bookings
    const adminList = await request(app).get('/api/bookings').set('Cookie', admin);
    expect(adminList.body.data.bookings).toHaveLength(2);
    expect(adminList.body.data.bookings[0].overlappingPendingCount).toBe(1);

    // Admin approves b1
    const approve1 = await request(app)
      .post(`/api/bookings/${b1.body.data.booking.id}/approve`)
      .set('Cookie', admin)
      .send({ note: 'Approved first' });
    expect(approve1.status).toBe(200);

    // Availability shows busy block WITHOUT revealing Club 1's name or purpose
    const dateIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(slot.startsAt));
    const avail = await request(app)
      .get(`/api/venues/${room.id}/availability?date=${dateIst}`)
      .set('Cookie', club2);
    expect(avail.status).toBe(200);
    expect(avail.body.data.busyBlocks).toHaveLength(1);
    expect(Object.keys(avail.body.data.busyBlocks[0]).sort()).toEqual(['endsAt', 'startsAt']);

    // Approving overlapping b2 maps PostgreSQL 23P01 -> 409 BOOKING_CONFLICT
    const approve2 = await request(app)
      .post(`/api/bookings/${b2.body.data.booking.id}/approve`)
      .set('Cookie', admin)
      .send({});
    expect(approve2.status).toBe(409);
    expect(approve2.body.error.code).toBe('BOOKING_CONFLICT');

    // Reject requires a note
    expect(
      (
        await request(app)
          .post(`/api/bookings/${b2.body.data.booking.id}/reject`)
          .set('Cookie', admin)
          .send({})
      ).status
    ).toBe(400);

    const reject2 = await request(app)
      .post(`/api/bookings/${b2.body.data.booking.id}/reject`)
      .set('Cookie', admin)
      .send({ note: 'Slot already approved for another club' });
    expect(reject2.status).toBe(200);
    expect(reject2.body.data.booking.status).toBe('rejected');

    // Owner club can cancel its own approved booking
    const cancel1 = await request(app)
      .post(`/api/bookings/${b1.body.data.booking.id}/cancel`)
      .set('Cookie', club1)
      .send({});
    expect(cancel1.status).toBe(200);
    expect(cancel1.body.data.booking.status).toBe('cancelled');
  });

  it('concurrency #1: 20 overlapping pending bookings approved in parallel -> exactly 1 succeeds', async () => {
    const club1 = await login(app, 'club1@fest.test');
    const admin = await login(app, 'admin@fest.test');

    const venue = await prisma.venue.findFirstOrThrow({ where: { name: 'Main Auditorium' } });
    const slot = futureSlot(3, 6, 2);

    const bookingIds: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await request(app)
        .post('/api/bookings')
        .set('Cookie', club1)
        .send({
          venueId: venue.id,
          purpose: `Parallel Booking Request #${i + 1}`,
          ...slot,
          headcount: 50,
          requiredFacilities: ['stage'],
        });
      expect(res.status).toBe(201);
      bookingIds.push(res.body.data.booking.id);
    }

    const results = await Promise.all(
      bookingIds.map((id) =>
        request(app).post(`/api/bookings/${id}/approve`).set('Cookie', admin).send({})
      )
    );

    const successes = results.filter((r) => r.status === 200);
    const conflicts = results.filter(
      (r) => r.status === 409 && r.body.error.code === 'BOOKING_CONFLICT'
    );

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(19);

    const approvedInDb = await prisma.booking.count({
      where: { venueId: venue.id, status: 'approved' },
    });
    expect(approvedInDb).toBe(1);
  });

  it('smart conflict suggestions: returns up to 3 free alternate rooms (smallest first), then nearest free times in same room', async () => {
    const club1 = await login(app, 'club1@fest.test');
    const club2 = await login(app, 'club2@fest.test');
    const admin = await login(app, 'admin@fest.test');

    const venues = await prisma.venue.findMany({ orderBy: { capacity: 'asc' } });
    const room201 = venues.find((v) => v.name === 'Room 201')!;
    const auditorium = venues.find((v) => v.name === 'Main Auditorium')!;

    // Pick tomorrow 10:00-12:00 IST (04:30-06:30 UTC)
    const tomorrowIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
    const slotStart = new Date(`${tomorrowIst}T10:00:00+05:30`).toISOString();
    const slotEnd = new Date(`${tomorrowIst}T12:00:00+05:30`).toISOString();

    // Case 1: Approve Room 201, then request conflicting booking needing capacity 45 & projector
    const b1 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club1)
      .send({
        venueId: room201.id,
        purpose: 'Approved Room 201 Workshop',
        startsAt: slotStart,
        endsAt: slotEnd,
        headcount: 45,
        requiredFacilities: ['projector'],
      });
    expect(b1.status).toBe(201);
    expect(
      (await request(app).post(`/api/bookings/${b1.body.data.booking.id}/approve`).set('Cookie', admin).send({}))
        .status
    ).toBe(200);

    const conflict1 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club2)
      .send({
        venueId: room201.id,
        purpose: 'Conflicting Room 201 Workshop',
        startsAt: slotStart,
        endsAt: slotEnd,
        headcount: 45,
        requiredFacilities: ['projector'],
      });
    expect(conflict1.status).toBe(409);
    expect(conflict1.body.error.code).toBe('BOOKING_CONFLICT');
    const suggestions1 = conflict1.body.error.details?.suggestions as Array<{
      kind: string;
      venueId: string;
      venueName: string;
      venueCapacity: number;
      startsAt: string;
      endsAt: string;
    }>;
    expect(Array.isArray(suggestions1)).toBe(true);
    expect(suggestions1.length).toBeGreaterThanOrEqual(2);
    expect(suggestions1.length).toBeLessThanOrEqual(3);

    const altVenues = suggestions1.filter((s) => s.kind === 'alternate_venue');
    expect(altVenues.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < altVenues.length; i += 1) {
      expect(altVenues[i]!.venueCapacity).toBeGreaterThanOrEqual(altVenues[i - 1]!.venueCapacity);
    }
    expect(altVenues.every((s) => s.venueCapacity >= 45 && s.venueId !== room201.id)).toBe(true);

    // Case 2: Approve Main Auditorium (500 cap, stage), then conflict needing 400 cap + stage
    // No other room qualifies -> returns up to 3 nearest free times in Main Auditorium on that day
    const b2 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club1)
      .send({
        venueId: auditorium.id,
        purpose: 'Approved Main Auditorium Keynote',
        startsAt: slotStart,
        endsAt: slotEnd,
        headcount: 400,
        requiredFacilities: ['stage'],
      });
    expect(b2.status).toBe(201);
    expect(
      (await request(app).post(`/api/bookings/${b2.body.data.booking.id}/approve`).set('Cookie', admin).send({}))
        .status
    ).toBe(200);

    const conflict2 = await request(app)
      .post('/api/bookings')
      .set('Cookie', club2)
      .send({
        venueId: auditorium.id,
        purpose: 'Conflicting Main Auditorium Concert',
        startsAt: slotStart,
        endsAt: slotEnd,
        headcount: 400,
        requiredFacilities: ['stage'],
      });
    expect(conflict2.status).toBe(409);
    expect(conflict2.body.error.code).toBe('BOOKING_CONFLICT');
    const suggestions2 = conflict2.body.error.details?.suggestions as Array<{
      kind: string;
      venueId: string;
      startsAt: string;
      endsAt: string;
    }>;
    expect(suggestions2).toHaveLength(3);
    expect(suggestions2.every((s) => s.kind === 'alternate_time' && s.venueId === auditorium.id)).toBe(true);

    // Applying the first suggestion submits cleanly with 201
    const first = suggestions2[0]!;
    const retry = await request(app)
      .post('/api/bookings')
      .set('Cookie', club2)
      .send({
        venueId: first.venueId,
        purpose: 'Rescheduled Main Auditorium Concert',
        startsAt: first.startsAt,
        endsAt: first.endsAt,
        headcount: 400,
        requiredFacilities: ['stage'],
      });
    expect(retry.status).toBe(201);
  });
});
