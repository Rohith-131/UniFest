import { PrismaClient } from '@prisma/client';

export function withPoolParams(databaseUrl: string, poolSize = 10): string {
  const url = new URL(databaseUrl);
  if (!url.searchParams.has('connection_limit')) {
    url.searchParams.set('connection_limit', String(poolSize));
  }
  if (!url.searchParams.has('pool_timeout')) {
    url.searchParams.set('pool_timeout', '30');
  }
  return url.toString();
}

export function createPrismaClient(databaseUrl?: string, poolSize?: number): PrismaClient {
  const resolvedPoolSize =
    poolSize ??
    (process.env.DB_POOL_SIZE && /^\d+$/.test(process.env.DB_POOL_SIZE)
      ? Math.max(1, Math.min(100, Number(process.env.DB_POOL_SIZE)))
      : 10);

  return new PrismaClient(
    databaseUrl
      ? {
          datasources: {
            db: { url: withPoolParams(databaseUrl, resolvedPoolSize) },
          },
        }
      : undefined
  );
}
