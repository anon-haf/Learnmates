import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  CheckCircle,
  ChevronRight,
  Flame,
  FileText,
  MessageSquare,
  Play,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useReducedMotion } from '../context/ReducedMotionContext';
import { fetchProfile } from '../utils/profileSync';
import { Button } from '@/components/ui';

const featureShowcase = [
  {
    icon: <BookOpen className="h-5 w-5" />,
    title: 'Topical questions',
    description:
      'Pick one topic and practise the exact bit you are working on.',
    previewLabel: 'IGCSE CHEMISTRY / RATES OF REACTION',
    previewTitle: 'Why do reactions speed up when it gets warmer?',
    previewText: 'A focused question from your topic practice.',
    previewItems: ['Question 04', 'Mark scheme ready to check'],
    linkLabel: 'Try topical questions',
    href: '/topicals',
  },
  {
    icon: <FileText className="h-5 w-5" />,
    title: 'Past papers',
    description:
      'Get used to the real thing with questions from past exams.',
    previewLabel: 'CAMBRIDGE IGCSE / CHEMISTRY',
    previewTitle: 'Paper 4 · May/June 2024',
    previewText: 'Jump into a question, then check your answer against the mark scheme.',
    previewItems: ['Question 06 · 4 marks', 'Question 07 · 6 marks'],
    linkLabel: 'Browse past papers',
    href: '/pastpapers',
  },
  {
    icon: <Play className="h-5 w-5" />,
    title: 'Notes & videos',
    description:
      'Find notes, videos, and other resources together on topic pages.',
    previewLabel: 'A-LEVEL BIOLOGY / CELL STRUCTURE',
    previewTitle: 'Get the big picture first.',
    previewText: 'Pick the way you like to learn, then dive into the details.',
    previewItems: ['Revision notes', 'Video lesson · 8 min'],
    linkLabel: 'Explore topic resources',
    href: '/curriculum',
  },
  {
    icon: <CheckCircle className="h-5 w-5" />,
    title: 'Quick quizzes',
    description:
      'Give yourself a quick check and find out what has stuck.',
    previewLabel: 'QUICK CHECK / ENERGY CHANGES',
    previewTitle: 'Which change releases energy?',
    previewText: 'Pick the process that releases heat.',
    previewItems: ['Choose an answer', 'Check it when you are ready'],
    linkLabel: 'Try a quiz',
    href: '/curriculum',
  },
  {
    icon: <MessageSquare className="h-5 w-5" />,
    title: 'Ask Nibras',
    description:
      'Get another explanation when a tricky idea just is not clicking.',
    previewLabel: 'NIBRAS / YOUR STUDY HELPER',
    previewTitle: 'Can you explain activation energy?',
    previewText: 'More particles have enough energy to react, so successful collisions happen more often.',
    previewItems: ['Ask about a topic', 'Get a clear explanation'],
    linkLabel: 'Ask Nibras',
    href: '/nibras',
  },
  {
    icon: <Bookmark className="h-5 w-5" />,
    title: 'Saved questions',
    description:
      'Keep the questions you want to come back to, all in one spot.',
    previewLabel: 'YOUR SAVED QUESTIONS',
    previewTitle: 'For another day (or another try)',
    previewText: 'Questions you bookmark are easy to find again from your home page.',
    previewItems: ['Rates of reaction · Question 04', 'Cell structure · Question 02'],
    linkLabel: 'Find questions to save',
    href: '/topicals',
  },
];

const Home: React.FC = () => {
  const { user: authUser, loading: authLoading } = useAuth();
  const { isReducedMotion } = useReducedMotion();
  const navigate = useNavigate();
  const [showDemoResult, setShowDemoResult] = useState(false);
  const [activeFeatureIndex, setActiveFeatureIndex] = useState(0);
  const [pauseShowcase, setPauseShowcase] = useState(false);
  const activeFeature = featureShowcase[activeFeatureIndex];

  useEffect(() => {
    if (authLoading || !authUser) return;

    const redirectIfComplete = async () => {
      const profile = await fetchProfile(authUser.id);
      if (profile?.username && profile?.profile_complete) {
        navigate('/dashboard', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    };

    redirectIfComplete();
  }, [authUser, authLoading, navigate]);

  useEffect(() => {
    const hasTimedDemo = ['Ask Nibras', 'Quick quizzes'].includes(activeFeature.title);
    if (isReducedMotion || !hasTimedDemo) {
      setShowDemoResult(true);
      return;
    }

    setShowDemoResult(false);
    let answerTimer = window.setTimeout(() => setShowDemoResult(true), 1600);
    const cycleTimer = window.setInterval(() => {
      setShowDemoResult(false);
      answerTimer = window.setTimeout(() => setShowDemoResult(true), 1600);
    }, 6500);

    return () => {
      window.clearTimeout(answerTimer);
      window.clearInterval(cycleTimer);
    };
  }, [activeFeature.title, isReducedMotion]);

  useEffect(() => {
    if (isReducedMotion || pauseShowcase) return;

    const featureTimer = window.setInterval(() => {
      setActiveFeatureIndex((index) => (index + 1) % featureShowcase.length);
    }, 6500);

    return () => window.clearInterval(featureTimer);
  }, [isReducedMotion, pauseShowcase]);

  if (authLoading || authUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <div className="text-center">
          <div className="w-16 h-16 bg-primary-600 rounded-full animate-pulse mx-auto mb-4" />
          <p className="text-gray-600 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <Helmet>
        <title>Learnmates | Free IGCSE and A-Level Learning Resources</title>
        <meta
          name="description"
          content="Learnmates provides free, curriculum-aligned IGCSE and A-Level resources, quizzes, videos, and study tools."
        />
        <meta name="keywords" content="Learnmates, IGCSE, A-Level, education, learning resources" />
      </Helmet>

      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45 }}
        className="bg-blue-700 dark:bg-slate-950 text-white"
      >
        <div className="mx-auto max-w-5xl px-4 py-20 text-center sm:px-6 sm:py-28 lg:px-8">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-blue-100">
              IGCSE + A-Level revision, without the tab chaos
            </p>
            <h1 className="mx-auto mt-5 max-w-4xl text-4xl font-extrabold tracking-tight sm:text-6xl">
              Turn “I don&apos;t get it” into “I&apos;ve got this.”
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-blue-50 sm:text-xl">
              Pick a topic, try a few questions, or ask Nibras to explain the
              confusing bit. Your next study session starts here.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Button
                size="lg"
                asChild
                variant="primary"
                className="bg-white text-blue-800 hover:bg-blue-50 dark:bg-white dark:text-blue-900 dark:hover:bg-blue-100"
              >
                <Link to="/topicals" className="flex items-center justify-center gap-2">
                  Pick a topic
                  <ArrowRight className="h-5 w-5" />
                </Link>
              </Button>
              <Button
                size="lg"
                asChild
                variant="outline"
                className="border-white text-white hover:bg-white/10 dark:border-white dark:text-white dark:hover:bg-white/10"
              >
                <Link to="/login" className="flex items-center justify-center">
                  Save my progress
                </Link>
              </Button>
            </div>
            <p className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm font-medium text-blue-100">
              <span>Topical questions</span>
              <span aria-hidden="true">·</span>
              <span>Past papers</span>
              <span aria-hidden="true">·</span>
              <span>Notes &amp; videos</span>
              <span aria-hidden="true">·</span>
              <span>Nibras</span>
            </p>
        </div>
      </motion.section>

      <div className="flex-1">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.45 }}
            aria-labelledby="feature-showcase-heading"
          >
            <div className="max-w-2xl">
              <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                Pick your next move
              </p>
              <h2 id="feature-showcase-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
                Little demos. Lots to try.
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-slate-600 dark:text-slate-300">
                Tap a feature to take a peek. We&apos;ll keep the previews moving,
                or you can explore at your own pace.
              </p>
            </div>

            <div
              className="mt-9 grid gap-8 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,1.3fr)] lg:gap-16"
              onMouseEnter={() => setPauseShowcase(true)}
              onMouseLeave={() => setPauseShowcase(false)}
              onFocusCapture={() => setPauseShowcase(true)}
              onBlurCapture={() => setPauseShowcase(false)}
            >
              <div
                role="group"
                aria-label="Choose a Learnmates feature"
                className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0"
              >
                {featureShowcase.map((feature, index) => (
                  <button
                    key={feature.title}
                    type="button"
                    id={`feature-tab-${index}`}
                    aria-label={`${feature.title}: ${feature.description}`}
                    aria-pressed={activeFeatureIndex === index}
                    onClick={() => setActiveFeatureIndex(index)}
                    className={`flex shrink-0 items-center gap-3 border-b-2 px-3 py-3 text-left transition-colors lg:w-full lg:border-b-0 lg:border-l-2 ${
                      activeFeatureIndex === index
                        ? 'border-blue-700 font-semibold text-blue-800 dark:border-blue-300 dark:text-blue-200'
                        : 'border-transparent text-slate-600 hover:text-blue-700 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    {feature.icon}
                    <span>{feature.title}</span>
                    {activeFeatureIndex === index && (
                      <motion.span
                        layoutId="feature-tab-indicator"
                        className="ml-auto hidden lg:block"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </motion.span>
                    )}
                  </button>
                ))}
              </div>

              <div
                id="feature-preview"
                aria-labelledby={`feature-tab-${activeFeatureIndex}`}
                className="min-h-[340px] border-y border-slate-200 py-7 dark:border-slate-700 sm:py-9"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={activeFeature.title}
                    initial={isReducedMotion ? false : { opacity: 0, x: 18 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={isReducedMotion ? undefined : { opacity: 0, x: -18 }}
                    transition={{ duration: isReducedMotion ? 0 : 0.3 }}
                  >
                    <p className="text-xs font-bold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-300">
                      {activeFeature.previewLabel}
                    </p>
                    <h3 className="mt-4 max-w-2xl text-2xl font-bold sm:text-3xl">
                      {activeFeature.previewTitle}
                    </h3>
                    <p className="mt-3 max-w-2xl leading-relaxed text-slate-600 dark:text-slate-300">
                      {activeFeature.previewText}
                    </p>

                    {activeFeature.title === 'Ask Nibras' ? (
                      <div className="mt-7 space-y-4 border-t border-slate-200 pt-5 dark:border-slate-700">
                        <p className="max-w-lg border-l-2 border-slate-300 pl-4 text-slate-600 dark:border-slate-600 dark:text-slate-300">
                          Why does increasing temperature speed up a reaction?
                        </p>
                        <div className="min-h-12" aria-live="polite">
                          {showDemoResult ? (
                            <motion.p
                              initial={isReducedMotion ? false : { opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              className="max-w-xl border-l-2 border-blue-600 pl-4 leading-relaxed text-slate-800 dark:border-blue-300 dark:text-slate-100"
                            >
                              More particles have enough energy to react, so
                              successful collisions happen more often.
                            </motion.p>
                          ) : (
                            <div className="flex items-center gap-2 pl-4 text-sm text-slate-500 dark:text-slate-400" role="status">
                              <span>Nibras is thinking</span>
                              <span className="inline-flex gap-1" aria-hidden="true">
                                {[0, 1, 2].map((dot) => (
                                  <motion.span
                                    key={dot}
                                    className="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-300"
                                    animate={isReducedMotion ? undefined : { y: [0, -4, 0] }}
                                    transition={{
                                      duration: 0.7,
                                      repeat: Infinity,
                                      delay: dot * 0.12,
                                    }}
                                  />
                                ))}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : activeFeature.title === 'Quick quizzes' ? (
                      <div className="mt-7 border-t border-slate-200 pt-2 dark:border-slate-700">
                        {['Melting ice', 'Burning fuel', 'Boiling water'].map((choice, index) => {
                          const isCorrect = index === 1;
                          const showCorrect = isCorrect && showDemoResult;
                          return (
                            <motion.div
                              key={choice}
                              initial={isReducedMotion ? false : { opacity: 0, x: 10 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ duration: 0.25, delay: index * 0.1 }}
                              className={`flex items-center gap-3 border-b border-slate-200 py-3 text-sm dark:border-slate-700 ${
                                showCorrect
                                  ? 'font-semibold text-green-700 dark:text-green-300'
                                  : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-current text-xs font-bold">
                                {String.fromCharCode(65 + index)}
                              </span>
                              <span>{choice}</span>
                              {showCorrect && (
                                <motion.span
                                  initial={isReducedMotion ? false : { scale: 0 }}
                                  animate={{ scale: 1 }}
                                  className="ml-auto"
                                >
                                  <CheckCircle className="h-5 w-5" />
                                </motion.span>
                              )}
                            </motion.div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="mt-7 border-t border-slate-200 pt-2 dark:border-slate-700">
                        {activeFeature.previewItems.map((item, index) => (
                          <motion.div
                            key={item}
                            initial={isReducedMotion ? false : { opacity: 0, x: 10 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.25, delay: index * 0.1 }}
                            className="flex items-center justify-between gap-4 border-b border-slate-200 py-4 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200"
                          >
                            <span>{item}</span>
                            {index === 0 && (
                              <motion.span
                                initial={isReducedMotion ? false : { scale: 0 }}
                                animate={{ scale: 1 }}
                                transition={{ delay: 0.2, type: 'spring', stiffness: 280 }}
                                className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-600 dark:bg-blue-300"
                                aria-hidden="true"
                              />
                            )}
                          </motion.div>
                        ))}
                      </div>
                    )}

                    <Link
                      to={activeFeature.href}
                      className="mt-7 inline-flex items-center gap-2 font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200"
                    >
                      {activeFeature.linkLabel}
                      <ArrowRight className="h-4 w-4 shrink-0" />
                    </Link>
                    <motion.div
                      key={`progress-${activeFeature.title}`}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={
                        isReducedMotion
                          ? { duration: 0 }
                          : { duration: 6.4, ease: 'linear' }
                      }
                      className="mt-8 h-1 origin-left bg-blue-600 dark:bg-blue-300"
                    />
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45 }}
            className="mt-16 sm:mt-20"
            aria-labelledby="learning-path-heading"
          >
            <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
              <div>
                <p className="text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  Your little wins add up
                </p>
                <h2 id="learning-path-heading" className="mt-2 text-3xl font-bold sm:text-4xl">
                  Pick up right where you left off.
                </h2>
                <p className="mt-4 leading-relaxed text-slate-600 dark:text-slate-300">
                  Keep an eye on your topic progress, build a study streak, and
                  save questions for another day. Your study space grows with you.
                </p>
                <Link
                  to="/login"
                  className="mt-6 inline-flex items-center gap-2 font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200"
                >
                  Make it yours
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
              <div className="divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700">
                {[
                  {
                    icon: <CheckCircle className="h-5 w-5" />,
                    title: 'Topic progress',
                    description: 'See the topics you have already covered.',
                  },
                  {
                    icon: <Flame className="h-5 w-5" />,
                    title: 'Study streaks',
                    description: 'A little practice today keeps the habit going.',
                  },
                  {
                    icon: <Bookmark className="h-5 w-5" />,
                    title: 'Saved questions',
                    description: 'Keep the questions you want to revisit close by.',
                  },
                ].map((feature) => (
                  <motion.div
                    key={feature.title}
                    initial={isReducedMotion ? false : { opacity: 0, x: 12 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: isReducedMotion ? 0 : 0.3 }}
                    className="flex items-start gap-4 py-5"
                  >
                    <motion.div
                      whileHover={isReducedMotion ? undefined : { rotate: -8, scale: 1.08 }}
                      className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center text-blue-700 dark:text-blue-300"
                    >
                      {feature.icon}
                    </motion.div>
                    <div>
                      <h3 className="font-bold">{feature.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                        {feature.description}
                      </p>
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>
          </motion.section>

          <section className="mt-16 border-t border-slate-200 pt-10 text-center dark:border-slate-700 sm:mt-20">
            <h2 className="text-2xl font-bold sm:text-3xl">Go on, pick a topic.</h2>
            <p className="mx-auto mt-3 max-w-xl text-slate-600 dark:text-slate-300">
              Start with one question. See where it takes you.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Button size="lg" asChild variant="primary">
                <Link to="/login">Save my progress</Link>
              </Button>
              <Button size="lg" asChild variant="outline">
                <Link to="/about">What&apos;s Learnmates?</Link>
              </Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default Home;
