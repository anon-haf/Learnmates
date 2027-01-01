import { useEffect, useState, type ReactNode } from 'react';

/**
 * Renders children once the page has loaded and the browser is idle. For extras
 * such as chat and popups that should not compete with the page itself.
 */
export function DeferUntilIdle({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let idleId: number | undefined;
    let timeoutId: number | undefined;
    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => setReady(true), { timeout: 4000 });
      } else {
        timeoutId = window.setTimeout(() => setReady(true), 1500);
      }
    };

    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });

    return () => {
      window.removeEventListener('load', schedule);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      window.clearTimeout(timeoutId);
    };
  }, []);

  return ready ? <>{children}</> : null;
}
