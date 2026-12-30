import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckSquare } from 'lucide-react';
import { BOOKING_STATUSES, type BookingItem, type BookingStatus } from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDateTime, formatIstTime } from '@/lib/time';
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

type DecisionModal = {
  booking: BookingItem;
  action: 'approve' | 'reject' | 'cancel';
} | null;

export default function AdminApprovalsPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [statusFilter, setStatusFilter] = React.useState<BookingStatus | ''>('pending');
  const [modal, setModal] = React.useState<DecisionModal>(null);
  const [note, setNote] = React.useState('');
  const [noteError, setNoteError] = React.useState<string | null>(null);

  const bookingsQuery = useQuery({
    queryKey: ['bookings', 'admin', statusFilter],
    queryFn: () => api.listBookings(statusFilter ? { status: statusFilter } : {}),
  });

  const decisionMutation = useMutation({
    mutationFn: (vars: { id: string; action: 'approve' | 'reject' | 'cancel'; note: string }) => {
      if (vars.action === 'approve') return api.approveBooking(vars.id, vars.note || undefined);
      if (vars.action === 'reject') return api.rejectBooking(vars.id, vars.note);
      return api.cancelBooking(vars.id, vars.note || undefined);
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['venue-availability'] });
      const pastTense =
        vars.action === 'approve'
          ? 'approved'
          : vars.action === 'reject'
            ? 'rejected'
            : 'cancelled';
      pushToast({ tone: 'success', title: `Booking ${pastTense}` });
      closeModal();
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Action failed',
        description: err instanceof ApiClientError ? err.message : 'Could not update booking.',
      });
    },
  });

  function closeModal() {
    setModal(null);
    setNote('');
    setNoteError(null);
  }

  function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!modal) return;
    if (modal.action === 'reject' && note.trim().length < 3) {
      setNoteError('Please enter a rejection note (at least 3 characters).');
      return;
    }
    decisionMutation.mutate({
      id: modal.booking.id,
      action: modal.action,
      note: note.trim(),
    });
  }

  const bookings = bookingsQuery.data?.bookings ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">Booking Approvals</h1>
        <p className="text-sm text-muted">
          Review venue booking requests across all clubs (Asia/Kolkata IST). Overlapping pending
          requests are flagged before approval.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 py-4">
          <div className="w-full max-w-xs">
            <Field id="admin-booking-status" label="Status">
              <select
                id="admin-booking-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as BookingStatus | '')}
                className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
              >
                <option value="">All statuses</option>
                {BOOKING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Button
            variant="outline"
            onClick={() => setStatusFilter('')}
            disabled={statusFilter === ''}
          >
            Show all
          </Button>
        </CardContent>
      </Card>

      {bookingsQuery.isLoading ? (
        <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
      ) : bookingsQuery.isError ? (
        <ErrorState
          title="Could not load bookings"
          message={
            bookingsQuery.error instanceof ApiClientError
              ? bookingsQuery.error.message
              : 'Failed to load bookings.'
          }
          onRetry={() => void bookingsQuery.refetch()}
        />
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No bookings in this view"
          description="No venue booking requests match the current filter."
        />
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => (
            <Card key={b.id}>
              <CardContent className="space-y-3 py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">{b.purpose}</p>
                    <p className="text-sm text-muted">
                      {b.clubName} · {b.venueName} ({b.venueBuilding}) · Headcount {b.headcount}/
                      {b.venueCapacity}
                    </p>
                    <p className="mt-1 text-xs font-medium text-ink">
                      {formatIstDateTime(b.startsAt)} – {formatIstTime(b.endsAt)} IST
                    </p>
                  </div>
                  <StatusBadge status={b.status} />
                </div>

                {b.status === 'pending' &&
                (b.clashesWithApproved || (b.overlappingPendingCount ?? 0) > 0) ? (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {b.clashesWithApproved
                        ? 'Clash warning: overlaps an already approved booking for this venue.'
                        : `Clash warning: overlaps ${b.overlappingPendingCount} other pending request(s) for this venue. Only one can be approved.`}
                    </span>
                  </div>
                ) : null}

                {b.requiredFacilities.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {b.requiredFacilities.map((f) => (
                      <span
                        key={f}
                        className="rounded-full border border-border bg-bg px-2 py-0.5 text-xs text-muted"
                      >
                        {f.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                ) : null}

                {b.decisionNote ? (
                  <p className="rounded-[var(--radius-control)] bg-bg px-3 py-2 text-xs text-muted">
                    <span className="font-medium text-ink">Decision note:</span> {b.decisionNote}
                  </p>
                ) : null}

                <div className="flex flex-wrap justify-end gap-2">
                  {b.status === 'pending' ? (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => setModal({ booking: b, action: 'approve' })}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setModal({ booking: b, action: 'reject' })}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {b.status === 'approved' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setModal({ booking: b, action: 'cancel' })}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={modal !== null} onOpenChange={(open) => (!open ? closeModal() : undefined)}>
        <DialogContent>
          {modal ? (
            <form onSubmit={handleConfirm} className="space-y-4">
              <DialogTitle className="capitalize">{modal.action} booking</DialogTitle>
              <DialogDescription>
                {modal.booking.clubName} — &ldquo;{modal.booking.purpose}&rdquo; at{' '}
                {modal.booking.venueName} ({formatIstDateTime(modal.booking.startsAt)} IST).
              </DialogDescription>

              <Field
                id="booking-decision-note"
                label={modal.action === 'reject' ? 'Rejection reason' : 'Optional note'}
                required={modal.action === 'reject'}
                error={noteError ?? undefined}
              >
                <Input
                  id="booking-decision-note"
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setNoteError(null);
                  }}
                  placeholder={
                    modal.action === 'reject'
                      ? 'Explain why this booking is rejected'
                      : 'Optional note for the club'
                  }
                  autoFocus
                />
              </Field>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeModal}
                  disabled={decisionMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={modal.action === 'reject' || modal.action === 'cancel' ? 'danger' : 'primary'}
                  disabled={decisionMutation.isPending}
                >
                  {decisionMutation.isPending ? 'Saving...' : 'Confirm'}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
