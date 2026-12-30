import { Calendar, Wallet } from 'lucide-react';
import { useAuth } from '@/app/providers';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function StudentHomePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Hello, {user.name}</CardTitle>
              <CardDescription>
                Student account · {user.email}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={user.status} />
              {user.hasGateGrant ? <StatusBadge status="gate" /> : null}
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted">
          Use the tabs below to browse events, scan payment QRs, check your wallet, and view your
          entry pass as features are enabled.
        </CardContent>
      </Card>

      <EmptyState
        icon={Calendar}
        title="No registered events yet"
        description="Published fest events and registrations will appear here once the events module is live."
      />

      <EmptyState
        icon={Wallet}
        title="No wallet activity yet"
        description="Wallet top-ups and stall payments will appear here once the wallet module is enabled."
      />
    </div>
  );
}
