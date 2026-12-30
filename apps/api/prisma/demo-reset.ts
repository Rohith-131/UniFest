import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { ALL_TABLES_FOR_TRUNCATE, seedDemoData } from './seed-lib.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.error('Refusing to run demo:reset unless DEMO_MODE=true.');
    process.exit(1);
  }

  const seedPassword = process.env.SEED_PASSWORD;
  if (!seedPassword || seedPassword.length < 10) {
    console.error('SEED_PASSWORD must be set and at least 10 characters.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const tableList = ALL_TABLES_FOR_TRUNCATE.map((t) => `"${t}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
    await seedDemoData(prisma, seedPassword);
    console.log('Demo reset completed: truncated all 26 tables and reseeded.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('demo:reset failed:', err);
  process.exit(1);
});
