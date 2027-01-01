import React, { useState, useMemo, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Flag, Trophy, FileText, Download, Maximize2, X, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, PanelRight, Check, Table, Timer, Play, Pause, RotateCcw, Tag, GripVertical, Bookmark, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  BOOKMARKED_QUESTIONS_UPDATED_EVENT,
  COMPLETED_QUESTIONS_UPDATED_EVENT,
  QuestionBookmark,
  isQuestionBookmarked,
  loadBookmarkedQuestions,
  loadCompletedQuestions,
  toggleCompletedQuestion,
  toggleQuestionBookmark,
} from '../utils/questionProgress';
import { getSubjectQualificationCode } from '../data/examTimings';
import UniversalDocumentViewer, { SharedPillProvider, type SharedPillTimer } from './UniversalDocumentViewer';
import { ReportModal } from './ReportModal';
import { SignInPromptModal } from './SignInPromptModal';
import { deriveMarkSchemeUrl } from '../utils/quizLoader';
import { QuestionViewTracker } from './QuestionViewTracker';
import { McqCheckerHeader, McqOptionButton } from './McqChecker';
import TopicalExplanationSections from './topical/TopicalExplanationSections';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useShortcutPreferences } from '../hooks/useShortcutPreferences';
import { ShortcutKey } from './ui/ShortcutKey';
import { formatShortcut, getAriaShortcut, matchesShortcut } from '../utils/shortcutPreferences';
import NibrasAnimatedMark from './NibrasAnimatedMark';
import NibrasUsageIndicator from './NibrasUsageIndicator';
import { ReferencePopup } from './ReferencePopup';
import {
  PERIODIC_TABLE_URL,
  getDataSheetViewerInfo,
  getLevelBoardSubjectFromUrl,
  getMathFormulaSheetUrl,
  isIalMath,
} from '../utils/referenceSheets';
import { shouldPrependCambridgeChemSectionB } from '../utils/cambridgeChemSectionB';
import { prefetchPdfTargets, type PdfPrefetchTarget } from '../utils/pdfBytesCache';
import { useAuth } from '../context/AuthContext';
import { useNibrasUsage } from '../hooks/useNibrasUsage';
import { useUserRole } from '../hooks/useUserRole';
import NibrasIcon from '../assets/logos/nibras.svg?react';
import { supabase } from '../lib/supabaseClient';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { fetchR2AsBlobUrl, resolveFromR2, getAssetAuthHeaders } from '../utils/r2Utils';
import { generateMergedPDF, MergeItem } from '../utils/pdfMerger';
import { commitDownloadAward, downloadFileWithXP, logDownload, normalizePaperOrTopicalUrl } from '../utils/awardDownloadXP';
import { useDownloadThrottle } from '../utils/downloadThrottle';
import { formatCompactQuestionTitle, formatDifficultyLabel, getDifficultyBadgeClass, getDifficultyDotClass } from '../utils/topicalHelpers';
import {
  ADMIN_JSXGRAPH_PROMPT,
  appendMarkSchemeTextToPrompt,
  buildMcqCheckResult,
  buildTopicalCheckImages,
  buildTopicalExplanationImages,
  createTopicalExplanationCacheKey,
  getTopicalCheckPrompt,
  getTopicalExplanationPrompt,
  getTopicalMathGuidance,
  getTopicalAiSubject,
  loadStoredQuestionAnnotations,
  loadQuestionTotalMarks,
  parseTopicalCheck,
  parseTopicalExplanation,
  readCachedCheckResult as readStoredCheckResult,
  requestTopicalCheck,
  TOPICAL_EXPLANATION_MAX_IMAGE_BYTES,
  writeCachedCheckResult as writeStoredCheckResult,
  type PreparedTopicalPayload,
} from '../utils/topicalExplanation';
import { verifyMarks } from '../utils/markingChecks';

export interface Question {
  id: string;
  questionContent?: string;
  questionContentType?: 'image' | 'pdf';
  markScheme?: string;
  markSchemeType?: 'image' | 'pdf';
  title?: string;
  downloadOnly?: boolean; // If true, show download buttons instead of viewer
  topicMatches?: string[]; // Topics that match this question
  unit?: string; // Unit this question belongs to
  isMcq?: boolean; // True when the topical paper uses mcq_ans.json for its answer key
  mcqAnswer?: string; // Optional answer for Cambridge IGCSE MCQ practice papers
  difficulty?: number; // Optional difficulty rating (1 = Easy, 2 = Medium, 3 = Hard)
}

type SideBlankPageMap = Record<number, { left: boolean; right: boolean }>;
type SideBlankPagesByUrl = Record<string, SideBlankPageMap>;

const loadSideBlankPagesByUrl = (): SideBlankPagesByUrl => {
  try {
    const raw = localStorage.getItem('topical-side-blank-pages-v1');
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};

    return Object.fromEntries(
      Object.entries(parsed).map(([url, pageMap]) => {
        if (!pageMap || typeof pageMap !== 'object') return [url, {}];
        const validPages: SideBlankPageMap = {};
        for (const [pageNumber, sides] of Object.entries(pageMap)) {
          if (!sides || typeof sides !== 'object') continue;
          const parsedPageNumber = Number(pageNumber);
          if (!Number.isInteger(parsedPageNumber) || parsedPageNumber < 1) continue;
          const value = sides as Record<string, unknown>;
          if (typeof value.left === 'boolean' || typeof value.right === 'boolean') {
            validPages[parsedPageNumber] = {
              left: value.left === true,
              right: value.right === true,
            };
          }
        }
        return [url, validPages];
      })
    );
  } catch (error) {
    console.warn('Failed to load side blank page settings:', error);
    return {};
  }
};

const JumpQuestionTitle: React.FC<{ title: string; isActive?: boolean }> = ({ title, isActive }) => {
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const compactTitle = useMemo(() => formatCompactQuestionTitle(title), [title]);
  const [isCompact, setIsCompact] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure || compactTitle === title) {
      setIsCompact(false);
      return;
    }

    const update = () => {
      // Switch to compact format (e.g. MJ 26 P12 Q4) when the full title overflows.
      setIsCompact(measure.scrollWidth > container.clientWidth);
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, [title, compactTitle, isActive]);

  return (
    <span ref={containerRef} className="relative block min-w-0 flex-grow overflow-hidden">
      <span
        ref={measureRef}
        aria-hidden="true"
        className="invisible pointer-events-none absolute left-0 top-0 whitespace-nowrap"
      >
        {title}
      </span>
      <span className="block truncate">{isCompact ? compactTitle : title}</span>
    </span>
  );
};

interface SingleQuizProps {
  questions: Question[];
  title: string;
  quizId?: string;
  explanationOnly?: boolean;
  explainButtonTarget?: HTMLElement | null;
  largeViewExplainButtonTarget?: HTMLElement | null;
  largeViewExplanationTarget?: HTMLElement | null;
  onLargeViewExplanationOpenChange?: (open: boolean) => void;
  largeViewActive?: boolean;
  showUnitTags?: boolean; // Show unit tags for each question when true
  isLoading?: boolean; // Indicates if more questions are still loading
  initialQuestionIndex?: number;
  defaultLargeView?: boolean;
  onCloseLargeView?: () => void;
  onOpenPastPaper?: (question: Question) => void;
  largeViewActions?: React.ReactNode;
  largeViewStatus?: React.ReactNode;
  isPastPaper?: boolean;
  onCheckAll?: () => void;
  isCheckingAll?: boolean;
  checkResultsVersion?: number;
}

interface MultiQuiz {
  id: string;
  title: string;
  questions: Question[];
  folderPath?: string; // Optional: path to folder for lazy loading
  loadQuiz?: (folderPath: string) => Promise<Question[]>; // Optional: callback to load questions
  isLoading?: boolean; // Indicates if more questions are still loading
  questionCount?: number; // Quick count of questions (loaded without loading all questions)
}

interface QuizMenuProps {
  quizzes: MultiQuiz[];
}

type QuizComponentProps = SingleQuizProps | QuizMenuProps;

interface TopicalTimerState {
  elapsedMs: number;
  startedAt: number | null;
  error: string | null;
}

const readTopicalTimer = (storageKey: string | null): TopicalTimerState => {
  if (!storageKey) return { elapsedMs: 0, startedAt: null, error: null };

  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return { elapsedMs: 0, startedAt: null, error: null };

    const parsed: unknown = JSON.parse(stored);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('elapsedMs' in parsed) ||
      typeof parsed.elapsedMs !== 'number' ||
      !Number.isFinite(parsed.elapsedMs) ||
      parsed.elapsedMs < 0 ||
      !('startedAt' in parsed) ||
      (parsed.startedAt !== null &&
        (typeof parsed.startedAt !== 'number' || !Number.isFinite(parsed.startedAt)))
    ) {
      throw new Error('Saved timer data is invalid.');
    }

    return { elapsedMs: parsed.elapsedMs, startedAt: parsed.startedAt, error: null };
  } catch (error) {
    console.error('Could not load the topical timer from session storage:', error);
    return { elapsedMs: 0, startedAt: null, error: 'Timer data could not be loaded for this browser session.' };
  }
};

const formatTimerDuration = (milliseconds: number): string => {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  const minutes = String(Math.floor(totalSeconds / 60) % 60).padStart(2, '0');
  const hours = Math.floor(totalSeconds / 3600);
  return `${hours}:${minutes}:${seconds}`;
};

// Isolated readout so timer ticks only re-render this span instead of all of TopicalQuiz.
const TopicalTimerReadout: React.FC<{ elapsedMs: number; startedAt: number | null }> = ({
  elapsedMs,
  startedAt,
}) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const intervalId = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(intervalId);
  }, [startedAt]);

  const displayedTimerMs = elapsedMs + (
    startedAt === null ? 0 : Math.max(0, now - startedAt)
  );

  return (
    <span
      className="min-w-[3.75rem] text-center font-mono text-xs sm:text-sm font-bold tabular-nums"
      aria-label={`Elapsed time ${formatTimerDuration(displayedTimerMs)}`}
    >
      {formatTimerDuration(displayedTimerMs)}
    </span>
  );
};

const TopicalQuiz: React.FC<QuizComponentProps> = (props) => {
  const shortcutPreferences = useShortcutPreferences();
  const isQuizMenu = 'quizzes' in props;
  const singleQuizQuestions = (props as SingleQuizProps).questions;
  const singleQuizTitle = (props as SingleQuizProps).title;
  const singleQuizId = (props as SingleQuizProps).quizId;
  const questions = useMemo(() => (isQuizMenu ? [] : singleQuizQuestions), [isQuizMenu, singleQuizQuestions]);
  const title = useMemo(() => (isQuizMenu ? '' : singleQuizTitle), [isQuizMenu, singleQuizTitle]);
  const quizId = useMemo(() => (isQuizMenu ? undefined : singleQuizId), [isQuizMenu, singleQuizId]);
  const timerEnabled = !isQuizMenu && !('explanationOnly' in props && props.explanationOnly);
  const timerStorageKey = timerEnabled && (quizId || title)
    ? `topical_study_timer_v1_${encodeURIComponent(quizId || title)}`
    : null;

  const initialQuestionIndex = !isQuizMenu && 'initialQuestionIndex' in props ? (props.initialQuestionIndex ?? 0) : 0;
  const defaultLargeView = !isQuizMenu && 'defaultLargeView' in props ? Boolean(props.defaultLargeView) : false;
  const onCloseLargeView = !isQuizMenu && 'onCloseLargeView' in props ? props.onCloseLargeView : undefined;
  const onOpenPastPaper = !isQuizMenu && 'onOpenPastPaper' in props ? props.onOpenPastPaper : undefined;

  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [loadingQuizzes, setLoadingQuizzes] = useState<Map<string, boolean>>(new Map());
  const [loadedQuizzes, setLoadedQuizzes] = useState<Map<string, Question[]>>(new Map());
  const [isLoadingMore, setIsLoadingMore] = useState<Map<string, boolean>>(new Map());
  const [currentQuestion, setCurrentQuestion] = useState(initialQuestionIndex);
  const [questionJumpInput, setQuestionJumpInput] = useState(String(initialQuestionIndex + 1));
  const [topicTagsExpanded, setTopicTagsExpanded] = useState(false);
  const [timerState, setTimerState] = useState<TopicalTimerState>(() => readTopicalTimer(timerStorageKey));
  const timerStorageKeyRef = useRef(timerStorageKey);
  // Floating timer panel: kept in TopicalQuiz state so it (and the running
  // timer) survive switching between the inline and large views as well as
  // moving between questions.
  const [timerPanelOpen, setTimerPanelOpen] = useState(false);
  const [timerPanelPos, setTimerPanelPos] = useState<{ x: number; y: number } | null>(null);
  const [timerPanelDragging, setTimerPanelDragging] = useState(false);
  const timerPanelRef = useRef<HTMLDivElement>(null);
  const timerPanelDragRef = useRef<{ pointerId: number; dx: number; dy: number } | null>(null);
  const [showMarkScheme, setShowMarkScheme] = useState(false);
  const [showLargeView, setShowLargeView] = useState(defaultLargeView);
  const [largeViewZoom, setLargeViewZoom] = useState(100);
  const [explanationPanelWidth, setExplanationPanelWidth] = useState(40);
  const explanationWidthDragRef = useRef<{ startX: number; startWidth: number; containerWidth: number } | null>(null);
  const [explanationSheetOpen, setExplanationSheetOpen] = useState(false);
  const [explanationSheetMinimized, setExplanationSheetMinimized] = useState(false);
  const [explanationSheetHeightDvh, setExplanationSheetHeightDvh] = useState<number | null>(null);
  const [isDraggingExplanationSheet, setIsDraggingExplanationSheet] = useState(false);
  const [showPeriodicTablePopup, setShowPeriodicTablePopup] = useState(false);
  const [showDataSheetPopup, setShowDataSheetPopup] = useState(false);
  const [showMathFormulaSheetPopup, setShowMathFormulaSheetPopup] = useState(false);
  const [nonMcqSidebarOpen, setNonMcqSidebarOpen] = useState(true);
  const [annotations, setAnnotations] = useState<Map<string, string>>(new Map());
  const [mcqSelections, setMcqSelections] = useState<Record<number, string>>({});
  const [selectedMcqOption, setSelectedMcqOption] = useState<string | null>(null);
  const [liveMcqCheckEnabled, setLiveMcqCheckEnabled] = useState(true);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isSignInPromptOpen, setIsSignInPromptOpen] = useState(false);
  const [blankPagesByUrl, setBlankPagesByUrl] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem('topical-blank-pages-v1');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [sideBlankPagesByUrl, setSideBlankPagesByUrl] =
    useState<SideBlankPagesByUrl>(loadSideBlankPagesByUrl);
  const updateBlankPagesForUrl = useCallback((docUrl: string, delta: number) => {
    if (!docUrl) return;
    setBlankPagesByUrl(prev => {
      const current = prev[docUrl] ?? 0;
      const nextCount = Math.max(0, current + delta);
      const next = { ...prev };
      if (nextCount === 0) {
        delete next[docUrl];
      } else {
        next[docUrl] = nextCount;
      }
      try {
        localStorage.setItem('topical-blank-pages-v1', JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);
  const updateSideBlankPageForUrl = useCallback((
    docUrl: string,
    pageNumber: number,
    side: 'left' | 'right',
    enabled: boolean
  ) => {
    if (!docUrl) return;
    setSideBlankPagesByUrl(previous => {
      const next = { ...previous };
      const pages = { ...(next[docUrl] ?? {}) };
      const current = pages[pageNumber] ?? { left: false, right: false };
      const updated = { ...current, [side]: enabled };
      if (!updated.left && !updated.right) {
        delete pages[pageNumber];
      } else {
        pages[pageNumber] = updated;
      }
      if (Object.keys(pages).length === 0) {
        delete next[docUrl];
      } else {
        next[docUrl] = pages;
      }
      try {
        localStorage.setItem('topical-side-blank-pages-v1', JSON.stringify(next));
      } catch (error) {
        console.warn('Failed to save side blank page settings:', error);
      }
      return next;
    });
  }, []);
  useBodyScrollLock(showLargeView);
  const [explanation, setExplanation] = useState<{
    questionId: string;
    answer: string;
    warning?: string;
  } | null>(null);
  const [explanationError, setExplanationError] = useState<{ questionId: string; message: string } | null>(null);
  const [explainingQuestionId, setExplainingQuestionId] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<{
    questionId: string;
    answer: string;
  } | null>(null);
  const [checkError, setCheckError] = useState<{ questionId: string; message: string } | null>(null);
  const [checkingQuestionId, setCheckingQuestionId] = useState<string | null>(null);
  const [activeAiTab, setActiveAiTab] = useState<'explain' | 'check'>('explain');
  const [inlineAiToolsOpen, setInlineAiToolsOpen] = useState(false);
  const [followUpInput, setFollowUpInput] = useState('');
  const [followUpAnswer, setFollowUpAnswer] = useState<string | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [isAskingFollowUp, setIsAskingFollowUp] = useState(false);
  const [activeExplanationTool, setActiveExplanationTool] = useState<'followup' | null>(null);
  const explanationPanelRef = useRef<HTMLDivElement>(null);
  const isLargeViewActive = showLargeView || (
    !isQuizMenu && 'largeViewActive' in props && props.largeViewActive === true
  );
  const preparedExplanationImagesRef = useRef<Map<string, Promise<PreparedTopicalPayload>>>(new Map());
  const { user: authUser } = useAuth();
  const { role: userRole } = useUserRole(authUser?.id);
  const isAdmin = userRole === 'admin';
  const isAdminOrStaff = userRole === 'admin' || userRole === 'staff';
  const canBookmark = Boolean(authUser);
  const canExplainTopical = Boolean(authUser);
  const nibrasUsage = useNibrasUsage(canExplainTopical);

  useEffect(() => {
    if (
      !timerStorageKey ||
      timerStorageKeyRef.current !== timerStorageKey ||
      timerState.error
    ) return;

    try {
      sessionStorage.setItem(
        timerStorageKey,
        JSON.stringify({ elapsedMs: timerState.elapsedMs, startedAt: timerState.startedAt })
      );
    } catch (error) {
      console.error('Could not save the topical timer to session storage:', error);
      setTimerState(previous => ({
        ...previous,
        error: 'Timer data could not be saved for this browser session.',
      }));
    }
  }, [timerState.elapsedMs, timerState.startedAt, timerState.error, timerStorageKey]);

  useEffect(() => {
    if (timerStorageKeyRef.current === timerStorageKey) return;

    timerStorageKeyRef.current = timerStorageKey;
    setTimerState(readTopicalTimer(timerStorageKey));
  }, [timerStorageKey]);

  const toggleTopicalTimer = () => {
    const now = Date.now();
    setTimerState(previous => previous.startedAt === null
      ? { ...previous, startedAt: now }
      : {
          ...previous,
          elapsedMs: previous.elapsedMs + Math.max(0, now - previous.startedAt),
          startedAt: null,
        });
  };

  const resetTopicalTimer = () => {
    setTimerState(previous => ({ ...previous, elapsedMs: 0, startedAt: null }));
  };

  // Drag the floating timer panel around the viewport.
  const handleTimerPanelPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, input, label, a')) return;
    const el = timerPanelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    timerPanelDragRef.current = {
      pointerId: event.pointerId,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
    };
    setTimerPanelPos({ x: rect.left, y: rect.top });
    setTimerPanelDragging(true);
    el.setPointerCapture(event.pointerId);
  }, []);

  const handleTimerPanelPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = timerPanelDragRef.current;
    const el = timerPanelRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    const maxX = Math.max(0, window.innerWidth - el.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - el.offsetHeight);
    const x = Math.min(Math.max(0, event.clientX - drag.dx), maxX);
    const y = Math.min(Math.max(0, event.clientY - drag.dy), maxY);
    setTimerPanelPos({ x, y });
  }, []);

  const handleTimerPanelPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = timerPanelDragRef.current;
    const el = timerPanelRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    timerPanelDragRef.current = null;
    setTimerPanelDragging(false);
    if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
  }, []);

  const timerRunning = timerState.startedAt !== null;

  const toggleTimerPanel = useCallback(() => setTimerPanelOpen(open => !open), []);

  // Handed to the annotation pill so its timer button can toggle this panel.
  // Depends only on stable state so the running clock doesn't re-create it.
  const sharedPillTimer = useMemo<SharedPillTimer | null>(
    () => (timerEnabled ? { open: timerPanelOpen, running: timerRunning, onToggle: toggleTimerPanel } : null),
    [timerEnabled, timerPanelOpen, timerRunning, toggleTimerPanel]
  );

  // Floating, draggable timer panel. Rendered through a portal to document.body
  // so it keeps its position and keeps running while switching between the
  // inline and large views or moving between questions.
  const renderTimerPanel = () => {
    if (!timerEnabled || !timerPanelOpen) return null;

    const panelStyle: React.CSSProperties = timerPanelPos
      ? { left: timerPanelPos.x, top: timerPanelPos.y }
      : { right: 16, bottom: 16 };

    return createPortal(
      <div
        ref={timerPanelRef}
        onPointerDown={handleTimerPanelPointerDown}
        onPointerMove={handleTimerPanelPointerMove}
        onPointerUp={handleTimerPanelPointerUp}
        onPointerCancel={handleTimerPanelPointerUp}
        style={{ ...panelStyle, touchAction: 'none' }}
        className={`fixed z-[1000] flex select-none items-center gap-0.5 sm:gap-1 rounded-full border border-gray-300 sm:border-2 bg-gray-100 py-1 pl-2 pr-1 sm:py-1.5 sm:pl-2.5 sm:pr-1.5 text-gray-800 shadow-xl dark:border-[#3b465b] dark:bg-[#1b2230] dark:text-gray-100 ${timerPanelDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        <span className="flex items-center text-gray-400" aria-hidden="true">
          <GripVertical className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </span>
        <Timer className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-gray-500 dark:text-gray-300" aria-hidden="true" />
        <TopicalTimerReadout elapsedMs={timerState.elapsedMs} startedAt={timerState.startedAt} />

        {timerState.error && (
          <span
            role="alert"
            title={timerState.error}
            className="text-xs font-bold text-red-600 dark:text-red-400"
          >
            !
          </span>
        )}

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={toggleTopicalTimer}
            aria-label={timerRunning ? 'Pause timer' : 'Start timer'}
            title={timerRunning ? 'Pause timer' : 'Start timer'}
            className="inline-flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-white/10"
          >
            {timerRunning
              ? <Pause className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
              : <Play className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={resetTopicalTimer}
            aria-label="Reset timer"
            title="Reset timer"
            className="inline-flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <RotateCcw className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>,
      document.body
    );
  };

  const { run: runThrottledDownload, isThrottled: isDownloadThrottled } = useDownloadThrottle();

  const handleDownloadMergedPDFs = async (
    quiz: MultiQuiz,
    type: 'questions' | 'markschemes',
    loadedQuestions: Question[]
  ) => {
    await runThrottledDownload(`topical-merged:${quiz.id}:${type}`, async () => {
    try {
      // If questions aren't loaded yet, try to load them
      let questions = loadedQuestions;
      if (questions.length === 0 && quiz.loadQuiz && quiz.folderPath) {
        try {
          questions = await quiz.loadQuiz(quiz.folderPath);
        } catch (error) {
          console.error('Error loading questions:', error);
          alert('Failed to load questions. Please try opening the quiz first.');
          return;
        }
      }

      // Filter questions that have the requested file type
      const validQuestions = questions.filter(q => {
        const fileUrl = type === 'questions' ? q.questionContent : q.markScheme;
        const fileType = type === 'questions' ? q.questionContentType : q.markSchemeType;
        return fileUrl && (fileType === 'pdf' || fileType === 'image');
      });

      if (validQuestions.length === 0) {
        alert(`No files found to merge for ${type === 'questions' ? 'questions' : 'mark schemes'}`);
        return;
      }

      try {
        await commitDownloadAward({
          resourceId: `${quiz.id}_${type}`,
          resourceName: `${quiz.title}_${type}`,
          resourceType: 'topical_paper',
        });
      } catch (xpError) {
        console.warn('Download XP failed; continuing merge:', xpError);
      }

      // Show non-blocking loading notification
      const loadingNotification = document.createElement('div');
      loadingNotification.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:10000;background:#fff;padding:16px 24px;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,0.15);display:flex;align-items:center;gap:12px;max-width:350px;animation:slideIn 0.3s ease-out;';

      // Add keyframe animation for slide in
      const style = document.createElement('style');
      style.textContent = '@keyframes slideIn { from { transform: translateX(400px); opacity: 0; } to { transform: translateX(0); opacity: 1; } } @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }';
      document.head.appendChild(style);

      // Spinner
      const spinner = document.createElement('div');
      spinner.style.cssText = 'width:24px;height:24px;border:3px solid #e5e7eb;border-top:3px solid #3b82f6;border-radius:50%;animation:spin 0.8s linear infinite;flex-shrink:0;';

      // Text container
      const textContainer = document.createElement('div');
      textContainer.style.cssText = 'flex:1;';

      // Title
      const title = document.createElement('div');
      title.style.cssText = 'font-size:14px;font-weight:600;color:#1f2937;margin-bottom:2px;';
      title.textContent = 'Creating PDF';

      // Message
      const message = document.createElement('div');
      message.style.cssText = 'font-size:12px;color:#6b7280;';
      message.textContent = `Merging ${validQuestions.length} file${validQuestions.length !== 1 ? 's' : ''}...`;

      textContainer.appendChild(title);
      textContainer.appendChild(message);
      loadingNotification.appendChild(spinner);
      loadingNotification.appendChild(textContainer);
      document.body.appendChild(loadingNotification);

      const items: MergeItem[] = validQuestions.map(q => ({
        id: q.id,
        url: type === 'questions' ? q.questionContent : q.markScheme,
        type: type === 'questions' ? q.questionContentType : q.markSchemeType
      }));

      const mergedBlob = await generateMergedPDF(items, type === 'questions' ? 'Question' : 'Mark Scheme', {
        title: `${quiz.title} - ${type === 'questions' ? 'Questions' : 'Mark Schemes'}`,
        subtitle: `Learnmates Topical Practice`
      });

      // Remove loading notification
      document.body.removeChild(loadingNotification);
      if (style.parentNode) {
        document.head.removeChild(style);
      }

      const filename = `${quiz.title.replace(/[^a-z0-9]/gi, '_')}_${type === 'questions' ? 'All_Questions' : 'All_Mark_Schemes'}.pdf`;
      const sampleUrl = quiz.folderPath || validQuestions[0]?.questionContent || '';
      await logDownload({
        action: 'topical_download',
        url: normalizePaperOrTopicalUrl(sampleUrl, { fileName: filename }),
      });

      const downloadUrl = window.URL.createObjectURL(mergedBlob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (error) {
      console.error('Error merging PDFs:', error);
      alert('Failed to merge PDFs. Please try again.');
    }
    });
  };

  const questionsWithMarkSchemes = useMemo(
    () =>
      questions.map((q) => {
        const msUrl = q.markScheme || deriveMarkSchemeUrl(q.questionContent);
        if (!msUrl) return q;
        return {
          ...q,
          markScheme: msUrl,
          markSchemeType: (q.markSchemeType || q.questionContentType || 'pdf') as 'pdf' | 'image',
        };
      }),
    [questions]
  );

  const quizzes = isQuizMenu ? (props as QuizMenuProps).quizzes : [];
  const selectedQuiz = quizzes.find(q => q.id === selectedQuizId);
  const propQuestions = useMemo(() => selectedQuiz?.questions || [], [selectedQuiz?.questions]);
  const stateQuestions = selectedQuizId ? (loadedQuizzes.get(selectedQuizId) || []) : [];
  const selectedQuizQuestions = propQuestions.length > 0 ? propQuestions : (stateQuestions.length > 0 ? stateQuestions : []);
  const stillLoading = selectedQuizId ? (
    selectedQuiz?.isLoading !== undefined ? selectedQuiz.isLoading :
      (isLoadingMore.get(selectedQuizId) || false)
  ) : false;

  useEffect(() => {
    if (!quizId) return;
    try {
      localStorage.setItem(`quiz_annotations_${quizId}`, JSON.stringify(Array.from(annotations.entries())));
    } catch {
      // ignore
    }
  }, [annotations, quizId]);

  useEffect(() => {
    if (!quizId) return;
    try {
      const stored = localStorage.getItem(`quiz_mcq_answers_${quizId}`);
      if (stored) {
        const parsed = JSON.parse(stored) as Record<number, string>;
        setMcqSelections(parsed);
      }
    } catch {
      // ignore
    }
  }, [quizId]);

  useEffect(() => {
    if (!quizId) return;
    try {
      localStorage.setItem(`quiz_mcq_answers_${quizId}`, JSON.stringify(mcqSelections));
    } catch {
      // ignore
    }
  }, [mcqSelections, quizId]);

  useEffect(() => {
    setSelectedMcqOption(mcqSelections[currentQuestion] ?? null);
  }, [currentQuestion, mcqSelections]);

  useEffect(() => {
    setQuestionJumpInput(String(currentQuestion + 1));
  }, [currentQuestion]);

  const [jumpCheckedQuestions, setJumpCheckedQuestions] = useState<Set<string>>(() => loadCompletedQuestions());
  const [bookmarkedQuestions, setBookmarkedQuestions] = useState<QuestionBookmark[]>(() => loadBookmarkedQuestions());

  useEffect(() => {
    const syncCompleted = () => setJumpCheckedQuestions(loadCompletedQuestions());
    const syncBookmarks = () => setBookmarkedQuestions(loadBookmarkedQuestions());
    window.addEventListener(COMPLETED_QUESTIONS_UPDATED_EVENT, syncCompleted);
    window.addEventListener(BOOKMARKED_QUESTIONS_UPDATED_EVENT, syncBookmarks);
    window.addEventListener('storage', syncCompleted);
    window.addEventListener('storage', syncBookmarks);
    return () => {
      window.removeEventListener(COMPLETED_QUESTIONS_UPDATED_EVENT, syncCompleted);
      window.removeEventListener(BOOKMARKED_QUESTIONS_UPDATED_EVENT, syncBookmarks);
      window.removeEventListener('storage', syncCompleted);
      window.removeEventListener('storage', syncBookmarks);
    };
  }, []);

  const toggleJumpChecked = useCallback((filePath: string, e?: React.SyntheticEvent) => {
    if (e) e.stopPropagation();
    if (!filePath) return;
    setJumpCheckedQuestions(toggleCompletedQuestion(filePath));
  }, []);

  const bookmarkedIdSet = useMemo(
    () => new Set(canBookmark ? bookmarkedQuestions.map((b) => b.id) : []),
    [bookmarkedQuestions, canBookmark]
  );

  const currentQuestionBookmarkId = questions[currentQuestion]
    ? questions[currentQuestion].questionContent || questions[currentQuestion].id
    : '';
  const isCurrentQuestionBookmarked =
    canBookmark && isQuestionBookmarked(bookmarkedQuestions, currentQuestionBookmarkId);

  const toggleCurrentQuestionBookmark = useCallback(() => {
    if (!canBookmark) {
      setIsSignInPromptOpen(true);
      return;
    }
    const q = questions[currentQuestion];
    if (!q) return;
    const id = q.questionContent || q.id;
    if (!id) return;
    const urlInfo =
      getLevelBoardSubjectFromUrl(q.questionContent) ||
      getLevelBoardSubjectFromUrl(typeof window !== 'undefined' ? window.location.pathname : undefined);
    const subjectCode = urlInfo
      ? getSubjectQualificationCode(urlInfo.level, urlInfo.board, urlInfo.subject) ||
        `${urlInfo.level.toUpperCase()} · ${urlInfo.subject}`
      : undefined;
    const routeUrl =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : undefined;
    setBookmarkedQuestions(
      toggleQuestionBookmark({
        id,
        title: q.title || `Question ${currentQuestion + 1}`,
        source: 'topical',
        routeUrl,
        unit: q.unit,
        subjectCode,
        questionContent: q.questionContent,
        questionContentType: q.questionContentType,
        markScheme: q.markScheme,
        markSchemeType: q.markSchemeType,
        mcqAnswer: q.mcqAnswer,
      })
    );
  }, [questions, currentQuestion, canBookmark]);

  const QuestionJumpCheckbox: React.FC<{
    checked: boolean;
    onToggle: (e: React.SyntheticEvent) => void;
    dark?: boolean;
  }> = ({ checked, onToggle, dark = false }) => {
    const [justClicked, setJustClicked] = React.useState(false);

    const handleClick = (e: React.SyntheticEvent) => {
      e.stopPropagation();
      setJustClicked(true);
      setTimeout(() => setJustClicked(false), 350);
      onToggle(e);
    };

    return (
      <button
        type="button"
        onClick={handleClick}
        className={`group relative flex items-center justify-center w-4 h-4 sm:w-4.5 sm:h-4.5 rounded-[5px] transition-all duration-200 shrink-0 border select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
          justClicked ? 'animate-check-pop' : ''
        } ${
          checked
            ? 'border-blue-500 dark:border-blue-400 bg-blue-50/60 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 shadow-sm'
            : dark
            ? 'bg-gray-800/80 border-gray-600/80 hover:border-blue-400/80 hover:bg-gray-700/80 text-gray-400'
            : 'bg-white border-gray-300 dark:bg-gray-800 dark:border-gray-600 hover:border-blue-500 hover:bg-blue-50/40 dark:hover:border-blue-400 text-gray-400'
        }`}
        title={checked ? 'Unmark question' : 'Mark question'}
        aria-label={checked ? 'Unmark question' : 'Mark question'}
      >
        <svg
          viewBox="0 0 18 18"
          className="w-3.5 h-3.5 sm:w-4 sm:h-4 overflow-visible"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Animated checkmark path */}
          <path
            d="M 3.8 9.2 L 7.2 12.6 L 14.2 5.4"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              strokeDasharray: 20,
              strokeDashoffset: checked ? 0 : 20,
              transition: 'stroke-dashoffset 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.18s ease',
              opacity: checked ? 1 : 0,
            }}
          />

          {/* Radiating micro-spark lines - ONLY on explicit user click */}
          {checked && justClicked && (
            <path
              d="M 2 2 L 0.5 0.5 M 16 2 L 17.5 0.5 M 2 16 L 0.5 17.5 M 16 16 L 17.5 17.5"
              stroke={dark ? '#60a5fa' : '#3b82f6'}
              strokeWidth="1.5"
              strokeLinecap="round"
              className="animate-check-spark pointer-events-none"
              style={{
                strokeDasharray: 4.5,
              }}
            />
          )}
        </svg>
      </button>
    );
  };

  const getAnnotationKey = (questionIndex: number, isMarkScheme: boolean): string => {
    return `q${questionIndex}_${isMarkScheme ? 'ms' : 'q'}`;
  };

  const handleSaveAnnotation = (annotationData: string, isMarkScheme: boolean = false) => {
    const key = getAnnotationKey(currentQuestion, isMarkScheme);
    setAnnotations(prev => new Map(prev).set(key, annotationData));
  };

  const handleNext = () => {
    if (currentQuestion < questions.length - 1) {
      setCurrentQuestion(currentQuestion + 1);
    }
  };

  const handlePrevious = () => {
    if (currentQuestion > 0) {
      setCurrentQuestion(currentQuestion - 1);
    }
  };

  const handleQuestionJump = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const requestedNumber = Number(questionJumpInput);
    if (Number.isInteger(requestedNumber) && requestedNumber >= 1 && requestedNumber <= questions.length) {
      setCurrentQuestion(requestedNumber - 1);
    } else {
      setQuestionJumpInput(String(currentQuestion + 1));
    }
  };

  const renderQuestionJump = (largeView: boolean) => (
    <div className="flex items-center gap-1.5 whitespace-nowrap">
      <form
        onSubmit={handleQuestionJump}
        className={`flex items-center gap-1.5 whitespace-nowrap ${largeView ? 'text-gray-400' : 'text-gray-600 dark:text-gray-400'}`}
      >
        <label htmlFor="topical-question-number-jump" className="sr-only">Go to question number</label>
        <span className="text-xs sm:text-sm">Question</span>
        <input
          id="topical-question-number-jump"
          type="number"
          min="1"
          max={questions.length}
          step="1"
          required
          inputMode="numeric"
          value={questionJumpInput}
          onChange={event => setQuestionJumpInput(event.target.value)}
          className={`lm-number-input lm-number-input--plain w-12 rounded-md border px-1.5 py-1 text-center text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 ${largeView
            ? 'border-gray-600 bg-gray-800 text-gray-100 focus:border-blue-400'
            : 'border-gray-300 bg-white text-gray-800 focus:border-blue-400 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100'
            }`}
          aria-label="Go to question number"
          title="Type a question number and press Enter"
        />
        <span className="text-xs sm:text-sm">of {questions.length}</span>
        <button type="submit" className="sr-only">Go to question</button>
      </form>
      <button
        type="button"
        onClick={toggleCurrentQuestionBookmark}
        aria-pressed={isCurrentQuestionBookmarked}
        aria-label={isCurrentQuestionBookmarked ? 'Remove bookmark for this question' : 'Bookmark this question'}
        title={isCurrentQuestionBookmarked ? 'Remove bookmark for this question' : 'Bookmark this question'}
        className={`inline-flex items-center justify-center p-1.5 rounded-md transition-colors ${
          isCurrentQuestionBookmarked
            ? largeView
              ? 'text-amber-300 bg-amber-500/20 hover:bg-amber-500/30'
              : 'text-amber-600 bg-amber-100 hover:bg-amber-200 dark:text-amber-300 dark:bg-amber-900/30 dark:hover:bg-amber-900/50'
            : largeView
              ? 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
              : 'text-gray-500 hover:text-gray-800 hover:bg-gray-200/70 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-800'
        }`}
      >
        <Bookmark className={`w-5 h-5 ${isCurrentQuestionBookmarked ? 'fill-current' : ''}`} />
      </button>
    </div>
  );

  const toggleCurrentMarkScheme = useCallback(() => {
    setShowMarkScheme(open => {
      const opening = !open;
      if (opening) setNonMcqSidebarOpen(false);
      return opening;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)) {
        return;
      }

      const currentQuestionData = questionsWithMarkSchemes[currentQuestion];
      if (matchesShortcut(event, shortcutPreferences.toggleMarkScheme) && currentQuestionData?.markScheme && !currentQuestionData.mcqAnswer) {
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleCurrentMarkScheme();
      } else if (
        showLargeView &&
        !currentQuestionData?.mcqAnswer &&
        matchesShortcut(event, shortcutPreferences.toggleNonMcqSidebar)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setNonMcqSidebarOpen(open => !open);
      } else if (matchesShortcut(event, shortcutPreferences.markComplete)) {
        const currentQuestionPath = questions[currentQuestion]?.questionContent || questions[currentQuestion]?.id;
        if (!currentQuestionPath) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleJumpChecked(currentQuestionPath);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        handleNext();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        handlePrevious();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentQuestion, questions, questionsWithMarkSchemes, handleNext, handlePrevious, toggleJumpChecked, toggleCurrentMarkScheme, showLargeView, shortcutPreferences]);

  const handlePageCountChange = useCallback((numPages: number) => {
    setPageCount(numPages);
  }, []);

  useEffect(() => {
    if (!isQuizMenu || !selectedQuizId || propQuestions.length === 0) return;
    const currentLoaded = loadedQuizzes.get(selectedQuizId) || [];
    if (propQuestions.length > currentLoaded.length) {
      setLoadedQuizzes(prev => new Map(prev).set(selectedQuizId, propQuestions));
    }
  }, [isQuizMenu, selectedQuizId, propQuestions, loadedQuizzes]);

  useEffect(() => {
    if (!isQuizMenu || !selectedQuizId || !selectedQuiz) return;
    if (selectedQuiz.isLoading === false) {
      setIsLoadingMore(prev => new Map(prev).set(selectedQuizId, false));
    } else if (selectedQuiz.isLoading === true && propQuestions.length > 0) {
      setIsLoadingMore(prev => new Map(prev).set(selectedQuizId, true));
    }
  }, [isQuizMenu, selectedQuizId, selectedQuiz, propQuestions.length]);

  const handleSelectQuiz = async (quiz: MultiQuiz) => {
    setSelectedQuizId(quiz.id);

    // If questions already loaded or available in props, skip loading
    if (quiz.questions.length > 0) {
      return;
    }

    // Load on demand if callback provided and no questions yet
    if (quiz.loadQuiz && quiz.folderPath) {
      setLoadingQuizzes(prev => new Map(prev).set(quiz.id, true));
      setIsLoadingMore(prev => new Map(prev).set(quiz.id, true));

      try {
        // This will return partial results after timeout, but questions are added incrementally via callback
        // Questions will be updated in TopicPage and flow through props
        await quiz.loadQuiz(quiz.folderPath);

        // Don't automatically mark as not loading - let the continueLoading promise handle it
        // The isLoading flag from the quiz prop will be updated when loading completes
      } catch (error) {
        console.error('Failed to load quiz:', error);
        setIsLoadingMore(prev => new Map(prev).set(quiz.id, false));
      } finally {
        setLoadingQuizzes(prev => new Map(prev).set(quiz.id, false));
      }
    }
  };

  const getFilenameFromUrl = (url: string, defaultName: string) => {
    try {
      const parts = new URL(url).pathname.split('/');
      const last = parts[parts.length - 1];
      return last ? decodeURIComponent(last) : defaultName;
    } catch {
      return defaultName;
    }
  };

  const handleDownload = async (url: string, filename: string, resourceName: string) => {
    await runThrottledDownload(`topical-file:${url}`, async () => {
      try {
        await downloadFileWithXP({
          url,
          resourceId: url,
          resourceName,
          resourceType: 'topical_paper',
          filename,
        });
      } catch (xpError) {
        console.warn('Download with XP failed, opening link directly:', xpError);
        window.open(url, '_blank');
      }
    });
  };

  const submitTopicalPrompt = async (
    question: Question,
    markSchemeUrl: string | null,
    prompt: string,
    action: 'generate' | 'followup',
    cacheKey?: string,
    payloadOverride?: PreparedTopicalPayload,
  ): Promise<string> => {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw new Error(`Could not check your sign-in status: ${sessionError.message}`);
    if (!session?.access_token) throw new Error('Sign in to use topical explanation tools.');

    const payload = payloadOverride ?? await getPreparedExplanationImages(question, markSchemeUrl);
    const files = payload.files;
    const imageBytes = files.reduce((total, file) => total + file.size, 0);
    if (imageBytes > TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) {
      throw new Error('The question and mark-scheme images are too large to send. Please use shorter PDFs.');
    }
    const formData = new FormData();
    formData.append('subject', getTopicalAiSubject(question) || '');
    formData.append('question', appendMarkSchemeTextToPrompt(prompt, payload.markSchemeText));
    files.forEach(file => formData.append('files', file, file.name));

    const requestHeaders: Record<string, string> = {
      Authorization: `Bearer ${session.access_token}`,
      'X-Learnmates-Feature': 'topical-explanation',
      'X-Learnmates-Topical-Action': action,
    };
    if (action === 'generate' && cacheKey) {
      requestHeaders['X-Learnmates-Topical-Cache-Key'] = cacheKey;
      if (question.questionContent) {
        requestHeaders['X-Learnmates-Topical-Question-Url'] = question.questionContent;
      }
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
    let response: Response;
    try {
      response = await fetch('/api/ask', {
        method: 'POST',
        body: formData,
        headers: requestHeaders,
        signal: controller.signal,
      });
    } catch (error: unknown) {
      if (controller.signal.aborted) throw new Error('The explanation request timed out. Please try again.');
      throw error;
    } finally {
      window.clearTimeout(timeoutId);
    }

    void nibrasUsage.refresh();
    const responseText = await response.text();
    let responsePayload: unknown = null;
    try {
      responsePayload = JSON.parse(responseText);
    } catch {
      responsePayload = null;
    }
    const responseObject = typeof responsePayload === 'object' && responsePayload !== null
      ? responsePayload as { answer?: unknown; detail?: unknown }
      : null;
    const detail = typeof responseObject?.detail === 'string' ? responseObject.detail : null;
    if (!response.ok) {
      if (response.status === 413) throw new Error('The question and mark-scheme images are too large to send.');
      if (response.status === 429) {
        throw new Error(detail || 'The tutor is receiving too many requests. Please wait a moment and try again.');
      }
      throw new Error(detail || 'The AI tutor could not respond. Please try again.');
    }
    if (typeof responseObject?.answer !== 'string' || !responseObject.answer.trim()) {
      throw new Error('The AI tutor returned an empty or unexpected response. Please try again.');
    }
    return responseObject.answer;
  };

  const getPreparedExplanationImages = useCallback((
    question: Question,
    markSchemeUrl: string | null,
  ): Promise<PreparedTopicalPayload> => {
    const questionUrl = question.questionContent;
    if (!questionUrl) return Promise.reject(new Error('The question document is missing.'));

    const cacheKey = [
      questionUrl,
      question.questionContentType || 'pdf',
      markSchemeUrl || '',
      question.markSchemeType || '',
    ].join('\n');
    const cached = preparedExplanationImagesRef.current.get(cacheKey);
    if (cached) return cached;

    const preparation = buildTopicalExplanationImages(question, markSchemeUrl).catch((error: unknown) => {
      preparedExplanationImagesRef.current.delete(cacheKey);
      throw error;
    });
    preparedExplanationImagesRef.current.set(cacheKey, preparation);
    while (preparedExplanationImagesRef.current.size > 2) {
      const oldestKey = preparedExplanationImagesRef.current.keys().next().value;
      if (oldestKey === undefined) break;
      preparedExplanationImagesRef.current.delete(oldestKey);
    }
    return preparation;
  }, []);

  const handleExplain = async (question: Question) => {
    if (explainingQuestionId) return;
    setExplanationError(null);

    const questionUrl = question.questionContent;
    const isMcq = question.isMcq ?? Boolean(question.mcqAnswer);
    const correctAnswer = question.mcqAnswer?.trim().toUpperCase();
    const markSchemeUrl = isMcq ? null : question.markScheme || deriveMarkSchemeUrl(question.questionContent);
    if (!questionUrl || (!isMcq && !markSchemeUrl)) {
      setExplanationError({ questionId: question.id, message: 'This question is missing its question paper or mark scheme.' });
      return;
    }
    if (isMcq && (!correctAnswer || !/^[A-E]$/.test(correctAnswer))) {
      setExplanationError({ questionId: question.id, message: 'The MCQ answer key is missing a valid correct option for this question.' });
      return;
    }

    const subject = getTopicalAiSubject(question);
    if (!subject) {
      setExplanationError({
        questionId: question.id,
        message: "AI explanations are unavailable because this topical question's subject could not be identified.",
      });
      return;
    }

    setExplainingQuestionId(question.id);
    setExplanationError(null);
    setExplanation(null);
    setFollowUpAnswer(null);
    setFollowUpError(null);
    setFollowUpInput('');
    setActiveExplanationTool(null);
    if (!isLargeViewActive) {
      window.requestAnimationFrame(() => {
        explanationPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    try {
      const cacheKey = await createTopicalExplanationCacheKey(questionUrl, markSchemeUrl, isMcq, correctAnswer);
      const { data: sharedExplanation, error: sharedCacheError } = await supabase
        .from('topical_explanations')
        .select('answer')
        .eq('cache_key', cacheKey)
        .maybeSingle();
      if (sharedCacheError) {
        throw new Error(`Could not check pre-explained answers: ${sharedCacheError.message}`);
      }
      if (sharedExplanation?.answer) {
        setExplanation({ questionId: question.id, answer: sharedExplanation.answer });
        return;
      }

      const prompt = getTopicalExplanationPrompt(question, isMcq, correctAnswer);
      const answer = await submitTopicalPrompt(question, markSchemeUrl, prompt, 'generate', cacheKey);
      setExplanation({ questionId: question.id, answer });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Could not generate an explanation. Please try again.';
      setExplanationError({ questionId: question.id, message });
    } finally {
      setExplainingQuestionId(null);
    }
  };

  const getCheckCacheStorageKey = () => `quiz_check_results_${quizId || 'default'}`;

  const handleCheck = async (question: Question) => {
    if (!isAdminOrStaff || checkingQuestionId) return;
    setCheckError(null);

    const storageKey = getCheckCacheStorageKey();
    const isMcq = question.isMcq ?? Boolean(question.mcqAnswer);
    if (isMcq) {
      const correctAnswer = question.mcqAnswer?.trim().toUpperCase();
      if (!correctAnswer) {
        setCheckError({
          questionId: question.id,
          message: 'The MCQ answer key is missing for this question.',
        });
        return;
      }
      const mcqResult = buildMcqCheckResult(selectedMcqOption, correctAnswer);
      writeStoredCheckResult(storageKey, question.id, mcqResult);
      setCheckResult({ questionId: question.id, answer: mcqResult });
      if (!isLargeViewActive) {
        window.requestAnimationFrame(() => {
          explanationPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      return;
    }

    const cachedAnswer = readStoredCheckResult(storageKey, question.id);
    if (cachedAnswer) {
      setCheckResult({ questionId: question.id, answer: cachedAnswer });
      if (!isLargeViewActive) {
        window.requestAnimationFrame(() => {
          explanationPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      return;
    }

    const questionUrl = question.questionContent;
    const markSchemeUrl = question.markScheme || deriveMarkSchemeUrl(question.questionContent);
    if (!questionUrl || !markSchemeUrl) {
      setCheckError({
        questionId: question.id,
        message: 'This question is missing its question paper or mark scheme.',
      });
      return;
    }

    const subject = getTopicalAiSubject(question);
    if (!subject) {
      setCheckError({
        questionId: question.id,
        message: "AI checking is unavailable because this topical question's subject could not be identified.",
      });
      return;
    }

    setCheckingQuestionId(question.id);
    setCheckError(null);
    setCheckResult(null);
    if (!isLargeViewActive) {
      window.requestAnimationFrame(() => {
        explanationPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }

    try {
      const annotations = await loadStoredQuestionAnnotations(questionUrl);
      if (!annotations) {
        setCheckError({
          questionId: question.id,
          message: 'No annotations found on this question. Please write your working on the question paper before checking.',
        });
        return;
      }

      const isPastPaperMode = !isQuizMenu && 'isPastPaper' in props && Boolean(props.isPastPaper);
      const [payload, totalMarks] = await Promise.all([
        // Joining pages into fewer images would shrink the handwriting, so send each page.
        buildTopicalCheckImages(question, markSchemeUrl, annotations, {
          noFileLimit: true,
          sendQuestionAsText: isPastPaperMode,
        }),
        loadQuestionTotalMarks(question, markSchemeUrl),
      ]);
      const prompt = getTopicalCheckPrompt(question, { includeJsxGraph: isAdmin, totalMarks });
      const rawAnswer = await requestTopicalCheck(question, prompt, payload.files, {
        markSchemeText: payload.markSchemeText,
        questionPaperText: payload.questionPaperText,
      });
      const answer = verifyMarks(rawAnswer, totalMarks);
      void nibrasUsage.refresh();
      writeStoredCheckResult(storageKey, question.id, answer);
      setCheckResult({ questionId: question.id, answer });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Could not check your annotated work. Please try again.';
      setCheckError({ questionId: question.id, message });
    } finally {
      setCheckingQuestionId(null);
    }
  };

  const handleAskFollowUp = async (question: Question, previousExplanation: string) => {
    const followUp = followUpInput.trim();
    if (!followUp || isAskingFollowUp) return;
    if (!authUser) {
      setFollowUpError('Sign in to ask a follow-up question.');
      return;
    }
    const isMcq = question.isMcq ?? Boolean(question.mcqAnswer);
    const markSchemeUrl = isMcq ? null : question.markScheme || deriveMarkSchemeUrl(question.questionContent);
    setIsAskingFollowUp(true);
    setFollowUpError(null);
    setFollowUpAnswer(null);
    try {
      const mathGuidance = getTopicalMathGuidance(question);
      const followUpSections: string[] = [];
      if (mathGuidance) followUpSections.push(mathGuidance);
      followUpSections.push(ADMIN_JSXGRAPH_PROMPT);
      followUpSections.push(`You are the same experienced tutor who wrote the prior topical explanation. Answer the student's follow-up directly and clearly. Use the previous explanation as context, and the attached question and mark-scheme images for accuracy. Do not repeat the whole explanation unless needed. Preserve LaTeX and wrap math in \\(...\\) or \\[...\\].\n\nPREVIOUS EXPLANATION:\n${previousExplanation}\n\nSTUDENT FOLLOW-UP:\n${followUp}`);
      const answer = await submitTopicalPrompt(
        question,
        markSchemeUrl,
        followUpSections.join('\n\n'),
        'followup',
      );
      setFollowUpAnswer(answer);
      setFollowUpInput('');
    } catch (error: unknown) {
      setFollowUpError(error instanceof Error ? error.message : 'Could not send your follow-up. Please try again.');
    } finally {
      setIsAskingFollowUp(false);
    }
  };

  const validCurrentQuestion = Math.min(currentQuestion, Math.max(0, questions.length - 1));
  const currentQ = questionsWithMarkSchemes[validCurrentQuestion];

  const checkResultsVersion = !isQuizMenu && 'checkResultsVersion' in props ? props.checkResultsVersion : undefined;
  const onCheckAllProp = !isQuizMenu && 'onCheckAll' in props ? props.onCheckAll : undefined;
  const isCheckingAllProp = !isQuizMenu && 'isCheckingAll' in props ? Boolean(props.isCheckingAll) : false;

  useEffect(() => {
    if (!currentQ?.id) return;
    const cached = readStoredCheckResult(`quiz_check_results_${quizId || 'default'}`, currentQ.id);
    if (cached) {
      setCheckResult({ questionId: currentQ.id, answer: cached });
      setCheckError(null);
    } else {
      setCheckResult(prev => (prev?.questionId === currentQ.id ? prev : null));
    }
  }, [currentQ?.id, quizId, checkResultsVersion]);
  const aiSubject = currentQ ? getTopicalAiSubject(currentQ) : null;
  const topicalContext = getLevelBoardSubjectFromUrl(currentQ?.questionContent);
  const showPeriodicTable = aiSubject === 'IG_Chem' || aiSubject === 'A_Chem';
  const dataSheetInfo = topicalContext
    ? getDataSheetViewerInfo(topicalContext.level, topicalContext.board, topicalContext.subject, currentQ?.unit)
    : null;
  const mathFormulaSheetUrl = topicalContext
    ? getMathFormulaSheetUrl(topicalContext.level, topicalContext.board, topicalContext.subject)
    : null;
  const isIalMathSubject = topicalContext
    ? isIalMath(topicalContext.level, topicalContext.board, topicalContext.subject)
    : false;
  const shouldPrependSectionB = useMemo(() => {
    if (!currentQ) return false;
    return shouldPrependCambridgeChemSectionB({
      level: topicalContext?.level,
      board: topicalContext?.board,
      subject: topicalContext?.subject,
      fileNameOrUrl: currentQ.questionContent || currentQ.title || currentQ.id,
      fullPaperOnly: false,
    });
  }, [currentQ, topicalContext]);

  // Prefetch and cache the current question and 5 questions before/after (plus their mark schemes)
  // so moving between topical questions renders immediately.
  useEffect(() => {
    if (questions.length === 0) return;

    let cancelled = false;
    const offsets = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
    const questionTargets: PdfPrefetchTarget[] = [];
    const markSchemeTargets: PdfPrefetchTarget[] = [];
    const seen = new Set<string>();

    for (const offset of offsets) {
      const idx = currentQuestion + offset;
      if (idx < 0 || idx >= questions.length) continue;
      const q = questions[idx];
      if (!q) continue;

      if (q.questionContent && (q.questionContentType || 'pdf') === 'pdf') {
        const prependSecB = shouldPrependCambridgeChemSectionB({
          level: topicalContext?.level,
          board: topicalContext?.board,
          subject: topicalContext?.subject,
          fileNameOrUrl: q.questionContent || q.title || q.id,
          fullPaperOnly: false,
        });
        const dedupKey = `${prependSecB ? 'secB|' : ''}${q.questionContent}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          questionTargets.push({
            url: q.questionContent,
            prependCambridgeChemSectionB: prependSecB,
          });
        }
      }

      if (q.markScheme && (q.markSchemeType || q.questionContentType || 'pdf') === 'pdf') {
        if (!seen.has(q.markScheme)) {
          seen.add(q.markScheme);
          markSchemeTargets.push({
            url: q.markScheme,
            prependCambridgeChemSectionB: false,
          });
        }
      }
    }

    void prefetchPdfTargets([...questionTargets, ...markSchemeTargets], () => cancelled);

    return () => {
      cancelled = true;
    };
  }, [currentQuestion, questions, topicalContext]);
  const currentQuestionIsMcq = currentQ && (currentQ.isMcq ?? Boolean(currentQ.mcqAnswer));
  const currentQuestionMarkSchemeUrl = currentQ && !currentQuestionIsMcq
    ? currentQ.markScheme || deriveMarkSchemeUrl(currentQ.questionContent)
    : null;
  useEffect(() => {
    if (
      !canExplainTopical
      || !currentQ?.questionContent
      || !getTopicalAiSubject(currentQ)
      || (!currentQuestionIsMcq && !currentQuestionMarkSchemeUrl)
    ) return;

    const markSchemeUrl = currentQuestionMarkSchemeUrl || null;
    let cancelled = false;
    void getPreparedExplanationImages(currentQ, markSchemeUrl).catch((error: unknown) => {
      if (!cancelled) console.warn('Could not pre-prepare topical explanation images:', error);
    });
    return () => {
      cancelled = true;
    };
  }, [
    canExplainTopical,
    currentQ,
    currentQuestionIsMcq,
    currentQuestionMarkSchemeUrl,
    getPreparedExplanationImages,
  ]);
  const currentExplanation = currentQ && explanation?.questionId === currentQ.id ? explanation : null;
  const currentExplanationError = currentQ && explanationError?.questionId === currentQ.id
    ? explanationError.message
    : null;
  const currentCheckResult = currentQ && checkResult?.questionId === currentQ.id ? checkResult : null;
  const currentCheckError = currentQ && checkError?.questionId === currentQ.id
    ? checkError.message
    : null;
  const explanationSections = useMemo(
    () => currentQ && explanation?.questionId === currentQ.id
      ? parseTopicalExplanation(
        explanation.answer,
        (currentQ.isMcq ?? Boolean(currentQ.mcqAnswer)) ? 'option' : 'part'
      )
      : null,
    [explanation, currentQ?.id, currentQ?.isMcq, currentQ?.mcqAnswer]
  );
  const checkSections = useMemo(
    () => currentCheckResult
      ? parseTopicalCheck(currentCheckResult.answer)
      : null,
    [currentCheckResult]
  );
  const canExplainCurrentQuestion = Boolean(
    currentQ &&
    currentQ.questionContent &&
    (currentQ.isMcq || currentQ.mcqAnswer || currentQ.markScheme) &&
    getTopicalAiSubject(currentQ)
  );
  const canCheckThisQuestion = Boolean(
    isAdminOrStaff && currentQ && (
      (currentQuestionIsMcq && Boolean(currentQ.mcqAnswer))
      || (!currentQuestionIsMcq && Boolean(currentQuestionMarkSchemeUrl))
    )
  );

  const renderAiToolsTabs = (compact = false) => {
    if (!currentQ) return null;
    const isExplaining = explainingQuestionId !== null;
    const isChecking = checkingQuestionId !== null;
    return (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2 dark:border-[#1a2d47]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveAiTab('explain')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              activeAiTab === 'explain'
                ? 'bg-blue-600 text-white'
                : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
            }`}
          >
            <NibrasIcon className="h-3.5 w-3.5" />
            <span>Explain</span>
          </button>
          {canCheckThisQuestion && (
            <button
              type="button"
              onClick={() => setActiveAiTab('check')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                activeAiTab === 'check'
                  ? 'bg-emerald-600 text-white'
                  : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
              }`}
            >
              <Check className="h-3.5 w-3.5" />
              <span>Mark</span>
            </button>
          )}
          <button
            type="button"
            disabled
            title="Chat with AI about this question (coming soon)"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-gray-400 opacity-60 cursor-not-allowed"
          >
            <span>Chat</span>
            <span className="rounded bg-gray-500/20 px-1 text-[9px] uppercase">Soon</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeAiTab === 'explain' && !currentExplanation && (
            <button
              type="button"
              disabled={isExplaining}
              onClick={() => void handleExplain(currentQ)}
              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <NibrasIcon className="h-3.5 w-3.5 text-white" />
              <span>{explainingQuestionId === currentQ.id ? 'Explaining…' : 'Explain'}</span>
            </button>
          )}
          {activeAiTab === 'check' && canCheckThisQuestion && (
            <>
              <button
                type="button"
                disabled={isChecking}
                onClick={() => void handleCheck(currentQ)}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{checkingQuestionId === currentQ.id ? 'Marking…' : currentCheckResult ? 'Re-mark' : 'Mark'}</span>
              </button>
              {onCheckAllProp && !compact && (
                <button
                  type="button"
                  disabled={isCheckingAllProp}
                  onClick={onCheckAllProp}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-600/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-600/25 disabled:cursor-not-allowed disabled:opacity-60 dark:text-emerald-300"
                >
                  <span>{isCheckingAllProp ? 'Marking All…' : 'Mark All'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderExplanationContent = (idSuffix: string) => {
    if (!currentQ) return null;
    const isInline = idSuffix === 'inline';
    const hasInlineContent = Boolean(
      inlineAiToolsOpen
      || explainingQuestionId === currentQ.id
      || checkingQuestionId === currentQ.id
      || isAskingFollowUp
      || currentExplanation
      || currentExplanationError
      || currentCheckResult
      || currentCheckError
    );
    if (isInline && !hasInlineContent) return null;

    return (
      <div className={isInline ? 'mt-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-[#1a2d47] dark:bg-[#0a1628]' : ''}>
        {renderAiToolsTabs(isInline)}
        {canExplainTopical && (
          <NibrasUsageIndicator
            usage={nibrasUsage.usage}
            loading={nibrasUsage.loading}
            error={nibrasUsage.error}
            onRetry={() => void nibrasUsage.refresh()}
            compact
          />
        )}
        {activeAiTab === 'check' && (
          <>
            {checkingQuestionId === currentQ.id && (
              <div role="status" className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                <NibrasAnimatedMark className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                <span>Checking your annotated work…</span>
              </div>
            )}
            {currentCheckError && (
              <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {currentCheckError}
              </p>
            )}
            {currentCheckResult && checkSections && (
              <div>
                {!checkSections.isStructured && (
                  <p role="status" className="mt-3 text-xs text-amber-700 dark:text-amber-300">
                    The checker response did not use the requested section format, so it is shown as one expandable section.
                  </p>
                )}
                <TopicalExplanationSections
                  key={`${currentQ.id}-check-${currentCheckResult.answer}-${idSuffix}`}
                  sections={checkSections.sections}
                  isMcq={false}
                  variant="check"
                  title="Check Result"
                />
              </div>
            )}
            {!checkingQuestionId && !currentCheckError && !currentCheckResult && (
              <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                Click Check above to grade your work on this question.
              </p>
            )}
          </>
        )}
        {activeAiTab === 'explain' && (
          <>
            {(explainingQuestionId === currentQ.id || isAskingFollowUp) && (
              <div role="status" className="mt-3 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-4 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                <NibrasAnimatedMark className="h-7 w-7 text-blue-600 dark:text-blue-400" />
                <span>
                  {isAskingFollowUp
                    ? 'Nibras is answering your follow-up…'
                    : 'Preparing your explanation…'}
                </span>
              </div>
            )}
            {currentExplanationError && (
              <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {currentExplanationError}
              </p>
            )}
            {currentExplanation && explanationSections && (
              <div>
                {currentExplanation.warning && (
                  <p role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                    {currentExplanation.warning}
                  </p>
                )}
                {!explanationSections.isStructured && (
                  <p role="status" className="mt-3 text-xs text-amber-700 dark:text-amber-300">
                    The tutor response did not use the requested section format, so it is shown as one expandable section.
                  </p>
                )}
                <TopicalExplanationSections
                  key={`${currentQ.id}-${currentExplanation.answer}-${idSuffix}`}
                  sections={explanationSections.sections}
                  isMcq={currentQ.isMcq ?? Boolean(currentQ.mcqAnswer)}
                  correctOption={currentQ.mcqAnswer}
                  selectedOption={selectedMcqOption}
                />
                {canExplainTopical && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveExplanationTool(activeExplanationTool === 'followup' ? null : 'followup')}
                      className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-gray-900 dark:text-blue-300 dark:hover:bg-gray-800"
                    >
                      Ask follow-up
                    </button>
                  </div>
                )}
                {activeExplanationTool === 'followup' && canExplainTopical && (
                  <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
                    <label htmlFor={`topical-follow-up-${currentQ.id}-${idSuffix}`} className="mb-2 block text-sm font-semibold text-gray-800 dark:text-gray-100">
                      What would you like to ask?
                    </label>
                    <textarea
                      id={`topical-follow-up-${currentQ.id}-${idSuffix}`}
                      value={followUpInput}
                      onChange={event => setFollowUpInput(event.target.value)}
                      rows={3}
                      maxLength={2000}
                      placeholder="Ask about a step, idea, or alternative method…"
                      className="w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                    />
                    {followUpError && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{followUpError}</p>}
                    <button
                      type="button"
                      disabled={!followUpInput.trim() || isAskingFollowUp || explainingQuestionId !== null}
                      onClick={() => void handleAskFollowUp(currentQ, currentExplanation.answer)}
                      className="mt-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isAskingFollowUp ? 'Sending…' : 'Send follow-up'}
                    </button>
                    {followUpAnswer && (
                      <div className="mt-3">
                        <TopicalExplanationSections
                          sections={[{ kind: 'answer', label: 'Follow-up answer', content: followUpAnswer }]}
                          isMcq={false}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {!explainingQuestionId && !isAskingFollowUp && !currentExplanation && !currentExplanationError && (
              <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                Click Explain above to get a step-by-step explanation.
              </p>
            )}
          </>
        )}
      </div>
    );
  };
  const largeViewExplainButtonTarget = !isQuizMenu && 'largeViewExplainButtonTarget' in props
    ? props.largeViewExplainButtonTarget
    : null;
  const largeViewExplanationTarget = !isQuizMenu && 'largeViewExplanationTarget' in props
    ? props.largeViewExplanationTarget
    : null;
  const onLargeViewExplanationOpenChange = !isQuizMenu && 'onLargeViewExplanationOpenChange' in props
    ? props.onLargeViewExplanationOpenChange
    : undefined;
  const explainButtonTarget = !isQuizMenu && 'explainButtonTarget' in props
    ? props.explainButtonTarget
    : null;

  useEffect(() => {
    onLargeViewExplanationOpenChange?.(Boolean(isLargeViewActive && explanationSheetOpen));
  }, [explanationSheetOpen, isLargeViewActive, onLargeViewExplanationOpenChange]);

  useEffect(() => {
    return () => {
      onLargeViewExplanationOpenChange?.(false);
    };
  }, [onLargeViewExplanationOpenChange]);
  const renderExplainButton = (openExplanationSheet = false) => {
    const isOpen = openExplanationSheet ? explanationSheetOpen : inlineAiToolsOpen;
    return (
      <button
        type="button"
        onClick={() => {
          if (openExplanationSheet) {
            setExplanationSheetOpen(prev => !prev);
            setExplanationSheetMinimized(false);
            setNonMcqSidebarOpen(false);
          } else {
            setInlineAiToolsOpen(prev => !prev);
          }
        }}
        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
          isOpen
            ? 'bg-blue-700 text-white ring-2 ring-blue-400/40'
            : 'bg-blue-600 text-white hover:bg-blue-700'
        }`}
        title={isOpen ? 'Hide Nibras' : 'Mark, explain, and get answers'}
        aria-expanded={isOpen}
      >
        <NibrasIcon className="h-4 w-4 text-white" />
        <span>Ask Nibras</span>
      </button>
    );
  };
  const handleSheetResizePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingExplanationSheet(true);
  };
  const handleSheetResizePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) && event.buttons !== 1) return;
    const viewportHeight = window.innerHeight;
    if (viewportHeight <= 0) return;
    const nextDvh = ((viewportHeight - event.clientY) / viewportHeight) * 100;
    const clampedDvh = Math.max(18, Math.min(85, nextDvh));
    if (explanationSheetMinimized && clampedDvh > 18) {
      setExplanationSheetMinimized(false);
    }
    setExplanationSheetHeightDvh(clampedDvh);
  };
  const handleSheetResizePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDraggingExplanationSheet(false);
  };
  const renderExplanationPanelBody = () => {
    if (!currentQ) return null;
    return (
      <>
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize explanation panel height"
          aria-valuemin={18}
          aria-valuemax={85}
          aria-valuenow={Math.round(explanationSheetMinimized ? 10 : (explanationSheetHeightDvh ?? 45))}
          tabIndex={0}
          onPointerDown={handleSheetResizePointerDown}
          onPointerMove={handleSheetResizePointerMove}
          onPointerUp={handleSheetResizePointerEnd}
          onPointerCancel={handleSheetResizePointerEnd}
          onKeyDown={event => {
            const current = explanationSheetHeightDvh ?? 45;
            if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
              event.preventDefault();
              if (explanationSheetMinimized) setExplanationSheetMinimized(false);
              setExplanationSheetHeightDvh(Math.min(85, current + 5));
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
              event.preventDefault();
              setExplanationSheetHeightDvh(Math.max(18, current - 5));
            }
          }}
          className="flex lg:hidden h-5 w-full shrink-0 touch-none cursor-row-resize items-center justify-center bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
          title="Drag up or down to resize explanation"
        >
          <span className="h-1 w-12 rounded-full bg-gray-500/80" />
        </div>
        <div
          onPointerDown={handleSheetResizePointerDown}
          onPointerMove={handleSheetResizePointerMove}
          onPointerUp={handleSheetResizePointerEnd}
          onPointerCancel={handleSheetResizePointerEnd}
          className="flex shrink-0 touch-none cursor-row-resize lg:cursor-default items-center justify-between border-b border-[#1a2d47] px-4 py-2.5"
        >
          <h2 className="text-sm font-semibold text-gray-100">
            Nibras
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setExplanationSheetMinimized(value => !value)}
              className="lg:hidden rounded-md p-1.5 text-gray-300 transition-colors hover:bg-gray-700 hover:text-white"
              aria-label={explanationSheetMinimized ? 'Expand explanation' : 'Minimize explanation'}
              title={explanationSheetMinimized ? 'Expand explanation' : 'Minimize explanation'}
            >
              {explanationSheetMinimized
                ? <ChevronUp className="h-4 w-4" />
                : <ChevronDown className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setExplanationSheetOpen(false)}
              className="rounded-md p-1.5 text-gray-300 transition-colors hover:bg-gray-700 hover:text-white"
              aria-label="Close explanation"
              title="Close explanation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        {!explanationSheetMinimized && (
          <div className="lm-scrollbar-dark flex-1 min-h-0 overflow-y-auto p-4">
            {renderExplanationContent('zoomed')}
          </div>
        )}
      </>
    );
  };

  const renderDockedExplanationPanel = () => {
    if (!isLargeViewActive || !explanationSheetOpen || !currentQ) return null;
    const panelStyle = {
      '--explanation-sheet-height': !explanationSheetMinimized && explanationSheetHeightDvh !== null
        ? `${explanationSheetHeightDvh}dvh`
        : '45%',
      '--explanation-panel-width': `${explanationPanelWidth}%`,
    } as React.CSSProperties;

    return (
      <section
        aria-label="Question explanation"
        style={panelStyle}
        className={`relative z-20 flex min-w-0 flex-row overflow-hidden border-t border-blue-400/30 bg-[#0a1628] text-gray-100 lg:absolute lg:right-0 lg:top-0 lg:bottom-0 lg:h-full lg:w-[var(--explanation-panel-width)] lg:border-t-0 lg:shadow-2xl ${
          isDraggingExplanationSheet ? '' : 'transition-[height]'
        } ${
          explanationSheetMinimized
            ? 'h-auto shrink-0'
            : 'flex-[0_0_var(--explanation-sheet-height)] min-h-[112px] max-h-[85dvh] lg:max-h-none'
        }`}
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Nibras width"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(explanationPanelWidth)}
          tabIndex={0}
          onPointerDown={event => {
            const container = event.currentTarget.parentElement?.parentElement;
            if (!container) return;
            const containerWidth = container.getBoundingClientRect().width;
            if (containerWidth === 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            explanationWidthDragRef.current = { startX: event.clientX, startWidth: explanationPanelWidth, containerWidth };
          }}
          onPointerMove={event => {
            const state = explanationWidthDragRef.current;
            if (!state || event.buttons !== 1) return;
            const deltaPct = ((state.startX - event.clientX) / state.containerWidth) * 100;
            setExplanationPanelWidth(Math.max(20, Math.min(80, state.startWidth + deltaPct)));
          }}
          onPointerUp={event => {
            if (explanationWidthDragRef.current) {
              explanationWidthDragRef.current = null;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }
          }}
          onPointerCancel={() => {
            explanationWidthDragRef.current = null;
          }}
          onDoubleClick={() => setExplanationPanelWidth(40)}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              setExplanationPanelWidth(prev => Math.max(20, Math.min(80, prev + 5)));
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              setExplanationPanelWidth(prev => Math.max(20, Math.min(80, prev - 5)));
            }
          }}
          className="hidden lg:flex w-2.5 h-full shrink-0 touch-none select-none cursor-col-resize items-center justify-center bg-[#0a1628] border-x border-[#1a2d47] hover:bg-[#132238] active:bg-blue-900/40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 group"
          title="Drag to resize Nibras (double-click to reset)"
        >
          <span className="h-10 w-1 rounded-full bg-gray-500/80 transition-colors group-hover:bg-blue-300 group-active:bg-blue-300" />
        </div>
        <div className="flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden lg:border-l lg:border-[#1a2d47]">
          {renderExplanationPanelBody()}
        </div>
      </section>
    );
  };

  const renderExplanationSheet = () => {
    if (!isLargeViewActive || !explanationSheetOpen || !currentQ) return null;
    if (largeViewExplanationTarget) {
      return createPortal(renderExplanationPanelBody(), largeViewExplanationTarget);
    }
    return createPortal(
      <motion.section
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 280 }}
        aria-label="Question explanation"
        style={!explanationSheetMinimized && explanationSheetHeightDvh !== null
          ? { height: `${explanationSheetHeightDvh}dvh` }
          : undefined}
        className={`fixed inset-x-0 bottom-0 z-[120] mx-auto flex max-h-[85dvh] flex-col overflow-hidden border-t border-blue-400/30 bg-[#0a1628]/[.98] text-gray-100 shadow-[0_-12px_40px_rgba(0,0,0,0.35)] backdrop-blur-md ${
          isDraggingExplanationSheet ? '' : 'transition-[height]'
        } ${
          explanationSheetMinimized
            ? 'h-auto'
            : explanationSheetHeightDvh === null
              ? 'min-h-[112px] h-[min(60dvh,520px)]'
              : 'min-h-[112px]'
        }`}
      >
        {renderExplanationPanelBody()}
      </motion.section>,
      document.body
    );
  };

  if (!isQuizMenu && 'explanationOnly' in props && props.explanationOnly && currentQ) {
    return (
      <div className="w-full">
        {canExplainTopical &&
          explainButtonTarget &&
          canExplainCurrentQuestion &&
          createPortal(renderExplainButton(), explainButtonTarget)}
        {isLargeViewActive &&
          largeViewExplainButtonTarget &&
          canExplainTopical &&
          canExplainCurrentQuestion &&
          createPortal(renderExplainButton(true), largeViewExplainButtonTarget)}

        <div ref={explanationPanelRef} className="scroll-mt-6">
          {renderExplanationContent('inline')}
        </div>
        {renderExplanationSheet()}
      </div>
    );
  }

  if (isQuizMenu) {
    if (!selectedQuizId) {
      if (quizzes.length === 0) {
        return (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center">
            <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trophy className="w-8 h-8 text-gray-400 dark:text-gray-300" />
            </div>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">No Quiz Available</h3>
            <p className="text-gray-600 dark:text-gray-400 mb-6">No quiz questions have been added for this topic yet. Help us grow by contributing content!</p>
            <Link to="/contribute" className="inline-flex items-center px-6 py-3 bg-gradient-to-r from-blue-500 to-teal-500 text-white rounded-lg hover:from-blue-600 hover:to-teal-600 transition-all duration-200 shadow-md hover:shadow-lg">
              Contribute Questions
            </Link>
          </motion.div>
        );
      }
      return (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8">
          <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white text-center flex items-center justify-center gap-2">
            <Trophy className="w-7 h-7 text-blue-500 dark:text-teal-400 mr-2" />
            Select a Quiz
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
            {quizzes.map(q => {
              const isLoading = loadingQuizzes.get(q.id) || false;
              // Prefer quick count, then loaded count, then questions length
              const questionCount = q.questionCount !== undefined
                ? q.questionCount
                : (loadedQuizzes.get(q.id)?.length || q.questions.length);

              // Check if this is a single-file download-only quiz
              const firstQuestion = q.questions.length > 0 ? q.questions[0] : null;
              const isDownloadOnly = firstQuestion?.downloadOnly === true;

              // If it's a download-only quiz, show download buttons directly (styled similar to folder-based quizzes)
              if (isDownloadOnly && firstQuestion) {
                return (
                  <div
                    key={q.id}
                    className="flex flex-col p-6 bg-blue-500 dark:bg-blue-900 border border-blue-400 dark:border-teal-900 rounded-2xl shadow hover:shadow-lg transition-all duration-200"
                  >
                    <div className="flex items-center gap-3 mb-4">
                      <FileText className="w-6 h-6 text-white opacity-90" />
                      <span className="text-lg font-semibold text-white">
                        {q.title}
                      </span>
                    </div>
                    <div className="flex flex-col gap-2 pt-2 border-t border-blue-300/60 dark:border-teal-800/80">
                      {firstQuestion.questionContent && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownload(
                              firstQuestion.questionContent!,
                              getFilenameFromUrl(firstQuestion.questionContent!, `Question_Paper.${firstQuestion.questionContentType === 'pdf' ? 'pdf' : 'png'}`),
                              `${q.title} - Question Paper`
                            );
                          }}
                          disabled={isDownloadThrottled(`topical-file:${firstQuestion.questionContent}`)}
                          className="flex items-center justify-center gap-2 px-3 py-2 text-xs bg-white dark:bg-gray-800 text-blue-600 dark:text-blue-400 rounded-lg hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download Question</span>
                        </button>
                      )}
                      {firstQuestion.markScheme && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownload(
                              firstQuestion.markScheme!,
                              getFilenameFromUrl(firstQuestion.markScheme!, `Mark_Scheme.${firstQuestion.markSchemeType === 'pdf' ? 'pdf' : 'png'}`),
                              `${q.title} - Mark Scheme`
                            );
                          }}
                          disabled={isDownloadThrottled(`topical-file:${firstQuestion.markScheme}`)}
                          className="flex items-center justify-center gap-2 px-3 py-2 text-xs bg-white dark:bg-gray-800 text-orange-600 dark:text-orange-400 rounded-lg hover:bg-orange-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download Mark Scheme</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const allQuestions = q.questions.length > 0 ? q.questions : (loadedQuizzes.get(q.id) || []);
              const isFolderBased = q.folderPath !== undefined;

              return (
                <div
                  key={q.id}
                  className="flex flex-col p-6 bg-blue-500 dark:bg-blue-900 border border-blue-400 dark:border-teal-900 rounded-2xl shadow hover:shadow-lg transition-all duration-200"
                >
                  <button
                    className="flex flex-col items-start text-left group disabled:opacity-60 mb-3"
                    onClick={() => handleSelectQuiz(q)}
                    disabled={isLoading}
                  >
                    <div className="flex items-center gap-3 mb-2">
                      <Trophy className="w-6 h-6 text-white opacity-90 group-hover:opacity-100 transition-opacity" />
                      <span className="text-lg font-semibold text-white group-hover:text-yellow-200 transition-colors">{q.title}</span>
                    </div>
                    <span className="text-sm text-blue-100 dark:text-teal-100 opacity-90">
                      {isLoading ? '⏳ Loading...' : `${questionCount} question${questionCount !== 1 ? 's' : ''}`}
                    </span>
                  </button>

                  {/* Download merged PDFs buttons - show for folder-based quizzes */}
                  {isFolderBased && (
                    <div className="flex flex-col gap-2 mt-2 pt-3 border-t border-blue-400 dark:border-teal-800">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadMergedPDFs(q, 'questions', allQuestions);
                        }}
                        className="flex items-center justify-center gap-2 px-3 py-2 text-xs bg-white dark:bg-gray-800 text-blue-600 dark:text-blue-400 rounded-lg hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Download all question papers as merged PDF"
                        disabled={isLoading || isDownloadThrottled(`topical-merged:${q.id}:questions`)}
                      >
                        <Download className="w-3 h-3" />
                        <span>All Questions PDF</span>
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadMergedPDFs(q, 'markschemes', allQuestions);
                        }}
                        className="flex items-center justify-center gap-2 px-3 py-2 text-xs bg-white dark:bg-gray-800 text-orange-600 dark:text-orange-400 rounded-lg hover:bg-orange-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Download all mark schemes as merged PDF"
                        disabled={isLoading || isDownloadThrottled(`topical-merged:${q.id}:markschemes`)}
                      >
                        <Download className="w-3 h-3" />
                        <span>All Mark Schemes PDF</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </motion.div>
      );
    }

    // Show selected quiz
    if (!selectedQuiz) return null;
    const isLoading = loadingQuizzes.get(selectedQuiz.id) || false;

    return (
      <div>
        <button
          className="mb-4 px-4 py-2 bg-gray-200 dark:bg-gray-700 rounded hover:bg-gray-300 dark:hover:bg-gray-600 disabled:opacity-60"
          onClick={() => setSelectedQuizId(null)}
          disabled={isLoading}
        >
          ← Back to Quiz List
        </button>
        {isLoading && selectedQuizQuestions.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center">
            <div className="w-12 h-12 border-4 border-blue-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">Loading quiz questions...</p>
          </div>
        ) : selectedQuizQuestions.length > 0 ? (
          <div>
            <TopicalQuiz questions={selectedQuizQuestions} title={selectedQuiz.title} quizId={selectedQuiz.id} />
            {stillLoading && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-4 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 rounded-lg p-4 flex items-center gap-3"
              >
                <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  Loading more questions...
                </p>
              </motion.div>
            )}
          </div>
        ) : !isLoading ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center">
            <p className="text-gray-600 dark:text-gray-400">No questions found for this quiz.</p>
          </div>
        ) : null}
      </div>
    );
  }

  // Safety check: ensure questions is a valid array
  if (!Array.isArray(questions)) {
    console.error('Quiz component received invalid questions:', questions);
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center"
      >
        <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-full flex items-center justify-center mx-auto mb-4">
          <Trophy className="w-8 h-8 text-gray-400 dark:text-gray-300" />
        </div>
        <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Error Loading Quiz</h3>
        <p className="text-gray-600 dark:text-gray-400 mb-6">Invalid quiz data received.</p>
      </motion.div>
    );
  }

  if (questions.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center"
      >
        <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-full flex items-center justify-center mx-auto mb-4">
          <Trophy className="w-8 h-8 text-gray-400 dark:text-gray-300" />
        </div>
        <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">No Quiz Available</h3>
        <p className="text-gray-600 dark:text-gray-400 mb-6">No quiz questions have been added for this topic yet. Help us grow by contributing content!</p>
        <Link to="/contribute" className="inline-flex items-center px-6 py-3 bg-gradient-to-r from-blue-500 to-teal-500 text-white rounded-lg hover:from-blue-600 hover:to-teal-600 transition-all duration-200 shadow-md hover:shadow-lg">
          Contribute Questions
        </Link>
      </motion.div>
    );
  }

  // Safety check: ensure currentQuestion is valid
  // Detect if this is a single-file download-only quiz
  // If there's only one question and it has downloadOnly flag set to true, treat as download-only
  const isDownloadOnly = questions.length === 1 && currentQ.downloadOnly === true;

  // Download-only mode: show simple download interface
  if (isDownloadOnly) {
    return (
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="bg-white dark:bg-gray-800 rounded-xl shadow-lg overflow-hidden">
        <div className="p-6 border-b border-gray-200 dark:border-gray-700">
          <div className="flex justify-between items-start mb-4">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">{title}</h2>
            <button onClick={() => setIsReportModalOpen(true)} className="p-2 text-gray-400 dark:text-gray-300 hover:text-red-500 dark:hover:text-red-400 transition-colors" title="Report Quiz">
              <Flag className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-8">
          <div className="text-center mb-8">
            <div className="w-20 h-20 bg-gradient-to-br from-blue-400 to-teal-500 rounded-full flex items-center justify-center mx-auto mb-4">
              <FileText className="w-10 h-10 text-white" />
            </div>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
              {currentQ.title || 'Download Files'}
            </h3>
            <p className="text-gray-600 dark:text-gray-400">
              Click the buttons below to download the question paper and mark scheme
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
            {currentQ.questionContent && (
              <button
                onClick={() => {
                  handleDownload(
                    currentQ.questionContent!,
                    `Question_Paper.${currentQ.questionContentType === 'pdf' ? 'pdf' : 'png'}`,
                    `${currentQ.title || 'Download'} - Question Paper`
                  );
                }}
                disabled={isDownloadThrottled(`topical-file:${currentQ.questionContent}`)}
                className="flex items-center gap-3 px-8 py-4 bg-gradient-to-r from-blue-500 to-blue-600 dark:from-blue-600 dark:to-blue-700 text-white rounded-lg hover:from-blue-600 hover:to-blue-700 dark:hover:from-blue-700 dark:hover:to-blue-800 transition-all duration-200 shadow-lg hover:shadow-xl transform hover:scale-105 min-w-[200px] justify-center disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none"
                title="Download question paper"
              >
                <Download className="w-5 h-5" />
                <span className="font-semibold">Download Question Paper</span>
              </button>
            )}
            {currentQ.markScheme && (
              <button
                onClick={() => {
                  handleDownload(
                    currentQ.markScheme!,
                    `Mark_Scheme.${currentQ.markSchemeType === 'pdf' ? 'pdf' : 'png'}`,
                    `${currentQ.title || 'Download'} - Mark Scheme`
                  );
                }}
                disabled={isDownloadThrottled(`topical-file:${currentQ.markScheme}`)}
                className="flex items-center gap-3 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 dark:from-orange-600 dark:to-orange-700 text-white rounded-lg hover:from-orange-600 hover:to-orange-700 dark:hover:from-orange-700 dark:hover:to-orange-800 transition-all duration-200 shadow-lg hover:shadow-xl transform hover:scale-105 min-w-[200px] justify-center disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none"
                title="Download mark scheme"
              >
                <Download className="w-5 h-5" />
                <span className="font-semibold">Download Mark Scheme</span>
              </button>
            )}
          </div>

          {!currentQ.questionContent && !currentQ.markScheme && (
            <div className="text-center mt-8">
              <p className="text-gray-500 dark:text-gray-400">No files available for download</p>
            </div>
          )}
        </div>

      </motion.div>
    );
  }

  // Normal multi-question quiz mode
  const mcqBlock = currentQ.mcqAnswer && (
    <div className="mt-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-100/70 dark:bg-gray-800/60 p-3 sm:p-4">
      <div className="flex flex-col gap-3">
        <McqCheckerHeader
          surface="themed"
          enabled={liveMcqCheckEnabled}
          onToggle={() => setLiveMcqCheckEnabled(prev => !prev)}
        />
        <div className="flex items-stretch justify-center py-4">
          <div className="flex items-stretch gap-4 w-full max-w-md mx-auto">
            {['A', 'B', 'C', 'D'].map(option => {
              const isSelected = selectedMcqOption === option;
              const showAnswers = liveMcqCheckEnabled && selectedMcqOption !== null;
              return (
                <McqOptionButton
                  key={option}
                  option={option}
                  answer={currentQ.mcqAnswer}
                  selected={isSelected}
                  showAnswer={showAnswers}
                  surface="themed"
                  className="flex-1 aspect-square min-w-[56px] max-w-[120px] text-lg"
                  onClick={() => {
                    setSelectedMcqOption(option);
                    if (quizId) {
                      setMcqSelections(prev => ({ ...prev, [currentQuestion]: option }));
                    }
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white dark:bg-gray-900 rounded-xl shadow-lg overflow-hidden flex flex-row w-full min-h-0"
    >
      {!showLargeView && (
        <>
      <div className="flex flex-col flex-1 overflow-hidden min-h-0">
        <div className="p-3 sm:p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
          {/* Navigation at the top (only Previous / Next) */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
            <div className="justify-self-start">
              <button
                onClick={handlePrevious}
                disabled={currentQuestion === 0}
                className="px-3 sm:px-4 py-2 text-base text-gray-700 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-lg bg-gray-100 dark:bg-gray-900 hover:bg-gray-200 dark:hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="hidden sm:inline">Previous</span>
                <span className="sm:hidden">Prev</span>
              </button>
            </div>

            <div className="justify-self-center">{renderQuestionJump(false)}</div>

            <button
              onClick={handleNext}
              disabled={currentQuestion === questions.length - 1}
              className="justify-self-end px-3 sm:px-6 py-2 text-base bg-gray-700 dark:bg-gray-600 text-white rounded-lg hover:bg-gray-600 dark:hover:bg-gray-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>

          {/* Horizontal paper list bar (was sidebar) - mobile / small screens */}
          <div className="mt-3 flex w-full md:hidden overflow-x-auto border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 rounded-lg">
            {questions.map((q, idx) => {
              const qPath = q.questionContent || q.id;
              const isJumpChecked = jumpCheckedQuestions.has(qPath);
              return (
                <button
                  key={idx}
                  onClick={() => setCurrentQuestion(idx)}
                  title={[q.title || `Paper ${idx + 1}`, 'showUnitTags' in props && props.showUnitTags && q.unit ? `Unit: ${q.unit}` : '', q.difficulty ? `Difficulty: ${formatDifficultyLabel(q.difficulty)}` : ''].filter(Boolean).join(' · ')}
                  className={`px-3 py-2 text-xs sm:text-sm whitespace-nowrap transition-colors flex items-center gap-2 rounded-md ${currentQuestion === idx
                    ? 'bg-blue-900 dark:bg-blue-950 border border-blue-400 text-white font-semibold shadow-sm'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-800 border-2 border-transparent'
                    }`}
                >
                  <QuestionJumpCheckbox
                    checked={isJumpChecked}
                    onToggle={(e) => toggleJumpChecked(qPath, e)}
                    dark={currentQuestion === idx}
                  />
                  <span>{q.title || `Paper ${idx + 1}`}</span>
                  {q.difficulty && (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${getDifficultyDotClass(q.difficulty)}`}
                      title={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                      aria-label={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                    />
                  )}
                  {bookmarkedIdSet.has(qPath) && (
                    <Bookmark className="w-4 h-4 shrink-0 text-amber-500 fill-amber-500" aria-label="Bookmarked" />
                  )}
                </button>
              );
            })}
            {'isLoading' in props && props.isLoading && (
              <>
                {/* Skeleton loading items for mobile */}
                {Array.from({ length: 2 }, (_, idx) => (
                  <div key={`mobile-skeleton-${idx}`} className="px-3 py-2 text-xs sm:text-sm whitespace-nowrap flex items-center gap-2 animate-pulse">
                    <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-16"></div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        {/* Content area - external toolbar, inner region scrolls */}
        <div className="flex-1 p-2 flex flex-col bg-gray-50 dark:bg-gray-900 overflow-hidden">
          <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
            <div className="flex items-center gap-3 flex-wrap">
              {currentQ.title && (
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {currentQ.title}
                </h3>
              )}
              {'showUnitTags' in props && props.showUnitTags && currentQ.unit && (
                <span className="inline-flex items-center px-2 py-1 rounded text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-200">
                  {currentQ.unit}
                </span>
              )}
              {currentQ.difficulty && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium border ${getDifficultyBadgeClass(currentQ.difficulty)}`}
                  title="Difficulty relative to this paper/subject"
                >
                  <span className={`w-2 h-2 rounded-full ${getDifficultyDotClass(currentQ.difficulty)}`} aria-hidden="true" />
                  {formatDifficultyLabel(currentQ.difficulty)}
                </span>
              )}
              {currentQ.topicMatches && currentQ.topicMatches.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTopicTagsExpanded(expanded => !expanded)}
                  aria-expanded={topicTagsExpanded}
                  aria-label={topicTagsExpanded ? 'Hide topics' : 'Show topics'}
                  title={topicTagsExpanded ? 'Hide topics' : 'Show topics'}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${topicTagsExpanded
                    ? 'bg-gray-700 text-white'
                    : 'bg-gray-200/80 text-gray-800 hover:bg-gray-300/80 dark:bg-gray-800/60 dark:text-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                  <Tag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Topics</span>
                  {topicTagsExpanded
                    ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              )}
            </div>
            {pageCount !== null && (
              <span className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                {pageCount} page{pageCount === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {/* Topic tags (collapsible) */}
          {currentQ.topicMatches && currentQ.topicMatches.length > 0 && topicTagsExpanded && (
            <div className="bg-gray-100/90 dark:bg-[#0a1628]/90 px-3 py-2 rounded-lg mb-2 flex flex-wrap gap-2 border border-gray-200 dark:border-[#1a2d47]">
              {currentQ.topicMatches.map((topic, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center whitespace-nowrap rounded bg-white border border-gray-200 dark:border-transparent dark:bg-gray-700/50 px-2 py-1 text-[10px] font-medium text-gray-700 dark:text-gray-200"
                >
                  {topic}
                </span>
              ))}
            </div>
          )}
          {/* External Question / Mark Scheme toggle + Annotate */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-2">
            <div className="inline-flex rounded-lg bg-gray-200/80 dark:bg-gray-800/60 p-1">
              <button
                type="button"
                onClick={() => setShowMarkScheme(false)}
                className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${!showMarkScheme
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-700 hover:bg-gray-300/70 dark:text-gray-200 dark:hover:bg-gray-700'
                  }`}
              >
                <span className="hidden sm:inline">Question</span>
                <span className="sm:hidden">Q</span>
              </button>
              {Boolean(currentQ.markScheme && !currentQ.mcqAnswer) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMarkScheme(true);
                    setNonMcqSidebarOpen(false);
                  }}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                  title={`Show or hide the mark scheme (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${showMarkScheme
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-700 hover:bg-gray-300/70 dark:text-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    <span className="hidden sm:inline">Mark Scheme</span>
                    <span className="sm:hidden">MS</span> <ShortcutKey className="ml-1">{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {showPeriodicTable && (
                <button
                  type="button"
                  onClick={() => setShowPeriodicTablePopup(true)}
                  aria-haspopup="dialog"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:hover:bg-emerald-900/50"
                  title="Open the periodic table"
                >
                  <Table className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Periodic Table</span>
                  <span className="sm:hidden">PT</span>
                </button>
              )}

              {dataSheetInfo && (
                <button
                  type="button"
                  onClick={() => setShowDataSheetPopup(true)}
                  aria-haspopup="dialog"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors bg-sky-100 text-sky-700 hover:bg-sky-200 dark:bg-sky-900/30 dark:text-sky-400 dark:hover:bg-sky-900/50"
                  title={dataSheetInfo.tooltip}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{dataSheetInfo.buttonLabel}</span>
                  <span className="sm:hidden">{dataSheetInfo.shortLabel}</span>
                </button>
              )}

              {mathFormulaSheetUrl && (
                <button
                  type="button"
                  onClick={() => setShowMathFormulaSheetPopup(true)}
                  aria-haspopup="dialog"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors bg-violet-100 text-violet-700 hover:bg-violet-200 dark:bg-violet-900/30 dark:text-violet-400 dark:hover:bg-violet-900/50"
                  title={isIalMathSubject ? 'Open the math formula booklet' : 'Open the math formula sheet'}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{isIalMathSubject ? 'Formula Booklet' : 'Formula Sheet'}</span>
                  <span className="sm:hidden">{isIalMathSubject ? 'FB' : 'FS'}</span>
                </button>
              )}

              {Boolean(canExplainTopical && currentQ.questionContent && (currentQ.isMcq || currentQ.mcqAnswer || currentQ.markScheme) && getTopicalAiSubject(currentQ)) && (
                renderExplainButton()
              )}

              <button
                type="button"
                onClick={() => setIsReportModalOpen(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50"
                title="Report this question"
              >
                <Flag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Report</span>
              </button>
            </div>
          </div>

          {/* Question Content Display (wraps to content height) */}
          <div className="@container w-full border-2 border-gray-300 dark:border-gray-600 rounded-lg p-1 bg-gray-50 dark:bg-gray-900 overflow-hidden">
            {currentQ.questionContent ? (
              <QuestionViewTracker questionId={currentQ.id}>
                <div className="w-full overflow-hidden relative flex flex-col min-h-0" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
                  {!showLargeView && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowLargeView(true)}
                        aria-label="Open large view"
                        title="Open large view"
                        className="absolute top-3 right-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full bg-gray-900/40 hover:bg-gray-900/55 text-white backdrop-blur-sm border border-white/20 transition-colors shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                      >
                        <Maximize2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <SharedPillProvider timer={sharedPillTimer}>
                      <UniversalDocumentViewer
                        key={showMarkScheme && currentQ.markScheme ? currentQ.markScheme : (currentQ.questionContent || 'empty')}
                        mode="inline"
                        surface="light"
                        pillGroupId="question"
                        pdfUrl={showMarkScheme && currentQ.markScheme ? currentQ.markScheme : (currentQ.questionContent || '')}
                        prependCambridgeChemSectionB={shouldPrependSectionB && !(showMarkScheme && Boolean(currentQ.markScheme))}
                        type={
                          showMarkScheme && currentQ.markScheme
                            ? ((currentQ.markSchemeType || currentQ.questionContentType || 'pdf') as 'pdf' | 'image')
                            : ((currentQ.questionContentType || 'pdf') as 'pdf' | 'image')
                        }
                        extraBlankPages={
                          blankPagesByUrl[
                            showMarkScheme && currentQ.markScheme ? currentQ.markScheme : (currentQ.questionContent || '')
                          ] ?? 0
                        }
                        sideBlankPages={
                          sideBlankPagesByUrl[
                            showMarkScheme && currentQ.markScheme
                              ? currentQ.markScheme
                              : (currentQ.questionContent || '')
                          ] ?? {}
                        }
                        onSideBlankPageChange={(pageNumber, side, enabled) =>
                          updateSideBlankPageForUrl(
                            showMarkScheme && currentQ.markScheme
                              ? currentQ.markScheme
                              : (currentQ.questionContent || ''),
                            pageNumber,
                            side,
                            enabled
                          )
                        }
                        onAddBlankPage={() =>
                          updateBlankPagesForUrl(
                            showMarkScheme && currentQ.markScheme ? currentQ.markScheme : (currentQ.questionContent || ''),
                            1
                          )
                        }
                        onRemoveLastBlankPage={() =>
                          updateBlankPagesForUrl(
                            showMarkScheme && currentQ.markScheme ? currentQ.markScheme : (currentQ.questionContent || ''),
                            -1
                          )
                        }
                      />
                    </SharedPillProvider>
                    </>
                  )}
                </div>
              </QuestionViewTracker>
            ) : (
              <p className="text-gray-500 dark:text-gray-400">No question content provided</p>
            )}
          </div>

          {!showLargeView && mcqBlock}
          <div ref={explanationPanelRef} className="scroll-mt-6">
            {renderExplanationContent('inline')}
          </div>
        </div>
      </div>

      {/* Vertical sidebar for larger screens */}
      <div className="hidden md:flex flex-col w-52 flex-shrink-0 border-l border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 min-h-0" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
        <div className="px-3 py-3 border-b border-gray-200 dark:border-gray-800">
          <h3 className="text-sm font-semibold tracking-wide text-gray-700 dark:text-gray-200 uppercase">
            Jump to question
          </h3>
        </div>
        <div className="lm-scrollbar flex-1 overflow-y-auto overscroll-contain">
          {questions.map((q, idx) => {
            const qPath = q.questionContent || q.id;
            const isJumpChecked = jumpCheckedQuestions.has(qPath);
            return (
              <button
                key={idx}
                onClick={() => setCurrentQuestion(idx)}
                title={[q.title || `Paper ${idx + 1}`, 'showUnitTags' in props && props.showUnitTags && q.unit ? `Unit: ${q.unit}` : '', q.difficulty ? `Difficulty: ${formatDifficultyLabel(q.difficulty)}` : ''].filter(Boolean).join(' · ')}
                className={`w-full px-3 py-2 text-sm text-left transition-colors flex items-center justify-between gap-2 rounded-md ${currentQuestion === idx
                  ? 'bg-blue-600 dark:bg-blue-950 border border-blue-500 text-white font-semibold shadow-sm'
                  : 'text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-800 border-b border-gray-200 dark:border-gray-800'
                  }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-grow">
                  <QuestionJumpCheckbox
                    checked={isJumpChecked}
                    onToggle={(e) => toggleJumpChecked(qPath, e)}
                    dark={currentQuestion === idx}
                  />
                  <JumpQuestionTitle title={q.title || `Paper ${idx + 1}`} isActive={currentQuestion === idx} />
                  {bookmarkedIdSet.has(qPath) && (
                    <Bookmark className="w-4 h-4 shrink-0 text-amber-500 fill-amber-500" aria-label="Bookmarked" />
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                  {q.difficulty && (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${getDifficultyDotClass(q.difficulty)}`}
                      title={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                      aria-label={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                    />
                  )}
                </div>
              </button>
            );
          })}
          {'isLoading' in props && props.isLoading && (
            <>
              {/* Skeleton loading items */}
              {Array.from({ length: 3 }, (_, idx) => (
                <div key={`skeleton-${idx}`} className="w-full px-3 py-2 text-sm text-left border-b border-gray-200 dark:border-gray-800 flex items-center justify-between animate-pulse">
                  <div className="flex-1">
                    <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
        </>
      )}
      <ReportModal isOpen={isReportModalOpen} onClose={() => setIsReportModalOpen(false)} question={currentQ} />
      <SignInPromptModal isOpen={isSignInPromptOpen} onClose={() => setIsSignInPromptOpen(false)} />
      <ReferencePopup
        open={showPeriodicTablePopup && showPeriodicTable}
        onClose={() => setShowPeriodicTablePopup(false)}
        url={PERIODIC_TABLE_URL}
        title="Periodic Table"
        rotate={90}
      />
      <ReferencePopup
        open={showDataSheetPopup && !!dataSheetInfo}
        onClose={() => setShowDataSheetPopup(false)}
        url={dataSheetInfo?.url || ''}
        title={dataSheetInfo?.title || 'Data Sheet'}
      />
      <ReferencePopup
        open={showMathFormulaSheetPopup && !!mathFormulaSheetUrl}
        onClose={() => setShowMathFormulaSheetPopup(false)}
        url={mathFormulaSheetUrl || ''}
        title={isIalMathSubject ? 'Formula Booklet' : 'Formula Sheet'}
      />
      {showLargeView && createPortal(
        <div className="fixed inset-0 z-[100] h-[100dvh] overflow-hidden overscroll-none bg-[#0d1520] flex flex-col">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center px-4 py-3 bg-[#0a1628] border-b border-[#1a2d47] shadow-sm shrink-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 sm:gap-4">
              <button
                onClick={() => {
                  setShowLargeView(false);
                  onCloseLargeView?.();
                }}
                className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
              <h2 className="text-base sm:text-lg font-semibold text-gray-100 hidden sm:block truncate max-w-[200px] md:max-w-xs">
                {currentQ.title || `Paper ${currentQuestion + 1}`}
              </h2>
            </div>

            <div className="col-span-2 row-start-2 justify-self-center sm:col-span-1 sm:col-start-2 sm:row-start-1">
              {renderQuestionJump(true)}
            </div>

            <div className="col-start-2 row-start-1 ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 sm:col-start-3 sm:row-start-1 sm:gap-4">
              {showPeriodicTable && (
                <button
                  type="button"
                  onClick={() => setShowPeriodicTablePopup(true)}
                  title="Open the periodic table"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25"
                >
                  <Table className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">Periodic Table</span>
                  <span className="sm:hidden">PT</span>
                </button>
              )}

              {dataSheetInfo && (
                <button
                  type="button"
                  onClick={() => setShowDataSheetPopup(true)}
                  title={dataSheetInfo.tooltip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border bg-sky-500/15 text-sky-300 border-sky-500/30 hover:bg-sky-500/25"
                >
                  <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">{dataSheetInfo.buttonLabel}</span>
                  <span className="sm:hidden">{dataSheetInfo.shortLabel}</span>
                </button>
              )}

              {mathFormulaSheetUrl && (
                <button
                  type="button"
                  onClick={() => setShowMathFormulaSheetPopup(true)}
                  title={isIalMathSubject ? 'Open the math formula booklet' : 'Open the math formula sheet'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border bg-violet-500/15 text-violet-300 border-violet-500/30 hover:bg-violet-500/25"
                >
                  <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">{isIalMathSubject ? 'Formula Booklet' : 'Formula Sheet'}</span>
                  <span className="sm:hidden">{isIalMathSubject ? 'FB' : 'FS'}</span>
                </button>
              )}
              {Boolean(currentQ.markScheme) && !currentQ.mcqAnswer && (
                <button
                  type="button"
                  onClick={toggleCurrentMarkScheme}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                  title={`${showMarkScheme ? 'Hide' : 'Show'} Mark Scheme (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border ${showMarkScheme
                    ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                    : 'bg-gray-800 text-gray-200 border-gray-700 hover:bg-gray-700'
                    }`}
                >
                  <span className="hidden sm:inline">{showMarkScheme ? 'Hide Mark Scheme' : 'Show Mark Scheme'}</span>
                  <span className="sm:hidden">MS</span> <ShortcutKey className="ml-1">{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                </button>
              )}
              {onOpenPastPaper && (
                <button
                  type="button"
                  onClick={() => onOpenPastPaper(currentQ)}
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border bg-gray-800 text-gray-200 border-gray-700 hover:bg-gray-700"
                  title="Open full past paper"
                >
                  <ExternalLink className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">Past Paper</span>
                </button>
              )}
              {'largeViewActions' in props && props.largeViewActions}
              {!currentQ.mcqAnswer && (
                <button
                  type="button"
                  onClick={() => setNonMcqSidebarOpen(o => !o)}
                  className={`p-1.5 sm:p-2 rounded-md transition-colors border ${nonMcqSidebarOpen
                      ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                      : 'text-gray-400 hover:text-white hover:bg-gray-700 border-transparent'
                    }`}
                  title={`${nonMcqSidebarOpen ? 'Hide sidebar' : 'Show sidebar'} (${formatShortcut(shortcutPreferences.toggleNonMcqSidebar)})`}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleNonMcqSidebar)}
                  aria-pressed={nonMcqSidebarOpen}
                >
                  <PanelRight className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}
              <div className="flex items-center gap-1 sm:gap-2">
                <button
                  onClick={() => {
                    setCurrentQuestion(Math.max(0, currentQuestion - 1));
                    if (window.innerWidth < 1024) setNonMcqSidebarOpen(false);
                  }}
                  disabled={currentQuestion === 0}
                  className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Previous"
                >
                  <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
                <button
                  onClick={() => {
                    setCurrentQuestion(Math.min(questions.length - 1, currentQuestion + 1));
                    if (window.innerWidth < 1024) setNonMcqSidebarOpen(false);
                  }}
                  disabled={currentQuestion === questions.length - 1}
                  className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Next"
                >
                  <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              </div>
            </div>
          </div>
          {'largeViewStatus' in props && props.largeViewStatus}

          <SharedPillProvider timer={sharedPillTimer}>
          <div className="flex-1 overflow-hidden relative flex flex-col lg:flex-row min-w-0">
            {/* Main Question Viewer */}
            <div className="flex-1 relative flex flex-col items-center justify-start min-h-0 min-w-0 bg-[#0d1520]">
              <QuestionViewTracker questionId={currentQ.id}>
                <UniversalDocumentViewer
                  key={currentQ.questionContent || 'empty'}
                  mode="inline"
                  surface="light"
                  pillGroupId="question"
                  pdfUrl={currentQ.questionContent || ''}
                  initialZoom={largeViewZoom}
                  onZoomChange={setLargeViewZoom}
                  prependCambridgeChemSectionB={shouldPrependSectionB}
                  type={(currentQ.questionContentType || 'pdf') as 'pdf' | 'image'}
                  extraBlankPages={blankPagesByUrl[currentQ.questionContent || ''] ?? 0}
                  sideBlankPages={sideBlankPagesByUrl[currentQ.questionContent || ''] ?? {}}
                  onSideBlankPageChange={(pageNumber, side, enabled) =>
                    updateSideBlankPageForUrl(
                      currentQ.questionContent || '',
                      pageNumber,
                      side,
                      enabled
                    )
                  }
                  onAddBlankPage={() => updateBlankPagesForUrl(currentQ.questionContent || '', 1)}
                  onRemoveLastBlankPage={() => updateBlankPagesForUrl(currentQ.questionContent || '', -1)}
                />
              </QuestionViewTracker>
            </div>

            {/* Non-MCQ overlay sidebar */}
            {!currentQ.mcqAnswer && (
              <div
                className={`absolute right-0 top-0 bottom-0 w-full lg:w-96 bg-[#0a1628]/95 border-l border-[#1a2d47] flex flex-col px-5 py-6 gap-6 transition-transform duration-300 ease-in-out z-10 ${nonMcqSidebarOpen ? 'translate-x-0' : 'translate-x-full'
                  }`}
              >
                {/* Topics and Report */}
                <div className="flex items-start justify-between shrink-0">
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Topics</span>
                    <div className="flex flex-wrap gap-1.5">
                      {currentQ.topicMatches && currentQ.topicMatches.length > 0 ? (
                        currentQ.topicMatches.map(topic => (
                          <span key={topic} className="px-2 py-1 text-[10px] font-medium bg-gray-700/50 text-gray-200 rounded">
                            {topic}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-gray-500">None</span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => setIsReportModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors bg-red-500/10 text-red-400 hover:bg-red-500/20 shrink-0"
                    title="Report this question"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report</span>
                  </button>
                </div>

                <div className="w-full h-px bg-[#1a2d47] shrink-0" />

                {canExplainTopical && canExplainCurrentQuestion && (
                  <div className="shrink-0 self-start">{renderExplainButton(true)}</div>
                )}

                {/* Question navigation */}
                <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-3">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider shrink-0">Jump to Question</h3>
                  <div className="lm-scrollbar-dark flex-1 overflow-y-auto flex flex-col gap-2 pr-1">
                    {questions.map((q, idx) => {
                      const qPath = q.questionContent || q.id;
                      const isJumpChecked = jumpCheckedQuestions.has(qPath);
                      return (
                        <button
                          key={idx}
                          onClick={() => {
                            setCurrentQuestion(idx);
                            // Auto-close sidebar on small screens (below lg)
                            if (window.innerWidth < 1024) {
                              setNonMcqSidebarOpen(false);
                            }
                          }}
                          title={[q.title || `Q${idx + 1}`, 'showUnitTags' in props && props.showUnitTags && q.unit ? `Unit: ${q.unit}` : '', q.difficulty ? `Difficulty: ${formatDifficultyLabel(q.difficulty)}` : ''].filter(Boolean).join(' · ')}
                          className={`w-full text-left px-4 py-3 text-sm rounded-full border-2 transition-all duration-200 flex items-center justify-between font-medium ${currentQuestion === idx
                              ? 'bg-blue-900 dark:bg-blue-950 border-blue-400 text-white font-semibold shadow-md'
                              : 'border-gray-600/60 bg-gray-800/50 text-gray-300 hover:border-gray-500 hover:bg-gray-700/50'
                            }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-grow">
                            <QuestionJumpCheckbox
                              checked={isJumpChecked}
                              onToggle={(e) => toggleJumpChecked(qPath, e)}
                              dark={true}
                            />
                            <JumpQuestionTitle title={q.title || `Q${idx + 1}`} isActive={currentQuestion === idx} />
                            {bookmarkedIdSet.has(qPath) && (
                              <Bookmark className="w-4 h-4 shrink-0 text-amber-400 fill-amber-400" aria-label="Bookmarked" />
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-2">
                            {q.difficulty && (
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${getDifficultyDotClass(q.difficulty)}`}
                                title={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                                aria-label={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                              />
                            )}
                            {currentQuestion === idx && <span className="text-[10px] text-blue-300 font-semibold">Viewing</span>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Mark Scheme Viewer (side-by-side like PaperViewer) */}
            {showMarkScheme && currentQ.markScheme && (
              <div className="flex-1 relative bg-[#0a1628] flex flex-col min-h-0 min-w-0 border-t lg:border-t-0 lg:border-l border-[#1a2d47]">
                <div className="flex-1 relative min-h-0">
                  <UniversalDocumentViewer
                    key={currentQ.markScheme}
                    mode="inline"
                    surface="light"
                    pillGroupId="markScheme"
                    pdfUrl={currentQ.markScheme}
                    type={(currentQ.markSchemeType || currentQ.questionContentType || 'pdf') as 'pdf' | 'image'}
                  />
                </div>
              </div>
            )}

            {/* Explanation & Check panel (replaces mark scheme slot) */}
            {renderDockedExplanationPanel()}

            {/* Sidebar (MCQ Options & Navigation) */}
            {currentQ.mcqAnswer && (
              <div className="w-full lg:w-96 flex flex-row lg:flex-col bg-[#0a1628] border-t lg:border-t-0 lg:border-l border-[#1a2d47] overflow-x-auto lg:overflow-y-auto lg:overflow-x-hidden max-h-[30vh] lg:max-h-full shrink-0 p-3 lg:px-5 lg:py-6 gap-4 lg:gap-6 items-stretch">
                {/* Topics and Report - hidden on small screens */}
                <div className="hidden lg:flex flex-col lg:flex-row items-start justify-between bg-transparent shrink-0 lg:min-w-0">
                  <div className="flex flex-col gap-2 mb-3 lg:mb-0">
                    <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Topics</span>
                    <div className="flex flex-wrap gap-1.5">
                      {currentQ.topicMatches && currentQ.topicMatches.length > 0 ? (
                        currentQ.topicMatches.map(topic => (
                          <span key={topic} className="px-2 py-1 text-[10px] font-medium bg-gray-700/50 text-gray-200 rounded">
                            {topic}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-gray-500">None</span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => setIsReportModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors bg-red-500/10 text-red-400 hover:bg-red-500/20 shrink-0"
                    title="Report this question"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report</span>
                  </button>
                </div>

                <div className="hidden lg:block w-full h-px bg-gray-700/50 shrink-0" />

                {/* MCQ Checker - grows on mobile */}
                <div className="shrink-0 flex flex-col flex-1 lg:flex-none lg:w-auto min-w-0">
                  <div className="flex flex-col gap-3 lg:gap-4">
                    <McqCheckerHeader
                      surface="dark"
                      compact
                      enabled={liveMcqCheckEnabled}
                      onToggle={() => setLiveMcqCheckEnabled(prev => !prev)}
                    />

                    <div className="flex flex-row lg:flex-col w-full gap-2 lg:gap-2.5 justify-start lg:justify-between">
                      {['A', 'B', 'C', 'D'].map(option => {
                        const isSelected = selectedMcqOption === option;
                        const showAnswers = liveMcqCheckEnabled && selectedMcqOption !== null;
                        return (
                          <McqOptionButton
                            key={option}
                            option={option}
                            answer={currentQ.mcqAnswer}
                            selected={isSelected}
                            showAnswer={showAnswers}
                            surface="dark"
                            className="flex-1 h-10 lg:w-full lg:h-auto lg:py-2.5 text-sm shrink-0 min-w-0"
                            onClick={() => {
                              setSelectedMcqOption(option);
                              if (quizId) {
                                setMcqSelections(prev => ({ ...prev, [currentQuestion]: option }));
                              }
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                  {canExplainTopical && canExplainCurrentQuestion && (
                    <div className="mt-3 shrink-0 lg:order-first lg:mb-3 lg:mt-0">
                      {renderExplainButton(true)}
                    </div>
                  )}
                </div>

                <div className="w-px h-auto lg:w-full lg:h-px bg-gray-700/50 shrink-0" />

                {/* Jump to Question */}
                <div className="flex-1 min-w-[120px] lg:overflow-y-auto min-h-0 flex flex-col gap-2 lg:gap-3 lg:w-auto">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider shrink-0">Jump to Q</h3>
                  <div className="lm-scrollbar-dark flex-1 overflow-y-auto flex flex-col gap-2 pr-1">
                    {questions.map((q, idx) => {
                      const qPath = q.questionContent || q.id;
                      const isJumpChecked = jumpCheckedQuestions.has(qPath);
                      return (
                        <button
                          key={idx}
                          onClick={() => setCurrentQuestion(idx)}
                          title={[q.title || `Q${idx + 1}`, 'showUnitTags' in props && props.showUnitTags && q.unit ? `Unit: ${q.unit}` : '', q.difficulty ? `Difficulty: ${formatDifficultyLabel(q.difficulty)}` : ''].filter(Boolean).join(' · ')}
                          className={`w-full text-left px-4 py-3 text-sm rounded-full border-2 transition-all duration-200 flex items-center justify-between font-medium ${currentQuestion === idx
                              ? 'bg-blue-900 dark:bg-blue-950 border-blue-400 text-white font-semibold shadow-md'
                              : 'border-gray-600/60 bg-gray-800/50 text-gray-300 hover:border-gray-500 hover:bg-gray-700/50'
                            }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-grow">
                            <QuestionJumpCheckbox
                              checked={isJumpChecked}
                              onToggle={(e) => toggleJumpChecked(qPath, e)}
                              dark={true}
                            />
                            <JumpQuestionTitle title={q.title || `Q${idx + 1}`} isActive={currentQuestion === idx} />
                            {bookmarkedIdSet.has(qPath) && (
                              <Bookmark className="w-4 h-4 shrink-0 text-amber-400 fill-amber-400" aria-label="Bookmarked" />
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-2">
                            {q.difficulty && (
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${getDifficultyDotClass(q.difficulty)}`}
                                title={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                                aria-label={`Difficulty: ${formatDifficultyLabel(q.difficulty)}`}
                              />
                            )}
                            {currentQuestion === idx && <span className="text-[10px] text-blue-300 font-semibold">Viewing</span>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
          </SharedPillProvider>
        </div>,
        document.body
      )}

      {renderTimerPanel()}
    </motion.div>
  );
};

export default TopicalQuiz;
