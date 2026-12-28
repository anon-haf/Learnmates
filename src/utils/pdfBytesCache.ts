import { resolveFromR2, getAssetAuthHeaders } from './r2Utils';
import { prependCambridgeChemSectionBToPdfBytes } from './cambridgeChemSectionB';

type CachedPdfEntry = {
  data: Uint8Array;
  bytes: number;
  at: number;
};

export type PdfPrefetchTarget = {
  url: string;
  prependCambridgeChemSectionB?: boolean;
};

const MAX_ENTRIES = 32;
const MAX_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB

const pdfBytesCache = new Map<string, CachedPdfEntry>();
const inFlightFetches = new Map<string, Promise<Uint8Array>>();
let totalCachedBytes = 0;

function makeCacheKey(pdfUrl: string, prependCambridgeChemSectionB: boolean): string {
  return `${prependCambridgeChemSectionB ? 'secB|' : ''}${pdfUrl}`;
}

function evictEntry(key: string) {
  const entry = pdfBytesCache.get(key);
  if (!entry) return;
  totalCachedBytes -= entry.bytes;
  pdfBytesCache.delete(key);
}

function storeInCache(key: string, data: Uint8Array) {
  const bytes = data.byteLength;
  if (bytes === 0 || bytes > MAX_CACHE_BYTES) return;

  evictEntry(key);
  while (
    pdfBytesCache.size >= MAX_ENTRIES ||
    totalCachedBytes + bytes > MAX_CACHE_BYTES
  ) {
    let oldestKey: string | null = null;
    let oldestAt = Infinity;
    pdfBytesCache.forEach((entry, k) => {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestKey = k;
      }
    });
    if (!oldestKey) break;
    evictEntry(oldestKey);
  }

  pdfBytesCache.set(key, {
    data,
    bytes,
    at: Date.now(),
  });
  totalCachedBytes += bytes;
}

/**
 * Synchronously returns a copy of cached PDF bytes if available, or null.
 * Returns a fresh slice so pdf.js worker transfers cannot detach the cached buffer.
 */
export function getCachedPdfBytes(
  pdfUrl: string,
  prependCambridgeChemSectionB = false
): Uint8Array | null {
  if (!pdfUrl) return null;
  const key = makeCacheKey(pdfUrl, prependCambridgeChemSectionB);
  const hit = pdfBytesCache.get(key);
  if (!hit) return null;
  hit.at = Date.now();
  return hit.data.slice();
}

/**
 * Fetches (or joins an in-flight fetch for) PDF bytes, caches them, and returns a fresh copy.
 */
export async function fetchAndCachePdfBytes(
  pdfUrl: string,
  prependCambridgeChemSectionB = false
): Promise<Uint8Array> {
  const cached = getCachedPdfBytes(pdfUrl, prependCambridgeChemSectionB);
  if (cached) return cached;

  const key = makeCacheKey(pdfUrl, prependCambridgeChemSectionB);
  const existing = inFlightFetches.get(key);
  if (existing) {
    const shared = await existing;
    return shared.slice();
  }

  const fetchPromise = (async () => {
    const resolvedUrl = (await resolveFromR2(pdfUrl)) || pdfUrl;
    const absoluteUrl =
      resolvedUrl.startsWith('http') || resolvedUrl.startsWith('blob:')
        ? resolvedUrl
        : new URL(resolvedUrl, window.location.origin).href;

    const response = await fetch(absoluteUrl, {
      headers: getAssetAuthHeaders(),
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch PDF (${response.status})`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error('Received HTML/JSON instead of PDF document');
    }

    const rawData = new Uint8Array(await response.arrayBuffer());
    const data = prependCambridgeChemSectionB
      ? await prependCambridgeChemSectionBToPdfBytes(rawData)
      : rawData;

    storeInCache(key, data);
    return data;
  })();

  inFlightFetches.set(key, fetchPromise);
  try {
    const result = await fetchPromise;
    return result.slice();
  } finally {
    inFlightFetches.delete(key);
  }
}

/**
 * Prefetches a prioritized list of PDF targets with bounded concurrency.
 * Silently ignores individual fetch errors so background preloading never disrupts UI.
 */
export async function prefetchPdfTargets(
  targets: PdfPrefetchTarget[],
  isCancelled: () => boolean,
  concurrency = 3
): Promise<void> {
  const pending = targets.filter(
    (t) => Boolean(t.url) && !getCachedPdfBytes(t.url, Boolean(t.prependCambridgeChemSectionB))
  );
  if (pending.length === 0) return;

  let cursor = 0;
  const workerCount = Math.min(concurrency, pending.length);

  const runWorker = async () => {
    while (!isCancelled()) {
      const idx = cursor++;
      if (idx >= pending.length) break;
      const target = pending[idx];
      try {
        await fetchAndCachePdfBytes(target.url, Boolean(target.prependCambridgeChemSectionB));
      } catch {
        // Ignore background prefetch errors; active viewer has its own fallback.
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
}
