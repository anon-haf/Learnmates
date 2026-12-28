import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, CheckCheck, Star, Trash2, X } from 'lucide-react';
import { useNotifications } from './useNotifications';
import { CATEGORY_LABELS, formatRelativeTime } from './appearance';
import { RateUsModal } from './RateUsModal';
import type { AppNotification } from './types';
import { openSupportChatWidget, parseSupportConversationId } from '../lib/supportWidgetEvents';

export function NotificationButton() {
  const {
    notifications,
    unreadCount,
    pulseToken,
    markAsRead,
    markAllAsRead,
    removeNotification,
    clearAll,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const [isRinging, setIsRinging] = useState(false);
  const [rateUsTarget, setRateUsTarget] = useState<{ notifId: string; initialRating: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Gentle bell shake when a new milestone notification arrives
  useEffect(() => {
    if (pulseToken === 0) return;
    setIsRinging(true);
    const timer = window.setTimeout(() => setIsRinging(false), 700);
    return () => window.clearTimeout(timer);
  }, [pulseToken]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleItemClick = (notif: AppNotification) => {
    markAsRead(notif.id);
    if (notif.category === 'rate_us') {
      setOpen(false);
      setRateUsTarget({ notifId: notif.id, initialRating: 0 });
      return;
    }
    const supportConvId = parseSupportConversationId(notif.href);
    if (supportConvId || (notif.category === 'support_reply' && !notif.href?.startsWith('/'))) {
      setOpen(false);
      openSupportChatWidget(supportConvId);
      return;
    }
    if (notif.href) {
      setOpen(false);
      navigate(notif.href);
    }
  };

  const handleRateStarClick = (notif: AppNotification, star: number) => {
    markAsRead(notif.id);
    setOpen(false);
    setRateUsTarget({ notifId: notif.id, initialRating: star });
  };

  const hasUnreadSupport = notifications.some(
    (n) => !n.read && (n.category === 'support_reply' || Boolean(parseSupportConversationId(n.href))),
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`relative rounded-lg p-2 transition-colors ${
          open
            ? 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-white'
            : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300'
        }`}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <motion.div
          animate={
            isRinging
              ? { rotate: [0, -16, 14, -10, 8, -4, 0] }
              : { rotate: 0 }
          }
          transition={{ duration: 0.65, ease: 'easeInOut' }}
        >
          <Bell className="h-6 w-6" />
        </motion.div>

        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              key="badge"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 25 }}
              className={`absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-gray-900 tabular-nums leading-none ${
                hasUnreadSupport
                  ? 'bg-blue-600'
                  : 'bg-gray-900 dark:bg-white dark:text-gray-900'
              }`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            role="dialog"
            aria-label="Notifications panel"
            className="absolute right-0 mt-2.5 w-[min(21rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-900 shadow-xl z-50"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                  Notifications
                </h2>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-gray-100 dark:bg-gray-800 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:text-gray-300 tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllAsRead}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-gray-800 transition-colors"
                    title="Mark all as read"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    Read all
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAll}
                    className="rounded-md p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors"
                    title="Clear all notifications"
                    aria-label="Clear all notifications"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* List */}
            <div className="max-h-[22rem] overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
              {notifications.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <p className="text-sm font-medium text-gray-900 dark:text-white">
                    No notifications yet
                  </p>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                    Streaks, daily limits, level-ups, and leaderboard milestones will show up here.
                  </p>
                </div>
              ) : (
                notifications.map((notif) => (
                  <div
                    key={notif.id}
                    onClick={() => handleItemClick(notif)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleItemClick(notif);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className={`group relative px-4 py-3.5 text-left transition-colors cursor-pointer ${
                      notif.read
                        ? 'bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800/40'
                        : 'bg-gray-100/80 dark:bg-gray-800/70 hover:bg-gray-100 dark:hover:bg-gray-800'
                    }`}
                  >
                    {!notif.read && (
                      <span
                        className="absolute left-0 top-0 bottom-0 w-[3px] bg-gray-900 dark:bg-white"
                        aria-hidden="true"
                      />
                    )}

                    <div className="flex items-center justify-between gap-2 pr-5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        {CATEGORY_LABELS[notif.category]}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-gray-400 dark:text-gray-500 whitespace-nowrap">
                          {formatRelativeTime(notif.createdAt)}
                        </span>
                        {!notif.read && (
                          <span
                            className={`h-2 w-2 rounded-full ${
                              notif.category === 'support_reply'
                                ? 'bg-blue-600'
                                : 'bg-gray-900 dark:bg-white'
                            }`}
                            aria-label="Unread"
                          />
                        )}
                      </div>
                    </div>

                    <p
                      className={`mt-1 text-[13px] leading-snug pr-5 ${
                        notif.read
                          ? 'font-medium text-gray-700 dark:text-gray-300'
                          : 'font-semibold text-gray-900 dark:text-white'
                      }`}
                    >
                      {notif.title}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 leading-relaxed pr-5">
                      {notif.message}
                    </p>

                    {notif.category === 'rate_us' && (
                      <div className="mt-2.5 flex items-center gap-1" role="group" aria-label="Quick star rating">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRateStarClick(notif, star);
                            }}
                            className="rounded p-0.5 text-amber-400 hover:scale-110 transition-transform"
                            aria-label={`Rate ${star} out of 5 stars`}
                          >
                            <Star className="h-4 w-4 hover:fill-amber-400" />
                          </button>
                        ))}
                        <span className="ml-1.5 text-[11px] font-medium text-gray-500 dark:text-gray-400">
                          Tap to rate
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeNotification(notif.id);
                      }}
                      className="absolute right-2.5 top-2.5 rounded-md p-1 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-gray-700 hover:bg-gray-200/70 dark:text-gray-500 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-all"
                      aria-label="Remove notification"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <RateUsModal
        isOpen={rateUsTarget !== null}
        initialRating={rateUsTarget?.initialRating ?? 0}
        onClose={() => setRateUsTarget(null)}
        onSubmitted={() => {
          if (rateUsTarget) {
            removeNotification(rateUsTarget.notifId);
          }
        }}
      />
    </div>
  );
}
