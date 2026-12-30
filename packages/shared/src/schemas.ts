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
    id: z.string().uuid('Invalid ID'),
  })
  .strict();

// --- Slice 2: Booking schemas ---
export const BOOKING_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const venueAvailabilityQuerySchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
      .optional(),
  })
  .strict();

export type VenueAvailabilityQuery = z.infer<typeof venueAvailabilityQuerySchema>;

export const createBookingSchema = z
  .object({
    venueId: z.string().uuid('Select a venue'),
    purpose: z.string().trim().min(3, 'Purpose must be at least 3 characters').max(200),
    startsAt: z.string().datetime({ offset: true, message: 'Invalid start time' }),
    endsAt: z.string().datetime({ offset: true, message: 'Invalid end time' }),
    headcount: z.coerce.number().int().min(1, 'Headcount must be at least 1').max(50000),
    requiredFacilities: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    requirements: z.string().trim().max(1000).optional(),
  })
  .strict();

export type CreateBookingInput = z.infer<typeof createBookingSchema>;

export const bookingListQuerySchema = z
  .object({
    status: z.enum(BOOKING_STATUSES).optional(),
    venueId: z.string().uuid().optional(),
  })
  .strict();

export type BookingListQuery = z.infer<typeof bookingListQuerySchema>;

export const approveBookingSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const rejectBookingSchema = z
  .object({
    note: z.string().trim().min(3, 'Rejection note must be at least 3 characters').max(500),
  })
  .strict();

export const cancelBookingSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();

// --- Slice 2: Wallet schemas ---
export const createTopupSchema = z
  .object({
    amount: z.coerce
      .number()
      .int('Amount must be integer paise')
      .min(1000, 'Minimum top-up is ₹10')
      .max(500000, 'Maximum top-up is ₹5,000'),
  })
  .strict();

export type CreateTopupInput = z.infer<typeof createTopupSchema>;

export const confirmTopupSchema = z
  .object({
    outcome: z.enum(['success', 'fail']),
  })
  .strict();

export type ConfirmTopupInput = z.infer<typeof confirmTopupSchema>;

// --- Slice 2: Payment Request QR & Receipt Verification QR schemas ---
export const createPaymentRequestSchema = z
  .object({
    amount: z.coerce
      .number()
      .int('Amount must be integer paise')
      .min(100, 'Minimum charge is ₹1')
      .max(200000, 'Maximum charge is ₹2,000'),
    note: z.string().trim().max(160).optional(),
    createKey: z.string().uuid('createKey must be a valid UUID'),
  })
  .strict();

export type CreatePaymentRequestInput = z.infer<typeof createPaymentRequestSchema>;

export const resolvePaymentRequestSchema = z
  .object({
    token: z.string().trim().min(10).max(2048).optional(),
    shortCode: z.string().trim().min(4).max(20).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.token) !== Boolean(v.shortCode), {
    message: 'Provide either token or shortCode',
  });

export type ResolvePaymentRequestInput = z.infer<typeof resolvePaymentRequestSchema>;

export const authorisePaymentSchema = z
  .object({
    token: z.string().trim().min(10).max(2048).optional(),
    shortCode: z.string().trim().min(4).max(20).optional(),
    expectedAmount: z.coerce.number().int().min(100).max(200000),
  })
  .strict()
  .refine((v) => Boolean(v.token) !== Boolean(v.shortCode), {
    message: 'Provide either token or shortCode',
  });

export type AuthorisePaymentInput = z.infer<typeof authorisePaymentSchema>;

export const verifyReceiptSchema = z
  .object({
    token: z.string().trim().min(10).max(2048).optional(),
    shortCode: z.string().trim().min(4).max(20).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.token) !== Boolean(v.shortCode), {
    message: 'Provide either token or shortCode',
  });

export type VerifyReceiptInput = z.infer<typeof verifyReceiptSchema>;

export const reversePaymentSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export type ReversePaymentInput = z.infer<typeof reversePaymentSchema>;

// --- Slice 3: Guests, Invitations, Passes, Check-in, Dashboard ---
export const GUEST_KINDS = ['guest', 'performer'] as const;
export type GuestKind = (typeof GUEST_KINDS)[number];

export const INVITATION_STATUSES = ['sent', 'accepted', 'declined', 'revoked'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const ITINERARY_KINDS = [
  'arrival',
  'transport',
  'rehearsal',
  'performance',
  'hospitality',
  'departure',
] as const;
export type ItineraryKind = (typeof ITINERARY_KINDS)[number];

export const createInvitationSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    kind: z.enum(GUEST_KINDS),
  })
  .strict();

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const itineraryItemInputSchema = z
  .object({
    kind: z.enum(ITINERARY_KINDS),
    title: z.string().trim().min(2, 'Title must be at least 2 characters').max(140),
    startsAt: z.string().datetime({ offset: true, message: 'Invalid itinerary time' }),
    location: z.string().trim().min(2, 'Location is required').max(160),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const updateItinerarySchema = z
  .object({
    items: z.array(itineraryItemInputSchema).max(50),
  })
  .strict();

export type UpdateItineraryInput = z.infer<typeof updateItinerarySchema>;

export const respondInvitationSchema = z
  .object({
    decision: z.enum(['accept', 'decline']),
  })
  .strict();

export type RespondInvitationInput = z.infer<typeof respondInvitationSchema>;

export const createCheckinSchema = z
  .object({
    token: z.string().trim().min(10).max(2048).optional(),
    shortCode: z.string().trim().min(4).max(20).optional(),
    gate: z.string().trim().min(2, 'Gate name is required').max(80),
  })
  .strict()
  .refine((v) => Boolean(v.token) !== Boolean(v.shortCode), {
    message: 'Provide either token or shortCode',
  });

export type CreateCheckinInput = z.infer<typeof createCheckinSchema>;

export const checkinListQuerySchema = z
  .object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'day must be YYYY-MM-DD')
      .optional(),
    gate: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export type CheckinListQuery = z.infer<typeof checkinListQuerySchema>;

export const dashboardQuerySchema = z
  .object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'day must be YYYY-MM-DD')
      .optional(),
  })
  .strict();

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

// --- Final Slice: Proof Lab ---
export const PROOF_SCENARIOS = [
  'room_race',
  'many_payers_one_request',
  'double_spend',
  'idempotency_replay',
  'gate_race',
] as const;

export type ProofScenario = (typeof PROOF_SCENARIOS)[number];

export const createProofRunSchema = z
  .object({
    scenario: z.enum(PROOF_SCENARIOS),
    attempts: z.coerce.number().int().min(2).max(100).default(50),
  })
  .strict();

export type CreateProofRunInput = z.infer<typeof createProofRunSchema>;
