import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  AuthUser,
  CreateInvitationInput,
  InvitationItem,
  PassDto,
  PublicGuestInvitationView,
  RespondInvitationInput,
  UpdateItineraryInput,
} from '@fest/shared';
import { withRetryTx, writeAuditLog } from '../../db/tx.js';
import type { EventPublisher } from '../../events/bus.js';
import { AppError, isPrismaUniqueError } from '../../lib/errors.js';
import {
  generateInviteLinkToken,
  generateShortCode,
  getFestPassWindow,
  hashInviteLinkToken,
  signPassToken,
} from '../../lib/tokens.js';
import { findClubByOwner, INVITATION_INCLUDE, listInvitationsQuery } from './queries.js';

export interface GuestServiceConfig {
  passPrivateKey: string;
  festStartDate?: string;
  festEndDate?: string;
  clock?: () => Date;
}

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function mapInvitation(row: {
  id: string;
  guestId: string;
  clubId: string | null;
  status: string;
  expiresAt: Date;
  createdAt: Date;
  guest: { id: string; name: string; email: string; kind: string };
  club: { id: string; name: string } | null;
  pass: {
    id: string;
    shortCode: string;
    validFrom: Date;
    validTo: Date;
    version: number;
    status: string;
  } | null;
  itineraryItems: Array<{
    id: string;
    kind: string;
    title: string;
    startsAt: Date;
    location: string;
    notes: string | null;
  }>;
}): InvitationItem {
  return {
    id: row.id,
    guestId: row.guestId,
    guestName: row.guest.name,
    guestEmail: row.guest.email,
    guestKind: row.guest.kind as InvitationItem['guestKind'],
    clubId: row.clubId,
    hostName: row.club ? row.club.name : 'Fest Administration',
    status: row.status as InvitationItem['status'],
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    passStatus: row.pass ? (row.pass.status as 'active' | 'revoked') : null,
    passShortCode: row.pass ? row.pass.shortCode : null,
    itineraryItems: row.itineraryItems.map((it) => ({
      id: it.id,
      kind: it.kind as InvitationItem['itineraryItems'][number]['kind'],
      title: it.title,
      startsAt: it.startsAt.toISOString(),
      location: it.location,
      notes: it.notes,
    })),
  };
}

function mapPublicView(
  row: Parameters<typeof mapInvitation>[0],
  passPrivateKey: string
): PublicGuestInvitationView {
  let pass: PassDto | null = null;
  if (row.pass) {
    pass = {
      id: row.pass.id,
      shortCode: row.pass.shortCode,
      validFrom: row.pass.validFrom.toISOString(),
      validTo: row.pass.validTo.toISOString(),
      version: row.pass.version,
      status: row.pass.status as 'active' | 'revoked',
      holderName: row.guest.name,
      holderKind: row.guest.kind as 'guest' | 'performer',
      ...(row.pass.status === 'active'
        ? {
            token: signPassToken(
              { passId: row.pass.id, ver: row.pass.version },
              passPrivateKey
            ),
          }
        : {}),
    };
  }

  return {
    invitationId: row.id,
    guestName: row.guest.name,
    guestKind: row.guest.kind as 'guest' | 'performer',
    hostName: row.club ? row.club.name : 'Fest Administration',
    status: row.status as PublicGuestInvitationView['status'],
    expiresAt: row.expiresAt.toISOString(),
    itineraryItems: row.itineraryItems.map((it) => ({
      id: it.id,
      kind: it.kind as PublicGuestInvitationView['itineraryItems'][number]['kind'],
      title: it.title,
      startsAt: it.startsAt.toISOString(),
      location: it.location,
      notes: it.notes,
    })),
    pass,
  };
}

async function createPassWithUniqueShortCode(
  tx: Prisma.TransactionClient,
  data: {
    invitationId?: string;
    userId?: string;
    validFrom: Date;
    validTo: Date;
  }
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const shortCode = generateShortCode(8);
    try {
      return await tx.pass.create({
        data: {
          invitationId: data.invitationId ?? null,
          userId: data.userId ?? null,
          shortCode,
          validFrom: data.validFrom,
          validTo: data.validTo,
          version: 1,
          status: 'active',
        },
      });
    } catch (err) {
      if (isPrismaUniqueError(err) && attempt < 4) {
        // Could be shortCode collision or concurrent userId pass creation; caller handles userId
        if (data.userId) {
          const existing = await tx.pass.findUnique({ where: { userId: data.userId } });
          if (existing) return existing;
        }
        continue;
      }
      throw err;
    }
  }
  throw new AppError(500, 'PASS_CODE_FAILED', 'Could not allocate pass short code');
}

export function createGuestService(
  prisma: PrismaClient,
  events: EventPublisher,
  config: GuestServiceConfig
) {
  const getNow = () => (config.clock ? config.clock() : new Date());

  async function resolveOwnedInvitation(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    invitationId: string
  ) {
    const locked = await tx.$queryRaw<
      Array<{ id: string; club_id: string | null; status: string }>
    >`
      SELECT id, club_id, status
      FROM guest_invitations
      WHERE id = ${invitationId}::uuid
      FOR UPDATE
    `;

    const row = locked[0];
    if (!row) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation not found');
    }

    if (actor.role !== 'admin') {
      const club = await findClubByOwner(tx, actor.id);
      if (!club || row.club_id !== club.id) {
        // Another owner's record returns 404
        throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation not found');
      }
    }

    return row;
  }

  return {
    async createInvitation(
      actor: AuthUser,
      input: CreateInvitationInput,
      ip?: string
    ): Promise<{ invitation: InvitationItem; linkToken: string; invitePath: string }> {
      const rawToken = generateInviteLinkToken();
      const tokenHash = hashInviteLinkToken(rawToken);
      const now = getNow();
      const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);

      const created = await withRetryTx(prisma, async (tx) => {
        let clubId: string | null = null;
        if (actor.role !== 'admin') {
          const club = await findClubByOwner(tx, actor.id);
          if (!club) {
            throw new AppError(403, 'CLUB_PROFILE_REQUIRED', 'Club profile required to invite guests');
          }
          clubId = club.id;
        }

        const guest = await tx.guest.upsert({
          where: { email: input.email },
          update: { name: input.name, kind: input.kind },
          create: { name: input.name, email: input.email, kind: input.kind },
        });

        // One active (sent or accepted) invitation per guest per host
        const existingActive = await tx.guestInvitation.findFirst({
          where: {
            guestId: guest.id,
            clubId,
            status: { in: ['sent', 'accepted'] },
          },
          select: { id: true },
        });
        if (existingActive) {
          throw new AppError(
            409,
            'ACTIVE_INVITATION_EXISTS',
            'This guest already has an active invitation from this host'
          );
        }

        const inv = await tx.guestInvitation.create({
          data: {
            guestId: guest.id,
            clubId,
            invitedBy: actor.id,
            eventId: null,
            linkTokenHash: tokenHash,
            expiresAt,
            status: 'sent',
          },
          include: INVITATION_INCLUDE,
        });

        // Never log link token in audit_logs
        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'invitation.created',
          entityType: 'guest_invitation',
          entityId: inv.id,
          data: {
            guestId: guest.id,
            guestKind: guest.kind,
            clubId,
            expiresAt: expiresAt.toISOString(),
          },
          ip,
        });

        return mapInvitation(inv);
      });

      events.emit('invitation.created', {
        invitationId: created.id,
        guestId: created.guestId,
        clubId: created.clubId,
      });

      return {
        invitation: created,
        linkToken: rawToken,
        invitePath: `/guest/${rawToken}`,
      };
    },

    async listInvitations(actor: AuthUser): Promise<InvitationItem[]> {
      if (actor.role === 'admin') {
        const rows = await listInvitationsQuery(prisma);
        return rows.map(mapInvitation);
      }
      const club = await findClubByOwner(prisma, actor.id);
      if (!club) return [];
      const rows = await listInvitationsQuery(prisma, club.id);
      return rows.map(mapInvitation);
    },

    async resendInvitation(
      actor: AuthUser,
      invitationId: string,
      ip?: string
    ): Promise<{ invitation: InvitationItem; linkToken: string; invitePath: string }> {
      const rawToken = generateInviteLinkToken();
      const tokenHash = hashInviteLinkToken(rawToken);
      const expiresAt = new Date(getNow().getTime() + INVITE_TTL_MS);

      const updated = await withRetryTx(prisma, async (tx) => {
        const owned = await resolveOwnedInvitation(tx, actor, invitationId);
        if (owned.status !== 'sent' && owned.status !== 'accepted') {
          throw new AppError(
            409,
            'INVITATION_NOT_RESENDABLE',
            `Cannot resend an invitation with status "${owned.status}"`
          );
        }

        const inv = await tx.guestInvitation.update({
          where: { id: invitationId },
          data: {
            linkTokenHash: tokenHash,
            expiresAt,
          },
          include: INVITATION_INCLUDE,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'invitation.resent',
          entityType: 'guest_invitation',
          entityId: invitationId,
          data: { expiresAt: expiresAt.toISOString() },
          ip,
        });

        return mapInvitation(inv);
      });

      return {
        invitation: updated,
        linkToken: rawToken,
        invitePath: `/guest/${rawToken}`,
      };
    },

    async revokeInvitation(
      actor: AuthUser,
      invitationId: string,
      ip?: string
    ): Promise<InvitationItem> {
      const revoked = await withRetryTx(prisma, async (tx) => {
        const owned = await resolveOwnedInvitation(tx, actor, invitationId);
        if (owned.status === 'revoked') {
          throw new AppError(409, 'INVITATION_ALREADY_REVOKED', 'Invitation is already revoked');
        }

        // Revoke invitation and any associated pass in the same transaction
        await tx.guestInvitation.update({
          where: { id: invitationId },
          data: { status: 'revoked' },
        });

        const passRevoked = await tx.pass.updateMany({
          where: { invitationId, status: 'active' },
          data: { status: 'revoked' },
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'invitation.revoked',
          entityType: 'guest_invitation',
          entityId: invitationId,
          data: { passesRevoked: passRevoked.count },
          ip,
        });

        const reloaded = await tx.guestInvitation.findUniqueOrThrow({
          where: { id: invitationId },
          include: INVITATION_INCLUDE,
        });
        return mapInvitation(reloaded);
      });

      events.emit('invitation.revoked', {
        invitationId: revoked.id,
        actorId: actor.id,
      });

      return revoked;
    },

    async updateItinerary(
      actor: AuthUser,
      invitationId: string,
      input: UpdateItineraryInput,
      ip?: string
    ): Promise<InvitationItem> {
      return withRetryTx(prisma, async (tx) => {
        const owned = await resolveOwnedInvitation(tx, actor, invitationId);
        if (owned.status === 'revoked') {
          throw new AppError(409, 'INVITATION_REVOKED', 'Cannot edit itinerary of a revoked invitation');
        }

        await tx.itineraryItem.deleteMany({
          where: { invitationId },
        });

        if (input.items.length > 0) {
          await tx.itineraryItem.createMany({
            data: input.items.map((item) => ({
              invitationId,
              kind: item.kind,
              title: item.title,
              startsAt: new Date(item.startsAt),
              location: item.location,
              notes: item.notes ?? null,
            })),
          });
        }

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'invitation.itinerary_updated',
          entityType: 'guest_invitation',
          entityId: invitationId,
          data: { itemCount: input.items.length },
          ip,
        });

        const reloaded = await tx.guestInvitation.findUniqueOrThrow({
          where: { id: invitationId },
          include: INVITATION_INCLUDE,
        });
        return mapInvitation(reloaded);
      });
    },

    async getPublicInvitation(linkToken: string): Promise<PublicGuestInvitationView> {
      const tokenHash = hashInviteLinkToken(linkToken);
      const row = await prisma.guestInvitation.findUnique({
        where: { linkTokenHash: tokenHash },
        include: INVITATION_INCLUDE,
      });

      if (!row) {
        throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation link is invalid or has been replaced');
      }
      if (row.status === 'revoked') {
        throw new AppError(409, 'INVITATION_REVOKED', 'This invitation has been revoked');
      }
      if (row.status === 'sent' && row.expiresAt.getTime() <= getNow().getTime()) {
        throw new AppError(409, 'INVITATION_EXPIRED', 'This invitation link has expired');
      }

      return mapPublicView(row, config.passPrivateKey);
    },

    async respondToInvitation(
      linkToken: string,
      input: RespondInvitationInput,
      ip?: string
    ): Promise<PublicGuestInvitationView> {
      const tokenHash = hashInviteLinkToken(linkToken);
      const now = getNow();

      const outcome = await withRetryTx(prisma, async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string; status: string; expires_at: Date }>
        >`
          SELECT id, status, expires_at
          FROM guest_invitations
          WHERE link_token_hash = ${tokenHash}
          FOR UPDATE
        `;

        const row = locked[0];
        if (!row) {
          throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation link is invalid or has been replaced');
        }
        if (row.status === 'revoked') {
          throw new AppError(409, 'INVITATION_REVOKED', 'This invitation has been revoked');
        }
        if (row.status !== 'sent') {
          throw new AppError(
            409,
            'ALREADY_RESPONDED',
            `Invitation has already been ${row.status}`
          );
        }
        if (row.expires_at.getTime() <= now.getTime()) {
          throw new AppError(409, 'INVITATION_EXPIRED', 'This invitation link has expired');
        }

        const nextStatus = input.decision === 'accept' ? 'accepted' : 'declined';
        await tx.guestInvitation.update({
          where: { id: row.id },
          data: { status: nextStatus },
        });

        let issuedPassId: string | undefined;
        if (input.decision === 'accept') {
          const { validFrom, validTo } = getFestPassWindow(
            { festStartDate: config.festStartDate, festEndDate: config.festEndDate },
            now
          );
          const createdPass = await createPassWithUniqueShortCode(tx, {
            invitationId: row.id,
            validFrom,
            validTo,
          });
          issuedPassId = createdPass.id;
        }

        await writeAuditLog(tx, {
          actorId: null,
          action: input.decision === 'accept' ? 'invitation.accepted' : 'invitation.declined',
          entityType: 'guest_invitation',
          entityId: row.id,
          data: { decision: input.decision, passId: issuedPassId ?? null },
          ip,
        });

        const reloaded = await tx.guestInvitation.findUniqueOrThrow({
          where: { id: row.id },
          include: INVITATION_INCLUDE,
        });

        return {
          invitationId: row.id,
          passId: issuedPassId,
          view: mapPublicView(reloaded, config.passPrivateKey),
        };
      });

      events.emit('invitation.responded', {
        invitationId: outcome.invitationId,
        decision: input.decision,
        passId: outcome.passId,
      });

      return outcome.view;
    },

    async getOrIssueStudentPass(actor: AuthUser, ip?: string): Promise<PassDto> {
      if (actor.role !== 'student') {
        throw new AppError(403, 'STUDENT_ONLY', 'Only student accounts have a personal fest pass');
      }

      const now = getNow();
      const pass = await withRetryTx(prisma, async (tx) => {
        const existing = await tx.pass.findUnique({
          where: { userId: actor.id },
        });
        if (existing) return existing;

        const { validFrom, validTo } = getFestPassWindow(
          { festStartDate: config.festStartDate, festEndDate: config.festEndDate },
          now
        );

        const created = await createPassWithUniqueShortCode(tx, {
          userId: actor.id,
          validFrom,
          validTo,
        });

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'pass.issued',
          entityType: 'pass',
          entityId: created.id,
          data: { holderKind: 'student', shortCode: created.shortCode },
          ip,
        });

        return created;
      });

      return {
        id: pass.id,
        shortCode: pass.shortCode,
        validFrom: pass.validFrom.toISOString(),
        validTo: pass.validTo.toISOString(),
        version: pass.version,
        status: pass.status as 'active' | 'revoked',
        holderName: actor.name,
        holderKind: 'student',
        ...(pass.status === 'active'
          ? {
              token: signPassToken({ passId: pass.id, ver: pass.version }, config.passPrivateKey),
            }
          : {}),
      };
    },
  };
}
