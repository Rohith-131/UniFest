import type { PrismaClient } from '@prisma/client';
import type { AuthUser, LoginInput, RegisterInput } from '@fest/shared';
import { AppError, isPrismaUniqueError } from '../../lib/errors.js';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  SESSION_TTL_MS,
  verifyDummyPassword,
  verifyPassword,
} from '../../lib/crypto.js';
import { buildAuthUser } from '../../middleware/auth.js';
import {
  AUTH_USER_INCLUDE,
  createSessionRecord,
  deleteSessionByTokenHash,
  findRoleByName,
  findUserByEmailWithAuth,
} from './queries.js';

export interface LoginResult {
  user: AuthUser;
  sessionToken: string;
  expiresAt: Date;
}

export interface RegisterResult {
  user: AuthUser;
  pendingApproval: boolean;
  sessionToken?: string;
  expiresAt?: Date;
}

export function createAuthService(prisma: PrismaClient) {
  return {
    async register(input: RegisterInput): Promise<RegisterResult> {
      const passwordHash = await hashPassword(input.password);
      const initialStatus = input.role === 'student' ? 'active' : 'pending';

      try {
        const result = await prisma.$transaction(async (tx) => {
          const role = await findRoleByName(tx, input.role);
          if (!role) {
            throw new AppError(500, 'ROLE_NOT_SEEDED', 'Role reference data is missing');
          }

          const createdUser = await tx.user.create({
            data: {
              email: input.email,
              name: input.name,
              passwordHash,
              roleId: role.id,
              status: initialStatus,
            },
          });

          if (input.role === 'club') {
            await tx.club.create({
              data: {
                ownerUserId: createdUser.id,
                name: input.clubName,
                description: input.description ?? null,
              },
            });
          } else if (input.role === 'vendor') {
            await tx.vendor.create({
              data: {
                ownerUserId: createdUser.id,
                stallName: input.stallName,
                location: input.location,
              },
            });
          }

          if (input.role === 'student' || input.role === 'vendor') {
            await tx.wallet.create({
              data: {
                kind: input.role === 'student' ? 'user' : 'vendor',
                ownerUserId: createdUser.id,
                balance: 0n,
              },
            });
          }

          let sessionToken: string | undefined;
          let expiresAt: Date | undefined;

          if (initialStatus === 'active') {
            sessionToken = generateSessionToken();
            expiresAt = new Date(Date.now() + SESSION_TTL_MS);
            await createSessionRecord(tx, {
              userId: createdUser.id,
              tokenHash: hashSessionToken(sessionToken),
              expiresAt,
            });
          }

          const fullUser = await tx.user.findUniqueOrThrow({
            where: { id: createdUser.id },
            include: AUTH_USER_INCLUDE,
          });

          return {
            user: buildAuthUser(fullUser),
            pendingApproval: initialStatus !== 'active',
            sessionToken,
            expiresAt,
          };
        });

        return result;
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new AppError(
            409,
            'CONFLICT',
            'An account, club, or stall with these details already exists'
          );
        }
        throw err;
      }
    },

    async login(input: LoginInput): Promise<LoginResult> {
      const user = await findUserByEmailWithAuth(prisma, input.email);

      if (!user) {
        await verifyDummyPassword(input.password);
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const validPassword = await verifyPassword(user.passwordHash, input.password);
      if (!validPassword) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      // Only AFTER password verification may account status be reported (403, no session)
      if (user.status === 'pending') {
        throw new AppError(
          403,
          'ACCOUNT_PENDING',
          'Your account is pending admin approval. Please check back once approved.'
        );
      }
      if (user.status === 'rejected') {
        throw new AppError(
          403,
          'ACCOUNT_REJECTED',
          'Your account registration was rejected. Contact the fest administrators.'
        );
      }
      if (user.status === 'frozen') {
        throw new AppError(
          403,
          'ACCOUNT_FROZEN',
          'Your account has been frozen. Contact the fest administrators.'
        );
      }

      const sessionToken = generateSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await createSessionRecord(prisma, {
        userId: user.id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt,
      });

      return {
        user: buildAuthUser(user),
        sessionToken,
        expiresAt,
      };
    },

    async logout(rawToken: string | undefined): Promise<void> {
      if (!rawToken) return;
      const tokenHash = hashSessionToken(rawToken);
      await deleteSessionByTokenHash(prisma, tokenHash);
    },
  };
}
