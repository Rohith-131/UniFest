import type { PrismaClient } from '@prisma/client';
import { buildAuthUser } from '../src/middleware/auth.js';
import { AUTH_USER_INCLUDE } from '../src/modules/auth/queries.js';
import { createGuestService } from '../src/modules/guests/service.js';
import { createCheckinService } from '../src/modules/checkins/service.js';
import { getIstDateString } from '../src/lib/tokens.js';
import type { EventPublisher } from '../src/events/bus.js';

const noopEvents: EventPublisher = {
  emit: () => {},
};

function istDayOffset(daysOffset: number): string {
  return getIstDateString(new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000));
}

function istTimestamp(daysOffset: number, hourIst: number, minuteIst = 0): Date {
  const day = istDayOffset(daysOffset);
  return new Date(
    `${day}T${String(hourIst).padStart(2, '0')}:${String(minuteIst).padStart(2, '0')}:00+05:30`
  );
}

async function loadAuthUser(prisma: PrismaClient, email: string) {
  const raw = await prisma.user.findUniqueOrThrow({
    where: { email },
    include: AUTH_USER_INCLUDE,
  });
  return buildAuthUser(raw);
}

export async function seedSlice3Activity(
  prisma: PrismaClient,
  keys: { passPrivateKey: string; passPublicKey: string }
): Promise<{ seededGuests: boolean; seededCheckins: boolean }> {
  const festStartDate = istDayOffset(-2);
  const festEndDate = istDayOffset(2);

  const guestService = createGuestService(prisma, noopEvents, {
    passPrivateKey: keys.passPrivateKey,
    festStartDate,
    festEndDate,
  });

  const [admin, club1, club2, student1, student2] = await Promise.all([
    loadAuthUser(prisma, 'admin@fest.test'),
    loadAuthUser(prisma, 'club1@fest.test'),
    loadAuthUser(prisma, 'club2@fest.test'),
    loadAuthUser(prisma, 'student1@fest.test'),
    loadAuthUser(prisma, 'student2@fest.test'),
  ]);

  let seededGuests = false;
  let nehaPassToken: string | null = null;
  let devPassToken: string | null = null;

  if ((await prisma.guestInvitation.count()) === 0) {
    // 1. Invited (not yet responded) VIP guest by admin
    const kavita = await guestService.createInvitation(admin, {
      name: 'Dr. Kavita Rao',
      email: 'kavita.rao@guest.test',
      kind: 'guest',
    });
    await guestService.updateItinerary(admin, kavita.invitation.id, {
      items: [
        {
          kind: 'arrival',
          title: 'Keynote Guest Reception',
          startsAt: istTimestamp(1, 9, 30).toISOString(),
          location: 'Main Gate VIP Desk',
          notes: 'Escort to Central Block lounge',
        },
        {
          kind: 'hospitality',
          title: 'Faculty Lunch',
          startsAt: istTimestamp(1, 13, 0).toISOString(),
          location: 'Senate Dining Hall',
        },
      ],
    });

    // 2. Accepted performer by club1 (not yet checked in today)
    const arjun = await guestService.createInvitation(club1, {
      name: 'Arjun Kapoor',
      email: 'arjun.kapoor@performer.test',
      kind: 'performer',
    });
    await guestService.updateItinerary(club1, arjun.invitation.id, {
      items: [
        {
          kind: 'arrival',
          title: 'Artist Check-in',
          startsAt: istTimestamp(0, 14, 0).toISOString(),
          location: 'Backstage Gate B',
        },
        {
          kind: 'rehearsal',
          title: 'Main Stage Soundcheck',
          startsAt: istTimestamp(0, 16, 0).toISOString(),
          location: 'Main Auditorium',
        },
        {
          kind: 'performance',
          title: 'Headline Acoustic Set',
          startsAt: istTimestamp(0, 19, 30).toISOString(),
          location: 'Main Auditorium',
        },
        {
          kind: 'departure',
          title: 'Airport Shuttle',
          startsAt: istTimestamp(1, 10, 0).toISOString(),
          location: 'Main Gate',
        },
      ],
    });
    await guestService.respondToInvitation(arjun.linkToken, { decision: 'accept' });

    // 3. Accepted & checked-in performer by club1
    const neha = await guestService.createInvitation(club1, {
      name: 'Neha Bhatia',
      email: 'neha.bhatia@performer.test',
      kind: 'performer',
    });
    await guestService.updateItinerary(club1, neha.invitation.id, {
      items: [
        {
          kind: 'transport',
          title: 'Campus Pickup Van',
          startsAt: istTimestamp(0, 10, 0).toISOString(),
          location: 'Station Terminal 2',
        },
        {
          kind: 'rehearsal',
          title: 'Band Mic Check',
          startsAt: istTimestamp(0, 15, 0).toISOString(),
          location: 'Main Auditorium',
        },
        {
          kind: 'performance',
          title: 'Indie Fusion Showcase',
          startsAt: istTimestamp(0, 18, 0).toISOString(),
          location: 'Main Auditorium',
        },
      ],
    });
    const nehaAccepted = await guestService.respondToInvitation(neha.linkToken, {
      decision: 'accept',
    });
    nehaPassToken = nehaAccepted.pass?.token ?? null;

    // 4. Accepted & checked-in guest by club2
    const dev = await guestService.createInvitation(club2, {
      name: 'Prof. Dev Sen',
      email: 'dev.sen@guest.test',
      kind: 'guest',
    });
    await guestService.updateItinerary(club2, dev.invitation.id, {
      items: [
        {
          kind: 'arrival',
          title: 'Robotics Judge Welcome',
          startsAt: istTimestamp(0, 9, 0).toISOString(),
          location: 'Innovation Center Lobby',
        },
        {
          kind: 'hospitality',
          title: 'Refreshments & Briefing',
          startsAt: istTimestamp(0, 11, 0).toISOString(),
          location: 'Turing Seminar Hall',
        },
      ],
    });
    const devAccepted = await guestService.respondToInvitation(dev.linkToken, {
      decision: 'accept',
    });
    devPassToken = devAccepted.pass?.token ?? null;

    seededGuests = true;
  }

  // Ensure student passes exist via service
  const s1Pass = await guestService.getOrIssueStudentPass(student1);
  const s2Pass = await guestService.getOrIssueStudentPass(student2);

  let seededCheckins = false;
  if ((await prisma.checkin.count()) === 0) {
    // Inject historical clocks strictly inside seeding (never from HTTP)
    const checkinDayMinus2 = createCheckinService(prisma, noopEvents, {
      passPublicKey: keys.passPublicKey,
      clock: () => istTimestamp(-2, 10, 15),
    });
    const checkinDayMinus1 = createCheckinService(prisma, noopEvents, {
      passPublicKey: keys.passPublicKey,
      clock: () => istTimestamp(-1, 11, 30),
    });
    const checkinToday = createCheckinService(prisma, noopEvents, {
      passPublicKey: keys.passPublicKey,
      clock: () => new Date(),
    });

    // Day -2 admissions
    if (s1Pass.token) {
      await checkinDayMinus2.scanPass(admin, { token: s1Pass.token, gate: 'Main Gate' });
    }
    if (nehaPassToken) {
      await checkinDayMinus2.scanPass(admin, { token: nehaPassToken, gate: 'VIP Gate' });
    }

    // Day -1 admissions
    if (s1Pass.token) {
      await checkinDayMinus1.scanPass(student1, { token: s1Pass.token, gate: 'Main Gate' });
    }
    if (s2Pass.token) {
      await checkinDayMinus1.scanPass(student1, { token: s2Pass.token, gate: 'North Gate' });
    }
    if (nehaPassToken) {
      await checkinDayMinus1.scanPass(admin, { token: nehaPassToken, gate: 'VIP Gate' });
    }
    if (devPassToken) {
      await checkinDayMinus1.scanPass(admin, { token: devPassToken, gate: 'Auditorium Gate' });
    }

    // Today admissions (student2 & Arjun left un-admitted today for live gate demo)
    if (s1Pass.token) {
      await checkinToday.scanPass(admin, { token: s1Pass.token, gate: 'Main Gate' });
    }
    if (nehaPassToken) {
      await checkinToday.scanPass(student1, { token: nehaPassToken, gate: 'VIP Gate' });
    }
    if (devPassToken) {
      await checkinToday.scanPass(student1, { token: devPassToken, gate: 'Main Gate' });
    }

    seededCheckins = true;
  }

  return { seededGuests, seededCheckins };
}
