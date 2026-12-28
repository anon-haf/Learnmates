import type { AppNotification, CreateNotificationInput, ToastItem } from './types';
import {
  clearNotificationsInDb,
  deleteNotificationInDb,
  fetchUserNotifications,
  insertUserNotification,
  markAllNotificationsReadInDb,
  markNotificationReadInDb,
} from './storage';
import { buildXPRewardNotification } from './messages';

type StoreListener = () => void;

let currentUserId: string | null = null;
let notifications: AppNotification[] = [];
let toasts: ToastItem[] = [];
let storeListeners: StoreListener[] = [];
let unreadPulseToken = 0;
let recordedDedupeKeys = new Set<string>();

const MAX_VISIBLE_TOASTS = 4;
const MAX_LOCAL_NOTIFICATIONS = 60;
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of storeListeners) {
    listener();
  }
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function showToastItem(item: AppNotification, durationMs: number): void {
  const toast: ToastItem = { ...item, durationMs };
  const combined = [...toasts, toast];
  const overflow = combined.length - MAX_VISIBLE_TOASTS;
  if (overflow > 0) {
    const removed = combined.slice(0, overflow);
    for (const old of removed) {
      const timer = toastTimers.get(old.id);
      if (timer) {
        clearTimeout(timer);
        toastTimers.delete(old.id);
      }
    }
    toasts = combined.slice(overflow);
  } else {
    toasts = combined;
  }

  const timer = setTimeout(() => {
    dismissToast(toast.id);
  }, durationMs);
  toastTimers.set(toast.id, timer);
  emit();
}

export function subscribeNotifications(listener: StoreListener): () => void {
  storeListeners.push(listener);
  return () => {
    storeListeners = storeListeners.filter((l) => l !== listener);
  };
}

export function getNotificationUserId(): string | null {
  return currentUserId;
}

export function setNotificationUser(userId: string | null): void {
  if (currentUserId === userId) return;
  currentUserId = userId;
  notifications = [];
  recordedDedupeKeys = new Set();
  emit();

  if (!userId) return;

  void fetchUserNotifications(userId).then((loaded) => {
    // Ignore stale response if user switched while loading
    if (currentUserId !== userId || !loaded) return;

    const nextKeys = new Set(recordedDedupeKeys);
    for (const n of loaded) {
      if (n.dedupeKey) nextKeys.add(n.dedupeKey);
    }
    recordedDedupeKeys = nextKeys;

    // Only keep rare milestone notifications in the bell list
    const milestonesOnly = loaded.filter((n) => n.category !== 'xp_reward');
    const loadedIds = new Set(milestonesOnly.map((n) => n.id));
    const localPending = notifications.filter((n) => !loadedIds.has(n.id));
    notifications = [...localPending, ...milestonesOnly]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, MAX_LOCAL_NOTIFICATIONS);
    emit();
  });
}

export function getNotificationsSnapshot(): AppNotification[] {
  return notifications;
}

export function getToastsSnapshot(): ToastItem[] {
  return toasts;
}

export function getUnreadCount(): number {
  return notifications.reduce((sum, n) => sum + (n.read ? 0 : 1), 0);
}

export function getUnreadPulseToken(): number {
  return unreadPulseToken;
}

export function dismissToast(id: string): void {
  const timer = toastTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  const next = toasts.filter((t) => t.id !== id);
  if (next.length !== toasts.length) {
    toasts = next;
    emit();
  }
}

export function pushNotification(input: CreateNotificationInput): AppNotification | null {
  const shouldPersist = input.persist !== false;
  const shouldToast = input.showToast !== false;
  const durationMs = input.durationMs ?? 4000;

  if (input.dedupeKey && recordedDedupeKeys.has(input.dedupeKey)) {
    return null;
  }

  const item: AppNotification = {
    id: generateId(),
    category: input.category,
    title: input.title,
    message: input.message,
    xpAmount: input.xpAmount,
    action: input.action,
    tone: input.tone,
    createdAt: new Date().toISOString(),
    read: false,
    href: input.href,
    dedupeKey: input.dedupeKey,
  };

  const userId = currentUserId;

  // For deduplicated milestones persisted to Supabase, insert first so
  // cross-device duplicates (unique index 23505) don't pop a toast twice.
  if (shouldPersist && userId && input.dedupeKey) {
    recordedDedupeKeys.add(input.dedupeKey);
    void insertUserNotification(userId, item).then(({ duplicate }) => {
      if (duplicate || currentUserId !== userId) return;
      notifications = [item, ...notifications].slice(0, MAX_LOCAL_NOTIFICATIONS);
      unreadPulseToken += 1;
      if (shouldToast) {
        showToastItem(item, durationMs);
      } else {
        emit();
      }
    });
    return item;
  }

  if (shouldPersist) {
    notifications = [item, ...notifications].slice(0, MAX_LOCAL_NOTIFICATIONS);
    unreadPulseToken += 1;
    if (userId) {
      void insertUserNotification(userId, item);
    }
  }

  if (shouldToast) {
    showToastItem(item, durationMs);
  } else {
    emit();
  }

  return item;
}

export function upsertIncomingNotification(item: AppNotification, showToast = true): void {
  if (notifications.some((n) => n.id === item.id)) return;
  if (item.dedupeKey && recordedDedupeKeys.has(item.dedupeKey)) return;

  if (item.dedupeKey) {
    recordedDedupeKeys.add(item.dedupeKey);
  }

  notifications = [item, ...notifications]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_LOCAL_NOTIFICATIONS);
  if (!item.read) {
    unreadPulseToken += 1;
  }

  if (showToast && !item.read) {
    showToastItem(item, 6000);
  } else {
    emit();
  }
}

export function markNotificationAsRead(id: string): void {
  let changed = false;
  notifications = notifications.map((n) => {
    if (n.id === id && !n.read) {
      changed = true;
      return { ...n, read: true };
    }
    return n;
  });
  if (changed) {
    emit();
    if (currentUserId) {
      void markNotificationReadInDb(currentUserId, id);
    }
  }
}

export function markAllNotificationsAsRead(): void {
  if (!notifications.some((n) => !n.read)) return;
  notifications = notifications.map((n) => (n.read ? n : { ...n, read: true }));
  emit();
  if (currentUserId) {
    void markAllNotificationsReadInDb(currentUserId);
  }
}

export function removeNotification(id: string): void {
  const next = notifications.filter((n) => n.id !== id);
  if (next.length !== notifications.length) {
    notifications = next;
    emit();
    if (currentUserId) {
      void deleteNotificationInDb(currentUserId, id);
    }
  }
}

export function clearAllNotifications(): void {
  if (notifications.length === 0) return;
  notifications = [];
  emit();
  if (currentUserId) {
    void clearNotificationsInDb(currentUserId);
  }
}

/**
 * Triggers a styled XP reward toast, persists it to Supabase,
 * and kicks off lightweight milestone checks (daily cap, top 10, level up).
 */
export function triggerXPNotification(amount: number, action: string): void {
  if (!Number.isFinite(amount) || amount <= 0) return;
  pushNotification(buildXPRewardNotification(amount, action));

  // Lazy-import milestone checks so there's zero circular dependency
  void import('./milestoneChecks')
    .then(({ schedulePostXPMilestoneChecks }) => {
      schedulePostXPMilestoneChecks();
    })
    .catch(() => {
      // Non-critical
    });
}
