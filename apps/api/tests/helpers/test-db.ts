import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { createApp, type CreateAppOptions } from '../../src/app.js';
import { loadEnv, type AppEnv } from '../../src/config/env.js';
import { withPoolParams } from '../../src/db/prisma.js';
import { ALL_TABLES_FOR_TRUNCATE, seedDemoData } from '../../prisma/seed-lib.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

export const TEST_SEED_PASSWORD = 'TestSeedPassword!2026';

export function getTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured to run tests (fest_test only).');
  }
  const parsed = new URL(url);
  if (parsed.pathname !== '/fest_test') {
    throw new Error(
      `Refusing to run tests against "${parsed.pathname}". TEST_DATABASE_URL must target /fest_test.`
    );
  }
  return url;
}

export function createTestPrisma(): PrismaClient {
  const url = withPoolParams(getTestDatabaseUrl(), 30);
  return new PrismaClient({
    datasources: { db: { url } },
  });
}

export async function resetAndSeedTestDb(prisma: PrismaClient): Promise<void> {
  const tableList = ALL_TABLES_FOR_TRUNCATE.map((t) => `"${t}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
  await seedDemoData(prisma, TEST_SEED_PASSWORD);
}

export function getTestEnv(overrides?: Partial<Record<string, string>>): AppEnv {
  const testDbUrl = getTestDatabaseUrl();
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: testDbUrl,
    PROOF_DATABASE_URL: testDbUrl,
    DEMO_MODE: 'true',
    SEED_PASSWORD: TEST_SEED_PASSWORD,
    APP_ORIGIN: 'http://localhost:5173',
    ...overrides,
  });
}

export function createTestApp(
  prisma: PrismaClient,
  opts?: Partial<Omit<CreateAppOptions, 'prisma' | 'env'>> & {
    envOverrides?: Partial<Record<string, string>>;
  }
) {
  const env = getTestEnv(opts?.envOverrides);
  return createApp({
    prisma,
    env,
    loginRateLimitMax: opts?.loginRateLimitMax ?? 200,
    enableTestPermissionRoutes: opts?.enableTestPermissionRoutes ?? false,
  });
}
