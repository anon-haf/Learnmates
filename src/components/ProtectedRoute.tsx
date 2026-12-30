import { ReactNode, useEffect, useState, useRef } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { fetchProfile, getProfileUpdateIssues } from '../utils/profileSync';
import { useReducedMotion } from '../context/ReducedMotionContext';

interface ProtectedRouteProps {
  children?: ReactNode;
  requireCompleteProfile?: boolean;
}

export function ProtectedRoute({ children, requireCompleteProfile = false }: ProtectedRouteProps) {
  const location = useLocation();
  const { isReducedMotion } = useReducedMotion();
  const [isLoading, setIsLoading] = useState(true);
  const [user, setUser] = useState<{ id: string } | null>(null);
  const [profileComplete, setProfileComplete] = useState(false);
  const [profileNeedsUpdate, setProfileNeedsUpdate] = useState(false);
  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    if (!hasLoadedRef.current) {
      setIsLoading(true);
    }

    let subscription: { unsubscribe: () => void } | null = null;

    const validateAuth = async () => {
      if (!mountedRef.current) return;

      // Always get fresh session on route change
      const { data: { session } } = await supabase.auth.getSession();
      
      if (!mountedRef.current) return;

      if (!session?.user) {
        setUser(null);
        setProfileComplete(false);
        setProfileNeedsUpdate(false);
        setIsLoading(false);
        return;
      }

      setUser({ id: session.user.id });

      if (requireCompleteProfile) {
        try {
          const profile = await fetchProfile(session.user.id);
          if (mountedRef.current) {
            const needsUpdate = Boolean(
              profile && getProfileUpdateIssues(profile).length > 0,
            );
            setProfileNeedsUpdate(needsUpdate);
            setProfileComplete(Boolean(
              profile &&
              ((profile.profile_complete && !needsUpdate) ||
                (needsUpdate && location.pathname === '/dashboard/profile')),
            ));
          }
        } catch {
          if (mountedRef.current) {
            setProfileComplete(false);
            setProfileNeedsUpdate(false);
          }
        }
      } else {
        if (mountedRef.current) {
          setProfileComplete(true);
        }
      }

      if (mountedRef.current) {
        hasLoadedRef.current = true;
        setIsLoading(false);
      }
    };

    validateAuth();

    // Listen for auth changes (sign in, sign out, token refresh)
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;
      
      if (event === 'SIGNED_OUT' || !session?.user) {
        setUser(null);
        setProfileComplete(false);
        setProfileNeedsUpdate(false);
        setIsLoading(false);
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        // Re-validate on any auth change
        validateAuth();
      }
    });
    subscription = data.subscription;

    return () => {
      mountedRef.current = false;
      subscription?.unsubscribe();
    };
  }, [location.pathname, requireCompleteProfile]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-blue-50 dark:from-gray-900 dark:to-gray-800">
        <div
          className="flex flex-col items-center gap-3.5"
          role="status"
          aria-live="polite"
        >
          <div
            aria-hidden="true"
            className={`w-7 h-7 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-blue-500 dark:border-t-blue-400 ${
              isReducedMotion ? '' : 'animate-spin'
            }`}
          />
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400 tracking-tight">
            Loading your dashboard
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (
    requireCompleteProfile &&
    profileNeedsUpdate &&
    location.pathname !== '/dashboard/profile'
  ) {
    return <Navigate to="/dashboard/profile" replace />;
  }

  if (requireCompleteProfile && !profileComplete) {
    return <Navigate to="/login" replace />;
  }

  return <>{children ?? <Outlet />}</>;
}