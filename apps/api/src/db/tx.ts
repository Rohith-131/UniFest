import net from 'node:net';
import { Prisma, type PrismaClient } from '@prisma/client';

const RETRYABLE_PG_CODES = new Set(['40P01', '40001']);

export function getPgErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;

  const rec = err as {
    code?: unknown;
    meta?: { code?: unknown; message?: unknown };
    cause?: { code?: unknown };
    message?: unknown;
  };

  if (typeof rec.meta?.code === 'string') return rec.meta.code;
  if (typeof rec.cause?.code === 'string') return rec.cause.code;
  if (typeof rec.code === 'string' && /^[0-9A-Z]{5}$/.test(rec.code) && !rec.code.startsWith('P')) {
    return rec.code;
  }

  // Prisma P2034 = transaction conflict / deadlock
  if (rec.code === 'P2034') return '40001';

  const msg = typeof rec.message === 'string' ? rec.message : '';
  const match = msg.match(/SQLSTATE\s*\(?([0-9A-Z]{5})\)?|code:\s*"?([0-9A-Z]{5})"?/i);
  if (match) return (match[1] ?? match[2] ?? null)?.toUpperCase() ?? null;
  if (msg.includes('deadlock detected')) return '40P01';
  if (msg.includes('could not serialize access')) return '40001';
  if (msg.includes('conflicting key value violates exclusion constraint')) return '23P01';

  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetryTx<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  maxRetries = 3
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 20_000,
        timeout: 30_000,
      });
    } catch (err) {
      const pgCode = getPgErrorCode(err);
      if (pgCode && RETRYABLE_PG_CODES.has(pgCode) && attempt < maxRetries) {
        attempt += 1;
        await sleep(25 * attempt + Math.floor(Math.random() * 30));
        continue;
      }
      throw err;
    }
  }
}

export function normalizeClientIp(rawIp: string | undefined): string | null {
  if (!rawIp) return null;
  const candidate = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
  return net.isIP(candidate) !== 0 ? candidate : null;
}

export async function writeAuditLog(
  tx: Prisma.TransactionClient,
  entry: {
    actorId: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    data: Prisma.InputJsonValue;
    ip?: string | null;
  }
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      data: entry.data,
      ip: normalizeClientIp(entry.ip ?? undefined),
    },
  });
}
