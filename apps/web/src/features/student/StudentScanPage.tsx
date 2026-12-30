import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Keyboard, MapPin, QrCode, ShieldCheck } from 'lucide-react';
import {
  formatPaiseExact,
  type AuthorisedPaymentResult,
  type ResolvedPaymentRequest,
} from '@fest/shared';
import { api, ApiClientError, newUuid } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/shared/Field';
import { QrCodeCanvas } from '@/components/shared/QrCodeCanvas';
import { QrScannerBox } from '@/components/shared/QrScannerBox';
import { useToast } from '@/components/shared/Toast';

export default function StudentScanPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [mode, setMode] = React.useState<'camera' | 'code'>('camera');
  const [manualInput, setManualInput] = React.useState('');
  const [resolveError, setResolveError] = React.useState<string | null>(null);
  const [resolved, setResolved] = React.useState<{
    data: ResolvedPaymentRequest;
    rawToken?: string;
    rawShortCode?: string;
    idempotencyKey: string;
  } | null>(null);
  const [authoriseError, setAuthoriseError] = React.useState<string | null>(null);
  const [receipt, setReceipt] = React.useState<AuthorisedPaymentResult | null>(null);

  const resolveMutation = useMutation({
    mutationFn: (payload: { token?: string; shortCode?: string }) =>
      api.resolvePaymentRequest(payload),
    onSuccess: (res, vars) => {
      setResolveError(null);
      setAuthoriseError(null);
      setResolved({
        data: res.paymentRequest,
        rawToken: vars.token,
        rawShortCode: vars.shortCode,
        idempotencyKey: newUuid(),
      });
    },
    onError: (err) => {
      setResolveError(err instanceof ApiClientError ? err.message : 'Could not resolve payment QR');
    },
  });

  const authoriseMutation = useMutation({
    mutationFn: (ctx: NonNullable<typeof resolved>) =>
      api.authorisePaymentRequest(
        ctx.data.id,
        {
          ...(ctx.rawToken ? { token: ctx.rawToken } : { shortCode: ctx.rawShortCode ?? ctx.data.shortCode }),
          expectedAmount: ctx.data.amount,
        },
        ctx.idempotencyKey
      ),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
      setResolved(null);
      setReceipt(res.payment);
      pushToast({
        tone: 'success',
        title: `Paid ${formatPaiseExact(res.payment.amount)} to ${res.payment.stallName}`,
      });
    },
    onError: (err) => {
      setAuthoriseError(err instanceof ApiClientError ? err.message : 'Payment failed');
    },
  });

  function handleDecodedInput(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setResolveError(null);
    // Signed tokens contain a dot separator: base64url.base64url
    if (trimmed.includes('.')) {
      resolveMutation.mutate({ token: trimmed });
    } else {
      resolveMutation.mutate({ shortCode: trimmed });
    }
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualInput.trim()) {
      setResolveError('Enter the 8-character short code or payment token.');
      return;
    }
    handleDecodedInput(manualInput);
  }

  function resetFlow() {
    setResolved(null);
    setReceipt(null);
    setManualInput('');
    setResolveError(null);
    setAuthoriseError(null);
  }

  // Step 3: Server-confirmed receipt QR screen
  if (receipt) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center space-y-4 py-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-success">
              Payment Complete
            </p>
            <h1 className="mt-1 text-2xl font-bold text-ink">{formatPaiseExact(receipt.amount)}</h1>
            <p className="text-sm text-muted">Paid to {receipt.stallName}</p>
            <p className="text-xs text-muted">
              Balance after: {formatPaiseExact(receipt.balanceAfter)}
            </p>
          </div>

          <div className="pt-1">
            <p className="mb-2 text-xs font-medium text-muted">
              Show this signed Receipt QR to the vendor to collect your order:
            </p>
            <QrCodeCanvas value={receipt.receiptToken} size={220} label="Signed receipt QR" />
          </div>

          <div className="rounded-[var(--radius-control)] border border-border bg-bg px-4 py-2 text-xs text-muted">
            Fallback code:{' '}
            <code
              data-testid="student-receipt-code"
              className="font-mono text-sm font-semibold text-ink"
            >
              {receipt.shortCode}
            </code>
          </div>

          <Button variant="outline" className="w-full max-w-xs" onClick={resetFlow}>
            Scan Another Payment
          </Button>
        </CardContent>
      </Card>
    );
  }

  // Step 2: Explicit student authorisation screen
  if (resolved) {
    const balanceAfter = resolved.data.studentBalance - resolved.data.amount;
    const insufficient = balanceAfter < 0;

    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 text-primary">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Confirm Payment Authorisation
            </span>
          </div>
          <CardTitle className="mt-1">{resolved.data.stallName}</CardTitle>
          <CardDescription className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{resolved.data.stallLocation}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-[var(--radius-card)] border border-border bg-bg p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted">Amount to pay</span>
              <span className="text-2xl font-bold text-ink">
                {formatPaiseExact(resolved.data.amount)}
              </span>
            </div>
            {resolved.data.note ? (
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Note</span>
                <span className="font-medium text-ink">{resolved.data.note}</span>
              </div>
            ) : null}
            <div className="border-t border-border pt-2 flex items-center justify-between text-sm">
              <span className="text-muted">Current balance</span>
              <span className="font-medium text-ink">
                {formatPaiseExact(resolved.data.studentBalance)}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Balance after payment</span>
              <span className={insufficient ? 'font-semibold text-danger' : 'font-semibold text-success'}>
                {formatPaiseExact(balanceAfter)}
              </span>
            </div>
          </div>

          {insufficient ? (
            <div
              role="alert"
              className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
            >
              Insufficient wallet balance. Top up your wallet before authorising this payment.
            </div>
          ) : null}

          {authoriseError ? (
            <div
              role="alert"
              className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
            >
              {authoriseError}
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={authoriseMutation.isPending}
              onClick={resetFlow}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="lg"
              disabled={authoriseMutation.isPending || insufficient}
              onClick={() => authoriseMutation.mutate(resolved)}
            >
              {authoriseMutation.isPending
                ? 'Authorising...'
                : `Pay ${formatPaiseExact(resolved.data.amount)}`}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Step 1: Camera scan or manual short code entry
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Scan to Pay</CardTitle>
          <CardDescription>
            Scan a vendor payment QR code or enter the 8-character short code instead.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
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
              Enter code instead
            </Button>
          </div>

          {resolveError ? (
            <div
              role="alert"
              className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
            >
              {resolveError}
            </div>
          ) : null}

          {mode === 'camera' ? (
            <div className="space-y-3">
              <QrScannerBox
                onScan={(text) => handleDecodedInput(text)}
                disabled={resolveMutation.isPending}
              />
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => setMode('code')}
              >
                Enter code instead
              </Button>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit} className="space-y-3" noValidate>
              <Field
                id="payreq-code-input"
                label="Payment short code or token"
                hint="Enter the 8-character code displayed on the vendor screen."
              >
                <Input
                  id="payreq-code-input"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="e.g. K7M9P2X4"
                  autoFocus
                />
              </Field>
              <Button type="submit" size="lg" className="w-full" disabled={resolveMutation.isPending}>
                {resolveMutation.isPending ? 'Looking up...' : 'Review Payment'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
