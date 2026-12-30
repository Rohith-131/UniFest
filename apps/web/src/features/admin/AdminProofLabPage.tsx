import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  FlaskConical,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ProofRunItem, ProofScenario, ProofTileOutcome } from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDateTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/shared/ErrorState';
import { Skeleton } from '@/components/shared/Skeleton';
import { useToast } from '@/components/shared/Toast';
import { cn } from '@/lib/cn';

const SCENARIOS: ReadonlyArray<{
  id: ProofScenario;
  title: string;
  summary: string;
  expected: string;
}> = [
  {
    id: 'room_race',
    title: 'Room Booking Race',
    summary: 'Overlapping pending bookings approved concurrently on one venue.',
    expected: '1 approved, N−1 BOOKING_CONFLICT',
  },
  {
    id: 'many_payers_one_request',
    title: 'Many Students, One Request',
    summary: 'N funded students authorise the same vendor payment request at once.',
    expected: '1 paid, N−1 rejected',
  },
  {
    id: 'double_spend',
    title: 'Double-Spend Attack',
    summary: 'One student with ₹100 authorises N ₹100 requests across stalls in parallel.',
    expected: '1 paid, N−1 INSUFFICIENT_BALANCE, balance ₹0',
  },
  {
    id: 'idempotency_replay',
    title: 'Idempotency Replay Storm',
    summary: 'Same Idempotency-Key fired N times concurrently for one payment.',
    expected: '1 transaction, N−1 identical receipt replays',
  },
  {
    id: 'gate_race',
    title: 'Gate Pass Flood',
    summary: 'One Ed25519 entry pass scanned concurrently across gates.',
    expected: '1 admitted, N−1 CHECKIN_DUPLICATE',
  },
];

function scenarioLabel(id: ProofScenario): string {
  return SCENARIOS.find((s) => s.id === id)?.title ?? id;
}

function ReplayTileGrid({ tiles }: { tiles: ProofTileOutcome[] }) {
  const [selectedTile, setSelectedTile] = React.useState<ProofTileOutcome | null>(null);
  const [revealedCount, setRevealedCount] = React.useState(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return tiles.length;
    }
    return 0;
  });

  React.useEffect(() => {
    if (revealedCount >= tiles.length) return;
    const step = Math.max(1, Math.ceil(tiles.length / 25));
    const timer = window.setInterval(() => {
      setRevealedCount((prev) => {
        const next = Math.min(tiles.length, prev + step);
        if (next >= tiles.length) window.clearInterval(timer);
        return next;
      });
    }, 35);
    return () => window.clearInterval(timer);
  }, [tiles.length, revealedCount]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Replay of recorded results</CardTitle>
        <CardDescription>
          Tap any tile to inspect its recorded outcome, reason code, and latency.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className="flex flex-wrap gap-1.5"
          role="list"
          aria-label="Replay of recorded results"
        >
          {tiles.map((tile, i) => {
            const visible = i < revealedCount;
            const isSelected = selectedTile?.index === tile.index;
            const tone =
              tile.outcome === 'succeeded'
                ? 'bg-success text-surface'
                : tile.outcome === 'replayed'
                  ? 'bg-primary text-surface'
                  : tile.outcome === 'rejected'
                    ? 'bg-warning-soft text-warning border border-warning/40'
                    : 'bg-danger text-surface';
            return (
              <button
                key={tile.index}
                type="button"
                onClick={() => setSelectedTile(tile)}
                aria-label={`Attempt ${tile.index + 1}: ${tile.outcome} (${tile.code}), ${tile.latencyMs}ms`}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] font-mono text-xs font-semibold transition-opacity duration-150 cursor-pointer',
                  tone,
                  visible ? 'opacity-100' : 'opacity-15',
                  isSelected ? 'ring-2 ring-ink ring-offset-1' : ''
                )}
              >
                {tile.index + 1}
              </button>
            );
          })}
        </div>

        {selectedTile ? (
          <div
            data-testid="selected-tile-detail"
            className="rounded-[var(--radius-control)] border border-border bg-bg p-3.5 text-xs space-y-1"
          >
            <p className="font-semibold text-ink">
              Attempt #{selectedTile.index + 1} —{' '}
              <span className="uppercase">{selectedTile.outcome}</span> ({selectedTile.latencyMs}{' '}
              ms)
            </p>
            <p className="font-mono text-muted">Code: {selectedTile.code}</p>
            <p className="text-muted">{selectedTile.message}</p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function AdminProofLabPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [selectedScenario, setSelectedScenario] = React.useState<ProofScenario>('room_race');
  const [attempts, setAttempts] = React.useState(50);
  const [activeRunId, setActiveRunId] = React.useState<string | null>(null);

  const runsQuery = useQuery({
    queryKey: ['prooflab', 'runs'],
    queryFn: () => api.listProofRuns(),
    retry: false,
  });

  const activeRunQuery = useQuery({
    queryKey: ['prooflab', 'run', activeRunId],
    queryFn: () => api.getProofRun(activeRunId!),
    enabled: Boolean(activeRunId),
    refetchInterval: (q) => (q.state.data?.run.status === 'running' ? 600 : false),
  });

  const displayedRun: ProofRunItem | null =
    activeRunQuery.data?.run ?? runsQuery.data?.runs[0] ?? null;
  const report = displayedRun?.results ?? null;

  // Refresh recent runs list once an active run finishes
  React.useEffect(() => {
    if (activeRunQuery.data && activeRunQuery.data.run.status !== 'running') {
      qc.invalidateQueries({ queryKey: ['prooflab', 'runs'] });
    }
  }, [activeRunQuery.data, qc]);

  const startMutation = useMutation({
    mutationFn: () => api.startProofRun({ scenario: selectedScenario, attempts }),
    onSuccess: (res) => {
      setActiveRunId(res.runId);
      qc.invalidateQueries({ queryKey: ['prooflab', 'runs'] });
      pushToast({
        tone: 'info',
        title: `Proof Lab started (${attempts} attempts)`,
        description: `Running ${scenarioLabel(selectedScenario)} in prooflab sandbox.`,
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Could not start Proof Lab run',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  const isRunning = startMutation.isPending || activeRunQuery.data?.run.status === 'running';

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Proof Lab</h1>
          <p className="text-sm text-muted">
            Run real parallel concurrency stress tests through production services against the
            isolated <code className="rounded bg-bg px-1 py-0.5 text-ink">prooflab</code> database.
          </p>
        </div>

        <span
          data-testid="sandbox-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary"
        >
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          Sandbox: live data is not touched
        </span>
      </div>

      {runsQuery.isError ? (
        <ErrorState
          title="Proof Lab unavailable"
          message={
            runsQuery.error instanceof ApiClientError
              ? runsQuery.error.message
              : 'Could not connect to Proof Lab sandbox.'
          }
          onRetry={() => void runsQuery.refetch()}
        />
      ) : (
        <>
          {/* Scenario selector cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SCENARIOS.map((sc) => {
              const active = selectedScenario === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setSelectedScenario(sc.id)}
                  className={cn(
                    'flex flex-col items-start rounded-[var(--radius-card)] border p-4 text-left transition-colors duration-150 cursor-pointer',
                    active
                      ? 'border-primary bg-primary-soft'
                      : 'border-border bg-surface hover:border-primary/50'
                  )}
                >
                  <div className="flex items-center gap-2">
                    <FlaskConical
                      className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : 'text-muted')}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold text-ink">{sc.title}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-muted">{sc.summary}</p>
                  <p className="mt-2 text-xs font-medium text-primary">{sc.expected}</p>
                </button>
              );
            })}
          </div>

          {/* Controls */}
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <label
                  htmlFor="proof-attempts-slider"
                  className="flex items-center justify-between text-sm font-medium text-ink"
                >
                  <span>Concurrent attempts</span>
                  <span className="font-mono font-bold text-primary">{attempts}</span>
                </label>
                <input
                  id="proof-attempts-slider"
                  type="range"
                  min={2}
                  max={100}
                  value={attempts}
                  onChange={(e) => setAttempts(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-primary"
                />
                <div className="flex justify-between text-xs text-muted">
                  <span>2</span>
                  <span>50 (default)</span>
                  <span>100</span>
                </div>
              </div>

              <Button
                size="lg"
                disabled={isRunning}
                onClick={() => startMutation.mutate()}
                className="w-full sm:w-auto"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                {isRunning ? 'Running simulation...' : `Run ${scenarioLabel(selectedScenario)}`}
              </Button>
            </CardContent>
          </Card>

          {/* Active or Latest Run Result */}
          {displayedRun ? (
            <div className="space-y-4">
              {displayedRun.status === 'running' ? (
                <Card>
                  <CardContent className="space-y-3 py-6 text-center">
                    <p className="text-sm font-semibold text-ink">
                      Executing {scenarioLabel(displayedRun.scenario)} ({displayedRun.attempts}{' '}
                      parallel attempts)...
                    </p>
                    <Skeleton className="mx-auto h-4 w-64" />
                  </CardContent>
                </Card>
              ) : displayedRun.status === 'error' ? (
                <ErrorState
                  title="Proof run errored"
                  message={displayedRun.errorMessage ?? 'The simulation encountered an error.'}
                />
              ) : report ? (
                <>
                  {/* Large Verdict Banner */}
                  <div
                    role="status"
                    data-testid="prooflab-verdict"
                    className={cn(
                      'rounded-[var(--radius-card)] border-2 p-5 text-center',
                      report.verdict === 'passed'
                        ? 'border-success bg-success-soft text-success'
                        : 'border-danger bg-danger-soft text-danger'
                    )}
                  >
                    <div className="flex items-center justify-center gap-2">
                      {report.verdict === 'passed' ? (
                        <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-8 w-8" aria-hidden="true" />
                      )}
                      <span className="text-2xl font-bold uppercase tracking-tight">
                        {report.verdict === 'passed' ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-ink">
                      {scenarioLabel(displayedRun.scenario)} · {report.total} concurrent attempts in{' '}
                      {report.durationMs} ms
                    </p>
                  </div>

                  {/* Stats Row */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {[
                      { label: 'Succeeded', value: report.successful, tone: 'text-success' },
                      { label: 'Replayed', value: report.replayed, tone: 'text-primary' },
                      { label: 'Rejected', value: report.rejected, tone: 'text-warning' },
                      {
                        label: 'Unexpected',
                        value: report.unexpectedErrors,
                        tone: report.unexpectedErrors > 0 ? 'text-danger' : 'text-ink',
                      },
                      {
                        label: 'Median / P95',
                        value: `${report.medianLatencyMs} / ${report.p95LatencyMs} ms`,
                        tone: 'text-ink',
                      },
                    ].map((stat) => (
                      <Card key={stat.label}>
                        <CardContent className="p-3.5">
                          <p className="text-xs text-muted">{stat.label}</p>
                          <p className={cn('mt-1 text-lg font-bold', stat.tone)}>{stat.value}</p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  <p className="text-xs text-muted">
                    Execution time: <span className="font-medium text-ink">{report.durationMs} ms</span>{' '}
                    · Prisma pool size:{' '}
                    <span className="font-medium text-ink">{report.poolSize}</span>
                    {Object.keys(report.rejectedByReason).length > 0 ? (
                      <>
                        {' '}
                        · Rejections:{' '}
                        {Object.entries(report.rejectedByReason)
                          .map(([code, cnt]) => `${code} (${cnt})`)
                          .join(', ')}
                      </>
                    ) : null}
                  </p>

                  {/* Replay Tile Grid */}
                  <ReplayTileGrid key={displayedRun.id} tiles={report.tiles} />

                  {/* Integrity Checklist */}
                  <Card>
                    <CardHeader>
                      <CardTitle>Post-Run Integrity Checks</CardTitle>
                      <CardDescription>
                        Direct SQL verification executed against prooflab after all attempts settled.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <ul className="divide-y divide-border">
                        {report.integrityChecks.map((chk) => (
                          <li
                            key={chk.name}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                          >
                            <span className="inline-flex items-center gap-2 font-medium text-ink">
                              {chk.passed ? (
                                <CheckCircle2
                                  className="h-4 w-4 shrink-0 text-success"
                                  aria-hidden="true"
                                />
                              ) : (
                                <XCircle
                                  className="h-4 w-4 shrink-0 text-danger"
                                  aria-hidden="true"
                                />
                              )}
                              {chk.name}
                            </span>
                            <span className="font-mono text-xs text-muted">
                              {chk.actual} (expected: {chk.expected})
                            </span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </>
              ) : null}
            </div>
          ) : null}

          {/* Recent Runs History */}
          {(runsQuery.data?.runs.length ?? 0) > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Recent Sandbox Runs</CardTitle>
                <CardDescription>Stored exclusively in prooflab.proof_runs.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-border">
                  {runsQuery.data!.runs.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => setActiveRunId(r.id)}
                        className="min-w-0 text-left hover:text-primary cursor-pointer"
                      >
                        <p className="font-semibold text-ink">
                          {scenarioLabel(r.scenario)} ({r.attempts} attempts)
                        </p>
                        <p className="text-muted">{formatIstDateTime(r.createdAt)} IST</p>
                      </button>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 font-semibold uppercase',
                          r.status === 'passed'
                            ? 'bg-success-soft text-success'
                            : r.status === 'running'
                              ? 'bg-primary-soft text-primary'
                              : 'bg-danger-soft text-danger'
                        )}
                      >
                        {r.status}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
