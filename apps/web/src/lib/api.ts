import type {
  AdminUserItem,
  AdminUserListQuery,
  ApiErrorBody,
  ApiSuccess,
  AuthUser,
  LoginInput,
  PublicConfig,
  RegisterInput,
  UpdateGatePermissionInput,
  UpdateUserStatusInput,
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
  const response = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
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

export const api = {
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
};
