import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { pushNotification, setNotificationUser, triggerXPNotification } from './notificationStore';
import {
  buildDailyLimitNotification,
  buildLeaderboardRankNotification,
  buildLevelUpNotification,
  buildRateUsNotification,
  buildStreakMilestoneNotification,
} from './messages';
import { runInitialMilestoneChecks } from './milestoneChecks';

type TestNotificationKind = 'xp' | 'limit' | 'streak' | 'top10' | 'top3' | 'top1' | 'level' | 'rate_us';

declare global {
  interface Window {
    testNotification?: (kind?: TestNotificationKind) => void;
    testAllNotifications?: () => void;
  }
}

function fireTestNotification(kind: TestNotificationKind = 'xp') {
  const today = new Date().toISOString().slice(0, 10);

  switch (kind) {
    case 'limit': {
      const notif = buildDailyLimitNotification('active_time', 100, today);
      pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'streak': {
      const notif = buildStreakMilestoneNotification(7);
      pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'top10': {
      const notif = buildLeaderboardRankNotification(8);
      if (notif) pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'top3': {
      const notif = buildLeaderboardRankNotification(2);
      if (notif) pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'top1': {
      const notif = buildLeaderboardRankNotification(1);
      if (notif) pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'level': {
      const notif = buildLevelUpNotification('Scholar', 650);
      pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'rate_us': {
      const notif = buildRateUsNotification();
      pushNotification({ ...notif, dedupeKey: undefined });
      return;
    }
    case 'xp':
    default:
      triggerXPNotification(25, 'active_time');
  }
}

/**
 * Keeps the notification store scoped to the signed-in user and triggers
 * lightweight milestone checks (daily XP caps, top 10, level up) on sign-in.
 */
export function NotificationWatcher() {
  const { user, loading } = useAuth();
  const checkedUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV) return;

    window.testNotification = (kind?: TestNotificationKind) => {
      fireTestNotification(kind);
    };

    window.testAllNotifications = () => {
      const sequence: TestNotificationKind[] = ['xp', 'limit', 'streak', 'top10', 'level'];
      sequence.forEach((kind, index) => {
        window.setTimeout(() => fireTestNotification(kind), index * 500);
      });
    };

    return () => {
      delete window.testNotification;
      delete window.testAllNotifications;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    const userId = user?.id ?? null;
    setNotificationUser(userId);

    if (userId && checkedUserRef.current !== userId) {
      checkedUserRef.current = userId;
      const timer = window.setTimeout(() => {
        void runInitialMilestoneChecks();
      }, 3000);
      return () => window.clearTimeout(timer);
    }

    if (!userId) {
      checkedUserRef.current = null;
    }
  }, [user?.id, loading]);

  return null;
}
