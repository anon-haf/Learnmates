import { AuthProvider } from './context/AuthContext';
import { AdsProvider } from './context/AdsContext';
import { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Outlet, Navigate } from 'react-router-dom';
import { AuthLayout } from './components/AuthLayout';
import { UserProvider } from './context/UserContext';
import { DarkModeProvider } from './context/DarkModeContext';
import { EngagementProvider } from './context/EngagementContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { StaffRoute } from './components/StaffRoute';
import { useXP } from './hooks/useXP';
import { NotificationToast, NotificationWatcher } from './notifications';
import { LockInProvider } from './components/lock-in/LockInContext';
import { GlobalLockInManager } from './components/lock-in/GlobalLockInManager';
import { ReducedMotionProvider } from './context/ReducedMotionContext';
import { SupportNativeBanner } from './components/SupportAds';
import { DeferUntilIdle } from './components/DeferUntilIdle';

const loadHome = () => import('./pages/Home');
const Home = lazy(loadHome);
const About = lazy(() => import('./pages/About'));
const Contribute = lazy(() => import('./pages/Contribute'));
const Donate = lazy(() => import('./pages/Donate'));
const ContactUs = lazy(() => import('./pages/ContactUs'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Copyright = lazy(() => import('./pages/Copyright'));
const loadCurriculum = () => import('./pages/Curriculum');
const Curriculum = lazy(loadCurriculum);
const loadCurriculumPage = () => import('./pages/CurriculumPage');
const CurriculumPage = lazy(loadCurriculumPage);
const loadTopicPage = () => import('./pages/TopicPage');
const TopicPage = lazy(loadTopicPage);
const loadCurriculumPdfViewerPage = () => import('./pages/CurriculumPdfViewerPage');
const CurriculumPdfViewerPage = lazy(loadCurriculumPdfViewerPage);
const loadTopicalPages = () => import('./pages/TopicalPages');
const TopicalPages = lazy(loadTopicalPages);
const loadPastpapers = () => import('./pages/Pastpapers');
const Pastpapers = lazy(loadPastpapers);
const loadPaperViewer = () => import('./pages/PaperViewer');
const PaperViewer = lazy(loadPaperViewer);
const StaffChat = lazy(() => import('./pages/StaffChat'));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const loadDashboard = () => import('./pages/Dashboard');
const Dashboard = lazy(loadDashboard);
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const LockIn = lazy(() => import('./pages/LockIn'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const loadAiChat = () => import('./pages/AiChat');
const AiChat = lazy(loadAiChat);
const NotFound = lazy(() => import('./pages/NotFound'));
const SupportChatWidget = lazy(() =>
  import('./components/SupportChatWidget').then((m) => ({ default: m.SupportChatWidget }))
);

// The router only renders once the session check finishes. Start downloading the
// landing page's code now so the two waits overlap instead of adding up.
const LANDING_PAGES: Array<[RegExp, () => Promise<unknown>]> = [
  [/^\/$/, loadHome],
  [/^\/dashboard\/?$/, loadDashboard],
  [/^\/curriculum\/?$/, loadCurriculum],
  [/^\/curriculum(\/[^/]+){1,3}\/?$/, loadCurriculumPage],
  [/^\/curriculum(\/[^/]+){4}\/?$/, loadTopicPage],
  [/^\/curriculum(\/[^/]+){5}\/?$/, loadCurriculumPdfViewerPage],
  [/^\/topicals(\/|$)/, loadTopicalPages],
  [/^\/pastpapers(\/[^/]+){0,3}\/?$/, loadPastpapers],
  [/^\/pastpapers(\/[^/]+){4,}\/?$/, loadPaperViewer],
  [/^\/nibras(\/|$)/, loadAiChat],
];
LANDING_PAGES.find(([path]) => path.test(window.location.pathname))?.[1]().catch(() => {
  // The lazy route retries and reports any failure.
});

function RouteFallback({ fullScreen = false }: { fullScreen?: boolean }) {
  return (
    <div
      className={`${
        fullScreen
          ? 'min-h-screen bg-slate-50 dark:bg-gray-900'
          : 'min-h-[60vh]'
      } flex items-center justify-center`}
    >
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-blue-500 dark:border-t-blue-400 animate-spin" />
        <p className="text-sm text-gray-500 dark:text-gray-400">Loading page...</p>
      </div>
    </div>
  );
}
function AppContent() {
  // Global XP tracking
  useXP();
  return (
    <>
      <NotificationWatcher />
      <NotificationToast />
      <Suspense fallback={<RouteFallback fullScreen />}>
        <Routes>

        <Route element={<AuthLayout />}> 
        {/* Public routes - rendered inside AuthLayout's PublicLayout */}
        <Route path="/" element={<Home />} />
        <Route path="/about" element={<About />} />
        {/* Temporarily hidden */}
        {/* <Route path="/team" element={<Team />} /> */}
        <Route path="/team" element={<Navigate to="/" replace />} />
        <Route path="/contribute" element={<Contribute />} />
        <Route path="/donate" element={<Donate />} />
        <Route path="/contact" element={<ContactUs />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/copyright" element={<Copyright />} />
        <Route path="/terms" element={<TermsOfService />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* Protected dashboard routes - use DashboardShell */}
        <Route element={<ProtectedRoute requireCompleteProfile />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/dashboard/profile" element={<ProfilePage />} />
          <Route path="/lock_in" element={<LockIn />} />
          <Route element={<StaffRoute />}>
            <Route path="/admin/chat" element={<StaffChat />} />
          </Route>
        </Route>

        {/* Public routes using DashboardShell */}
        <Route path="/leaderboard" element={<Leaderboard />} />
        <Route path="/nibras" element={<AiChat />} />
        <Route path="/nibras/:subject" element={<AiChat />} />
        <Route path="/nibras/:subject/:chatId" element={<AiChat />} />
        <Route path="/ai" element={<Navigate to="/nibras" replace />} />

        {/* Conditional layout routes - DashboardShell if logged in, PublicLayout if not */}
        <Route element={<ConditionalLayout />}>
          <Route path="/curriculum" element={<Curriculum />} />
          <Route path="/curriculum/:type" element={<CurriculumPage />} />
          <Route path="/curriculum/:type/:board" element={<CurriculumPage />} />
          <Route path="/curriculum/:type/:board/:subject" element={<CurriculumPage />} />
          <Route path="/curriculum/:type/:board/:subject/:title/:pdfFile" element={<CurriculumPdfViewerPage />} />
          <Route path="/curriculum/:type/:board/:subject/:title" element={<TopicPage />} />
          <Route path="/topicals" element={<TopicalPages />} />
          <Route path="/topicals/:level/:board/:subject" element={<TopicalPages />} />
          <Route path="/pastpapers" element={<Pastpapers />} />
          <Route path="/pastpapers/:level/:board/:subject" element={<Pastpapers />} />
          <Route path="/pastpapers/:level/:board/:subject/:year/:paperKey/:unit" element={<PaperViewer />} />
        </Route>

        {/* Catch-all route for incorrect URLs */}
        <Route path="*" element={<NotFound />} />
        </Route>
        </Routes>
      </Suspense>
      <SupportNativeBanner />
      <DeferUntilIdle>
        <Suspense fallback={null}>
          <SupportChatWidget />
        </Suspense>
      </DeferUntilIdle>
    </>
  );
}

function ConditionalLayout() {
  return <Outlet />;
}

function App() {
  return (
    <ReducedMotionProvider>
      <DarkModeProvider>
        <UserProvider>
          <AuthProvider>
            <AdsProvider>
              <EngagementProvider>
                <Router>
                  <LockInProvider>
                    <GlobalLockInManager>
                      <AppContent />
                    </GlobalLockInManager>
                  </LockInProvider>
                </Router>
              </EngagementProvider>
            </AdsProvider>
          </AuthProvider>
        </UserProvider>
      </DarkModeProvider>
    </ReducedMotionProvider>
  );
}

export default App;