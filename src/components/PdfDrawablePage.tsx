import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Page } from 'react-pdf';
import { RotateCw, Scaling, Trash2 } from 'lucide-react';
import {
  applyStoredAnnotation,
  drawVectorActionOnCanvas,
  drawVectorText,
  eraseIntersectingVectorActions,
  getCanvasPageBuffer,
  getCheckMarkPoints,
  getVectorActionsBounds,
  getVectorTextBounds,
  isPointOnVectorText,
  redrawAfterVectorErase,
  rotateVectorAction,
  scaleVectorAction,
  selectVectorActionsByLasso,
  setCanvasPageBuffer,
  StoredAnnotationPage,
  translateVectorAction,
} from '../utils/pdfVectorAnnotationStorage';
import type { VectorAction } from '../utils/pdfVectorAnnotationStorage';
import {
  getPdfOutputDevicePixelRatio,
  pdfStrokeWidthInCanvasPixels,
} from '../utils/pdfAnnotationMetrics';
import {
  getCachedPageRender,
  pdfRenderCacheKey,
  setCachedPageRender,
} from '../utils/pdfPageRenderCache';
import './PdfViewerTextLayer.css';

declare global {
  interface Window {
    __PDF_DOC__: any;
  }
}

const A4_ASPECT = 297 / 210;

// Each page's full-resolution canvas is encoded to a JPEG preview only once per
// session. Without this, every re-render caused by resizing/scrolling would
// re-encode the whole canvas, which is a major source of jank.
const encodedPreviewKeys = new Set<string>();

import type { PdfLassoMode } from '../utils/pdfDrawingPreferences';

export type DrawTool = 'pen' | 'eraser' | 'line' | 'rectangle' | 'ellipse' | 'check' | 'text' | 'lasso';

interface PdfDrawablePageProps {
  mode?: 'inline' | 'modal';
  pageNumber: number;
  pageWidth: number;
  zoom: number; // Kept for interface compatibility; layout zoom uses --pdf-zoom on the scroll container
  /** Percentage (100 = 100%). Drives PDF canvas resolution after zoom settles. */
  renderZoom?: number;
  renderScale?: number;
  pageBorder?: boolean;
  /**
   * Inline-only: stretch this page's annotation surface to fill the empty
   * space below it so short questions can be annotated in the whitespace.
   */
  fillContainer?: boolean;
  pdfCacheKey?: string;
  /** Height/width guess used for layout until the page reports its real size. */
  estimatedAspect?: number;
  /**
   * True when something other than the drawing tools may write to the ink layer
   * (ruler traces, undo/redo). Pages without ink skip that layer otherwise.
   */
  inkLayerNeeded?: boolean;
  drawingEnabled?: boolean;
  drawTool?: DrawTool;
  penColor?: string;
  textColor?: string;
  penSize?: number;
  eraserSize?: number;
  lassoMode?: PdfLassoMode;
  annotationTextSize?: number;
  /** When false, skip the text layer. PDF pixels are unchanged. */
  showTextLayer?: boolean;
  onTextActionSelect?: (pageNumber: number, actionIndex: number | null, action: VectorAction | null, isEditing?: boolean) => void;
  onTextActionUpdate?: (pageNumber: number, actionIndex: number, action: VectorAction, pdfPageWidthAtScale1: number) => void;
  onTextActionDelete?: (pageNumber: number, actionIndex: number, pdfPageWidthAtScale1: number) => void;
  onReplacePageActions?: (pageNumber: number, actions: VectorAction[], pdfPageWidthAtScale1: number) => void;
  onCanvasMount?: (pageNumber: number, canvas: HTMLCanvasElement | null) => void;
  onActionComplete?: (
    pageNumber: number,
    vectorAction: VectorAction,
    pdfPageWidthAtScale1: number
  ) => void;
  onDrawingActiveChange?: (pageNumber: number, active: boolean) => void;
  allowTouchNavigation?: boolean;
  restoredAnnotation?: StoredAnnotationPage | null;
  getRestoredAnnotation?: () => StoredAnnotationPage | null;
  onPageAspectMeasured?: (pageNumber: number, aspect: number) => void;
  /** Render a blank white page instead of a PDF page. */
  isBlankPage?: boolean;
  blankPageAspect?: number;
}

function shouldAnnotateWithPointer(
  event: PointerEvent,
  allowTouchNavigation: boolean
) {
  if (!allowTouchNavigation) return true;
  return event.pointerType === 'pen' || event.pointerType === 'mouse';
}

type Point = { x: number; y: number };

/**
 * Squared minimum distance (in canvas pixels) a new sample must travel before
 * it is accepted. Points closer than this are treated as hand jitter and
 * dropped, which keeps slow strokes from picking up rough edges.
 */
const FREEHAND_MIN_DISTANCE_SQ = 1;

/**
 * Low-pass factor applied to slow, careful movement (1 = follow exactly).
 * Values below 1 damp jitter; the filter relaxes back to 1 as soon as the
 * pointer moves fast enough that smoothing would cause visible trailing.
 */
const FREEHAND_SMOOTHING = 0.5;

/**
 * Squared per-sample travel (in canvas pixels) above which smoothing is
 * skipped entirely, so fast strokes track the pointer instead of lagging.
 */
const FREEHAND_SMOOTHING_CUTOFF_SQ = 400;

type CanvasMetrics = {
  left: number;
  top: number;
  scaleX: number;
  scaleY: number;
};

type TextEditorState = {
  position: Point;
  left: number;
  top: number;
  text: string;
  actionIndex: number | null;
  width: number;
  editable: boolean;
};

type TextDragState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startLeft: number;
  startTop: number;
  startPosition: Point;
};

function getCanvasCoordsFromClient(
  clientX: number,
  clientY: number,
  metrics: CanvasMetrics
): Point {
  return {
    x: (clientX - metrics.left) * metrics.scaleX,
    y: (clientY - metrics.top) * metrics.scaleY,
  };
}

function applyFreehandStyle(
  ctx: CanvasRenderingContext2D,
  tool: 'pen' | 'eraser',
  color: string,
  penSizePdf: number,
  eraserSizePdf: number,
  canvas: HTMLCanvasElement,
  pdfPageWidthAtScale1: number
) {
  configureInkContext(ctx);
  if (tool === 'pen') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
      penSizePdf,
      canvas.width,
      pdfPageWidthAtScale1
    );
  } else {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
      eraserSizePdf,
      canvas.width,
      pdfPageWidthAtScale1
    );
  }
}

function configureInkContext(ctx: CanvasRenderingContext2D) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/** One continuous stroke so anti-aliased edges are not painted twice. */
function strokeSmoothPolyline(ctx: CanvasRenderingContext2D, points: Point[]) {
  if (points.length < 2) return;
  ctx.beginPath();
  if (points.length === 2) {
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
  } else {
    // Start at the first sample (not the first midpoint) so the committed
    // stroke covers the same span as the live preview, which also begins here.
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 2; i < points.length; i++) {
      const previous = points[i - 1];
      const current = points[i];
      ctx.quadraticCurveTo(
        previous.x,
        previous.y,
        (previous.x + current.x) / 2,
        (previous.y + current.y) / 2
      );
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
}

/**
 * Appends only the smooth segments for points added since `fromPointCount`.
 * Redrawing the whole stroke every frame made each flush progressively more
 * expensive, so long strokes lagged behind the pointer. Appending keeps each
 * frame proportional to the newly added points instead.
 */
function appendSmoothSegments(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  fromPointCount: number
) {
  const total = points.length;
  if (total < 2 || total <= fromPointCount) return fromPointCount;

  ctx.beginPath();
  if (fromPointCount < 2) {
    ctx.moveTo(points[0].x, points[0].y);
  } else {
    const before = points[fromPointCount - 2];
    const previous = points[fromPointCount - 1];
    ctx.moveTo((before.x + previous.x) / 2, (before.y + previous.y) / 2);
  }
  for (let i = Math.max(2, fromPointCount); i < total; i++) {
    const previous = points[i - 1];
    const current = points[i];
    ctx.quadraticCurveTo(
      previous.x,
      previous.y,
      (previous.x + current.x) / 2,
      (previous.y + current.y) / 2
    );
  }
  // Reach the newest sample so the preview tip keeps up with the pointer.
  const tip = points[total - 1];
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  return total;
}

/**
 * Safety ceiling for the annotation raster. Ordinarily the overlay buffer
 * matches the PDF canvas pixel-for-pixel so strokes stay as sharp as the page;
 * the cap only kicks in for pathologically large pages to avoid exhausting
 * memory.
 */
const ANNOTATION_MAX_EDGE = 8192;

function annotationBufferSize(sourceWidth: number, sourceHeight: number) {
  const edge = Math.max(sourceWidth, sourceHeight);
  if (edge <= ANNOTATION_MAX_EDGE) {
    return {
      width: Math.max(1, Math.round(sourceWidth)),
      height: Math.max(1, Math.round(sourceHeight)),
    };
  }
  const scale = ANNOTATION_MAX_EDGE / edge;
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

function drawDot(
  ctx: CanvasRenderingContext2D,
  point: Point,
  sizePdf: number,
  color: string,
  canvas: HTMLCanvasElement,
  pdfPageWidthAtScale1: number
) {
  const radius = pdfStrokeWidthInCanvasPixels(
    sizePdf,
    canvas.width,
    pdfPageWidthAtScale1
  ) / 2;
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

function isShapeTool(
  tool: DrawTool
): tool is 'line' | 'rectangle' | 'ellipse' | 'check' {
  return tool === 'line' || tool === 'rectangle' || tool === 'ellipse' || tool === 'check';
}

function isFreehandTool(tool: DrawTool): tool is 'pen' | 'eraser' {
  return tool === 'pen' || tool === 'eraser';
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  tool: DrawTool,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  sizePdf: number,
  canvas: HTMLCanvasElement,
  pdfPageWidthAtScale1: number
) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = color;
  ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
    sizePdf,
    canvas.width,
    pdfPageWidthAtScale1
  );
  configureInkContext(ctx);

  if (tool === 'line') {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    return;
  }

  if (tool === 'rectangle') {
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    return;
  }

  if (tool === 'check') {
    const [p1, p2, p3] = getCheckMarkPoints({ x: x0, y: y0 }, { x: x1, y: y1 });
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.stroke();
    return;
  }

  const centerX = (x0 + x1) / 2;
  const centerY = (y0 + y1) / 2;
  const radiusX = Math.abs(x1 - x0) / 2;
  const radiusY = Math.abs(y1 - y0) / 2;
  ctx.beginPath();
  ctx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, 2 * Math.PI);
  ctx.stroke();
}

function readCanvasMetrics(canvas: HTMLCanvasElement): CanvasMetrics {
  const rect = canvas.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    scaleX: canvas.width / rect.width,
    scaleY: canvas.height / rect.height,
  };
}

/** PDF page with a drawing canvas overlay for freehand pen annotations. */
const PdfDrawablePageInner: React.FC<PdfDrawablePageProps> = ({
  mode = 'modal',
  pageNumber,
  pageWidth,
  renderZoom = 100,
  renderScale,
  pageBorder = false,
  fillContainer = false,
  pdfCacheKey,
  estimatedAspect = A4_ASPECT,
  inkLayerNeeded = false,
  drawingEnabled = false,
  drawTool = 'pen',
  penColor = '#000000',
  textColor = '#000000',
  penSize = 2,
  eraserSize = 20,
  lassoMode = 'touch',
  annotationTextSize = 12,
  showTextLayer,
  onTextActionSelect,
  onTextActionUpdate,
  onTextActionDelete,
  onReplacePageActions,
  onCanvasMount,
  onActionComplete,
  onDrawingActiveChange,
  allowTouchNavigation = false,
  restoredAnnotation = null,
  getRestoredAnnotation,
  onPageAspectMeasured,
  isBlankPage = false,
  blankPageAspect = A4_ASPECT,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const liveCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const isDrawing = useRef(false);
  const didModify = useRef(false);
  const lastPoint = useRef<Point | null>(null);
  const strokePoints = useRef<Point[]>([]);
  const liveRenderedPointCount = useRef(0);
  const activePointerId = useRef<number | null>(null);
  const shapeStart = useRef<Point | null>(null);
  const canvasMetrics = useRef<CanvasMetrics | null>(null);
  const pendingFrame = useRef<number | null>(null);
  const eraserPreviewFrame = useRef<number | null>(null);
  const shapePreviewFrame = useRef<number | null>(null);
  const pendingShapePoint = useRef<Point | null>(null);

  const drawToolRef = useRef(drawTool);
  const penColorRef = useRef(penColor);
  const textColorRef = useRef(textColor);
  const penSizeRef = useRef(penSize);
  const eraserSizeRef = useRef(eraserSize);
  const lassoModeRef = useRef(lassoMode);
  const annotationTextSizeRef = useRef(annotationTextSize);
  const onTextActionSelectRef = useRef(onTextActionSelect);
  const onTextActionUpdateRef = useRef(onTextActionUpdate);
  const onTextActionDeleteRef = useRef(onTextActionDelete);
  const onReplacePageActionsRef = useRef(onReplacePageActions);
  const onActionCompleteRef = useRef(onActionComplete);
  const onDrawingActiveChangeRef = useRef(onDrawingActiveChange);
  const allowTouchNavigationRef = useRef(allowTouchNavigation);
  const restoredAnnotationRef = useRef(restoredAnnotation);
  const getRestoredAnnotationRef = useRef(getRestoredAnnotation);
  const appliedRestoreKeyRef = useRef<string | null>(null);
  const pdfPageWidthScale1Ref = useRef(A4_ASPECT * 210);

  const renderZoomPercent = renderScale != null ? renderScale * 100 : renderZoom;
  const renderZoomFactor = Math.max(0.25, renderZoomPercent / 100);
  const displayWidth = Math.max(1, Math.round(pageWidth * renderZoomFactor));
  const outputDevicePixelRatio = getPdfOutputDevicePixelRatio(displayWidth);
  const pageRenderCacheKey = pdfCacheKey
    ? pdfRenderCacheKey(
        pdfCacheKey,
        pageNumber,
        displayWidth,
        renderZoomPercent,
        outputDevicePixelRatio
      )
    : null;
  const renderIdentity =
    pageRenderCacheKey ??
    `${pageNumber}|${displayWidth}|${renderZoomPercent}|${outputDevicePixelRatio}`;
  const pdfIdentity = pdfCacheKey ?? '';

  const [renderedIdentity, setRenderedIdentity] = useState<string | null>(null);
  const rendered = renderedIdentity === renderIdentity;
  const [renderedPdfIdentity, setRenderedPdfIdentity] = useState<string | null>(null);
  const hasRenderedPdf = renderedPdfIdentity === pdfIdentity;
  const renderIdentityRef = useRef(renderIdentity);
  renderIdentityRef.current = renderIdentity;
  const estimatedAspectRef = useRef(estimatedAspect);
  estimatedAspectRef.current = estimatedAspect;
  const [pageHeight, setPageHeight] = useState(() =>
    pageWidth * (isBlankPage ? blankPageAspect : estimatedAspect)
  );
  // On-screen height of the whitespace below the page that should also be
  // drawable (inline mode only). Kept in screen pixels so it can be added to
  // the zoom-scaled page height.
  const [extraDrawHeight, setExtraDrawHeight] = useState(0);
  const [pagePreview, setPagePreview] = useState<{
    pdfKey: string;
    renderKey: string | null;
    src: string;
  } | null>(() => {
    const cached = pageRenderCacheKey
      ? getCachedPageRender(pageRenderCacheKey)
      : undefined;
    return cached && pdfCacheKey
      ? { pdfKey: pdfCacheKey, renderKey: pageRenderCacheKey, src: cached.dataUrl }
      : null;
  });
  const [lassoSelection, setLassoSelection] = useState<{
    indices: number[];
    bounds: { minX: number; minY: number; maxX: number; maxY: number };
    storedWidth: number;
    storedHeight: number;
  } | null>(null);
  const lassoSelectionRef = useRef(lassoSelection);
  lassoSelectionRef.current = lassoSelection;
  const lassoDragRef = useRef<{
    mode: 'selecting' | 'moving' | 'scaling' | 'rotating';
    pointerId: number;
    startStored: Point;
    lastDx: number;
    lastDy: number;
    lastScale: number;
    startAngle: number;
    lastAngle: number;
    unselectedPainted?: boolean;
  } | null>(null);
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const textEditorStateRef = useRef(textEditor);
  textEditorStateRef.current = textEditor;
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const textEditorPositionRef = useRef<Point | null>(null);
  const textDragRef = useRef<TextDragState | null>(null);
  const updateTextEditor = useCallback(
    (update: React.SetStateAction<TextEditorState | null>) => {
      const next =
        typeof update === 'function'
          ? update(textEditorStateRef.current)
          : update;
      textEditorStateRef.current = next;
      setTextEditor(next);
    },
    []
  );
  const [invertActive, setInvertActive] = useState(() => {
    try {
      return localStorage.getItem('universal-pdf-invert-colors') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const sync = () => {
      try {
        setInvertActive(localStorage.getItem('universal-pdf-invert-colors') === 'true');
      } catch {}
    };
    window.addEventListener('pdf-invert-colors-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('pdf-invert-colors-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  useEffect(() => {
    drawToolRef.current = drawTool;
    penColorRef.current = penColor;
    textColorRef.current = textColor;
    penSizeRef.current = penSize;
    eraserSizeRef.current = eraserSize;
    lassoModeRef.current = lassoMode;
    annotationTextSizeRef.current = annotationTextSize;
    onTextActionSelectRef.current = onTextActionSelect;
    onTextActionUpdateRef.current = onTextActionUpdate;
    onTextActionDeleteRef.current = onTextActionDelete;
    onReplacePageActionsRef.current = onReplacePageActions;
    onActionCompleteRef.current = onActionComplete;
    onDrawingActiveChangeRef.current = onDrawingActiveChange;
    allowTouchNavigationRef.current = allowTouchNavigation;
  }, [
    drawTool,
    penColor,
    textColor,
    penSize,
    eraserSize,
    lassoMode,
    annotationTextSize,
    onTextActionSelect,
    onTextActionUpdate,
    onTextActionDelete,
    onReplacePageActions,
    onActionComplete,
    onDrawingActiveChange,
    allowTouchNavigation,
  ]);

  useEffect(() => {
    restoredAnnotationRef.current = restoredAnnotation;
    getRestoredAnnotationRef.current = getRestoredAnnotation;
    appliedRestoreKeyRef.current = null;
  }, [getRestoredAnnotation, restoredAnnotation]);

  useEffect(() => {
    setPageHeight(pageWidth * (isBlankPage ? blankPageAspect : estimatedAspectRef.current));
    drawCtxRef.current = null;
    liveCtxRef.current = null;
    appliedRestoreKeyRef.current = null;
    const cached = pageRenderCacheKey
      ? getCachedPageRender(pageRenderCacheKey)
      : undefined;
    setPagePreview((previous) => {
      if (cached && pdfCacheKey) {
        return {
          pdfKey: pdfCacheKey,
          renderKey: pageRenderCacheKey,
          src: cached.dataUrl,
        };
      }
      return previous?.pdfKey === pdfCacheKey ? previous : null;
    });
  }, [pageNumber, pageWidth, displayWidth, pdfCacheKey, pageRenderCacheKey, isBlankPage, blankPageAspect]);

  const getDrawContext = useCallback((canvas: HTMLCanvasElement) => {
    if (!drawCtxRef.current) {
      drawCtxRef.current = canvas.getContext('2d', { alpha: true });
      if (drawCtxRef.current) configureInkContext(drawCtxRef.current);
    }
    return drawCtxRef.current;
  }, []);

  const getLiveContext = useCallback((canvas: HTMLCanvasElement) => {
    if (!liveCtxRef.current) {
      liveCtxRef.current = canvas.getContext('2d', { alpha: true });
      if (liveCtxRef.current) configureInkContext(liveCtxRef.current);
    }
    return liveCtxRef.current;
  }, []);

  const clearLiveCanvas = useCallback(() => {
    const live = liveCanvasRef.current;
    const ctx = live ? getLiveContext(live) : null;
    if (!live || !ctx) return;
    ctx.clearRect(0, 0, live.width, live.height);
  }, [getLiveContext]);

  const pdfPageWidthAtScale1 = useCallback(
    () => pdfPageWidthScale1Ref.current,
    []
  );

  const syncOverlayToPdfCanvas = useCallback(() => {
    const container = containerRef.current;
    const overlay = drawCanvasRef.current;
    if (!container || !overlay || isDrawing.current) return;

    const pdfCanvas = container.querySelector(
      'canvas.react-pdf__Page__canvas'
    ) as HTMLCanvasElement | null;
    if (!pdfCanvas) return;

    const aspect =
      pdfCanvas.width && pdfCanvas.height
        ? pdfCanvas.height / pdfCanvas.width
        : A4_ASPECT;
    onPageAspectMeasured?.(pageNumber, aspect);
    setPageHeight(pageWidth * aspect);

    const cssWidth = pdfCanvas.clientWidth || displayWidth;
    const pageCssHeight = pdfCanvas.clientHeight || cssWidth * aspect;
    // Match the PDF canvas raster so the vector strokes we re-draw are not
    // upscaled into a blurry overlay.
    const pageBuffer = annotationBufferSize(pdfCanvas.width, pdfCanvas.height);
    const bufferWidth = pageBuffer.width;
    let bufferHeight = pageBuffer.height;

    // Inline mode: grow the overlay downwards to cover the empty space below a
    // short page. The PDF page stays anchored at the canvas top-left, so only
    // the extra space below becomes drawable.
    const extra = fillContainer ? extraDrawHeight : 0;
    // Measure the on-screen zoom from the rendered PDF canvas rather than the
    // debounced zoom prop, so the extension tracks live pinch/scroll zooming.
    const renderedHeight = pdfCanvas.getBoundingClientRect().height;
    const onScreenScale =
      pageCssHeight > 0 && renderedHeight > 0
        ? Math.max(0.01, renderedHeight / pageCssHeight)
        : 1;
    let containerLayoutHeight = pageCssHeight;

    if (extra > 0) {
      containerLayoutHeight = pageCssHeight + extra / onScreenScale;
      bufferHeight = Math.max(
        bufferHeight,
        Math.round(bufferWidth * (containerLayoutHeight / cssWidth))
      );
    }

    // Only override the container height when we actually extend the page,
    // otherwise let it size naturally to the rendered PDF.
    container.style.height = extra > 0 ? `${containerLayoutHeight}px` : '';

    // Each ink layer is as large as the page raster (~24 MB), so only allocate
    // the ones that can be drawn on. Most pages are just being read.
    const syncCanvas = (canvas: HTMLCanvasElement, allocate: boolean) => {
      let resized = false;
      const targetWidth = allocate ? bufferWidth : 1;
      const targetHeight = allocate ? bufferHeight : 1;
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        resized = true;
      }
      canvas.style.top = `${pdfCanvas.offsetTop}px`;
      canvas.style.left = `${pdfCanvas.offsetLeft}px`;
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${containerLayoutHeight}px`;
      // Remember the real page-raster region so stroke scaling and undo/redo
      // stay tied to the page rather than the taller overlay canvas.
      if (allocate) setCanvasPageBuffer(canvas, pageBuffer.width, pageBuffer.height);
      return resized;
    };

    const stored =
      getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
    const hasInk = Boolean(stored && (stored.actions.length > 0 || stored.rasterFallback));
    if (syncCanvas(overlay, drawingEnabled || inkLayerNeeded || hasInk)) {
      drawCtxRef.current = null;
      appliedRestoreKeyRef.current = null;
    }
    const live = liveCanvasRef.current;
    if (live && syncCanvas(live, drawingEnabled)) {
      liveCtxRef.current = null;
    }
  }, [
    displayWidth,
    drawingEnabled,
    extraDrawHeight,
    fillContainer,
    inkLayerNeeded,
    onPageAspectMeasured,
    pageNumber,
    pageWidth,
  ]);

  const applyRestoredAnnotationToOverlay = useCallback(async () => {
    const stored =
      getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    
    const ctx = getDrawContext(canvas);
    if (!ctx) return;

    if (!stored) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      appliedRestoreKeyRef.current = null;
      return;
    }

    const restoreKey = `${canvas.width}x${canvas.height}:${stored.width}x${stored.height}:${stored.actions.length}:${stored.rasterFallback?.length ?? 0}`;
    if (appliedRestoreKeyRef.current === restoreKey) return;

    try {
      await applyStoredAnnotation(
        ctx,
        canvas,
        stored,
        pdfPageWidthScale1Ref.current
      );
      appliedRestoreKeyRef.current = restoreKey;
    } catch {
      appliedRestoreKeyRef.current = null;
    }
  }, [getDrawContext]);

  const handleRenderSuccess = (page?: { originalWidth?: number }) => {
    if (renderIdentityRef.current !== renderIdentity) return;
    if (page?.originalWidth && page.originalWidth > 0) {
      pdfPageWidthScale1Ref.current = page.originalWidth;
    }
    setRenderedIdentity(renderIdentity);
    setRenderedPdfIdentity(pdfIdentity);
    requestAnimationFrame(() => {
      syncOverlayToPdfCanvas();
      void applyRestoredAnnotationToOverlay();

      const canvas = containerRef.current?.querySelector(
        'canvas.react-pdf__Page__canvas'
      ) as HTMLCanvasElement | null;
      // The cached JPEGs feed the AI helpers and speed up revisiting a question;
      // neither applies to the document view, so skip the encode there.
      if (!canvas || !pageRenderCacheKey || !pdfCacheKey || mode !== 'inline') return;

      const previewKey = `${pdfCacheKey}|${pageNumber}`;
      if (encodedPreviewKeys.has(previewKey)) return;
      if (encodedPreviewKeys.size > 400) encodedPreviewKeys.clear();
      encodedPreviewKeys.add(previewKey);

      canvas.toBlob((blob) => {
        if (!blob) {
          console.warn(`Failed to cache PDF render for page ${pageNumber}`);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') {
            console.warn(`Failed to read cached PDF render for page ${pageNumber}`);
            return;
          }
          const entry = {
            dataUrl: reader.result,
            width: canvas.width,
            height: canvas.height,
          };
          setCachedPageRender(pageRenderCacheKey, entry);
          setPagePreview({
            pdfKey: pdfCacheKey,
            renderKey: pageRenderCacheKey,
            src: reader.result,
          });
        };
        reader.onerror = () => {
          console.warn(`Failed to read cached PDF render for page ${pageNumber}`);
        };
        reader.readAsDataURL(blob);
      }, 'image/jpeg', 0.82);
    });
  };

  useEffect(() => {
    if (!isBlankPage) return;
    const blankCanvas = containerRef.current?.querySelector(
      'canvas.react-pdf__Page__canvas'
    ) as HTMLCanvasElement | null;
    if (blankCanvas) {
      const targetW = Math.max(1, Math.round(displayWidth * outputDevicePixelRatio));
      const targetH = Math.max(1, Math.round(displayWidth * blankPageAspect * outputDevicePixelRatio));
      if (blankCanvas.width !== targetW || blankCanvas.height !== targetH) {
        blankCanvas.width = targetW;
        blankCanvas.height = targetH;
      }
      const ctx = blankCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
      }
    }
    pdfPageWidthScale1Ref.current = 595;
    setRenderedIdentity(renderIdentity);
    setRenderedPdfIdentity(pdfIdentity);
    requestAnimationFrame(() => {
      syncOverlayToPdfCanvas();
      void applyRestoredAnnotationToOverlay();
    });
  }, [
    isBlankPage,
    blankPageAspect,
    renderIdentity,
    pdfIdentity,
    displayWidth,
    outputDevicePixelRatio,
    syncOverlayToPdfCanvas,
    applyRestoredAnnotationToOverlay,
  ]);

  useEffect(() => {
    if (!rendered) return;
    syncOverlayToPdfCanvas();
    void applyRestoredAnnotationToOverlay();
  }, [rendered, drawingEnabled, restoredAnnotation, syncOverlayToPdfCanvas, applyRestoredAnnotationToOverlay]);

  // Measure the empty space below the page inside the scroll container so the
  // annotation surface can grow into it (inline mode only). Re-runs on layout
  // changes via a ResizeObserver on the scroll container.
  useEffect(() => {
    if (!fillContainer || !rendered) {
      setExtraDrawHeight(0);
      return;
    }

    const container = containerRef.current;
    const scroller = container?.closest(
      '[data-pdf-scroll-container]'
    ) as HTMLElement | null;
    if (!container || !scroller) return;

    let rafId: number | null = null;
    const measure = () => {
      rafId = null;
      const pdfCanvas = container.querySelector(
        'canvas.react-pdf__Page__canvas'
      ) as HTMLCanvasElement | null;
      if (!pdfCanvas) return;
      const pageRect = pdfCanvas.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      // Leave a small breathing gap so the surface stays inside the viewport
      // (and never triggers a scrollbar that would fight layout).
      const available = Math.max(0, Math.round(scrollerRect.bottom - 24 - pageRect.bottom));
      setExtraDrawHeight((previous) =>
        Math.abs(previous - available) > 1 ? available : previous
      );
    };
    const schedule = () => {
      if (rafId === null) rafId = requestAnimationFrame(measure);
    };

    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [displayWidth, fillContainer, pageWidth, rendered]);

  useEffect(() => {
    if (!rendered) return;
    const canvas = drawCanvasRef.current;
    onCanvasMount?.(pageNumber, canvas);
    return () => onCanvasMount?.(pageNumber, null);
  }, [pageNumber, rendered, onCanvasMount]);

  const commitAction = useCallback((vectorAction?: VectorAction) => {
    if (!didModify.current || !vectorAction) return;
    onActionCompleteRef.current?.(
      pageNumber,
      vectorAction,
      pdfPageWidthAtScale1()
    );
    didModify.current = false;
  }, [pageNumber, pdfPageWidthAtScale1]);

  const finishTextEditor = useCallback((save: boolean) => {
    const editor = textEditorRef.current;
    const text = editor?.value ?? '';
    const canvas = drawCanvasRef.current;
    const ctx = canvas ? getDrawContext(canvas) : null;
    const currentEditor = textEditorStateRef.current;
    const position = currentEditor?.position ?? textEditorPositionRef.current;
    if (!currentEditor) return;
    textEditorStateRef.current = null;
    let movedAction: VectorAction | null = null;
    if (
      save &&
      !currentEditor.editable &&
      currentEditor.actionIndex !== null &&
      canvas &&
      position
    ) {
      const stored =
        getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      const selectedAction = stored?.actions[currentEditor.actionIndex];
      if (selectedAction?.type === 'text' && stored) {
        const pageRaster = getCanvasPageBuffer(canvas) ?? canvas;
        const originalPosition = {
          x: selectedAction.position.x * (pageRaster.width / stored.width),
          y: selectedAction.position.y * (pageRaster.height / stored.height),
        };
        if (
          Math.abs(position.x - originalPosition.x) > 0.5 ||
          Math.abs(position.y - originalPosition.y) > 0.5
        ) {
          movedAction = { ...selectedAction, position };
          onTextActionUpdateRef.current?.(
            pageNumber,
            currentEditor.actionIndex,
            movedAction,
            pdfPageWidthAtScale1()
          );
        }
      }
    }
    if (
      save &&
      currentEditor.editable &&
      text.trim() &&
      canvas &&
      ctx &&
      position
    ) {
      const action: VectorAction = {
        type: 'text',
        position,
        text,
        color: textColorRef.current,
        size: annotationTextSizeRef.current,
        width: currentEditor.width,
      };
      if (currentEditor.actionIndex === null) {
        drawVectorText(ctx, action, action.position, canvas.width, pdfPageWidthAtScale1());
        onActionCompleteRef.current?.(pageNumber, action, pdfPageWidthAtScale1());
      } else {
        onTextActionUpdateRef.current?.(
          pageNumber,
          currentEditor.actionIndex,
          action,
          pdfPageWidthAtScale1()
        );
      }
    }
    if (
      save &&
      currentEditor.editable &&
      !text.trim() &&
      canvas &&
      currentEditor.actionIndex !== null
    ) {
      onTextActionDeleteRef.current?.(
        pageNumber,
        currentEditor.actionIndex,
        pdfPageWidthAtScale1()
      );
      onTextActionSelectRef.current?.(pageNumber, null, null, false);
      textEditorPositionRef.current = null;
      updateTextEditor(null);
      return;
    }
    if (canvas && ctx && currentEditor.actionIndex !== null) {
      if (
        !movedAction &&
        (!save || !currentEditor.editable || !text.trim())
      ) {
        const stored =
          getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
        if (stored) {
          void applyStoredAnnotation(
            ctx,
            canvas,
            stored,
            pdfPageWidthAtScale1()
          );
        }
      }
      const currentAction =
        movedAction ??
        (save && currentEditor.editable && text.trim() && position
          ? {
              type: 'text' as const,
              position,
              text,
              color: textColorRef.current,
              size: annotationTextSizeRef.current,
              width: currentEditor.width,
            }
          : (
              getRestoredAnnotationRef.current?.() ??
              restoredAnnotationRef.current
            )?.actions[currentEditor.actionIndex] ?? null);
      onTextActionSelectRef.current?.(
        pageNumber,
        currentEditor.actionIndex,
        currentAction,
        false
      );
    } else if (currentEditor.actionIndex === null) {
      onTextActionSelectRef.current?.(pageNumber, null, null, false);
    }
    textEditorPositionRef.current = null;
    updateTextEditor(null);
  }, [getDrawContext, pageNumber, pdfPageWidthAtScale1, updateTextEditor]);

  const isTextEditorOpen = textEditor !== null;
  useEffect(() => {
    if (isTextEditorOpen && textEditor?.editable) {
      textEditorRef.current?.focus();
    }
  }, [isTextEditorOpen, textEditor?.editable]);

  const cancelPendingFrame = useCallback(() => {
    if (pendingFrame.current !== null) {
      cancelAnimationFrame(pendingFrame.current);
      pendingFrame.current = null;
    }
  }, []);

  const cancelEraserPreview = useCallback(() => {
    if (eraserPreviewFrame.current !== null) {
      cancelAnimationFrame(eraserPreviewFrame.current);
      eraserPreviewFrame.current = null;
    }
  }, []);

  const paintLiveFreehand = useCallback(() => {
    const live = liveCanvasRef.current;
    const ctx = live ? getLiveContext(live) : null;
    const tool = drawToolRef.current;
    if (!live || !ctx || !isDrawing.current || tool !== 'pen') return;

    const points = strokePoints.current;
    if (points.length === 0) return;

    applyFreehandStyle(
      ctx,
      'pen',
      penColorRef.current,
      penSizeRef.current,
      eraserSizeRef.current,
      live,
      pdfPageWidthAtScale1()
    );
    if (points.length === 1) {
      drawDot(
        ctx,
        points[0],
        penSizeRef.current,
        penColorRef.current,
        live,
        pdfPageWidthAtScale1()
      );
      liveRenderedPointCount.current = 1;
    } else {
      liveRenderedPointCount.current = appendSmoothSegments(
        ctx,
        points,
        liveRenderedPointCount.current
      );
    }
    didModify.current = true;
  }, [getLiveContext, pdfPageWidthAtScale1]);

  const flushFreehandPoints = useCallback(() => {
    pendingFrame.current = null;
    paintLiveFreehand();
  }, [paintLiveFreehand]);

  const scheduleFreehandFlush = useCallback(() => {
    if (pendingFrame.current !== null) return;
    pendingFrame.current = requestAnimationFrame(flushFreehandPoints);
  }, [flushFreehandPoints]);

  const renderShapePreview = useCallback((point: Point) => {
    const live = liveCanvasRef.current;
    const ctx = live ? getLiveContext(live) : null;
    const tool = drawToolRef.current;
    if (!live || !ctx || !shapeStart.current || !isShapeTool(tool)) return;

    ctx.clearRect(0, 0, live.width, live.height);
    drawShape(
      ctx,
      tool,
      shapeStart.current.x,
      shapeStart.current.y,
      point.x,
      point.y,
      penColorRef.current,
      penSizeRef.current,
      live,
      pdfPageWidthAtScale1()
    );
    lastPoint.current = point;
    didModify.current = true;
  }, [getLiveContext, pdfPageWidthAtScale1]);

  const scheduleShapePreview = useCallback((point: Point) => {
    pendingShapePoint.current = point;
    if (shapePreviewFrame.current !== null) return;

    shapePreviewFrame.current = requestAnimationFrame(() => {
      shapePreviewFrame.current = null;
      const previewPoint = pendingShapePoint.current;
      if (previewPoint) {
        renderShapePreview(previewPoint);
      }
    });
  }, [renderShapePreview]);

  const finishFreehandStroke = useCallback((ctx: CanvasRenderingContext2D) => {
    const canvas = drawCanvasRef.current;
    const points = strokePoints.current;
    if (points.length === 0 || !canvas) return;

    const tool = drawToolRef.current;
    if (!isFreehandTool(tool)) return;
    if (tool === 'eraser') {
      didModify.current = true;
      return;
    }

    applyFreehandStyle(
      ctx,
      tool,
      penColorRef.current,
      penSizeRef.current,
      eraserSizeRef.current,
      canvas,
      pdfPageWidthAtScale1()
    );

    if (points.length === 1) {
      drawDot(
        ctx,
        points[0],
        penSizeRef.current,
        penColorRef.current,
        canvas,
        pdfPageWidthAtScale1()
      );
    } else {
      strokeSmoothPolyline(ctx, points);
    }
    clearLiveCanvas();
    didModify.current = true;
  }, [clearLiveCanvas, pdfPageWidthAtScale1]);

  const finishDrawing = useCallback(() => {
    if (!isDrawing.current) return;

    cancelPendingFrame();
    cancelEraserPreview();

    if (shapePreviewFrame.current !== null) {
      cancelAnimationFrame(shapePreviewFrame.current);
      shapePreviewFrame.current = null;
    }
    if (pendingShapePoint.current) {
      lastPoint.current = pendingShapePoint.current;
      pendingShapePoint.current = null;
    }

    const canvas = drawCanvasRef.current;
    const ctx = canvas ? getDrawContext(canvas) : null;
    const tool = drawToolRef.current;

    if (canvas && ctx && isShapeTool(tool) && shapeStart.current && lastPoint.current) {
      let startPt = shapeStart.current;
      let endPt = lastPoint.current;
      if (tool === 'check' && Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) < 4) {
        const half = Math.max(8, canvas.width * 0.012);
        startPt = { x: startPt.x - half, y: startPt.y - half };
        endPt = { x: startPt.x + half * 2, y: startPt.y + half * 2 };
        shapeStart.current = startPt;
        lastPoint.current = endPt;
      }
      drawShape(
        ctx,
        tool,
        startPt.x,
        startPt.y,
        endPt.x,
        endPt.y,
        penColorRef.current,
        penSizeRef.current,
        canvas,
        pdfPageWidthAtScale1()
      );
      clearLiveCanvas();
      didModify.current = true;
    } else if (canvas && ctx && (tool === 'pen' || tool === 'eraser')) {
      finishFreehandStroke(ctx);
    }

    let vectorAction: VectorAction | undefined;
    if (canvas && didModify.current) {
      if (isShapeTool(tool) && shapeStart.current && lastPoint.current) {
        vectorAction = {
          type: tool,
          start: shapeStart.current,
          end: lastPoint.current,
          color: penColorRef.current,
          size: penSizeRef.current,
        };
      } else if (isFreehandTool(tool) && strokePoints.current.length > 0) {
        vectorAction = {
          type: 'freehand',
          tool,
          points: strokePoints.current.slice(),
          color: penColorRef.current,
          size: tool === 'pen' ? penSizeRef.current : eraserSizeRef.current,
        };
      }
    }

    if (
      canvas &&
      ctx &&
      vectorAction?.type === 'freehand' &&
      vectorAction.tool === 'eraser'
    ) {
      const stored =
        getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      const pageBuffer = getCanvasPageBuffer(canvas);
      const pageW = pageBuffer?.width ?? stored?.pageBufferWidth ?? canvas.width;
      const pageH = pageBuffer?.height ?? stored?.pageBufferHeight ?? canvas.height;
      const storedWidth = stored?.width ?? pageW;
      const storedHeight = stored?.height ?? pageH;
      const scaleX = storedWidth / pageW;
      const scaleY = storedHeight / pageH;
      const storedEraser = {
        ...vectorAction,
        points: vectorAction.points.map((point) => ({
          x: point.x * scaleX,
          y: point.y * scaleY,
        })),
      };
      const actions = eraseIntersectingVectorActions(
        stored?.actions ?? [],
        storedEraser,
        storedWidth,
        pdfPageWidthAtScale1()
      );
      if (stored?.rasterFallback) {
        actions.push(storedEraser);
        void applyStoredAnnotation(
          ctx,
          canvas,
          {
            width: storedWidth,
            height: storedHeight,
            actions,
            pdfPageWidthAtScale1: pdfPageWidthAtScale1(),
            rasterFallback: stored.rasterFallback,
          },
          pdfPageWidthAtScale1()
        );
      } else {
        redrawAfterVectorErase(
          ctx,
          canvas,
          stored?.actions ?? [],
          actions,
          storedWidth,
          storedHeight,
          pdfPageWidthAtScale1()
        );
      }
    }

    const pointerCanvas = drawCanvasRef.current;
    if (pointerCanvas && activePointerId.current !== null) {
      try {
        pointerCanvas.releasePointerCapture(activePointerId.current);
      } catch {
        // Pointer may already be released.
      }
    }

    isDrawing.current = false;
    activePointerId.current = null;
    lastPoint.current = null;
    strokePoints.current = [];
    shapeStart.current = null;
    canvasMetrics.current = null;
    onDrawingActiveChangeRef.current?.(pageNumber, false);
    commitAction(vectorAction);
  }, [cancelEraserPreview, cancelPendingFrame, clearLiveCanvas, commitAction, finishFreehandStroke, getDrawContext, pageNumber, pdfPageWidthAtScale1]);

  const renderLiveVectorErase = useCallback(() => {
    const canvas = drawCanvasRef.current;
    const ctx = canvas ? getDrawContext(canvas) : null;
    const stored =
      getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
    if (
      !canvas ||
      !ctx ||
      !stored ||
      stored.rasterFallback ||
      strokePoints.current.length === 0
    ) {
      return;
    }

    const pageBuffer = getCanvasPageBuffer(canvas);
    const pageW = pageBuffer?.width ?? stored.pageBufferWidth ?? canvas.width;
    const pageH = pageBuffer?.height ?? stored.pageBufferHeight ?? canvas.height;
    const scaleX = stored.width ? stored.width / pageW : 1;
    const scaleY = stored.height ? stored.height / pageH : 1;
    const eraser = {
      type: 'freehand' as const,
      tool: 'eraser' as const,
      points: strokePoints.current.map((point) => ({
        x: point.x * scaleX,
        y: point.y * scaleY,
      })),
      color: penColorRef.current,
      size: eraserSizeRef.current,
    };
    const remainingActions = eraseIntersectingVectorActions(
      stored.actions,
      eraser,
      stored.width,
      pdfPageWidthAtScale1()
    );
    redrawAfterVectorErase(
      ctx,
      canvas,
      stored.actions,
      remainingActions,
      stored.width,
      stored.height,
      pdfPageWidthAtScale1()
    );
  }, [getDrawContext, pdfPageWidthAtScale1]);

  const scheduleEraserPreview = useCallback(() => {
    if (eraserPreviewFrame.current !== null) return;
    eraserPreviewFrame.current = requestAnimationFrame(() => {
      eraserPreviewFrame.current = null;
      if (isDrawing.current && drawToolRef.current === 'eraser') {
        renderLiveVectorErase();
      }
    });
  }, [renderLiveVectorErase]);

  const addFreehandPoint = useCallback((rawPoint: Point) => {
    const points = strokePoints.current;
    const last = points[points.length - 1];
    let point = rawPoint;
    if (last) {
      const dx = rawPoint.x - last.x;
      const dy = rawPoint.y - last.y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq < FREEHAND_MIN_DISTANCE_SQ) return;
      // Smooth slow movement to kill jitter, but follow fast strokes exactly.
      const alpha =
        distanceSq >= FREEHAND_SMOOTHING_CUTOFF_SQ ? 1 : FREEHAND_SMOOTHING;
      point = { x: last.x + dx * alpha, y: last.y + dy * alpha };
    }

    points.push(point);
    lastPoint.current = point;
    const tool = drawToolRef.current;
    if (tool === 'eraser') {
      const canvas = drawCanvasRef.current;
      const ctx = canvas ? getDrawContext(canvas) : null;
      const stored =
        getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      if (canvas && ctx && last && stored?.rasterFallback) {
        applyFreehandStyle(
          ctx,
          'eraser',
          penColorRef.current,
          penSizeRef.current,
          eraserSizeRef.current,
          canvas,
          pdfPageWidthAtScale1()
        );
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      }
      if (stored && !stored.rasterFallback && stored.actions.length > 0) {
        scheduleEraserPreview();
      }
    }

    if (tool === 'pen') {
      scheduleFreehandFlush();
    }
  }, [getDrawContext, pdfPageWidthAtScale1, scheduleEraserPreview, scheduleFreehandFlush]);

  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas || !rendered || !drawingEnabled) return;

    const openTextEditorAtPoint = (clientX: number, clientY: number) => {
      finishTextEditor(true);
      const metrics = readCanvasMetrics(canvas);
      const point = getCanvasCoordsFromClient(clientX, clientY, metrics);
      const ctx = getDrawContext(canvas);
      const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      // Measure against the page raster; the canvas can be taller than the page.
      const pageRaster = getCanvasPageBuffer(canvas) ?? canvas;
      const scaleX = stored?.width ? pageRaster.width / stored.width : 1;
      const scaleY = stored?.height ? pageRaster.height / stored.height : 1;
      let selectedTextIndex = -1;
      if (ctx && stored) {
        for (let index = stored.actions.length - 1; index >= 0; index -= 1) {
          const action = stored.actions[index];
          if (action.type !== 'text') continue;
          const scaledPosition = {
            x: action.position.x * scaleX,
            y: action.position.y * scaleY,
          };
          if (
            isPointOnVectorText(
              ctx,
              action,
              scaledPosition,
              point,
              canvas.width,
              pdfPageWidthAtScale1()
            )
          ) {
            selectedTextIndex = index;
            break;
          }
        }
      }
      if (selectedTextIndex >= 0 && stored) {
        const action = stored.actions[selectedTextIndex];
        if (action.type !== 'text') return;
        const scaledPosition = {
          x: action.position.x * scaleX,
          y: action.position.y * scaleY,
        };
        const bounds = ctx
          ? getVectorTextBounds(
              ctx,
              action,
              scaledPosition,
              canvas.width,
              pdfPageWidthAtScale1()
            )
          : null;
        const pdfUnitsPerCanvasPixel =
          pdfPageWidthAtScale1() / canvas.width;
        const editorWidth =
          action.width ??
          Math.max(32, (bounds?.width ?? 180) * pdfUnitsPerCanvasPixel);
        const editorActionIndex = selectedTextIndex;
        const pageWithSelectedTextRemoved: StoredAnnotationPage = {
          width: stored.width,
          height: stored.height,
          actions: stored.actions.filter((_, index) => index !== editorActionIndex),
          ...(stored.pdfPageWidthAtScale1
            ? { pdfPageWidthAtScale1: stored.pdfPageWidthAtScale1 }
            : {}),
          ...(stored.rasterFallback
            ? { rasterFallback: stored.rasterFallback }
            : {}),
        };
        if (ctx) {
          void applyStoredAnnotation(
            ctx,
            canvas,
            pageWithSelectedTextRemoved,
            pdfPageWidthAtScale1()
          );
        }
        textEditorPositionRef.current = scaledPosition;
        onTextActionSelectRef.current?.(pageNumber, selectedTextIndex, {
          ...action,
          position: scaledPosition,
        }, true);
        updateTextEditor({
          position: scaledPosition,
          left: canvas.offsetLeft + scaledPosition.x * (canvas.clientWidth / canvas.width),
          top: canvas.offsetTop + scaledPosition.y * (canvas.clientHeight / canvas.height),
          text: action.text,
          actionIndex: selectedTextIndex,
          width: editorWidth,
          editable: false,
        });
        return;
      }
      textEditorPositionRef.current = point;
      onTextActionSelectRef.current?.(pageNumber, null, null, true);
      updateTextEditor({
        position: point,
        left: canvas.offsetLeft + point.x * (canvas.clientWidth / canvas.width),
        top: canvas.offsetTop + point.y * (canvas.clientHeight / canvas.height),
        text: '',
        actionIndex: null,
        width: 180,
        editable: true,
      });
    };

    const startStrokeAtPoint = (clientX: number, clientY: number) => {
      canvasMetrics.current = readCanvasMetrics(canvas);

      isDrawing.current = true;
      didModify.current = false;
      onDrawingActiveChangeRef.current?.(pageNumber, true);

      const tool = drawToolRef.current;
      const point = getCanvasCoordsFromClient(clientX, clientY, canvasMetrics.current);
      lastPoint.current = point;
      strokePoints.current = [point];
      liveRenderedPointCount.current = 0;
      clearLiveCanvas();

      if (isShapeTool(tool)) {
        shapeStart.current = point;
      } else if (tool === 'eraser') {
        const stored =
          getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
        const eraserContext = getDrawContext(canvas);
        if (stored?.rasterFallback && eraserContext) {
          applyFreehandStyle(
            eraserContext,
            'eraser',
            penColorRef.current,
            penSizeRef.current,
            eraserSizeRef.current,
            canvas,
            pdfPageWidthAtScale1()
          );
          eraserContext.beginPath();
          eraserContext.arc(
            point.x,
            point.y,
            eraserContext.lineWidth / 2,
            0,
            2 * Math.PI
          );
          eraserContext.fill();
          eraserContext.globalCompositeOperation = 'source-over';
        }
        renderLiveVectorErase();
      }
    };

    const getLassoScale = (stored: StoredAnnotationPage | null | undefined) => {
      const pageBuffer = getCanvasPageBuffer(canvas);
      const pageW = pageBuffer?.width ?? stored?.pageBufferWidth ?? canvas.width;
      const pageH = pageBuffer?.height ?? stored?.pageBufferHeight ?? canvas.height;
      const storedW = stored?.width && stored.width > 0 ? stored.width : pageW;
      const storedH = stored?.height && stored.height > 0 ? stored.height : pageH;
      return {
        pageW,
        pageH,
        storedW,
        storedH,
        scaleX: storedW / pageW,
        scaleY: storedH / pageH,
        toCanvasX: pageW / storedW,
        toCanvasY: pageH / storedH,
      };
    };

    const renderLassoPath = (points: Point[]) => {
      const live = liveCanvasRef.current;
      const liveCtx = live ? getLiveContext(live) : null;
      if (!live || !liveCtx) return;
      liveCtx.clearRect(0, 0, live.width, live.height);
      if (points.length === 0) return;
      liveCtx.save();
      liveCtx.strokeStyle = '#2563eb';
      liveCtx.lineWidth = Math.max(2, live.width / 380);
      liveCtx.lineCap = 'round';
      liveCtx.lineJoin = 'round';
      liveCtx.setLineDash([7, 5]);
      liveCtx.beginPath();
      if (points.length === 1) {
        liveCtx.arc(points[0].x, points[0].y, liveCtx.lineWidth, 0, 2 * Math.PI);
        liveCtx.fillStyle = '#2563eb';
        liveCtx.fill();
      } else {
        liveCtx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
          liveCtx.lineTo(points[i].x, points[i].y);
        }
        liveCtx.stroke();
      }
      liveCtx.restore();
    };

    const startLassoAtPoint = (clientX: number, clientY: number, pointerId: number) => {
      canvasMetrics.current = readCanvasMetrics(canvas);
      const point = getCanvasCoordsFromClient(clientX, clientY, canvasMetrics.current);
      const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      const { scaleX, scaleY } = getLassoScale(stored);
      const storedPt = { x: point.x * scaleX, y: point.y * scaleY };
      const currentSel = lassoSelectionRef.current;
      const pad = 12 * scaleX;
      const cornerPad = 16 * scaleX;
      if (
        currentSel &&
        Math.hypot(storedPt.x - currentSel.bounds.maxX, storedPt.y - currentSel.bounds.maxY) <= cornerPad
      ) {
        lassoDragRef.current = {
          mode: 'scaling',
          pointerId,
          startStored: storedPt,
          lastDx: 0,
          lastDy: 0,
          lastScale: 1,
          startAngle: 0,
          lastAngle: 0,
        };
        isDrawing.current = true;
        onDrawingActiveChangeRef.current?.(pageNumber, true);
        return;
      }
      if (
        currentSel &&
        storedPt.x >= currentSel.bounds.minX - pad &&
        storedPt.x <= currentSel.bounds.maxX + pad &&
        storedPt.y >= currentSel.bounds.minY - pad &&
        storedPt.y <= currentSel.bounds.maxY + pad
      ) {
        lassoDragRef.current = {
          mode: 'moving',
          pointerId,
          startStored: storedPt,
          lastDx: 0,
          lastDy: 0,
          lastScale: 1,
          startAngle: 0,
          lastAngle: 0,
        };
        isDrawing.current = true;
        onDrawingActiveChangeRef.current?.(pageNumber, true);
        return;
      }

      setLassoSelection(null);
      strokePoints.current = [point];
      lassoDragRef.current = {
        mode: 'selecting',
        pointerId,
        startStored: storedPt,
        lastDx: 0,
        lastDy: 0,
        lastScale: 1,
        startAngle: 0,
        lastAngle: 0,
      };
      isDrawing.current = true;
      onDrawingActiveChangeRef.current?.(pageNumber, true);
      renderLassoPath([point]);
    };

    const moveLassoAtPoint = (clientX: number, clientY: number) => {
      const drag = lassoDragRef.current;
      if (!drag) return;
      const metrics = canvasMetrics.current ?? readCanvasMetrics(canvas);
      canvasMetrics.current = metrics;
      const point = getCanvasCoordsFromClient(clientX, clientY, metrics);

      if (drag.mode === 'selecting') {
        const last = strokePoints.current[strokePoints.current.length - 1];
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < 3) return;
        strokePoints.current.push(point);
        renderLassoPath(strokePoints.current);
        return;
      }

      const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      const sel = lassoSelectionRef.current;
      const live = liveCanvasRef.current;
      const liveCtx = live ? getLiveContext(live) : null;
      const drawCtx = getDrawContext(canvas);
      if (!stored || !sel || !live || !liveCtx || !drawCtx) return;

      const { scaleX, scaleY, toCanvasX, toCanvasY, storedW } = getLassoScale(stored);
      const curStored = { x: point.x * scaleX, y: point.y * scaleY };
      if (!drag.unselectedPainted) {
        drag.unselectedPainted = true;
        const selectedSet = new Set(sel.indices);
        const unselected = stored.actions.filter((_, idx) => !selectedSet.has(idx));
        void applyStoredAnnotation(
          drawCtx,
          canvas,
          { ...stored, actions: unselected },
          pdfPageWidthAtScale1()
        );
      }

      liveCtx.clearRect(0, 0, live.width, live.height);
      const coordScale = storedW / pdfPageWidthAtScale1();

      if (drag.mode === 'rotating') {
        const cx = (sel.bounds.minX + sel.bounds.maxX) / 2;
        const cy = (sel.bounds.minY + sel.bounds.maxY) / 2;
        const angle = Math.atan2(curStored.y - cy, curStored.x - cx) - drag.startAngle;
        drag.lastAngle = angle;

        for (const idx of sel.indices) {
          const action = stored.actions[idx];
          if (!action) continue;
          const transformed = rotateVectorAction(action, cx, cy, angle, coordScale);
          const scaled: VectorAction =
            transformed.type === 'freehand'
              ? { ...transformed, points: transformed.points.map((p) => ({ x: p.x * toCanvasX, y: p.y * toCanvasY })) }
              : transformed.type === 'text'
                ? { ...transformed, position: { x: transformed.position.x * toCanvasX, y: transformed.position.y * toCanvasY } }
                : {
                    ...transformed,
                    start: { x: transformed.start.x * toCanvasX, y: transformed.start.y * toCanvasY },
                    end: { x: transformed.end.x * toCanvasX, y: transformed.end.y * toCanvasY },
                  };
          drawVectorActionOnCanvas(liveCtx, live, scaled, pdfPageWidthAtScale1());
        }
        liveCtx.save();
        liveCtx.translate(cx * toCanvasX, cy * toCanvasY);
        liveCtx.rotate(angle);
        liveCtx.strokeStyle = '#2563eb';
        liveCtx.lineWidth = Math.max(1.5, live.width / 450);
        liveCtx.setLineDash([6, 4]);
        liveCtx.strokeRect(
          (sel.bounds.minX - cx) * toCanvasX,
          (sel.bounds.minY - cy) * toCanvasY,
          (sel.bounds.maxX - sel.bounds.minX) * toCanvasX,
          (sel.bounds.maxY - sel.bounds.minY) * toCanvasY
        );
        liveCtx.restore();
        return;
      }

      if (drag.mode === 'scaling') {
        const originX = sel.bounds.minX;
        const originY = sel.bounds.minY;
        const origW = Math.max(12, sel.bounds.maxX - sel.bounds.minX);
        const origH = Math.max(12, sel.bounds.maxY - sel.bounds.minY);
        const rawScale =
          ((curStored.x - originX) * origW + (curStored.y - originY) * origH) /
          (origW * origW + origH * origH);
        const scale = Math.max(0.15, Math.min(10, rawScale));
        drag.lastScale = scale;

        for (const idx of sel.indices) {
          const action = stored.actions[idx];
          if (!action) continue;
          const transformed = scaleVectorAction(action, originX, originY, scale);
          const scaled: VectorAction =
            transformed.type === 'freehand'
              ? { ...transformed, points: transformed.points.map((p) => ({ x: p.x * toCanvasX, y: p.y * toCanvasY })) }
              : transformed.type === 'text'
                ? { ...transformed, position: { x: transformed.position.x * toCanvasX, y: transformed.position.y * toCanvasY } }
                : {
                    ...transformed,
                    start: { x: transformed.start.x * toCanvasX, y: transformed.start.y * toCanvasY },
                    end: { x: transformed.end.x * toCanvasX, y: transformed.end.y * toCanvasY },
                  };
          drawVectorActionOnCanvas(liveCtx, live, scaled, pdfPageWidthAtScale1());
        }
        liveCtx.save();
        liveCtx.strokeStyle = '#2563eb';
        liveCtx.lineWidth = Math.max(1.5, live.width / 450);
        liveCtx.setLineDash([6, 4]);
        liveCtx.strokeRect(
          originX * toCanvasX,
          originY * toCanvasY,
          (sel.bounds.maxX - originX) * scale * toCanvasX,
          (sel.bounds.maxY - originY) * scale * toCanvasY
        );
        liveCtx.restore();
        return;
      }

      const dx = curStored.x - drag.startStored.x;
      const dy = curStored.y - drag.startStored.y;
      drag.lastDx = dx;
      drag.lastDy = dy;

      for (const idx of sel.indices) {
        const action = stored.actions[idx];
        if (!action) continue;
        const moved = translateVectorAction(action, dx, dy);
        // Scale moved action into live canvas coordinates before drawing.
        const scaled: VectorAction =
          moved.type === 'freehand'
            ? { ...moved, points: moved.points.map((p) => ({ x: p.x * toCanvasX, y: p.y * toCanvasY })) }
            : moved.type === 'text'
              ? { ...moved, position: { x: moved.position.x * toCanvasX, y: moved.position.y * toCanvasY } }
              : {
                  ...moved,
                  start: { x: moved.start.x * toCanvasX, y: moved.start.y * toCanvasY },
                  end: { x: moved.end.x * toCanvasX, y: moved.end.y * toCanvasY },
                };
        drawVectorActionOnCanvas(liveCtx, live, scaled, pdfPageWidthAtScale1());
      }
      liveCtx.save();
      liveCtx.strokeStyle = '#2563eb';
      liveCtx.lineWidth = Math.max(1.5, live.width / 450);
      liveCtx.setLineDash([6, 4]);
      liveCtx.strokeRect(
        (sel.bounds.minX + dx) * toCanvasX,
        (sel.bounds.minY + dy) * toCanvasY,
        (sel.bounds.maxX - sel.bounds.minX) * toCanvasX,
        (sel.bounds.maxY - sel.bounds.minY) * toCanvasY
      );
      liveCtx.restore();
    };

    const finishLasso = () => {
      const drag = lassoDragRef.current;
      if (!drag) return;
      lassoDragRef.current = null;
      isDrawing.current = false;
      activePointerId.current = null;
      canvasMetrics.current = null;
      onDrawingActiveChangeRef.current?.(pageNumber, false);
      clearLiveCanvas();

      const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
      if (!stored) {
        strokePoints.current = [];
        return;
      }

      if (drag.mode === 'selecting') {
        const { scaleX, scaleY, storedW, storedH } = getLassoScale(stored);
        const lassoStored = strokePoints.current.map((p) => ({
          x: p.x * scaleX,
          y: p.y * scaleY,
        }));
        strokePoints.current = [];
        const coordScale = storedW / pdfPageWidthAtScale1();
        const hitRadius = Math.max(10 * scaleX, 10);
        const indices = selectVectorActionsByLasso(
          stored.actions,
          lassoStored,
          coordScale,
          hitRadius,
          lassoModeRef.current
        );
        if (indices.length > 0) {
          const bounds = getVectorActionsBounds(stored.actions, indices, coordScale);
          if (bounds) {
            setLassoSelection({
              indices,
              bounds,
              storedWidth: storedW,
              storedHeight: storedH,
            });
          }
        }
        return;
      }

      const sel = lassoSelectionRef.current;
      if (!sel) return;
      const restoreIfUnchanged = () => {
        if (!drag.unselectedPainted) return;
        const drawCtx = getDrawContext(canvas);
        if (drawCtx) {
          void applyStoredAnnotation(drawCtx, canvas, stored, pdfPageWidthAtScale1());
        }
      };
      if (drag.mode === 'rotating') {
        const angle = drag.lastAngle;
        if (Math.abs(angle) > 0.01) {
          const cx = (sel.bounds.minX + sel.bounds.maxX) / 2;
          const cy = (sel.bounds.minY + sel.bounds.maxY) / 2;
          const coordScale = stored.width / pdfPageWidthAtScale1();
          const selectedSet = new Set(sel.indices);
          const nextActions = stored.actions.map((action, idx) =>
            selectedSet.has(idx) ? rotateVectorAction(action, cx, cy, angle, coordScale) : action
          );
          onReplacePageActionsRef.current?.(pageNumber, nextActions, pdfPageWidthAtScale1());
          const newBounds = getVectorActionsBounds(nextActions, sel.indices, coordScale);
          if (newBounds) {
            setLassoSelection({ ...sel, bounds: newBounds });
          }
        } else {
          restoreIfUnchanged();
        }
        return;
      }
      if (drag.mode === 'scaling') {
        const s = drag.lastScale;
        if (Math.abs(s - 1) > 0.01) {
          const originX = sel.bounds.minX;
          const originY = sel.bounds.minY;
          const selectedSet = new Set(sel.indices);
          const nextActions = stored.actions.map((action, idx) =>
            selectedSet.has(idx) ? scaleVectorAction(action, originX, originY, s) : action
          );
          onReplacePageActionsRef.current?.(pageNumber, nextActions, pdfPageWidthAtScale1());
          const coordScale = stored.width / pdfPageWidthAtScale1();
          const newBounds = getVectorActionsBounds(nextActions, sel.indices, coordScale);
          setLassoSelection({
            ...sel,
            bounds: newBounds ?? {
              minX: originX,
              minY: originY,
              maxX: originX + (sel.bounds.maxX - originX) * s,
              maxY: originY + (sel.bounds.maxY - originY) * s,
            },
          });
        } else {
          restoreIfUnchanged();
        }
        return;
      }

      const { lastDx, lastDy } = drag;
      if (Math.abs(lastDx) > 0.5 || Math.abs(lastDy) > 0.5) {
        const selectedSet = new Set(sel.indices);
        const nextActions = stored.actions.map((action, idx) =>
          selectedSet.has(idx) ? translateVectorAction(action, lastDx, lastDy) : action
        );
        onReplacePageActionsRef.current?.(pageNumber, nextActions, pdfPageWidthAtScale1());
        setLassoSelection({
          ...sel,
          bounds: {
            minX: sel.bounds.minX + lastDx,
            minY: sel.bounds.minY + lastDy,
            maxX: sel.bounds.maxX + lastDx,
            maxY: sel.bounds.maxY + lastDy,
          },
        });
      } else {
        restoreIfUnchanged();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== undefined && e.button !== 0 && e.button !== -1) return;
      if (!shouldAnnotateWithPointer(e, allowTouchNavigationRef.current)) return;

      e.preventDefault();
      if (drawToolRef.current === 'text') {
        openTextEditorAtPoint(e.clientX, e.clientY);
        return;
      }
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Safe fallback if setPointerCapture fails on certain browsers
      }
      activePointerId.current = e.pointerId;
      if (drawToolRef.current === 'lasso') {
        startLassoAtPoint(e.clientX, e.clientY, e.pointerId);
        return;
      }
      startStrokeAtPoint(e.clientX, e.clientY);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isDrawing.current) return;
      if (activePointerId.current !== null && activePointerId.current !== e.pointerId) return;

      if (drawToolRef.current === 'lasso' && lassoDragRef.current) {
        moveLassoAtPoint(e.clientX, e.clientY);
        return;
      }

      const metrics = canvasMetrics.current ?? readCanvasMetrics(canvas);
      canvasMetrics.current = metrics;

      const tool = drawToolRef.current;
      if (isShapeTool(tool)) {
        scheduleShapePreview(getCanvasCoordsFromClient(e.clientX, e.clientY, metrics));
        return;
      }

      if (tool !== 'pen' && tool !== 'eraser') return;

      let events = [e];
      if (typeof e.getCoalescedEvents === 'function') {
        try {
          const coalesced = e.getCoalescedEvents();
          if (coalesced && coalesced.length > 0) {
            events = coalesced;
          }
        } catch {
          events = [e];
        }
      }

      for (const event of events) {
        addFreehandPoint(getCanvasCoordsFromClient(event.clientX, event.clientY, metrics));
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (activePointerId.current !== null && activePointerId.current !== e.pointerId) return;
      if (drawToolRef.current === 'lasso' && lassoDragRef.current) {
        try {
          if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
        finishLasso();
        return;
      }
      finishDrawing();
    };

    // Standard Mouse event fallbacks for browsers with partial pointer event implementations
    const handleMouseDown = (e: MouseEvent) => {
      if (isDrawing.current) return;
      if (e.button !== 0) return;

      e.preventDefault();
      if (drawToolRef.current === 'text') {
        openTextEditorAtPoint(e.clientX, e.clientY);
        return;
      }
      startStrokeAtPoint(e.clientX, e.clientY);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDrawing.current) return;

      const metrics = canvasMetrics.current ?? readCanvasMetrics(canvas);
      canvasMetrics.current = metrics;

      const tool = drawToolRef.current;
      if (isShapeTool(tool)) {
        scheduleShapePreview(getCanvasCoordsFromClient(e.clientX, e.clientY, metrics));
        return;
      }

      if (tool !== 'pen' && tool !== 'eraser') return;

      addFreehandPoint(getCanvasCoordsFromClient(e.clientX, e.clientY, metrics));
    };

    const handleMouseUp = () => {
      if (isDrawing.current) {
        finishDrawing();
      }
    };

    if (window.PointerEvent) {
      const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
      canvas.addEventListener('pointerdown', handlePointerDown);
      canvas.addEventListener(moveEvent, handlePointerMove as EventListener);
      canvas.addEventListener('pointerup', handlePointerUp);
      canvas.addEventListener('pointercancel', handlePointerUp);
    } else {
      canvas.addEventListener('mousedown', handleMouseDown);
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      if (window.PointerEvent) {
        const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
        canvas.removeEventListener('pointerdown', handlePointerDown);
        canvas.removeEventListener(moveEvent, handlePointerMove as EventListener);
        canvas.removeEventListener('pointerup', handlePointerUp);
        canvas.removeEventListener('pointercancel', handlePointerUp);
      } else {
        canvas.removeEventListener('mousedown', handleMouseDown);
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      }
      cancelEraserPreview();
      cancelPendingFrame();
      if (shapePreviewFrame.current !== null) {
        cancelAnimationFrame(shapePreviewFrame.current);
        shapePreviewFrame.current = null;
      }
    };
  }, [
    addFreehandPoint,
    cancelEraserPreview,
    cancelPendingFrame,
    clearLiveCanvas,
    drawingEnabled,
    finishDrawing,
    getDrawContext,
    renderLiveVectorErase,
    scheduleShapePreview,
    rendered,
    finishTextEditor,
    pdfPageWidthAtScale1,
    updateTextEditor,
  ]);

  useEffect(() => {
    if (!drawingEnabled) {
      cancelEraserPreview();
      cancelPendingFrame();
      if (shapePreviewFrame.current !== null) {
        cancelAnimationFrame(shapePreviewFrame.current);
        shapePreviewFrame.current = null;
      }
      pendingShapePoint.current = null;
      if (isDrawing.current) {
        onDrawingActiveChangeRef.current?.(pageNumber, false);
      }
      isDrawing.current = false;
      lastPoint.current = null;
      strokePoints.current = [];
      activePointerId.current = null;
      shapeStart.current = null;
      canvasMetrics.current = null;
      clearLiveCanvas();
      didModify.current = false;
    }
  }, [cancelEraserPreview, cancelPendingFrame, clearLiveCanvas, drawingEnabled, pageNumber]);

  useEffect(() => {
    if (!drawingEnabled || drawTool !== 'text') {
      textEditorPositionRef.current = null;
      updateTextEditor(null);
    }
    if (!drawingEnabled || drawTool !== 'lasso') {
      setLassoSelection(null);
      lassoDragRef.current = null;
    }
  }, [drawTool, drawingEnabled, updateTextEditor]);

  const cursorClass = !drawingEnabled
    ? 'pointer-events-none'
    : drawTool === 'eraser'
      ? 'cursor-cell'
      : drawTool === 'text'
        ? 'cursor-text'
        : 'cursor-crosshair';

  return (
    <div
      className="relative mx-auto scroll-mt-4"
      style={{
        width: `calc(${pageWidth}px * var(--pdf-zoom, 1))`,
        height: `calc(${pageHeight}px * var(--pdf-zoom, 1) + ${extraDrawHeight}px)`,
      }}
    >
      {isBlankPage && (
        <div
          className="pointer-events-none absolute inset-0 z-20 rounded border-2 border-dashed border-gray-500 shadow-sm"
          aria-hidden="true"
        />
      )}
      <div
        ref={containerRef}
        className={`pdf-viewer-page relative origin-top-left rounded ${
          rendered || mode === 'inline' ? 'bg-white' : 'bg-gray-200 dark:bg-gray-800'
        } ${pageBorder ? 'outline outline-1 outline-gray-300 dark:outline-gray-600' : ''}`}
        style={{
          transform: `scale(calc(var(--pdf-zoom, 1) / ${renderZoomFactor}))`,
          transformOrigin: 'top left',
          width: displayWidth,
        }}
      >
        {!rendered && mode !== 'inline' && (
          <div className="absolute inset-0 z-10 flex items-stretch pointer-events-none">
            <div
              className="w-full aspect-[210/297] pdf-skeleton-loader"
              aria-hidden="true"
            />
          </div>
        )}
        {isBlankPage ? (
          <canvas
            className="react-pdf__Page__canvas bg-white block"
            style={{
              width: `${displayWidth}px`,
              height: `${Math.round(displayWidth * blankPageAspect)}px`,
            }}
          />
        ) : (
          <Page
            key={`${pageNumber}-${displayWidth}-${pageWidth}`}
            pageNumber={pageNumber}
            width={displayWidth}
            devicePixelRatio={outputDevicePixelRatio}
            renderMode="canvas"
            renderTextLayer={mode !== 'inline' && !drawingEnabled && showTextLayer !== false}
            renderAnnotationLayer={false}
            loading={
              mode === 'inline' ? (
                <div className="w-full aspect-[210/297] bg-white" aria-hidden="true" />
              ) : (
                <div className="w-full aspect-[210/297] pdf-skeleton-loader" aria-hidden="true" />
              )
            }
            onRenderSuccess={handleRenderSuccess}
            onRenderError={(error) => console.error('PDF page render failed:', error)}
          />
        )}

        {!isBlankPage &&
          pagePreview &&
          pagePreview.pdfKey === pdfCacheKey &&
          pagePreview.src &&
          !rendered && (
            <img
              src={pagePreview.src}
              alt={`Page ${pageNumber}`}
              className="absolute inset-0 w-full h-full object-contain pointer-events-auto select-none z-10"
              style={
                extraDrawHeight > 0
                  ? {
                      // Keep the preview anchored to the page raster at the top
                      // rather than stretching over the extended draw area.
                      height: `${pageHeight * renderZoomFactor}px`,
                      objectPosition: 'top left',
                    }
                  : undefined
              }
              draggable={false}
            />
          )}
          {textEditor && drawingEnabled && drawTool === 'text' && (
                <textarea
              ref={textEditorRef}
              rows={1}
              readOnly={!textEditor.editable}
              value={textEditor.text}
              onChange={(event) =>
                updateTextEditor((current) =>
                  current ? { ...current, text: event.target.value } : current
                )
              }
              onDoubleClick={() => {
                if (!textEditor.editable) {
                  updateTextEditor((current) =>
                    current ? { ...current, editable: true } : current
                  );
                }
              }}
              onPointerDown={(event) => {
                if (textEditor.editable || event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                textDragRef.current = {
                  pointerId: event.pointerId,
                  startClientX: event.clientX,
                  startClientY: event.clientY,
                  startLeft: textEditor.left,
                  startTop: textEditor.top,
                  startPosition: textEditor.position,
                };
              }}
              onPointerMove={(event) => {
                const drag = textDragRef.current;
                const canvas = drawCanvasRef.current;
                if (!drag || drag.pointerId !== event.pointerId || !canvas) return;
                const metrics = readCanvasMetrics(canvas);
                const dx = event.clientX - drag.startClientX;
                const dy = event.clientY - drag.startClientY;
                const position = {
                  x: drag.startPosition.x + dx * metrics.scaleX,
                  y: drag.startPosition.y + dy * metrics.scaleY,
                };
                textEditorPositionRef.current = position;
                updateTextEditor((current) =>
                  current
                    ? {
                        ...current,
                        position,
                        left: drag.startLeft + dx,
                        top: drag.startTop + dy,
                      }
                    : current
                );
              }}
              onPointerUp={(event) => {
                textDragRef.current = null;
                if (!textEditor.editable) return;
                const canvas = drawCanvasRef.current;
                if (!canvas) return;
                const displayedWidth =
                  canvas.clientWidth || canvas.width;
                const resizedWidth =
                  event.currentTarget.getBoundingClientRect().width;
                const width = Math.max(
                  32,
                  ((resizedWidth - 10) / displayedWidth) *
                    pdfPageWidthScale1Ref.current
                );
                updateTextEditor((current) =>
                  current ? { ...current, width } : current
                );
              }}
              onPointerCancel={() => {
                textDragRef.current = null;
              }}
              onBlur={(event) => {
                const nextTarget = event.relatedTarget;
                if (
                  nextTarget instanceof Element &&
                  nextTarget.closest('[data-text-annotation-controls]')
                ) {
                  return;
                }
                window.setTimeout(() => {
                  if (textEditorStateRef.current === textEditor) {
                    finishTextEditor(true);
                  }
                }, 0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.ctrlKey) {
                  event.preventDefault();
                  const textarea = event.currentTarget;
                  const start = textarea.selectionStart;
                  const end = textarea.selectionEnd;
                  textarea.setRangeText('\n', start, end, 'end');
                  updateTextEditor((current) =>
                    current
                      ? { ...current, text: textarea.value }
                      : current
                  );
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  finishTextEditor(false);
                }
              }}
              aria-label="Text annotation"
              placeholder="Type here..."
              title={textEditor.editable ? 'Edit text annotation' : 'Drag to move; double-click to edit'}
              className={`absolute z-30 min-w-32 rounded-md border px-1.5 py-0.5 text-gray-900 shadow-lg ring-1 ring-black/15 outline-none ${
                textEditor.editable
                  ? 'border-black bg-white/95 focus:border-black focus:ring-black/25'
                  : 'cursor-move select-none border-black/30 bg-white/75'
              }`}
              style={{
                left: textEditor.left,
                top: Math.max(0, textEditor.top - 2),
                width: pdfStrokeWidthInCanvasPixels(
                  textEditor.width,
                  drawCanvasRef.current?.width ?? displayWidth,
                  pdfPageWidthScale1Ref.current
                ) *
                  ((drawCanvasRef.current?.clientWidth ?? displayWidth) /
                  (drawCanvasRef.current?.width ?? displayWidth)) + 10,
                fontSize: `${
                  pdfStrokeWidthInCanvasPixels(
                    annotationTextSize,
                    drawCanvasRef.current?.width ?? displayWidth,
                    pdfPageWidthScale1Ref.current
                  ) *
                  ((drawCanvasRef.current?.clientWidth ?? displayWidth) /
                    (drawCanvasRef.current?.width ?? displayWidth))
                }px`,
                lineHeight: 1.25,
                height: (() => {
                  const canvas = drawCanvasRef.current;
                  const ctx = canvas?.getContext('2d');
                  if (!canvas || !ctx) return '1.5em';
                  const bounds = getVectorTextBounds(
                    ctx,
                    {
                      type: 'text',
                      position: textEditor.position,
                      text: textEditor.text || ' ',
                      color: textColor,
                      size: annotationTextSize,
                      width: textEditor.width,
                    },
                    textEditor.position,
                    canvas.width,
                    pdfPageWidthScale1Ref.current
                  );
                  const scale =
                    (canvas.clientWidth || displayWidth) / canvas.width;
                  return `${Math.max(1, bounds.height * scale + 8)}px`;
                })(),
                color: textColor,
                resize: 'horizontal',
                overflow: 'hidden',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                boxSizing: 'border-box',
                touchAction: textEditor.editable ? 'auto' : 'none',
              }}
            />
          )}

        {hasRenderedPdf && (
          <canvas
            ref={drawCanvasRef}
            className={`absolute z-20 ${rendered ? cursorClass : 'pointer-events-none'} ${invertActive ? 'invert hue-rotate-180' : ''}`}
            style={{
              touchAction: !drawingEnabled
                ? 'auto'
                : allowTouchNavigation
                  ? 'pan-x pan-y pinch-zoom'
                  : 'none',
            }}
          />
        )}

        {hasRenderedPdf && (
          <canvas
            ref={liveCanvasRef}
            className={`pointer-events-none absolute z-20 ${invertActive ? 'invert hue-rotate-180' : ''}`}
          />
        )}

        {lassoSelection && drawingEnabled && drawTool === 'lasso' && drawCanvasRef.current && (() => {
          const canvas = drawCanvasRef.current!;
          const pageBuffer = getCanvasPageBuffer(canvas);
          const pageW = pageBuffer?.width ?? canvas.width;
          const pageH = pageBuffer?.height ?? canvas.height;
          const cssW = canvas.clientWidth || displayWidth;
          const cssH = canvas.clientHeight || pageHeight;
          const sx = (pageW / (lassoSelection.storedWidth || pageW)) * (cssW / canvas.width);
          const sy = (pageH / (lassoSelection.storedHeight || pageH)) * (cssH / canvas.height);
          const left = canvas.offsetLeft + lassoSelection.bounds.minX * sx;
          const top = canvas.offsetTop + lassoSelection.bounds.minY * sy;
          const width = Math.max(12, (lassoSelection.bounds.maxX - lassoSelection.bounds.minX) * sx);
          const height = Math.max(12, (lassoSelection.bounds.maxY - lassoSelection.bounds.minY) * sy);
          return (
            <div
              className="pointer-events-none absolute z-40 border-2 border-dashed border-blue-500 bg-blue-500/5 rounded"
              style={{ left, top, width, height }}
            >
              {/* Rotate handle ~36px above top-center of selection box */}
              <div className="pointer-events-none absolute -top-11 left-1/2 flex -translate-x-1/2 flex-col items-center">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    const metrics = readCanvasMetrics(canvas);
                    canvasMetrics.current = metrics;
                    const pt = getCanvasCoordsFromClient(e.clientX, e.clientY, metrics);
                    const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
                    const sX = (stored?.width || pageW) / pageW;
                    const sY = (stored?.height || pageH) / pageH;
                    const storedPt = { x: pt.x * sX, y: pt.y * sY };
                    const cx = (lassoSelection.bounds.minX + lassoSelection.bounds.maxX) / 2;
                    const cy = (lassoSelection.bounds.minY + lassoSelection.bounds.maxY) / 2;
                    try {
                      canvas.setPointerCapture(e.pointerId);
                    } catch {}
                    activePointerId.current = e.pointerId;
                    isDrawing.current = true;
                    onDrawingActiveChangeRef.current?.(pageNumber, true);
                    lassoDragRef.current = {
                      mode: 'rotating',
                      pointerId: e.pointerId,
                      startStored: storedPt,
                      lastDx: 0,
                      lastDy: 0,
                      lastScale: 1,
                      startAngle: Math.atan2(storedPt.y - cy, storedPt.x - cx),
                      lastAngle: 0,
                    };
                  }}
                  className="pointer-events-auto flex h-7 w-7 cursor-grab items-center justify-center rounded-full border-2 border-white bg-gray-900 text-white shadow-lg transition hover:bg-gray-700 active:cursor-grabbing"
                  title="Drag to rotate selection"
                  aria-label="Rotate selected annotations"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
                <div className="h-4 w-px bg-gray-800" />
              </div>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  const stored = getRestoredAnnotationRef.current?.() ?? restoredAnnotationRef.current;
                  if (!stored) return;
                  const selectedSet = new Set(lassoSelection.indices);
                  const nextActions = stored.actions.filter((_, idx) => !selectedSet.has(idx));
                  onReplacePageActionsRef.current?.(pageNumber, nextActions, pdfPageWidthAtScale1());
                  setLassoSelection(null);
                }}
                className="pointer-events-auto absolute -top-3 -right-3 flex h-6 w-6 items-center justify-center rounded-full border border-white bg-red-600 text-white shadow hover:bg-red-500"
                title="Delete selected annotations"
                aria-label="Delete selected annotations"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <div
                className="pointer-events-none absolute -bottom-2.5 -right-2.5 flex h-5 w-5 items-center justify-center rounded border border-white bg-gray-900 text-white shadow"
                aria-hidden="true"
              >
                <Scaling className="h-3 w-3" />
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};

function pdfDrawablePagePropsAreEqual(
  prev: PdfDrawablePageProps,
  next: PdfDrawablePageProps
) {
  if (prev.mode !== next.mode) return false;
  if (prev.pageNumber !== next.pageNumber) return false;
  if (prev.pageWidth !== next.pageWidth) return false;
  if (prev.fillContainer !== next.fillContainer) return false;
  if (prev.pageBorder !== next.pageBorder) return false;
  if (prev.isBlankPage !== next.isBlankPage) return false;
  if (prev.blankPageAspect !== next.blankPageAspect) return false;
  if (prev.pdfCacheKey !== next.pdfCacheKey) return false;
  if (prev.inkLayerNeeded !== next.inkLayerNeeded) return false;
  if (prev.drawingEnabled !== next.drawingEnabled) return false;
  if (prev.allowTouchNavigation !== next.allowTouchNavigation) return false;
  if (prev.drawTool !== next.drawTool) return false;
  if (prev.penColor !== next.penColor) return false;
  if (prev.textColor !== next.textColor) return false;
  if (prev.penSize !== next.penSize) return false;
  if (prev.eraserSize !== next.eraserSize) return false;
  if (prev.lassoMode !== next.lassoMode) return false;
  if (prev.annotationTextSize !== next.annotationTextSize) return false;
  const prevRenderZoom = prev.renderScale != null ? prev.renderScale * 100 : (prev.renderZoom ?? 100);
  const nextRenderZoom = next.renderScale != null ? next.renderScale * 100 : (next.renderZoom ?? 100);
  if (Math.round(prevRenderZoom) !== Math.round(nextRenderZoom)) return false;
  if (prev.getRestoredAnnotation !== next.getRestoredAnnotation) return false;
  if (prev.onCanvasMount !== next.onCanvasMount) return false;
  if (prev.onActionComplete !== next.onActionComplete) return false;
  if (prev.onTextActionSelect !== next.onTextActionSelect) return false;
  if (prev.onTextActionUpdate !== next.onTextActionUpdate) return false;
  if (prev.onTextActionDelete !== next.onTextActionDelete) return false;
  if (prev.onReplacePageActions !== next.onReplacePageActions) return false;
  if (prev.onDrawingActiveChange !== next.onDrawingActiveChange) return false;

  const prevRestore = prev.restoredAnnotation;
  const nextRestore = next.restoredAnnotation;
  if (prevRestore === nextRestore) return true;
  if (!prevRestore || !nextRestore) return prevRestore === nextRestore;

  return (
    prevRestore.width === nextRestore.width &&
    prevRestore.height === nextRestore.height &&
    prevRestore.actions.length === nextRestore.actions.length &&
    prevRestore.rasterFallback === nextRestore.rasterFallback
  );
}

export const PdfDrawablePage = memo(PdfDrawablePageInner, pdfDrawablePagePropsAreEqual);
