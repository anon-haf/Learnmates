import {
  Award,
  Bell,
  BookOpen,
  Clock,
  Download,
  FileText,
  Flame,
  Layers,
  MessageCircle,
  Star,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';
import type { AppNotification, NotificationCategory, NotificationTone } from './types';

export interface ToneStyles {
  iconBg: string;
  iconColor: string;
  borderAccent: string;
  badgeBg: string;
  badgeText: string;
  progressBar: string;
  dot: string;
  glow: string;
}

export const TONE_STYLES: Record<NotificationTone, ToneStyles> = {
  amber: {
    iconBg: 'bg-amber-100 dark:bg-amber-500/20',
    iconColor: 'text-amber-600 dark:text-amber-400',
    borderAccent: 'border-amber-200/90 dark:border-amber-500/30',
    badgeBg: 'bg-amber-100 dark:bg-amber-500/20',
    badgeText: 'text-amber-700 dark:text-amber-300',
    progressBar: 'bg-gradient-to-r from-amber-400 to-yellow-500',
    dot: 'bg-amber-500',
    glow: 'shadow-amber-500/15 dark:shadow-amber-500/10',
  },
  orange: {
    iconBg: 'bg-orange-100 dark:bg-orange-500/20',
    iconColor: 'text-orange-600 dark:text-orange-400',
    borderAccent: 'border-orange-200/90 dark:border-orange-500/30',
    badgeBg: 'bg-orange-100 dark:bg-orange-500/20',
    badgeText: 'text-orange-700 dark:text-orange-300',
    progressBar: 'bg-gradient-to-r from-orange-400 to-red-500',
    dot: 'bg-orange-500',
    glow: 'shadow-orange-500/15 dark:shadow-orange-500/10',
  },
  emerald: {
    iconBg: 'bg-emerald-100 dark:bg-emerald-500/20',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    borderAccent: 'border-emerald-200/90 dark:border-emerald-500/30',
    badgeBg: 'bg-emerald-100 dark:bg-emerald-500/20',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
    progressBar: 'bg-gradient-to-r from-emerald-400 to-teal-500',
    dot: 'bg-emerald-500',
    glow: 'shadow-emerald-500/15 dark:shadow-emerald-500/10',
  },
  indigo: {
    iconBg: 'bg-indigo-100 dark:bg-indigo-500/20',
    iconColor: 'text-indigo-600 dark:text-indigo-400',
    borderAccent: 'border-indigo-200/90 dark:border-indigo-500/30',
    badgeBg: 'bg-indigo-100 dark:bg-indigo-500/20',
    badgeText: 'text-indigo-700 dark:text-indigo-300',
    progressBar: 'bg-gradient-to-r from-indigo-400 to-violet-500',
    dot: 'bg-indigo-500',
    glow: 'shadow-indigo-500/15 dark:shadow-indigo-500/10',
  },
  purple: {
    iconBg: 'bg-purple-100 dark:bg-purple-500/20',
    iconColor: 'text-purple-600 dark:text-purple-400',
    borderAccent: 'border-purple-200/90 dark:border-purple-500/30',
    badgeBg: 'bg-purple-100 dark:bg-purple-500/20',
    badgeText: 'text-purple-700 dark:text-purple-300',
    progressBar: 'bg-gradient-to-r from-purple-400 to-fuchsia-500',
    dot: 'bg-purple-500',
    glow: 'shadow-purple-500/15 dark:shadow-purple-500/10',
  },
  sky: {
    iconBg: 'bg-sky-100 dark:bg-sky-500/20',
    iconColor: 'text-sky-600 dark:text-sky-400',
    borderAccent: 'border-sky-200/90 dark:border-sky-500/30',
    badgeBg: 'bg-sky-100 dark:bg-sky-500/20',
    badgeText: 'text-sky-700 dark:text-sky-300',
    progressBar: 'bg-gradient-to-r from-sky-400 to-blue-500',
    dot: 'bg-sky-500',
    glow: 'shadow-sky-500/15 dark:shadow-sky-500/10',
  },
};

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  xp_reward: 'XP Reward',
  xp_limit: 'Daily Limit',
  streak: 'Streak',
  leaderboard: 'Leaderboard',
  level_up: 'Level Up',
  rate_us: 'Rate Us',
  support_reply: 'Support Reply',
};

export function getNotificationIcon(notif: Pick<AppNotification, 'category' | 'action'>) {
  if (notif.category === 'leaderboard') return Trophy;
  if (notif.category === 'streak' || notif.action === 'streak_visit') return Flame;
  if (notif.category === 'xp_limit') return Target;
  if (notif.category === 'level_up') return Award;
  if (notif.category === 'rate_us') return Star;
  if (notif.category === 'support_reply') return MessageCircle;

  switch (notif.action) {
    case 'active_time':
      return Clock;
    case 'question_view':
      return BookOpen;
    case 'download':
      return Download;
    case 'paper_download':
      return FileText;
    case 'topical_paper_download':
      return Layers;
    default:
      return notif.category === 'xp_reward' ? Zap : Bell;
  }
}

export function formatRelativeTime(isoDate: string): string {
  const timestamp = Date.parse(isoDate);
  if (!Number.isFinite(timestamp)) return 'Just now';

  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return 'Just now';

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;

  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}
