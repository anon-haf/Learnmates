import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchPreferGeneratedPastpapers, updateProfile } from './profileSync';

const STORAGE_KEY = 'prefer-generated-pastpapers-v1';
export const PREFER_GENERATED_PASTPAPERS_UPDATED_EVENT =
  'prefer-generated-pastpapers-updated';

export function loadPreferGeneratedPastpapers(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function savePreferGeneratedPastpapers(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
    window.dispatchEvent(
      new CustomEvent(PREFER_GENERATED_PASTPAPERS_UPDATED_EVENT, {
        detail: enabled,
      })
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function usePreferGeneratedPastpapers() {
  const { user } = useAuth();
  const [preferGenerated, setPreferGeneratedState] = useState<boolean>(() =>
    loadPreferGeneratedPastpapers()
  );
  const [isLoading, setIsLoading] = useState(false);
  const requestIdRef = useRef(0);

  // Sync across components in the same tab and across browser tabs
  useEffect(() => {
    const syncFromStorage = () => {
      setPreferGeneratedState(loadPreferGeneratedPastpapers());
    };
    window.addEventListener(PREFER_GENERATED_PASTPAPERS_UPDATED_EVENT, syncFromStorage);
    window.addEventListener('storage', syncFromStorage);
    return () => {
      window.removeEventListener(PREFER_GENERATED_PASTPAPERS_UPDATED_EVENT, syncFromStorage);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  // Load saved preference from Supabase profile when signed in
  useEffect(() => {
    const currentRequest = ++requestIdRef.current;

    if (!user) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    void fetchPreferGeneratedPastpapers(user.id)
      .then((value) => {
        if (requestIdRef.current !== currentRequest) return;
        if (value !== null) {
          setPreferGeneratedState(value);
          savePreferGeneratedPastpapers(value);
        }
      })
      .finally(() => {
        if (requestIdRef.current !== currentRequest) return;
        setIsLoading(false);
      });
  }, [user]);

  const setPreferGenerated = useCallback(
    async (enabled: boolean): Promise<{ error: string | null }> => {
      setPreferGeneratedState(enabled);
      savePreferGeneratedPastpapers(enabled);

      if (!user) {
        return { error: null };
      }

      const { error } = await updateProfile(user.id, {
        prefer_generated_pastpapers: enabled,
      });
      if (error) {
        return { error };
      }
      return { error: null };
    },
    [user]
  );

  return {
    preferGeneratedPastpapers: preferGenerated,
    isPreferGeneratedLoading: isLoading,
    setPreferGeneratedPastpapers: setPreferGenerated,
  };
}
