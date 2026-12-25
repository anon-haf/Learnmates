import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useTransition,
  useContext,
  createContext,
  useId,
} from 'react';
import { Document } from 'react-pdf';
import { pdfDocumentOptions } from '../utils/pdfjsConfig';
import { resolveFromR2, getAssetAuthHeaders } from '../utils/r2Utils';
import { prependCambridgeChemSectionBToPdfBytes } from '../utils/cambridgeChemSectionB';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Download,
  Save,
  X,
  Menu,
  Pen,
  Eraser,
  Undo2,
  Redo2,
  Minus,
  Square,
  Circle,
  Hand,
  Trash2,
  Shapes,
  PenTool,
  Type,
  Moon,
  GripVertical,
  MoreVertical,
  MousePointer2,
  Timer,
  Ruler,
  Gauge,
  DraftingCompass,
  Lasso,
  Plus,
  Info,
  Lock,
  Unlock,
  Check,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfDocumentSkeleton } from './PdfPageSkeleton';
import { PdfSidebarPageThumb } from './PdfSidebarPageThumb';
import { DrawTool, PdfDrawablePage } from './PdfDrawablePage';
import PdfInstrumentOverlay, {
  InstrumentPoint,
  PdfInstrument,
} from './PdfInstrumentOverlay';
import {
  applyStoredAnnotation,
  drawVectorActionOnCanvas,
  VectorAction,
  VectorText,
} from '../utils/pdfVectorAnnotationStorage';
import { clearPdfThumbnailCache } from '../utils/pdfThumbnail';
import { setCachedPdfPageCount } from '../utils/pdfPageRenderCache';
import { usePdfAnnotationHistory } from '../utils/pdfAnnotationHistory';
import {
  loadAnnotations,
  saveAnnotations,
  StoredAnnotationPage,
} from '../utils/pdfIndexedDBStorage';
import { useMeaningfulReadTracker } from '../hooks/useMeaningfulReadTracker';
import { useEngagement } from '../context/EngagementContext';
import { downloadFileWithXP, logDownload, formatResourceUrl } from '../utils/awardDownloadXP';
import { useShortcutPreferences } from '../hooks/useShortcutPreferences';
import { formatShortcut, getAriaShortcut, matchesShortcut } from '../utils/shortcutPreferences';
import {
  loadPdfDrawingPreferences,
  PDF_PEN_SIZE_MAX,
  PDF_PEN_SIZE_MIN,
  PDF_PEN_SIZE_STEP,
  penSizeToStrokeUnits,
  savePdfDrawingPreferences,
} from '../utils/pdfDrawingPreferences';
import type { PdfDrawingPreferences, PdfLassoMode } from '../utils/pdfDrawingPreferences';
import {
  ANNOTATION_TEXT_BASE_SIZE,
  ANNOTATION_TEXT_SIZE_MAX_LEVEL,
  ANNOTATION_TEXT_SIZE_MIN_LEVEL,
  annotationTextSizeForLevel,
  levelForAnnotationTextSize,
} from '../utils/pdfAnnotationMetrics';

type PdfFileSource = string | { data: Uint8Array };

export type PdfEngagementContext = {
  topicId: string;
  resourceId: string;
};

export interface UniversalDocumentViewerProps {
  mode?: 'inline' | 'modal';
  type?: 'pdf' | 'image';
  savedAnnotation?: string;
  onSaveAnnotation?: (data: string) => void;
  hideToolbar?: boolean;
  readOnly?: boolean;
  /** Background of the area around the PDF pages. `light` renders a white surface. */
  surface?: 'dark' | 'light';
  /** Draw an outline around each PDF page. */
  pageBorder?: boolean;

  pdfUrl: string;
  fileName?: string;
  onClose?: () => void;
  engagementContext?: PdfEngagementContext;
  /**
   * Stable identity inside a `SharedPillProvider`. When several viewers share
   * one provider they render a single annotation pill; the pill is shown by the
   * most recently used viewer and its controls apply to that viewer.
   */
  pillGroupId?: string;
  /** Number of extra blank A4 pages appended after the PDF pages for writing. */
  extraBlankPages?: number;
  /** Optional callback to add a blank page under the document. */
  onAddBlankPage?: () => void;
  /** Optional callback to remove the last added blank page. */
  onRemoveLastBlankPage?: () => void;
  /** Side pages associated with each document page. */
  sideBlankPages?: Record<number, { left: boolean; right: boolean }>;
  onSideBlankPageChange?: (
    pageNumber: number,
    side: 'left' | 'right',
    enabled: boolean
  ) => void;
  /** Prepend Cambridge A-Level Chemistry Paper 1 (<=2018) Section B rubric above page 1. */
  prependCambridgeChemSectionB?: boolean;
}

const MIN_ZOOM = 25;
const MAX_ZOOM = 500;
const PDF_RENDER_ZOOM = 100;
const A4_ASPECT = 297 / 210;
const AUTO_SAVE_DEBOUNCE_MS = 5000;
const AUTO_SAVE_RETRY_MS = 750;

const clampZoom = (value: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

const isShapeTool = (tool: DrawTool) =>
  tool === 'line' || tool === 'rectangle' || tool === 'ellipse' || tool === 'check';

type PillPopupSide = 'top' | 'bottom' | 'left' | 'right';
type PillPopupAlign = 'start' | 'center' | 'end';
type PillPopupTool = 'pen' | 'shapes' | 'eraser' | 'text' | 'lasso' | 'geometry' | 'more';

// Approximate popover sizes (px, border-box) used to decide which side of the
// pill has enough room to show the menu without it being clipped.
const PILL_POPUP_SIZES: Record<PillPopupTool, { w: number; h: number }> = {
  pen: { w: 230, h: 110 },
  shapes: { w: 250, h: 150 },
  text: { w: 216, h: 85 },
  eraser: { w: 200, h: 90 },
  lasso: { w: 192, h: 100 },
  geometry: { w: 192, h: 155 },
  more: { w: 224, h: 225 },
};

// Geometry instruments offered by the pill: ruler, protractor and compass.
const GEOMETRY_INSTRUMENTS: Array<{
  id: PdfInstrument;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'ruler', label: 'Ruler', Icon: Ruler },
  { id: 'protractor', label: 'Protractor', Icon: Gauge },
  { id: 'compass', label: 'Compass', Icon: DraftingCompass },
];

// Turn a chosen side + alignment into the absolute-positioning classes for a
// popover anchored to its trigger button.
const pillPopupClasses = (side: PillPopupSide, align: PillPopupAlign) => {
  if (side === 'top' || side === 'bottom') {
    const horizontal =
      align === 'start' ? 'left-0' : align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2';
    return `${side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} ${horizontal}`;
  }
  const vertical =
    align === 'start' ? 'top-0' : align === 'end' ? 'bottom-0' : 'top-1/2 -translate-y-1/2';
  return `${side === 'left' ? 'right-full mr-2' : 'left-full ml-2'} ${vertical}`;
};

// Fixed annotation palette (includes black and white) replacing the OS color picker.
const ANNOTATION_COLORS = [
  { name: 'Black', value: '#000000' },
  { name: 'White', value: '#ffffff' },
  { name: 'Red', value: '#ff4d4f' },
  { name: 'Blue', value: '#3b9dff' },
  { name: 'Green', value: '#38d66b' },
];

// Lets several viewers (e.g. the question + mark scheme panes of the large
// view) share one annotation pill. The shared annotation settings live here so
// both panes draw identically, while a single pill is rendered by whichever
// pane was used last — so its zoom controls (which are per-pane) never fight.
//
// `timer` lets a host (e.g. the topical quiz) surface its study timer as a pill
// button without owning the pill itself.
export type SharedPillTimer = {
  open: boolean;
  running: boolean;
  onToggle: () => void;
};

// Where the floating pill has been parked. Kept in the provider (not the
// viewer) so it survives the viewer remounting, e.g. when moving to the next
// question while staying in the same pane.
export type PillPlacement = {
  pos: { x: number; y: number } | null;
  wall: 'left' | 'right' | 'top' | 'bottom' | null;
  locked?: boolean;
};

type SharedPillContextValue = {
  activeId: string;
  setActiveId: (id: string) => void;
  registerViewer: (id: string) => void;
  unregisterViewer: (id: string) => void;
  pillPlacement: Record<string, PillPlacement>;
  setPillPlacement: (id: string, placement: PillPlacement) => void;
  drawingEnabled: boolean;
  setDrawingEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  drawTool: DrawTool;
  setDrawTool: React.Dispatch<React.SetStateAction<DrawTool>>;
  drawingPreferences: PdfDrawingPreferences;
  updateDrawingPreferences: (updates: Partial<PdfDrawingPreferences>) => void;
  textColor: string;
  setTextColor: React.Dispatch<React.SetStateAction<string>>;
  annotationTextSize: number;
  setAnnotationTextSize: React.Dispatch<React.SetStateAction<number>>;
  timer: SharedPillTimer | null;
};

const SharedPillContext = createContext<SharedPillContextValue | null>(null);

export const SharedPillProvider: React.FC<{
  children: React.ReactNode;
  timer?: SharedPillTimer | null;
}> = ({ children, timer = null }) => {
  const [activeId, setActiveId] = useState('');
  const [version, setVersion] = useState(0);
  const viewersRef = useRef<Set<string>>(new Set());

  const registerViewer = useCallback((id: string) => {
    if (viewersRef.current.has(id)) return;
    viewersRef.current.add(id);
    setActiveId(current => (current && viewersRef.current.has(current) ? current : id));
    setVersion(v => v + 1);
  }, []);

  const unregisterViewer = useCallback((id: string) => {
    if (viewersRef.current.delete(id)) setVersion(v => v + 1);
  }, []);

  // Persisted pill placements, keyed by viewer group so each pane keeps its
  // own spot even across remounts (e.g. navigating to another question).
  const [pillPlacement, setPillPlacementState] = useState<Record<string, PillPlacement>>({});
  const setPillPlacement = useCallback((id: string, placement: PillPlacement) => {
    setPillPlacementState(current => {
      const prev = current[id];
      const samePos =
        (!prev?.pos && !placement.pos) ||
        (prev?.pos && placement.pos && prev.pos.x === placement.pos.x && prev.pos.y === placement.pos.y);
      if (prev && prev.wall === placement.wall && Boolean(prev.locked) === Boolean(placement.locked) && samePos) return current;
      return { ...current, [id]: placement };
    });
  }, []);

  // A viewer may remount (e.g. changing questions) without the user switching
  // panes; only fall back to another viewer once the dust has settled.
  useEffect(() => {
    setActiveId(current => {
      if (current && viewersRef.current.has(current)) return current;
      const first = viewersRef.current.values().next().value as string | undefined;
      return first ?? '';
    });
  }, [version]);

  const [drawingEnabled, setDrawingEnabled] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawTool>('pen');
  const [drawingPreferences, setDrawingPreferences] =
    useState<PdfDrawingPreferences>(loadPdfDrawingPreferences);
  const updateDrawingPreferences = useCallback(
    (updates: Partial<PdfDrawingPreferences>) =>
      setDrawingPreferences(current => ({ ...current, ...updates })),
    []
  );
  useEffect(() => {
    savePdfDrawingPreferences(drawingPreferences);
  }, [drawingPreferences]);
  const [textColor, setTextColor] = useState('#000000');
  const [annotationTextSize, setAnnotationTextSize] = useState(ANNOTATION_TEXT_BASE_SIZE);

  const value = useMemo<SharedPillContextValue>(
    () => ({
      activeId,
      setActiveId,
      registerViewer,
      unregisterViewer,
      pillPlacement,
      setPillPlacement,
      drawingEnabled,
      setDrawingEnabled,
      drawTool,
      setDrawTool,
      drawingPreferences,
      updateDrawingPreferences,
      textColor,
      setTextColor,
      annotationTextSize,
      setAnnotationTextSize,
      timer,
    }),
    [
      activeId,
      registerViewer,
      unregisterViewer,
      pillPlacement,
      setPillPlacement,
      drawingEnabled,
      drawTool,
      drawingPreferences,
      updateDrawingPreferences,
      textColor,
      annotationTextSize,
      timer,
    ]
  );

  return <SharedPillContext.Provider value={value}>{children}</SharedPillContext.Provider>;
};

const iconBtn =
  'p-1.5 sm:p-2 rounded transition disabled:opacity-40 disabled:cursor-not-allowed';
const iconBtnActive = 'bg-blue-600 text-white';
const iconBtnIdle = 'text-gray-300 hover:bg-gray-700';
const toolbarIconSize = 'w-4 h-4 sm:w-5 sm:h-5';
// The floating pill hovers over the page, so it and its buttons/icons run a
// touch smaller than the modal toolbar to stay out of the way.
const pillIconBtn =
  'p-1 sm:p-1.5 rounded transition disabled:opacity-40 disabled:cursor-not-allowed';
const pillIconSize = 'w-3 h-3 sm:w-3.5 sm:h-3.5';

// Memoized PdfDrawablePage with custom comparator
const MemoizedPdfDrawablePage = React.memo(
  PdfDrawablePage,
  (prevProps, nextProps) => {
    return (
      prevProps.mode === nextProps.mode &&
      prevProps.pageNumber === nextProps.pageNumber &&
      prevProps.pageWidth === nextProps.pageWidth &&
      prevProps.drawingEnabled === nextProps.drawingEnabled &&
      prevProps.drawTool === nextProps.drawTool &&
      prevProps.penColor === nextProps.penColor &&
      prevProps.textColor === nextProps.textColor &&
      prevProps.penSize === nextProps.penSize &&
      prevProps.eraserSize === nextProps.eraserSize &&
      prevProps.lassoMode === nextProps.lassoMode &&
      prevProps.annotationTextSize === nextProps.annotationTextSize &&
      prevProps.allowTouchNavigation === nextProps.allowTouchNavigation &&
      prevProps.renderScale === nextProps.renderScale &&
      prevProps.renderZoom === nextProps.renderZoom &&
      prevProps.fillContainer === nextProps.fillContainer &&
      prevProps.isBlankPage === nextProps.isBlankPage &&
      prevProps.pdfCacheKey === nextProps.pdfCacheKey &&
      prevProps.restoredAnnotation === nextProps.restoredAnnotation &&
      prevProps.onTextActionSelect === nextProps.onTextActionSelect &&
      prevProps.onTextActionUpdate === nextProps.onTextActionUpdate &&
      prevProps.onTextActionDelete === nextProps.onTextActionDelete
    );
  }
);

// Inline viewers show a plain white page area while loading instead of the
// shimmering document skeleton.
const PdfInlineLoadingPlaceholder: React.FC = () => (
  <div className="flex flex-col items-center gap-3 w-full" aria-hidden="true">
    <div className="w-full max-w-3xl aspect-[210/297] rounded bg-white" />
    <div className="w-full max-w-3xl aspect-[210/297] rounded bg-white" />
  </div>
);

const UniversalDocumentViewer: React.FC<UniversalDocumentViewerProps> = ({
  mode = 'modal',
  savedAnnotation,
  onSaveAnnotation,
  hideToolbar = false,
  readOnly = false,
  surface = 'dark',
  pageBorder = false,
  pdfUrl,
  fileName = 'document.pdf',
  onClose,
  engagementContext,
  pillGroupId,
  extraBlankPages = 0,
  onAddBlankPage,
  onRemoveLastBlankPage,
  sideBlankPages = {},
  onSideBlankPageChange,
  prependCambridgeChemSectionB = false,
}) => {
  // When nested in a SharedPillProvider the annotation state is hoisted to the
  // provider so every pane shares one pill; otherwise it stays local.
  const sharedPill = useContext(SharedPillContext);
  const pillGroupViewerId = useId();
  const groupViewerId = pillGroupId ?? pillGroupViewerId;
  const groupRegister = sharedPill?.registerViewer;
  const groupUnregister = sharedPill?.unregisterViewer;
  const groupSetActive = sharedPill?.setActiveId;
  const isPillGroupActive = !sharedPill || sharedPill.activeId === groupViewerId;

  useLayoutEffect(() => {
    if (!groupRegister || !groupUnregister) return;
    groupRegister(groupViewerId);
    return () => groupUnregister(groupViewerId);
  }, [groupRegister, groupUnregister, groupViewerId]);

  const [pdfNumPages, setPdfNumPages] = useState<number>(0);
  const numPages = pdfNumPages > 0 ? pdfNumPages + extraBlankPages : 0;
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(100);
  const [zoomInputValue, setZoomInputValue] = useState<string>('100');
  const [isEditingZoom, setIsEditingZoom] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [invertColors, setInvertColors] = useState(() => {
    try {
      const stored = localStorage.getItem('universal-pdf-invert-colors');
      return stored === 'true';
    } catch {
      return false;
    }
  });

  const toggleInvertColors = useCallback(() => {
    setInvertColors(prev => {
      const next = !prev;
      try {
        localStorage.setItem('universal-pdf-invert-colors', String(next));
        window.dispatchEvent(new Event('pdf-invert-colors-changed'));
      } catch (e) {
        console.warn('Failed to save invertColors', e);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'universal-pdf-invert-colors') {
        setInvertColors(e.newValue === 'true');
      }
    };
    const handleCustom = () => {
      try {
        setInvertColors(localStorage.getItem('universal-pdf-invert-colors') === 'true');
      } catch {}
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('pdf-invert-colors-changed', handleCustom);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pdf-invert-colors-changed', handleCustom);
    };
  }, []);

  const [pdfFile, setPdfFile] = useState<PdfFileSource | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  // These annotation settings are shared across a pill group (so both panes
  // draw alike) and local to the viewer when it stands alone.
  const [localDrawingEnabled, setLocalDrawingEnabled] = useState(false);
  const drawingEnabled = sharedPill ? sharedPill.drawingEnabled : localDrawingEnabled;
  const setDrawingEnabled = sharedPill ? sharedPill.setDrawingEnabled : setLocalDrawingEnabled;
  const [localDrawingPreferences, setLocalDrawingPreferences] =
    useState<PdfDrawingPreferences>(loadPdfDrawingPreferences);
  const drawingPreferences = sharedPill ? sharedPill.drawingPreferences : localDrawingPreferences;
  const { penColor, penSize, eraserSize, handMode: touchScrollInDrawMode, lassoMode } =
    drawingPreferences;
  const effectivePenSize = penSizeToStrokeUnits(penSize);
  const sliderTrackStyle = (value: number, min: number, max: number): React.CSSProperties =>
    ({
      '--lm-slider-pct': `${max > min ? ((value - min) / (max - min)) * 100 : 0}%`,
    }) as React.CSSProperties;
  const updateDrawingPreferences = useCallback(
    (updates: Partial<PdfDrawingPreferences>) => {
      if (sharedPill) {
        sharedPill.updateDrawingPreferences(updates);
        return;
      }
      setLocalDrawingPreferences(current => ({ ...current, ...updates }));
    },
    [sharedPill]
  );
  const setPenColor = useCallback(
    (value: string) => updateDrawingPreferences({ penColor: value }),
    [updateDrawingPreferences]
  );
  const setPenSize = useCallback(
    (value: number) => updateDrawingPreferences({ penSize: value }),
    [updateDrawingPreferences]
  );
  const setEraserSize = useCallback(
    (value: number) => updateDrawingPreferences({ eraserSize: value }),
    [updateDrawingPreferences]
  );
  const setLassoMode = useCallback(
    (value: PdfLassoMode) => updateDrawingPreferences({ lassoMode: value }),
    [updateDrawingPreferences]
  );
  const toggleTouchScrollInDrawMode = useCallback(() => {
    updateDrawingPreferences({ handMode: !touchScrollInDrawMode });
  }, [updateDrawingPreferences, touchScrollInDrawMode]);
  const [localDrawTool, setLocalDrawTool] = useState<DrawTool>('pen');
  const drawTool = sharedPill ? sharedPill.drawTool : localDrawTool;
  const setDrawTool = sharedPill ? sharedPill.setDrawTool : setLocalDrawTool;
  const [localTextColor, setLocalTextColor] = useState('#000000');
  const textColor = sharedPill ? sharedPill.textColor : localTextColor;
  const setTextColor = sharedPill ? sharedPill.setTextColor : setLocalTextColor;
  const [localAnnotationTextSize, setLocalAnnotationTextSize] = useState(ANNOTATION_TEXT_BASE_SIZE);
  const annotationTextSize = sharedPill ? sharedPill.annotationTextSize : localAnnotationTextSize;
  const setAnnotationTextSize = sharedPill
    ? sharedPill.setAnnotationTextSize
    : setLocalAnnotationTextSize;
  const [selectedText, setSelectedText] = useState<{
    pageNumber: number;
    actionIndex: number;
    action: VectorText;
    isEditing: boolean;
  } | null>(null);
  const selectedTextRef = useRef(selectedText);
  selectedTextRef.current = selectedText;
  const [pageWidth, setPageWidth] = useState(640);
  const [storedPages, setStoredPages] = useState<Record<number, StoredAnnotationPage>>({});
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [activeDropdown, setActiveDropdown] = useState<'pen' | 'shapes' | 'eraser' | 'text' | 'lasso' | 'geometry' | null>(null);
  // Geometry instruments (ruler / protractor / compass) are draggable overlays
  // rather than ink annotations, so they live outside the drawing tool state.
  // Several can be placed at once; each instance keeps its own position.
  const [instruments, setInstruments] = useState<Array<{ id: string; instrument: PdfInstrument }>>([]);
  const instrumentIdRef = useRef(0);
  // Inline annotation toolbar: a draggable pill that snaps to the viewer walls
  // and rotates to match the wall it sticks to (vertical on left/right,
  // horizontal on top/bottom).
  const [pillMenuOpen, setPillMenuOpen] = useState(false);
  const [openInfoId, setOpenInfoId] = useState<string | null>(null);
  // Restore the pill's saved spot (position + wall + lock) so it doesn't jump back to
  // its default corner when the viewer remounts, e.g. moving to the next
  // question while the same pane keeps ownership of the pill.
  const savedPillPlacement = sharedPill?.pillPlacement[groupViewerId];
  const savedPillWall: 'left' | 'right' | 'top' | 'bottom' | null =
    savedPillPlacement?.wall ?? null;
  const [pillPos, setPillPos] = useState<{ x: number; y: number } | null>(
    savedPillPlacement?.pos ?? null
  );
  const [pillDragging, setPillDragging] = useState(false);
  const [pillLocked, setPillLocked] = useState<boolean>(savedPillPlacement?.locked ?? false);
  const [pillWall, setPillWall] = useState<'left' | 'right' | 'top' | 'bottom' | null>(savedPillWall);
  const [pillSnap, setPillSnap] = useState<{ wall: 'left' | 'right' | 'top' | 'bottom' } | null>(
    savedPillWall ? { wall: savedPillWall } : null
  );
  // Which side each popover opens toward, chosen from the room actually
  // available so the menu is never clipped by the viewer bounds.
  const [pillPopup, setPillPopup] = useState<{
    tool: PillPopupTool;
    side: PillPopupSide;
    align: PillPopupAlign;
    offset: number;
  } | null>(null);
  const pillPopupRef = useRef<HTMLDivElement | null>(null);
  const modalDropdownRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const docLayerRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const pillDragRef = useRef<{ pointerId: number; dx: number; dy: number } | null>(null);
  const shortcutPreferences = useShortcutPreferences();

  useEffect(() => {
    savePdfDrawingPreferences(drawingPreferences);
  }, [drawingPreferences]);

  // Close any open menus when this pane stops owning the shared pill.
  useEffect(() => {
    if (!sharedPill || isPillGroupActive) return;
    setActiveDropdown(null);
    setPillMenuOpen(false);
  }, [sharedPill, isPillGroupActive]);

  // Mirror the pill placement into the shared store so it survives a remount
  // (e.g. navigating to the next question). Skip mid-drag frames so the sibling
  // pane isn't re-rendered on every pointer move; the release persists the
  // final spot.
  const setSharedPillPlacement = sharedPill?.setPillPlacement;
  useEffect(() => {
    if (!setSharedPillPlacement || pillDragging) return;
    setSharedPillPlacement(groupViewerId, { pos: pillPos, wall: pillWall, locked: pillLocked });
  }, [setSharedPillPlacement, groupViewerId, pillPos, pillWall, pillLocked, pillDragging]);

  const toggleAnnotationMode = useCallback(() => {
    setDrawingEnabled(prev => {
      if (!prev) setDrawTool('pen');
      return !prev;
    });
  }, []);

  // Picking any drawing tool also turns annotation on (the pointer tool turns it off).
  const activateDrawTool = useCallback((tool: DrawTool) => {
    setDrawingEnabled(true);
    setDrawTool(tool);
  }, []);

  // Choosing a geometry tool drops a new instrument on the page; several can
  // coexist, so the menu always adds rather than toggles.
  const addInstrument = useCallback((instrument: PdfInstrument) => {
    setInstruments(current => {
      if (current.some(entry => entry.instrument === instrument)) {
        return current.filter(entry => entry.instrument !== instrument);
      }
      instrumentIdRef.current += 1;
      const id = `instrument-${instrumentIdRef.current}-${Date.now()}`;
      return [...current, { id, instrument }];
    });
    setActiveDropdown(null);
  }, []);

  const removeInstrument = useCallback((id: string) => {
    setInstruments(current => current.filter(entry => entry.id !== id));
  }, []);

  useEffect(() => {
    if (drawTool !== 'text') setSelectedText(null);
  }, [drawTool]);

  useEffect(() => {
    if (!activeDropdown && !pillMenuOpen) {
      setOpenInfoId(null);
      return;
    }
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !e.target.closest('.tool-dropdown-container')
      ) {
        setActiveDropdown(null);
        setPillMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () =>
      document.removeEventListener('pointerdown', handlePointerDownOutside);
  }, [activeDropdown, pillMenuOpen]);

  // Drag the inline annotation pill around the viewer; on release it snaps to
  // the nearest left/right wall so it stays out of the way.
  const handlePillPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (pillLocked) return;
    if ((event.target as HTMLElement).closest('button:not([data-pill-drag-handle]), input, label, a')) return;
    const el = pillRef.current;
    const root = rootRef.current;
    if (!el || !root) return;
    const pillRect = el.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    pillDragRef.current = {
      pointerId: event.pointerId,
      dx: event.clientX - pillRect.left,
      dy: event.clientY - pillRect.top,
    };
    setPillPos({ x: pillRect.left - rootRect.left, y: pillRect.top - rootRect.top });
    setPillDragging(true);
    el.setPointerCapture(event.pointerId);
  }, [pillLocked]);

  const handlePillPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = pillDragRef.current;
    const el = pillRef.current;
    const root = rootRef.current;
    if (!drag || !el || !root || drag.pointerId !== event.pointerId) return;
    const rootRect = root.getBoundingClientRect();
    const maxX = Math.max(0, rootRect.width - el.offsetWidth);
    const maxY = Math.max(0, rootRect.height - el.offsetHeight);
    const x = Math.min(Math.max(0, event.clientX - drag.dx - rootRect.left), maxX);
    const y = Math.min(Math.max(0, event.clientY - drag.dy - rootRect.top), maxY);
    setPillPos({ x, y });
  }, []);

  const handlePillPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = pillDragRef.current;
    const el = pillRef.current;
    const root = rootRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pillDragRef.current = null;
    setPillDragging(false);
    if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    if (!el || !root) return;
    const rootRect = root.getBoundingClientRect();
    const pillRect = el.getBoundingClientRect();
    // Stick to whichever wall is closest, then rotate to match it.
    const distances = {
      left: pillRect.left - rootRect.left,
      right: rootRect.right - pillRect.right,
      top: pillRect.top - rootRect.top,
      bottom: rootRect.bottom - pillRect.bottom,
    };
    const wall = (Object.keys(distances) as Array<keyof typeof distances>).reduce(
      (closest, current) => (distances[current] < distances[closest] ? current : closest)
    );
    setPillWall(wall);
    setPillSnap({ wall });
  }, []);

  // Runs after the pill has rotated, so we can align it flush to its wall using
  // the new (rotated) width/height. Also re-runs whenever the viewer resizes
  // (e.g. switching to a shorter question or loading a PDF of a different
  // height) so the pill is never clipped underneath the viewer edge.
  const reconcilePillBounds = useCallback((forceSnapWall?: 'left' | 'right' | 'top' | 'bottom') => {
    const el = pillRef.current;
    const root = rootRef.current;
    if (!el || !root) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const bounds = root.getBoundingClientRect();
    if (bounds.width < 1 || bounds.height < 1 || width < 1 || height < 1) return;

    const gap = 8;
    const clamp = (value: number, min: number, max: number) =>
      Math.min(Math.max(value, min), Math.max(min, max));
    const currentX = el.offsetLeft;
    const currentY = el.offsetTop;
    const wall = forceSnapWall ?? pillWall;

    // Wait for a horizontal fallback rotation instead of leaving a vertical
    // pill clipped past the bottom of a short viewer.
    if (wall === 'left' || wall === 'right') {
      if (height + gap * 2 > bounds.height) {
        const nextWall: 'top' | 'bottom' =
          currentY + height / 2 <= bounds.height / 2 ? 'top' : 'bottom';
        setPillWall(nextWall);
        setPillSnap({ wall: nextWall });
        return;
      }
      const nextX = wall === 'left' ? gap : Math.max(gap, bounds.width - width - gap);
      const nextY = clamp(currentY, gap, bounds.height - height - gap);
      setPillPos(prev =>
        prev && Math.abs(prev.x - nextX) < 0.5 && Math.abs(prev.y - nextY) < 0.5
          ? prev
          : { x: nextX, y: nextY }
      );
      return;
    }

    if (wall === 'top') {
      const nextX = clamp(currentX, gap, bounds.width - width - gap);
      const nextY = gap;
      setPillPos(prev =>
        prev && Math.abs(prev.x - nextX) < 0.5 && Math.abs(prev.y - nextY) < 0.5
          ? prev
          : { x: nextX, y: nextY }
      );
      return;
    }

    if (wall === 'bottom') {
      const nextX = clamp(currentX, gap, bounds.width - width - gap);
      // Stick to the bottom edge; if the viewer is shorter than the pill,
      // pin to the top gap so the controls stay reachable.
      const nextY = Math.max(gap, bounds.height - height - gap);
      setPillPos(prev =>
        prev && Math.abs(prev.x - nextX) < 0.5 && Math.abs(prev.y - nextY) < 0.5
          ? prev
          : { x: nextX, y: nextY }
      );
      return;
    }

    // Unsnapped custom position: clamp back inside the visible bounds.
    setPillPos(prev => {
      if (!prev) return prev;
      const nextX = clamp(prev.x, gap, bounds.width - width - gap);
      const nextY = clamp(prev.y, gap, bounds.height - height - gap);
      return Math.abs(prev.x - nextX) < 0.5 && Math.abs(prev.y - nextY) < 0.5
        ? prev
        : { x: nextX, y: nextY };
    });
  }, [pillWall]);

  useLayoutEffect(() => {
    if (!pillSnap || pillDragging) return;
    reconcilePillBounds(pillSnap.wall);
  }, [pillSnap, pillDragging, reconcilePillBounds]);

  // Keep the pill inside the viewer whenever the container or pill changes size
  // (e.g. switching between questions of different heights).
  useLayoutEffect(() => {
    if (mode !== 'inline' || readOnly || !isPillGroupActive || pillDragging) return;
    const root = rootRef.current;
    const pill = pillRef.current;
    if (!root || !pill) return;
    reconcilePillBounds();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      reconcilePillBounds();
    });
    observer.observe(root);
    observer.observe(pill);
    return () => observer.disconnect();
  }, [mode, readOnly, isPillGroupActive, pillDragging, reconcilePillBounds]);

  // Keep popovers beside vertical toolbars and above/below horizontal ones;
  // fall back to another side only when the preferred side cannot fit.
  useLayoutEffect(() => {
    const active = pillMenuOpen ? 'more' : activeDropdown;
    if (!active) {
      setPillPopup(null);
      return;
    }
    const root = rootRef.current;
    const pill = pillRef.current;
    if (!root || !pill) return;
    const anchor =
      (pill.querySelector(`[data-pill-tool="${active}"]`) as HTMLElement | null) ?? pill;
    const rootRect = root.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const pillRect = pill.getBoundingClientRect();
    const gap = window.innerWidth < 640 ? 8 : 10;
    const baseSize = PILL_POPUP_SIZES[active];
    const isNarrow = window.innerWidth < 640;
    const w = isNarrow ? Math.min(baseSize.w, Math.max(160, window.innerWidth - 16)) : baseSize.w;
    const h = baseSize.h;
    const space = {
      top: anchorRect.top - Math.max(rootRect.top, 0),
      bottom: Math.min(rootRect.bottom, window.innerHeight) - anchorRect.bottom,
      left: anchorRect.left - Math.max(rootRect.left, 0),
      right: Math.min(rootRect.right, window.innerWidth) - anchorRect.right,
    };
    const preferredSides: PillPopupSide[] =
      pillWall === 'left'
        ? ['right', 'left', 'bottom', 'top']
        : pillWall === 'right'
          ? ['left', 'right', 'bottom', 'top']
          : pillWall === 'bottom'
            ? ['top', 'bottom', 'right', 'left']
            : ['bottom', 'top', 'right', 'left'];
    const fits = (side: PillPopupSide) =>
      space[side] >= (side === 'left' || side === 'right' ? w : h) + gap;
    let side = preferredSides.find(fits);
    if (!side) {
      side = preferredSides.reduce((best, current) =>
        space[current] > space[best] ? current : best
      );
    }
    let align: PillPopupAlign = 'center';
    if (side === 'top' || side === 'bottom') {
      if (anchorRect.left - Math.max(rootRect.left, 0) < w / 2) align = 'start';
      else if (Math.min(rootRect.right, window.innerWidth) - anchorRect.right < w / 2) align = 'end';
    } else {
      if (anchorRect.top - Math.max(rootRect.top, 0) < h / 2) align = 'start';
      else if (Math.min(rootRect.bottom, window.innerHeight) - anchorRect.bottom < h / 2) align = 'end';
    }
    // Push the popover clear of the pill itself so its border never overlaps the
    // panel: measure from the trigger to the nearest pill edge and add the gap.
    let offset: number;
    if (side === 'left') offset = anchorRect.left - pillRect.left + gap;
    else if (side === 'right') offset = pillRect.right - anchorRect.right + gap;
    else if (side === 'top') offset = anchorRect.top - pillRect.top + gap;
    else offset = pillRect.bottom - anchorRect.bottom + gap;
    setPillPopup({ tool: active, side, align, offset });
  }, [activeDropdown, pillMenuOpen, pillWall]);

  // Clamp the actually-rendered popover inside the viewport (and viewer root
  // when there is room) so narrow phone screens never clip any annotation menu.
  useLayoutEffect(() => {
    const clampPopover = () => {
      const el = pillPopupRef.current;
      if (!el || !pillPopup) return;
      el.style.translate = '0px 0px';
      const rect = el.getBoundingClientRect();
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let minLeft = margin;
      let maxRight = vw - margin;
      let minTop = margin;
      let maxBottom = vh - margin;

      const root = rootRef.current;
      if (root) {
        const rootRect = root.getBoundingClientRect();
        const rootMinLeft = Math.max(margin, rootRect.left + margin);
        const rootMaxRight = Math.min(vw - margin, rootRect.right - margin);
        if (rootMaxRight - rootMinLeft >= rect.width) {
          minLeft = rootMinLeft;
          maxRight = rootMaxRight;
        }
        const rootMinTop = Math.max(margin, rootRect.top + margin);
        const rootMaxBottom = Math.min(vh - margin, rootRect.bottom - margin);
        if (rootMaxBottom - rootMinTop >= rect.height) {
          minTop = rootMinTop;
          maxBottom = rootMaxBottom;
        }
      }

      let dx = 0;
      if (rect.left < minLeft) dx = minLeft - rect.left;
      else if (rect.right > maxRight) dx = maxRight - rect.right;

      let dy = 0;
      if (rect.top < minTop) dy = minTop - rect.top;
      else if (rect.bottom > maxBottom) dy = maxBottom - rect.bottom;

      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
      }
    };

    clampPopover();
    window.addEventListener('resize', clampPopover);
    return () => window.removeEventListener('resize', clampPopover);
  }, [pillPopup, activeDropdown, pillMenuOpen, pillPos, pillWall, openInfoId]);

  // Clamp modal-toolbar dropdowns inside the viewport on small screens.
  useLayoutEffect(() => {
    const clampModalDropdown = () => {
      const el = modalDropdownRef.current;
      if (!el || mode !== 'modal' || !activeDropdown) return;
      el.style.translate = '0px 0px';
      const rect = el.getBoundingClientRect();
      const margin = 8;
      let dx = 0;
      if (rect.left < margin) dx = margin - rect.left;
      else if (rect.right > window.innerWidth - margin) dx = window.innerWidth - margin - rect.right;
      if (Math.abs(dx) > 0.5) {
        el.style.translate = `${Math.round(dx)}px 0px`;
      }
    };

    clampModalDropdown();
    window.addEventListener('resize', clampModalDropdown);
    return () => window.removeEventListener('resize', clampModalDropdown);
  }, [mode, activeDropdown]);

  const [drawingPages, setDrawingPages] = useState<Set<number>>(() => new Set());
  const [, startTransition] = useTransition();

  const engagementContextAPI = useEngagement();
  const setEngagementFlag = engagementContextAPI?.setEngagementFlag;

  const {
    registerCanvas,
    pushAction,
    updateVectorAction,
    removeVectorAction,
    replacePageActions,
    undo,
    redo,
    clearAll,
    reset: resetAnnotationHistory,
    resetCache,
    exportAll,
    getCachedPage,
    markSaved,
    isDrawingActive,
    setPageDrawingActive,
    canUndo,
    canRedo,
    isDirty,
  } = usePdfAnnotationHistory();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  // Ink canvas per page, kept so instrument traces can be drawn onto the page
  // that sits under the instrument rather than the one being viewed.
  const instrumentCanvasRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  // PDF scale-1 page width per page, used for instrument-trace stroke widths.
  const pdfPageWidthScale1Ref = useRef<Record<number, number>>({});
  const isProgrammaticScroll = useRef(false);
  const isZoomingRef = useRef(false);
  const zoomEndTimeoutRef = useRef<number | null>(null);
  const engagementRecordedRef = useRef({ opened: false, read: false, downloaded: false });
  // The rendered annotation we last handed to onSaveAnnotation. Auto-save pushes
  // it back up as the `savedAnnotation` prop; that echo must not be mistaken for
  // an external change (which would reload and wipe the undo/redo history).
  const selfSavedAnnotationRef = useRef<string | null>(null);
  const [mountedPages, setMountedPages] = useState<Set<number>>(() => new Set([1]));
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  // Width of a page in PDF points at scale 1, used to keep the ruler true to
  // the document (1 cm on the ruler = 1 cm on the page).
  const [docPageWidthAtScale1, setDocPageWidthAtScale1] = useState<number | null>(null);
  const [thumbnailWidth, setThumbnailWidth] = useState(100);
  const [sidebarEl, setSidebarEl] = useState<HTMLDivElement | null>(null);
  const lastPointerInContainerRef = useRef<{ x: number; y: number } | null>(null);
  const zoomRef = useRef(zoom);
  // Note: we do NOT sync zoomRef.current = zoom here because the zoom state
  // is only updated at end-of-gesture and we don't want re-renders to overwrite
  // the ref that applyZoomAtPoint reads imperatively during active zooming.
  const pageWidthRef = useRef(pageWidth);
  pageWidthRef.current = pageWidth;
  const storedPagesRef = useRef(storedPages);
  const pageRestoreGettersRef = useRef<Map<number, () => StoredAnnotationPage | null>>(
    new Map()
  );
  const pageAspectRatiosRef = useRef<Record<number, number>>({});
  const [pageAspectRatios, setPageAspectRatios] = useState<Record<number, number>>({});
  storedPagesRef.current = storedPages;

  // Keep zoom input display in sync when not actively editing
  useEffect(() => {
    if (!isEditingZoom) {
      setZoomInputValue(String(Math.round(zoom)));
    }
  }, [zoom, isEditingZoom]);

  // Cleanup global PDF document on unmount
  useEffect(() => {
    return () => {
      window.__PDF_DOC__ = null;
    };
  }, []);

  useEffect(() => {
    engagementRecordedRef.current = { opened: false, read: false, downloaded: false };
  }, [pdfUrl, engagementContext?.topicId, engagementContext?.resourceId]);

  useEffect(() => {
    if (!engagementContext || engagementRecordedRef.current.opened) return;
    engagementRecordedRef.current.opened = true;
    if (setEngagementFlag) {
      setEngagementFlag(engagementContext.topicId, engagementContext.resourceId, pdfUrl, 'opened');
    }
  }, [engagementContext, pdfUrl, setEngagementFlag]);

  const handleMeaningfulRead = useCallback(() => {
    if (!engagementContext || engagementRecordedRef.current.read) return;
    engagementRecordedRef.current.read = true;
    if (setEngagementFlag) {
      setEngagementFlag(engagementContext.topicId, engagementContext.resourceId, pdfUrl, 'meaningfulRead');
    }
  }, [engagementContext, pdfUrl, setEngagementFlag]);

  useMeaningfulReadTracker({
    numPages,
    scrollContainerRef,
    pageRefs,
    enabled: Boolean(engagementContext) && numPages > 0,
    onComplete: handleMeaningfulRead,
  });

  const documentOptions = useMemo(() => pdfDocumentOptions, []);
  const handleCanvasMount = useCallback(
    (pageNumber: number, canvas: HTMLCanvasElement | null) => {
      if (canvas) instrumentCanvasRef.current.set(pageNumber, canvas);
      else instrumentCanvasRef.current.delete(pageNumber);
      registerCanvas(pageNumber, canvas);
    },
    [registerCanvas]
  );

  const handleActionComplete = useCallback(
    (
      pageNumber: number,
      vectorAction: VectorAction,
      pdfPageWidthAtScale1: number
    ) => {
      if (pdfPageWidthAtScale1 > 0) {
        pdfPageWidthScale1Ref.current[pageNumber] = pdfPageWidthAtScale1;
      }
      pushAction(pageNumber, vectorAction, pdfPageWidthAtScale1);
    },
    [pushAction]
  );

  // Map a viewport point onto the annotation canvas of whichever page sits under
  // it, so an instrument trace lands on the right page in canvas pixels.
  const mapClientToCanvas = useCallback(
    (point: InstrumentPoint) => {
      for (const [pageNumber, canvas] of instrumentCanvasRef.current) {
        const rect = canvas.getBoundingClientRect();
        if (
          point.x >= rect.left &&
          point.x <= rect.right &&
          point.y >= rect.top &&
          point.y <= rect.bottom &&
          rect.width > 0 &&
          rect.height > 0
        ) {
          return {
            pageNumber,
            canvas,
            x: (point.x - rect.left) * (canvas.width / rect.width),
            y: (point.y - rect.top) * (canvas.height / rect.height),
          };
        }
      }
      return null;
    },
    []
  );

  // The PDF's scale-1 page width is only known once a page reports its render;
  // fetch it from the document when a trace happens first.
  const resolvePdfPageWidthScale1 = useCallback(
    async (pageNumber: number) => {
      const cached = pdfPageWidthScale1Ref.current[pageNumber];
      if (cached) return cached;
      if (pdfNumPages > 0 && pageNumber > pdfNumPages) {
        return docPageWidthAtScale1 ?? 595;
      }
      if (!pdfDoc) return undefined;
      try {
        const page = await pdfDoc.getPage(pageNumber);
        const width = page.getViewport({ scale: 1 }).width;
        if (width > 0) {
          pdfPageWidthScale1Ref.current[pageNumber] = width;
          return width;
        }
      } catch {
        return undefined;
      }
      return undefined;
    },
    [pdfDoc, pdfNumPages, docPageWidthAtScale1]
  );

  const commitTrace = useCallback(
    async (pageNumber: number, canvas: HTMLCanvasElement, action: VectorAction) => {
      const pdfPageWidthAtScale1 = await resolvePdfPageWidthScale1(pageNumber);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawVectorActionOnCanvas(ctx, canvas, action, pdfPageWidthAtScale1);
      }
      pushAction(pageNumber, action, pdfPageWidthAtScale1);
    },
    [pushAction, resolvePdfPageWidthScale1]
  );

  const handleTraceLine = useCallback(
    async (start: InstrumentPoint, end: InstrumentPoint, label?: string) => {
      const a = mapClientToCanvas(start);
      const b = mapClientToCanvas(end);
      if (!a || !b || a.pageNumber !== b.pageNumber) return;
      await commitTrace(a.pageNumber, a.canvas, {
        type: 'line',
        start: { x: a.x, y: a.y },
        end: { x: b.x, y: b.y },
        color: penColor,
        size: effectivePenSize,
      });
      if (label) {
        const pdfPageWidthAtScale1 = await resolvePdfPageWidthScale1(a.pageNumber);
        const scale = a.canvas.width / (pdfPageWidthAtScale1 ?? a.canvas.width);
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2 - Math.max(14, 14 * scale);
        await commitTrace(a.pageNumber, a.canvas, {
          type: 'text',
          position: { x: midX, y: Math.max(0, midY) },
          text: label,
          color: penColor,
          size: 11,
        });
      }
    },
    [commitTrace, mapClientToCanvas, penColor, effectivePenSize, resolvePdfPageWidthScale1]
  );

  const handleTraceCircle = useCallback(
    (center: InstrumentPoint, edge: InstrumentPoint) => {
      const c = mapClientToCanvas(center);
      const e = mapClientToCanvas(edge);
      if (!c || !e || c.pageNumber !== e.pageNumber) return;
      // The compass edge sits on the centre's horizontal axis, so the x delta is
      // the exact canvas-space radius.
      const radius = Math.abs(e.x - c.x);
      void commitTrace(c.pageNumber, c.canvas, {
        type: 'ellipse',
        start: { x: c.x - radius, y: c.y - radius },
        end: { x: c.x + radius, y: c.y + radius },
        color: penColor,
        size: effectivePenSize,
      });
    },
    [commitTrace, mapClientToCanvas, penColor, effectivePenSize]
  );

  const handleTraceArc = useCallback(
    (points: InstrumentPoint[]) => {
      if (points.length < 2) return;
      const first = mapClientToCanvas(points[0]);
      if (!first) return;
      const rect = first.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const scaleX = first.canvas.width / rect.width;
      const scaleY = first.canvas.height / rect.height;
      const canvasPoints = points.map((p) => ({
        x: (p.x - rect.left) * scaleX,
        y: (p.y - rect.top) * scaleY,
      }));
      void commitTrace(first.pageNumber, first.canvas, {
        type: 'freehand',
        tool: 'pen',
        points: canvasPoints,
        color: penColor,
        size: effectivePenSize,
      });
    },
    [commitTrace, mapClientToCanvas, penColor, effectivePenSize]
  );

  const handleTextActionSelect = useCallback(
    (
      pageNumber: number,
      actionIndex: number | null,
      action: VectorAction | null,
      isEditing = false
    ) => {
      if (!action || action.type !== 'text') {
        setSelectedText(null);
        return;
      }
      const resolvedIndex =
        actionIndex ?? (getCachedPage(pageNumber)?.actions.length ?? 1) - 1;
      setSelectedText({
        pageNumber,
        actionIndex: Math.max(0, resolvedIndex),
        action,
        isEditing,
      });
      setTextColor(action.color);
      setAnnotationTextSize(action.size);
    },
    [getCachedPage]
  );

  const handleTextActionUpdate = useCallback(
    (
      pageNumber: number,
      actionIndex: number,
      action: VectorAction,
      pdfPageWidthAtScale1: number
    ) => {
      updateVectorAction(pageNumber, actionIndex, action, pdfPageWidthAtScale1);
      if (action.type === 'text') {
        setSelectedText({ pageNumber, actionIndex, action, isEditing: false });
      }
    },
    [updateVectorAction]
  );

  const handleTextActionDelete = useCallback(
    (pageNumber: number, actionIndex: number, pdfPageWidthAtScale1: number) => {
      removeVectorAction(pageNumber, actionIndex, pdfPageWidthAtScale1);
      setSelectedText(null);
    },
    [removeVectorAction]
  );

  const handleReplacePageActions = useCallback(
    (pageNumber: number, actions: VectorAction[], pdfPageWidthAtScale1: number) => {
      if (pdfPageWidthAtScale1 > 0) {
        pdfPageWidthScale1Ref.current[pageNumber] = pdfPageWidthAtScale1;
      }
      replacePageActions(pageNumber, actions, pdfPageWidthAtScale1);
    },
    [replacePageActions]
  );

  const updateSelectedText = useCallback(
    (changes: Partial<Pick<VectorText, 'color' | 'size'>>) => {
      const selected = selectedTextRef.current;
      if (!selected) return;
      const action = { ...selected.action, ...changes };
      setSelectedText({ ...selected, action });
      updateVectorAction(
        selected.pageNumber,
        selected.actionIndex,
        action,
        getCachedPage(selected.pageNumber)?.pdfPageWidthAtScale1,
        selected.isEditing
      );
    },
    [getCachedPage, updateVectorAction]
  );

  const handleTextColorChange = useCallback(
    (color: string) => {
      setTextColor(color);
      updateSelectedText({ color });
    },
    [updateSelectedText]
  );

  const handleTextSizeChange = useCallback(
    (size: number) => {
      setAnnotationTextSize(size);
      updateSelectedText({ size });
    },
    [updateSelectedText]
  );

  const handleDrawingActiveChange = useCallback(
    (pageNumber: number, active: boolean) => {
      setPageDrawingActive(pageNumber, active);
      setDrawingPages((prev) => {
        const next = new Set(prev);
        if (active) next.add(pageNumber);
        else next.delete(pageNumber);
        return next;
      });
    },
    [setPageDrawingActive]
  );

  const handlePageAspectMeasured = useCallback((pageNum: number, aspect: number) => {
    pageAspectRatiosRef.current[pageNum] = aspect;
    setPageAspectRatios(previous => {
      if (Math.abs((previous[pageNum] ?? 0) - aspect) < 0.001) return previous;
      return { ...previous, [pageNum]: aspect };
    });
  }, []);

  // Load the full PDF into memory so embedded images decode reliably
  useEffect(() => {
    let cancelled = false;

    const loadPdf = async () => {
      setPdfFile(null);
      setPdfDoc(null);
      setFetchError(null);
      setPdfNumPages(0);
      setCurrentPage(1);
      pageAspectRatiosRef.current = {};
      setPageAspectRatios({});

      try {
        const resolvedUrl = (await resolveFromR2(pdfUrl)) || pdfUrl;
        const absoluteUrl = resolvedUrl.startsWith('http') || resolvedUrl.startsWith('blob:')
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
        if (!cancelled) {
          setPdfFile({ data });
        }
      } catch (err) {
        console.warn('PDF arraybuffer fetch failed, falling back to URL:', err);
        if (!cancelled) {
          const resolvedUrl = (await resolveFromR2(pdfUrl)) || pdfUrl;
          setPdfFile(resolvedUrl);
          setFetchError('Loaded via URL fallback — some images may not render.');
        }
      }
    };

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [pdfUrl, prependCambridgeChemSectionB]);

  useEffect(() => {
    clearPdfThumbnailCache(pdfUrl);
  }, [pdfUrl]);

  useEffect(() => {
    if (!sidebarEl) return;

    const updateThumbnailWidth = () => {
      setThumbnailWidth(Math.max(64, sidebarEl.clientWidth - 24));
    };

    updateThumbnailWidth();
    const observer = new ResizeObserver(updateThumbnailWidth);
    observer.observe(sidebarEl);
    return () => observer.disconnect();
  }, [sidebarEl, sidebarOpen, numPages]);

  useEffect(() => {
    let cancelled = false;

    const loadStoredAnnotations = async () => {
      // Skip the echo of our own auto-save; reloading here resets the history.
      if (savedAnnotation && savedAnnotation === selfSavedAnnotationRef.current) {
        return;
      }

      if (readOnly) {
        setStoredPages({});
        resetAnnotationHistory();
        resetCache({});
        markSaved();
        return;
      }

      const storageMode = mode === 'inline' ? 'temporary' : 'permanent';
      const stored = await loadAnnotations(pdfUrl, storageMode);
      if (cancelled) return;

      let pages: Record<number, StoredAnnotationPage> = {};
      if (stored && Object.keys(stored.pages).length > 0) {
        Object.entries(stored.pages).forEach(([page, data]) => {
          pages[Number(page)] = data;
        });
      } else if (savedAnnotation) {
        const fallbackWidth = pageWidthRef.current;
        pages = {
          1: {
            width: fallbackWidth,
            height: fallbackWidth * A4_ASPECT,
            actions: [],
            rasterFallback: savedAnnotation,
          },
        };
      }
      setStoredPages(pages);
      pageRestoreGettersRef.current.clear();
      resetAnnotationHistory();
      resetCache(pages);
      markSaved();
    };

    loadStoredAnnotations();
    return () => {
      cancelled = true;
    };
  }, [pdfUrl, mode, savedAnnotation, readOnly, resetAnnotationHistory, resetCache, markSaved]);

  useEffect(() => {
    if (!isDirty) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (readOnly) return;

    const handleAnnotationShortcut = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable) ||
        !matchesShortcut(event, shortcutPreferences.toggleAnnotation)
      ) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      toggleAnnotationMode();
    };

    window.addEventListener('keydown', handleAnnotationShortcut);
    return () => window.removeEventListener('keydown', handleAnnotationShortcut);
  }, [readOnly, shortcutPreferences.toggleAnnotation, toggleAnnotationMode]);

  useEffect(() => {
    if (!drawingEnabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawingEnabled, undo, redo]);

  const onDocumentLoadSuccess = (doc: PDFDocumentProxy) => {
    const total = doc.numPages;
    setCachedPdfPageCount(pdfUrl, total);
    setPdfDoc(doc);
    setPdfNumPages(total);
    setCurrentPage(1);
    setMountedPages(new Set([1]));
    setFetchError(null);
    // Expose PDF document globally for hi-res viewport rendering
    window.__PDF_DOC__ = doc;
  };

  // Resolve the page's physical width once per document so instruments can be
  // drawn at a true-to-page scale.
  useEffect(() => {
    if (!pdfDoc) {
      setDocPageWidthAtScale1(null);
      return;
    }
    let cancelled = false;
    void pdfDoc
      .getPage(1)
      .then(page => {
        if (cancelled) return;
        const width = page.getViewport({ scale: 1 }).width;
        setDocPageWidthAtScale1(width > 0 ? width : null);
      })
      .catch(() => {
        if (!cancelled) setDocPageWidthAtScale1(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  // Fixed CSS pixels per real centimetre at zoom = 100% (unaffected by zoom).
  const instrumentPxPerCmAtScale1 = useMemo(() => {
    if (!docPageWidthAtScale1 || docPageWidthAtScale1 <= 0) return undefined;
    return (pageWidth / docPageWidthAtScale1) * (72 / 2.54);
  }, [docPageWidthAtScale1, pageWidth]);

  const scrollToPage = useCallback((page: number, smooth = true) => {
    const newPage = Math.max(1, Math.min(page, numPages));
    setCurrentPage(newPage);
    const el = pageRefs.current.get(newPage);
    if (!el) return;

    isProgrammaticScroll.current = true;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
    window.setTimeout(() => {
      isProgrammaticScroll.current = false;
    }, smooth ? 600 : 0);
  }, [numPages]);

  const goToPage = (page: number) => {
    scrollToPage(page);
  };

  const prevExtraBlankPagesRef = useRef(extraBlankPages);
  const prevBlankUrlRef = useRef(pdfUrl);
  useEffect(() => {
    if (prevBlankUrlRef.current !== pdfUrl) {
      prevBlankUrlRef.current = pdfUrl;
      prevExtraBlankPagesRef.current = extraBlankPages;
      return;
    }
    if (pdfNumPages > 0 && extraBlankPages > prevExtraBlankPagesRef.current) {
      const targetPage = pdfNumPages + extraBlankPages;
      requestAnimationFrame(() => scrollToPage(targetPage));
    }
    prevExtraBlankPagesRef.current = extraBlankPages;
  }, [extraBlankPages, pdfNumPages, pdfUrl, scrollToPage]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages === 0) return;

    let rafId: number | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        if (isProgrammaticScroll.current || isZoomingRef.current) return;

        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => ({
            page: Number((entry.target as HTMLElement).dataset.page),
            ratio: entry.intersectionRatio,
          }))
          .sort((a, b) => b.ratio - a.ratio);

        if (visible.length > 0) {
          const nextPage = visible[0].page;
          if (rafId !== null) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            setCurrentPage(nextPage);
            rafId = null;
          });
        }
      },
      {
        root: container,
        threshold: [0, 0.25, 0.5, 1],
        rootMargin: '-20% 0px -55% 0px',
      }
    );

    pageRefs.current.forEach((el) => {
      observer.observe(el);
    });
    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [numPages]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Initialize the CSS variable imperatively since we no longer set it via React style prop.
    // This prevents a flash of unscaled content on first render.
    container.style.setProperty('--pdf-zoom', String(zoomRef.current / 100));

    const updatePageWidth = () => {
      const padding = readOnly ? 0 : 32;
      const available = container.clientWidth - padding;
      setPageWidth(prev => {
        // Ignore small changes (< 24px) to prevent infinite loop from scrollbar flickering
        if (!readOnly && Math.abs(prev - available) < 24) return prev;
        return Math.max(readOnly ? 1 : 280, available);
      });
    };

    updatePageWidth();
    const observer = new ResizeObserver(updatePageWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, [readOnly, sidebarOpen]);



  const applyZoomAtPoint = useCallback(
    (newZoom: number, clientX: number, clientY: number) => {
      const clamped = clampZoom(newZoom);
      const oldZoom = zoomRef.current;
      if (clamped === oldZoom) return;

      const container = scrollContainerRef.current;
      if (!container) {
        zoomRef.current = clamped;
        setZoom(clamped);
        return;
      }

      isZoomingRef.current = true;
      if (zoomEndTimeoutRef.current !== null) {
        clearTimeout(zoomEndTimeoutRef.current);
      }
      zoomEndTimeoutRef.current = window.setTimeout(() => {
        isZoomingRef.current = false;
        zoomEndTimeoutRef.current = null;
      }, 200);

      const ratio = clamped / oldZoom;
      const docLayer = docLayerRef.current;
      const oldDocRect = docLayer?.getBoundingClientRect();

      if (docLayer && oldDocRect && oldDocRect.width > 0) {
        const docOffsetX = clientX - oldDocRect.left;
        const docOffsetY = clientY - oldDocRect.top;

        container.style.setProperty('--pdf-zoom', String(clamped / 100));

        const newDocRect = docLayer.getBoundingClientRect();
        const currentPointClientX = newDocRect.left + docOffsetX * ratio;
        const currentPointClientY = newDocRect.top + docOffsetY * ratio;

        container.scrollLeft = Math.max(0, container.scrollLeft + (currentPointClientX - clientX));
        container.scrollTop = Math.max(0, container.scrollTop + (currentPointClientY - clientY));
      } else {
        container.style.setProperty('--pdf-zoom', String(clamped / 100));
      }

      // Only update React state (which causes a re-render) AFTER the user stops
      // zooming. The CSS variable and zoomRef are updated imperatively above, so
      // the visual output is always correct. The state update just syncs the
      // toolbar percentage display and enables non-zoom features that depend on zoom.
      zoomRef.current = clamped;
      if (zoomEndTimeoutRef.current !== null) clearTimeout(zoomEndTimeoutRef.current);
      zoomEndTimeoutRef.current = window.setTimeout(() => {
        zoomEndTimeoutRef.current = null;
        isZoomingRef.current = false;
        setZoom(zoomRef.current);
      }, 200);
    },
    [] // no external deps — reads only refs
  );

  const applyZoomAtCursor = useCallback(
    (newZoom: number) => {
      const container = scrollContainerRef.current;
      if (!container) {
        setZoom(clampZoom(newZoom));
        return;
      }

      const rect = container.getBoundingClientRect();
      applyZoomAtPoint(newZoom, rect.left + rect.width / 2, rect.top + rect.height / 2);
    },
    [applyZoomAtPoint]
  );



  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const trackPointer = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      lastPointerInContainerRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    let zoomRafId: number | null = null;
    let targetZoom = zoomRef.current;
    let latestPointer = { x: 0, y: 0 };

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      if (zoomRafId === null) {
        // Sync targetZoom with latest actual zoom on gesture start
        targetZoom = zoomRef.current;
      }

      latestPointer = { x: e.clientX, y: e.clientY };

      const isTrackpad = Math.abs(e.deltaY) < 50;
      const multiplier = isTrackpad ? 2.0 : 0.08;
      const zoomDelta = -e.deltaY * multiplier * (targetZoom / 100);

      targetZoom = clampZoom(targetZoom + zoomDelta);

      if (zoomRafId === null) {
        zoomRafId = requestAnimationFrame(() => {
          applyZoomAtPoint(targetZoom, latestPointer.x, latestPointer.y);
          zoomRafId = null;
        });
      }
    };

    const handlePointerLeave = () => {
      lastPointerInContainerRef.current = null;
    };

    container.addEventListener('pointermove', trackPointer);
    container.addEventListener('pointerleave', handlePointerLeave);
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('pointermove', trackPointer);
      container.removeEventListener('pointerleave', handlePointerLeave);
      container.removeEventListener('wheel', handleWheel);
      if (zoomRafId !== null) cancelAnimationFrame(zoomRafId);
    };
  }, [applyZoomAtPoint]);

  // Pinch-to-zoom on touch (normal mode always; draw mode only with finger nav)
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (drawingEnabled && !touchScrollInDrawMode) return;

    const pinchStateRef = { distance: 0, zoom: 100 };

    const touchDistance = (touches: TouchList) => {
      if (touches.length < 2) return 0;
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const touchMidpoint = (touches: TouchList) => ({
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2,
    });

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      pinchStateRef.distance = touchDistance(e.touches);
      pinchStateRef.zoom = zoomRef.current;
    };

    let pinchRafId: number | null = null;
    let targetPinchZoom = 100;
    let targetMidpoint = { x: 0, y: 0 };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || pinchStateRef.distance <= 0) return;

      e.preventDefault();
      const nextDistance = touchDistance(e.touches);
      const rawScale = nextDistance / pinchStateRef.distance;
      const scale = 1 + (rawScale - 1) * 1.5;
      targetMidpoint = touchMidpoint(e.touches);
      targetPinchZoom = pinchStateRef.zoom * scale;

      if (pinchRafId === null) {
        pinchRafId = requestAnimationFrame(() => {
          applyZoomAtPoint(targetPinchZoom, targetMidpoint.x, targetMidpoint.y);
          pinchRafId = null;
        });
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStateRef.distance = 0;
      }
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
      if (pinchRafId !== null) cancelAnimationFrame(pinchRafId);
    };
  }, [applyZoomAtPoint, drawingEnabled, touchScrollInDrawMode]);

  const handleDownload = async () => {
    if (!engagementRecordedRef.current.downloaded) {
      engagementRecordedRef.current.downloaded = true;
      if (engagementContext && setEngagementFlag) {
        setEngagementFlag(engagementContext.topicId, engagementContext.resourceId, pdfUrl, 'downloaded');
      }

      try {
        await downloadFileWithXP({
          url: pdfUrl,
          resourceId: engagementContext?.resourceId || pdfUrl,
          resourceName: fileName,
          resourceType: 'file',
          filename: fileName,
        });
        return;
      } catch (xpError) {
        console.warn('Download with XP failed, falling back to direct download:', xpError);
      }
    } else {
      await logDownload({
        action: 'resource_download',
        url: formatResourceUrl(pdfUrl),
      });
    }

    const link = document.createElement('a');
    link.href = pdfUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const setPageRef = (page: number) => (el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  };

  const persistAnnotations = useCallback(async () => {
    const pages = exportAll();
    const storageMode = mode === 'inline' ? 'temporary' : 'permanent';
    await saveAnnotations(pdfUrl, pages, storageMode);
    markSaved(pages);

    if (onSaveAnnotation) {
      const page1 = pages[1];
      if (!page1) {
        selfSavedAnnotationRef.current = '';
        onSaveAnnotation('');
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, page1.width);
        canvas.height = Math.max(1, page1.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not render saved PDF annotations');
        await applyStoredAnnotation(ctx, canvas, page1);
        const dataUrl = canvas.toDataURL('image/png');
        selfSavedAnnotationRef.current = dataUrl;
        onSaveAnnotation(dataUrl);
      }
    }
  }, [exportAll, markSaved, pdfUrl, mode, onSaveAnnotation]);

  // Auto-save only when idle — never during an active stroke (export blocks the main thread)
  useEffect(() => {
    if (!isDirty) return;

    let cancelled = false;
    let debounceTimer: number | undefined;
    let retryTimer: number | undefined;
    let idleCallbackId: number | undefined;

    const runSave = () => {
      if (cancelled) return;

      if (isDrawingActive()) {
        retryTimer = window.setTimeout(runSave, AUTO_SAVE_RETRY_MS);
        return;
      }

      const save = () => {
        if (cancelled || isDrawingActive()) {
          retryTimer = window.setTimeout(runSave, AUTO_SAVE_RETRY_MS);
          return;
        }
        void persistAnnotations();
      };

      if ('requestIdleCallback' in window) {
        idleCallbackId = window.requestIdleCallback(save, { timeout: 8000 });
      } else {
        save();
      }
    };

    debounceTimer = window.setTimeout(runSave, AUTO_SAVE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      let shouldSave = false;
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
        shouldSave = true;
      }
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
        shouldSave = true;
      }
      if (idleCallbackId !== undefined && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleCallbackId);
        shouldSave = true;
      }

      if (shouldSave) {
        void persistAnnotations();
      }
    };
  }, [isDirty, isDrawingActive, persistAnnotations]);

  // Allow external callers (e.g. Check button) to flush unsaved strokes/shapes/text immediately
  useEffect(() => {
    const handleFlush = (event: Event) => {
      const detail = (event as CustomEvent<{ pdfUrl: string; promises: Promise<void>[] }>).detail;
      if (!detail || detail.pdfUrl !== pdfUrl || !isDirty) return;
      detail.promises.push(persistAnnotations());
    };
    window.addEventListener('learnmates:flush-pdf-annotations', handleFlush);
    return () => window.removeEventListener('learnmates:flush-pdf-annotations', handleFlush);
  }, [pdfUrl, isDirty, persistAnnotations]);

  const completeExit = useCallback(() => {
    setShowSaveDialog(false);
    onClose?.();
  }, [onClose]);

  const cancelExit = useCallback(() => {
    setShowSaveDialog(false);
  }, []);

  const requestClose = useCallback(() => {
    if (isDirty) {
      setShowSaveDialog(true);
      return;
    }
    onClose?.();
  }, [isDirty, onClose]);

  const handleSaveAndExit = useCallback(async () => {
    await persistAnnotations();
    completeExit();
  }, [completeExit, persistAnnotations]);

  const handleDiscardAndExit = useCallback(() => {
    markSaved();
    completeExit();
  }, [completeExit, markSaved]);

  const getPageRestoreGetter = useCallback(
    (pageNum: number) => {
      const cached = pageRestoreGettersRef.current.get(pageNum);
      if (cached) return cached;

      const getter = () =>
        getCachedPage(pageNum) ?? storedPagesRef.current[pageNum] ?? null;
      pageRestoreGettersRef.current.set(pageNum, getter);
      return getter;
    },
    [getCachedPage]
  );

  const renderStart = Math.max(1, currentPage - 2);
  const renderEnd = Math.min(numPages || 1, currentPage + 2);

  useEffect(() => {
    setMountedPages(() => {
      const next = new Set(drawingPages);
      for (let page = renderStart; page <= renderEnd; page++) {
        next.add(page);
      }
      return next;
    });
  }, [renderStart, renderEnd, drawingPages]);

  const isDarkSurface = surface === 'dark' || invertColors;
  const viewerBgClass = readOnly ? 'bg-transparent' : isDarkSurface ? 'bg-black' : 'bg-white';
  const viewerTextClass = isDarkSurface ? 'text-gray-100' : 'text-gray-900';

  // The inline annotation pill stands vertical against the left/right wall and
  // horizontal against the top/bottom wall. Each popover opens toward whichever
  // side actually has room (see the pillPopup layout effect above).
  const pillVertical = pillWall === 'left' || pillWall === 'right';
  const pillPopupPosFor = (tool: PillPopupTool) =>
    pillPopup?.tool === tool ? pillPopupClasses(pillPopup.side, pillPopup.align) : '';
  // Extra margin so the popover sits just outside the pill instead of overlapping it.
  const pillPopupStyleFor = (tool: PillPopupTool): React.CSSProperties => {
    if (pillPopup?.tool !== tool) return {};
    const { side, offset } = pillPopup;
    if (side === 'left') return { marginRight: offset };
    if (side === 'right') return { marginLeft: offset };
    if (side === 'top') return { marginBottom: offset };
    return { marginTop: offset };
  };

  // Compact (i) badge that reveals extra help on hover, focus, or tap without
  // widening the parent popover.
  const renderInfoTip = (id: string, text: string, label: string) => {
    const isOpen = openInfoId === id;
    return (
      <div className="relative group/info shrink-0">
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            setOpenInfoId(current => (current === id ? null : id));
          }}
          className={`flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-md transition ${isOpen ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:bg-gray-700/70 hover:text-gray-200'}`}
          title={text}
          aria-label={label}
          aria-expanded={isOpen}
        >
          <Info className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
        </button>
        <div
          role="tooltip"
          className={`pointer-events-none absolute bottom-full right-0 mb-1.5 z-[70] w-44 sm:w-48 max-w-[calc(100vw-2rem)] rounded-lg border border-gray-700 bg-gray-900 px-2 py-1.5 sm:px-2.5 sm:py-2 text-[10px] sm:text-[11px] leading-snug text-gray-200 shadow-xl ${isOpen ? 'block' : 'hidden group-hover/info:block group-focus-within/info:block'}`}
        >
          {text}
        </div>
      </div>
    );
  };

  // Fixing a set of swatches keeps annotation colours consistent and readable,
  // with a rainbow circle for picking any custom color.
  const isLightHex = (hex: string) => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 180;
  };
  const renderColorSwatches = (current: string, onPick: (color: string) => void) => {
    const isCustom = !ANNOTATION_COLORS.some(
      color => color.value.toLowerCase() === current.toLowerCase()
    );
    const swatchClass = (active: boolean, light: boolean) =>
      `relative flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-full transition-transform duration-150 ${
        active
          ? 'scale-105 ring-2 ring-white ring-offset-2 ring-offset-gray-800 shadow-lg shadow-black/50'
          : `border ${light ? 'border-black/15' : 'border-white/25'} shadow-sm shadow-black/40 hover:scale-110`
      }`;
    return (
      <div className="flex items-center gap-1.5 sm:gap-2 py-0.5">
        {ANNOTATION_COLORS.map(color => {
          const active = current.toLowerCase() === color.value;
          const light = isLightHex(color.value);
          return (
            <button
              key={color.value}
              type="button"
              onClick={() => onPick(color.value)}
              className={swatchClass(active, light)}
              style={{ backgroundColor: color.value }}
              title={color.name}
              aria-label={color.name}
              aria-pressed={active}
            >
              {active && (
                <Check
                  className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${light ? 'text-gray-900' : 'text-white'}`}
                  strokeWidth={3}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
        <span className="h-3.5 sm:h-4 w-px bg-gray-600/80" aria-hidden="true" />
        <label
          className={`${swatchClass(isCustom, isCustom && isLightHex(current))} cursor-pointer`}
          title={isCustom ? `Custom color (${current})` : 'Pick custom color'}
          aria-label="Pick custom color"
        >
          <span
            className="flex h-full w-full items-center justify-center rounded-full"
            style={{
              background: isCustom
                ? current
                : 'conic-gradient(from 0deg, #ff4d4f, #faad14, #fadb14, #52c41a, #13c2c2, #1677ff, #722ed1, #ff4d4f)',
            }}
            aria-hidden="true"
          >
            {isCustom ? (
              <Check
                className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${isLightHex(current) ? 'text-gray-900' : 'text-white'}`}
                strokeWidth={3}
              />
            ) : (
              <span className="flex h-2.5 w-2.5 sm:h-3 sm:w-3 items-center justify-center rounded-full bg-gray-900/75 text-white">
                <Plus className="h-2 w-2 sm:h-2.5 sm:w-2.5" strokeWidth={3} />
              </span>
            )}
          </span>
          <input
            type="color"
            value={current}
            onChange={e => onPick(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="Custom color picker"
          />
        </label>
      </div>
    );
  };

  const textSizeLevel = levelForAnnotationTextSize(annotationTextSize);
  const renderTextSizeControl = () => (
    <label className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-gray-400">
      Size
      <input
        type="range"
        min={ANNOTATION_TEXT_SIZE_MIN_LEVEL}
        max={ANNOTATION_TEXT_SIZE_MAX_LEVEL}
        step={1}
        value={textSizeLevel}
        onChange={event =>
          handleTextSizeChange(annotationTextSizeForLevel(Number(event.target.value)))
        }
        className="lm-slider w-16 sm:w-20"
        style={sliderTrackStyle(textSizeLevel, ANNOTATION_TEXT_SIZE_MIN_LEVEL, ANNOTATION_TEXT_SIZE_MAX_LEVEL)}
      />
      <span className="w-4 tabular-nums text-gray-300">{textSizeLevel}</span>
    </label>
  );

  return (
    <div
      ref={rootRef}
      onPointerDownCapture={sharedPill && groupSetActive ? () => groupSetActive(groupViewerId) : undefined}
      className={`relative w-full flex flex-col ${viewerBgClass} ${viewerTextClass} ${mode === 'modal' ? 'h-screen' : 'h-full min-h-0'}`}
    >
      {showSaveDialog && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div
            className="w-full max-w-md rounded-lg bg-gray-800 border border-gray-600 shadow-xl p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-annotations-title"
          >
            <h3 id="save-annotations-title" className="text-lg font-semibold text-gray-100">
              Save annotations?
            </h3>
            <p className="mt-2 text-sm text-gray-300">
              You have unsaved drawing changes. Save them to this device before leaving?
            </p>
            <div className="mt-5 flex flex-wrap gap-2 justify-end">
              <button
                onClick={cancelExit}
                className="px-3 py-1.5 rounded bg-gray-700 text-gray-200 hover:bg-gray-600 transition text-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleDiscardAndExit}
                className="px-3 py-1.5 rounded bg-gray-700 text-gray-200 hover:bg-gray-600 transition text-sm"
              >
                Don&apos;t save
              </button>
              <button
                onClick={handleSaveAndExit}
                className="px-3 py-1.5 rounded bg-blue-600 text-white hover:bg-blue-500 transition text-sm"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      {!hideToolbar && mode === 'modal' && <div className="bg-gray-800 border-b border-gray-700 px-1.5 py-0.5 sm:px-2 sm:py-1 flex items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {mode === 'modal' && (
            <>
              <Link
                to="/"
                className="flex items-center gap-2 shrink-0 hover:opacity-80 transition-opacity"
                title="Learnmates home"
              >
                <img src="/logo.svg" alt="" className="w-8 h-8 sm:w-9 sm:h-9 md:w-10 md:h-10" />
                <span className="text-sm sm:text-base md:text-lg font-semibold text-gray-100 hidden sm:inline">
                  Learnmates
                </span>
              </Link>
              <div className="w-px h-6 sm:h-7 bg-gray-600 shrink-0 hidden sm:block" />
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <h2 className="text-xs sm:text-sm md:text-base text-gray-300 truncate max-w-[10rem] sm:max-w-md md:max-w-xl">
                  {fileName}
                </h2>
                {numPages > 0 && (
                  <span className="text-xs sm:text-sm text-gray-500 shrink-0">{numPages}p</span>
                )}
                {fetchError && (
                  <span className="text-xs text-amber-400 shrink-0" title={fetchError}>⚠</span>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {mode === 'modal' && (
            <button
              onClick={() => goToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className={`${iconBtn} ${iconBtnIdle} disabled:opacity-50`}
              title="Previous page"
            >
              <ChevronLeft className={toolbarIconSize} />
            </button>
          )}

          {mode === 'modal' && (
            <div className="flex items-center bg-gray-700/80 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded text-xs sm:text-sm">
              <input
                type="number"
                min="1"
                max={numPages}
                value={currentPage}
                onChange={e => goToPage(Number(e.target.value))}
                className="bg-transparent text-gray-100 w-8 sm:w-10 text-center outline-none tabular-nums"
              />
              <span className="text-gray-500">/{numPages || '—'}</span>
            </div>
          )}

          {mode === 'modal' && (
            <button
              onClick={() => goToPage(currentPage + 1)}
              disabled={currentPage >= numPages}
              className={`${iconBtn} ${iconBtnIdle} disabled:opacity-50`}
              title="Next page"
            >
              <ChevronRight className={toolbarIconSize} />
            </button>
          )}

          {mode === 'modal' && <><div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5 hidden sm:block" />

            <button
              onClick={() => applyZoomAtCursor(zoom - 5)}
              className={`${iconBtn} ${iconBtnIdle}`}
              title="Zoom out"
            >
              <ZoomOut className={toolbarIconSize} />
            </button>

            <input
              type="number"
              min="25"
              max="400"
              value={zoomInputValue}
              onFocus={() => {
                setIsEditingZoom(true);
                setZoomInputValue(String(Math.round(zoom)));
              }}
              onChange={e => setZoomInputValue(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  const val = parseInt(e.currentTarget.value, 10);
                  if (!isNaN(val) && val >= 25 && val <= 400) {
                    applyZoomAtCursor(val);
                  }
                  e.currentTarget.blur();
                }
              }}
              onBlur={e => {
                setIsEditingZoom(false);
                const val = parseInt(e.currentTarget.value, 10);
                if (!isNaN(val) && val >= 25 && val <= 400) {
                  applyZoomAtCursor(val);
                } else {
                  setZoomInputValue(String(Math.round(zoom)));
                }
              }}
              className="lm-number-input lm-number-input--plain w-14 sm:w-16 bg-gray-700 text-gray-100 text-xs sm:text-sm text-center rounded outline-none focus:ring-1 focus:ring-blue-500 tabular-nums"
              title="Zoom percentage (25-400%) - Press Enter to apply"
              aria-label="Zoom percentage"
            />
            <span className="text-xs sm:text-sm text-gray-500">%</span>

            <button
              onClick={() => applyZoomAtCursor(zoom + 5)}
              className={`${iconBtn} ${iconBtnIdle}`}
              title="Zoom in"
            >
              <ZoomIn className={toolbarIconSize} />
            </button>

            <div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5 hidden sm:block" />

            <button
              onClick={toggleInvertColors}
              className={`${iconBtn} ${invertColors ? iconBtnActive : iconBtnIdle}`}
              title="Invert PDF colors"
              aria-pressed={invertColors}
            >
              <Moon className={toolbarIconSize} />
            </button>

            {!readOnly && (
              <button
                onClick={toggleAnnotationMode}
                className={`${iconBtn} ${drawingEnabled ? 'bg-purple-600 text-white hover:bg-purple-500' : iconBtnIdle
                  }`}
                title={`${drawingEnabled ? 'Exit annotation mode' : 'Annotate'} (${formatShortcut(shortcutPreferences.toggleAnnotation)})`}
                aria-pressed={drawingEnabled}
                aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleAnnotation)}
              >
                <PenTool className={toolbarIconSize} />
              </button>
            )}</>}

          {mode === 'modal' && (
            <button
              onClick={() => startTransition(() => setSidebarOpen(!sidebarOpen))}
              className={`${iconBtn} ${iconBtnIdle}`}
              title="Page list"
            >
              <Menu className={toolbarIconSize} />
            </button>
          )}

          {mode === 'modal' && (
            <>
              <button
                onClick={async () => {
                  setIsSaving(true);
                  await persistAnnotations();
                  setTimeout(() => setIsSaving(false), 500);
                }}
                disabled={!isDirty}
                className={`${iconBtn} ${iconBtnIdle}`}
                title="Save annotations"
              >
                <Save className={toolbarIconSize} />
              </button>

              <button
                onClick={handleDownload}
                className={`${iconBtn} ${iconBtnIdle}`}
                title="Download PDF"
              >
                <Download className={toolbarIconSize} />
              </button>
            </>
          )}

          {onClose && mode === 'modal' && (
            <>
              <div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5" />
              <button
                onClick={requestClose}
                className={`${iconBtn} ${iconBtnIdle}`}
                title="Close"
              >
                <X className={toolbarIconSize} />
              </button>
            </>
          )}
        </div>
      </div>}

      {drawingEnabled && !readOnly && !hideToolbar && mode === 'modal' && (
        <div className="bg-gray-800/95 border-b border-gray-700 px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
            <button
              onClick={undo}
              disabled={!canUndo}
              className={`${iconBtn} ${iconBtnIdle}`}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className={toolbarIconSize} />
            </button>
            <button
              onClick={redo}
              disabled={!canRedo}
              className={`${iconBtn} ${iconBtnIdle}`}
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className={toolbarIconSize} />
            </button>

            <div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5" />

            <button
              onClick={toggleTouchScrollInDrawMode}
              className={`${iconBtn} ${touchScrollInDrawMode ? iconBtnActive : iconBtnIdle
                }`}
              title="Finger scroll & pinch zoom"
              aria-pressed={touchScrollInDrawMode}
            >
              <Hand className={toolbarIconSize} />
            </button>

            <div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5" />

            <div className="relative tool-dropdown-container">
              <button onClick={() => { setDrawTool('pen'); setActiveDropdown(activeDropdown === 'pen' ? null : 'pen'); }} className={`${iconBtn} ${drawTool === 'pen' ? iconBtnActive : iconBtnIdle}`} title="Pen"><Pen className={toolbarIconSize} /></button>
              {activeDropdown === 'pen' && (
                <div ref={modalDropdownRef} className="absolute top-full left-0 mt-1 bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[180px] sm:min-w-[200px] max-w-[calc(100vw-16px)]">
                  <div className="flex items-center gap-2">
                    <input type="color" value={penColor} onChange={e => setPenColor(e.target.value)} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" title="Pen color" />
                    <label className="flex items-center gap-2 text-gray-400 text-xs flex-1">
                      <span>Size</span>
                      <input type="range" min={PDF_PEN_SIZE_MIN} max={PDF_PEN_SIZE_MAX} step={PDF_PEN_SIZE_STEP} value={penSize} onChange={e => setPenSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[4rem]" style={sliderTrackStyle(penSize, PDF_PEN_SIZE_MIN, PDF_PEN_SIZE_MAX)} />
                      <span className="w-8 tabular-nums text-gray-300">{penSize}</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="relative tool-dropdown-container">
              <button onClick={() => { setDrawTool(isShapeTool(drawTool) ? drawTool : 'line'); setActiveDropdown(activeDropdown === 'shapes' ? null : 'shapes'); }} className={`${iconBtn} ${isShapeTool(drawTool) ? iconBtnActive : iconBtnIdle}`} title="Shapes"><Shapes className={toolbarIconSize} /></button>
              {activeDropdown === 'shapes' && (
                <div ref={modalDropdownRef} data-text-annotation-controls className="absolute top-full left-0 mt-1 bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[200px] sm:min-w-[240px] max-w-[calc(100vw-16px)]">
                  <div className="flex items-center gap-1 rounded-md overflow-hidden border border-gray-600 w-full mb-1">
                    <button onClick={() => setDrawTool('line')} className={`flex-1 p-2 transition flex justify-center ${drawTool === 'line' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Line"><Minus className={toolbarIconSize} /></button>
                    <button onClick={() => setDrawTool('rectangle')} className={`flex-1 p-2 transition border-x border-gray-600 flex justify-center ${drawTool === 'rectangle' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Rectangle"><Square className={toolbarIconSize} /></button>
                    <button onClick={() => setDrawTool('ellipse')} className={`flex-1 p-2 transition border-r border-gray-600 flex justify-center ${drawTool === 'ellipse' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Ellipse"><Circle className={toolbarIconSize} /></button>
                    <button onClick={() => setDrawTool('check')} className={`flex-1 p-2 transition flex justify-center ${drawTool === 'check' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Check mark (click or drag)"><Check className={toolbarIconSize} /></button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input type="color" value={penColor} onChange={e => setPenColor(e.target.value)} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" title="Stroke color" />
                    <label className="flex items-center gap-2 text-gray-400 text-xs flex-1">
                      <span>Border</span>
                      <input type="range" min={PDF_PEN_SIZE_MIN} max={PDF_PEN_SIZE_MAX} step={PDF_PEN_SIZE_STEP} value={penSize} onChange={e => setPenSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[4rem]" style={sliderTrackStyle(penSize, PDF_PEN_SIZE_MIN, PDF_PEN_SIZE_MAX)} />
                      <span className="w-8 tabular-nums text-gray-300">{penSize}</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="relative tool-dropdown-container">
              <button
                onClick={() => {
                  setDrawTool('text');
                  setActiveDropdown(activeDropdown === 'text' ? null : 'text');
                }}
                className={`${iconBtn} ${drawTool === 'text' ? iconBtnActive : iconBtnIdle}`}
                title="Text annotation"
                aria-label="Text annotation settings"
                aria-pressed={drawTool === 'text'}
                aria-expanded={activeDropdown === 'text'}
              >
                <Type className={toolbarIconSize} />
              </button>
              {activeDropdown === 'text' && (
                <div ref={modalDropdownRef} className="absolute top-full left-0 mt-1 bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[200px] sm:min-w-[240px] max-w-[calc(100vw-16px)]">
                  <div className="flex items-center justify-between gap-4">
                    <label className="flex items-center gap-2 text-xs text-gray-400">
                      Color
                      <input
                        type="color"
                        value={textColor}
                        onChange={event => handleTextColorChange(event.target.value)}
                        className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent"
                        aria-label="Text color"
                      />
                    </label>
                    {renderTextSizeControl()}
                  </div>
                  <p className="text-[11px] text-gray-500">Click text to edit or a blank area to add. Drag the right edge to resize; height adjusts automatically. Ctrl+Enter adds a line.</p>
                </div>
              )}
            </div>

            <div className="relative tool-dropdown-container">
              <button onClick={() => { setDrawTool('eraser'); setActiveDropdown(activeDropdown === 'eraser' ? null : 'eraser'); }} className={`${iconBtn} ${drawTool === 'eraser' ? iconBtnActive : iconBtnIdle}`} title="Eraser"><Eraser className={toolbarIconSize} /></button>
              {activeDropdown === 'eraser' && (
                <div ref={modalDropdownRef} className="absolute top-full left-0 mt-1 bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[160px] sm:min-w-[180px] max-w-[calc(100vw-16px)]">
                  <label className="flex items-center gap-2 text-gray-400 text-xs flex-1">
                    <span>Size</span>
                    <input type="range" min={1} max={100} value={eraserSize} onChange={e => setEraserSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[4rem]" style={sliderTrackStyle(eraserSize, 1, 100)} />
                    <span className="w-6 tabular-nums text-gray-300">{eraserSize}</span>
                  </label>
                </div>
              )}
            </div>

            <div className="relative tool-dropdown-container">
              <button
                onClick={() => { setDrawTool('lasso'); setActiveDropdown(activeDropdown === 'lasso' ? null : 'lasso'); }}
                className={`${iconBtn} ${drawTool === 'lasso' ? iconBtnActive : iconBtnIdle}`}
                title="Lasso select"
                aria-pressed={drawTool === 'lasso'}
                aria-expanded={activeDropdown === 'lasso'}
              >
                <Lasso className={toolbarIconSize} />
              </button>
              {activeDropdown === 'lasso' && (
                <div ref={modalDropdownRef} className="absolute top-full left-0 mt-1 w-36 sm:w-44 max-w-[calc(100vw-16px)] bg-gray-800 border border-gray-700 rounded-xl p-1 sm:p-1.5 shadow-xl z-50 flex flex-col gap-0.5 sm:gap-1">
                  <div className={`flex items-center gap-1 rounded-lg pr-1 transition ${lassoMode === 'touch' ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}>
                    <button
                      type="button"
                      onClick={() => { setLassoMode('touch'); setDrawTool('lasso'); }}
                      className="flex flex-1 items-center gap-2 p-1.5 text-left text-xs font-medium"
                      aria-pressed={lassoMode === 'touch'}
                    >
                      Touch
                    </button>
                    {renderInfoTip('lasso-touch-modal', 'Select objects you brush across or circle.', 'Touch lasso info')}
                  </div>
                  <div className={`flex items-center gap-1 rounded-lg pr-1 transition ${lassoMode === 'enclose' ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}>
                    <button
                      type="button"
                      onClick={() => { setLassoMode('enclose'); setDrawTool('lasso'); }}
                      className="flex flex-1 items-center gap-2 p-1.5 text-left text-xs font-medium"
                      aria-pressed={lassoMode === 'enclose'}
                    >
                      Circle around
                    </button>
                    {renderInfoTip('lasso-enclose-modal', 'Circle around objects to select them — forgiving if you miss an edge.', 'Circle around lasso info')}
                  </div>
                </div>
              )}
            </div>

            <div className="w-px h-6 sm:h-7 bg-gray-700 mx-0.5" />

            <button
              onClick={clearAll}
              className={`${iconBtn} text-red-400 hover:bg-red-900/40`}
              title="Clear all annotations"
            >
              <Trash2 className={toolbarIconSize} />
            </button>
          </div>


        </div>
      )}

      {mode === 'inline' && !readOnly && isPillGroupActive && (
        <div
          ref={pillRef}
          role="toolbar"
          aria-label="Annotation tools"
          onPointerDown={handlePillPointerDown}
          onPointerMove={handlePillPointerMove}
          onPointerUp={handlePillPointerUp}
          onPointerCancel={handlePillPointerUp}
          className={`absolute z-20 flex select-none gap-0.5 rounded-full border border-gray-600 sm:border-2 bg-gray-900/95 shadow-xl sm:shadow-2xl backdrop-blur-sm ${pillVertical ? 'flex-col items-center px-0.5 sm:px-1 py-1 sm:py-1.5' : 'flex-row items-center px-1 sm:px-1.5 py-0.5 sm:py-1'} ${pillLocked ? 'cursor-default' : pillDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{
            touchAction: 'none',
            ...(pillPos
              ? { left: pillPos.x, top: pillPos.y }
              : { left: '50%', top: 12, transform: 'translateX(-50%)' }),
          }}
        >
          <span className="group relative flex items-center pl-0.5 pr-0.5 text-gray-500 sm:pl-1">
            <GripVertical
              className={`${pillIconSize} transition-colors ${pillLocked ? 'opacity-40' : 'group-hover:text-gray-300'}`}
              aria-hidden="true"
            />
            <button
              type="button"
              data-pill-drag-handle
              disabled={pillLocked}
              className={`absolute left-1/2 top-1/2 z-10 flex h-10 w-9 sm:h-11 sm:w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-transparent ${pillLocked ? 'cursor-default' : pillDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              title={pillLocked ? 'Toolbar is locked' : 'Drag annotation toolbar'}
              aria-label={pillLocked ? 'Toolbar is locked' : 'Drag annotation toolbar'}
            />
          </span>

          <button
            onClick={() => setDrawingEnabled(false)}
            className={`relative z-20 ${pillIconBtn} ${!drawingEnabled ? iconBtnActive : iconBtnIdle}`}
            title="Pointer (read & scroll, annotation off)"
            aria-label="Pointer mode"
            aria-pressed={!drawingEnabled}
          >
            <MousePointer2 className={pillIconSize} />
          </button>

          <div className={pillVertical ? 'h-px w-4 sm:w-5 bg-gray-700 my-0.5' : 'w-px h-4 sm:h-5 bg-gray-700 mx-0.5'} />

          <div className="relative tool-dropdown-container" data-pill-tool="pen">
            <button
              onClick={() => { activateDrawTool('pen'); setActiveDropdown(activeDropdown === 'pen' ? null : 'pen'); }}
              className={`${pillIconBtn} ${drawingEnabled && drawTool === 'pen' ? iconBtnActive : iconBtnIdle}`}
              title="Pen"
              aria-pressed={drawingEnabled && drawTool === 'pen'}
            >
              <Pen className={pillIconSize} />
            </button>
            {activeDropdown === 'pen' && pillPopup?.tool === 'pen' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('pen')} bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[185px] sm:min-w-[210px] max-w-[calc(100vw-16px)]`} style={pillPopupStyleFor('pen')}>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="text-gray-400 text-[11px] sm:text-xs">Color</span>
                  {renderColorSwatches(penColor, setPenColor)}
                </div>
                <label className="flex items-center gap-1.5 sm:gap-2 text-gray-400 text-[11px] sm:text-xs flex-1">
                  <span>Size</span>
                  <input type="range" min={PDF_PEN_SIZE_MIN} max={PDF_PEN_SIZE_MAX} step={PDF_PEN_SIZE_STEP} value={penSize} onChange={e => setPenSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[3.5rem] sm:min-w-[4rem]" style={sliderTrackStyle(penSize, PDF_PEN_SIZE_MIN, PDF_PEN_SIZE_MAX)} />
                  <span className="w-7 sm:w-8 tabular-nums text-gray-300">{penSize}</span>
                </label>
              </div>
            )}
          </div>

          <div className="relative tool-dropdown-container" data-pill-tool="shapes">
            <button
              onClick={() => { activateDrawTool(isShapeTool(drawTool) ? drawTool : 'line'); setActiveDropdown(activeDropdown === 'shapes' ? null : 'shapes'); }}
              className={`${pillIconBtn} ${drawingEnabled && isShapeTool(drawTool) ? iconBtnActive : iconBtnIdle}`}
              title="Shapes"
              aria-pressed={drawingEnabled && isShapeTool(drawTool)}
            >
              <Shapes className={pillIconSize} />
            </button>
            {activeDropdown === 'shapes' && pillPopup?.tool === 'shapes' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('shapes')} bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[195px] sm:min-w-[240px] max-w-[calc(100vw-16px)]`} style={pillPopupStyleFor('shapes')}>
                <div className="flex items-center gap-1 rounded-md overflow-hidden border border-gray-600 w-full mb-0.5 sm:mb-1">
                  <button onClick={() => activateDrawTool('line')} className={`flex-1 p-1.5 sm:p-2 transition flex justify-center ${drawingEnabled && drawTool === 'line' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Line"><Minus className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></button>
                  <button onClick={() => activateDrawTool('rectangle')} className={`flex-1 p-1.5 sm:p-2 transition border-x border-gray-600 flex justify-center ${drawingEnabled && drawTool === 'rectangle' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Rectangle"><Square className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></button>
                  <button onClick={() => activateDrawTool('ellipse')} className={`flex-1 p-1.5 sm:p-2 transition border-r border-gray-600 flex justify-center ${drawingEnabled && drawTool === 'ellipse' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Ellipse"><Circle className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></button>
                  <button onClick={() => activateDrawTool('check')} className={`flex-1 p-1.5 sm:p-2 transition flex justify-center ${drawingEnabled && drawTool === 'check' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-700'}`} title="Check mark (click or drag)"><Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></button>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="text-gray-400 text-[11px] sm:text-xs">Color</span>
                  {renderColorSwatches(penColor, setPenColor)}
                </div>
                <label className="flex items-center gap-1.5 sm:gap-2 text-gray-400 text-[11px] sm:text-xs flex-1">
                  <span>Border</span>
                  <input type="range" min={PDF_PEN_SIZE_MIN} max={PDF_PEN_SIZE_MAX} step={PDF_PEN_SIZE_STEP} value={penSize} onChange={e => setPenSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[3.5rem] sm:min-w-[4rem]" style={sliderTrackStyle(penSize, PDF_PEN_SIZE_MIN, PDF_PEN_SIZE_MAX)} />
                  <span className="w-7 sm:w-8 tabular-nums text-gray-300">{penSize}</span>
                </label>
              </div>
            )}
          </div>

          <div className="relative tool-dropdown-container" data-pill-tool="text">
            <button
              onClick={() => { activateDrawTool('text'); setActiveDropdown(activeDropdown === 'text' ? null : 'text'); }}
              className={`${pillIconBtn} ${drawingEnabled && drawTool === 'text' ? iconBtnActive : iconBtnIdle}`}
              title="Text annotation"
              aria-label="Text annotation settings"
              aria-pressed={drawingEnabled && drawTool === 'text'}
              aria-expanded={activeDropdown === 'text'}
            >
              <Type className={pillIconSize} />
            </button>
            {activeDropdown === 'text' && pillPopup?.tool === 'text' && (
              <div ref={pillPopupRef} data-text-annotation-controls className={`absolute ${pillPopupPosFor('text')} bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 min-w-[185px] sm:min-w-[200px] max-w-[calc(100vw-16px)]`} style={pillPopupStyleFor('text')}>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
                  <label className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-gray-400">
                    Color
                    {renderColorSwatches(textColor, handleTextColorChange)}
                  </label>
                  <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3">
                    {renderTextSizeControl()}
                    {renderInfoTip(
                      'text-help',
                      'Click text to edit or a blank area to add. Drag the right edge to resize; height adjusts automatically. Ctrl+Enter adds a line.',
                      'Text annotation help'
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="relative tool-dropdown-container" data-pill-tool="eraser">
            <button
              onClick={() => { activateDrawTool('eraser'); setActiveDropdown(activeDropdown === 'eraser' ? null : 'eraser'); }}
              className={`${pillIconBtn} ${drawingEnabled && drawTool === 'eraser' ? iconBtnActive : iconBtnIdle}`}
              title="Eraser"
              aria-pressed={drawingEnabled && drawTool === 'eraser'}
            >
              <Eraser className={pillIconSize} />
            </button>
            {activeDropdown === 'eraser' && pillPopup?.tool === 'eraser' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('eraser')} bg-gray-800 border border-gray-700 rounded-lg p-2 sm:p-3 shadow-xl z-50 flex flex-col gap-2 sm:gap-3 min-w-[155px] sm:min-w-[180px] max-w-[calc(100vw-16px)]`} style={pillPopupStyleFor('eraser')}>
                <label className="flex items-center gap-1.5 sm:gap-2 text-gray-400 text-[11px] sm:text-xs flex-1">
                  <span>Size</span>
                  <input type="range" min={1} max={100} value={eraserSize} onChange={e => setEraserSize(Number(e.target.value))} className="lm-slider flex-1 min-w-[3.5rem] sm:min-w-[4rem]" style={sliderTrackStyle(eraserSize, 1, 100)} />
                  <span className="w-6 tabular-nums text-gray-300">{eraserSize}</span>
                </label>
              </div>
            )}
          </div>

          <div className="relative tool-dropdown-container" data-pill-tool="lasso">
            <button
              onClick={() => { activateDrawTool('lasso'); setActiveDropdown(activeDropdown === 'lasso' ? null : 'lasso'); }}
              className={`${pillIconBtn} ${drawingEnabled && drawTool === 'lasso' ? iconBtnActive : iconBtnIdle}`}
              title="Lasso select"
              aria-pressed={drawingEnabled && drawTool === 'lasso'}
              aria-expanded={activeDropdown === 'lasso'}
            >
              <Lasso className={pillIconSize} />
            </button>
            {activeDropdown === 'lasso' && pillPopup?.tool === 'lasso' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('lasso')} w-36 sm:w-44 max-w-[calc(100vw-16px)] bg-gray-800 border border-gray-700 rounded-xl p-1 sm:p-1.5 shadow-xl z-50 flex flex-col gap-0.5 sm:gap-1`} style={pillPopupStyleFor('lasso')}>
                <div className={`flex items-center gap-1 rounded-lg pr-0.5 sm:pr-1 transition ${lassoMode === 'touch' ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}>
                  <button
                    type="button"
                    onClick={() => { setLassoMode('touch'); activateDrawTool('lasso'); }}
                    className="flex flex-1 items-center gap-1.5 sm:gap-2 p-1 sm:p-1.5 text-left text-[11px] sm:text-xs font-medium"
                    aria-pressed={lassoMode === 'touch'}
                  >
                    Touch
                  </button>
                  {renderInfoTip('lasso-touch', 'Select objects you brush across or circle.', 'Touch lasso info')}
                </div>
                <div className={`flex items-center gap-1 rounded-lg pr-0.5 sm:pr-1 transition ${lassoMode === 'enclose' ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}>
                  <button
                    type="button"
                    onClick={() => { setLassoMode('enclose'); activateDrawTool('lasso'); }}
                    className="flex flex-1 items-center gap-1.5 sm:gap-2 p-1 sm:p-1.5 text-left text-[11px] sm:text-xs font-medium"
                    aria-pressed={lassoMode === 'enclose'}
                  >
                    Circle around
                  </button>
                  {renderInfoTip('lasso-enclose', 'Circle around objects to select them — forgiving if you miss an edge.', 'Circle around lasso info')}
                </div>
              </div>
            )}
          </div>

          <div className="relative tool-dropdown-container" data-pill-tool="geometry">
            <button
              onClick={() => setActiveDropdown(activeDropdown === 'geometry' ? null : 'geometry')}
              className={`${pillIconBtn} ${instruments.length > 0 ? iconBtnActive : iconBtnIdle}`}
              title="Geometry tools"
              aria-label="Geometry tools"
              aria-pressed={instruments.length > 0}
              aria-expanded={activeDropdown === 'geometry'}
            >
              <Ruler className={pillIconSize} />
            </button>
            {activeDropdown === 'geometry' && pillPopup?.tool === 'geometry' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('geometry')} w-36 sm:w-44 max-w-[calc(100vw-16px)] bg-gray-800 border border-gray-700 rounded-xl p-1.5 sm:p-2 shadow-xl z-50 flex flex-col gap-0.5 sm:gap-1`} style={pillPopupStyleFor('geometry')}>
                {GEOMETRY_INSTRUMENTS.map(({ id, label, Icon }) => {
                  const active = instruments.some(entry => entry.instrument === id);
                  return (
                    <button
                      key={id}
                      onClick={() => addInstrument(id)}
                      className={`flex items-center gap-2 sm:gap-2.5 w-full text-left rounded-lg p-1.5 sm:p-2 transition ${active ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}
                    >
                      <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                      <span className="text-xs sm:text-sm font-medium">{label}</span>
                    </button>
                  );
                })}
                <div className="flex items-center justify-between px-1.5 sm:px-2 pt-0.5 text-[10px] sm:text-[11px] text-gray-400">
                  <span>Tap to add</span>
                  {renderInfoTip(
                    'geometry-help',
                    'Place as many as you need. Drag the body to move, the amber top handle to rotate, the green handle to extend, and trace with the pen / circle buttons.',
                    'Geometry tools help'
                  )}
                </div>
              </div>
            )}
          </div>

          <div className={pillVertical ? 'h-px w-4 sm:w-5 bg-gray-700 my-0.5' : 'w-px h-4 sm:h-5 bg-gray-700 mx-0.5'} />

          <button onClick={undo} disabled={!canUndo} className={`${pillIconBtn} ${iconBtnIdle}`} title="Undo" aria-label="Undo"><Undo2 className={pillIconSize} /></button>
          <button onClick={redo} disabled={!canRedo} className={`${pillIconBtn} ${iconBtnIdle}`} title="Redo" aria-label="Redo"><Redo2 className={pillIconSize} /></button>

          <div className={pillVertical ? 'h-px w-4 sm:w-5 bg-gray-700 my-0.5' : 'w-px h-4 sm:h-5 bg-gray-700 mx-0.5'} />

          {sharedPill?.timer && (
            <>
              <button
                onClick={() => sharedPill.timer?.onToggle()}
                className={`relative ${pillIconBtn} ${sharedPill.timer.open ? iconBtnActive : iconBtnIdle}`}
                title={sharedPill.timer.open ? 'Hide timer' : 'Show timer'}
                aria-label={sharedPill.timer.open ? 'Hide timer panel' : 'Show timer panel'}
                aria-pressed={sharedPill.timer.open}
              >
                <Timer className={pillIconSize} />
                {sharedPill.timer.running && (
                  <span className="absolute right-0 top-0 h-1.5 w-1.5 sm:h-2 sm:w-2 -translate-y-0.5 translate-x-0.5 animate-pulse rounded-full bg-emerald-500 ring-2 ring-gray-900" aria-hidden="true" />
                )}
              </button>

              <div className={pillVertical ? 'h-px w-4 sm:w-5 bg-gray-700 my-0.5' : 'w-px h-4 sm:h-5 bg-gray-700 mx-0.5'} />
            </>
          )}

          <div className="relative tool-dropdown-container" data-pill-tool="more">
            <button
              onClick={() => setPillMenuOpen(open => !open)}
              className={`${pillIconBtn} ${pillMenuOpen ? iconBtnActive : iconBtnIdle}`}
              title="More options"
              aria-label="More annotation options"
              aria-expanded={pillMenuOpen}
            >
              <MoreVertical className={pillIconSize} />
            </button>
            {pillMenuOpen && pillPopup?.tool === 'more' && (
              <div ref={pillPopupRef} className={`absolute ${pillPopupPosFor('more')} w-44 sm:w-52 max-w-[calc(100vw-16px)] bg-gray-800 border border-gray-700 rounded-xl p-1.5 sm:p-2 shadow-xl z-50 flex flex-col gap-0.5 sm:gap-1`} style={pillPopupStyleFor('more')}>
                <div className="flex items-center justify-between gap-1.5 sm:gap-2 rounded-lg p-1.5 sm:p-2 text-gray-300">
                  <span className="text-xs sm:text-sm font-medium">Zoom</span>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => applyZoomAtCursor(zoom - 5)} className={`${pillIconBtn} ${iconBtnIdle} shrink-0`} title="Zoom out" aria-label="Zoom out">
                      <ZoomOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <input
                        type="number"
                        min="25"
                        max="400"
                        value={zoomInputValue}
                        onFocus={() => {
                          setIsEditingZoom(true);
                          setZoomInputValue(String(Math.round(zoom)));
                        }}
                        onChange={e => setZoomInputValue(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            const val = parseInt(e.currentTarget.value, 10);
                            if (!isNaN(val) && val >= 25 && val <= 400) {
                              applyZoomAtCursor(val);
                            }
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={e => {
                          setIsEditingZoom(false);
                          const val = parseInt(e.currentTarget.value, 10);
                          if (!isNaN(val) && val >= 25 && val <= 400) {
                            applyZoomAtCursor(val);
                          } else {
                            setZoomInputValue(String(Math.round(zoom)));
                          }
                        }}
                        className="lm-number-input lm-number-input--plain w-9 sm:w-10 shrink-0 bg-gray-700 text-gray-100 text-[11px] sm:text-xs text-center rounded outline-none focus:ring-1 focus:ring-blue-500 tabular-nums"
                        title="Zoom percentage (25-400%) - type or press Enter"
                        aria-label="Zoom percentage"
                      />
                      <span className="text-[11px] sm:text-xs text-gray-500">%</span>
                    </div>
                    <button onClick={() => applyZoomAtCursor(zoom + 5)} className={`${pillIconBtn} ${iconBtnIdle} shrink-0`} title="Zoom in" aria-label="Zoom in">
                      <ZoomIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </button>
                  </div>
                </div>
                <div
                  className={`flex items-center gap-1 rounded-lg pr-0.5 sm:pr-1 transition ${invertColors ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}
                  title="Invert page colours for dark reading."
                >
                  <button
                    onClick={toggleInvertColors}
                    className="flex flex-1 items-center gap-2 sm:gap-2.5 p-1.5 sm:p-2 text-left"
                    aria-pressed={invertColors}
                  >
                    <Moon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                    <span className="text-xs sm:text-sm font-medium whitespace-nowrap">{invertColors ? 'Dark mode · on' : 'Dark mode'}</span>
                  </button>
                  {renderInfoTip('dark-mode', 'Invert page colours for dark reading.', 'Dark mode info')}
                </div>
                <div
                  className={`flex items-center gap-1 rounded-lg pr-0.5 sm:pr-1 transition ${touchScrollInDrawMode ? 'bg-blue-600/20 text-blue-200' : 'text-gray-300 hover:bg-gray-700'}`}
                  title="Finger touch scrolls and pinch-zooms; use a pen/stylus to draw."
                >
                  <button
                    onClick={toggleTouchScrollInDrawMode}
                    className="flex flex-1 items-center gap-2 sm:gap-2.5 p-1.5 sm:p-2 text-left"
                    aria-pressed={touchScrollInDrawMode}
                  >
                    <Hand className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                    <span className="text-xs sm:text-sm font-medium whitespace-nowrap">Touch scroll{touchScrollInDrawMode ? ' · on' : ''}</span>
                  </button>
                  {renderInfoTip('touch-scroll', 'Finger touch scrolls and pinch-zooms; use a pen/stylus to draw.', 'Touch scroll info')}
                </div>
                <div
                  className={`flex items-center gap-1 rounded-lg pr-0.5 sm:pr-1 transition ${pillLocked ? 'bg-amber-500/20 text-amber-200' : 'text-gray-300 hover:bg-gray-700'}`}
                  title="Keep the toolbar fixed in its current position."
                >
                  <button
                    type="button"
                    onClick={() => setPillLocked(locked => !locked)}
                    className="flex flex-1 items-center gap-2 sm:gap-2.5 p-1.5 sm:p-2 text-left"
                    aria-pressed={pillLocked}
                  >
                    {pillLocked ? <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> : <Unlock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />}
                    <span className="text-xs sm:text-sm font-medium whitespace-nowrap">Lock toolbar{pillLocked ? ' · on' : ''}</span>
                  </button>
                  {renderInfoTip('lock-toolbar', 'Keep the toolbar fixed in its current position.', 'Lock toolbar info')}
                </div>
                <button
                  onClick={clearAll}
                  className="flex items-center gap-2 sm:gap-2.5 w-full text-left rounded-lg p-1.5 sm:p-2 text-red-400 hover:bg-red-900/40 transition"
                >
                  <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                  <span className="text-xs sm:text-sm font-medium whitespace-nowrap">Clear all annotations</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden relative z-0">
        <div
          ref={setSidebarEl}
          className={`lm-scrollbar-dark absolute left-0 top-0 bottom-0 bg-gray-800 border-r border-gray-700 overflow-y-auto p-2 sm:p-3 md:p-4 transition-all duration-300 ease-out z-40 w-36 sm:w-44 md:w-52 lg:w-56 ${mode === 'modal' && sidebarOpen ? 'translate-x-0 visible' : '-translate-x-full invisible hidden'
            }`}
        >
          {numPages > 0 ? (
            <>
              <p className="text-[10px] sm:text-xs uppercase tracking-wide text-gray-500 mb-2 sm:mb-3 px-1">
                Pages
              </p>
              <div className="space-y-2 sm:space-y-2.5">
                {Array.from({ length: numPages }, (_, i) => i + 1).map(page =>
                  pdfDoc && thumbnailWidth > 0 ? (
                    <PdfSidebarPageThumb
                      key={page}
                      pdfDoc={pdfDoc}
                      pageNumber={page}
                      thumbnailWidth={thumbnailWidth}
                      cacheKey={pdfUrl}
                      scrollRoot={sidebarEl}
                      eager={page === 1}
                      isActive={currentPage === page}
                      onSelect={() => goToPage(page)}
                    />
                  ) : (
                    <button
                      key={page}
                      type="button"
                      onClick={() => goToPage(page)}
                      className={`w-full aspect-[210/297] rounded border-2 flex items-center justify-center text-sm font-medium transition ${currentPage === page
                        ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                        : 'border-gray-600 bg-gray-700 text-gray-300 hover:bg-gray-600'
                        }`}
                    >
                      {page}
                    </button>
                  )
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-center h-full">
              <div className="text-xs text-gray-500 text-center">Loading pages...</div>
            </div>
          )}
        </div>

        <div
          ref={scrollContainerRef}
          className={`lm-scrollbar flex-1 overflow-y-auto overflow-x-auto ${viewerBgClass} ${
            readOnly ? 'p-0' : mode === 'inline' ? 'p-4 pt-14 sm:pt-16' : 'p-4'
          }`}
          style={{ touchAction: 'pan-x pan-y pinch-zoom' } as React.CSSProperties}
          data-pdf-scroll-container="true"
        >
          {!pdfFile ? (
            mode === 'inline' ? (
              <PdfInlineLoadingPlaceholder />
            ) : (
              <PdfDocumentSkeleton pageCount={2} />
            )
          ) : (() => {
            const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);
            const isSidePageAllowed = (page: number) => {
              const aspect = pageAspectRatios[page] ?? pageAspectRatiosRef.current[page];
              return (
                pdfNumPages > 1 ||
                (aspect !== undefined && Math.abs(aspect - A4_ASPECT) <= A4_ASPECT * 0.12)
              );
            };
            const canShowSideControls = Boolean(
              onSideBlankPageChange && !readOnly && pageNumbers.some(isSidePageAllowed)
            );
            const hasAnyLeftBlankPage = pageNumbers.some(
              page => isSidePageAllowed(page) && Boolean(sideBlankPages[page]?.left)
            );
            const hasAnyRightBlankPage = pageNumbers.some(
              page => isSidePageAllowed(page) && Boolean(sideBlankPages[page]?.right)
            );
            const leftGutter = hasAnyLeftBlankPage
              ? `calc(${pageWidth}px * var(--pdf-zoom, 1))`
              : canShowSideControls
                ? '2rem'
                : '0px';
            const rightGutter = hasAnyRightBlankPage
              ? `calc(${pageWidth}px * var(--pdf-zoom, 1))`
              : canShowSideControls
                ? '2rem'
                : '0px';

            return (
            <div
              style={{
                width: `max(100%, calc(${pageWidth}px * var(--pdf-zoom, 1) + ${leftGutter} + ${rightGutter}))`,
                paddingLeft: leftGutter,
                paddingRight: rightGutter,
              }}
              className="flex flex-col items-center"
            >
              <div
                ref={docLayerRef}
                className="relative"
                style={{ width: `calc(${pageWidth}px * var(--pdf-zoom, 1))` }}
              >
              {mode === 'inline' && !readOnly &&
                instruments.map((entry, index) => (
                  <PdfInstrumentOverlay
                    key={entry.id}
                    instrument={entry.instrument}
                    index={index}
                    pxPerCm={instrumentPxPerCmAtScale1}
                    basePageWidth={pageWidth}
                    docLayerRef={docLayerRef}
                    scrollContainerRef={scrollContainerRef}
                    onClose={() => removeInstrument(entry.id)}
                    onTraceLine={entry.instrument === 'ruler' ? handleTraceLine : undefined}
                    onTraceCircle={entry.instrument === 'compass' ? handleTraceCircle : undefined}
                    onTraceArc={entry.instrument === 'compass' ? handleTraceArc : undefined}
                  />
                ))}
              <Document
                file={pdfFile}
                options={documentOptions}
                onLoadSuccess={onDocumentLoadSuccess}
                loading={
                  mode === 'inline' ? (
                    <PdfInlineLoadingPlaceholder />
                  ) : (
                    <PdfDocumentSkeleton pageCount={2} />
                  )
                }
                error={<div className="text-red-400 p-8 text-center">Failed to load PDF</div>}
                onLoadError={(error) => console.error('PDF Load Error:', error)}
                className={`flex flex-col ${readOnly ? 'gap-0' : 'gap-[calc(12px*var(--pdf-zoom,1))]'} ${invertColors ? 'invert hue-rotate-180' : ''}`}
              >
                {numPages > 0 &&
                  pageNumbers.map(pageNum => {
                    const isBlankPage = pdfNumPages > 0 && pageNum > pdfNumPages;
                    const shouldRenderPage =
                      drawingPages.has(pageNum) || mountedPages.has(pageNum);
                    const sidePages = sideBlankPages[pageNum] ?? { left: false, right: false };
                    const leftSidePageNumber = -(pageNum * 2);
                    const rightSidePageNumber = -(pageNum * 2 + 1);
                    const measuredPageAspect =
                      pageAspectRatios[pageNum] ?? pageAspectRatiosRef.current[pageNum];
                    const pageAspectRatio =
                      measuredPageAspect ?? A4_ASPECT;
                    const canShowSidePages = isSidePageAllowed(pageNum);
                    const visibleSidePages = canShowSidePages
                      ? sidePages
                      : { left: false, right: false };
                    const renderSideBlankPage = (side: 'left' | 'right', sidePageNumber: number) => (
                      <div
                        key={side}
                        className={`absolute top-0 shrink-0 ${side === 'left' ? 'right-full' : 'left-full'}`}
                        style={{
                          width: `calc(${pageWidth}px * var(--pdf-zoom, 1))`,
                        }}
                      >
                        <MemoizedPdfDrawablePage
                          mode={mode}
                          pageNumber={sidePageNumber}
                          pageWidth={pageWidth}
                          pageBorder={pageBorder}
                          zoom={zoom}
                          renderZoom={PDF_RENDER_ZOOM}
                          isBlankPage
                          blankPageAspect={pageAspectRatio}
                          pdfCacheKey={pdfUrl}
                          drawingEnabled={drawingEnabled}
                          drawTool={drawTool}
                          penColor={penColor}
                          textColor={textColor}
                          penSize={effectivePenSize}
                          eraserSize={eraserSize}
                          lassoMode={lassoMode}
                          annotationTextSize={annotationTextSize}
                          onTextActionSelect={handleTextActionSelect}
                          onTextActionUpdate={handleTextActionUpdate}
                          onTextActionDelete={handleTextActionDelete}
                          onReplacePageActions={handleReplacePageActions}
                          onCanvasMount={handleCanvasMount}
                          onActionComplete={handleActionComplete}
                          onDrawingActiveChange={handleDrawingActiveChange}
                          onPageAspectMeasured={handlePageAspectMeasured}
                          allowTouchNavigation={touchScrollInDrawMode}
                          restoredAnnotation={storedPages[sidePageNumber] ?? null}
                          getRestoredAnnotation={getPageRestoreGetter(sidePageNumber)}
                        />
                        {onSideBlankPageChange && !readOnly && (
                          <button
                            type="button"
                            onClick={event => {
                              event.stopPropagation();
                              replacePageActions(sidePageNumber, [], docPageWidthAtScale1 ?? 595);
                              onSideBlankPageChange(pageNum, side, false);
                            }}
                            className="absolute right-2 top-2 z-30 inline-flex items-center gap-1 rounded-md bg-gray-900/75 px-2 py-1 text-[11px] font-medium text-white shadow transition-colors hover:bg-red-600"
                            title={`Remove ${side} blank page`}
                            aria-label={`Remove ${side} blank page for page ${pageNum}`}
                          >
                            <X className="h-3 w-3" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    );
                    const renderSidePageControl = (side: 'left' | 'right') => (
                      <button
                        key={side}
                        type="button"
                        onClick={event => {
                          event.stopPropagation();
                          onSideBlankPageChange?.(pageNum, side, true);
                        }}
                        className={`group absolute top-1/2 inline-flex h-6 w-6 sm:h-7 sm:w-7 -translate-y-1/2 items-center justify-center rounded-full border border-gray-300/50 text-gray-500/50 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-gray-600/50 dark:text-gray-400/50 dark:hover:border-blue-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 ${
                          side === 'left' ? 'right-full mr-2 sm:mr-3' : 'left-full ml-2 sm:ml-3'
                        }`}
                        title={`Add blank page to the ${side} of page ${pageNum}`}
                        aria-label={`Add blank page to the ${side} of page ${pageNum}`}
                      >
                        <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.75} />
                      </button>
                    );

                    return (
                      <div
                        key={pageNum}
                        className="relative w-full"
                      >
                        <div
                          ref={setPageRef(pageNum)}
                          data-page={pageNum}
                          className="relative w-full"
                        >
                          {visibleSidePages.left
                            ? renderSideBlankPage('left', leftSidePageNumber)
                            : canShowSidePages && onSideBlankPageChange && !readOnly
                              ? renderSidePageControl('left')
                              : null}
                          <div className="relative w-full">
                            <div className="relative">
                                {isBlankPage && pageNum === numPages && onRemoveLastBlankPage && !readOnly && (
                                  <button
                                    type="button"
                                    onClick={event => {
                                      event.stopPropagation();
                                      replacePageActions(pageNum, [], docPageWidthAtScale1 ?? 595);
                                      onRemoveLastBlankPage();
                                    }}
                                    className="absolute right-2 top-2 z-30 inline-flex items-center gap-1 rounded-md bg-gray-900/75 px-2 py-1 text-[11px] font-medium text-white shadow transition-colors hover:bg-red-600"
                                    title="Remove this blank page"
                                  >
                                    <X className="h-3 w-3" />
                                    <span>Remove blank page</span>
                                  </button>
                                )}
                                {shouldRenderPage ? (
                                  <MemoizedPdfDrawablePage
                                    mode={mode}
                                    pageNumber={pageNum}
                                    pageWidth={pageWidth}
                                    pageBorder={pageBorder}
                                    zoom={zoom}
                                    renderZoom={PDF_RENDER_ZOOM}
                                    fillContainer={mode === 'inline' && pageNum === numPages && !onAddBlankPage}
                                    isBlankPage={isBlankPage}
                                    pdfCacheKey={pdfUrl}
                                    drawingEnabled={drawingEnabled}
                                    drawTool={drawTool}
                                    penColor={penColor}
                                    textColor={textColor}
                                    penSize={effectivePenSize}
                                    eraserSize={eraserSize}
                          lassoMode={lassoMode}
                                    annotationTextSize={annotationTextSize}
                                    onTextActionSelect={handleTextActionSelect}
                                    onTextActionUpdate={handleTextActionUpdate}
                                    onTextActionDelete={handleTextActionDelete}
                                    onReplacePageActions={handleReplacePageActions}
                                    onCanvasMount={handleCanvasMount}
                                    onActionComplete={handleActionComplete}
                                    onDrawingActiveChange={handleDrawingActiveChange}
                                    onPageAspectMeasured={handlePageAspectMeasured}
                                    allowTouchNavigation={touchScrollInDrawMode}
                                    restoredAnnotation={storedPages[pageNum] ?? null}
                                    getRestoredAnnotation={getPageRestoreGetter(pageNum)}
                                  />
                                ) : (
                                  <div
                                    className={`mx-auto scroll-mt-4 rounded ${
                                      mode === 'inline' ? 'bg-white' : 'bg-gray-200/40 dark:bg-gray-800/40'
                                    }`}
                                    style={{
                                      width: `calc(${pageWidth}px * var(--pdf-zoom, 1))`,
                                      height: `calc(${pageWidth * (pageAspectRatiosRef.current[pageNum] || A4_ASPECT)}px * var(--pdf-zoom, 1))`,
                                    }}
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            </div>
                            {visibleSidePages.right
                              ? renderSideBlankPage('right', rightSidePageNumber)
                              : canShowSidePages && onSideBlankPageChange && !readOnly
                                ? renderSidePageControl('right')
                                : null}
                        </div>
                      </div>
                    );
                  })}
              </Document>
              {onAddBlankPage && pdfNumPages > 0 && !readOnly && (
                <button
                  type="button"
                  onClick={onAddBlankPage}
                  className="group mt-3 mb-2 flex w-full items-center gap-3 py-1.5 text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                  title="Add blank page to write on"
                  aria-label="Add blank page to write on"
                >
                  <span className="h-px flex-1 bg-gray-300 group-hover:bg-blue-400 transition-colors" />
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-600 shadow-sm group-hover:border-blue-500 group-hover:bg-blue-50 group-hover:text-blue-600 transition-colors">
                    <Plus className="h-4 w-4" />
                  </span>
                  <span className="h-px flex-1 bg-gray-300 group-hover:bg-blue-400 transition-colors" />
                </button>
              )}
              </div>
            </div>
            );
          })()}
        </div>
      </div>

    </div>
  );
};

export default UniversalDocumentViewer;
