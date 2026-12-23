import type { CreateNotificationInput, NotificationTone } from './types';

export interface XPActionMeta {
  label: string;
  limitLabel: string;
  encouragement: string;
  limitEncouragement: string;
  tone: NotificationTone;
  href: string;
}

export const XP_ACTION_META: Record<string, XPActionMeta> = {
  active_time: {
    label: 'Active study time',
    limitLabel: 'Daily Study XP Limit',
    encouragement: 'Focused effort pays off — keep going!',
    limitEncouragement: 'You maxed out active study XP for today. Incredible focus!',
    tone: 'sky',
    href: '/dashboard',
  },
  question_view: {
    label: 'Question practice',
    limitLabel: 'Daily Practice XP Limit',
    encouragement: 'Nice work reviewing that question!',
    limitEncouragement: 'Daily practice XP cap hit! Your consistency is next level.',
    tone: 'indigo',
    href: '/dashboard',
  },
  download: {
    label: 'Resource download',
    limitLabel: 'Daily Download XP Limit',
    encouragement: 'Great resource pick — happy studying!',
    limitEncouragement: 'You hit today’s download XP limit. You’re well prepared!',
    tone: 'emerald',
    href: '/curriculum',
  },
  paper_download: {
    label: 'Past paper download',
    limitLabel: 'Daily Past Paper XP Limit',
    encouragement: 'Past paper practice is the best prep!',
    limitEncouragement: 'Past paper XP maxed for today! Go crush those questions.',
    tone: 'emerald',
    href: '/pastpapers',
  },
  topical_paper_download: {
    label: 'Topical paper download',
    limitLabel: 'Daily Topical XP Limit',
    encouragement: 'Targeted practice makes mastery faster!',
    limitEncouragement: 'Topical paper XP maxed for today! Solid dedication.',
    tone: 'emerald',
    href: '/topicals',
  },
  streak_visit: {
    label: 'Daily streak bonus',
    limitLabel: 'Daily Streak XP Limit',
    encouragement: 'You showed up today — keep the flame alive!',
    limitEncouragement: 'Maximum daily streak XP earned! Unstoppable habit.',
    tone: 'orange',
    href: '/dashboard',
  },
};

const DEFAULT_XP_META: XPActionMeta = {
  label: 'XP Earned',
  limitLabel: 'Daily XP Limit Reached',
  encouragement: 'Awesome progress — keep it up!',
  limitEncouragement: 'You reached today’s XP limit. Amazing work!',
  tone: 'amber',
  href: '/dashboard',
};

export function getXPActionMeta(action: string): XPActionMeta {
  return XP_ACTION_META[action] ?? DEFAULT_XP_META;
}

export function buildXPRewardNotification(amount: number, action: string): CreateNotificationInput {
  const meta = getXPActionMeta(action);
  return {
    category: 'xp_reward',
    title: meta.label,
    message: meta.encouragement,
    xpAmount: amount,
    action,
    tone: 'amber',
    href: meta.href,
    showToast: true,
    persist: false,
    durationMs: 3600,
  };
}

export function buildDailyLimitNotification(
  action: string,
  cap: number,
  utcDay: string
): CreateNotificationInput {
  const meta = getXPActionMeta(action);
  const dedupeKey =
    action === 'streak_visit'
      ? 'xp_limit:streak_visit'
      : `xp_limit:${action}:${utcDay}`;
  return {
    category: 'xp_limit',
    title: `${meta.limitLabel} Reached`,
    message: `${meta.limitEncouragement} (${cap}/${cap} XP)`,
    action,
    tone: 'purple',
    href: '/dashboard',
    dedupeKey,
    showToast: true,
    persist: true,
    durationMs: 5500,
  };
}

export const STREAK_BONUS_DAYS = [7, 14, 30, 90] as const;

export const STREAK_MILESTONES = [3, 7, 14, 30, 50, 90, 100, 365] as const;

export function buildStreakMilestoneNotification(days: number): CreateNotificationInput {
  const copyMap: Record<number, { title: string; message: string }> = {
    3: {
      title: '3-Day Streak',
      message: 'Three days in a row. You’re building a solid study habit.',
    },
    7: {
      title: '7-Day Streak · +500 XP',
      message: 'One full week of showing up every day. You earned a 500 XP streak bonus.',
    },
    14: {
      title: '14-Day Streak · +500 XP',
      message: 'Two weeks straight. Your consistency earned you a 500 XP streak bonus.',
    },
    30: {
      title: '30-Day Streak · +500 XP',
      message: 'A full month on a streak. You earned a 500 XP streak bonus for staying committed.',
    },
    50: {
      title: '50-Day Streak',
      message: 'Fifty days in a row. Very few learners keep a streak this long.',
    },
    90: {
      title: '90-Day Streak · +500 XP',
      message: 'Ninety days straight. You earned a 500 XP streak bonus for three months of dedication.',
    },
    100: {
      title: '100-Day Streak',
      message: 'One hundred days in a row. That’s real dedication.',
    },
    365: {
      title: '365-Day Streak',
      message: 'One full year of learning every day.',
    },
  };

  const copy = copyMap[days] ?? {
    title: `${days}-Day Streak`,
    message: `You hit a ${days}-day streak — keep it going.`,
  };

  const isBonusDay = (STREAK_BONUS_DAYS as readonly number[]).includes(days);

  return {
    category: 'streak',
    title: copy.title,
    message: copy.message,
    xpAmount: isBonusDay ? 500 : undefined,
    action: 'streak_milestone',
    tone: 'orange',
    href: '/dashboard',
    dedupeKey: `streak_milestone:${days}`,
    showToast: true,
    persist: true,
    durationMs: 6000,
  };
}

export function buildLeaderboardRankNotification(rank: number): CreateNotificationInput | null {
  if (!Number.isFinite(rank) || rank <= 0 || rank > 10) return null;

  if (rank === 1) {
    return {
      category: 'leaderboard',
      title: 'You’re #1 on the Leaderboard!',
      message: 'Top of the class! Everyone is chasing your lead now.',
      action: 'leaderboard_top_1',
      tone: 'amber',
      href: '/leaderboard',
      dedupeKey: 'leaderboard_tier:top_1',
      showToast: true,
      persist: true,
      durationMs: 6500,
    };
  }

  if (rank <= 3) {
    return {
      category: 'leaderboard',
      title: `Top 3! Ranked #${rank}`,
      message: 'You’re on the podium! Keep pushing for the crown.',
      action: 'leaderboard_top_3',
      tone: 'amber',
      href: '/leaderboard',
      dedupeKey: 'leaderboard_tier:top_3',
      showToast: true,
      persist: true,
      durationMs: 6000,
    };
  }

  return {
    category: 'leaderboard',
    title: `You Made the Top 10! (#${rank})`,
    message: 'Incredible work! You’re among the top learners on LearnMates.',
    action: 'leaderboard_top_10',
    tone: 'amber',
    href: '/leaderboard',
    dedupeKey: 'leaderboard_tier:top_10',
    showToast: true,
    persist: true,
    durationMs: 6000,
  };
}

export function buildLevelUpNotification(
  levelName: string,
  threshold: number
): CreateNotificationInput {
  return {
    category: 'level_up',
    title: `Level Up: ${levelName}!`,
    message: `You passed ${threshold} XP and unlocked the ${levelName} rank. Onward!`,
    action: 'level_up',
    tone: 'indigo',
    href: '/dashboard',
    dedupeKey: `level_up:${levelName}`,
    showToast: true,
    persist: true,
    durationMs: 5500,
  };
}

export function buildRateUsNotification(): CreateNotificationInput {
  return {
    category: 'rate_us',
    title: 'How are we doing?',
    message: 'Tap to rate LearnMates and share any feedback with us.',
    action: 'rate_us',
    tone: 'amber',
    dedupeKey: 'rate_us_prompt_v1',
    showToast: true,
    persist: true,
    durationMs: 6500,
  };
}
