import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Send, Star, X } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../context/AuthContext';

interface RateUsModalProps {
  isOpen: boolean;
  initialRating?: number;
  onClose: () => void;
  onSubmitted?: () => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs work',
  2: 'Could be better',
  3: 'Good',
  4: 'Really good',
  5: 'Love it!',
};

export function RateUsModal({
  isOpen,
  initialRating = 0,
  onClose,
  onSubmitted,
}: RateUsModalProps) {
  const { user } = useAuth();
  const [rating, setRating] = useState(initialRating);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRating(initialRating);
      setHoveredRating(0);
      setFeedback('');
      setError(null);
      setSuccess(false);
      setIsSubmitting(false);
    }
  }, [isOpen, initialRating]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const activeRating = hoveredRating || rating;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rating < 1 || rating > 5) {
      setError('Please select a star rating.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const trimmed = feedback.trim();
      const description = trimmed
        ? `Rating: ${rating}/5\n${trimmed}`
        : `Rating: ${rating}/5`;

      const { error: insertError } = await supabase.from('reports').insert({
        user_id: user?.id || 'Guest',
        url: 'rating',
        description,
      });

      if (insertError) throw insertError;

      setSuccess(true);
      onSubmitted?.();
      window.setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      console.error('[notifications] failed to submit rating:', err);
      setError('Failed to send your rating. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => {
            if (!isSubmitting) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Rate Us"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/20">
                  <Star className="h-4.5 w-4.5 fill-amber-400 text-amber-500" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-gray-900 dark:text-white leading-tight">
                    Rate LearnMates
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Your feedback helps us improve
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-200 transition-colors disabled:opacity-50"
                aria-label="Close rating modal"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            {success ? (
              <div className="px-6 py-10 text-center">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                  <Star className="h-7 w-7 fill-current" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Thank you for rating us!
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  We really appreciate your feedback.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <div className="px-5 py-5 space-y-5">
                  <div className="text-center">
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-3">
                      How is your experience so far?
                    </p>
                    <div
                      className="inline-flex items-center gap-2"
                      onMouseLeave={() => setHoveredRating(0)}
                      role="radiogroup"
                      aria-label="Star rating"
                    >
                      {[1, 2, 3, 4, 5].map((value) => {
                        const filled = value <= activeRating;
                        return (
                          <button
                            key={value}
                            type="button"
                            onClick={() => {
                              setRating(value);
                              setError(null);
                            }}
                            onMouseEnter={() => setHoveredRating(value)}
                            role="radio"
                            aria-checked={rating === value}
                            aria-label={`Rate ${value} out of 5 stars`}
                            className="rounded-lg p-1 transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                          >
                            <Star
                              className={`h-8 w-8 transition-colors ${
                                filled
                                  ? 'fill-amber-400 text-amber-500'
                                  : 'text-gray-300 dark:text-gray-600'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2 min-h-[1rem] text-xs font-medium text-amber-600 dark:text-amber-400">
                      {activeRating > 0 ? RATING_LABELS[activeRating] : 'Tap a star to rate'}
                    </p>
                  </div>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Share your thoughts (optional)
                    </span>
                    <textarea
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      rows={4}
                      maxLength={1000}
                      placeholder="What do you like or what can we make better?"
                      className="w-full resize-none rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 px-3.5 py-2.5 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </label>

                  {error && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2.5 border-t border-gray-100 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-900/60 px-5 py-3.5">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    className="rounded-xl px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || rating < 1}
                    className="inline-flex items-center gap-2 rounded-xl bg-gray-900 dark:bg-white px-5 py-2 text-sm font-semibold text-white dark:text-gray-900 hover:opacity-90 transition-opacity disabled:opacity-40"
                  >
                    {isSubmitting ? (
                      <span className="h-4 w-4 rounded-full border-2 border-current/30 border-t-current animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Submit
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
