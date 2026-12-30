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
