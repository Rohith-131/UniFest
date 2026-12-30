import type { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors.js';

export interface LockedWallet {
  id: string;
  kind: string;
  owner_user_id: string | null;
  balance: bigint;
}

export async function lockWalletsInOrder(
  tx: Prisma.TransactionClient,
  walletIds: string[]
): Promise<Map<string, LockedWallet>> {
  const uniqueSorted = [...new Set(walletIds)].sort();
  if (uniqueSorted.length === 0) return new Map();

  const rows = await tx.$queryRaw<LockedWallet[]>`
    SELECT id, kind, owner_user_id, balance
    FROM wallets
    WHERE id = ANY(${uniqueSorted}::uuid[])
    ORDER BY id ASC
    FOR UPDATE
  `;

  if (rows.length !== uniqueSorted.length) {
    throw new AppError(404, 'WALLET_NOT_FOUND', 'One or more wallets could not be found');
  }

  return new Map(rows.map((r) => [r.id, r]));
}

export async function debitWallet(
  tx: Prisma.TransactionClient,
  walletId: string,
  amountPaise: bigint,
  options: { allowNegative?: boolean; insufficientCode?: string; insufficientMessage?: string } = {}
): Promise<bigint> {
  if (options.allowNegative) {
    const rows = await tx.$queryRaw<Array<{ balance: bigint }>>`
      UPDATE wallets
      SET balance = balance - ${amountPaise}
      WHERE id = ${walletId}::uuid
      RETURNING balance
    `;
    if (!rows[0]) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found');
    return rows[0].balance;
  }

  // Conditional debit enforcing balance >= amount atomically
  const rows = await tx.$queryRaw<Array<{ balance: bigint }>>`
    UPDATE wallets
    SET balance = balance - ${amountPaise}
    WHERE id = ${walletId}::uuid
      AND balance >= ${amountPaise}
    RETURNING balance
  `;

  if (!rows[0]) {
    throw new AppError(
      409,
      options.insufficientCode ?? 'INSUFFICIENT_BALANCE',
      options.insufficientMessage ?? 'Insufficient wallet balance'
    );
  }
  return rows[0].balance;
}

export async function creditWallet(
  tx: Prisma.TransactionClient,
  walletId: string,
  amountPaise: bigint
): Promise<bigint> {
  const rows = await tx.$queryRaw<Array<{ balance: bigint }>>`
    UPDATE wallets
    SET balance = balance + ${amountPaise}
    WHERE id = ${walletId}::uuid
    RETURNING balance
  `;
  if (!rows[0]) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found');
  return rows[0].balance;
}

export async function insertDoubleEntries(
  tx: Prisma.TransactionClient,
  params: {
    transactionId: string;
    fromWalletId: string;
    fromBalanceAfter: bigint;
    toWalletId: string;
    toBalanceAfter: bigint;
    amountPaise: bigint;
  }
): Promise<void> {
  await tx.ledgerEntry.createMany({
    data: [
      {
        transactionId: params.transactionId,
        walletId: params.fromWalletId,
        amount: -params.amountPaise,
        balanceAfter: params.fromBalanceAfter,
      },
      {
        transactionId: params.transactionId,
        walletId: params.toWalletId,
        amount: params.amountPaise,
        balanceAfter: params.toBalanceAfter,
      },
    ],
  });
}

export async function insertLedgerTxIdempotent(
  tx: Prisma.TransactionClient,
  params: {
    type: 'topup' | 'payment' | 'reversal';
    initiatedBy: string;
    idempotencyKey: string;
    requestHash: string;
    amountPaise: bigint;
    reversesId?: string | null;
  }
): Promise<{ inserted: true; id: string } | { inserted: false; existing: { id: string; requestHash: string; amount: bigint; createdAt: Date } }> {
  const insertedRows = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO ledger_transactions (
      type, initiated_by, idempotency_key, request_hash, amount, reverses_id
    )
    VALUES (
      ${params.type},
      ${params.initiatedBy}::uuid,
      ${params.idempotencyKey}::uuid,
      ${params.requestHash},
      ${params.amountPaise},
      ${params.reversesId ?? null}::uuid
    )
    ON CONFLICT (initiated_by, idempotency_key) DO NOTHING
    RETURNING id
  `;

  if (insertedRows[0]) {
    return { inserted: true, id: insertedRows[0].id };
  }

  const existing = await tx.ledgerTransaction.findUniqueOrThrow({
    where: {
      initiatedBy_idempotencyKey: {
        initiatedBy: params.initiatedBy,
        idempotencyKey: params.idempotencyKey,
      },
    },
    select: { id: true, requestHash: true, amount: true, createdAt: true },
  });

  if (existing.requestHash !== params.requestHash) {
    throw new AppError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'This Idempotency-Key was already used with a different request'
    );
  }

  return { inserted: false, existing };
}
