import { supabase } from '../lib/supabaseClient';
import type { AppNotification, NotificationCategory, NotificationTone } from './types';

const MAX_FETCHED_NOTIFICATIONS = 60;

interface NotificationRow {
  id: string;
  user_id: string;
  category: string;
  title: string;
  message: string;
  xp_amount: number | null;
  action: string | null;
  tone: string;
  href: string | null;
  dedupe_key: string | null;
  read: boolean;
  created_at: string;
}

function rowToNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    category: row.category as NotificationCategory,
    title: row.title,
    message: row.message,
    xpAmount: row.xp_amount ?? undefined,
    action: row.action ?? undefined,
    tone: (row.tone as NotificationTone) || 'amber',
    href: row.href ?? undefined,
    dedupeKey: row.dedupe_key ?? undefined,
    read: Boolean(row.read),
    createdAt: row.created_at,
  };
}

export async function fetchUserNotifications(userId: string): Promise<AppNotification[] | null> {
  try {
    const { data, error } = await supabase
      .from('user_notifications')
      .select('id, user_id, category, title, message, xp_amount, action, tone, href, dedupe_key, read, created_at')
      .eq('user_id', userId)
      .eq('dismissed', false)
      .order('created_at', { ascending: false })
      .limit(MAX_FETCHED_NOTIFICATIONS);

    if (error) {
      console.warn('[notifications] failed to load from Supabase:', error.message);
      return null;
    }

    return (data as NotificationRow[]).map(rowToNotification);
  } catch (err) {
    console.warn('[notifications] failed to load from Supabase:', err);
    return null;
  }
}

export async function insertUserNotification(
  userId: string,
  item: AppNotification
): Promise<{ inserted: boolean; duplicate: boolean }> {
  try {
    const { error } = await supabase.from('user_notifications').insert({
      id: item.id,
      user_id: userId,
      category: item.category,
      title: item.title,
      message: item.message,
      xp_amount: item.xpAmount ?? null,
      action: item.action ?? null,
      tone: item.tone,
      href: item.href ?? null,
      dedupe_key: item.dedupeKey ?? null,
      read: item.read,
      created_at: item.createdAt,
    });

    if (error) {
      // Unique constraint violation on (user_id, dedupe_key)
      if (error.code === '23505') {
        return { inserted: false, duplicate: true };
      }
      console.warn('[notifications] failed to save to Supabase:', error.message);
      return { inserted: false, duplicate: false };
    }

    return { inserted: true, duplicate: false };
  } catch (err) {
    console.warn('[notifications] failed to save to Supabase:', err);
    return { inserted: false, duplicate: false };
  }
}

export async function markNotificationReadInDb(userId: string, id: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('user_notifications')
      .update({ read: true })
      .eq('user_id', userId)
      .eq('id', id);

    if (error) {
      console.warn('[notifications] failed to mark read:', error.message);
    }
  } catch (err) {
    console.warn('[notifications] failed to mark read:', err);
  }
}

export async function markAllNotificationsReadInDb(userId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('user_notifications')
      .update({ read: true })
      .eq('user_id', userId)
      .eq('dismissed', false)
      .eq('read', false);

    if (error) {
      console.warn('[notifications] failed to mark all read:', error.message);
    }
  } catch (err) {
    console.warn('[notifications] failed to mark all read:', err);
  }
}

export async function deleteNotificationInDb(userId: string, id: string): Promise<void> {
  try {
    // Soft-delete so dedupe_key remains in place and dismissed milestones never re-fire
    const { error } = await supabase
      .from('user_notifications')
      .update({ dismissed: true, read: true })
      .eq('user_id', userId)
      .eq('id', id);

    if (error) {
      console.warn('[notifications] failed to dismiss notification:', error.message);
    }
  } catch (err) {
    console.warn('[notifications] failed to dismiss notification:', err);
  }
}

export async function clearNotificationsInDb(userId: string): Promise<void> {
  try {
    // Soft-delete all visible notifications while preserving dedupe history
    const { error } = await supabase
      .from('user_notifications')
      .update({ dismissed: true, read: true })
      .eq('user_id', userId)
      .eq('dismissed', false);

    if (error) {
      console.warn('[notifications] failed to clear notifications:', error.message);
    }
  } catch (err) {
    console.warn('[notifications] failed to clear notifications:', err);
  }
}
