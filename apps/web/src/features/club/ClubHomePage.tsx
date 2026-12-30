import { CalendarCheck } from 'lucide-react';
import { useAuth } from '@/app/providers';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function ClubHomePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Club Overview</h1>
        <p className="text-sm text-muted">Signed in as {user.name} (Club)</p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{user.club?.name ?? 'Club Profile'}</CardTitle>
              <CardDescription>{user.email}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={user.status} />
              {user.hasGateGrant ? <StatusBadge status="gate" /> : null}
            </div>
          </div>
        </CardHeader>
        {user.club?.description ? (
          <CardContent className="text-sm text-muted">{user.club.description}</CardContent>
        ) : null}
      </Card>

      <EmptyState
        icon={CalendarCheck}
        title="No bookings or events yet"
        description="Venue availability checks, booking requests, events, and guest invitations will appear here in upcoming slices."
      />
    </div>
  );
}
