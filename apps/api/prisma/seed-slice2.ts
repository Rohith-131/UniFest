import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { buildAuthUser } from '../src/middleware/auth.js';
import { AUTH_USER_INCLUDE } from '../src/modules/auth/queries.js';
import { createBookingService } from '../src/modules/bookings/service.js';
import { createWalletService } from '../src/modules/wallet/service.js';
import { createPaymentService } from '../src/modules/payments/service.js';
import { createReceiptService } from '../src/modules/receipts/service.js';
import type { EventPublisher } from '../src/events/bus.js';

const noopEvents: EventPublisher = {
  emit: () => {},
};

function istFutureIso(daysAhead: number, hourIst: number, minuteIst = 0): string {
  const nowIst = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const datePart = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(nowIst);
  const hh = String(hourIst).padStart(2, '0');
  const mm = String(minuteIst).padStart(2, '0');
  return new Date(`${datePart}T${hh}:${mm}:00+05:30`).toISOString();
}

async function loadAuthUser(prisma: PrismaClient, email: string) {
  const raw = await prisma.user.findUniqueOrThrow({
    where: { email },
    include: AUTH_USER_INCLUDE,
  });
  return buildAuthUser(raw);
}

export async function seedSlice2Activity(
  prisma: PrismaClient,
  secrets: { paySecret: string; receiptSecret: string }
): Promise<{ seededBookings: boolean; seededPayments: boolean }> {
  const bookingService = createBookingService(prisma, noopEvents);
  const walletService = createWalletService(prisma, noopEvents, secrets.receiptSecret);
  const paymentService = createPaymentService(prisma, noopEvents, secrets);
  const receiptService = createReceiptService(prisma, noopEvents, secrets.receiptSecret);

  const [admin, club1, club2, student1, student2, vendor1, vendor2] = await Promise.all([
    loadAuthUser(prisma, 'admin@fest.test'),
    loadAuthUser(prisma, 'club1@fest.test'),
    loadAuthUser(prisma, 'club2@fest.test'),
    loadAuthUser(prisma, 'student1@fest.test'),
    loadAuthUser(prisma, 'student2@fest.test'),
    loadAuthUser(prisma, 'vendor1@fest.test'),
    loadAuthUser(prisma, 'vendor2@fest.test'),
  ]);

  let seededBookings = false;
  if ((await prisma.booking.count()) === 0) {
    const auditorium = await prisma.venue.findUniqueOrThrow({ where: { name: 'Main Auditorium' } });
    const seminar = await prisma.venue.findUniqueOrThrow({ where: { name: 'Turing Seminar Hall' } });
    const room201 = await prisma.venue.findUniqueOrThrow({ where: { name: 'Room 201' } });

    // 1. Approved booking (tomorrow 10:00-12:00 IST)
    const approvedReq = await bookingService.requestBooking(club1, {
      venueId: auditorium.id,
      purpose: 'Opening Concert Soundcheck',
      startsAt: istFutureIso(1, 10, 0),
      endsAt: istFutureIso(1, 12, 0),
      headcount: 250,
      requiredFacilities: ['stage', 'sound_system'],
      requirements: 'Full stage monitor setup',
    });
    await bookingService.approveBooking(admin, approvedReq.id, 'Confirmed for opening concert');

    // 2. Pending booking (tomorrow 14:00-16:00 IST)
    await bookingService.requestBooking(club2, {
      venueId: seminar.id,
      purpose: 'Autonomous Drone Tech Talk',
      startsAt: istFutureIso(1, 14, 0),
      endsAt: istFutureIso(1, 16, 0),
      headcount: 120,
      requiredFacilities: ['projector', 'podium'],
    });

    // 3. Rejected booking (day+2 10:00-12:00 IST)
    const rejectedReq = await bookingService.requestBooking(club1, {
      venueId: room201.id,
      purpose: 'Acoustic Jam Practice',
      startsAt: istFutureIso(2, 10, 0),
      endsAt: istFutureIso(2, 12, 0),
      headcount: 40,
      requiredFacilities: ['ac'],
    });
    await bookingService.rejectBooking(
      admin,
      rejectedReq.id,
      'Room 201 reserved for academic briefing; please pick Studio Room 105'
    );

    // 4 & 5. Two clashing pending bookings (day+2 15:00-17:00 IST, Main Auditorium)
    await bookingService.requestBooking(club1, {
      venueId: auditorium.id,
      purpose: 'Battle of the Bands Finals',
      startsAt: istFutureIso(2, 15, 0),
      endsAt: istFutureIso(2, 17, 0),
      headcount: 450,
      requiredFacilities: ['stage', 'sound_system', 'green_room'],
    });
    await bookingService.requestBooking(club2, {
      venueId: auditorium.id,
      purpose: 'RoboWars Exhibition Arena',
      startsAt: istFutureIso(2, 15, 0),
      endsAt: istFutureIso(2, 17, 0),
      headcount: 300,
      requiredFacilities: ['stage', 'projector'],
    });

    seededBookings = true;
  }

  let seededPayments = false;
  if ((await prisma.ledgerTransaction.count()) === 0) {
    // Student top-ups (student1 well funded; student2 ends with low balance ₹50 after a ₹100 purchase)
    const t1 = await walletService.createTopup(student1, { amount: 250000 }); // ₹2,500
    await walletService.confirmTopup(student1, t1.id, { outcome: 'success' }, crypto.randomUUID());

    const t2 = await walletService.createTopup(student2, { amount: 15000 }); // ₹150
    await walletService.confirmTopup(student2, t2.id, { outcome: 'success' }, crypto.randomUUID());

    // 15 payments through Payment Request QR + Student Authorise services
    const paymentPlan: Array<{
      vendor: typeof vendor1;
      student: typeof student1;
      amount: number;
      note: string;
      verify: boolean;
    }> = [
      { vendor: vendor1, student: student1, amount: 4500, note: '2 Masala Chai', verify: true },
      { vendor: vendor1, student: student1, amount: 8000, note: 'Pani Puri + Bhel', verify: true },
      { vendor: vendor2, student: student1, amount: 12000, note: 'Iced Hazelnut Latte', verify: true },
      { vendor: vendor1, student: student1, amount: 6000, note: 'Samosa Chaat', verify: true },
      { vendor: vendor2, student: student1, amount: 9500, note: 'Cold Brew Tonic', verify: true },
      { vendor: vendor1, student: student1, amount: 5000, note: 'Cutting Chai x2', verify: true },
      { vendor: vendor2, student: student1, amount: 14000, note: 'Caramel Frappe', verify: true },
      { vendor: vendor1, student: student1, amount: 7500, note: 'Aloo Tikki Plate', verify: true },
      { vendor: vendor2, student: student1, amount: 11000, note: 'Mocha Chill', verify: true },
      { vendor: vendor1, student: student1, amount: 9000, note: 'Vada Pav Combo', verify: true },
      { vendor: vendor2, student: student1, amount: 8500, note: 'Classic Cold Coffee', verify: false },
      { vendor: vendor1, student: student1, amount: 6500, note: 'Kulfi Falooda', verify: false },
      { vendor: vendor2, student: student1, amount: 13000, note: 'Matcha Iced Latte', verify: false },
      { vendor: vendor1, student: student2, amount: 10000, note: 'Chaat Platter', verify: true },
      { vendor: vendor1, student: student1, amount: 7000, note: 'Dahi Puri (to reverse)', verify: false },
    ];

    let lastVendor1TxId: string | null = null;

    for (const item of paymentPlan) {
      const created = await paymentService.createPaymentRequest(item.vendor, {
        amount: item.amount,
        note: item.note,
        createKey: crypto.randomUUID(),
      });
      const paid = await paymentService.authorisePayment(
        item.student,
        created.paymentRequest.id,
        { token: created.token, expectedAmount: item.amount },
        crypto.randomUUID()
      );
      if (item.verify) {
        await receiptService.verifyReceipt(item.vendor, { token: paid.receiptToken });
      }
      if (item.vendor.id === vendor1.id) {
        lastVendor1TxId = paid.transactionId;
      }
    }

    // 1 reversal through receiptService.reversePayment
    if (lastVendor1TxId) {
      await receiptService.reversePayment(
        vendor1,
        lastVendor1TxId,
        { reason: 'Item sold out at counter' },
        crypto.randomUUID()
      );
    }

    seededPayments = true;
  }

  return { seededBookings, seededPayments };
}
