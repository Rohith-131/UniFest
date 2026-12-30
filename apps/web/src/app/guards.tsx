import * as React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { PermissionCode, RoleName } from '@fest/shared';
import { PageSkeleton } from '@/components/shared/Skeleton';
import { useAuth } from './providers';

export interface RequireAccessProps {
  role?: RoleName | readonly RoleName[];
  permission?: PermissionCode;
  children: React.ReactNode;
}

export function RequireAccess({ role, permission, children }: RequireAccessProps) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <PageSkeleton />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (user.status !== 'active') {
    return <Navigate to="/403" replace />;
  }

  if (role) {
    const allowed = Array.isArray(role) ? role : [role];
    if (!allowed.includes(user.role)) {
      return <Navigate to="/403" replace />;
    }
  }

  if (permission && !user.permissions.includes(permission)) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
}
