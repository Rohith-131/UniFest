import { getEnv } from './config/env.js';
import { createPrismaClient } from './db/prisma.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL, env.DB_POOL_SIZE);
const app = createApp({ prisma, env });

const server = app.listen(env.PORT, () => {
  logger.info('Campus Fest API listening', {
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    demoMode: env.DEMO_MODE,
  });
});

async function shutdown(signal: string) {
  logger.info('Shutting down gracefully', { signal });
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
