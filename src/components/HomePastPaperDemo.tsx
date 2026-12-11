import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import UniversalDocumentViewer, { SharedPillProvider } from './UniversalDocumentViewer';

interface HomePastPaperDemoProps {
  /** When true the demo is driven externally (e.g. by scroll) instead of clicks. */
  autoPlay?: boolean;
  /** Whether the mark scheme pane is shown while autoPlay is on. */
  autoPlayShowMarkScheme?: boolean;
  /** Shorter viewer height for pinned layouts. */
  compact?: boolean;
}

const HomePastPaperDemo: React.FC<HomePastPaperDemoProps> = ({
  autoPlay = false,
  autoPlayShowMarkScheme = false,
  compact = false,
}) => {
  const [manualShowMarkScheme, setManualShowMarkScheme] = useState(false);
  const showMarkScheme = autoPlay ? autoPlayShowMarkScheme : manualShowMarkScheme;
  const viewerHeight = compact ? 'h-[min(58vh,600px)]' : 'h-[620px]';

  return (
    <div className={`${compact ? 'mt-5' : 'mt-7 border-t border-slate-200 pt-6 dark:border-slate-700'}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" role="group" aria-label="Viewer mode">
          <button
            type="button"
            tabIndex={autoPlay ? -1 : undefined}
            aria-pressed={!showMarkScheme}
            onClick={() => {
              if (!autoPlay) setManualShowMarkScheme(false);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
              autoPlay ? 'cursor-default' : ''
            } ${
              !showMarkScheme
                ? 'bg-orange-500 text-white hover:brightness-95 active:brightness-90'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            Question
          </button>
          <button
            type="button"
            tabIndex={autoPlay ? -1 : undefined}
            aria-pressed={showMarkScheme}
            onClick={() => {
              if (!autoPlay) setManualShowMarkScheme(true);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
              autoPlay ? 'cursor-default' : ''
            } ${
              showMarkScheme
                ? 'bg-blue-700 text-white hover:brightness-95 active:brightness-90'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            Mark Scheme
          </button>
        </div>

      </div>

      <SharedPillProvider>
      <motion.div
        layout
        className={`mx-auto grid w-full gap-4 ${
          showMarkScheme
            ? 'max-w-5xl grid-cols-1 lg:grid-cols-2'
            : 'max-w-3xl grid-cols-1'
        }`}
        transition={{ layout: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } }}
      >
        <motion.div
          layout
          className={`${viewerHeight} min-w-0 overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950`}
          transition={{ layout: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } }}
        >
          <UniversalDocumentViewer
            mode="inline"
            surface="light"
            pillGroupId="question"
            pdfUrl="/home-demos/past-paper-question.pdf"
            fileName="Question 3"
          />
        </motion.div>

        <AnimatePresence mode="popLayout">
          {showMarkScheme && (
            <motion.div
              key="markscheme-viewer"
              layout
              initial={{ opacity: 0, x: 36, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 36, scale: 0.98 }}
              transition={{
                duration: 0.4,
                ease: [0.22, 1, 0.36, 1],
                layout: { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
              }}
              className={`${viewerHeight} min-w-0 overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950`}
            >
              <UniversalDocumentViewer
                mode="inline"
                surface="light"
                pillGroupId="markScheme"
                pdfUrl="/home-demos/past-paper-markscheme.pdf"
                fileName="Question 3 mark scheme"
              />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      </SharedPillProvider>
    </div>
  );
};

export default HomePastPaperDemo;
