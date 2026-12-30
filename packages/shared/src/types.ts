import type { PermissionCode, RoleName, UserStatus } from './permissions.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  status: UserStatus;
  permissions: PermissionCode[];
  hasGateGrant: boolean;
  club?: { id: string; name: string; description: string | null } | null;
  vendor?: { id: string; stallName: string; location: string } | null;
}

export interface AdminUserItem {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  status: UserStatus;
  hasGateGrant: boolean;
  createdAt: string;
  club: { id: string; name: string; description: string | null } | null;
  vendor: { id: string; stallName: string; location: string } | null;
}

export interface PublicConfig {
  demoMode: boolean;
  demoAccounts?: ReadonlyArray<{
    role: RoleName;
    email: string;
    label: string;
    status: UserStatus;
    note?: string;
  }>;
}

export interface ApiSuccess<T> {
  data: T;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// --- Slice 2 DTOs ---
export interface VenueItem {
  id: string;
  name: string;
  building: string;
  capacity: number;
  facilities: string[];
  active: boolean;
}

export interface BusyBlock {
  startsAt: string;
  endsAt: string;
}

export interface BookingItem {
  id: string;
  venueId: string;
  venueName: string;
  venueBuilding: string;
  venueCapacity: number;
  clubId: string;
  clubName: string;
  requestedBy: string;
  purpose: string;
  startsAt: string;
  endsAt: string;
  headcount: number;
  requiredFacilities: string[];
  requirements: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  clashesWithApproved?: boolean;
  overlappingPendingCount?: number;
}

export interface WalletSummary {
  id: string;
  kind: 'user' | 'vendor' | 'system';
  balance: number;
}

export interface WalletTransactionItem {
  entryId: string;
  transactionId: string;
  type: 'topup' | 'payment' | 'reversal';
  amount: number;
  signedAmount: number;
  balanceAfter: number;
  createdAt: string;
  reversesId: string | null;
  isReversed: boolean;
  counterpartyName: string;
  note: string | null;
  shortCode: string | null;
  collectedAt: string | null;
  receiptToken?: string | null;
}

export interface TopupIntentItem {
  id: string;
  amount: number;
  status: 'created' | 'paid' | 'failed';
  transactionId: string | null;
  createdAt: string;
}

export interface PaymentRequestItem {
  id: string;
  vendorId: string;
  stallName: string;
  stallLocation: string;
  amount: number;
  note: string | null;
  shortCode: string;
  expiresAt: string;
  status: 'pending' | 'paid' | 'cancelled';
  paidBy: string | null;
  payerName: string | null;
  paidAt: string | null;
  transactionId: string | null;
  collectedAt: string | null;
  createdAt: string;
  isReversed: boolean;
  receiptToken?: string | null;
}

export interface ResolvedPaymentRequest {
  id: string;
  vendorId: string;
  stallName: string;
  stallLocation: string;
  amount: number;
  note: string | null;
  shortCode: string;
  expiresAt: string;
  studentBalance: number;
}

export interface AuthorisedPaymentResult {
  transactionId: string;
  paymentRequestId: string;
  vendorId: string;
  stallName: string;
  shortCode: string;
  amount: number;
  paidAt: string;
  balanceAfter: number;
  receiptToken: string;
}

export interface VerifiedReceiptResult {
  verified: true;
  paymentRequestId: string;
  transactionId: string;
  amount: number;
  shortCode: string;
  payerName: string;
  paidAt: string;
  collectedAt: string;
}

export interface ReversedPaymentResult {
  reversalTransactionId: string;
  reversesTransactionId: string;
  amount: number;
  vendorBalanceAfter: number;
  studentBalanceAfter: number;
  createdAt: string;
}

// --- Slice 3 DTOs ---
export interface ItineraryItemDto {
  id: string;
  kind: 'arrival' | 'transport' | 'rehearsal' | 'performance' | 'hospitality' | 'departure';
  title: string;
  startsAt: string;
  location: string;
  notes: string | null;
}

export interface PassDto {
  id: string;
  shortCode: string;
  validFrom: string;
  validTo: string;
  version: number;
  status: 'active' | 'revoked';
  holderName: string;
  holderKind: 'student' | 'guest' | 'performer';
  token?: string;
}

export interface InvitationItem {
  id: string;
  guestId: string;
  guestName: string;
  guestEmail: string;
  guestKind: 'guest' | 'performer';
  clubId: string | null;
  hostName: string;
  status: 'sent' | 'accepted' | 'declined' | 'revoked';
  expiresAt: string;
  createdAt: string;
  passStatus: 'active' | 'revoked' | null;
  passShortCode: string | null;
  itineraryItems: ItineraryItemDto[];
}

export interface PublicGuestInvitationView {
  invitationId: string;
  guestName: string;
  guestKind: 'guest' | 'performer';
  hostName: string;
  status: 'sent' | 'accepted' | 'declined' | 'revoked';
  expiresAt: string;
  itineraryItems: ItineraryItemDto[];
  pass: PassDto | null;
}

export interface CheckinItem {
  id: string;
  passId: string;
  festDay: string;
  gate: string;
  scannedByName: string;
  holderName: string;
  holderKind: 'student' | 'guest' | 'performer';
  shortCode: string;
  createdAt: string;
}

export interface CheckinAdmittedResult {
  result: 'admitted';
  checkin: CheckinItem;
}

export interface AdminDashboardData {
  day: string;
  generatedAt: string;
  counts: {
    pendingBookings: number;
    pendingAccounts: number;
    bookingsThatDay: number;
    netSalesPaise: number;
    grossSalesPaise: number;
    reversalsPaise: number;
    redemptions: number;
    footfallTotal: number;
    footfallStudents: number;
    footfallGuests: number;
  };
  hourly: Array<{
    hour: number;
    label: string;
    netSalesPaise: number;
    admissions: number;
  }>;
  pendingBookingQueue: Array<{
    id: string;
    purpose: string;
    venueName: string;
    clubName: string;
    startsAt: string;
  }>;
  pendingAccountQueue: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    createdAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    actorName: string | null;
    actorEmail: string | null;
    createdAt: string;
  }>;
}

// --- Final Slice: Proof Lab & Conflict Suggestions DTOs ---
export interface ProofTileOutcome {
  index: number;
  outcome: 'succeeded' | 'replayed' | 'rejected' | 'error';
  code: string;
  message: string;
  latencyMs: number;
}

export interface ProofIntegrityCheck {
  name: string;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface ProofRunReport {
  total: number;
  successful: number;
  replayed: number;
  rejected: number;
  rejectedByReason: Record<string, number>;
  unexpectedErrors: number;
  durationMs: number;
  medianLatencyMs: number;
  p95LatencyMs: number;
  poolSize: number;
  tiles: ProofTileOutcome[];
  integrityChecks: ProofIntegrityCheck[];
  verdict: 'passed' | 'failed';
}

export interface ProofRunItem {
  id: string;
  scenario:
    | 'room_race'
    | 'many_payers_one_request'
    | 'double_spend'
    | 'idempotency_replay'
    | 'gate_race';
  startedBy: string;
  attempts: number;
  status: 'running' | 'passed' | 'failed' | 'error';
  results: ProofRunReport | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface BookingConflictSuggestion {
  kind: 'alternate_venue' | 'alternate_time';
  venueId: string;
  venueName: string;
  venueBuilding: string;
  venueCapacity: number;
  startsAt: string;
  endsAt: string;
  reason: string;
}
