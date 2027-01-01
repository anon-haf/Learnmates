import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  motion,
  useInView,
  useMotionValueEvent,
  useScroll,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { useReducedMotion } from '../context/ReducedMotionContext';
import HomeTopicalDemo from './HomeTopicalDemo';

// Brings in pdf.js and its worker, so wait until the reader gets near it.
const HomePastPaperDemo = lazy(() => import('./HomePastPaperDemo'));

const PaperDemoPlaceholder: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div
    aria-hidden="true"
    className={`mx-auto mt-7 w-full max-w-3xl rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 ${
      compact ? 'h-[min(58vh,600px)]' : 'h-[620px]'
    }`}
  />
);

type McqOption = 'A' | 'B' | 'C' | 'D';

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// Above this width and height the pinned, scroll-driven sequence is used. Narrow
// or short viewports (and reduced-motion users) get the plain stacked sections.
const PINNED_QUERY = '(min-width: 1024px) and (min-height: 700px)';

// MCQ auto-play stages, mapped from the scene's scroll progress.
const mcqStageFor = (progress: number): number => (progress < 0.2 ? 0 : progress < 0.5 ? 1 : 2);
const MCQ_OPTION_BY_STAGE: (McqOption | null)[] = [null, 'D', 'B'];

// Timing across the pinned sequence's scroll progress (0 -> 1): the MCQ plays
// over the first half, then dissolves in place into the past-paper scene, whose
// mark scheme slides open near the end.
const MCQ_STAGE_END = 0.5;
const PAPER_MARKS_REVEAL = 0.78;
// The past-paper scene turns interactive (its viewer becomes annotatable) once
// the cross-fade from the MCQ has finished and it owns the pinned viewport.
const PAPER_INTERACTIVE = 0.6;
// Start loading the past-paper viewer well before it fades in at 0.56.
const PAPER_LOAD = 0.05;

const useMediaQuery = (query: string): boolean => {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
};

const SectionIntro: React.FC<{ eyebrow: string; title: string; headingId: string }> = ({
  eyebrow,
  title,
  headingId,
}) => (
  <>
    <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
      {eyebrow}
    </p>
    <h2 id={headingId} className="mt-2 text-3xl font-bold sm:text-4xl">
      {title}
    </h2>
  </>
);

/**
 * A tall scroll container whose content pins below the site header. The render
 * prop receives the scene's scroll progress (0 -> 1) so the child can play an
 * animation as the reader scrolls, before normal scrolling resumes afterwards.
 */
const PinnedScene: React.FC<{
  height: string;
  children: (progress: MotionValue<number>) => React.ReactNode;
}> = ({ height, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const hintOpacity = useTransform(scrollYProgress, [0, 0.08], [1, 0]);

  return (
    <div ref={ref} className="relative" style={{ height }}>
      <div className="sticky top-16 h-[calc(100vh-4rem)] overflow-hidden">
        <div className="relative h-full w-full">
          {children(scrollYProgress)}
          <motion.div
            aria-hidden="true"
            style={{ opacity: hintOpacity }}
            className="pointer-events-none absolute bottom-6 left-1/2 hidden -translate-x-1/2 items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400 lg:flex"
          >
            Scroll
            <ChevronDown className="h-3.5 w-3.5 animate-bounce" />
          </motion.div>
        </div>
      </div>
    </div>
  );
};

const PinnedSequence: React.FC<{ progress: MotionValue<number> }> = ({ progress }) => {
  const [stage, setStage] = useState(0);
  const [showMarkScheme, setShowMarkScheme] = useState(false);
  const [paperInteractive, setPaperInteractive] = useState(false);
  const [paperLoaded, setPaperLoaded] = useState(false);

  useMotionValueEvent(progress, 'change', (value) => {
    const nextStage = mcqStageFor(Math.min(1, value / MCQ_STAGE_END));
    setStage((prev) => (prev === nextStage ? prev : nextStage));

    const nextMarkScheme = value >= PAPER_MARKS_REVEAL;
    setShowMarkScheme((prev) => (prev === nextMarkScheme ? prev : nextMarkScheme));

    const nextPaperInteractive = value >= PAPER_INTERACTIVE;
    setPaperInteractive((prev) => (prev === nextPaperInteractive ? prev : nextPaperInteractive));
    if (value >= PAPER_LOAD) setPaperLoaded(true);
  });

  useEffect(() => {
    const value = progress.get();
    setStage(mcqStageFor(Math.min(1, value / MCQ_STAGE_END)));
    setShowMarkScheme(value >= PAPER_MARKS_REVEAL);
    setPaperInteractive(value >= PAPER_INTERACTIVE);
    if (value >= PAPER_LOAD) setPaperLoaded(true);
  }, [progress]);

  // The MCQ plays first, then dissolves in place so the past-paper scene takes
  // over. The reader never scrolls down to a separate section for it.
  const mcqOpacity = useTransform(progress, [0.5, 0.58], [1, 0]);
  const mcqY = useTransform(progress, [0.5, 0.58], [0, -28]);
  const paperOpacity = useTransform(progress, [0.56, 0.64], [0, 1]);
  const paperY = useTransform(progress, [0.56, 0.64], [28, 0]);

  return (
    <>
      <motion.div
        style={{ opacity: mcqOpacity, y: mcqY }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="mx-auto w-full max-w-6xl">
          <SectionIntro
            eyebrow="Try a topical question"
            title="Pick an answer, then see the thinking."
            headingId="topical-demo-heading"
          />
          <HomeTopicalDemo autoPlay autoPlayOption={MCQ_OPTION_BY_STAGE[stage]} compact />
        </div>
      </motion.div>

      <motion.div
        style={{ opacity: paperOpacity, y: paperY }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div
          className={`mx-auto w-full max-w-6xl ${
            paperInteractive ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <SectionIntro
            eyebrow="Open a past paper"
            title="The question, then the marking."
            headingId="past-paper-demo-heading"
          />
          {paperLoaded ? (
            <Suspense fallback={<PaperDemoPlaceholder compact />}>
              <HomePastPaperDemo autoPlay autoPlayShowMarkScheme={showMarkScheme} compact />
            </Suspense>
          ) : (
            <PaperDemoPlaceholder compact />
          )}
        </div>
      </motion.div>
    </>
  );
};

const Reveal: React.FC<{ className?: string; children: React.ReactNode }> = ({
  className,
  children,
}) => {
  const { isReducedMotion } = useReducedMotion();

  return (
    <motion.section
      initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{ duration: isReducedMotion ? 0 : 0.45, ease: EASE }}
      className={className}
    >
      {children}
    </motion.section>
  );
};

const PaperDemoWhenNear: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  const isNear = useInView(ref, { once: true, margin: '600px 0px' });

  return (
    <div ref={ref}>
      {isNear ? (
        <Suspense fallback={<PaperDemoPlaceholder />}>
          <HomePastPaperDemo />
        </Suspense>
      ) : (
        <PaperDemoPlaceholder />
      )}
    </div>
  );
};

/** Plain stacked sections used when scroll-jacking is disabled. */
const StaticSections: React.FC = () => (
  <>
    <Reveal>
      <SectionIntro
        eyebrow="Try a topical question"
        title="Pick an answer, then see the thinking."
        headingId="topical-demo-heading"
      />
      <HomeTopicalDemo />
    </Reveal>
    <Reveal className="mt-16 border-t border-slate-200 pt-16 dark:border-slate-700 sm:mt-20 sm:pt-20">
      <SectionIntro
        eyebrow="Open a past paper"
        title="The question, then the marking."
        headingId="past-paper-demo-heading"
      />
      <PaperDemoWhenNear />
    </Reveal>
  </>
);

/**
 * Home-page feature block. On large, tall, motion-friendly viewports the MCQ and
 * past-paper demos are pinned and auto-played as the reader scrolls; scrolling
 * behaves normally before and after the sequence. Everywhere else (and when the
 * reader prefers reduced motion) the sections render as plain stacked content.
 */
const HomeScrollFeature: React.FC = () => {
  const isPinnedViewport = useMediaQuery(PINNED_QUERY);
  const { isReducedMotion } = useReducedMotion();

  if (!isPinnedViewport || isReducedMotion) {
    return <StaticSections />;
  }

  return (
    <PinnedScene height="340vh">{(progress) => <PinnedSequence progress={progress} />}</PinnedScene>
  );
};

export default HomeScrollFeature;
