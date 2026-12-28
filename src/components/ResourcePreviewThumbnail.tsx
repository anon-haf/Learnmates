import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { pdfjs, pdfGetDocumentOptions } from '../utils/pdfjsConfig';
import './PdfPageSkeleton';

function getGoogleDriveFileId(url: string): string | null {
  const match = url.match(/\/file\/d\/([^/]+)/);
  return match ? match[1] : null;
}

function isLocalPdf(url: string): boolean {
  return /\.pdf(\?|$)/i.test(url) && !url.includes('drive.google.com');
}

function isPreviewableUrl(url: string): boolean {
  return isLocalPdf(url) || url.includes('drive.google.com');
}

// Rendering the first page of a PDF is expensive (fetch + parse + canvas
// paint). The same document can appear more than once on a page — for example
// the home page marquee duplicates its columns to loop seamlessly — so cache
// both the finished thumbnail and any render still in flight, keyed by URL.
const thumbnailCache = new Map<string, string>();
const thumbnailPromiseCache = new Map<string, Promise<string>>();

// Decoding and painting twelve PDFs at the same moment janks the main thread,
// so renders are let through a few at a time. Visible ones still fill in fast;
// the rest queue behind them instead of competing for the same frame.
const MAX_CONCURRENT_RENDERS = 3;
let activeRenders = 0;
const renderQueue: Array<() => void> = [];

function acquireRenderSlot(): Promise<void> {
  if (activeRenders < MAX_CONCURRENT_RENDERS) {
    activeRenders += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    renderQueue.push(() => {
      activeRenders += 1;
      resolve();
    });
  });
}

function releaseRenderSlot(): void {
  activeRenders = Math.max(0, activeRenders - 1);
  const next = renderQueue.shift();
  if (next) next();
}

async function renderPdfThumbnail(url: string): Promise<string> {
  const cached = thumbnailCache.get(url);
  if (cached) return cached;

  const inFlight = thumbnailPromiseCache.get(url);
  if (inFlight) return inFlight;

  const task = (async () => {
    await acquireRenderSlot();
    try {
      let pdfUrl = url;
      if (!pdfUrl.startsWith('http') && !pdfUrl.startsWith('blob:')) {
        pdfUrl = new URL(url, window.location.origin).href;
      }

      const pdf = await pdfjs.getDocument({
        ...pdfGetDocumentOptions,
        url: pdfUrl,
      }).promise;

      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 1 });
      // Covers are shown at roughly 200-300px wide, so a 640px-wide raster (capped
      // at 1.5x DPR) is plenty sharp while staying small enough to keep dozens of
      // moving covers smooth on the home page.
      const devicePixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      const targetWidth = 640 * devicePixelRatio;
      const scale = targetWidth / viewport.width;
      const scaledViewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Unable to create a 2D canvas context');

      canvas.width = scaledViewport.width;
      canvas.height = scaledViewport.height;

      await page.render({
        canvasContext: context,
        viewport: scaledViewport,
        intent: 'display',
      }).promise;

      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      thumbnailCache.set(url, dataUrl);
      return dataUrl;
    } finally {
      releaseRenderSlot();
    }
  })();

  thumbnailPromiseCache.set(url, task);
  task.catch(() => thumbnailPromiseCache.delete(url));

  return task;
}

interface ResourcePreviewThumbnailProps {
  url: string;
  title: string;
  className?: string;
}

const ResourcePreviewThumbnail: React.FC<ResourcePreviewThumbnailProps> = ({
  url,
  title,
  className = '',
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [pdfThumbnail, setPdfThumbnail] = useState<string | null>(null);

  const driveFileId = getGoogleDriveFileId(url);
  const driveThumbnail = driveFileId
    ? `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w600`
    : null;

  useEffect(() => {
    if (!isLocalPdf(url)) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);
    setPdfThumbnail(null);

    renderPdfThumbnail(url)
      .then((dataUrl) => {
        if (cancelled) return;
        setPdfThumbnail(dataUrl);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  if (driveThumbnail && !error) {
    return (
      // overflow-hidden + absolute fill ensures parent's aspect-ratio class is respected
      <div className={`relative bg-gray-100 dark:bg-gray-700 overflow-hidden ${className}`}>
        <img
          src={driveThumbnail}
          alt={title}
          className="absolute inset-0 w-full h-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => {
            setError(true);
            setLoading(false);
          }}
          onLoad={() => setLoading(false)}
        />
        {loading && (
          <div className="absolute inset-0 pdf-skeleton-loader" />
        )}
      </div>
    );
  }

  if (isLocalPdf(url) && pdfThumbnail && !error) {
    return (
      <div className={`relative bg-gray-100 dark:bg-gray-700 overflow-hidden ${className}`}>
        <img src={pdfThumbnail} alt={title} className="absolute inset-0 w-full h-full object-cover" loading="lazy" decoding="async" />
      </div>
    );
  }

  if (isLocalPdf(url) && loading) {
    return (
      <div className={`w-full h-full pdf-skeleton-loader ${className}`} />
    );
  }

  if (isPreviewableUrl(url) && !isLocalPdf(url)) {
    return (
      <div className={`relative bg-gray-100 dark:bg-gray-700 overflow-hidden ${className}`}>
        <iframe
          src={url}
          title={title}
          className="w-full h-full pointer-events-none border-0 scale-[1.02]"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-center bg-red-50 dark:bg-red-900/20 ${className}`}>
      <FileText className="w-12 h-12 text-red-400 dark:text-red-300" />
    </div>
  );
};

export default ResourcePreviewThumbnail;
