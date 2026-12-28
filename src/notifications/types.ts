export type NotificationCategory =
  | 'xp_reward'
  | 'xp_limit'
  | 'streak'
  | 'leaderboard'
  | 'level_up'
  | 'rate_us'
  | 'support_reply';

export type NotificationTone =
  | 'amber'
  | 'orange'
  | 'emerald'
  | 'indigo'
  | 'purple'
  | 'sky';

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  xpAmount?: number;
  action?: string;
  tone: NotificationTone;
  createdAt: string;
  read: boolean;
  /** Optional navigation target when the user clicks the notification */
  href?: string;
  /** Optional key used to avoid duplicate milestone notifications */
  dedupeKey?: string;
}

export interface CreateNotificationInput {
  category: NotificationCategory;
  title: string;
  message: string;
  xpAmount?: number;
  action?: string;
  tone: NotificationTone;
  href?: string;
  dedupeKey?: string;
  /** Whether to show a floating toast popup for this notification (default: true) */
  showToast?: boolean;
  /** Whether to store this notification in the user's notification folder (default: true) */
  persist?: boolean;
  /** Toast auto-dismiss duration in ms */
  durationMs?: number;
}

export interface ToastItem extends AppNotification {
  durationMs: number;
}

export interface XPEvent {
  id: string;
  amount: number;
  action: string;
}
