import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createPrismaClient } from '../src/db/prisma.js';
import { seedDemoData } from './seed-lib.js';
import { seedSlice2Activity } from './seed-slice2.js';
import { seedSlice3Activity } from './seed-slice3.js';

const rootEnv = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });
if (fs.existsSync(path.resolve(process.cwd(), '.env'))) dotenv.config();

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.error('Refusing to seed demo data: DEMO_MODE must be set to "true".');
    process.exit(1);
  }

  const seedPassword = process.env.SEED_PASSWORD;
  const paySecret = process.env.PAY_SECRET;
  const receiptSecret = process.env.RECEIPT_SECRET;
  const passPrivateKey = process.env.PASS_PRIVATE_KEY;
  const passPublicKey = process.env.PASS_PUBLIC_KEY;
  if (!seedPassword || seedPassword.length < 10) {
    console.error('SEED_PASSWORD must be set and at least 10 characters when DEMO_MODE=true.');
    process.exit(1);
  }
  if (!paySecret || !receiptSecret || !passPrivateKey || !passPublicKey) {
    console.error('PAY_SECRET, RECEIPT_SECRET, PASS_PRIVATE_KEY, and PASS_PUBLIC_KEY must be set.');
    process.exit(1);
  }

  const prisma = createPrismaClient(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL);
  try {
    await seedDemoData(prisma, seedPassword);
    const s2 = await seedSlice2Activity(prisma, { paySecret, receiptSecret });
    const s3 = await seedSlice3Activity(prisma, {
      passPrivateKey: normalizePem(passPrivateKey),
      passPublicKey: normalizePem(passPublicKey),
    });
    console.log(
      `Seed completed idempotently (bookings=${s2.seededBookings}, payments=${s2.seededPayments}, guests=${s3.seededGuests}, checkins=${s3.seededCheckins}).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
