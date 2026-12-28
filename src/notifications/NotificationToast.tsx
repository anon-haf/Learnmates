import { AnimatePresence, motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { useNotifications } from './useNotifications';
import { CATEGORY_LABELS } from './appearance';
import { openSupportChatWidget, parseSupportConversationId } from '../lib/supportWidgetEvents';

export function NotificationToast() {
  const { toasts, dismissToast, markAsRead } = useNotifications();
  const navigate = useNavigate();

  return (
    <div
      className="fixed bottom-20 right-4 z-[60] flex flex-col gap-2.5 w-[min(21rem,calc(100vw-2rem))] pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      <AnimatePresence initial={false}>
        {toasts.map((notif) => {
          const supportConvId = parseSupportConversationId(notif.href);
          const isSupportReply = notif.category === 'support_reply' || Boolean(supportConvId);
          const isClickable = isSupportReply || Boolean(notif.href);
          return (
          <motion.div
            key={notif.id}
            layout
            initial={{ opacity: 0, x: 32, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={
              isClickable
                ? () => {
                    markAsRead(notif.id);
                    dismissToast(notif.id);
                    if (supportConvId || (isSupportReply && !notif.href?.startsWith('/'))) {
                      openSupportChatWidget(supportConvId);
                    } else if (notif.href) {
                      navigate(notif.href);
                    }
                  }
                : undefined
            }
            className={`pointer-events-auto relative overflow-hidden rounded-xl border bg-white/95 dark:bg-gray-900/95 backdrop-blur-md shadow-lg p-3.5 pr-9 ${
              isSupportReply
                ? 'border-blue-300 dark:border-blue-700 cursor-pointer hover:border-blue-400'
                : isClickable
                ? 'border-gray-200 dark:border-gray-700/80 cursor-pointer hover:border-gray-300'
                : 'border-gray-200 dark:border-gray-700/80'
            }`}
            role="status"
          >
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {CATEGORY_LABELS[notif.category]}
              </span>
              {typeof notif.xpAmount === 'number' && notif.xpAmount > 0 && (
                <span className="inline-flex items-center rounded-md bg-gray-900 dark:bg-white px-1.5 py-0.5 text-[11px] font-bold text-white dark:text-gray-900 tabular-nums leading-none">
                  +{notif.xpAmount} XP
                </span>
              )}
            </div>

            <p className="mt-1 text-[13px] font-semibold text-gray-900 dark:text-white leading-snug">
              {notif.title}
            </p>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              {notif.message}
            </p>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                dismissToast(notif.id);
              }}
              className="absolute top-2.5 right-2.5 rounded-md p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>

            <motion.div
              className={`absolute bottom-0 left-0 h-[2px] w-full origin-left ${
                isSupportReply ? 'bg-blue-600' : 'bg-gray-900/80 dark:bg-white/80'
              }`}
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: notif.durationMs / 1000, ease: 'linear' }}
            />
          </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
