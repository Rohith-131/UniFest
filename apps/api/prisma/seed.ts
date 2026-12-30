import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { seedDemoData } from './seed-lib.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.error('Refusing to seed demo data: DEMO_MODE must be set to "true".');
    process.exit(1);
  }

  const seedPassword = process.env.SEED_PASSWORD;
  if (!seedPassword || seedPassword.length < 10) {
    console.error('SEED_PASSWORD must be set and at least 10 characters when DEMO_MODE=true.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    await seedDemoData(prisma, seedPassword);
    console.log('Seed completed idempotently.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
