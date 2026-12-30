import type { PrismaClient } from '@prisma/client';
import {
  normalizeShortCode,
  type AuthorisedPaymentResult,
  type AuthorisePaymentInput,
  type AuthUser,
  type CreatePaymentRequestInput,
  type PaymentRequestItem,
  type ResolvedPaymentRequest,
  type ResolvePaymentRequestInput,
} from '@fest/shared';
import { withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError, isPrismaUniqueError } from '../../lib/errors.js';
import {
  generateShortCode,
  hashCanonicalRequest,
  signPayReqToken,
  signReceiptToken,
  verifyPayReqToken,
} from '../../lib/tokens.js';
import {
  creditWallet,
  debitWallet,
  insertDoubleEntries,
  insertLedgerTxIdempotent,
  lockWalletsInOrder,
} from '../wallet/ledger.js';
import {
  findVendorByOwner,
  listVendorPaymentRequests,
  PAYMENT_REQUEST_INCLUDE,
} from './queries.js';

const PAYMENT_REQUEST_TTL_MS = 120 * 1000;

export interface PaymentSecrets {
  paySecret: string;
  receiptSecret: string;
}

function mapPaymentRequest(
  row: {
    id: string;
    vendorId: string;
    amount: bigint;
    note: string | null;
    shortCode: string;
    expiresAt: Date;
    status: string;
    paidBy: string | null;
    paidAt: Date | null;
    transactionId: string | null;
    collectedAt: Date | null;
    createdAt: Date;
    vendor: { id: string; stallName: string; location: string };
    payer: { id: string; name: string } | null;
    transaction: { id: string; reversedBy: { id: string } | null } | null;
  },
  receiptToken?: string | null
): PaymentRequestItem {
  return {
    id: row.id,
    vendorId: row.vendorId,
    stallName: row.vendor.stallName,
    stallLocation: row.vendor.location,
    amount: Number(row.amount),
    note: row.note,
    shortCode: row.shortCode,
    expiresAt: row.expiresAt.toISOString(),
    status: row.status as PaymentRequestItem['status'],
    paidBy: row.paidBy,
    payerName: row.payer?.name ?? null,
    paidAt: row.paidAt ? row.paidAt.toISOString() : null,
    transactionId: row.transactionId,
    collectedAt: row.collectedAt ? row.collectedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    isReversed: Boolean(row.transaction?.reversedBy),
    ...(receiptToken !== undefined ? { receiptToken } : {}),
  };
}

export function createPaymentService(
  prisma: PrismaClient,
  events: EventPublisher,
  secrets: PaymentSecrets
) {
  return {
    async createPaymentRequest(
      actor: AuthUser,
      input: CreatePaymentRequestInput,
      ip?: string
    ): Promise<{ paymentRequest: PaymentRequestItem; token: string }> {
      const result = await withRetryTx(prisma, async (tx) => {
        const ownerUser = await tx.user.findUnique({
          where: { id: actor.id },
          select: { status: true },
        });
        if (!ownerUser || ownerUser.status !== 'active') {
          throw new AppError(403, 'VENDOR_NOT_ACTIVE', 'Only active vendors can create payment requests');
        }

        const vendor = await findVendorByOwner(tx, actor.id);
        if (!vendor) {
          throw new AppError(403, 'VENDOR_PROFILE_REQUIRED', 'Vendor profile not found');
        }

        // Check idempotent createKey per vendor
        const existingByKey = await tx.paymentRequest.findUnique({
          where: {
            vendorId_createKey: {
              vendorId: vendor.id,
              createKey: input.createKey,
            },
          },
          include: PAYMENT_REQUEST_INCLUDE,
        });

        if (existingByKey) {
          if (
            Number(existingByKey.amount) !== input.amount ||
            (existingByKey.note ?? null) !== (input.note ?? null)
          ) {
            throw new AppError(
              409,
              'CREATE_KEY_CONFLICT',
              'This createKey was already used for a different payment request'
            );
          }
          const expSec = Math.floor(existingByKey.expiresAt.getTime() / 1000);
          return {
            paymentRequest: mapPaymentRequest(existingByKey),
            token: signPayReqToken({ rid: existingByKey.id, exp: expSec }, secrets.paySecret),
            createdNew: false,
          };
        }

        // Cancel this vendor's previous pending payment requests
        await tx.paymentRequest.updateMany({
          where: {
            vendorId: vendor.id,
            status: 'pending',
          },
          data: {
            status: 'cancelled',
          },
        });

        const expiresAt = new Date(Date.now() + PAYMENT_REQUEST_TTL_MS);
        let created = null;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const shortCode = generateShortCode(8);
          try {
            created = await tx.paymentRequest.create({
              data: {
                vendorId: vendor.id,
                amount: BigInt(input.amount),
                note: input.note ?? null,
                createKey: input.createKey,
                shortCode,
                expiresAt,
                status: 'pending',
              },
              include: PAYMENT_REQUEST_INCLUDE,
            });
            break;
          } catch (err) {
            if (isPrismaUniqueError(err) && attempt < 4) {
              continue;
            }
            throw err;
          }
        }

        if (!created) {
          throw new AppError(500, 'SHORT_CODE_GENERATION_FAILED', 'Could not allocate short code');
        }

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'payment_request.created',
          entityType: 'payment_request',
          entityId: created.id,
          data: {
            vendorId: vendor.id,
            amount: input.amount,
            shortCode: created.shortCode,
            expiresAt: expiresAt.toISOString(),
          },
          ip,
        });

        const expSec = Math.floor(created.expiresAt.getTime() / 1000);
        return {
          paymentRequest: mapPaymentRequest(created),
          token: signPayReqToken({ rid: created.id, exp: expSec }, secrets.paySecret),
          createdNew: true,
        };
      });

      if (result.createdNew) {
        events.emit('payment_request.created', {
          paymentRequestId: result.paymentRequest.id,
          vendorId: result.paymentRequest.vendorId,
          amount: result.paymentRequest.amount,
        });
      }

      return { paymentRequest: result.paymentRequest, token: result.token };
    },

    async resolvePaymentRequest(
      actor: AuthUser,
      input: ResolvePaymentRequestInput
    ): Promise<ResolvedPaymentRequest> {
      let row;
      if (input.token) {
        const verified = verifyPayReqToken(input.token, secrets.paySecret);
        row = await prisma.paymentRequest.findUnique({
          where: { id: verified.rid },
          include: {
            vendor: {
              include: { owner: { select: { status: true } } },
            },
          },
        });
      } else {
        const code = normalizeShortCode(input.shortCode!);
        row = await prisma.paymentRequest.findUnique({
          where: { shortCode: code },
          include: {
            vendor: {
              include: { owner: { select: { status: true } } },
            },
          },
        });
      }

      if (!row) {
        throw new AppError(404, 'PAYMENT_REQUEST_NOT_FOUND', 'Payment request not found');
      }
      if (row.vendor.owner.status !== 'active') {
        throw new AppError(403, 'VENDOR_NOT_ACTIVE', 'This vendor account is not active');
      }
      if (row.status !== 'pending') {
        throw new AppError(
          409,
          'PAYMENT_REQUEST_NOT_PENDING',
          `This payment request is already ${row.status}`
        );
      }
      if (row.expiresAt.getTime() <= Date.now()) {
        throw new AppError(409, 'PAYMENT_REQUEST_EXPIRED', 'This payment request has expired');
      }

      const studentWallet = await prisma.wallet.findUnique({
        where: { ownerUserId: actor.id },
        select: { balance: true },
      });

      return {
        id: row.id,
        vendorId: row.vendorId,
        stallName: row.vendor.stallName,
        stallLocation: row.vendor.location,
        amount: Number(row.amount),
        note: row.note,
        shortCode: row.shortCode,
        expiresAt: row.expiresAt.toISOString(),
        studentBalance: Number(studentWallet?.balance ?? 0n),
      };
    },

    async authorisePayment(
      actor: AuthUser,
      paymentRequestId: string,
      input: AuthorisePaymentInput,
      idempotencyKey: string,
      ip?: string
    ): Promise<AuthorisedPaymentResult> {
      let expectedShortCode: string | null = null;
      if (input.token) {
        const verified = verifyPayReqToken(input.token, secrets.paySecret);
        if (verified.rid !== paymentRequestId) {
          throw new AppError(
            400,
            'TOKEN_MISMATCH',
            'Payment token does not match the requested payment ID'
          );
        }
      } else if (input.shortCode) {
        expectedShortCode = normalizeShortCode(input.shortCode);
      }

      const requestHash = hashCanonicalRequest({
        op: 'payment.authorise',
        paymentRequestId,
        expectedAmount: input.expectedAmount,
      });

      const outcome = await withRetryTx(prisma, async (tx) => {
        // Check student is active inside the transaction
        const payerUser = await tx.user.findUnique({
          where: { id: actor.id },
          select: { status: true },
        });
        if (!payerUser || payerUser.status !== 'active') {
          throw new AppError(403, 'ACCOUNT_NOT_ACTIVE', 'Your account is not active');
        }

        // Insert ledger transaction with ON CONFLICT (initiated_by, idempotency_key) DO NOTHING
        const txInsert = await insertLedgerTxIdempotent(tx, {
          type: 'payment',
          initiatedBy: actor.id,
          idempotencyKey,
          requestHash,
          amountPaise: BigInt(input.expectedAmount),
        });

        if (!txInsert.inserted) {
          const existingPr = await tx.paymentRequest.findUnique({
            where: { transactionId: txInsert.existing.id },
            include: {
              vendor: { select: { id: true, stallName: true } },
            },
          });
          if (!existingPr) {
            throw new AppError(
              409,
              'IDEMPOTENCY_CONFLICT',
              'Idempotency key belongs to another operation'
            );
          }
          const studentWallet = await tx.wallet.findUniqueOrThrow({
            where: { ownerUserId: actor.id },
          });
          const entry = await tx.ledgerEntry.findUnique({
            where: {
              transactionId_walletId: {
                transactionId: txInsert.existing.id,
                walletId: studentWallet.id,
              },
            },
          });
          const amountNum = Number(existingPr.amount);
          return {
            emitted: false,
            result: {
              transactionId: txInsert.existing.id,
              paymentRequestId: existingPr.id,
              vendorId: existingPr.vendorId,
              stallName: existingPr.vendor.stallName,
              shortCode: existingPr.shortCode,
              amount: amountNum,
              paidAt: existingPr.paidAt!.toISOString(),
              balanceAfter: Number(entry?.balanceAfter ?? studentWallet.balance),
              receiptToken: signReceiptToken(
                {
                  txnId: txInsert.existing.id,
                  vendorId: existingPr.vendorId,
                  amount: amountNum,
                },
                secrets.receiptSecret
              ),
            },
          };
        }

        // Claim the payment request atomically with conditional UPDATE
        const claimed = await tx.$queryRaw<
          Array<{
            id: string;
            vendor_id: string;
            vendor_owner_id: string;
            stall_name: string;
            amount: bigint;
            paid_at: Date;
            short_code: string;
          }>
        >`
          UPDATE payment_requests pr
          SET status = 'paid',
              paid_by = ${actor.id}::uuid,
              paid_at = now(),
              transaction_id = ${txInsert.id}::uuid
          FROM vendors v
          JOIN users vu ON vu.id = v.owner_user_id
          WHERE pr.id = ${paymentRequestId}::uuid
            AND pr.vendor_id = v.id
            AND vu.status = 'active'
            AND pr.status = 'pending'
            AND pr.expires_at > now()
            AND pr.amount = ${BigInt(input.expectedAmount)}
            AND (${expectedShortCode}::text IS NULL OR pr.short_code = ${expectedShortCode})
          RETURNING
            pr.id,
            pr.vendor_id,
            v.owner_user_id AS vendor_owner_id,
            v.stall_name,
            pr.amount,
            pr.paid_at,
            pr.short_code
        `;

        const pr = claimed[0];
        if (!pr) {
          // Determine exact failure reason and throw to roll back the ledger_transactions insert
          const existing = await tx.paymentRequest.findUnique({
            where: { id: paymentRequestId },
            include: { vendor: { include: { owner: { select: { status: true } } } } },
          });
          if (!existing) {
            throw new AppError(404, 'PAYMENT_REQUEST_NOT_FOUND', 'Payment request not found');
          }
          if (existing.vendor.owner.status !== 'active') {
            throw new AppError(403, 'VENDOR_NOT_ACTIVE', 'Vendor account is not active');
          }
          if (expectedShortCode && existing.shortCode !== expectedShortCode) {
            throw new AppError(400, 'SHORT_CODE_MISMATCH', 'Short code does not match this request');
          }
          if (Number(existing.amount) !== input.expectedAmount) {
            throw new AppError(409, 'AMOUNT_MISMATCH', 'Expected amount does not match payment request');
          }
          if (existing.status !== 'pending') {
            throw new AppError(
              409,
              'PAYMENT_REQUEST_NOT_PENDING',
              `Payment request is already ${existing.status}`
            );
          }
          if (existing.expiresAt.getTime() <= Date.now()) {
            throw new AppError(409, 'PAYMENT_REQUEST_EXPIRED', 'Payment request has expired');
          }
          throw new AppError(409, 'PAYMENT_CLAIM_FAILED', 'Could not claim payment request');
        }

        const studentWallet = await tx.wallet.findUnique({
          where: { ownerUserId: actor.id },
          select: { id: true, kind: true },
        });
        const vendorWallet = await tx.wallet.findUnique({
          where: { ownerUserId: pr.vendor_owner_id },
          select: { id: true, kind: true },
        });
        if (!studentWallet || !vendorWallet) {
          throw new AppError(404, 'WALLET_NOT_FOUND', 'Participant wallet not found');
        }

        // Lock wallets in ascending UUID order
        await lockWalletsInOrder(tx, [studentWallet.id, vendorWallet.id]);

        // Debit student conditionally (WHERE balance >= amount); throws 409 & rolls back everything if insufficient
        const studentBalanceAfter = await debitWallet(tx, studentWallet.id, pr.amount);
        const vendorBalanceAfter = await creditWallet(tx, vendorWallet.id, pr.amount);

        await insertDoubleEntries(tx, {
          transactionId: txInsert.id,
          fromWalletId: studentWallet.id,
          fromBalanceAfter: studentBalanceAfter,
          toWalletId: vendorWallet.id,
          toBalanceAfter: vendorBalanceAfter,
          amountPaise: pr.amount,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'payment.authorised',
          entityType: 'payment_request',
          entityId: pr.id,
          data: {
            transactionId: txInsert.id,
            vendorId: pr.vendor_id,
            amount: Number(pr.amount),
            studentBalanceAfter: Number(studentBalanceAfter),
          },
          ip,
        });

        const amountNum = Number(pr.amount);
        return {
          emitted: true,
          result: {
            transactionId: txInsert.id,
            paymentRequestId: pr.id,
            vendorId: pr.vendor_id,
            stallName: pr.stall_name,
            shortCode: pr.short_code,
            amount: amountNum,
            paidAt: pr.paid_at.toISOString(),
            balanceAfter: Number(studentBalanceAfter),
            receiptToken: signReceiptToken(
              {
                txnId: txInsert.id,
                vendorId: pr.vendor_id,
                amount: amountNum,
              },
              secrets.receiptSecret
            ),
          },
        };
      });

      if (outcome.emitted) {
        events.emit('payment_request.paid', {
          paymentRequestId: outcome.result.paymentRequestId,
          transactionId: outcome.result.transactionId,
          vendorId: outcome.result.vendorId,
          payerId: actor.id,
          amount: outcome.result.amount,
        });
      }

      return outcome.result;
    },

    async getPaymentRequest(actor: AuthUser, paymentRequestId: string): Promise<PaymentRequestItem> {
      const row = await prisma.paymentRequest.findUnique({
        where: { id: paymentRequestId },
        include: PAYMENT_REQUEST_INCLUDE,
      });

      if (!row) {
        throw new AppError(404, 'PAYMENT_REQUEST_NOT_FOUND', 'Payment request not found');
      }

      const isOwningVendor = row.vendor.ownerUserId === actor.id;
      const isPayer = row.paidBy === actor.id;

      // Another owner's record returns 404
      if (!isOwningVendor && !isPayer) {
        throw new AppError(404, 'PAYMENT_REQUEST_NOT_FOUND', 'Payment request not found');
      }

      const receiptToken =
        isPayer && row.status === 'paid' && row.transactionId && !row.transaction?.reversedBy
          ? signReceiptToken(
              {
                txnId: row.transactionId,
                vendorId: row.vendorId,
                amount: Number(row.amount),
              },
              secrets.receiptSecret
            )
          : null;

      return mapPaymentRequest(row, isPayer ? receiptToken : undefined);
    },

    async listVendorSales(actor: AuthUser): Promise<PaymentRequestItem[]> {
      const vendor = await findVendorByOwner(prisma, actor.id);
      if (!vendor) {
        throw new AppError(403, 'VENDOR_PROFILE_REQUIRED', 'Vendor profile not found');
      }
      const rows = await listVendorPaymentRequests(prisma, vendor.id);
      return rows.map((r) => mapPaymentRequest(r));
    },

    async cancelPaymentRequest(
      actor: AuthUser,
      paymentRequestId: string,
      ip?: string
    ): Promise<PaymentRequestItem> {
      const cancelled = await withRetryTx(prisma, async (tx) => {
        const vendor = await findVendorByOwner(tx, actor.id);
        if (!vendor) {
          throw new AppError(403, 'VENDOR_PROFILE_REQUIRED', 'Vendor profile not found');
        }

        const locked = await tx.$queryRaw<
          Array<{ id: string; vendor_id: string; status: string }>
        >`
          SELECT id, vendor_id, status
          FROM payment_requests
          WHERE id = ${paymentRequestId}::uuid
          FOR UPDATE
        `;

        const row = locked[0];
        // Another owner's record returns 404
        if (!row || row.vendor_id !== vendor.id) {
          throw new AppError(404, 'PAYMENT_REQUEST_NOT_FOUND', 'Payment request not found');
        }

        if (row.status !== 'pending') {
          throw new AppError(
            409,
            'PAYMENT_REQUEST_NOT_PENDING',
            `Cannot cancel a payment request with status "${row.status}"`
          );
        }

        const updated = await tx.paymentRequest.update({
          where: { id: paymentRequestId },
          data: { status: 'cancelled' },
          include: PAYMENT_REQUEST_INCLUDE,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'payment_request.cancelled',
          entityType: 'payment_request',
          entityId: paymentRequestId,
          data: { vendorId: vendor.id },
          ip,
        });

        return mapPaymentRequest(updated);
      });

      events.emit('payment_request.cancelled', {
        paymentRequestId: cancelled.id,
        vendorId: cancelled.vendorId,
      });

      return cancelled;
    },
  };
}
