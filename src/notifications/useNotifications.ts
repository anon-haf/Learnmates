import { useEffect, useState } from 'react';
import {
  clearAllNotifications,
  dismissToast,
  getNotificationsSnapshot,
  getToastsSnapshot,
  getUnreadCount,
  getUnreadPulseToken,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  removeNotification,
  subscribeNotifications,
} from './notificationStore';

export function useNotifications() {
  const [state, setState] = useState(() => ({
    notifications: getNotificationsSnapshot(),
    toasts: getToastsSnapshot(),
    unreadCount: getUnreadCount(),
    pulseToken: getUnreadPulseToken(),
  }));

  useEffect(() => {
    const sync = () => {
      setState({
        notifications: getNotificationsSnapshot(),
        toasts: getToastsSnapshot(),
        unreadCount: getUnreadCount(),
        pulseToken: getUnreadPulseToken(),
      });
    };

    sync();
    return subscribeNotifications(sync);
  }, []);

  return {
    notifications: state.notifications,
    toasts: state.toasts,
    unreadCount: state.unreadCount,
    pulseToken: state.pulseToken,
    markAsRead: markNotificationAsRead,
    markAllAsRead: markAllNotificationsAsRead,
    removeNotification,
    clearAll: clearAllNotifications,
    dismissToast,
  };
}
