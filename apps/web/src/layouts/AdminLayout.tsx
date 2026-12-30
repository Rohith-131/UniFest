import * as React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Building2,
  CheckSquare,
  FileSearch,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/approvals', label: 'Approvals', icon: CheckSquare, end: false },
  { to: '/admin/venues', label: 'Venues', icon: Building2, end: false },
  { to: '/admin/guests', label: 'Guests', icon: Sparkles, end: false },
  { to: '/admin/users', label: 'Users', icon: Users, end: false },
  { to: '/admin/audit', label: 'Audit', icon: FileSearch, end: false },
  { to: '/admin/prooflab', label: 'Proof Lab', icon: FlaskConical, end: false },
] as const;

export default function AdminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const hasGate = user?.permissions.includes(PERMISSIONS.CHECKIN_SCAN) ?? false;

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  const navLinks = (
    <div className="flex flex-col gap-1">
      {ADMIN_NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={() => setDrawerOpen(false)}
          className={({ isActive }) =>
            cn(
              'flex min-h-11 items-center gap-3 rounded-[var(--radius-control)] px-3 text-sm font-medium transition-colors duration-150',
              isActive
                ? 'bg-primary-soft text-primary'
                : 'text-muted hover:bg-bg hover:text-ink'
            )
          }
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
      {hasGate ? (
        <NavLink
          to="/gate"
          onClick={() => setDrawerOpen(false)}
          className={({ isActive }) =>
            cn(
              'mt-2 flex min-h-11 items-center gap-3 rounded-[var(--radius-control)] border border-border px-3 text-sm font-medium transition-colors duration-150',
              isActive
                ? 'bg-primary-soft text-primary'
                : 'text-ink hover:bg-bg'
            )
          }
        >
          <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span>Gate Check-in</span>
        </NavLink>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen bg-bg lg:flex">
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-border lg:bg-surface">
        <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">Campus Fest</p>
            <p className="truncate text-xs text-muted">Admin Console</p>
          </div>
        </div>
        <nav aria-label="Admin navigation" className="flex-1 p-3">
          {navLinks}
        </nav>
        <div className="border-t border-border p-3">
          <div className="mb-2 px-2">
            <p className="truncate text-sm font-medium text-ink">{user?.name}</p>
            <p className="truncate text-xs text-muted">{user?.email}</p>
          </div>
          <Button variant="outline" className="w-full" onClick={handleLogout}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-ink/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-surface shadow-[var(--shadow-card)]">
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <span className="truncate text-sm font-semibold text-ink">Admin Console</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            <nav aria-label="Admin mobile navigation" className="flex-1 overflow-y-auto p-3">
              {navLinks}
            </nav>
            <div className="border-t border-border p-3">
              <Button variant="outline" className="w-full" onClick={handleLogout}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </Button>
            </div>
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open navigation menu"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="truncate text-sm font-semibold text-ink">Admin Console</span>
          </div>
          <Button variant="outline" size="sm" onClick={handleLogout} aria-label="Sign out">
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
