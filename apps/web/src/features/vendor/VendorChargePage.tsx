import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Delete, QrCode, XCircle } from 'lucide-react';
import { formatPaiseExact, type PaymentRequestItem } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api, ApiClientError, newUuid } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/shared/Field';
import { QrCodeCanvas } from '@/components/shared/QrCodeCanvas';
import { useToast } from '@/components/shared/Toast';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'] as const;
const QUICK_AMOUNTS = [20, 50, 100, 200] as const;

export default function VendorChargePage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [digits, setDigits] = React.useState('');
  const [note, setNote] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [activeCharge, setActiveCharge] = React.useState<{
    request: PaymentRequestItem;
    token: string;
  } | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  // Tick every second for the 120s countdown while a pending QR is displayed
  React.useEffect(() => {
    if (!activeCharge || activeCharge.request.status !== 'pending') return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeCharge]);

  // Poll GET /api/payment-requests/:id every 2 seconds while pending (no SSE in Slice 2)
  const pollQuery = useQuery({
    queryKey: ['payment-request', activeCharge?.request.id],
    queryFn: () => api.getPaymentRequest(activeCharge!.request.id),
    enabled: Boolean(activeCharge && activeCharge.request.status === 'pending'),
    refetchInterval: 2000,
  });

  const liveRequest = pollQuery.data?.paymentRequest ?? activeCharge?.request ?? null;

  React.useEffect(() => {
    if (pollQuery.data?.paymentRequest && pollQuery.data.paymentRequest.status !== 'pending') {
      qc.invalidateQueries({ queryKey: ['vendor', 'sales'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
    }
  }, [pollQuery.data, qc]);

  const createMutation = useMutation({
    mutationFn: (vars: { amountPaise: number; note?: string }) =>
      api.createPaymentRequest({
        amount: vars.amountPaise,
        ...(vars.note ? { note: vars.note } : {}),
        createKey: newUuid(),
      }),
    onSuccess: (data) => {
      setFormError(null);
      setNowMs(Date.now());
      setActiveCharge({ request: data.paymentRequest, token: data.token });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Could not create payment QR');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelPaymentRequest(id),
    onSuccess: () => {
      setActiveCharge(null);
      qc.invalidateQueries({ queryKey: ['vendor', 'sales'] });
      pushToast({ tone: 'info', title: 'Payment request cancelled' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Could not cancel request',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  function handleKeypadPress(key: (typeof KEYPAD_KEYS)[number]) {
    setFormError(null);
    if (key === 'C') {
      setDigits('');
      return;
    }
    if (key === '⌫') {
      setDigits((prev) => prev.slice(0, -1));
      return;
    }
    setDigits((prev) => {
      const next = (prev === '0' ? '' : prev) + key;
      if (Number(next) > 2000) return prev;
      return next;
    });
  }

  function handleCreateCharge(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const rupees = Number(digits);
    if (!Number.isInteger(rupees) || rupees < 1 || rupees > 2000) {
      setFormError('Enter a charge amount between ₹1 and ₹2,000.');
      return;
    }
    createMutation.mutate({
      amountPaise: rupees * 100,
      note: note.trim() || undefined,
    });
  }

  function resetToKeypad() {
    setActiveCharge(null);
    setDigits('');
    setNote('');
    setFormError(null);
  }

  if (activeCharge && liveRequest) {
    const expiresMs = new Date(liveRequest.expiresAt).getTime();
    const remainingSec = Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
    const isExpired = liveRequest.status === 'pending' && remainingSec === 0;

    if (liveRequest.status === 'paid') {
      return (
        <Card>
          <CardContent className="flex flex-col items-center space-y-4 py-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success">
              <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-success">
                Payment Confirmed
              </p>
              <h1 className="mt-1 text-3xl font-bold text-ink">
                {formatPaiseExact(liveRequest.amount)}
              </h1>
              <p className="mt-1 text-sm text-muted">
                Paid by <span className="font-semibold text-ink">{liveRequest.payerName ?? 'Student'}</span>
              </p>
            </div>
            <div className="rounded-[var(--radius-control)] border border-border bg-bg px-4 py-2 text-xs text-muted">
              Short code:{' '}
              <code className="font-mono text-sm font-semibold text-ink">
                {liveRequest.shortCode}
              </code>
            </div>
            <Button size="lg" className="w-full max-w-xs" onClick={resetToKeypad}>
              New Charge
            </Button>
          </CardContent>
        </Card>
      );
    }

    if (liveRequest.status === 'cancelled' || isExpired) {
      return (
        <Card>
          <CardContent className="flex flex-col items-center space-y-4 py-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-danger-soft text-danger">
              <XCircle className="h-8 w-8" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-semibold text-ink">
              {liveRequest.status === 'cancelled' ? 'Payment request cancelled' : 'Payment QR expired'}
            </h1>
            <p className="text-sm text-muted">
              Generate a fresh payment QR to charge the student.
            </p>
            <Button size="lg" className="w-full max-w-xs" onClick={resetToKeypad}>
              New Charge
            </Button>
          </CardContent>
        </Card>
      );
    }

    return (
      <Card>
        <CardHeader className="text-center">
          <CardDescription>{user?.vendor?.stallName ?? 'Vendor Stall'}</CardDescription>
          <CardTitle className="text-3xl font-bold text-ink">
            {formatPaiseExact(liveRequest.amount)}
          </CardTitle>
          {liveRequest.note ? <p className="text-sm text-muted">{liveRequest.note}</p> : null}
        </CardHeader>
        <CardContent className="flex flex-col items-center space-y-4">
          <QrCodeCanvas value={activeCharge.token} size={240} label="Payment request QR" />

          <div className="text-center">
            <p className="text-xs font-medium uppercase tracking-wider text-muted">
              Fallback short code
            </p>
            <p
              data-testid="vendor-short-code"
              className="mt-1 font-mono text-2xl font-bold tracking-widest text-ink"
            >
              {liveRequest.shortCode}
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-bg px-3.5 py-1.5 text-sm font-medium text-ink">
            <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Expires in {remainingSec}s · waiting for student authorisation</span>
          </div>

          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full max-w-xs"
            disabled={cancelMutation.isPending}
            onClick={() => cancelMutation.mutate(liveRequest.id)}
          >
            {cancelMutation.isPending ? 'Cancelling...' : 'Cancel Request'}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const displayPaise = (Number(digits) || 0) * 100;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Charge Customer</CardTitle>
          <CardDescription>
            Enter ₹1 to ₹2,000. The student must scan and explicitly authorise payment.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateCharge} className="space-y-4" noValidate>
            <div className="rounded-[var(--radius-card)] border border-border bg-bg px-4 py-5 text-center">
              <p className="text-xs font-medium uppercase tracking-wider text-muted">Amount</p>
              <p className="mt-1 text-4xl font-bold tracking-tight text-ink">
                {formatPaiseExact(displayPaise)}
              </p>
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                {formError}
              </div>
            ) : null}

            <div className="flex flex-wrap justify-center gap-2">
              {QUICK_AMOUNTS.map((amt) => (
                <Button
                  key={amt}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDigits(String(amt));
                    setFormError(null);
                  }}
                >
                  ₹{amt}
                </Button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Amount keypad">
              {KEYPAD_KEYS.map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-14 text-lg font-semibold"
                  onClick={() => handleKeypadPress(key)}
                  aria-label={key === '⌫' ? 'Backspace' : key === 'C' ? 'Clear' : key}
                >
                  {key === '⌫' ? <Delete className="h-5 w-5" aria-hidden="true" /> : key}
                </Button>
              ))}
            </div>

            <Field id="charge-note" label="Order note (optional)">
              <Input
                id="charge-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. 2 Masala Chai + Samosa"
                maxLength={160}
              />
            </Field>

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={createMutation.isPending || !digits}
            >
              <QrCode className="h-5 w-5" aria-hidden="true" />
              {createMutation.isPending ? 'Generating QR...' : 'Generate Payment QR'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
