import type {
  AdminDashboardData,
  AdminUserItem,
  AdminUserListQuery,
  ApiErrorBody,
  ApiSuccess,
  AuthorisedPaymentResult,
  AuthorisePaymentInput,
  AuthUser,
  BookingItem,
  BookingListQuery,
  BusyBlock,
  CheckinAdmittedResult,
  CheckinItem,
  CheckinListQuery,
  ConfirmTopupInput,
  CreateBookingInput,
  CreateCheckinInput,
  CreateInvitationInput,
  CreatePaymentRequestInput,
  CreateProofRunInput,
  CreateTopupInput,
  InvitationItem,
  LoginInput,
  PassDto,
  PaymentRequestItem,
  ProofRunItem,
  PublicConfig,
  PublicGuestInvitationView,
  RegisterInput,
  ResolvedPaymentRequest,
  ResolvePaymentRequestInput,
  RespondInvitationInput,
  ReversedPaymentResult,
  ReversePaymentInput,
  TopupIntentItem,
  UpdateGatePermissionInput,
  UpdateItineraryInput,
  UpdateUserStatusInput,
  VenueItem,
  VerifiedReceiptResult,
  VerifyReceiptInput,
  WalletSummary,
  WalletTransactionItem,
} from '@fest/shared';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const { headers, ...restInit } = init ?? {};
  const response = await fetch(url, {
    credentials: 'include',
    ...restInit,
    headers: {
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    },
  });

  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as ApiSuccess<T> | ApiErrorBody) : null;

  if (!response.ok) {
    const err = parsed && 'error' in parsed ? parsed.error : null;
    throw new ApiClientError(
      response.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `Request failed (${response.status})`,
      err?.details
    );
  }

  if (!parsed || !('data' in parsed)) {
    throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'Unexpected server response');
  }

  return parsed.data;
}

export function newUuid(): string {
  return crypto.randomUUID();
}

export const api = {
  // Slice 1: Config, Auth, Admin Users
  getConfig(): Promise<PublicConfig> {
    return request<PublicConfig>('/api/config', { method: 'GET' });
  },
  getMe(): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/me', { method: 'GET' });
  },
  login(input: LoginInput): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  register(input: RegisterInput): Promise<{ user: AuthUser; pendingApproval: boolean }> {
    return request<{ user: AuthUser; pendingApproval: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  logout(): Promise<{ loggedOut: boolean }> {
    return request<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  listAdminUsers(filters: AdminUserListQuery): Promise<{ users: AdminUserItem[] }> {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.role) params.set('role', filters.role);
    const qs = params.toString();
    return request<{ users: AdminUserItem[] }>(`/api/admin/users${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });
  },
  updateAdminUserStatus(
    userId: string,
    input: UpdateUserStatusInput
  ): Promise<{ user: AdminUserItem }> {
    return request<{ user: AdminUserItem }>(`/api/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  setAdminUserGatePermission(
    userId: string,
    input: UpdateGatePermissionInput
  ): Promise<{ user: AdminUserItem }> {
    return request<{ user: AdminUserItem }>(`/api/admin/users/${userId}/permissions/gate`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  // Slice 2 Part A: Venues & Bookings
  listVenues(): Promise<{ venues: VenueItem[] }> {
    return request<{ venues: VenueItem[] }>('/api/venues', { method: 'GET' });
  },
  getVenueAvailability(
    venueId: string,
    date: string
  ): Promise<{ venue: VenueItem; date: string; busyBlocks: BusyBlock[] }> {
    const params = new URLSearchParams({ date });
    return request<{ venue: VenueItem; date: string; busyBlocks: BusyBlock[] }>(
      `/api/venues/${venueId}/availability?${params.toString()}`,
      { method: 'GET' }
    );
  },
  createBooking(input: CreateBookingInput): Promise<{ booking: BookingItem }> {
    return request<{ booking: BookingItem }>('/api/bookings', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  listBookings(filters: BookingListQuery = {}): Promise<{ bookings: BookingItem[] }> {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.venueId) params.set('venueId', filters.venueId);
    const qs = params.toString();
    return request<{ bookings: BookingItem[] }>(`/api/bookings${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });
  },
  approveBooking(bookingId: string, note?: string): Promise<{ booking: BookingItem }> {
    return request<{ booking: BookingItem }>(`/api/bookings/${bookingId}/approve`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    });
  },
  rejectBooking(bookingId: string, note: string): Promise<{ booking: BookingItem }> {
    return request<{ booking: BookingItem }>(`/api/bookings/${bookingId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },
  cancelBooking(bookingId: string, note?: string): Promise<{ booking: BookingItem }> {
    return request<{ booking: BookingItem }>(`/api/bookings/${bookingId}/cancel`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    });
  },

  // Slice 2 Part B: Wallet & Top-ups
  getWallet(): Promise<{ wallet: WalletSummary }> {
    return request<{ wallet: WalletSummary }>('/api/wallet', { method: 'GET' });
  },
  listWalletTransactions(): Promise<{ transactions: WalletTransactionItem[] }> {
    return request<{ transactions: WalletTransactionItem[] }>('/api/wallet/transactions', {
      method: 'GET',
    });
  },
  createTopup(input: CreateTopupInput): Promise<{ intent: TopupIntentItem }> {
    return request<{ intent: TopupIntentItem }>('/api/wallet/topups', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  confirmTopup(
    intentId: string,
    input: ConfirmTopupInput,
    idempotencyKey: string
  ): Promise<{ intent: TopupIntentItem; balance: number }> {
    return request<{ intent: TopupIntentItem; balance: number }>(
      `/api/wallet/topups/${intentId}/confirm`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
      }
    );
  },

  // Slice 2 Part C: Payment Request QR
  createPaymentRequest(
    input: CreatePaymentRequestInput
  ): Promise<{ paymentRequest: PaymentRequestItem; token: string }> {
    return request<{ paymentRequest: PaymentRequestItem; token: string }>(
      '/api/payment-requests',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },
  listPaymentRequests(): Promise<{ paymentRequests: PaymentRequestItem[] }> {
    return request<{ paymentRequests: PaymentRequestItem[] }>('/api/payment-requests', {
      method: 'GET',
    });
  },
  getPaymentRequest(id: string): Promise<{ paymentRequest: PaymentRequestItem }> {
    return request<{ paymentRequest: PaymentRequestItem }>(`/api/payment-requests/${id}`, {
      method: 'GET',
    });
  },
  cancelPaymentRequest(id: string): Promise<{ paymentRequest: PaymentRequestItem }> {
    return request<{ paymentRequest: PaymentRequestItem }>(`/api/payment-requests/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
  resolvePaymentRequest(
    input: ResolvePaymentRequestInput
  ): Promise<{ paymentRequest: ResolvedPaymentRequest }> {
    return request<{ paymentRequest: ResolvedPaymentRequest }>('/api/payment-requests/resolve', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  authorisePaymentRequest(
    id: string,
    input: AuthorisePaymentInput,
    idempotencyKey: string
  ): Promise<{ payment: AuthorisedPaymentResult }> {
    return request<{ payment: AuthorisedPaymentResult }>(`/api/payment-requests/${id}/authorise`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(input),
    });
  },

  // Slice 2 Part D: Receipt Verification QR & Reversals
  verifyReceipt(input: VerifyReceiptInput): Promise<{ receipt: VerifiedReceiptResult }> {
    return request<{ receipt: VerifiedReceiptResult }>('/api/receipts/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  reversePayment(
    transactionId: string,
    input: ReversePaymentInput,
    idempotencyKey: string
  ): Promise<{ reversal: ReversedPaymentResult }> {
    return request<{ reversal: ReversedPaymentResult }>(`/api/payments/${transactionId}/reverse`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(input),
    });
  },

  // Slice 3 Part A: Guests, Invitations & Passes
  listInvitations(): Promise<{ invitations: InvitationItem[] }> {
    return request<{ invitations: InvitationItem[] }>('/api/invitations', { method: 'GET' });
  },
  createInvitation(
    input: CreateInvitationInput
  ): Promise<{ invitation: InvitationItem; linkToken: string; invitePath: string }> {
    return request<{ invitation: InvitationItem; linkToken: string; invitePath: string }>(
      '/api/invitations',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  resendInvitation(
    id: string
  ): Promise<{ invitation: InvitationItem; linkToken: string; invitePath: string }> {
    return request<{ invitation: InvitationItem; linkToken: string; invitePath: string }>(
      `/api/invitations/${id}/resend`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },
  revokeInvitation(id: string): Promise<{ invitation: InvitationItem }> {
    return request<{ invitation: InvitationItem }>(`/api/invitations/${id}/revoke`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
  updateItinerary(id: string, input: UpdateItineraryInput): Promise<{ invitation: InvitationItem }> {
    return request<{ invitation: InvitationItem }>(`/api/invitations/${id}/itinerary`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  getPublicGuestInvitation(linkToken: string): Promise<{ invitation: PublicGuestInvitationView }> {
    return request<{ invitation: PublicGuestInvitationView }>(
      `/api/guest/${encodeURIComponent(linkToken)}`,
      { method: 'GET' }
    );
  },
  respondPublicGuestInvitation(
    linkToken: string,
    input: RespondInvitationInput
  ): Promise<{ invitation: PublicGuestInvitationView }> {
    return request<{ invitation: PublicGuestInvitationView }>(
      `/api/guest/${encodeURIComponent(linkToken)}/respond`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  getMyPass(): Promise<{ pass: PassDto }> {
    return request<{ pass: PassDto }>('/api/me/pass', { method: 'GET' });
  },

  // Slice 3 Part B: Gate Check-in
  submitCheckin(input: CreateCheckinInput): Promise<CheckinAdmittedResult> {
    return request<CheckinAdmittedResult>('/api/checkins', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  listCheckins(query: CheckinListQuery = {}): Promise<{ day: string; checkins: CheckinItem[] }> {
    const params = new URLSearchParams();
    if (query.day) params.set('day', query.day);
    if (query.gate) params.set('gate', query.gate);
    const qs = params.toString();
    return request<{ day: string; checkins: CheckinItem[] }>(
      `/api/checkins${qs ? `?${qs}` : ''}`,
      { method: 'GET' }
    );
  },

  // Slice 3 Part C: Admin Dashboard
  getAdminDashboard(day?: string): Promise<{ dashboard: AdminDashboardData }> {
    const qs = day ? `?day=${encodeURIComponent(day)}` : '';
    return request<{ dashboard: AdminDashboardData }>(`/api/admin/dashboard${qs}`, {
      method: 'GET',
    });
  },

  // Final Slice Part B: Proof Lab
  listProofRuns(): Promise<{ enabled: boolean; runs: ProofRunItem[] }> {
    return request<{ enabled: boolean; runs: ProofRunItem[] }>('/api/admin/proof/runs', {
      method: 'GET',
    });
  },
  startProofRun(input: CreateProofRunInput): Promise<{ runId: string; run: ProofRunItem }> {
    return request<{ runId: string; run: ProofRunItem }>('/api/admin/proof/runs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  getProofRun(runId: string): Promise<{ run: ProofRunItem }> {
    return request<{ run: ProofRunItem }>(`/api/admin/proof/runs/${runId}`, {
      method: 'GET',
    });
  },
};
