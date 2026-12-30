import { PrismaClient } from '@prisma/client';

/**
 * Configures Prisma PostgreSQL connection parameters cleanly for both local PostgreSQL
 * and hosted Neon (pooled or direct) with SSL, cold-start connect timeout, and bounded pool size.
 */
export function withPoolParams(databaseUrl: string, poolSize = 5): string {
  const url = new URL(databaseUrl);
  if (!url.searchParams.has('connection_limit')) {
    url.searchParams.set('connection_limit', String(poolSize));
  }
  if (!url.searchParams.has('pool_timeout')) {
    url.searchParams.set('pool_timeout', '30');
  }
  if (!url.searchParams.has('connect_timeout')) {
    // Accommodate Neon free-tier scale-to-zero cold starts (typically 2-6s)
    url.searchParams.set('connect_timeout', '30');
  }
  if (url.hostname.includes('neon.tech')) {
    if (!url.searchParams.has('sslmode')) {
      url.searchParams.set('sslmode', 'require');
    }
    // Neon PgBouncer pooler endpoints require pgbouncer=true for Prisma prepared statements
    if (url.hostname.includes('-pooler') && !url.searchParams.has('pgbouncer')) {
      url.searchParams.set('pgbouncer', 'true');
    }
  }
  return url.toString();
}

export function createPrismaClient(databaseUrl?: string, poolSize?: number): PrismaClient {
  const resolvedPoolSize =
    poolSize ??
    (process.env.DB_POOL_SIZE && /^\d+$/.test(process.env.DB_POOL_SIZE)
      ? Math.max(1, Math.min(100, Number(process.env.DB_POOL_SIZE)))
      : 5);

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
