import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCircle2, Clock, MapPin, Sparkles, XCircle } from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDate, formatIstDateTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/shared/ErrorState';
import { QrCodeCanvas } from '@/components/shared/QrCodeCanvas';
import { PageSkeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

export default function GuestPortalPage() {
  const { linkToken = '' } = useParams<{ linkToken: string }>();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const inviteQuery = useQuery({
    queryKey: ['public-guest-invite', linkToken],
    queryFn: () => api.getPublicGuestInvitation(linkToken),
    enabled: Boolean(linkToken),
    retry: false,
  });

  const respondMutation = useMutation({
    mutationFn: (decision: 'accept' | 'decline') =>
      api.respondPublicGuestInvitation(linkToken, { decision }),
    onSuccess: (res, decision) => {
      qc.setQueryData(['public-guest-invite', linkToken], res);
      pushToast({
        tone: decision === 'accept' ? 'success' : 'info',
        title:
          decision === 'accept'
            ? 'Invitation accepted — your entry pass is ready'
            : 'Invitation declined',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Could not submit response',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  if (inviteQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (inviteQuery.isError || !inviteQuery.data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-8">
        <div className="w-full max-w-md">
          <ErrorState
            title="Invitation unavailable"
            message={
              inviteQuery.error instanceof ApiClientError
                ? inviteQuery.error.message
                : 'This invitation link is invalid, expired, or revoked.'
            }
          />
        </div>
      </div>
    );
  }

  const invite = inviteQuery.data.invitation;

  return (
    <div className="min-h-screen bg-bg px-4 py-6">
      <div className="mx-auto max-w-md space-y-4">
        <div className="text-center">
          <div className="mx-auto mb-2 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span>Campus Fest Guest Portal</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Welcome, {invite.guestName}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Invited as <span className="font-medium capitalize text-ink">{invite.guestKind}</span> by{' '}
            <span className="font-medium text-ink">{invite.hostName}</span>
          </p>
        </div>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Invitation Status</CardTitle>
              <StatusBadge status={invite.status} />
            </div>
            <CardDescription>
              Expires {formatIstDateTime(invite.expiresAt)} IST
            </CardDescription>
          </CardHeader>
          <CardContent>
            {invite.status === 'sent' ? (
              <div className="space-y-3">
                <p className="text-sm text-muted">
                  Accept to immediately receive your signed Campus Fest entry pass and gate code.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    size="lg"
                    disabled={respondMutation.isPending}
                    onClick={() => respondMutation.mutate('accept')}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Accept
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={respondMutation.isPending}
                    onClick={() => respondMutation.mutate('decline')}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    Decline
                  </Button>
                </div>
              </div>
            ) : invite.status === 'declined' ? (
              <p className="text-sm text-muted">
                You declined this invitation. Contact {invite.hostName} if your plans change.
              </p>
            ) : (
              <p className="text-sm text-muted">
                Your attendance is confirmed. Present your pass below at any campus fest gate.
              </p>
            )}
          </CardContent>
        </Card>

        {invite.pass ? (
          <Card>
            <CardHeader className="text-center">
              <div className="mx-auto mb-1 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ed25519 Signed Entry Pass</span>
              </div>
              <CardTitle>{invite.pass.holderName}</CardTitle>
              <CardDescription className="capitalize">
                {invite.pass.holderKind} · Valid {formatIstDate(invite.pass.validFrom)} –{' '}
                {formatIstDate(invite.pass.validTo)} IST
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center space-y-4">
              {invite.pass.status === 'active' && invite.pass.token ? (
                <>
                  <QrCodeCanvas value={invite.pass.token} size={220} label="Guest entry pass QR" />
                  <div className="text-center">
                    <p className="text-xs font-medium uppercase tracking-wider text-muted">
                      Gate fallback code
                    </p>
                    <p
                      data-testid="guest-pass-short-code"
                      className="mt-1 font-mono text-2xl font-bold tracking-widest text-ink"
                    >
                      {invite.pass.shortCode}
                    </p>
                  </div>
                </>
              ) : (
                <div className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft p-4 text-center text-sm text-danger">
                  This pass has been revoked and is no longer valid for entry.
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Itinerary</CardTitle>
            <CardDescription>All schedule times shown in Asia/Kolkata (IST).</CardDescription>
          </CardHeader>
          <CardContent>
            {invite.itineraryItems.length === 0 ? (
              <p className="text-sm text-muted">
                No itinerary items scheduled yet. Check back before your arrival.
              </p>
            ) : (
              <ol className="space-y-3">
                {invite.itineraryItems.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-[var(--radius-control)] border border-border bg-bg p-3.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold capitalize text-primary">
                        {item.kind}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-muted">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatIstDateTime(item.startsAt)} IST
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-ink">{item.title}</p>
                    <p className="inline-flex items-center gap-1 text-xs text-muted">
                      <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {item.location}
                    </p>
                    {item.notes ? <p className="text-xs text-muted">{item.notes}</p> : null}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <p className="flex items-center justify-center gap-1.5 pb-4 text-xs text-muted">
          <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Save or bookmark this private link for fest entry.</span>
        </p>
      </div>
    </div>
  );
}
