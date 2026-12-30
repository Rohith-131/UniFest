import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Users } from 'lucide-react';
import {
  ROLES,
  USER_STATUSES,
  type AdminUserItem,
  type AdminUserStatusAction,
  type RoleName,
  type UserStatus,
} from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api, ApiClientError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

type PendingStatusModal = {
  kind: 'status';
  user: AdminUserItem;
  action: AdminUserStatusAction;
};

type PendingGateModal = {
  kind: 'gate';
  user: AdminUserItem;
  nextEnabled: boolean;
};

type PendingModal = PendingStatusModal | PendingGateModal | null;

const ACTION_LABELS: Record<AdminUserStatusAction, string> = {
  approve: 'Approve account',
  reject: 'Reject account',
  freeze: 'Freeze account',
  reactivate: 'Reactivate account',
};

export default function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [statusFilter, setStatusFilter] = React.useState<UserStatus | ''>('');
  const [roleFilter, setRoleFilter] = React.useState<RoleName | ''>('');
  const [modal, setModal] = React.useState<PendingModal>(null);
  const [reason, setReason] = React.useState('');
  const [reasonError, setReasonError] = React.useState<string | null>(null);

  const queryKey = ['admin', 'users', { status: statusFilter, role: roleFilter }] as const;

  const usersQuery = useQuery({
    queryKey,
    queryFn: () =>
      api.listAdminUsers({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(roleFilter ? { role: roleFilter } : {}),
      }),
  });

  const statusMutation = useMutation({
    mutationFn: (vars: { userId: string; action: AdminUserStatusAction; reason: string }) =>
      api.updateAdminUserStatus(vars.userId, { action: vars.action, reason: vars.reason }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      pushToast({
        tone: 'success',
        title: `User status updated (${vars.action})`,
      });
      closeModal();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Status update failed',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  const gateMutation = useMutation({
    mutationFn: (vars: { userId: string; enabled: boolean }) =>
      api.setAdminUserGatePermission(vars.userId, { enabled: vars.enabled }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      pushToast({
        tone: 'success',
        title: vars.enabled ? 'Gate access granted' : 'Gate access revoked',
      });
      closeModal();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Gate permission update failed',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  function closeModal() {
    setModal(null);
    setReason('');
    setReasonError(null);
  }

  function openStatusModal(target: AdminUserItem, action: AdminUserStatusAction) {
    setReason('');
    setReasonError(null);
    setModal({ kind: 'status', user: target, action });
  }

  function openGateModal(target: AdminUserItem, nextEnabled: boolean) {
    setModal({ kind: 'gate', user: target, nextEnabled });
  }

  function handleConfirmModal(e: React.FormEvent) {
    e.preventDefault();
    if (!modal) return;

    if (modal.kind === 'status') {
      const trimmed = reason.trim();
      if (trimmed.length < 3) {
        setReasonError('Please provide a reason of at least 3 characters.');
        return;
      }
      statusMutation.mutate({
        userId: modal.user.id,
        action: modal.action,
        reason: trimmed,
      });
    } else {
      gateMutation.mutate({
        userId: modal.user.id,
        enabled: modal.nextEnabled,
      });
    }
  }

  const users = usersQuery.data?.users ?? [];
  const isBusy = statusMutation.isPending || gateMutation.isPending;

  function renderActionButtons(item: AdminUserItem) {
    const isSelf = item.id === currentUser?.id;

    return (
      <div className="flex flex-wrap gap-2">
        {!isSelf && item.status === 'pending' ? (
          <>
            <Button
              size="sm"
              variant="primary"
              onClick={() => openStatusModal(item, 'approve')}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => openStatusModal(item, 'reject')}
            >
              Reject
            </Button>
          </>
        ) : null}

        {!isSelf && item.status === 'active' ? (
          <Button
            size="sm"
            variant="danger"
            onClick={() => openStatusModal(item, 'freeze')}
          >
            Freeze
          </Button>
        ) : null}

        {!isSelf && (item.status === 'frozen' || item.status === 'rejected') ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => openStatusModal(item, 'reactivate')}
          >
            Reactivate
          </Button>
        ) : null}

        {item.role !== 'admin' ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => openGateModal(item, !item.hasGateGrant)}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{item.hasGateGrant ? 'Revoke Gate' : 'Grant Gate'}</span>
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">Users &amp; Access</h1>
        <p className="text-sm text-muted">
          Review pending clubs and vendors, freeze or reactivate accounts, and manage gate scanner
          grants.
        </p>
      </div>

      <Card>
        <CardContent className="grid gap-3 py-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="filter-status" label="Status">
            <select
              id="filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as UserStatus | '')}
              className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
            >
              <option value="">All statuses</option>
              {USER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </Field>

          <Field id="filter-role" label="Role">
            <select
              id="filter-role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as RoleName | '')}
              className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
            >
              <option value="">All roles</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r.charAt(0).toUpperCase() + r.slice(1)}
                </option>
              ))}
            </select>
          </Field>

          <div className="flex items-end">
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => {
                setStatusFilter('');
                setRoleFilter('');
              }}
              disabled={!statusFilter && !roleFilter}
            >
              Clear filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {usersQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
        </div>
      ) : usersQuery.isError ? (
        <ErrorState
          title="Could not load users"
          message={
            usersQuery.error instanceof ApiClientError
              ? usersQuery.error.message
              : 'Failed to load the user directory.'
          }
          onRetry={() => void usersQuery.refetch()}
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No matching accounts"
          description="No users match the selected status and role filters."
        />
      ) : (
        <>
          {/* Mobile card layout (360px friendly, no horizontal overflow) */}
          <div className="space-y-3 md:hidden">
            {users.map((item) => (
              <Card key={item.id}>
                <CardContent className="space-y-3 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{item.name}</p>
                      <p className="truncate text-xs text-muted">{item.email}</p>
                    </div>
                    <StatusBadge status={item.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="rounded bg-bg px-2 py-1 font-medium capitalize text-ink">
                      {item.role}
                    </span>
                    {item.club ? <span>Club: {item.club.name}</span> : null}
                    {item.vendor ? <span>Stall: {item.vendor.stallName}</span> : null}
                    {item.hasGateGrant ? <StatusBadge status="gate" /> : null}
                  </div>
                  {renderActionButtons(item)}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop table layout */}
          <Card className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-bg text-xs font-semibold uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role / Profile</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {users.map((item) => (
                    <tr key={item.id} className="hover:bg-bg/50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{item.name}</p>
                        <p className="text-xs text-muted">{item.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium capitalize text-ink">{item.role}</p>
                        {item.club ? (
                          <p className="text-xs text-muted">{item.club.name}</p>
                        ) : null}
                        {item.vendor ? (
                          <p className="text-xs text-muted">
                            {item.vendor.stallName} · {item.vendor.location}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={item.status} />
                          {item.hasGateGrant ? <StatusBadge status="gate" /> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end">{renderActionButtons(item)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Dialog open={modal !== null} onOpenChange={(open) => (!open ? closeModal() : undefined)}>
        <DialogContent>
          {modal?.kind === 'status' ? (
            <form onSubmit={handleConfirmModal} className="space-y-4">
              <DialogTitle>{ACTION_LABELS[modal.action]}</DialogTitle>
              <DialogDescription>
                Confirm <span className="font-medium text-ink">{modal.action}</span> for{' '}
                <span className="font-medium text-ink">{modal.user.name}</span> ({modal.user.email}
                ).
                {modal.action === 'freeze'
                  ? ' Freezing immediately invalidates all active sessions for this user.'
                  : ''}
              </DialogDescription>

              <Field
                id="status-reason"
                label="Audit reason"
                error={reasonError ?? undefined}
                required
              >
                <Input
                  id="status-reason"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setReasonError(null);
                  }}
                  placeholder="Document why this change is being made"
                  autoFocus
                />
              </Field>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={closeModal} disabled={isBusy}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={modal.action === 'freeze' || modal.action === 'reject' ? 'danger' : 'primary'}
                  disabled={isBusy}
                >
                  {isBusy ? 'Saving...' : 'Confirm'}
                </Button>
              </div>
            </form>
          ) : modal?.kind === 'gate' ? (
            <form onSubmit={handleConfirmModal} className="space-y-4">
              <DialogTitle>
                {modal.nextEnabled ? 'Grant gate check-in access' : 'Revoke gate check-in access'}
              </DialogTitle>
              <DialogDescription>
                {modal.nextEnabled
                  ? `Grant the checkin:scan permission to ${modal.user.name} (${modal.user.email})? They will see a Gate link in their workspace.`
                  : `Revoke the checkin:scan permission from ${modal.user.name} (${modal.user.email})?`}
              </DialogDescription>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={closeModal} disabled={isBusy}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={modal.nextEnabled ? 'primary' : 'danger'}
                  disabled={isBusy}
                >
                  {isBusy ? 'Saving...' : 'Confirm'}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
