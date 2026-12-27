import { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useUserRole } from '../hooks/useUserRole';
import { DashboardShell } from '../layouts/DashboardShell';

interface StaffRouteProps {
  children?: ReactNode;
}

export function StaffRoute({ children }: StaffRouteProps) {
  const { user } = useAuth();
  const { role, loading } = useUserRole(user?.id);
  const isStaff = role === 'admin' || role === 'staff';

  if (loading) {
    return (
      <DashboardShell>
        <div className="flex h-[calc(100vh-5rem)] items-center justify-center">
          <div className="flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
            <Loader2 className="h-5 w-5 animate-spin text-blue-500" />
            <span>Checking staff permissions...</span>
          </div>
        </div>
      </DashboardShell>
    );
  }

  if (!isStaff) {
    return (
      <DashboardShell>
        <div className="flex h-[calc(100vh-5rem)] items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white">
              Staff access required
            </h1>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              This page is only available to LearnMates staff and administrators.
            </p>
            <Link
              to="/dashboard"
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Dashboard
            </Link>
          </div>
        </div>
      </DashboardShell>
    );
  }

  return <>{children ?? <Outlet />}</>;
}
