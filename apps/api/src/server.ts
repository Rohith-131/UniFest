import { getEnv } from './config/env.js';
import { createPrismaClient } from './db/prisma.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { isSameDatabaseTarget } from './modules/prooflab/service.js';

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL, env.DB_POOL_SIZE);
const proofPrisma =
  env.PROOF_LAB_ENABLED && !isSameDatabaseTarget(env.DATABASE_URL, env.PROOF_DATABASE_URL)
    ? createPrismaClient(env.PROOF_DATABASE_URL, env.DB_POOL_SIZE)
    : null;

const app = createApp({ prisma, proofPrisma, env });

const server = app.listen(env.PORT, () => {
  logger.info('Campus Fest API listening', {
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    demoMode: env.DEMO_MODE,
    dbPoolSize: env.DB_POOL_SIZE,
    proofLabEnabled: Boolean(proofPrisma),
  });
});

async function shutdown(signal: string) {
  logger.info('Shutting down gracefully', { signal });
  server.close(async () => {
    await prisma.$disconnect();
    if (proofPrisma) {
      await proofPrisma.$disconnect();
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
