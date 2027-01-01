import { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User,
  Menu,
  X,
  Moon,
  Sun,
  ChevronDown,
  BookOpen,
  FileText,
  Layers,
  PlusCircle,
  Heart,
  // Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDarkMode } from '../context/DarkModeContext';
import { FavoriteSubject, loadFavoriteSubjects } from '../utils/favoriteSubjects';
import { Button } from '@/components/ui';

// Carries the whole curriculum list, so load it when first opened.
const AddSubjectModal = lazy(() => import('./AddSubjectModal'));

type NavItem = {
  name: string;
  href: string;
  description: string;
  icon: React.ReactNode;
};

type NavGroup = {
  id: 'study' | 'community';
  label: string;
  items: NavItem[];
};

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'study',
    label: 'Study',
    items: [
      {
        name: 'Curriculum',
        href: '/curriculum',
        description: 'Notes, specs & study guides',
        icon: <BookOpen className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      },
      {
        name: 'Past Papers',
        href: '/pastpapers',
        description: 'Exam papers & mark schemes',
        icon: <FileText className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      },
      {
        name: 'Topicals',
        href: '/topicals',
        description: 'Topic-by-topic practice',
        icon: <Layers className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    items: [
      {
        name: 'Contribute',
        href: '/contribute',
        description: 'Share resources or join us',
        icon: <PlusCircle className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      },
      {
        name: 'Donate',
        href: '/donate',
        description: 'Help keep Learnmates free',
        icon: <Heart className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      },
      // Temporarily hidden
      // {
      //   name: 'Team',
      //   href: '/team',
      //   description: 'Meet the people behind it',
      //   icon: <Users className="h-4 w-4 text-blue-500 dark:text-blue-400" />,
      // },
    ],
  },
];

const Header: React.FC = () => {
  const { user: authUser } = useAuth();
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [openGroup, setOpenGroup] = useState<NavGroup['id'] | null>(null);
  const [favoriteSubjects, setFavoriteSubjects] = useState<FavoriteSubject[]>([]);
  const [showAddSubjectModal, setShowAddSubjectModal] = useState(false);
  // Stays true after the first open so the closing animation can play.
  const [hasOpenedAddSubject, setHasOpenedAddSubject] = useState(false);
  if (showAddSubjectModal && !hasOpenedAddSubject) setHasOpenedAddSubject(true);
  const { isDarkMode, toggleDarkMode } = useDarkMode();
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const syncSubjects = () => setFavoriteSubjects(loadFavoriteSubjects());
    window.addEventListener('favoriteSubjectsUpdated', syncSubjects);
    return () => window.removeEventListener('favoriteSubjectsUpdated', syncSubjects);
  }, []);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  useEffect(() => {
    setOpenGroup(null);
    setShowMobileMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenGroup(null);
        setShowMobileMenu(false);
      }
    };
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenGroup(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, []);

  const isActive = (path: string) =>
    path === '/'
      ? location.pathname === '/'
      : location.pathname === path || location.pathname.startsWith(`${path}/`);

  const isGroupActive = (group: NavGroup) => group.items.some((item) => isActive(item.href));

  const renderNavLink = (label: string, href: string) => {
    const active = isActive(href);
    return (
      <Link
        key={href}
        to={href}
        className={`relative px-3 py-2 text-sm font-medium transition-colors duration-200 ${
          active ? 'text-gray-900 dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
        }`}
      >
        {label}
        {active && (
          <motion.div
            layoutId="activeTab"
            className="absolute -bottom-px left-0 right-0 h-0.5 bg-gray-900 dark:bg-white"
            initial={false}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          />
        )}
      </Link>
    );
  };

  const renderMobileNavLink = (label: string, href: string) => (
    <Link
      key={href}
      to={href}
      className={`block rounded-lg px-3 py-2 text-base font-medium transition-colors ${
        isActive(href)
          ? 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white'
          : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white'
      }`}
      onClick={() => setShowMobileMenu(false)}
    >
      {label}
    </Link>
  );

  return (
    <header className="sticky top-0 z-50 border-b border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <Link
            to="/"
            className="flex items-center space-x-2 hover:opacity-80 transition-opacity min-w-0 flex-shrink-0"
          >
            <div className="flex items-center justify-center overflow-hidden min-w-[2.5rem] min-h-[2.5rem] w-10 h-10 flex-shrink-0">
              <img
                src="/logo.svg"
                alt="Learnmates Logo"
                className="w-full h-full object-contain"
                style={{ aspectRatio: '1 / 1' }}
              />
            </div>
            <span className="hidden md:inline text-base font-bold truncate max-w-[10rem] md:max-w-none text-gray-900 dark:text-white">
              Learnmates
            </span>
          </Link>

          <nav ref={navRef} className="hidden md:flex items-center gap-2 lg:gap-4">
            {renderNavLink('Home', '/')}
            {authUser && renderNavLink('Dashboard', '/dashboard')}

            {NAV_GROUPS.map((group) => {
              const isOpen = openGroup === group.id;
              const active = isGroupActive(group);

              return (
                <div
                  key={group.id}
                  className="relative"
                  onMouseEnter={() => setOpenGroup(group.id)}
                  onMouseLeave={() => setOpenGroup((prev) => (prev === group.id ? null : prev))}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-haspopup="menu"
                    onClick={() => setOpenGroup((prev) => (prev === group.id ? null : group.id))}
                    className={`relative inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors duration-200 ${
                      active || isOpen ? 'text-gray-900 dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
                    }`}
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-gray-900 dark:text-white' : 'text-gray-400'
                      }`}
                    />
                    {active && (
                      <motion.div
                        layoutId="activeTab"
                        className="absolute -bottom-px left-0 right-0 h-0.5 bg-gray-900 dark:bg-white"
                        initial={false}
                        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                      />
                    )}
                  </button>

                  <AnimatePresence>
                    {isOpen && (
                      <motion.div
                        role="menu"
                        aria-label={`${group.label} navigation`}
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.98 }}
                        transition={{ duration: 0.15 }}
                        className="absolute left-0 top-full z-50 w-64 pt-2"
                      >
                        <div className="rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl shadow-gray-900/10 dark:border-gray-700/80 dark:bg-gray-900 dark:shadow-black/40">
                          {group.items.map((item) => {
                            const itemActive = isActive(item.href);
                            return (
                              <Link
                                key={item.href}
                                role="menuitem"
                                to={item.href}
                                onClick={() => setOpenGroup(null)}
                                className={`flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors ${
                                  itemActive
                                    ? 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white'
                                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-200 dark:hover:bg-gray-800/70 dark:hover:text-white'
                                }`}
                              >
                                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gray-100 border border-gray-200 dark:bg-gray-800 dark:border-gray-700/70">
                                  {item.icon}
                                </span>
                                <span className="min-w-0">
                                  <span className="block text-sm font-semibold leading-tight">
                                    {item.name}
                                  </span>
                                  <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                                    {item.description}
                                  </span>
                                </span>
                              </Link>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}

            {renderNavLink('About', '/about')}
            {!authUser && renderNavLink('Contact Us', '/contact')}
          </nav>

          <div className="flex items-center space-x-2 md:space-x-4">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleDarkMode}
              className="text-gray-700 hover:bg-gray-100 hover:text-gray-900 dark:text-white dark:hover:bg-gray-800 dark:hover:text-white"
              aria-label="Toggle dark mode"
            >
              {isDarkMode ? (
                <Sun className="w-5 h-5 text-yellow-500" />
              ) : (
                <Moon className="w-5 h-5 text-gray-700 dark:text-white" />
              )}
            </Button>

            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-blue-950/20 transition hover:bg-blue-700 dark:bg-white dark:text-blue-700 dark:hover:bg-blue-50"
            >
              <User className="h-4 w-4" />
              Sign in
            </Link>

            <Button
              variant="ghost"
              size="icon"
              className="md:hidden text-gray-700 hover:bg-gray-100 hover:text-gray-900 dark:text-white dark:hover:bg-gray-800 dark:hover:text-white"
              onClick={() => setShowMobileMenu(!showMobileMenu)}
              aria-label="Toggle navigation menu"
            >
              {showMobileMenu ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
          </div>
        </div>

        <AnimatePresence>
          {showMobileMenu && (
            <motion.nav
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25 }}
              className="md:hidden overflow-hidden border-t border-gray-200 dark:border-gray-800 py-4 space-y-4"
            >
              <div className="space-y-1">
                {renderMobileNavLink('Home', '/')}
                {authUser && renderMobileNavLink('Dashboard', '/dashboard')}
              </div>

              {NAV_GROUPS.map((group) => (
                <div key={group.id}>
                  <p className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    {group.label}
                  </p>
                  <div className="space-y-1">
                    {group.items.map((item) => (
                      <Link
                        key={item.href}
                        to={item.href}
                        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-base font-medium transition-colors ${
                          isActive(item.href)
                            ? 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white'
                            : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white'
                        }`}
                        onClick={() => setShowMobileMenu(false)}
                      >
                        {item.icon}
                        <span>{item.name}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}

              <div className="space-y-1">
                {renderMobileNavLink('About', '/about')}
                {!authUser && renderMobileNavLink('Contact Us', '/contact')}
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </div>

      {hasOpenedAddSubject && (
        <Suspense fallback={null}>
          <AddSubjectModal
            isOpen={showAddSubjectModal}
            onClose={() => setShowAddSubjectModal(false)}
            favoriteSubjects={favoriteSubjects}
            onSubjectsChange={setFavoriteSubjects}
          />
        </Suspense>
      )}
    </header>
  );
};

export default Header;
