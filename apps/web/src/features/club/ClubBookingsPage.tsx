import * as React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Plus } from 'lucide-react';
import { BOOKING_STATUSES, type BookingItem, type BookingStatus } from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDateTime, formatIstTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

export default function ClubBookingsPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [statusFilter, setStatusFilter] = React.useState<BookingStatus | ''>('');
  const [cancelTarget, setCancelTarget] = React.useState<BookingItem | null>(null);

  const bookingsQuery = useQuery({
    queryKey: ['bookings', 'club', statusFilter],
    queryFn: () => api.listBookings(statusFilter ? { status: statusFilter } : {}),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelBooking(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['venue-availability'] });
      pushToast({ tone: 'success', title: 'Booking cancelled' });
      setCancelTarget(null);
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Cancel failed',
        description: err instanceof ApiClientError ? err.message : 'Could not cancel booking.',
      });
    },
  });

  const bookings = bookingsQuery.data?.bookings ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">My Bookings</h1>
          <p className="text-sm text-muted">Track venue booking requests for your club (IST).</p>
        </div>
        <Button asChild>
          <Link to="/club/availability">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Request
          </Link>
        </Button>
      </div>

      <Card>
        <CardContent className="py-4">
          <div className="max-w-xs">
            <Field id="club-booking-status" label="Filter by status">
              <select
                id="club-booking-status"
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
        </CardContent>
      </Card>

      {bookingsQuery.isLoading ? (
        <Skeleton className="h-36 w-full rounded-[var(--radius-card)]" />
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
          icon={CalendarCheck}
          title="No bookings found"
          description="Request a venue slot from Availability to see your club bookings here."
          action={
            <Button asChild>
              <Link to="/club/availability">Check Availability</Link>
            </Button>
          }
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
                      {b.venueName} · {b.venueBuilding} · Headcount {b.headcount}
                    </p>
                    <p className="mt-1 text-xs font-medium text-ink">
                      {formatIstDateTime(b.startsAt)} – {formatIstTime(b.endsAt)} IST
                    </p>
                  </div>
                  <StatusBadge status={b.status} />
                </div>

                {b.decisionNote ? (
                  <p className="rounded-[var(--radius-control)] bg-bg px-3 py-2 text-xs text-muted">
                    <span className="font-medium text-ink">Admin note:</span> {b.decisionNote}
                  </p>
                ) : null}

                {b.status === 'pending' || b.status === 'approved' ? (
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" onClick={() => setCancelTarget(b)}>
                      Cancel booking
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => (!open ? setCancelTarget(null) : undefined)}
      >
        <DialogContent>
          <DialogTitle>Cancel booking</DialogTitle>
          <DialogDescription>
            Cancel &ldquo;{cancelTarget?.purpose}&rdquo; at {cancelTarget?.venueName}? This frees
            the slot immediately.
          </DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => setCancelTarget(null)}
              disabled={cancelMutation.isPending}
            >
              Keep booking
            </Button>
            <Button
              variant="danger"
              onClick={() => cancelTarget && cancelMutation.mutate(cancelTarget.id)}
              disabled={cancelMutation.isPending}
            >
              {cancelMutation.isPending ? 'Cancelling...' : 'Confirm cancel'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
