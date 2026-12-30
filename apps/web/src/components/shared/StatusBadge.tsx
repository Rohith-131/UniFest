import { CheckCircle2, Clock, ShieldAlert, Snowflake, XCircle } from 'lucide-react';
import type { BookingStatus, UserStatus } from '@fest/shared';
import { cn } from '@/lib/cn';

export type BadgeStatus =
  | UserStatus
  | BookingStatus
  | 'gate'
  | 'paid'
  | 'reversed'
  | 'collected'
  | 'created'
  | 'failed'
  | 'sent'
  | 'accepted'
  | 'declined'
  | 'revoked';

const STATUS_META: Record<
  BadgeStatus,
  { label: string; className: string; Icon: typeof CheckCircle2 }
> = {
  active: {
    label: 'Active',
    className: 'bg-success-soft text-success border-success/20',
    Icon: CheckCircle2,
  },
  approved: {
    label: 'Approved',
    className: 'bg-success-soft text-success border-success/20',
    Icon: CheckCircle2,
  },
  paid: {
    label: 'Paid',
    className: 'bg-success-soft text-success border-success/20',
    Icon: CheckCircle2,
  },
  collected: {
    label: 'Collected',
    className: 'bg-primary-soft text-primary border-primary/20',
    Icon: CheckCircle2,
  },
  pending: {
    label: 'Pending',
    className: 'bg-warning-soft text-warning border-warning/20',
    Icon: Clock,
  },
  created: {
    label: 'Created',
    className: 'bg-warning-soft text-warning border-warning/20',
    Icon: Clock,
  },
  rejected: {
    label: 'Rejected',
    className: 'bg-danger-soft text-danger border-danger/20',
    Icon: XCircle,
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-bg text-muted border-border',
    Icon: XCircle,
  },
  failed: {
    label: 'Failed',
    className: 'bg-danger-soft text-danger border-danger/20',
    Icon: XCircle,
  },
  reversed: {
    label: 'Reversed',
    className: 'bg-danger-soft text-danger border-danger/20',
    Icon: XCircle,
  },
  frozen: {
    label: 'Frozen',
    className: 'bg-danger-soft text-danger border-danger/20',
    Icon: Snowflake,
  },
  gate: {
    label: 'Gate Access',
    className: 'bg-primary-soft text-primary border-primary/20',
    Icon: ShieldAlert,
  },
  sent: {
    label: 'Invited',
    className: 'bg-warning-soft text-warning border-warning/20',
    Icon: Clock,
  },
  accepted: {
    label: 'Accepted',
    className: 'bg-success-soft text-success border-success/20',
    Icon: CheckCircle2,
  },
  declined: {
    label: 'Declined',
    className: 'bg-bg text-muted border-border',
    Icon: XCircle,
  },
  revoked: {
    label: 'Revoked',
    className: 'bg-danger-soft text-danger border-danger/20',
    Icon: XCircle,
  },
};

export function StatusBadge({
  status,
  className,
}: {
  status: BadgeStatus;
  className?: string;
}) {
  const { label, className: tone, Icon } = STATUS_META[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-none',
        tone,
        className
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
