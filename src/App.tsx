import { AuthProvider } from './context/AuthContext';
import { AdsProvider } from './context/AdsContext';
import React from 'react';
import { BrowserRouter as Router, Routes, Route, Outlet, Navigate } from 'react-router-dom';
import { AuthLayout } from './components/AuthLayout';
import { PublicLayout } from './components/PublicLayout';
import Home from './pages/Home';
import About from './pages/About';
// import Team from './pages/Team';
import Contribute from './pages/Contribute';
import Donate from './pages/Donate';
import ContactUs from './pages/ContactUs';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import Copyright from './pages/Copyright';
import Curriculum from './pages/Curriculum';
import CurriculumPage from './pages/CurriculumPage';
import TopicPage from './pages/TopicPage';
import CurriculumPdfViewerPage from './pages/CurriculumPdfViewerPage';
import TopicalPages from './pages/TopicalPages';
import Pastpapers from './pages/Pastpapers';
import PaperViewer from './pages/PaperViewer';
import { UserProvider } from './context/UserContext';
import { DarkModeProvider } from './context/DarkModeContext';
import { EngagementProvider } from './context/EngagementContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { StaffRoute } from './components/StaffRoute';
import StaffChat from './pages/StaffChat';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import Dashboard from './pages/Dashboard';
import ProfilePage from './pages/ProfilePage';
import LockIn from './pages/LockIn';
import Leaderboard from './pages/Leaderboard';
import { DashboardShell } from './layouts/DashboardShell';
import { useXP } from './hooks/useXP';
import { NotificationToast, NotificationWatcher } from './notifications';
import { LockInProvider } from './components/lock-in/LockInContext';
import { GlobalLockInManager } from './components/lock-in/GlobalLockInManager';
import AiChat from './pages/AiChat';
import { ReducedMotionProvider } from './context/ReducedMotionContext';
import { SupportAdSense, SupportNativeBanner } from './components/SupportAds';
import { SupportChatWidget } from './components/SupportChatWidget';
function AppContent() {
  // Global XP tracking
  useXP();
  return (
    <>
      <NotificationWatcher />
      <NotificationToast />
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
        </Route>
      </Routes>
      <SupportAdSense />
      <SupportNativeBanner />
      <SupportChatWidget />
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