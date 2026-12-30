import { Suspense } from 'react';
import { useAuth } from '../context/AuthContext';
import { DashboardShell } from '../layouts/DashboardShell';
import { PublicLayout } from './PublicLayout';
import { Outlet, useLocation } from 'react-router-dom';

function LayoutOutletFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-blue-500 dark:border-t-blue-400 animate-spin" />
        <p className="text-sm text-gray-500 dark:text-gray-400">Loading page...</p>
      </div>
    </div>
  );
}

export function AuthLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const isDashboardPath = location.pathname.startsWith('/dashboard');
  const isLockInPath = location.pathname.startsWith('/lock_in');
  const isAdminPath = location.pathname.startsWith('/admin');
  const shouldUseDashboardShell = Boolean(user) || isDashboardPath || isLockInPath || isAdminPath;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-gray-900">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-blue-500 dark:border-t-blue-400 animate-spin" />
          <p className="text-sm text-gray-500 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (shouldUseDashboardShell) {
    return (
      <DashboardShell>
        <Suspense fallback={<LayoutOutletFallback />}>
          <Outlet />
        </Suspense>
      </DashboardShell>
    );
  }

  return (
    <PublicLayout>
      <Suspense fallback={<LayoutOutletFallback />}>
        <Outlet />
      </Suspense>
    </PublicLayout>
  );
}