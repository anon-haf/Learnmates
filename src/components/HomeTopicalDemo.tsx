import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle, ChevronDown } from 'lucide-react';
import { useReducedMotion } from '../context/ReducedMotionContext';

type Option = 'A' | 'B' | 'C' | 'D';

const options: Option[] = ['A', 'B', 'C', 'D'];

const explanations: Record<Option, string> = {
  A: 'This points along the direction of travel, but at constant speed around a circle the car has no resultant force along the tangent. A force here would change the car’s speed.',
  B: 'The car is travelling at constant speed, but its velocity is changing because the direction keeps changing. This acceleration points towards the centre of the circle, so the resultant force also points towards the centre.',
  C: 'This points along the tangent but backwards. It would slow the car down and is not the direction of the inward force needed for circular motion.',
  D: 'This points away from the centre. An outward force would tend to move the car away from the circle, whereas the resultant force for circular motion points inwards.',
};

interface HomeTopicalDemoProps {
  /** When true the demo is driven externally (e.g. by scroll) instead of clicks. */
  autoPlay?: boolean;
  /** Option to display while autoPlay is on. */
  autoPlayOption?: Option | null;
  /** Tighter spacing and a height-capped question image for pinned layouts. */
  compact?: boolean;
}

const HomeTopicalDemo: React.FC<HomeTopicalDemoProps> = ({
  autoPlay = false,
  autoPlayOption = null,
  compact = false,
}) => {
  const { isReducedMotion } = useReducedMotion();
  const [manualOption, setManualOption] = useState<Option | null>(null);
  const [openOptions, setOpenOptions] = useState<Set<Option>>(new Set());
  const selectedOption = autoPlay ? autoPlayOption : manualOption;
  const correctOption: Option = 'B';

  useEffect(() => {
    if (!selectedOption) return;
    setOpenOptions((current) => new Set([...current, correctOption, selectedOption]));
  }, [selectedOption]);

  const toggleExplanation = (option: Option) => {
    setOpenOptions((current) => {
      const next = new Set(current);
      if (next.has(option)) next.delete(option);
      else next.add(option);
      return next;
    });
  };

  return (
    <motion.div
      layout
      className={`grid gap-6 transition-all ${
        compact ? 'mt-5' : 'mt-7 border-t border-slate-200 pt-6 dark:border-slate-700'
      } ${
        selectedOption
          ? 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-8'
          : 'lg:grid-cols-1'
      }`}
      transition={{ layout: { duration: 0.7, ease: [0.16, 1, 0.3, 1] } }}
    >
      <motion.section
        layout
        aria-label="Interactive MCQ"
        className={`min-w-0 ${selectedOption ? '' : 'mx-auto w-full max-w-2xl'}`}
        transition={{ layout: { duration: 0.7, ease: [0.16, 1, 0.3, 1] } }}
      >
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          <img
            src="/home-demos/mcq-question.png"
            alt="MCQ: a car travelling around a circular track"
            loading="lazy"
            decoding="async"
            className={compact ? 'mx-auto block h-auto max-h-[42vh] w-auto' : 'h-auto w-full'}
          />
        </div>

        <div role="group" aria-label="Choose an answer" className="mt-4 grid grid-cols-4 gap-2">
          {options.map((option) => {
            const isSelected = selectedOption === option;
            const isCorrect = selectedOption !== null && option === correctOption;

            return (
              <motion.button
                key={option}
                type="button"
                tabIndex={autoPlay ? -1 : undefined}
                aria-pressed={isSelected}
                onClick={() => {
                  if (!autoPlay) setManualOption(option);
                }}
                whileHover={autoPlay || isReducedMotion ? undefined : { y: -2, scale: 1.025 }}
                whileTap={autoPlay || isReducedMotion ? undefined : { scale: 0.94 }}
                animate={
                  isReducedMotion
                    ? undefined
                    : { y: isSelected ? -1 : 0, scale: isSelected ? 1.035 : 1 }
                }
                transition={
                  isReducedMotion
                    ? { duration: 0 }
                    : { type: 'spring', stiffness: 420, damping: 25 }
                }
                className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
                  autoPlay ? 'cursor-default' : ''
                } ${
                  isCorrect
                    ? 'border-green-600 bg-green-50 text-green-700 hover:brightness-95 active:brightness-90 dark:border-green-400 dark:bg-green-950/50 dark:text-green-300'
                    : isSelected
                      ? 'border-red-500 bg-red-50 text-red-700 hover:brightness-95 active:brightness-90 dark:border-red-400 dark:bg-red-950/40 dark:text-red-300'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {option}
                <AnimatePresence>
                  {isCorrect && (
                    <motion.span
                      aria-hidden="true"
                      initial={isReducedMotion ? false : { opacity: 0, scale: 0.5, rotate: -30 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={isReducedMotion ? undefined : { opacity: 0, scale: 0.5 }}
                      transition={
                        isReducedMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 500, damping: 24 }
                      }
                    >
                      <CheckCircle className="h-4 w-4" />
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
            );
          })}
        </div>

        {selectedOption && (
          <p aria-live="polite" className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
            {selectedOption === correctOption
              ? 'Correct — the resultant force points towards the centre.'
              : 'Not quite — check the explanation on the right.'}
          </p>
        )}
      </motion.section>

      <AnimatePresence mode="popLayout">
        {selectedOption && (
          <motion.section
            layout
            aria-label="Answer explanation"
            className="min-w-0"
            initial={{ opacity: 0, x: 48, scale: 0.985 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 28, scale: 0.985 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-900 dark:bg-blue-950/30">
            <h4 className="mb-2 px-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Explanation
            </h4>
            <div className="flex flex-col gap-2">
              {options.map((option) => {
                const isOpen = openOptions.has(option);
                const isCorrect = option === correctOption;
                const isSelected = option === selectedOption;

                return (
                  <section
                    key={option}
                    className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleExplanation(option)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:hover:bg-slate-800"
                    >
                      <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                        Option {option}
                        {isCorrect && (
                          <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-800 dark:bg-green-900/60 dark:text-green-200">
                            Correct answer
                          </span>
                        )}
                        {isSelected && (
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                            Your choice
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-slate-200 px-3 py-3 text-sm leading-relaxed text-slate-700 dark:border-slate-700 dark:text-slate-200">
                        {explanations[option]}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

export default HomeTopicalDemo;
