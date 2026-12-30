import * as React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CalendarCheck,
  CheckCircle2,
  Clock,
  IndianRupee,
  RefreshCw,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatPaiseExact } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api } from '@/lib/api';
import { formatIstDateTime, formatIstTime, todayIstDateString } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/shared/Field';
import { Skeleton } from '@/components/shared/Skeleton';

export default function AdminHomePage() {
  const { user } = useAuth();
  const [day, setDay] = React.useState(() => todayIstDateString(0));

  const dashQuery = useQuery({
    queryKey: ['admin', 'dashboard', day],
    queryFn: () => api.getAdminDashboard(day),
    refetchInterval: 5000,
    retry: 1,
  });

  const data = dashQuery.data?.dashboard ?? null;
  const connectionLost = dashQuery.isError;
  const lastUpdated =
    dashQuery.dataUpdatedAt > 0
      ? formatIstTime(new Date(dashQuery.dataUpdatedAt).toISOString())
      : null;

  const chartData = React.useMemo(() => {
    if (!data) return [];
    return data.hourly.map((h) => ({
      label: h.label,
      admissions: h.admissions,
      netSalesRupees: Number((h.netSalesPaise / 100).toFixed(2)),
    }));
  }, [data]);

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Operations Dashboard</h1>
          <p className="text-sm text-muted">
            Signed in as {user?.name} (Admin) ·{' '}
            {lastUpdated ? `Last updated ${lastUpdated} IST (5s poll)` : 'Loading live data...'}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Field id="dashboard-day" label="Fest day (IST)">
            <Input
              id="dashboard-day"
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="w-44"
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            onClick={() => void dashQuery.refetch()}
            disabled={dashQuery.isFetching}
          >
            <RefreshCw
              className={`h-4 w-4 ${dashQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>
      </div>

      {connectionLost ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Connection lost — unable to poll live dashboard metrics. Showing last known snapshot.
          </span>
          <Button size="sm" variant="outline" onClick={() => void dashQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}

      {dashQuery.isLoading && !data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
        </div>
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Net Sales ({data.day})</p>
                  <p
                    data-testid="dash-net-sales"
                    className="mt-1 text-2xl font-bold text-ink"
                  >
                    {formatPaiseExact(data.counts.netSalesPaise)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Gross {formatPaiseExact(data.counts.grossSalesPaise)} · Refunds{' '}
                    {formatPaiseExact(data.counts.reversalsPaise)}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <IndianRupee className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Footfall ({data.day})</p>
                  <p data-testid="dash-footfall" className="mt-1 text-2xl font-bold text-ink">
                    {data.counts.footfallTotal}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {data.counts.footfallStudents} students · {data.counts.footfallGuests} guests
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-success-soft text-success">
                  <UserCheck className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Receipts Collected</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{data.counts.redemptions}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Approved bookings on day: {data.counts.bookingsThatDay}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Pending Bookings</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{data.counts.pendingBookings}</p>
                  <Link
                    to="/admin/approvals"
                    className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
                  >
                    Review queue
                  </Link>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-warning-soft text-warning">
                  <CalendarCheck className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Pending Accounts</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{data.counts.pendingAccounts}</p>
                  <Link
                    to="/admin/users"
                    className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
                  >
                    Review accounts
                  </Link>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-warning-soft text-warning">
                  <Users className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start justify-between p-5">
                <div>
                  <p className="text-xs font-medium text-muted">Approved Bookings ({data.day})</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{data.counts.bookingsThatDay}</p>
                  <Link
                    to="/admin/guests"
                    className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
                  >
                    Manage guests
                  </Link>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <Clock className="h-5 w-5" aria-hidden="true" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Hourly Sales & Admissions Chart (Recharts) */}
          <Card>
            <CardHeader>
              <CardTitle>Hourly Admissions &amp; Net Sales (IST)</CardTitle>
              <CardDescription>
                Admissions count and net vendor sales (₹) across 24 hours on {data.day}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-72 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                      interval={2}
                    />
                    <YAxis
                      yAxisId="left"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    />
                    <Tooltip />
                    <Legend />
                    <Bar
                      yAxisId="left"
                      dataKey="admissions"
                      name="Admissions"
                      fill="var(--color-primary)"
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="netSalesRupees"
                      name="Net Sales (₹)"
                      stroke="var(--color-accent)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Approval Queue */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Approval Queue</CardTitle>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/admin/approvals">Bookings</Link>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/admin/users">Users</Link>
                    </Button>
                  </div>
                </div>
                <CardDescription>Items awaiting administrator review.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                    Pending Bookings ({data.counts.pendingBookings})
                  </h3>
                  {data.pendingBookingQueue.length === 0 ? (
                    <p className="text-sm text-muted">No pending booking requests.</p>
                  ) : (
                    <ul className="space-y-2">
                      {data.pendingBookingQueue.map((b) => (
                        <li
                          key={b.id}
                          className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-bg px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{b.purpose}</p>
                            <p className="truncate text-muted">
                              {b.clubName} · {b.venueName} · {formatIstDateTime(b.startsAt)} IST
                            </p>
                          </div>
                          <Link
                            to="/admin/approvals"
                            className="shrink-0 font-medium text-primary hover:underline"
                          >
                            Review
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                    Pending Accounts ({data.counts.pendingAccounts})
                  </h3>
                  {data.pendingAccountQueue.length === 0 ? (
                    <p className="text-sm text-muted">No pending account approvals.</p>
                  ) : (
                    <ul className="space-y-2">
                      {data.pendingAccountQueue.map((u) => (
                        <li
                          key={u.id}
                          className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-bg px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{u.name}</p>
                            <p className="truncate text-muted">
                              {u.email} · <span className="capitalize">{u.role}</span>
                            </p>
                          </div>
                          <Link
                            to="/admin/users"
                            className="shrink-0 font-medium text-primary hover:underline"
                          >
                            Review
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Recent Audit Activity */}
            <Card>
              <CardHeader>
                <CardTitle className="inline-flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
                  Recent Activity
                </CardTitle>
                <CardDescription>Latest append-only audit log events.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.recentActivity.length === 0 ? (
                  <p className="text-sm text-muted">No audit activity recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.recentActivity.map((act) => (
                      <li key={act.id} className="flex items-start justify-between gap-2 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-mono font-medium text-ink">{act.action}</p>
                          <p className="truncate text-muted">
                            {act.actorName ?? 'Public / System'} · {act.entityType}
                          </p>
                        </div>
                        <span className="shrink-0 text-muted">
                          {formatIstTime(act.createdAt)} IST
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
