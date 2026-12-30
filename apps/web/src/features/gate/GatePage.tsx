import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Keyboard,
  LogOut,
  QrCode,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ROLE_HOME_PATH, type CheckinItem } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDateTime, formatIstTime, todayIstDateString } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { Field } from '@/components/shared/Field';
import { QrScannerBox } from '@/components/shared/QrScannerBox';
import { Skeleton } from '@/components/shared/Skeleton';

const GATE_OPTIONS = ['Main Gate', 'North Gate', 'Auditorium Gate', 'VIP Gate'] as const;

type ScanBanner =
  | { kind: 'admitted'; checkin: CheckinItem }
  | {
      kind: 'duplicate';
      holderName: string;
      holderKind: string;
      firstGate: string;
      firstCheckinAt: string;
    }
  | { kind: 'invalid'; title: string; message: string }
  | null;

export default function GatePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [gate, setGate] = React.useState<string>(GATE_OPTIONS[0]);
  const [mode, setMode] = React.useState<'camera' | 'code'>('code');
  const [manualCode, setManualCode] = React.useState('');
  const [banner, setBanner] = React.useState<ScanBanner>(null);
  const [day] = React.useState(() => todayIstDateString(0));

  const checkinsQuery = useQuery({
    queryKey: ['checkins', day],
    queryFn: () => api.listCheckins({ day }),
  });

  const scanMutation = useMutation({
    mutationFn: (payload: { token?: string; shortCode?: string }) =>
      api.submitCheckin({ ...payload, gate }),
    onSuccess: (res) => {
      setBanner({ kind: 'admitted', checkin: res.checkin });
      setManualCode('');
      qc.invalidateQueries({ queryKey: ['checkins', day] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'CHECKIN_DUPLICATE') {
        const d = (err.details ?? {}) as {
          holderName?: string;
          holderKind?: string;
          firstGate?: string;
          firstCheckinAt?: string;
        };
        setBanner({
          kind: 'duplicate',
          holderName: d.holderName ?? 'Pass Holder',
          holderKind: d.holderKind ?? 'attendee',
          firstGate: d.firstGate ?? gate,
          firstCheckinAt: d.firstCheckinAt ?? new Date().toISOString(),
        });
        return;
      }
      const title =
        err instanceof ApiClientError && err.code === 'PASS_REVOKED'
          ? 'REVOKED PASS'
          : err instanceof ApiClientError && err.code === 'PASS_EXPIRED'
            ? 'EXPIRED PASS'
            : 'INVALID PASS';
      setBanner({
        kind: 'invalid',
        title,
        message: err instanceof ApiClientError ? err.message : 'Pass could not be verified.',
      });
    },
  });

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  function submitRaw(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.includes('.')) {
      scanMutation.mutate({ token: trimmed });
    } else {
      scanMutation.mutate({ shortCode: trimmed });
    }
  }

  const checkins = checkinsQuery.data?.checkins ?? [];

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {user ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to={ROLE_HOME_PATH[user.role]}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back</span>
                </Link>
              </Button>
            ) : null}
            <div className="flex min-w-0 items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate text-sm font-semibold text-ink">Gate Check-in</span>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={handleLogout} aria-label="Sign out">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
        {/* Large unmistakable scan outcome banner */}
        {banner?.kind === 'admitted' ? (
          <div
            role="status"
            data-testid="gate-result-admitted"
            className="rounded-[var(--radius-card)] border-2 border-success bg-success-soft p-6 text-center text-success"
          >
            <CheckCircle2 className="mx-auto h-12 w-12" aria-hidden="true" />
            <p className="mt-2 text-2xl font-bold tracking-tight">ADMITTED</p>
            <p className="mt-1 text-lg font-semibold text-ink">{banner.checkin.holderName}</p>
            <p className="text-sm capitalize text-muted">
              {banner.checkin.holderKind} · {banner.checkin.gate} ·{' '}
              {formatIstTime(banner.checkin.createdAt)} IST
            </p>
          </div>
        ) : banner?.kind === 'duplicate' ? (
          <div
            role="alert"
            data-testid="gate-result-duplicate"
            className="rounded-[var(--radius-card)] border-2 border-warning bg-warning-soft p-6 text-center text-warning"
          >
            <AlertTriangle className="mx-auto h-12 w-12" aria-hidden="true" />
            <p className="mt-2 text-2xl font-bold tracking-tight">DUPLICATE ENTRY</p>
            <p className="mt-1 text-lg font-semibold text-ink">{banner.holderName}</p>
            <p className="text-sm text-ink">
              First admitted at <span className="font-semibold">{banner.firstGate}</span> on{' '}
              {formatIstDateTime(banner.firstCheckinAt)} IST
            </p>
          </div>
        ) : banner?.kind === 'invalid' ? (
          <div
            role="alert"
            data-testid="gate-result-invalid"
            className="rounded-[var(--radius-card)] border-2 border-danger bg-danger-soft p-6 text-center text-danger"
          >
            <XCircle className="mx-auto h-12 w-12" aria-hidden="true" />
            <p className="mt-2 text-2xl font-bold tracking-tight">{banner.title}</p>
            <p className="mt-1 text-sm text-ink">{banner.message}</p>
          </div>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Scan Entry Pass</CardTitle>
            <CardDescription>
              Operator: {user?.name} · Fest day {day} (Asia/Kolkata)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field id="gate-select" label="Active gate">
              <select
                id="gate-select"
                value={gate}
                onChange={(e) => setGate(e.target.value)}
                className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
              >
                {GATE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={mode === 'camera' ? 'primary' : 'outline'}
                onClick={() => setMode('camera')}
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                Camera Scan
              </Button>
              <Button
                type="button"
                variant={mode === 'code' ? 'primary' : 'outline'}
                onClick={() => setMode('code')}
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                Manual Code
              </Button>
            </div>

            {mode === 'camera' ? (
              <QrScannerBox onScan={submitRaw} disabled={scanMutation.isPending} />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitRaw(manualCode);
                }}
                className="space-y-3"
                noValidate
              >
                <Field
                  id="gate-code-input"
                  label="Pass short code or Ed25519 token"
                  hint="Enter the 8-character gate code shown on the student or guest pass."
                >
                  <Input
                    id="gate-code-input"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="e.g. K7M9P2X4"
                    autoFocus
                  />
                </Field>
                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  disabled={scanMutation.isPending || !manualCode.trim()}
                >
                  {scanMutation.isPending ? 'Checking...' : `Check in at ${gate}`}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <div className="space-y-3">
          <h2 className="text-base font-semibold text-ink">
            Admissions Today ({checkins.length})
          </h2>
          {checkinsQuery.isLoading ? (
            <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
          ) : checkins.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="No admissions recorded today"
              description="Admitted student and guest passes will appear here immediately."
            />
          ) : (
            <div className="space-y-2">
              {checkins.map((c) => (
                <Card key={c.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{c.holderName}</p>
                      <p className="text-xs capitalize text-muted">
                        {c.holderKind} · {c.gate} · Code{' '}
                        <code className="font-mono text-ink">{c.shortCode}</code>
                      </p>
                    </div>
                    <span className="text-xs font-medium text-muted">
                      {formatIstTime(c.createdAt)} IST
                    </span>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
