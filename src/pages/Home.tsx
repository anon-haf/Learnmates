import React, { Suspense, lazy, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import Seo from '../components/Seo';
import {
  ArrowRight,
  Bookmark,
  CheckCircle,
  Compass,
  Download,
  Flame,
  MessageSquare,
  Pencil,
  Ruler,
  Sparkles,
  SplitSquareHorizontal,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useReducedMotion } from '../context/ReducedMotionContext';
import { fetchProfile, getProfileUpdateIssues } from '../utils/profileSync';
import { Button } from '@/components/ui';
import NibrasIcon from '../assets/logos/nibras.svg?react';

const HomeScrollFeature = lazy(() => import('../components/HomeScrollFeature'));
const HomeReferenceShelf = lazy(() => import('../components/HomeReferenceShelf'));
const HomeResourceMarquee = lazy(() => import('../components/HomeResourceMarquee'));

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// Annotation palette mirrors the reader toolbar: black, red, blue, green.
const ANNOTATION_COLORS = ['#111827', '#ff4d4f', '#3b9dff', '#38d66b'];

const FEATURE_CHIPS = [
  'CAIE / CIE & Edexcel',
  'Topicwise & topical questions',
  'Past papers & mark schemes',
  'Notes & data sheets',
  'Annotate on the page',
  'Nibras AI help',
];

// Soft tinted card system. Every box keeps a solid, saturated accent so it
// reads clearly against the page background without any gradients.
const TINT = {
  blue: {
    card: 'border-blue-200 bg-blue-50 dark:border-blue-900/70 dark:bg-blue-950/30',
    divider: 'border-blue-200 dark:border-blue-900/70',
    icon: 'bg-blue-600 text-white',
    link: 'text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200',
  },
  amber: {
    card: 'border-amber-200 bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/30',
    divider: 'border-amber-200 dark:border-amber-900/70',
    icon: 'bg-amber-500 text-white',
    link: 'text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200',
  },
  emerald: {
    card: 'border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/30',
    divider: 'border-emerald-200 dark:border-emerald-900/70',
    icon: 'bg-emerald-600 text-white',
    link: 'text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200',
  },
  violet: {
    card: 'border-violet-200 bg-violet-50 dark:border-violet-900/70 dark:bg-violet-950/30',
    divider: 'border-violet-200 dark:border-violet-900/70',
    icon: 'bg-violet-600 text-white',
    link: 'text-violet-700 hover:text-violet-900 dark:text-violet-300 dark:hover:text-violet-200',
  },
} as const;

type TintName = keyof typeof TINT;

// Short, real worked examples so the Nibras panel shows the kind of reasoning
// it actually gives, not a marketing screenshot.
const NIBRAS_SAMPLES = [
  {
    label: 'Physics',
    question: 'Why does a skydiver stop speeding up?',
    answer:
      'Air resistance grows the faster they fall. Once it balances their weight there is no resultant force, so the acceleration stops and they fall at a steady terminal velocity.',
  },
  {
    label: 'Chemistry',
    question: 'Why is magnesium harder to ionise than aluminium?',
    answer:
      "Magnesium loses a 3s electron from a filled sub-shell, which sits slightly lower in energy than aluminium's lone 3p electron. Lower energy means more energy is needed to remove it.",
  },
];

const GridPattern: React.FC<{ className?: string }> = ({ className }) => {
  const patternId = `lm-home-grid-${React.useId().replace(/:/g, '')}`;

  return (
    <svg
      aria-hidden="true"
      className={
        className ??
        'pointer-events-none absolute inset-0 z-0 h-full w-full text-slate-400/25 dark:text-slate-600/25'
      }
    >
      <defs>
        <pattern id={patternId} width="44" height="44" patternUnits="userSpaceOnUse">
          <path d="M44 0H0v44" fill="none" stroke="currentColor" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
};

/**
 * Reveal each section once as it enters view, without tying its position or
 * opacity to the scroll position.
 */
interface ScrollCrossfadeProps {
  children: React.ReactNode;
  className?: string;
  'aria-labelledby'?: string;
}

const ScrollCrossfade: React.FC<ScrollCrossfadeProps> = ({ children, className, ...rest }) => {
  const { isReducedMotion } = useReducedMotion();

  return (
    <motion.section
      initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{ duration: isReducedMotion ? 0 : 0.45, ease: EASE }}
      className={className}
      {...rest}
    >
      {children}
    </motion.section>
  );
};

const HeroVisual: React.FC = () => {
  const { isReducedMotion } = useReducedMotion();

  return (
    <div className="relative mx-auto w-full max-w-md">
      <motion.div
        initial={isReducedMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: EASE }}
        className="relative rounded-2xl border-2 border-blue-200 bg-white p-2 shadow-2xl shadow-blue-900/10 dark:border-slate-700 dark:bg-slate-900 dark:shadow-black/40"
      >
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700">
          <img
            src="/home-demos/past-paper-1.png"
            alt="Cambridge CAIE and Edexcel IGCSE & A Level past paper question open with mark scheme in the Learnmates reader"
            width={768}
            height={916}
            className="block h-auto w-full"
            loading="eager"
          />
        </div>

        {/* Annotation toolbar sitting over the page edge. */}
        <div className="absolute -left-3 bottom-8 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 shadow-lg">
          <Pencil className="h-3.5 w-3.5 text-slate-500" />
          {ANNOTATION_COLORS.map((color) => (
            <span
              key={color}
              className="h-3.5 w-3.5 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: color }}
            />
          ))}
        </div>

        {/* Mark scheme ready badge. */}
        <motion.div
          initial={isReducedMotion ? false : { opacity: 0, y: -8 }}
          animate={isReducedMotion ? { opacity: 1 } : { opacity: 1, y: [0, -5, 0] }}
          transition={
            isReducedMotion
              ? { duration: 0 }
              : { y: { duration: 4, repeat: Infinity, ease: 'easeInOut' }, opacity: { duration: 0.5, delay: 0.4 } }
          }
          className="absolute -right-3 top-8 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-lg"
        >
          <CheckCircle className="h-3.5 w-3.5 text-green-600" />
          Mark scheme
        </motion.div>
      </motion.div>
    </div>
  );
};

interface ToolkitCardProps {
  icon: React.ReactNode;
  title: string;
  body: string;
  visual: React.ReactNode;
  tint: TintName;
}

const ToolkitCard: React.FC<ToolkitCardProps> = ({ icon, title, body, visual, tint }) => {
  const { isReducedMotion } = useReducedMotion();
  const t = TINT[tint];

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 20 },
        show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
      }}
      whileHover={isReducedMotion ? undefined : { y: -4 }}
      transition={{ type: 'spring', stiffness: 300, damping: 24 }}
      className={`flex flex-col overflow-hidden rounded-2xl border-2 ${t.card}`}
    >
      <div
        className={`flex min-h-[7rem] items-center justify-center border-b-2 bg-white/60 p-5 dark:bg-white/5 ${t.divider}`}
      >
        {visual}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2.5">
          <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${t.icon}`}>
            {icon}
          </span>
          <h3 className="font-bold text-slate-900 dark:text-slate-50">{title}</h3>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{body}</p>
      </div>
    </motion.div>
  );
};

/** Interactive Nibras panel: pick a subject to see a real worked exchange. */
const NibrasSamples: React.FC = () => {
  const { isReducedMotion } = useReducedMotion();
  const [active, setActive] = useState(0);
  const sample = NIBRAS_SAMPLES[active];

  return (
    <div className="rounded-2xl border-2 border-violet-200 bg-white p-5 shadow-sm dark:border-violet-900/70 dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="relative grid h-9 w-9 place-items-center">
            <span aria-hidden="true" className="lm-home-ring absolute inset-0 rounded-full border-2 border-violet-400" />
            <NibrasIcon className="h-7 w-7" aria-hidden="true" />
          </span>
          <span className="text-sm font-bold text-slate-900 dark:text-slate-50">Nibras</span>
        </div>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          Ready
        </span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Nibras example subjects">
        {NIBRAS_SAMPLES.map((item, index) => {
          const selected = index === active;
          return (
            <button
              key={item.label}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActive(index)}
              className={`rounded-full border-2 px-3 py-1 text-xs font-semibold transition-colors ${
                selected
                  ? 'border-violet-600 bg-violet-600 text-white'
                  : 'border-violet-200 bg-violet-50 text-violet-800 hover:border-violet-400 dark:border-violet-900/70 dark:bg-violet-950/40 dark:text-violet-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="mt-4 space-y-3">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`q-${active}`}
            initial={isReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={isReducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: isReducedMotion ? 0 : 0.2 }}
            className="flex justify-end"
          >
            <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-blue-600 px-3.5 py-2 text-sm font-medium text-white">
              {sample.question}
            </p>
          </motion.div>
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`a-${active}`}
            initial={isReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={isReducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: isReducedMotion ? 0 : 0.2, delay: isReducedMotion ? 0 : 0.06 }}
            className="flex justify-start"
          >
            <p className="max-w-[90%] rounded-2xl rounded-bl-sm border-2 border-violet-200 bg-violet-50 px-3.5 py-2 text-sm leading-relaxed text-slate-700 dark:border-violet-900/70 dark:bg-violet-950/40 dark:text-slate-200">
              {sample.answer}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};

const Home: React.FC = () => {
  const { user: authUser, loading: authLoading } = useAuth();
  const { isReducedMotion } = useReducedMotion();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (authLoading || !authUser) return;

    const redirectIfComplete = async () => {
      const profile = await fetchProfile(authUser.id);
      if (profile?.profile_complete) {
        if (getProfileUpdateIssues(profile).length > 0) {
          navigate('/dashboard/profile', { replace: true });
        } else {
          navigate('/dashboard', { replace: true });
        }
      } else {
        navigate('/login', { replace: true });
      }
    };

    redirectIfComplete();
  }, [authUser, authLoading, navigate]);

  if (authUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900">
        <div className="text-center">
          <div className="mx-auto mb-4 h-16 w-16 animate-pulse rounded-full bg-blue-600" />
          <p className="text-slate-600 dark:text-slate-400">Loading...</p>
        </div>
      </div>
    );
  }

  const progressFeatures = [
    {
      icon: <CheckCircle className="h-5 w-5" />,
      title: 'Topic progress',
      description: "See which topics you've covered and which ones are still open.",
      tint: 'emerald' as TintName,
    },
    {
      icon: <Flame className="h-5 w-5" />,
      title: 'Study streaks',
      description: 'A short session a day is enough to keep the habit going.',
      tint: 'amber' as TintName,
    },
    {
      icon: <Bookmark className="h-5 w-5" />,
      title: 'Saved questions',
      description: 'Keep the questions you want to revisit close to hand.',
      tint: 'blue' as TintName,
    },
  ];

  return (
    <div className="lm-home-font relative flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <div className="relative z-10 flex min-h-screen flex-col">
        <Seo
          title="Learnmates | Free IGCSE & A Level Past Papers, Topicals & Notes (CAIE, CIE, Edexcel)"
          description="Free Cambridge (CAIE / CIE) and Pearson Edexcel IGCSE, A Level, AS & A2, and IAL past papers, mark schemes, topical & topicwise questions, revision notes, data sheets, and Nibras AI tutor. Annotate papers directly in your browser."
          keywords="Learnmates, CAIE, CIE, Cambridge, Cambridge International, Edexcel, Pearson Edexcel, IGCSE, A Level, A-Level, AS Level, A2, IAL, past papers, pastpapers, mark schemes, marking schemes, topicals, topical questions, topicwise, topic-wise, classified questions, revision notes, formula sheets, data sheets, PDF, Physics, Chemistry, Biology, Mathematics, Maths, Pure Mathematics, free, Nibras AI"
          path="/"
          jsonLd={{
            '@context': 'https://schema.org',
            '@type': 'WebApplication',
            name: 'Learnmates',
            url: 'https://www.learnmates.org/',
            applicationCategory: 'EducationalApplication',
            operatingSystem: 'Web',
            offers: {
              '@type': 'Offer',
              price: '0',
              priceCurrency: 'USD',
            },
            description:
              'Free Cambridge (CAIE / CIE) and Pearson Edexcel IGCSE & A Level past papers, mark schemes, topical and topicwise question generator, revision notes, PDF annotation reader, and Nibras AI tutor.',
            educationalLevel: ['IGCSE', 'AS Level', 'A2 Level', 'A Level', 'IAL'],
            about: [
              'Cambridge IGCSE (CAIE / CIE)',
              'Cambridge International A Level (CAIE / CIE)',
              'Pearson Edexcel IGCSE',
              'Pearson Edexcel International A Level (IAL)',
              'Past papers and mark schemes',
              'Topical and topicwise classified questions',
            ],
          }}
        />

        {/* ---------------------------------------------------------------- */}
        {/* Hero                                                              */}
        {/* ---------------------------------------------------------------- */}
        <section className="relative overflow-hidden border-b border-blue-100 bg-blue-50 text-slate-900 dark:border-transparent dark:bg-slate-950 dark:text-white">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 z-10 h-1 bg-blue-600" />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px bg-gradient-to-r from-transparent via-blue-500/70 to-transparent"
          />
          <div className="relative z-10 mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
            <motion.div
              initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE }}
            >
              <div className="mb-5 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.22em] text-blue-700 dark:text-blue-300">
                <span aria-hidden="true" className="h-px w-10 bg-blue-600 dark:bg-blue-400" />
                Cambridge (CAIE / CIE) &amp; Edexcel · IGCSE &amp; A Level
              </div>
              <h1 className="text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
                Practise the real papers.
                <br className="hidden sm:block" /> Understand every mark.
              </h1>

              <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-700 dark:text-slate-300">
                Free IGCSE, AS, A2 &amp; IAL past papers with mark schemes, topical &amp; topicwise
                classified questions, revision notes, and data sheets for Cambridge (CAIE / CIE) and
                Pearson Edexcel. Annotate pages with real tools and ask Nibras whenever a question
                stops making sense.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button
                  size="lg"
                  asChild
                  className="bg-white text-slate-900 hover:bg-slate-100"
                >
                  <Link to="/topicals" className="flex items-center justify-center gap-2">
                    Start practising
                    <ArrowRight className="h-5 w-5" />
                  </Link>
                </Button>
                <Button
                  size="lg"
                  asChild
                  variant="ghost"
                  className="border-2 border-slate-300 text-slate-700 hover:bg-blue-100 dark:border-slate-600 dark:text-white dark:hover:bg-slate-800"
                >
                  <Link to="/login">Sign in to save progress</Link>
                </Button>
              </div>

              <ul className="mt-8 flex flex-wrap gap-x-3 gap-y-2 text-sm font-medium text-slate-700 dark:text-slate-300">
                {FEATURE_CHIPS.map((chip) => (
                  <li
                    key={chip}
                    className="rounded-full border border-slate-300 bg-white/70 px-3 py-1 dark:border-slate-700 dark:bg-slate-800/40"
                  >
                    {chip}
                  </li>
                ))}
              </ul>
            </motion.div>

            <HeroVisual />
          </div>
        </div>
      </section>

      <div className="flex-1">
        <div className="relative flex-1">
          <GridPattern />
          <div className="relative z-10 mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          {/* Scroll-jacked feature: MCQ, then past-paper demo */}
          <Suspense fallback={<div className="h-[420px] rounded-2xl bg-slate-100/60 dark:bg-slate-800/40 animate-pulse" />}>
            <HomeScrollFeature />
          </Suspense>

          {/* Toolkit */}
          <ScrollCrossfade
            className="mt-16 border-t border-slate-200 pt-16 dark:border-slate-700 sm:mt-20 sm:pt-20"
            aria-labelledby="toolkit-heading"
          >
            <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              Inside the reader
            </p>
            <h2 id="toolkit-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
              It works like the real thing.
            </h2>
            <p className="mt-3 max-w-2xl text-slate-600 dark:text-slate-300">
              Papers do not open in a plain frame here. They open in a reader built around how you
              actually revise.
            </p>

            <motion.div
              variants={{ hidden: {}, show: { transition: { staggerChildren: 0.08 } } }}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.15 }}
              className="mt-8 grid gap-5 sm:grid-cols-2"
            >
              <ToolkitCard
                tint="blue"
                icon={<Pencil className="h-5 w-5" />}
                title="Write straight on the paper"
                body="Pen, highlighter, shapes and an eraser in the colours you already use. Your marks sit on top of the page, never on the original."
                visual={
                  <div className="w-full max-w-[13rem]">
                    <div className="flex items-center gap-1.5">
                      {ANNOTATION_COLORS.map((color) => (
                        <span
                          key={color}
                          className="h-4 w-4 rounded-full ring-1 ring-black/10"
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                    <svg viewBox="0 0 200 26" className="mt-2 h-auto w-full" aria-hidden="true">
                      <path
                        d="M6 18 C 56 4, 122 24, 194 8"
                        fill="none"
                        stroke="#3b9dff"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                }
              />

              <ToolkitCard
                tint="amber"
                icon={<Ruler className="h-5 w-5" />}
                title="Measure at true scale"
                body="A ruler, protractor and compass that stay true to the page. One centimetre on screen is one centimetre on the paper, at any zoom."
                visual={
                  <svg viewBox="0 0 220 44" className="h-auto w-full max-w-[13rem]" aria-hidden="true">
                    <rect x="6" y="10" width="208" height="26" rx="5" fill="#f8fafc" stroke="#cbd5e1" />
                    {Array.from({ length: 11 }).map((_, i) => {
                      const x = 16 + i * 18.8;
                      const tall = i % 2 === 0;
                      return (
                        <line
                          key={i}
                          x1={x}
                          y1="10"
                          x2={x}
                          y2={tall ? 25 : 18}
                          stroke="#94a3b8"
                          strokeWidth="1.5"
                        />
                      );
                    })}
                    <text x="196" y="33" fontSize="9" fill="#64748b" textAnchor="middle">
                      cm
                    </text>
                  </svg>
                }
              />

              <ToolkitCard
                tint="violet"
                icon={<SplitSquareHorizontal className="h-5 w-5" />}
                title="Question beside the answer"
                body="Open a paper and its mark scheme side by side, then mark both at once with one shared set of tools."
                visual={
                  <div className="flex w-full items-stretch gap-2">
                    <div className="flex-1 rounded-md border border-slate-300 bg-white p-2">
                      <div className="mb-1.5 h-1.5 w-2/3 rounded bg-slate-300" />
                      <div className="mb-1.5 h-1.5 w-full rounded bg-slate-200" />
                      <div className="h-1.5 w-4/5 rounded bg-slate-200" />
                    </div>
                    <ArrowRight className="h-4 w-4 flex-shrink-0 self-center text-slate-400" />
                    <div className="flex-1 rounded-md border border-violet-300 bg-violet-50 p-2">
                      <div className="mb-1.5 h-1.5 w-1/2 rounded bg-violet-300" />
                      <div className="mb-1.5 h-1.5 w-full rounded bg-violet-200" />
                      <div className="h-1.5 w-3/5 rounded bg-violet-200" />
                    </div>
                  </div>
                }
              />

              <ToolkitCard
                tint="emerald"
                icon={<Download className="h-5 w-5" />}
                title="Turn bookmarks into a worksheet"
                body="Save the questions you keep getting wrong, then export them as one clean PDF with the questions first and the mark schemes after."
                visual={
                  <div className="relative h-16 w-full max-w-[10rem]">
                    <div className="absolute left-4 top-0 h-12 w-16 rounded-md border border-slate-300 bg-white" />
                    <div className="absolute left-8 top-2 h-12 w-16 rounded-md border border-slate-300 bg-white" />
                    <div className="absolute left-12 top-4 grid h-12 w-16 place-items-center rounded-md border border-emerald-300 bg-emerald-50">
                      <Download className="h-4 w-4 text-emerald-600" />
                    </div>
                  </div>
                }
              />
            </motion.div>

            <div className="mt-6 flex items-center gap-2 text-sm font-medium text-slate-500 dark:text-slate-400">
              <Compass className="h-4 w-4" />
              Each instrument is something you can pick up and use, not a picture of one.
            </div>
          </ScrollCrossfade>

          {/* Reference shelf */}
          <ScrollCrossfade
            className="mt-16 border-t border-slate-200 pt-16 dark:border-slate-700 sm:mt-20 sm:pt-20"
            aria-labelledby="reference-heading"
          >
            <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              The reference shelf
            </p>
            <h2 id="reference-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
              The sheets you always reach for.
            </h2>
            <p className="mt-3 max-w-2xl text-slate-600 dark:text-slate-300">
              The periodic table, formula and data sheets sit right beside your work, so you are not
              switching tabs to find them.
            </p>
            <Suspense fallback={<div className="mt-8 h-48 rounded-2xl bg-slate-100/60 dark:bg-slate-800/40 animate-pulse" />}>
              <HomeReferenceShelf />
            </Suspense>
          </ScrollCrossfade>

          {/* Resource marquee */}
          <ScrollCrossfade
            className="mt-16 border-t border-slate-200 pt-16 dark:border-slate-700 sm:mt-20 sm:pt-20"
            aria-labelledby="library-heading"
          >
            <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              The library
            </p>
            <h2 id="library-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
              The whole library, shelf after shelf.
            </h2>
            <p className="mt-3 max-w-2xl text-slate-600 dark:text-slate-300">
              Definitions, data sheets, formula booklets and chapter notes from across IGCSE and
              A Level. Hover to pause a shelf and read a cover.
            </p>
            <div className="mt-8">
              <Suspense fallback={<div className="h-44 rounded-2xl bg-slate-100/60 dark:bg-slate-800/40 animate-pulse" />}>
                <HomeResourceMarquee />
              </Suspense>
            </div>
          </ScrollCrossfade>

          {/* Nibras */}
          <ScrollCrossfade
            className="mt-16 border-t border-slate-200 pt-16 dark:border-slate-700 sm:mt-20 sm:pt-20"
            aria-labelledby="nibras-heading"
          >
            <div className="grid items-center gap-10 rounded-3xl border-2 border-violet-300 bg-violet-50 p-8 shadow-lg shadow-violet-900/5 dark:border-violet-900/70 dark:bg-violet-950/30 lg:grid-cols-[1fr_minmax(0,26rem)] lg:gap-12 lg:p-12">
              <div>
                <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                  <Sparkles className="h-4 w-4" />
                  Nibras
                </p>
                <h2 id="nibras-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
                  Stuck halfway through a question?
                </h2>
                <p className="mt-4 max-w-xl leading-relaxed text-slate-700 dark:text-slate-300">
                  Nibras reads the question you are on and works through it with you, the reasoning
                  rather than just the answer. A free daily allowance comes with your account.
                </p>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                  <Button
                    size="lg"
                    asChild
                    className="bg-violet-600 text-white hover:bg-violet-700"
                  >
                    <Link to="/nibras" className="flex items-center justify-center gap-2">
                      <MessageSquare className="h-5 w-5" />
                      Ask Nibras
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="lm-home-float">
                <NibrasSamples />
              </div>
            </div>
          </ScrollCrossfade>

          {/* Progress */}
          <ScrollCrossfade
            className="mt-16 sm:mt-20"
            aria-labelledby="learning-path-heading"
          >
            <div className="rounded-3xl border-2 border-emerald-300 bg-emerald-50 p-8 shadow-lg shadow-emerald-900/5 dark:border-emerald-900/70 dark:bg-emerald-950/30 lg:p-12">
              <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    Your progress
                  </p>
                  <h2 id="learning-path-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
                    Pick up exactly where you left off.
                  </h2>
                  <p className="mt-4 leading-relaxed text-slate-700 dark:text-slate-300">
                    Topics you have finished, your current streak and the questions you saved are
                    kept in one place, so starting again takes no effort at all.
                  </p>
                  <Button size="lg" asChild className="mt-6 bg-emerald-600 text-white hover:bg-emerald-700">
                    <Link to="/login" className="flex items-center justify-center gap-2">
                      Create your free account
                      <ArrowRight className="h-5 w-5" />
                    </Link>
                  </Button>
                </div>

                <div className="grid gap-3">
                  {progressFeatures.map((feature) => {
                    const t = TINT[feature.tint];
                    return (
                      <motion.div
                        key={feature.title}
                        initial={isReducedMotion ? false : { opacity: 0, x: 12 }}
                        whileInView={{ opacity: 1, x: 0 }}
                        viewport={{ once: true }}
                        transition={{ duration: isReducedMotion ? 0 : 0.3 }}
                        whileHover={isReducedMotion ? undefined : { x: 4 }}
                        className={`flex items-start gap-4 rounded-2xl border-2 bg-white/70 p-4 dark:bg-slate-900/50 ${t.divider}`}
                      >
                        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${t.icon}`}>
                          {feature.icon}
                        </span>
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-slate-50">{feature.title}</h3>
                          <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                            {feature.description}
                          </p>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </div>
          </ScrollCrossfade>

        </div>
      </div>
      </div>
      </div>
    </div>
  );
};

export default Home;
