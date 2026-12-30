import type { PrismaClient } from '@prisma/client';
import type {
  AuthUser,
  ConfirmTopupInput,
  CreateTopupInput,
  TopupIntentItem,
  WalletSummary,
  WalletTransactionItem,
} from '@fest/shared';
import { withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError } from '../../lib/errors.js';
import { hashCanonicalRequest, signReceiptToken } from '../../lib/tokens.js';
import {
  creditWallet,
  debitWallet,
  insertDoubleEntries,
  insertLedgerTxIdempotent,
  lockWalletsInOrder,
} from './ledger.js';
import { findWalletByOwner, listWalletEntries } from './queries.js';

function mapIntent(row: {
  id: string;
  amount: bigint;
  status: string;
  transactionId: string | null;
  createdAt: Date;
}): TopupIntentItem {
  return {
    id: row.id,
    amount: Number(row.amount),
    status: row.status as TopupIntentItem['status'],
    transactionId: row.transactionId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createWalletService(
  prisma: PrismaClient,
  events: EventPublisher,
  receiptSecret: string
) {
  return {
    async getWallet(actor: AuthUser): Promise<WalletSummary> {
      const wallet = await findWalletByOwner(prisma, actor.id);
      if (!wallet) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found for this account');
      }
      return {
        id: wallet.id,
        kind: wallet.kind as WalletSummary['kind'],
        balance: Number(wallet.balance),
      };
    },

    async listTransactions(actor: AuthUser): Promise<WalletTransactionItem[]> {
      const wallet = await findWalletByOwner(prisma, actor.id);
      if (!wallet) {
        throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found for this account');
      }

      const entries = await listWalletEntries(prisma, wallet.id);

      return entries.map((entry) => {
        const tx = entry.transaction;
        const pr = tx.paymentRequest ?? tx.reverses?.paymentRequest ?? null;
        const isReversed = Boolean(tx.reversedBy);

        let counterpartyName = 'Fest System Top-up';
        if (tx.type === 'payment' && pr) {
          counterpartyName =
            wallet.kind === 'user' ? pr.vendor.stallName : (pr.payer?.name ?? 'Student');
        } else if (tx.type === 'reversal' && pr) {
          counterpartyName =
            wallet.kind === 'user'
              ? `Refund from ${pr.vendor.stallName}`
              : `Refund to ${pr.payer?.name ?? 'Student'}`;
        }

        const includeReceiptToken =
          wallet.kind === 'user' && tx.type === 'payment' && pr && !isReversed;

        return {
          entryId: entry.id.toString(),
          transactionId: tx.id,
          type: tx.type as WalletTransactionItem['type'],
          amount: Number(tx.amount),
          signedAmount: Number(entry.amount),
          balanceAfter: Number(entry.balanceAfter),
          createdAt: tx.createdAt.toISOString(),
          reversesId: tx.reversesId,
          isReversed,
          counterpartyName,
          note: pr?.note ?? null,
          shortCode: pr?.shortCode ?? null,
          collectedAt: pr?.collectedAt ? pr.collectedAt.toISOString() : null,
          receiptToken: includeReceiptToken
            ? signReceiptToken(
                {
                  txnId: tx.id,
                  vendorId: pr.vendor.id,
                  amount: Number(tx.amount),
                },
                receiptSecret
              )
            : null,
        };
      });
    },

    async createTopup(
      actor: AuthUser,
      input: CreateTopupInput,
      ip?: string
    ): Promise<TopupIntentItem> {
      const intent = await withRetryTx(prisma, async (tx) => {
        const wallet = await tx.wallet.findUnique({ where: { ownerUserId: actor.id } });
        if (!wallet || wallet.kind !== 'user') {
          throw new AppError(403, 'USER_WALLET_REQUIRED', 'Only student accounts can top up');
        }

        const created = await tx.topupIntent.create({
          data: {
            userId: actor.id,
            amount: BigInt(input.amount),
            status: 'created',
          },
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'wallet.topup_created',
          entityType: 'topup_intent',
          entityId: created.id,
          data: { amount: input.amount },
          ip,
        });

        return mapIntent(created);
      });

      return intent;
    },

    async confirmTopup(
      actor: AuthUser,
      intentId: string,
      input: ConfirmTopupInput,
      idempotencyKey: string,
      ip?: string
    ): Promise<{ intent: TopupIntentItem; balance: number }> {
      const requestHash = hashCanonicalRequest({
        op: 'topup.confirm',
        intentId,
        outcome: input.outcome,
      });

      const result = await withRetryTx(prisma, async (tx) => {
        const lockedIntents = await tx.$queryRaw<
          Array<{
            id: string;
            user_id: string;
            amount: bigint;
            status: string;
            transaction_id: string | null;
            created_at: Date;
          }>
        >`
          SELECT id, user_id, amount, status, transaction_id, created_at
          FROM topup_intents
          WHERE id = ${intentId}::uuid
          FOR UPDATE
        `;

        const intentRow = lockedIntents[0];
        // Another owner's record returns 404
        if (!intentRow || intentRow.user_id !== actor.id) {
          throw new AppError(404, 'TOPUP_NOT_FOUND', 'Top-up intent not found');
        }

        if (input.outcome === 'fail') {
          if (intentRow.status === 'paid') {
            throw new AppError(409, 'TOPUP_ALREADY_PAID', 'Top-up intent has already been paid');
          }
          if (intentRow.status === 'created') {
            await tx.topupIntent.update({
              where: { id: intentId },
              data: { status: 'failed' },
            });
            await writeAuditLog(tx, {
              actorId: actor.id,
              action: 'wallet.topup_failed',
              entityType: 'topup_intent',
              entityId: intentId,
              data: { amount: Number(intentRow.amount) },
              ip,
            });
          }
          const wallet = await tx.wallet.findUniqueOrThrow({ where: { ownerUserId: actor.id } });
          return {
            intent: mapIntent({
              id: intentRow.id,
              amount: intentRow.amount,
              status: 'failed',
              transactionId: null,
              createdAt: intentRow.created_at,
            }),
            balance: Number(wallet.balance),
            emittedTxId: null as string | null,
          };
        }

        // outcome === 'success'
        const txInsert = await insertLedgerTxIdempotent(tx, {
          type: 'topup',
          initiatedBy: actor.id,
          idempotencyKey,
          requestHash,
          amountPaise: intentRow.amount,
        });

        if (!txInsert.inserted) {
          const reloaded = await tx.topupIntent.findUniqueOrThrow({ where: { id: intentId } });
          const wallet = await tx.wallet.findUniqueOrThrow({ where: { ownerUserId: actor.id } });
          return {
            intent: mapIntent(reloaded),
            balance: Number(wallet.balance),
            emittedTxId: null as string | null,
          };
        }

        if (intentRow.status !== 'created') {
          throw new AppError(
            409,
            'TOPUP_ALREADY_PROCESSED',
            `Top-up intent is already "${intentRow.status}"`
          );
        }

        const systemWallet = await tx.wallet.findFirstOrThrow({ where: { kind: 'system' } });
        const userWallet = await tx.wallet.findUniqueOrThrow({ where: { ownerUserId: actor.id } });

        await lockWalletsInOrder(tx, [systemWallet.id, userWallet.id]);

        const sysAfter = await debitWallet(tx, systemWallet.id, intentRow.amount, {
          allowNegative: true,
        });
        const userAfter = await creditWallet(tx, userWallet.id, intentRow.amount);

        await insertDoubleEntries(tx, {
          transactionId: txInsert.id,
          fromWalletId: systemWallet.id,
          fromBalanceAfter: sysAfter,
          toWalletId: userWallet.id,
          toBalanceAfter: userAfter,
          amountPaise: intentRow.amount,
        });

        const updatedIntent = await tx.topupIntent.update({
          where: { id: intentId },
          data: { status: 'paid', transactionId: txInsert.id },
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'wallet.topup_confirmed',
          entityType: 'topup_intent',
          entityId: intentId,
          data: {
            transactionId: txInsert.id,
            amount: Number(intentRow.amount),
            balanceAfter: Number(userAfter),
          },
          ip,
        });

        return {
          intent: mapIntent(updatedIntent),
          balance: Number(userAfter),
          emittedTxId: txInsert.id,
        };
      });

      if (result.emittedTxId) {
        events.emit('wallet.topup_confirmed', {
          intentId: result.intent.id,
          userId: actor.id,
          transactionId: result.emittedTxId,
          amount: result.intent.amount,
        });
      }

      return { intent: result.intent, balance: result.balance };
    },
  };
}
