import React, { Suspense, lazy } from 'react';
import Header from './Header';
import Footer from './Footer';
import ScrollToTop from './ScrollToTop';
import { DeferUntilIdle } from './DeferUntilIdle';
import { Outlet, useLocation } from 'react-router-dom';

const InstagramPopup = lazy(() => import('./InstagramPopup'));
const DiscordPopup = lazy(() => import('./DiscordPopup'));

export function PublicLayout({ children }: { children?: React.ReactNode }) {
  const location = useLocation();

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 dark:from-gray-900 dark:to-gray-800 flex flex-col text-gray-900 dark:text-gray-100 transition-colors duration-200">
      <DeferUntilIdle>
        <Suspense fallback={null}>
          <InstagramPopup />
          <DiscordPopup />
        </Suspense>
      </DeferUntilIdle>
      <Header />
      <main className="flex-grow">
        <ScrollToTop />
        {children ?? <Outlet />}
      </main>
      <Footer isHomePage={location.pathname === '/'} />
    </div>
  );
}