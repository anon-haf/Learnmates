import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_DOWNLOAD_THROTTLE_MS = 1500;

interface ThrottleEntry {
  inFlight: boolean;
  lastTriggeredAt: number;
}

const globalThrottleMap = new Map<string, ThrottleEntry>();

/**
 * Runs an async or sync download/export action while preventing duplicate triggers
 * from rapid clicks or concurrent executions for the same key.
 */
export async function runThrottledDownload(
  key: string,
  action: () => Promise<unknown> | unknown,
  cooldownMs: number = DEFAULT_DOWNLOAD_THROTTLE_MS
): Promise<boolean> {
  const now = Date.now();
  const existing = globalThrottleMap.get(key);

  if (existing) {
    if (existing.inFlight || now - existing.lastTriggeredAt < cooldownMs) {
      return false;
    }
  }

  globalThrottleMap.set(key, { inFlight: true, lastTriggeredAt: now });

  try {
    await action();
    return true;
  } finally {
    const entry = globalThrottleMap.get(key);
    if (entry) {
      entry.inFlight = false;
      entry.lastTriggeredAt = Date.now();
    }
  }
}

/**
 * React hook for throttling download/export buttons with both synchronous
 * ref-based deduplication and reactive pending state for disabling UI controls.
 */
export function useDownloadThrottle(cooldownMs: number = DEFAULT_DOWNLOAD_THROTTLE_MS) {
  const pendingRef = useRef<Map<string, ThrottleEntry>>(new Map());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [activeKeys, setActiveKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const markInactiveAfterCooldown = useCallback(
    (key: string, elapsedMs: number) => {
      const remaining = Math.max(0, cooldownMs - elapsedMs);
      const existingTimer = timersRef.current.get(key);
      if (existingTimer) clearTimeout(existingTimer);

      const timer = setTimeout(() => {
        timersRef.current.delete(key);
        const entry = pendingRef.current.get(key);
        if (entry && !entry.inFlight) {
          setActiveKeys((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
      }, remaining);

      timersRef.current.set(key, timer);
    },
    [cooldownMs]
  );

  const run = useCallback(
    async (key: string, action: () => Promise<unknown> | unknown): Promise<boolean> => {
      const now = Date.now();
      const existing = pendingRef.current.get(key);

      if (existing && (existing.inFlight || now - existing.lastTriggeredAt < cooldownMs)) {
        return false;
      }

      pendingRef.current.set(key, { inFlight: true, lastTriggeredAt: now });
      setActiveKeys((prev) => {
        if (prev.has(key)) return prev;
        const next = new Set(prev);
        next.add(key);
        return next;
      });

      const startedAt = now;
      try {
        await action();
        return true;
      } finally {
        const finishedAt = Date.now();
        const entry = pendingRef.current.get(key);
        if (entry) {
          entry.inFlight = false;
          entry.lastTriggeredAt = finishedAt;
        }
        markInactiveAfterCooldown(key, finishedAt - startedAt);
      }
    },
    [cooldownMs, markInactiveAfterCooldown]
  );

  const isThrottled = useCallback(
    (key: string) => activeKeys.has(key),
    [activeKeys]
  );

  return {
    run,
    isThrottled,
    hasActiveDownload: activeKeys.size > 0,
  };
}
