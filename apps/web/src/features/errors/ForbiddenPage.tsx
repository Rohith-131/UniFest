import { Link } from 'react-router-dom';
import { ShieldOff } from 'lucide-react';
import { ROLE_HOME_PATH } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export default function ForbiddenPage() {
  const { user } = useAuth();
  const homePath = user && user.status === 'active' ? ROLE_HOME_PATH[user.role] : '/login';

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-8">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center py-10 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-danger">
            <ShieldOff className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">403 Forbidden</p>
          <h1 className="mt-1 text-xl font-semibold text-ink">Access denied</h1>
          <p className="mt-2 text-sm text-muted">
            Your current role or permissions do not grant access to this page.
          </p>
          <Button asChild className="mt-6">
            <Link to={homePath}>{user ? 'Go to your dashboard' : 'Go to Sign in'}</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
