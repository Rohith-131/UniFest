import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Copy, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import {
  GUEST_KINDS,
  ITINERARY_KINDS,
  type GuestKind,
  type InvitationItem,
  type ItineraryKind,
} from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDateTime, istDateTimeToUtcIso, todayIstDateString } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

interface DraftItineraryRow {
  kind: ItineraryKind;
  title: string;
  date: string;
  time: string;
  location: string;
  notes: string;
}

function utcIsoToIstDateAndTime(utcIso: string): { date: string; time: string } {
  const d = new Date(utcIso);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return { date, time };
}

export default function GuestsManagePage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [kind, setKind] = React.useState<GuestKind>('guest');
  const [inviteError, setInviteError] = React.useState<string | null>(null);

  const [oneTimeLink, setOneTimeLink] = React.useState<{
    guestName: string;
    url: string;
    path: string;
  } | null>(null);
  const [revokeTarget, setRevokeTarget] = React.useState<InvitationItem | null>(null);
  const [itineraryTarget, setItineraryTarget] = React.useState<InvitationItem | null>(null);
  const [draftItems, setDraftItems] = React.useState<DraftItineraryRow[]>([]);

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api.listInvitations(),
  });

  const createMutation = useMutation({
    mutationFn: () => api.createInvitation({ name: name.trim(), email: email.trim(), kind }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      setName('');
      setEmail('');
      setInviteError(null);
      setOneTimeLink({
        guestName: res.invitation.guestName,
        url: `${window.location.origin}${res.invitePath}`,
        path: res.invitePath,
      });
      pushToast({ tone: 'success', title: `Invitation created for ${res.invitation.guestName}` });
    },
    onError: (err) => {
      setInviteError(err instanceof ApiClientError ? err.message : 'Could not create invitation');
    },
  });

  const resendMutation = useMutation({
    mutationFn: (id: string) => api.resendInvitation(id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      setOneTimeLink({
        guestName: res.invitation.guestName,
        url: `${window.location.origin}${res.invitePath}`,
        path: res.invitePath,
      });
      pushToast({
        tone: 'info',
        title: 'Invitation link rotated',
        description: 'Previous link is now invalid.',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Could not resend invitation',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.revokeInvitation(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      setRevokeTarget(null);
      pushToast({ tone: 'success', title: 'Invitation and pass revoked' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Revoke failed',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  const itineraryMutation = useMutation({
    mutationFn: (vars: { id: string; rows: DraftItineraryRow[] }) =>
      api.updateItinerary(vars.id, {
        items: vars.rows.map((r) => ({
          kind: r.kind,
          title: r.title.trim(),
          startsAt: istDateTimeToUtcIso(r.date, r.time),
          location: r.location.trim(),
          ...(r.notes.trim() ? { notes: r.notes.trim() } : {}),
        })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      setItineraryTarget(null);
      pushToast({ tone: 'success', title: 'Itinerary updated' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Could not save itinerary',
        description: err instanceof ApiClientError ? err.message : 'Check all item fields.',
      });
    },
  });

  function openItineraryEditor(inv: InvitationItem) {
    setItineraryTarget(inv);
    setDraftItems(
      inv.itineraryItems.length > 0
        ? inv.itineraryItems.map((it) => {
            const { date, time } = utcIsoToIstDateAndTime(it.startsAt);
            return {
              kind: it.kind,
              title: it.title,
              date,
              time,
              location: it.location,
              notes: it.notes ?? '',
            };
          })
        : [
            {
              kind: 'arrival',
              title: 'Campus Welcome & Check-in',
              date: todayIstDateString(0),
              time: '10:00',
              location: 'Main Gate VIP Desk',
              notes: '',
            },
          ]
    );
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      pushToast({ tone: 'success', title: 'Invite link copied to clipboard' });
    } catch {
      pushToast({ tone: 'info', title: 'Select and copy the link manually' });
    }
  }

  function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    setInviteError(null);
    if (name.trim().length < 2) {
      setInviteError('Enter guest name (at least 2 characters).');
      return;
    }
    if (!email.includes('@')) {
      setInviteError('Enter a valid email address.');
      return;
    }
    createMutation.mutate();
  }

  const invitations = invitationsQuery.data?.invitations ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">Guests &amp; Performers</h1>
        <p className="text-sm text-muted">
          Send private invite links (shown once), manage itineraries, and revoke invitations or
          passes.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite Guest or Performer</CardTitle>
          <CardDescription>
            Each host may maintain one active invitation per guest email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleInviteSubmit} className="space-y-4" noValidate>
            {inviteError ? (
              <div
                role="alert"
                className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                {inviteError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <Field id="guest-name" label="Full name" required>
                <Input
                  id="guest-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Dr. Kavita Rao"
                />
              </Field>
              <Field id="guest-email" label="Email address" required>
                <Input
                  id="guest-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="guest@example.com"
                />
              </Field>
              <Field id="guest-kind" label="Category" required>
                <select
                  id="guest-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as GuestKind)}
                  className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
                >
                  {GUEST_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k.charAt(0).toUpperCase() + k.slice(1)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Button type="submit" disabled={createMutation.isPending}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {createMutation.isPending ? 'Creating invite...' : 'Create Invitation Link'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-ink">Invitations ({invitations.length})</h2>
        {invitationsQuery.isLoading ? (
          <Skeleton className="h-32 w-full rounded-[var(--radius-card)]" />
        ) : invitationsQuery.isError ? (
          <ErrorState
            message="Could not load invitations."
            onRetry={() => void invitationsQuery.refetch()}
          />
        ) : invitations.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No invitations sent yet"
            description="Create a guest or performer invitation above to generate a secure invite link."
          />
        ) : (
          <div className="space-y-3">
            {invitations.map((inv) => (
              <Card key={inv.id}>
                <CardContent className="space-y-3 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{inv.guestName}</p>
                      <p className="truncate text-xs text-muted">
                        {inv.guestEmail} · <span className="capitalize">{inv.guestKind}</span> ·
                        Host: {inv.hostName}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Expires {formatIstDateTime(inv.expiresAt)} IST ·{' '}
                        {inv.itineraryItems.length} itinerary item(s)
                        {inv.passShortCode ? ` · Pass code ${inv.passShortCode}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={inv.status} />
                      {inv.passStatus === 'revoked' ? <StatusBadge status="revoked" /> : null}
                    </div>
                  </div>

                  {inv.status !== 'revoked' ? (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openItineraryEditor(inv)}
                      >
                        <Calendar className="h-4 w-4" aria-hidden="true" />
                        Itinerary
                      </Button>
                      {inv.status === 'sent' || inv.status === 'accepted' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={resendMutation.isPending}
                          onClick={() => resendMutation.mutate(inv.id)}
                        >
                          <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          Rotate Link
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setRevokeTarget(inv)}
                      >
                        Revoke
                      </Button>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* One-time Invite Link Modal */}
      <Dialog
        open={oneTimeLink !== null}
        onOpenChange={(open) => (!open ? setOneTimeLink(null) : undefined)}
      >
        <DialogContent>
          {oneTimeLink ? (
            <div className="space-y-4">
              <DialogTitle>Private Invitation Link (Shown Once)</DialogTitle>
              <DialogDescription>
                Copy and send this link to{' '}
                <span className="font-medium text-ink">{oneTimeLink.guestName}</span>. Only its
                hash is stored on the server; rotating the link later invalidates this URL.
              </DialogDescription>
              <div className="rounded-[var(--radius-control)] border border-border bg-bg p-3">
                <code
                  data-testid="generated-invite-link"
                  className="block break-all text-xs text-ink"
                >
                  {oneTimeLink.url}
                </code>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setOneTimeLink(null)}>
                  Done
                </Button>
                <Button onClick={() => void copyLink(oneTimeLink.url)}>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy Link
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Revoke Confirmation Modal */}
      <Dialog
        open={revokeTarget !== null}
        onOpenChange={(open) => (!open ? setRevokeTarget(null) : undefined)}
      >
        <DialogContent>
          <DialogTitle>Revoke Invitation</DialogTitle>
          <DialogDescription>
            Revoke {revokeTarget?.guestName}&rsquo;s invitation? If they already accepted, their
            entry pass will also be revoked immediately.
          </DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => setRevokeTarget(null)}
              disabled={revokeMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => revokeTarget && revokeMutation.mutate(revokeTarget.id)}
              disabled={revokeMutation.isPending}
            >
              {revokeMutation.isPending ? 'Revoking...' : 'Confirm Revoke'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Itinerary Editor Modal */}
      <Dialog
        open={itineraryTarget !== null}
        onOpenChange={(open) => (!open ? setItineraryTarget(null) : undefined)}
      >
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          {itineraryTarget ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                itineraryMutation.mutate({ id: itineraryTarget.id, rows: draftItems });
              }}
              className="space-y-4"
            >
              <DialogTitle>Itinerary — {itineraryTarget.guestName}</DialogTitle>
              <DialogDescription>
                Schedule times are entered in Asia/Kolkata (IST) and stored in UTC.
              </DialogDescription>

              <div className="space-y-3">
                {draftItems.map((row, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-[var(--radius-control)] border border-border bg-bg p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <select
                        aria-label={`Item ${idx + 1} type`}
                        value={row.kind}
                        onChange={(e) =>
                          setDraftItems((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, kind: e.target.value as ItineraryKind } : r
                            )
                          )
                        }
                        className="min-h-11 rounded-[var(--radius-control)] border border-border bg-surface px-2.5 text-xs font-medium capitalize text-ink"
                      >
                        {ITINERARY_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove item ${idx + 1}`}
                        onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    </div>

                    <Input
                      placeholder="Title (e.g. Soundcheck)"
                      value={row.title}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                        )
                      }
                      required
                    />

                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        type="date"
                        value={row.date}
                        onChange={(e) =>
                          setDraftItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, date: e.target.value } : r))
                          )
                        }
                        required
                      />
                      <Input
                        type="time"
                        value={row.time}
                        onChange={(e) =>
                          setDraftItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, time: e.target.value } : r))
                          )
                        }
                        required
                      />
                    </div>

                    <Input
                      placeholder="Location (e.g. Main Auditorium Green Room)"
                      value={row.location}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, location: e.target.value } : r))
                        )
                      }
                      required
                    />

                    <Input
                      placeholder="Notes (optional)"
                      value={row.notes}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r))
                        )
                      }
                    />
                  </div>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraftItems((prev) => [
                    ...prev,
                    {
                      kind: 'performance',
                      title: '',
                      date: todayIstDateString(0),
                      time: '18:00',
                      location: 'Main Auditorium',
                      notes: '',
                    },
                  ])
                }
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Item
              </Button>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setItineraryTarget(null)}
                  disabled={itineraryMutation.isPending}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={itineraryMutation.isPending}>
                  {itineraryMutation.isPending ? 'Saving...' : 'Save Itinerary'}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
