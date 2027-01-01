import { pdfjs } from 'react-pdf';
import type { DocumentProps } from 'react-pdf';

if (typeof window !== 'undefined') {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
}

/**
 * Options required for JPEG 2000 images, CJK text, and legacy standard fonts.
 * Hardware-accelerated canvas compositing does not change the raster pdf.js
 * produces; it only avoids a readback-backed context.
 */
export const pdfDocumentOptions: NonNullable<DocumentProps['options']> = {
  cMapUrl: '/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/standard_fonts/',
  wasmUrl: '/wasm/',
  enableHWA: true,
  disableStream: false,
};

let sharedWorker: InstanceType<typeof pdfjs.PDFWorker> | null = null;

/**
 * One pdf.js worker for every viewer. By default each document starts its own,
 * re-parsing the 1 MB worker script whenever a question is opened or changed.
 */
function getSharedPdfWorker() {
  if (!sharedWorker || sharedWorker.destroyed) {
    sharedWorker = new pdfjs.PDFWorker();
  }
  return sharedWorker;
}

type ViewerDocumentOptions = NonNullable<DocumentProps['options']>;
const viewerOptions = new Map<boolean, ViewerDocumentOptions>();

/**
 * Options for UniversalDocumentViewer. The returned object is stable, since
 * react-pdf reloads the document whenever its identity changes.
 *
 * With `onDemand`, pdf.js fetches only the byte ranges behind the pages being
 * shown. Servers without range support still get one ordinary full download.
 */
export function getViewerDocumentOptions(onDemand: boolean): ViewerDocumentOptions {
  const worker = getSharedPdfWorker();
  const existing = viewerOptions.get(onDemand);
  if (existing && existing.worker === worker) return existing;
  const options: ViewerDocumentOptions = {
    ...pdfDocumentOptions,
    worker,
    ...(onDemand
      ? { disableAutoFetch: true, disableStream: true, rangeChunkSize: 262144 }
      : {}),
  };
  viewerOptions.set(onDemand, options);
  return options;
}

/** Same options for direct pdfjs.getDocument() calls (MediaViewer, thumbnails, etc.). */
export const pdfGetDocumentOptions: any = {
  ...pdfDocumentOptions,
  withCredentials: false,
  rangeChunkSize: 131072,
  httpHeaders: undefined,
};

export { pdfjs };
