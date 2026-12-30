import type { PrismaClient } from '@prisma/client';
import {
  normalizeShortCode,
  type AuthUser,
  type ReversedPaymentResult,
  type ReversePaymentInput,
  type VerifiedReceiptResult,
  type VerifyReceiptInput,
} from '@fest/shared';
import { getPgErrorCode, withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError } from '../../lib/errors.js';
import { hashCanonicalRequest, verifyReceiptToken } from '../../lib/tokens.js';
import {
  creditWallet,
  debitWallet,
  insertDoubleEntries,
  insertLedgerTxIdempotent,
  lockWalletsInOrder,
} from '../wallet/ledger.js';
import { findReversalForTransaction, findVendorForUser } from './queries.js';

const VENDOR_REVERSAL_WINDOW_MS = 15 * 60 * 1000;

export function createReceiptService(
  prisma: PrismaClient,
  events: EventPublisher,
  receiptSecret: string
) {
  return {
    async verifyReceipt(
      actor: AuthUser,
      input: VerifyReceiptInput,
      ip?: string
    ): Promise<VerifiedReceiptResult> {
      const tokenPayload = input.token
        ? verifyReceiptToken(input.token, receiptSecret)
        : null;
      const shortCode = input.shortCode ? normalizeShortCode(input.shortCode) : null;

      const verified = await withRetryTx(prisma, async (tx) => {
        const vendor = await findVendorForUser(tx, actor.id);
        if (!vendor) {
          throw new AppError(403, 'VENDOR_PROFILE_REQUIRED', 'Vendor profile not found');
        }

        if (tokenPayload && tokenPayload.vendorId !== vendor.id) {
          throw new AppError(403, 'WRONG_STALL', 'This receipt was issued for a different stall');
        }

        type LockedPaymentRequest = {
          id: string;
          vendor_id: string;
          amount: bigint;
          short_code: string;
          status: string;
          paid_by: string | null;
          paid_at: Date | null;
          transaction_id: string | null;
          collected_at: Date | null;
          payer_name: string | null;
        };

        const rows = tokenPayload
          ? await tx.$queryRaw<LockedPaymentRequest[]>`
              SELECT pr.id, pr.vendor_id, pr.amount, pr.short_code, pr.status,
                     pr.paid_by, pr.paid_at, pr.transaction_id, pr.collected_at,
                     u.name AS payer_name
              FROM payment_requests pr
              LEFT JOIN users u ON u.id = pr.paid_by
              WHERE pr.transaction_id = ${tokenPayload.txnId}::uuid
              FOR UPDATE OF pr
            `
          : await tx.$queryRaw<LockedPaymentRequest[]>`
              SELECT pr.id, pr.vendor_id, pr.amount, pr.short_code, pr.status,
                     pr.paid_by, pr.paid_at, pr.transaction_id, pr.collected_at,
                     u.name AS payer_name
              FROM payment_requests pr
              LEFT JOIN users u ON u.id = pr.paid_by
              WHERE pr.short_code = ${shortCode!}
              FOR UPDATE OF pr
            `;

        const row = rows[0];
        if (!row) {
          throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Payment receipt not found');
        }

        if (row.vendor_id !== vendor.id) {
          if (tokenPayload) {
            throw new AppError(403, 'WRONG_STALL', 'This receipt was issued for a different stall');
          }
          // Another owner's record via short code returns 404
          throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Payment receipt not found');
        }

        if (row.status !== 'paid' || !row.transaction_id || !row.paid_at) {
          throw new AppError(409, 'PAYMENT_NOT_PAID', 'This payment request has not been paid');
        }

        if (
          tokenPayload &&
          (row.transaction_id !== tokenPayload.txnId || Number(row.amount) !== tokenPayload.amount)
        ) {
          throw new AppError(400, 'RECEIPT_MISMATCH', 'Receipt token does not match recorded payment');
        }

        // Reject if payment has already been reversed
        const reversal = await findReversalForTransaction(tx, row.transaction_id);
        if (reversal) {
          throw new AppError(
            409,
            'PAYMENT_REVERSED',
            'This payment has been reversed and cannot be collected'
          );
        }

        // Conditional single-use collection update
        const updated = await tx.$queryRaw<Array<{ collected_at: Date }>>`
          UPDATE payment_requests
          SET collected_at = now()
          WHERE id = ${row.id}::uuid
            AND collected_at IS NULL
          RETURNING collected_at
        `;

        if (!updated[0]) {
          throw new AppError(
            409,
            'ALREADY_COLLECTED',
            `Receipt already collected at ${row.collected_at?.toISOString() ?? 'earlier'}`,
            { collectedAt: row.collected_at?.toISOString() ?? null }
          );
        }

        const collectedAt = updated[0].collected_at;

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'receipt.verified',
          entityType: 'payment_request',
          entityId: row.id,
          data: {
            transactionId: row.transaction_id,
            vendorId: vendor.id,
            amount: Number(row.amount),
            method: tokenPayload ? 'token' : 'short_code',
            collectedAt: collectedAt.toISOString(),
          },
          ip,
        });

        return {
          verified: true as const,
          paymentRequestId: row.id,
          transactionId: row.transaction_id,
          amount: Number(row.amount),
          shortCode: row.short_code,
          payerName: row.payer_name ?? 'Student',
          paidAt: row.paid_at.toISOString(),
          collectedAt: collectedAt.toISOString(),
          vendorId: vendor.id,
        };
      });

      events.emit('receipt.collected', {
        paymentRequestId: verified.paymentRequestId,
        transactionId: verified.transactionId,
        vendorId: verified.vendorId,
      });

      return {
        verified: verified.verified,
        paymentRequestId: verified.paymentRequestId,
        transactionId: verified.transactionId,
        amount: verified.amount,
        shortCode: verified.shortCode,
        payerName: verified.payerName,
        paidAt: verified.paidAt,
        collectedAt: verified.collectedAt,
      };
    },

    async reversePayment(
      actor: AuthUser,
      transactionId: string,
      input: ReversePaymentInput,
      idempotencyKey: string,
      ip?: string
    ): Promise<ReversedPaymentResult> {
      const requestHash = hashCanonicalRequest({
        op: 'payment.reverse',
        transactionId,
      });

      try {
        const outcome = await withRetryTx(prisma, async (tx) => {
          // 1. Lock the SAME payment_requests row FIRST (serializes with verifyReceipt!)
          const lockedRows = await tx.$queryRaw<
            Array<{
              id: string;
              vendor_id: string;
              vendor_owner_id: string;
              paid_by: string | null;
              paid_at: Date | null;
              amount: bigint;
              status: string;
            }>
          >`
            SELECT pr.id, pr.vendor_id, v.owner_user_id AS vendor_owner_id,
                   pr.paid_by, pr.paid_at, pr.amount, pr.status
            FROM payment_requests pr
            JOIN vendors v ON v.id = pr.vendor_id
            WHERE pr.transaction_id = ${transactionId}::uuid
            FOR UPDATE OF pr
          `;

          const pr = lockedRows[0];
          if (!pr || pr.status !== 'paid' || !pr.paid_by || !pr.paid_at) {
            throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found');
          }

          const isAdmin = actor.role === 'admin';
          if (!isAdmin) {
            const vendor = await findVendorForUser(tx, actor.id);
            // Another owner's record returns 404
            if (!vendor || vendor.id !== pr.vendor_id) {
              throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found');
            }
            if (Date.now() - pr.paid_at.getTime() > VENDOR_REVERSAL_WINDOW_MS) {
              throw new AppError(
                403,
                'REVERSAL_WINDOW_EXPIRED',
                'Vendors can only reverse payments within 15 minutes; contact an admin'
              );
            }
          }

          // 2. Check idempotency key for this actor
          const existingByIdem = await tx.ledgerTransaction.findUnique({
            where: {
              initiatedBy_idempotencyKey: {
                initiatedBy: actor.id,
                idempotencyKey,
              },
            },
            include: { entries: true },
          });

          if (existingByIdem) {
            if (existingByIdem.requestHash !== requestHash) {
              throw new AppError(
                409,
                'IDEMPOTENCY_CONFLICT',
                'This Idempotency-Key was already used with a different request'
              );
            }
            const vendorWallet = await tx.wallet.findUniqueOrThrow({
              where: { ownerUserId: pr.vendor_owner_id },
            });
            const studentWallet = await tx.wallet.findUniqueOrThrow({
              where: { ownerUserId: pr.paid_by },
            });
            const vEntry = existingByIdem.entries.find((e) => e.walletId === vendorWallet.id);
            const sEntry = existingByIdem.entries.find((e) => e.walletId === studentWallet.id);
            return {
              emitted: false,
              result: {
                reversalTransactionId: existingByIdem.id,
                reversesTransactionId: transactionId,
                amount: Number(existingByIdem.amount),
                vendorBalanceAfter: Number(vEntry?.balanceAfter ?? vendorWallet.balance),
                studentBalanceAfter: Number(sEntry?.balanceAfter ?? studentWallet.balance),
                createdAt: existingByIdem.createdAt.toISOString(),
              },
            };
          }

          // 3. Enforce single reversal only
          const existingReversal = await findReversalForTransaction(tx, transactionId);
          if (existingReversal) {
            throw new AppError(409, 'ALREADY_REVERSED', 'This payment has already been reversed');
          }

          // 4. Lock vendor & student wallets in ascending UUID order
          const vendorWallet = await tx.wallet.findUniqueOrThrow({
            where: { ownerUserId: pr.vendor_owner_id },
          });
          const studentWallet = await tx.wallet.findUniqueOrThrow({
            where: { ownerUserId: pr.paid_by },
          });

          await lockWalletsInOrder(tx, [vendorWallet.id, studentWallet.id]);

          // 5. Insert reversal ledger_transaction
          const txInsert = await insertLedgerTxIdempotent(tx, {
            type: 'reversal',
            initiatedBy: actor.id,
            idempotencyKey,
            requestHash,
            amountPaise: pr.amount,
            reversesId: transactionId,
          });

          if (!txInsert.inserted) {
            throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Duplicate reversal request conflict');
          }

          // 6. Debit vendor conditionally (vendor must hold the amount) & credit student
          const vendorBalanceAfter = await debitWallet(tx, vendorWallet.id, pr.amount, {
            insufficientCode: 'INSUFFICIENT_VENDOR_BALANCE',
            insufficientMessage: 'Vendor wallet does not hold enough balance to reverse this payment',
          });
          const studentBalanceAfter = await creditWallet(tx, studentWallet.id, pr.amount);

          // 7. Insert balanced double entries
          await insertDoubleEntries(tx, {
            transactionId: txInsert.id,
            fromWalletId: vendorWallet.id,
            fromBalanceAfter: vendorBalanceAfter,
            toWalletId: studentWallet.id,
            toBalanceAfter: studentBalanceAfter,
            amountPaise: pr.amount,
          });

          await writeAuditLog(tx, {
            actorId: actor.id,
            action: 'payment.reversed',
            entityType: 'ledger_transaction',
            entityId: txInsert.id,
            data: {
              reversesTransactionId: transactionId,
              paymentRequestId: pr.id,
              amount: Number(pr.amount),
              reason: input.reason ?? null,
            },
            ip,
          });

          return {
            emitted: true,
            result: {
              reversalTransactionId: txInsert.id,
              reversesTransactionId: transactionId,
              amount: Number(pr.amount),
              vendorBalanceAfter: Number(vendorBalanceAfter),
              studentBalanceAfter: Number(studentBalanceAfter),
              createdAt: new Date().toISOString(),
            },
          };
        });

        if (outcome.emitted) {
          events.emit('payment.reversed', {
            reversalTransactionId: outcome.result.reversalTransactionId,
            reversesTransactionId: outcome.result.reversesTransactionId,
            amount: outcome.result.amount,
            actorId: actor.id,
          });
        }

        return outcome.result;
      } catch (err) {
        if (getPgErrorCode(err) === '23505') {
          throw new AppError(409, 'ALREADY_REVERSED', 'This payment has already been reversed');
        }
        throw err;
      }
    },
  };
}
