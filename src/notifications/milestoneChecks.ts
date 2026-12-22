import { supabase } from '../lib/supabaseClient';
import { XP_RULES } from '../lib/xp-rules';
import { getMateLevel } from '../lib/mate-levels';
import {
  buildDailyLimitNotification,
  buildLeaderboardRankNotification,
  buildLevelUpNotification,
  buildStreakMilestoneNotification,
  STREAK_MILESTONES,
} from './messages';
import { getNotificationUserId, pushNotification } from './notificationStore';

const DAILY_CAPS: Record<string, number> = {
  active_time: XP_RULES.active_time.dailyCap,
  question_view: XP_RULES.question_view.dailyCap,
  download: XP_RULES.download.dailyCap,
  paper_download: XP_RULES.paper_download.dailyCap,
  topical_paper_download: XP_RULES.topical_paper_download.dailyCap,
  streak_visit: XP_RULES.streak_visit.dailyCap,
};

let checkTimer: ReturnType<typeof setTimeout> | null = null;
let lastLeaderboardCheckAt = 0;
let lastXpCheckAt = 0;

const MIN_XP_CHECK_INTERVAL_MS = 10_000;
const MIN_LEADERBOARD_CHECK_INTERVAL_MS = 60_000;

async function getAccessToken(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function notifyStreakMilestone(currentStreak: number): void {
  if (!Number.isFinite(currentStreak) || currentStreak <= 0) return;
  if (!getNotificationUserId()) return;

  // Only notify on exact streak milestone days (e.g. 7, 14, 30, 90)
  if (!(STREAK_MILESTONES as readonly number[]).includes(currentStreak)) return;
  pushNotification(buildStreakMilestoneNotification(currentStreak));
}

export async function checkDailyLimitsAndLevel(): Promise<void> {
  const userId = getNotificationUserId();
  if (!userId) return;

  const now = Date.now();
  if (now - lastXpCheckAt < MIN_XP_CHECK_INTERVAL_MS) return;
  lastXpCheckAt = now;

  const token = await getAccessToken();
  if (!token) return;

  try {
    const res = await fetch('/api/xp/user', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;

    const data = await res.json();
    const utcDay = new Date().toISOString().slice(0, 10);

    // 1. Check daily XP caps per action
    const today = data?.today as Record<string, { total: number; count: number }> | undefined;
    if (today && typeof today === 'object') {
      for (const [action, entry] of Object.entries(today)) {
        const cap = DAILY_CAPS[action];
        if (!cap || !entry || typeof entry.total !== 'number') continue;
        if (entry.total >= cap) {
          pushNotification(buildDailyLimitNotification(action, cap, utcDay));
        }
      }
    }

    // 2. Check Mate level milestone
    const totalXp = typeof data?.total_xp === 'number' ? data.total_xp : 0;
    const currentLevel = getMateLevel(totalXp);
    if (currentLevel.threshold > 0) {
      pushNotification(buildLevelUpNotification(currentLevel.name, currentLevel.threshold));
    }
  } catch {
    // Non-critical background check
  }
}

export async function checkLeaderboardMilestone(): Promise<void> {
  const userId = getNotificationUserId();
  if (!userId) return;

  const now = Date.now();
  if (now - lastLeaderboardCheckAt < MIN_LEADERBOARD_CHECK_INTERVAL_MS) return;
  lastLeaderboardCheckAt = now;

  const token = await getAccessToken();
  if (!token) return;

  try {
    const res = await fetch('/api/xp/leaderboard?period=all&limit=10', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;

    const data = await res.json();
    const rank = data?.currentUser?.rank;
    if (typeof rank === 'number' && rank > 0 && rank <= 10) {
      const notif = buildLeaderboardRankNotification(rank);
      if (notif) {
        pushNotification(notif);
      }
    }
  } catch {
    // Non-critical background check
  }
}

export async function runInitialMilestoneChecks(): Promise<void> {
  await Promise.allSettled([
    checkDailyLimitsAndLevel(),
    checkLeaderboardMilestone(),
  ]);
}

export function schedulePostXPMilestoneChecks(): void {
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = setTimeout(() => {
    checkTimer = null;
    void checkDailyLimitsAndLevel();
    void checkLeaderboardMilestone();
  }, 1500);
}
