import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { CreditCard, LogOut, Receipt, ShieldCheck } from 'lucide-react';
import { PERMISSIONS } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const VENDOR_TABS = [
  { to: '/vendor', label: 'Charge', icon: CreditCard, end: true },
  { to: '/vendor/sales', label: 'Sales', icon: Receipt, end: false },
] as const;

export default function VendorLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const hasGate = user?.permissions.includes(PERMISSIONS.CHECKIN_SCAN) ?? false;

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">
                {user?.vendor?.stallName ?? 'Vendor Stall'}
              </p>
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
        <nav aria-label="Vendor navigation" className="mx-auto grid max-w-4xl grid-cols-2 gap-2 px-4 pb-3">
          {VENDOR_TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius-control)] border text-base font-semibold transition-colors duration-150',
                  isActive
                    ? 'border-primary bg-primary text-surface'
                    : 'border-border bg-surface text-ink hover:bg-primary-soft hover:text-primary'
                )
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-4xl p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
  );
}
