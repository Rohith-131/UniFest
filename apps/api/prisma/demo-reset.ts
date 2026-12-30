import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { ALL_TABLES_FOR_TRUNCATE, seedDemoData } from './seed-lib.js';
import { seedSlice2Activity } from './seed-slice2.js';
import { seedSlice3Activity } from './seed-slice3.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.error('Refusing to run demo:reset unless DEMO_MODE=true.');
    process.exit(1);
  }

  const seedPassword = process.env.SEED_PASSWORD;
  const paySecret = process.env.PAY_SECRET;
  const receiptSecret = process.env.RECEIPT_SECRET;
  const passPrivateKey = process.env.PASS_PRIVATE_KEY;
  const passPublicKey = process.env.PASS_PUBLIC_KEY;
  if (!seedPassword || seedPassword.length < 10) {
    console.error('SEED_PASSWORD must be set and at least 10 characters.');
    process.exit(1);
  }
  if (!paySecret || !receiptSecret || !passPrivateKey || !passPublicKey) {
    console.error('PAY_SECRET, RECEIPT_SECRET, PASS_PRIVATE_KEY, and PASS_PUBLIC_KEY must be set.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const tableList = ALL_TABLES_FOR_TRUNCATE.map((t) => `"${t}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
    await seedDemoData(prisma, seedPassword);
    await seedSlice2Activity(prisma, { paySecret, receiptSecret });
    await seedSlice3Activity(prisma, {
      passPrivateKey: normalizePem(passPrivateKey),
      passPublicKey: normalizePem(passPublicKey),
    });
    console.log(
      'Demo reset completed: truncated all 26 tables and reseeded Slice 1 + Slice 2 + Slice 3 data.'
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('demo:reset failed:', err);
  process.exit(1);
});
