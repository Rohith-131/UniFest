import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Calendar, Home, LogOut, QrCode, ScanLine, ShieldCheck, Wallet } from 'lucide-react';
import { PERMISSIONS } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const STUDENT_TABS = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/events', label: 'Events', icon: Calendar, end: false },
  { to: '/student/scan', label: 'Scan', icon: ScanLine, end: false },
  { to: '/student/wallet', label: 'Wallet', icon: Wallet, end: false },
  { to: '/student/pass', label: 'Pass', icon: QrCode, end: false },
] as const;

export default function StudentLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const hasGate = user?.permissions.includes(PERMISSIONS.CHECKIN_SCAN) ?? false;

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-bg pb-20 sm:pb-24">
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">Campus Fest</p>
              <p className="truncate text-xs text-muted">{user?.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasGate ? (
              <Button variant="secondary" size="sm" asChild>
                <NavLink to="/gate">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Gate</span>
                </NavLink>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={handleLogout} aria-label="Sign out">
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl p-4 sm:p-6">
        <Outlet />
      </main>

      <nav
        aria-label="Student navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-surface"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-5">
          {STUDENT_TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-xs font-medium transition-colors duration-150',
                  isActive ? 'text-primary' : 'text-muted hover:text-ink'
                )
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
