import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';

const InstagramIcon = () => (
  <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="2" />
    <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
    <circle cx="17.5" cy="6.5" r="1.25" fill="currentColor" />
  </svg>
);

const InstagramPopup: React.FC = () => {
  const [isVisible, setIsVisible] = useState(false);
  const [hasScrolled, setHasScrolled] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState<number>(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('instagram-popup') === 'show') {
      setIsVisible(true);
      return;
    }

    const storedDismissTime = localStorage.getItem('instagram_popup_dismissed');
    if (storedDismissTime) {
      const dismissTime = Number.parseInt(storedDismissTime, 10);
      const twentyFourHours = 24 * 60 * 60 * 1000;
      if (Date.now() - dismissTime < twentyFourHours) {
        setDismissedUntil(dismissTime + twentyFourHours);
        return;
      }
    }

    const handleScroll = () => {
      if (!hasScrolled && window.scrollY > 300) {
        setHasScrolled(true);
        setIsVisible(true);
      }
    };

    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, [hasScrolled]);

  const handleClose = () => {
    const dismissTime = Date.now();
    setIsVisible(false);
    localStorage.setItem('instagram_popup_dismissed', dismissTime.toString());
    setDismissedUntil(dismissTime + 24 * 60 * 60 * 1000);
  };

  const handleFollowClick = () => {
    window.open('https://www.instagram.com/learnmates_org/', '_blank', 'noopener,noreferrer');
    handleClose();
  };

  if (dismissedUntil > Date.now()) {
    return null;
  }

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.8, y: 20 }}
          transition={{ duration: 0.3, type: 'spring', stiffness: 300 }}
          className="fixed bottom-6 right-6 z-50 max-w-sm"
        >
          <div className="overflow-hidden rounded-lg border-l-4 border-pink-500 bg-white shadow-xl dark:bg-gray-800">
            <div className="flex items-center justify-between bg-gradient-to-r from-purple-600 via-pink-500 to-orange-400 px-6 py-4 text-white">
              <div className="flex items-center gap-3">
                <InstagramIcon />
                <h3 className="text-lg font-bold">Follow Learnmates</h3>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-full p-1 text-white transition-colors hover:bg-white/20"
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>

            <div className="px-6 py-4">
              <p className="mb-4 text-gray-700 dark:text-gray-300">
                Follow us on Instagram for study tips, exam updates, and new Learnmates features!
              </p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={handleFollowClick}
                  className="flex-1 rounded-lg bg-gradient-to-r from-purple-600 to-pink-500 px-4 py-2 font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Follow on Instagram
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 rounded-lg bg-gray-200 px-4 py-2 font-semibold text-gray-800 transition-colors hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default InstagramPopup;
