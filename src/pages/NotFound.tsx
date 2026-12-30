import React, { useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  Compass,
  FileText,
  Home,
  LayoutDashboard,
  Layers,
  Sparkles,
} from 'lucide-react';
import Seo from '../components/Seo';
import { useAuth } from '../context/AuthContext';

const quickLinks = [
  {
    to: '/curriculum',
    label: 'Curriculum',
    description: 'Browse notes and lessons',
    icon: BookOpen,
  },
  {
    to: '/pastpapers',
    label: 'Past Papers',
    description: 'Practice full exam papers',
    icon: FileText,
  },
  {
    to: '/topicals',
    label: 'Topicals',
    description: 'Topic-by-topic questions',
    icon: Layers,
  },
  {
    to: '/nibras',
    label: 'Nibras AI',
    description: 'Ask your study assistant',
    icon: Sparkles,
  },
];

const quips = [
  'Even the mark scheme has no idea what you were looking for.',
  'Plot twist: this page is not on the syllabus.',
  'Bold move guessing a URL. Partial credit: 0/1.',
  'This page is missing — kind of like my motivation during mock week.',
  'Looks like you scrolled past the end of the exam paper.',
];

const NotFound: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const quip = useMemo(() => quips[Math.floor(Math.random() * quips.length)], []);

  const handleGoBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(user ? '/dashboard' : '/');
    }
  };

  return (
    <div className="min-h-[calc(100vh-8rem)] flex items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-4 sm:px-6 lg:px-8 py-16">
      <Seo
        title="Page Not Found (404) | Learnmates"
        description="The page you're looking for doesn't exist or may have been moved."
        path={location.pathname}
        noindex
      />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-2xl text-center"
      >
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 mb-6 shadow-sm">
          <Compass className="w-10 h-10" />
        </div>

        <p className="text-sm font-semibold uppercase tracking-widest text-blue-600 dark:text-blue-400 mb-2">
          Error 404 · Not on the Syllabus
        </p>

        <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-gray-900 dark:text-white mb-4">
          Well, this page skipped class
        </h1>

        <p className="text-base sm:text-lg text-gray-600 dark:text-gray-300 max-w-xl mx-auto mb-6">
          {quip}
        </p>

        <div className="inline-block max-w-full px-4 py-2 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-sm font-mono text-gray-700 dark:text-gray-300 mb-8 truncate">
          {location.pathname}
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-12">
          <Link
            to={user ? '/dashboard' : '/'}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium shadow-sm transition-colors"
          >
            {user ? (
              <>
                <LayoutDashboard className="w-4 h-4" />
                Back to Dashboard
              </>
            ) : (
              <>
                <Home className="w-4 h-4" />
                Back to Home
              </>
            )}
          </Link>

          <button
            type="button"
            onClick={handleGoBack}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700 font-medium shadow-sm transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Go Back
          </button>
        </div>

        <div className="border-t border-gray-200 dark:border-gray-800 pt-8">
          <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-4">
            Here&apos;s what actually counts for marks
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            {quickLinks.map(({ to, label, description, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                className="group flex items-center gap-3 p-4 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 shadow-sm hover:shadow-md transition-all"
              >
                <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-gray-900 dark:text-white text-sm">
                    {label}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    {description}
                  </div>
                </div>
              </Link>
            ))}
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-6">
            [Total: 0 marks] No examiner was harmed in the making of this 404.
          </p>
        </div>
      </motion.div>
    </div>
  );
};

export default NotFound;
