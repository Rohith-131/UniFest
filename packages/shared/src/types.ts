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
