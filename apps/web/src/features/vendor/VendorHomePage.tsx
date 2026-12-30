import { CreditCard, MapPin } from 'lucide-react';
import { useAuth } from '@/app/providers';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function VendorHomePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{user.vendor?.stallName ?? user.name}</CardTitle>
              <CardDescription>
                Vendor account · {user.name} ({user.email})
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={user.status} />
              {user.hasGateGrant ? <StatusBadge status="gate" /> : null}
            </div>
          </div>
        </CardHeader>
        {user.vendor ? (
          <CardContent className="flex items-center gap-2 text-sm text-muted">
            <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{user.vendor.location}</span>
          </CardContent>
        ) : null}
      </Card>

      <EmptyState
        icon={CreditCard}
        title="Charge flow not available yet"
        description="Creating payment request QR codes and verifying signed student receipts will be enabled in a later slice."
      />
    </div>
  );
}
