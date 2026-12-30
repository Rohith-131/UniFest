import { useQuery } from '@tanstack/react-query';
import { Calendar, QrCode, ShieldCheck } from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { formatIstDate } from '@/lib/time';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/shared/ErrorState';
import { QrCodeCanvas } from '@/components/shared/QrCodeCanvas';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function StudentPassPage() {
  const passQuery = useQuery({
    queryKey: ['me', 'pass'],
    queryFn: () => api.getMyPass(),
  });

  if (passQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-80 w-full rounded-[var(--radius-card)]" />
      </div>
    );
  }

  if (passQuery.isError || !passQuery.data) {
    return (
      <ErrorState
        title="Could not load your fest pass"
        message={
          passQuery.error instanceof ApiClientError
            ? passQuery.error.message
            : 'Please try again.'
        }
        onRetry={() => void passQuery.refetch()}
      />
    );
  }

  const pass = passQuery.data.pass;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">My Fest Pass</h1>
        <p className="text-sm text-muted">
          Present this Ed25519-signed QR pass or fallback code at any campus entry gate.
        </p>
      </div>

      <Card>
        <CardHeader className="text-center">
          <div className="mx-auto mb-1 flex items-center justify-center gap-2">
            <StatusBadge status={pass.status} />
          </div>
          <CardTitle className="mt-1">{pass.holderName}</CardTitle>
          <CardDescription className="inline-flex items-center justify-center gap-1.5">
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Valid {formatIstDate(pass.validFrom)} – {formatIstDate(pass.validTo)} IST
            </span>
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col items-center space-y-4">
          {pass.status === 'active' && pass.token ? (
            <>
              <QrCodeCanvas value={pass.token} size={230} label="Student fest pass QR" />
              <div className="text-center">
                <p className="text-xs font-medium uppercase tracking-wider text-muted">
                  Manual gate code
                </p>
                <p
                  data-testid="student-pass-short-code"
                  className="mt-1 font-mono text-2xl font-bold tracking-widest text-ink"
                >
                  {pass.shortCode}
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-3 py-1 text-xs text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Admits once per fest day · Pass v{pass.version}</span>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft p-5 text-center text-sm text-danger">
              <QrCode className="h-6 w-6" aria-hidden="true" />
              <p>Your pass is currently revoked. Contact fest administrators for assistance.</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
