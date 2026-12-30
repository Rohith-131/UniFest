import { Link } from 'react-router-dom';
import { LayoutDashboard, Users } from 'lucide-react';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function AdminHomePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Admin Dashboard</h1>
          <p className="text-sm text-muted">
            Signed in as {user.name} (Admin) · {user.email}
          </p>
        </div>
        <Button asChild>
          <Link to="/admin/users">
            <Users className="h-4 w-4" aria-hidden="true" />
            Manage Users
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{user.name}</CardTitle>
              <CardDescription>Administrator · {user.permissions.length} active permissions</CardDescription>
            </div>
            <StatusBadge status={user.status} />
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted">
          User approvals, freezes, and gate permission grants are active under Users. Venue
          bookings, audit feeds, and Proof Lab metrics will populate in subsequent slices.
        </CardContent>
      </Card>

      <EmptyState
        icon={LayoutDashboard}
        title="Operational metrics not available yet"
        description="Live fest attendance, booking queues, and ledger summaries will appear here once those modules are built."
      />
    </div>
  );
}
