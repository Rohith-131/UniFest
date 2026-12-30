import { z } from 'zod';
import { ROLES, USER_STATUSES } from './permissions.js';

const emailSchema = z.string().trim().email('Enter a valid email address').max(255);
const passwordSchema = z.string().min(10, 'Password must be at least 10 characters').max(128);
const nameSchema = z.string().trim().min(2, 'Name must be at least 2 characters').max(120);

const studentRegisterSchema = z
  .object({
    role: z.literal('student'),
    email: emailSchema,
    name: nameSchema,
    password: passwordSchema,
  })
  .strict();

const clubRegisterSchema = z
  .object({
    role: z.literal('club'),
    email: emailSchema,
    name: nameSchema,
    password: passwordSchema,
    clubName: z.string().trim().min(2, 'Club name must be at least 2 characters').max(120),
    description: z.string().trim().max(500).optional(),
  })
  .strict();

const vendorRegisterSchema = z
  .object({
    role: z.literal('vendor'),
    email: emailSchema,
    name: nameSchema,
    password: passwordSchema,
    stallName: z.string().trim().min(2, 'Stall name must be at least 2 characters').max(120),
    location: z.string().trim().min(2, 'Stall location is required').max(160),
  })
  .strict();

export const registerSchema = z.discriminatedUnion('role', [
  studentRegisterSchema,
  clubRegisterSchema,
  vendorRegisterSchema,
]);

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;

export const adminUserListQuerySchema = z
  .object({
    status: z.enum(USER_STATUSES).optional(),
    role: z.enum(ROLES).optional(),
  })
  .strict();

export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminUserStatusActionSchema = z.enum(['approve', 'reject', 'freeze', 'reactivate']);
export type AdminUserStatusAction = z.infer<typeof adminUserStatusActionSchema>;

export const updateUserStatusSchema = z
  .object({
    action: adminUserStatusActionSchema,
    reason: z.string().trim().min(3, 'Provide a reason (at least 3 characters)').max(500),
  })
  .strict();

export type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>;

export const updateGatePermissionSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

export type UpdateGatePermissionInput = z.infer<typeof updateGatePermissionSchema>;

export const uuidParamSchema = z
  .object({
    id: z.string().uuid('Invalid user ID'),
  })
  .strict();
