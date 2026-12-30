import type { PrismaClient } from '@prisma/client';
import {
  normalizeShortCode,
  type AuthUser,
  type CheckinAdmittedResult,
  type CheckinItem,
  type CheckinListQuery,
  type CreateCheckinInput,
} from '@fest/shared';
import { withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError } from '../../lib/errors.js';
import { getIstDateString, verifyPassToken } from '../../lib/tokens.js';
import { listCheckinsQuery } from './queries.js';

export interface CheckinServiceConfig {
  passPublicKey: string;
  clock?: () => Date;
}

type CheckinTxOutcome =
  | {
      outcome: 'admitted';
      checkin: CheckinItem;
    }
  | {
      outcome: 'duplicate';
      firstCheckinAt: string;
      firstGate: string;
      holderName: string;
      holderKind: 'student' | 'guest' | 'performer';
    }
  | {
      outcome: 'invalid' | 'revoked' | 'expired';
      code: string;
      statusCode: number;
      message: string;
    };

export function createCheckinService(
  prisma: PrismaClient,
  events: EventPublisher,
  config: CheckinServiceConfig
) {
  const getNow = () => (config.clock ? config.clock() : new Date());

  return {
    async scanPass(
      actor: AuthUser,
      input: CreateCheckinInput,
      ip?: string
    ): Promise<CheckinAdmittedResult> {
      const now = getNow();
      const festDayStr = getIstDateString(now);

      const tokenPayload = input.token ? verifyPassToken(input.token, config.passPublicKey) : null;
      const shortCode = input.shortCode ? normalizeShortCode(input.shortCode) : null;

      // IMPORTANT: Transaction commits even on non-admitted outcomes so scan_attempts is ALWAYS persisted!
      const txOutcome = await withRetryTx<CheckinTxOutcome>(prisma, async (tx) => {
        if (input.token && !tokenPayload) {
          await tx.scanAttempt.create({
            data: {
              passId: null,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'invalid',
              createdAt: now,
            },
          });
          return {
            outcome: 'invalid',
            code: 'PASS_INVALID',
            statusCode: 400,
            message: 'Pass signature or token format is invalid',
          };
        }

        type LockedPassRow = {
          id: string;
          short_code: string;
          valid_from: Date;
          valid_to: Date;
          version: number;
          status: string;
          user_name: string | null;
          guest_name: string | null;
          guest_kind: string | null;
        };

        const rows = tokenPayload
          ? await tx.$queryRaw<LockedPassRow[]>`
              SELECT p.id, p.short_code, p.valid_from, p.valid_to, p.version, p.status,
                     u.name AS user_name,
                     g.name AS guest_name,
                     g.kind AS guest_kind
              FROM passes p
              LEFT JOIN users u ON u.id = p.user_id
              LEFT JOIN guest_invitations gi ON gi.id = p.invitation_id
              LEFT JOIN guests g ON g.id = gi.guest_id
              WHERE p.id = ${tokenPayload.passId}::uuid
              FOR SHARE OF p
            `
          : await tx.$queryRaw<LockedPassRow[]>`
              SELECT p.id, p.short_code, p.valid_from, p.valid_to, p.version, p.status,
                     u.name AS user_name,
                     g.name AS guest_name,
                     g.kind AS guest_kind
              FROM passes p
              LEFT JOIN users u ON u.id = p.user_id
              LEFT JOIN guest_invitations gi ON gi.id = p.invitation_id
              LEFT JOIN guests g ON g.id = gi.guest_id
              WHERE p.short_code = ${shortCode!}
              FOR SHARE OF p
            `;

        const pass = rows[0];
        if (!pass) {
          await tx.scanAttempt.create({
            data: {
              passId: null,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'invalid',
              createdAt: now,
            },
          });
          return {
            outcome: 'invalid',
            code: 'PASS_INVALID',
            statusCode: 400,
            message: 'Pass not found',
          };
        }

        if (pass.status !== 'active') {
          await tx.scanAttempt.create({
            data: {
              passId: pass.id,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'revoked',
              createdAt: now,
            },
          });
          return {
            outcome: 'revoked',
            code: 'PASS_REVOKED',
            statusCode: 403,
            message: 'This pass has been revoked',
          };
        }

        if (tokenPayload && tokenPayload.ver !== pass.version) {
          await tx.scanAttempt.create({
            data: {
              passId: pass.id,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'invalid',
              createdAt: now,
            },
          });
          return {
            outcome: 'invalid',
            code: 'PASS_VERSION_MISMATCH',
            statusCode: 400,
            message: 'Pass token version is outdated',
          };
        }

        if (now.getTime() < pass.valid_from.getTime() || now.getTime() > pass.valid_to.getTime()) {
          await tx.scanAttempt.create({
            data: {
              passId: pass.id,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'expired',
              createdAt: now,
            },
          });
          return {
            outcome: 'expired',
            code: 'PASS_EXPIRED',
            statusCode: 409,
            message: 'Pass is outside its valid fest date window',
          };
        }

        const holderName = pass.user_name ?? pass.guest_name ?? 'Pass Holder';
        const holderKind: 'student' | 'guest' | 'performer' = pass.user_name
          ? 'student'
          : ((pass.guest_kind as 'guest' | 'performer') ?? 'guest');

        // Atomic single admission per pass per Asia/Kolkata fest_day
        const inserted = await tx.$queryRaw<Array<{ id: string; created_at: Date }>>`
          INSERT INTO checkins (pass_id, fest_day, gate, scanned_by, created_at)
          VALUES (${pass.id}::uuid, ${festDayStr}::date, ${input.gate}, ${actor.id}::uuid, ${now})
          ON CONFLICT (pass_id, fest_day) DO NOTHING
          RETURNING id, created_at
        `;

        if (!inserted[0]) {
          const existing = await tx.$queryRaw<Array<{ gate: string; created_at: Date }>>`
            SELECT gate, created_at
            FROM checkins
            WHERE pass_id = ${pass.id}::uuid AND fest_day = ${festDayStr}::date
            LIMIT 1
          `;

          await tx.scanAttempt.create({
            data: {
              passId: pass.id,
              scannedBy: actor.id,
              gate: input.gate,
              result: 'duplicate',
              createdAt: now,
            },
          });

          return {
            outcome: 'duplicate',
            firstCheckinAt: (existing[0]?.created_at ?? now).toISOString(),
            firstGate: existing[0]?.gate ?? input.gate,
            holderName,
            holderKind,
          };
        }

        await tx.scanAttempt.create({
          data: {
            passId: pass.id,
            scannedBy: actor.id,
            gate: input.gate,
            result: 'admitted',
            createdAt: now,
          },
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'checkin.admitted',
          entityType: 'checkin',
          entityId: inserted[0].id,
          data: {
            passId: pass.id,
            festDay: festDayStr,
            gate: input.gate,
            holderKind,
          },
          ip,
        });

        return {
          outcome: 'admitted',
          checkin: {
            id: inserted[0].id,
            passId: pass.id,
            festDay: festDayStr,
            gate: input.gate,
            scannedByName: actor.name,
            holderName,
            holderKind,
            shortCode: pass.short_code,
            createdAt: inserted[0].created_at.toISOString(),
          },
        };
      });

      if (txOutcome.outcome === 'admitted') {
        events.emit('checkin.admitted', {
          checkinId: txOutcome.checkin.id,
          passId: txOutcome.checkin.passId,
          festDay: txOutcome.checkin.festDay,
          gate: txOutcome.checkin.gate,
        });
        return { result: 'admitted', checkin: txOutcome.checkin };
      }

      if (txOutcome.outcome === 'duplicate') {
        throw new AppError(
          409,
          'CHECKIN_DUPLICATE',
          `Already checked in today at ${txOutcome.firstGate}`,
          {
            result: 'duplicate',
            firstCheckinAt: txOutcome.firstCheckinAt,
            firstGate: txOutcome.firstGate,
            holderName: txOutcome.holderName,
            holderKind: txOutcome.holderKind,
          }
        );
      }

      throw new AppError(txOutcome.statusCode, txOutcome.code, txOutcome.message, {
        result: txOutcome.outcome,
      });
    },

    async listCheckins(
      query: CheckinListQuery
    ): Promise<{ day: string; checkins: CheckinItem[] }> {
      const dayStr = query.day ?? getIstDateString(getNow());
      const festDayDate = new Date(`${dayStr}T00:00:00.000Z`);
      const rows = await listCheckinsQuery(prisma, festDayDate, query.gate);

      return {
        day: dayStr,
        checkins: rows.map((r) => {
          const holderName =
            r.pass.user?.name ?? r.pass.invitation?.guest.name ?? 'Pass Holder';
          const holderKind: 'student' | 'guest' | 'performer' = r.pass.user
            ? 'student'
            : ((r.pass.invitation?.guest.kind as 'guest' | 'performer') ?? 'guest');

          return {
            id: r.id,
            passId: r.passId,
            festDay: dayStr,
            gate: r.gate,
            scannedByName: r.scanner.name,
            holderName,
            holderKind,
            shortCode: r.pass.shortCode,
            createdAt: r.createdAt.toISOString(),
          };
        }),
      };
    },
  };
}
