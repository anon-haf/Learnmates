import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './AuthContext';
import { fetchAdPreference, updateProfile } from '../utils/profileSync';

interface AdsContextType {
  adsEnabled: boolean;
  isAdsPreferenceLoading: boolean;
  setAdsEnabled: (enabled: boolean) => Promise<{ error: string | null }>;
}

const AdsContext = createContext<AdsContextType | undefined>(undefined);

export function AdsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [adsEnabled, setAdsEnabledState] = useState(false);
  const [isAdsPreferenceLoading, setIsAdsPreferenceLoading] = useState(true);
  const requestId = useRef(0);

  useEffect(() => {
    const currentRequest = ++requestId.current;

    if (!user) {
      setAdsEnabledState(false);
      setIsAdsPreferenceLoading(false);
      return;
    }

    setIsAdsPreferenceLoading(true);
    void fetchAdPreference(user.id)
      .then((enabled) => {
        if (requestId.current !== currentRequest) return;
        setAdsEnabledState(enabled);
      })
      .finally(() => {
        if (requestId.current !== currentRequest) return;
        setIsAdsPreferenceLoading(false);
      });
  }, [user]);

  const setAdsEnabled = useCallback(
    async (enabled: boolean) => {
      if (!user) return { error: 'You must be signed in to change this setting.' };

      const previous = adsEnabled;
      setAdsEnabledState(enabled);

      const { error } = await updateProfile(user.id, { support_ads_enabled: enabled });
      if (error) {
        setAdsEnabledState(previous);
        return { error };
      }

      return { error: null };
    },
    [adsEnabled, user],
  );

  return (
    <AdsContext.Provider value={{ adsEnabled, isAdsPreferenceLoading, setAdsEnabled }}>
      {children}
    </AdsContext.Provider>
  );
}

export function useAds() {
  const context = useContext(AdsContext);
  if (context === undefined) {
    throw new Error('useAds must be used within an AdsProvider');
  }
  return context;
}
