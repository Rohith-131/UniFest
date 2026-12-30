import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut, QrCode, ShieldCheck } from 'lucide-react';
import { ROLE_HOME_PATH } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatusBadge } from '@/components/shared/StatusBadge';

export default function GatePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2">
            {user ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to={ROLE_HOME_PATH[user.role]}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back</span>
                </Link>
              </Button>
            ) : null}
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
              <span className="text-sm font-semibold text-ink">Gate Check-in</span>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={handleLogout}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>{user?.name}</CardTitle>
                <CardDescription>
                  Role: <span className="capitalize">{user?.role}</span> · {user?.email}
                </CardDescription>
              </div>
              <StatusBadge status="gate" />
            </div>
          </CardHeader>
          <CardContent className="text-sm text-muted">
            You hold the <code className="rounded bg-bg px-1.5 py-0.5 text-ink">checkin:scan</code>{' '}
            permission required to operate entry gates.
          </CardContent>
        </Card>

        <EmptyState
          icon={QrCode}
          title="Gate pass scanner not available yet"
          description="Signed pass verification and daily check-in scanning are scheduled for a later slice."
        />
      </main>
    </div>
  );
}
