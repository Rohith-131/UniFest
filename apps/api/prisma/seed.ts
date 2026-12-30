import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { seedDemoData } from './seed-lib.js';
import { seedSlice2Activity } from './seed-slice2.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.error('Refusing to seed demo data: DEMO_MODE must be set to "true".');
    process.exit(1);
  }

  const seedPassword = process.env.SEED_PASSWORD;
  const paySecret = process.env.PAY_SECRET;
  const receiptSecret = process.env.RECEIPT_SECRET;
  if (!seedPassword || seedPassword.length < 10) {
    console.error('SEED_PASSWORD must be set and at least 10 characters when DEMO_MODE=true.');
    process.exit(1);
  }
  if (!paySecret || !receiptSecret) {
    console.error('PAY_SECRET and RECEIPT_SECRET must be set to seed Slice 2 activity.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    await seedDemoData(prisma, seedPassword);
    const activity = await seedSlice2Activity(prisma, { paySecret, receiptSecret });
    console.log(
      `Seed completed idempotently (bookings seeded=${activity.seededBookings}, payments seeded=${activity.seededPayments}).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
