import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Plus, QrCode, Wallet } from 'lucide-react';
import { formatPaiseExact, type TopupIntentItem, type WalletTransactionItem } from '@fest/shared';
import { api, ApiClientError, newUuid } from '@/lib/api';
import { formatIstDateTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { QrCodeCanvas } from '@/components/shared/QrCodeCanvas';
import { Skeleton } from '@/components/shared/Skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useToast } from '@/components/shared/Toast';

const PRESET_RUPEES = [100, 250, 500, 1000] as const;

export default function StudentWalletPage() {
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [rupeesInput, setRupeesInput] = React.useState('250');
  const [topupError, setTopupError] = React.useState<string | null>(null);
  const [pendingIntent, setPendingIntent] = React.useState<{
    intent: TopupIntentItem;
    idempotencyKey: string;
  } | null>(null);
  const [receiptTx, setReceiptTx] = React.useState<WalletTransactionItem | null>(null);

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: () => api.getWallet(),
  });

  const txQuery = useQuery({
    queryKey: ['wallet', 'transactions'],
    queryFn: () => api.listWalletTransactions(),
  });

  const createTopupMutation = useMutation({
    mutationFn: (amountPaise: number) => api.createTopup({ amount: amountPaise }),
    onSuccess: (data) => {
      setTopupError(null);
      setPendingIntent({ intent: data.intent, idempotencyKey: newUuid() });
    },
    onError: (err) => {
      setTopupError(err instanceof ApiClientError ? err.message : 'Could not start top-up');
    },
  });

  const confirmTopupMutation = useMutation({
    mutationFn: (vars: { intentId: string; outcome: 'success' | 'fail'; key: string }) =>
      api.confirmTopup(vars.intentId, { outcome: vars.outcome }, vars.key),
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['wallet', 'transactions'] });
      setPendingIntent(null);
      if (vars.outcome === 'success') {
        pushToast({
          tone: 'success',
          title: `Top-up added (${formatPaiseExact(data.intent.amount)})`,
          description: `New balance: ${formatPaiseExact(data.balance)}`,
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'Top-up marked as failed',
          description: 'Your wallet balance was not changed.',
        });
      }
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Top-up confirmation failed',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    },
  });

  function handleStartTopup(e: React.FormEvent) {
    e.preventDefault();
    setTopupError(null);
    const parsed = Number(rupeesInput);
    if (!Number.isFinite(parsed) || parsed < 10 || parsed > 5000) {
      setTopupError('Enter an amount between ₹10 and ₹5,000.');
      return;
    }
    const paise = Math.round(parsed * 100);
    createTopupMutation.mutate(paise);
  }

  const wallet = walletQuery.data?.wallet;
  const transactions = txQuery.data?.transactions ?? [];

  return (
    <div className="min-w-0 max-w-full space-y-5 overflow-x-hidden">
      <Card className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardDescription>Available Wallet Balance</CardDescription>
          {walletQuery.isLoading ? (
            <Skeleton className="mt-1 h-9 w-40" />
          ) : walletQuery.isError ? (
            <ErrorState
              message="Could not load wallet balance."
              onRetry={() => void walletQuery.refetch()}
            />
          ) : (
            <CardTitle className="text-3xl font-bold tracking-tight text-ink">
              {formatPaiseExact(wallet?.balance ?? 0)}
            </CardTitle>
          )}
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add Money (Mock Gateway)</CardTitle>
          <CardDescription>Top up between ₹10 and ₹5,000.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pendingIntent ? (
            <div className="space-y-4 rounded-[var(--radius-control)] border border-primary/30 bg-primary-soft p-4">
              <div>
                <p className="text-sm font-semibold text-ink">
                  Confirm mock payment of {formatPaiseExact(pendingIntent.intent.amount)}
                </p>
                <p className="text-xs text-muted">
                  Choose an outcome to simulate the payment gateway callback.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  disabled={confirmTopupMutation.isPending}
                  onClick={() =>
                    confirmTopupMutation.mutate({
                      intentId: pendingIntent.intent.id,
                      outcome: 'success',
                      key: pendingIntent.idempotencyKey,
                    })
                  }
                >
                  {confirmTopupMutation.isPending ? 'Confirming...' : 'Simulate Success'}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={confirmTopupMutation.isPending}
                  onClick={() =>
                    confirmTopupMutation.mutate({
                      intentId: pendingIntent.intent.id,
                      outcome: 'fail',
                      key: pendingIntent.idempotencyKey,
                    })
                  }
                >
                  Simulate Failure
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleStartTopup} className="space-y-3" noValidate>
              <div className="flex flex-wrap gap-2">
                {PRESET_RUPEES.map((amt) => (
                  <Button
                    key={amt}
                    type="button"
                    size="sm"
                    variant={rupeesInput === String(amt) ? 'secondary' : 'outline'}
                    onClick={() => setRupeesInput(String(amt))}
                  >
                    ₹{amt}
                  </Button>
                ))}
              </div>

              <Field id="topup-rupees" label="Amount (₹)" error={topupError ?? undefined}>
                <Input
                  id="topup-rupees"
                  type="number"
                  min={10}
                  max={5000}
                  step="1"
                  value={rupeesInput}
                  onChange={(e) => setRupeesInput(e.target.value)}
                />
              </Field>

              <Button type="submit" className="w-full" disabled={createTopupMutation.isPending}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {createTopupMutation.isPending ? 'Starting...' : 'Continue to Mock Gateway'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-ink">Transaction History &amp; Receipts</h2>
        {txQuery.isLoading ? (
          <Skeleton className="h-28 w-full rounded-[var(--radius-card)]" />
        ) : txQuery.isError ? (
          <ErrorState
            message="Could not load wallet transactions."
            onRetry={() => void txQuery.refetch()}
          />
        ) : transactions.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No wallet transactions yet"
            description="Top up your wallet or pay a campus vendor stall to see your ledger history here."
          />
        ) : (
          <div className="space-y-2.5">
            {transactions.map((tx) => {
              const isCredit = tx.signedAmount > 0;
              return (
                <Card key={tx.entryId} className="min-w-0 overflow-hidden">
                  <CardContent className="min-w-0 space-y-2.5 p-4">
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <div
                          className={
                            isCredit
                              ? 'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-success'
                              : 'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary'
                          }
                        >
                          {isCredit ? (
                            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink">
                            {tx.counterpartyName}
                          </p>
                          <p className="text-xs text-muted">{formatIstDateTime(tx.createdAt)} IST</p>
                          {tx.note ? <p className="break-words text-xs text-muted">{tx.note}</p> : null}
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p
                          className={
                            isCredit
                              ? 'text-sm font-semibold text-success'
                              : 'text-sm font-semibold text-ink'
                          }
                        >
                          {isCredit ? '+' : ''}
                          {formatPaiseExact(tx.signedAmount)}
                        </p>
                        <p className="text-xs text-muted">
                          Bal: {formatPaiseExact(tx.balanceAfter)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        {tx.isReversed ? <StatusBadge status="reversed" /> : null}
                        {tx.collectedAt ? <StatusBadge status="collected" /> : null}
                      </div>
                      {tx.receiptToken ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setReceiptTx(tx)}
                        >
                          <QrCode className="h-4 w-4" aria-hidden="true" />
                          Show Receipt QR
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={receiptTx !== null} onOpenChange={(open) => (!open ? setReceiptTx(null) : undefined)}>
        <DialogContent>
          {receiptTx && receiptTx.receiptToken ? (
            <div className="flex flex-col items-center space-y-4 text-center">
              <DialogTitle>Payment Receipt QR</DialogTitle>
              <DialogDescription>
                Show this signed receipt to <span className="font-medium text-ink">{receiptTx.counterpartyName}</span> to collect your order.
              </DialogDescription>
              <QrCodeCanvas value={receiptTx.receiptToken} label="Signed payment receipt QR" />
              <div className="space-y-1">
                <p className="text-xl font-bold text-ink">{formatPaiseExact(receiptTx.amount)}</p>
                {receiptTx.shortCode ? (
                  <p className="text-xs text-muted">
                    Fallback code:{' '}
                    <code className="rounded bg-bg px-2 py-0.5 font-mono text-sm font-semibold text-ink">
                      {receiptTx.shortCode}
                    </code>
                  </p>
                ) : null}
                {receiptTx.collectedAt ? (
                  <div className="pt-1">
                    <StatusBadge status="collected" />
                  </div>
                ) : null}
              </div>
              <Button variant="outline" className="w-full" onClick={() => setReceiptTx(null)}>
                Close
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
