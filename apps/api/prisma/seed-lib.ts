import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
  type RoleName,
  type UserStatus,
} from '@fest/shared';

export const ROLE_IDS: Record<RoleName, number> = {
  student: 1,
  club: 2,
  vendor: 3,
  admin: 4,
};

export interface SeedAccountSpec {
  email: string;
  name: string;
  role: RoleName;
  status: UserStatus;
  gateGrant?: boolean;
  club?: { name: string; description: string };
  vendor?: { stallName: string; location: string };
}

export const DEMO_ACCOUNTS: readonly SeedAccountSpec[] = [
  {
    email: 'admin@fest.test',
    name: 'Aarav Deshmukh',
    role: 'admin',
    status: 'active',
  },
  {
    email: 'student1@fest.test',
    name: 'Diya Nair',
    role: 'student',
    status: 'active',
    gateGrant: true,
  },
  {
    email: 'student2@fest.test',
    name: 'Rohan Kulkarni',
    role: 'student',
    status: 'active',
  },
  {
    email: 'club1@fest.test',
    name: 'Meera Iyer',
    role: 'club',
    status: 'active',
    club: {
      name: 'Pulse Music Society',
      description: 'Live concerts, acoustic nights, and battle of the bands.',
    },
  },
  {
    email: 'club2@fest.test',
    name: 'Siddharth Menon',
    role: 'club',
    status: 'active',
    club: {
      name: 'Vertex Robotics Club',
      description: 'Autonomous bots, drone races, and hardware workshops.',
    },
  },
  {
    email: 'vendor1@fest.test',
    name: 'Kabir Sharma',
    role: 'vendor',
    status: 'active',
    vendor: {
      stallName: 'Chai & Chaat Express',
      location: 'Main Courtyard Stall A1',
    },
  },
  {
    email: 'vendor2@fest.test',
    name: 'Ananya Verma',
    role: 'vendor',
    status: 'active',
    vendor: {
      stallName: 'Cold Brew Cart',
      location: 'Auditorium Plaza Stall B2',
    },
  },
  {
    email: 'vendor3@fest.test',
    name: 'Vikram Rao',
    role: 'vendor',
    status: 'pending',
    vendor: {
      stallName: 'Campus Merch Hub',
      location: 'North Gate Stall C4',
    },
  },
];

export const DEMO_VENUES = [
  {
    name: 'Main Auditorium',
    building: 'Central Block',
    capacity: 600,
    facilities: ['stage', 'sound_system', 'projector', 'green_room', 'ac'],
    active: true,
  },
  {
    name: 'Turing Seminar Hall',
    building: 'Academic Wing B',
    capacity: 180,
    facilities: ['projector', 'podium', 'sound_system', 'ac'],
    active: true,
  },
  {
    name: 'Room 201',
    building: 'Innovation Center',
    capacity: 60,
    facilities: ['whiteboard', 'projector', 'ac'],
    active: true,
  },
  {
    name: 'Room 204',
    building: 'Innovation Center',
    capacity: 45,
    facilities: ['whiteboard', 'tv_display'],
    active: true,
  },
  {
    name: 'Studio Room 105',
    building: 'Arts Pavilion',
    capacity: 30,
    facilities: ['mirrors', 'sound_system', 'ac'],
    active: true,
  },
] as const;

export async function seedReferenceData(prisma: PrismaClient): Promise<void> {
  // 1. Roles
  for (const roleName of ROLES) {
    await prisma.role.upsert({
      where: { id: ROLE_IDS[roleName] },
      update: { name: roleName },
      create: { id: ROLE_IDS[roleName], name: roleName },
    });
  }

  // 2. Permissions
  const permissionIdByCode = new Map<string, number>();
  for (let i = 0; i < ALL_PERMISSIONS.length; i += 1) {
    const code = ALL_PERMISSIONS[i]!;
    const id = i + 1;
    permissionIdByCode.set(code, id);
    await prisma.permission.upsert({
      where: { id },
      update: { code },
      create: { id, code },
    });
  }

  // 3. Role-permission mappings
  for (const roleName of ROLES) {
    const roleId = ROLE_IDS[roleName];
    for (const permCode of ROLE_PERMISSIONS[roleName]) {
      const permissionId = permissionIdByCode.get(permCode)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });
    }
  }

  // 4. System singleton wallet (balance = 0, owner_user_id = null)
  const existingSystemWallet = await prisma.wallet.findFirst({
    where: { kind: 'system' },
  });
  if (!existingSystemWallet) {
    await prisma.wallet.create({
      data: {
        kind: 'system',
        ownerUserId: null,
        balance: 0n,
      },
    });
  }
}

export async function seedDemoData(prisma: PrismaClient, seedPassword: string): Promise<void> {
  if (seedPassword.length < 10) {
    throw new Error('SEED_PASSWORD must be at least 10 characters');
  }

  await seedReferenceData(prisma);

  const passwordHash = await argon2.hash(seedPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  const userIdsByEmail = new Map<string, string>();

  for (const account of DEMO_ACCOUNTS) {
    const existing = await prisma.user.findUnique({ where: { email: account.email } });
    let userId: string;

    if (existing) {
      userId = existing.id;
    } else {
      const created = await prisma.user.create({
        data: {
          email: account.email,
          name: account.name,
          passwordHash,
          roleId: ROLE_IDS[account.role],
          status: account.status,
        },
      });
      userId = created.id;
    }

    userIdsByEmail.set(account.email, userId);

    if (account.club) {
      await prisma.club.upsert({
        where: { ownerUserId: userId },
        update: {},
        create: {
          ownerUserId: userId,
          name: account.club.name,
          description: account.club.description,
        },
      });
    }

    if (account.vendor) {
      await prisma.vendor.upsert({
        where: { ownerUserId: userId },
        update: {},
        create: {
          ownerUserId: userId,
          stallName: account.vendor.stallName,
          location: account.vendor.location,
        },
      });
    }

    if (account.role === 'student' || account.role === 'vendor') {
      await prisma.wallet.upsert({
        where: { ownerUserId: userId },
        update: {},
        create: {
          kind: account.role === 'student' ? 'user' : 'vendor',
          ownerUserId: userId,
          balance: 0n,
        },
      });
    }
  }

  // Gate grant for student1@fest.test
  const adminId = userIdsByEmail.get('admin@fest.test');
  const gatePermission = await prisma.permission.findUnique({
    where: { code: PERMISSIONS.CHECKIN_SCAN },
  });

  if (adminId && gatePermission) {
    for (const account of DEMO_ACCOUNTS) {
      if (!account.gateGrant) continue;
      const targetUserId = userIdsByEmail.get(account.email)!;
      await prisma.userPermission.upsert({
        where: {
          userId_permissionId: {
            userId: targetUserId,
            permissionId: gatePermission.id,
          },
        },
        update: {},
        create: {
          userId: targetUserId,
          permissionId: gatePermission.id,
          grantedBy: adminId,
        },
      });
    }
  }

  // Venues
  for (const venue of DEMO_VENUES) {
    await prisma.venue.upsert({
      where: { name: venue.name },
      update: {},
      create: {
        name: venue.name,
        building: venue.building,
        capacity: venue.capacity,
        facilities: [...venue.facilities],
        active: venue.active,
      },
    });
  }
}

export const ALL_TABLES_FOR_TRUNCATE = [
  'proof_runs',
  'audit_logs',
  'notifications',
  'scan_attempts',
  'checkins',
  'passes',
  'itinerary_items',
  'guest_invitations',
  'guests',
  'payment_requests',
  'topup_intents',
  'ledger_entries',
  'ledger_transactions',
  'wallets',
  'event_registrations',
  'events',
  'bookings',
  'venues',
  'vendors',
  'clubs',
  'sessions',
  'user_permissions',
  'users',
  'role_permissions',
  'permissions',
  'roles',
] as const;
