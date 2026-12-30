import * as React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PERMISSIONS, ROLE_HOME_PATH } from '@fest/shared';
import { PageSkeleton } from '@/components/shared/Skeleton';
import { NotAvailablePage } from '@/components/shared/NotAvailablePage';
import { RequireAccess } from './guards';
import { useAuth } from './providers';

const LoginPage = React.lazy(() => import('@/features/auth/LoginPage'));
const RegisterPage = React.lazy(() => import('@/features/auth/RegisterPage'));
const ForbiddenPage = React.lazy(() => import('@/features/errors/ForbiddenPage'));
const NotFoundPage = React.lazy(() => import('@/features/errors/NotFoundPage'));
const GatePage = React.lazy(() => import('@/features/gate/GatePage'));
const GuestPortalPage = React.lazy(() => import('@/features/guests/GuestPortalPage'));
const GuestsManagePage = React.lazy(() => import('@/features/guests/GuestsManagePage'));

const StudentLayout = React.lazy(() => import('@/layouts/StudentLayout'));
const StudentHomePage = React.lazy(() => import('@/features/student/StudentHomePage'));
const StudentScanPage = React.lazy(() => import('@/features/student/StudentScanPage'));
const StudentWalletPage = React.lazy(() => import('@/features/student/StudentWalletPage'));
const StudentPassPage = React.lazy(() => import('@/features/student/StudentPassPage'));

const VendorLayout = React.lazy(() => import('@/layouts/VendorLayout'));
const VendorChargePage = React.lazy(() => import('@/features/vendor/VendorChargePage'));
const VendorSalesPage = React.lazy(() => import('@/features/vendor/VendorSalesPage'));

const ClubLayout = React.lazy(() => import('@/layouts/ClubLayout'));
const ClubHomePage = React.lazy(() => import('@/features/club/ClubHomePage'));
const ClubAvailabilityPage = React.lazy(() => import('@/features/club/ClubAvailabilityPage'));
const ClubBookingsPage = React.lazy(() => import('@/features/club/ClubBookingsPage'));

const AdminLayout = React.lazy(() => import('@/layouts/AdminLayout'));
const AdminHomePage = React.lazy(() => import('@/features/admin/AdminHomePage'));
const AdminApprovalsPage = React.lazy(() => import('@/features/admin/AdminApprovalsPage'));
const AdminUsersPage = React.lazy(() => import('@/features/admin/AdminUsersPage'));
const AdminProofLabPage = React.lazy(() => import('@/features/admin/AdminProofLabPage'));

function RoleHomeRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <PageSkeleton />;
  if (!user || user.status !== 'active') return <Navigate to="/login" replace />;
  return <Navigate to={ROLE_HOME_PATH[user.role]} replace />;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <React.Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/" element={<RoleHomeRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/guest/:linkToken" element={<GuestPortalPage />} />
          <Route path="/403" element={<ForbiddenPage />} />

          {/* Student area */}
          <Route
            path="/student"
            element={
              <RequireAccess role="student">
                <StudentLayout />
              </RequireAccess>
            }
          >
            <Route index element={<StudentHomePage />} />
            <Route path="events" element={<NotAvailablePage title="Events" section="Student" />} />
            <Route path="scan" element={<StudentScanPage />} />
            <Route path="wallet" element={<StudentWalletPage />} />
            <Route path="pass" element={<StudentPassPage />} />
          </Route>

          {/* Vendor area */}
          <Route
            path="/vendor"
            element={
              <RequireAccess role="vendor">
                <VendorLayout />
              </RequireAccess>
            }
          >
            <Route index element={<VendorChargePage />} />
            <Route path="sales" element={<VendorSalesPage />} />
          </Route>

          {/* Club area */}
          <Route
            path="/club"
            element={
              <RequireAccess role="club">
                <ClubLayout />
              </RequireAccess>
            }
          >
            <Route index element={<ClubHomePage />} />
            <Route path="availability" element={<ClubAvailabilityPage />} />
            <Route path="bookings" element={<ClubBookingsPage />} />
            <Route path="events" element={<NotAvailablePage title="Club Events" section="Club" />} />
            <Route path="guests" element={<GuestsManagePage />} />
          </Route>

          {/* Admin area */}
          <Route
            path="/admin"
            element={
              <RequireAccess role="admin">
                <AdminLayout />
              </RequireAccess>
            }
          >
            <Route index element={<AdminHomePage />} />
            <Route path="approvals" element={<AdminApprovalsPage />} />
            <Route path="venues" element={<NotAvailablePage title="Venues" section="Admin" />} />
            <Route path="guests" element={<GuestsManagePage />} />
            <Route path="users" element={<AdminUsersPage />} />
            <Route path="audit" element={<NotAvailablePage title="Audit Log" section="Admin" />} />
            <Route path="prooflab" element={<AdminProofLabPage />} />
          </Route>

          {/* Permission-based Gate screen (not a role) */}
          <Route
            path="/gate"
            element={
              <RequireAccess permission={PERMISSIONS.CHECKIN_SCAN}>
                <GatePage />
              </RequireAccess>
            }
          />

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </React.Suspense>
    </BrowserRouter>
  );
}
