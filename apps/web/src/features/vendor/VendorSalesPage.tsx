import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Keyboard, QrCode, Receipt, RotateCcw } from 'lucide-react';
import {
  formatPaiseExact,
  type PaymentRequestItem,
  type VerifiedReceiptResult,
} from '@fest/shared';
import { api, ApiClientError, newUuid } from '@/lib/api';
import { formatIstDateTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { QrScannerBox } from '@/components/shared/QrScannerBox';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export default function VendorSalesPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [verifyMode, setVerifyMode] = React.useState<'camera' | 'code'>('code');
  const [verifyInput, setVerifyInput] = React.useState('');
  const [verifyResult, setVerifyResult] = React.useState<VerifiedReceiptResult | null>(null);
  const [verifyError, setVerifyError] = React.useState<string | null>(null);

  const [refundTarget, setRefundTarget] = React.useState<{
    sale: PaymentRequestItem;
    idempotencyKey: string;
  } | null>(null);
  const [refundReason, setRefundReason] = React.useState('');

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: () => api.getWallet(),
  });

  const salesQuery = useQuery({
    queryKey: ['vendor', 'sales'],
    queryFn: () => api.listPaymentRequests(),
  });

  const verifyMutation = useMutation({
    mutationFn: (payload: { token?: string; shortCode?: string }) => api.verifyReceipt(payload),
    onSuccess: (res) => {
      setVerifyError(null);
      setVerifyResult(res.receipt);
      setVerifyInput('');
      qc.invalidateQueries({ queryKey: ['vendor', 'sales'] });
      pushToast({
        tone: 'success',
        title: `Receipt verified (${formatPaiseExact(res.receipt.amount)})`,
        description: `Collected for ${res.receipt.payerName}.`,
      });
    },
    onError: (err) => {
      setVerifyResult(null);
      setVerifyError(err instanceof ApiClientError ? err.message : 'Receipt verification failed');
    },
  });

  const refundMutation = useMutation({
    mutationFn: (vars: { txId: string; reason?: string; key: string }) =>
      api.reversePayment(vars.txId, vars.reason ? { reason: vars.reason } : {}, vars.key),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['vendor', 'sales'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
      setRefundTarget(null);
      setRefundReason('');
      pushToast({
        tone: 'success',
        title: `Refunded ${formatPaiseExact(res.reversal.amount)}`,
        description: `Updated stall balance: ${formatPaiseExact(res.reversal.vendorBalanceAfter)}`,
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Refund failed',
        description: err instanceof ApiClientError ? err.message : 'Could not reverse payment.',
      });
    },
  });

  function submitReceiptRaw(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setVerifyError('Enter a receipt token or 8-character short code.');
      return;
    }
    setVerifyError(null);
    setVerifyResult(null);
    if (trimmed.includes('.')) {
      verifyMutation.mutate({ token: trimmed });
    } else {
      verifyMutation.mutate({ shortCode: trimmed });
    }
  }

  function handleManualVerify(e: React.FormEvent) {
    e.preventDefault();
    submitReceiptRaw(verifyInput);
  }

  const [initialTime] = React.useState(() => Date.now());
  const sales = salesQuery.data?.paymentRequests ?? [];
  const nowSnapshot = salesQuery.dataUpdatedAt || initialTime;

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardDescription>Stall Wallet Balance</CardDescription>
          {walletQuery.isLoading ? (
            <Skeleton className="mt-1 h-8 w-36" />
          ) : (
            <CardTitle className="text-2xl font-bold text-ink">
              {formatPaiseExact(walletQuery.data?.wallet.balance ?? 0)}
            </CardTitle>
          )}
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Verify Student Receipt</CardTitle>
          <CardDescription>
            Scan the student&rsquo;s signed receipt QR or enter the payment short code to mark the
            order collected (single use).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={verifyMode === 'camera' ? 'primary' : 'outline'}
              onClick={() => setVerifyMode('camera')}
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              Camera Scan
            </Button>
            <Button
              type="button"
              variant={verifyMode === 'code' ? 'primary' : 'outline'}
              onClick={() => setVerifyMode('code')}
            >
              <Keyboard className="h-4 w-4" aria-hidden="true" />
              Enter code / token
            </Button>
          </div>

          {verifyResult ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-[var(--radius-control)] border border-success/30 bg-success-soft p-4 text-success"
            >
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="text-sm">
                <p className="font-semibold">
                  Valid receipt — {formatPaiseExact(verifyResult.amount)} ({verifyResult.payerName})
                </p>
                <p className="text-xs">
                  Marked collected at {formatIstDateTime(verifyResult.collectedAt)} IST (code{' '}
                  {verifyResult.shortCode}).
                </p>
              </div>
            </div>
          ) : null}

          {verifyError ? (
            <div
              role="alert"
              className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
            >
              {verifyError}
            </div>
          ) : null}

          {verifyMode === 'camera' ? (
            <QrScannerBox
              onScan={(text) => submitReceiptRaw(text)}
              disabled={verifyMutation.isPending}
            />
          ) : (
            <form onSubmit={handleManualVerify} className="space-y-3" noValidate>
              <Field
                id="verify-receipt-input"
                label="Receipt token or short code"
                hint="Paste a signed receipt token or enter the 8-character short code."
              >
                <Input
                  id="verify-receipt-input"
                  value={verifyInput}
                  onChange={(e) => setVerifyInput(e.target.value)}
                  placeholder="e.g. K7M9P2X4"
                />
              </Field>
              <Button type="submit" size="lg" className="w-full" disabled={verifyMutation.isPending}>
                {verifyMutation.isPending ? 'Verifying...' : 'Verify & Mark Collected'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-ink">Sales &amp; Payment Requests</h2>
        {salesQuery.isLoading ? (
          <Skeleton className="h-32 w-full rounded-[var(--radius-card)]" />
        ) : salesQuery.isError ? (
          <ErrorState
            message="Could not load stall sales."
            onRetry={() => void salesQuery.refetch()}
          />
        ) : sales.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="No sales yet"
            description="Create a charge QR on the Charge tab to start accepting campus wallet payments."
          />
        ) : (
          <div className="space-y-2.5">
            {sales.map((sale) => {
              const within15m =
                sale.status === 'paid' &&
                Boolean(sale.paidAt) &&
                nowSnapshot - new Date(sale.paidAt!).getTime() <= FIFTEEN_MINUTES_MS;
              const canRefund =
                sale.status === 'paid' && Boolean(sale.transactionId) && !sale.isReversed && within15m;

              return (
                <Card key={sale.id}>
                  <CardContent className="space-y-2.5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-bold text-ink">
                          {formatPaiseExact(sale.amount)}
                        </p>
                        <p className="text-sm text-muted">
                          {sale.payerName ? `Paid by ${sale.payerName}` : 'Unpaid request'} · Code{' '}
                          <code className="font-mono font-semibold text-ink">{sale.shortCode}</code>
                        </p>
                        {sale.note ? <p className="text-xs text-muted">{sale.note}</p> : null}
                        <p className="text-xs text-muted">
                          {formatIstDateTime(sale.paidAt ?? sale.createdAt)} IST
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={sale.status} />
                        {sale.collectedAt ? <StatusBadge status="collected" /> : null}
                        {sale.isReversed ? <StatusBadge status="reversed" /> : null}
                      </div>
                    </div>

                    {canRefund ? (
                      <div className="flex justify-end pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRefundReason('');
                            setRefundTarget({ sale, idempotencyKey: newUuid() });
                          }}
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          Refund
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog
        open={refundTarget !== null}
        onOpenChange={(open) => (!open ? setRefundTarget(null) : undefined)}
      >
        <DialogContent>
          {refundTarget ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!refundTarget.sale.transactionId) return;
                refundMutation.mutate({
                  txId: refundTarget.sale.transactionId,
                  reason: refundReason.trim() || undefined,
                  key: refundTarget.idempotencyKey,
                });
              }}
              className="space-y-4"
            >
              <DialogTitle>Confirm Refund</DialogTitle>
              <DialogDescription>
                Reverse {formatPaiseExact(refundTarget.sale.amount)} back to{' '}
                <span className="font-medium text-ink">
                  {refundTarget.sale.payerName ?? 'the student'}
                </span>
                ? This debits your stall wallet immediately and cannot be undone.
              </DialogDescription>

              <Field id="refund-reason" label="Reason (optional)">
                <Input
                  id="refund-reason"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g. Out of stock"
                  autoFocus
                />
              </Field>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRefundTarget(null)}
                  disabled={refundMutation.isPending}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="danger" disabled={refundMutation.isPending}>
                  {refundMutation.isPending ? 'Refunding...' : 'Confirm Refund'}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
