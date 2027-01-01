import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import Seo from '../components/Seo';
import { getPaperCodes } from '../utils/pastpaperCodes';
import { motion, AnimatePresence } from 'framer-motion';
import { createPortal } from 'react-dom';
import { Bookmark, Check, Download, Flag, Maximize2, X, ChevronLeft, ChevronRight, ChevronDown, PanelRight, Table, FileText, Settings, Info, Sparkles } from 'lucide-react';
import {
  BOOKMARKED_QUESTIONS_UPDATED_EVENT,
  COMPLETED_QUESTIONS_UPDATED_EVENT,
  QuestionBookmark,
  isQuestionBookmarked,
  loadBookmarkedQuestions,
  loadCompletedQuestions,
  setQuestionsCompleted,
  toggleCompletedQuestion,
  toggleQuestionBookmark,
} from '../utils/questionProgress';
import { useRouteBase, withBase } from '../utils/routeBase';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { resolveFromR2, getAssetAuthHeaders } from '../utils/r2Utils';
import { deriveMarkSchemeUrl } from '../utils/quizLoader';
import UniversalDocumentViewer, { SharedPillProvider, type SharedPillTimer } from '../components/UniversalDocumentViewer';
import { ReportModal } from '../components/ReportModal';
import { SignInPromptModal } from '../components/SignInPromptModal';
import { McqCheckerHeader, McqOptionButton } from '../components/McqChecker';
import TopicalQuiz, { type Question } from '../components/TopicalQuiz';
import { generateMergedPDF, MergeItem } from '../utils/pdfMerger';
import { fetchFullPaperPdfBlob, getFullPaperBaseName } from '../utils/pastpaperFullPdf';
import { usePreferGeneratedPastpapers } from '../utils/pastpaperPreferences';
import { commitDownloadAward, logDownload, formatPaperOrTopicalUrl } from '../utils/awardDownloadXP';
import { useDownloadThrottle } from '../utils/downloadThrottle';
import { getYearFromFileName, getMonthFromFileName, getPaperNumberFromFileName, getVariantFromFileName, getPaperKeyFromFileName, isCambridgeScienceMcqSubject, usesRawPaperName, getRawPaperBaseName } from '../utils/topicalHelpers';
import { useShortcutPreferences } from '../hooks/useShortcutPreferences';
import { ShortcutKey } from '../components/ui/ShortcutKey';
import { formatShortcut, getAriaShortcut, matchesShortcut } from '../utils/shortcutPreferences';
import ExamCountdownTimer from '../components/ExamCountdownTimer';
import { ReferencePopup } from '../components/ReferencePopup';
import { PERIODIC_TABLE_URL, shouldAppendPeriodicTable, getMathFormulaSheetUrl, getDataSheetViewerInfo, isIalMath } from '../utils/referenceSheets';
import { shouldPrependCambridgeChemSectionB } from '../utils/cambridgeChemSectionB';
import { getExamTiming, getSubjectQualificationCode } from '../data/examTimings';
import { useAuth } from '../context/AuthContext';
import { useUserRole } from '../hooks/useUserRole';
import { supabase } from '../lib/supabaseClient';
import FullPaperCheckPanel from '../components/FullPaperCheckPanel';
import {
  buildBulkFullPaperCheckImages,
  buildBulkIndividualPaperCheckImages,
  buildFullPaperQuestionCheckImages,
  buildMcqCheckResult,
  buildTopicalExplanationImages,
  createTopicalExplanationCacheKey,
  getBulkFullPaperCheckPrompt,
  getTopicalAiSubject,
  getTopicalCheckPrompt,
  getTopicalExplanationPrompt,
  hasStoredAnnotations,
  loadStoredQuestionAnnotations,
  parseBulkFullPaperCheckResults,
  loadQuestionTotalMarks,
  parseTopicalCheck,
  readAllCheckResults,
  readCachedCheckResult,
  requestTopicalCheck,
  writeCachedCheckResult,
  type PreparedTopicalPayload,
} from '../utils/topicalExplanation';
import NibrasUsageIndicator from '../components/NibrasUsageIndicator';
import { fetchNibrasUsage, useNibrasUsage } from '../hooks/useNibrasUsage';
import { MARK_ALL_CREDITS, runWithLimit, splitIntoBatches, splitMarkAllCredits, verifyMarks } from '../utils/markingChecks';
import { getBranchFromMathUnit, isUnifiedMathLabel, readBranchFromHash } from '../utils/unifiedMathSubject';

interface PaperEntry {
  fileName: string;
  year: number | null;
  month: string | null;
  paperNumber: number | null;
  variant: number | null;
  questionNumber: number | null;
  pdfUrl: string;
  msUrl: string | undefined;
  topicMatches: string[];
  unit: string;
  isMCQ: boolean;
  mcqAnswer?: string;
}

interface PaperViewerProps {
  level: string;
  board: string;
  subject: string;
  year: string;
  paperKey: string;
  unit: string;
}

const PaperQuestionCompletionCheckbox: React.FC<{
  checked: boolean;
  onToggle: () => void;
  shortcutKey: string;
}> = ({ checked, onToggle, shortcutKey }) => {
  const [justClicked, setJustClicked] = React.useState(false);

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setJustClicked(true);
    setTimeout(() => setJustClicked(false), 350);
    onToggle();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={checked}
      aria-keyshortcuts={shortcutKey}
      aria-label={checked ? 'Unmark question' : 'Mark question'}
      title={`${checked ? 'Unmark question' : 'Mark question'} (${shortcutKey})`}
      className={`group relative flex items-center justify-center w-4 h-4 sm:w-4.5 sm:h-4.5 rounded-[5px] transition-all duration-200 shrink-0 border select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
        justClicked ? 'animate-check-pop' : ''
      } ${
        checked
          ? 'border-blue-500 dark:border-blue-400 bg-blue-50/60 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 shadow-sm'
          : 'bg-gray-800/80 border-gray-600/80 hover:border-blue-400/80 hover:bg-gray-700/80 text-gray-400'
      }`}
    >
      <svg viewBox="0 0 18 18" className="w-3.5 h-3.5 sm:w-4 sm:h-4 overflow-visible" fill="none" xmlns="http://www.w3.org/2000/svg">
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
        {checked && justClicked && (
          <path
            d="M 2 2 L 0.5 0.5 M 16 2 L 17.5 0.5 M 2 16 L 0.5 17.5 M 16 16 L 17.5 17.5"
            stroke="#60a5fa"
            strokeWidth="1.5"
            strokeLinecap="round"
            className="animate-check-spark pointer-events-none"
            style={{ strokeDasharray: 4.5 }}
          />
        )}
      </svg>
    </button>
  );
};

const QuestionNumberJump: React.FC<{
  value: string;
  total: number;
  onChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
}> = ({ value, total, onChange, onSubmit, bookmarked = false, onToggleBookmark }) => (
  <div className="flex items-center gap-1.5">
    <form onSubmit={onSubmit} className="flex items-center gap-1.5 text-gray-400">
      <label htmlFor="question-number-jump" className="sr-only">Go to question number</label>
      <span className="text-xs sm:text-sm whitespace-nowrap">Question</span>
      <input
        id="question-number-jump"
        type="number"
        min="1"
        step="1"
        required
        inputMode="numeric"
        value={value}
        onChange={event => onChange(event.target.value)}
        className="lm-number-input w-12 rounded-md border border-gray-600 bg-gray-800 px-1.5 py-1 text-center text-sm text-gray-100 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
        aria-label="Go to question number"
        title="Type a question number and press Enter"
      />
      <span className="text-xs sm:text-sm whitespace-nowrap">of {total}</span>
      <button type="submit" className="sr-only">Go to question</button>
    </form>
    {onToggleBookmark && (
      <button
        type="button"
        onClick={onToggleBookmark}
        aria-pressed={bookmarked}
        aria-label={bookmarked ? 'Remove bookmark for this question' : 'Bookmark this question'}
        title={bookmarked ? 'Remove bookmark for this question' : 'Bookmark this question'}
        className={`inline-flex items-center justify-center p-1.5 rounded-md transition-colors ${
          bookmarked
            ? 'text-amber-300 bg-amber-500/20 hover:bg-amber-500/30'
            : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
        }`}
      >
        <Bookmark className={`w-5 h-5 ${bookmarked ? 'fill-current' : ''}`} />
      </button>
    )}
  </div>
);

const FULL_PAPER_SIDE_BLANK_PAGES_KEY = 'full-paper-side-blank-pages-v1';
const FULL_PAPER_BLANK_PAGES_KEY = 'full-paper-blank-pages-v1';
const URL_SIDE_BLANK_PAGES_KEY = 'topical-side-blank-pages-v1';
const URL_BLANK_PAGES_KEY = 'topical-blank-pages-v1';

type SideBlankPageMap = Record<number, { left: boolean; right: boolean }>;
type SideBlankPagesByPaper = Record<string, SideBlankPageMap>;

const loadSideBlankPagesByKey = (storageKey: string): SideBlankPagesByPaper => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};

    return Object.fromEntries(
      Object.entries(parsed).map(([key, pageMap]) => {
        if (!pageMap || typeof pageMap !== 'object') return [key, {}];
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
        return [key, validPages];
      })
    );
  } catch {
    return {};
  }
};

const loadBlankPagesByKey = (storageKey: string): Record<string, number> => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, number> = {};
    for (const [key, count] of Object.entries(parsed)) {
      if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
        result[key] = count;
      }
    }
    return result;
  } catch {
    return {};
  }
};

const LargeViewPanelResizer: React.FC<{
  value: number;
  onChange: (value: number) => void;
  panelLabel: string;
  overlay?: boolean;
}> = ({ value, onChange, panelLabel, overlay = false }) => {
  const adjustHeight = (delta: number) => onChange(Math.max(20, Math.min(70, value + delta)));

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Resize ${panelLabel} height`}
      aria-valuemin={20}
      aria-valuemax={70}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={event => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (event.buttons !== 1) return;
        const container = overlay
          ? event.currentTarget.parentElement?.parentElement
          : event.currentTarget.parentElement;
        if (!container) return;
        const bounds = container.getBoundingClientRect();
        if (bounds.height === 0) return;
        const panelHeight = ((bounds.bottom - event.clientY) / bounds.height) * 100;
        onChange(Math.max(20, Math.min(70, panelHeight)));
      }}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
          event.preventDefault();
          adjustHeight(5);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
          event.preventDefault();
          adjustHeight(-5);
        }
      }}
      className="lg:hidden flex h-5 shrink-0 touch-none cursor-row-resize items-center justify-center bg-[#0a1628] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
      title={`Drag to adjust ${panelLabel.toLowerCase()} height`}
    >
      <span className="h-1 w-12 rounded-full bg-gray-500" />
    </div>
  );
};

const LargeViewColumnResizer: React.FC<{
  value: number;
  onChange: (value: number) => void;
  panelLabel: string;
  overlay?: boolean;
}> = ({ value, onChange, panelLabel, overlay = false }) => {
  const dragStateRef = useRef<{ startX: number; startWidth: number; containerWidth: number } | null>(null);
  const adjustWidth = (delta: number) => onChange(Math.max(20, Math.min(80, value + delta)));

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${panelLabel} width`}
      aria-valuemin={20}
      aria-valuemax={80}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      onPointerDown={event => {
        const container = overlay
          ? event.currentTarget.parentElement?.parentElement
          : event.currentTarget.parentElement;
        if (!container) return;
        const containerWidth = container.getBoundingClientRect().width;
        if (containerWidth === 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragStateRef.current = { startX: event.clientX, startWidth: value, containerWidth };
      }}
      onPointerMove={event => {
        const state = dragStateRef.current;
        if (!state || event.buttons !== 1) return;
        const deltaPct = ((state.startX - event.clientX) / state.containerWidth) * 100;
        onChange(Math.max(20, Math.min(80, state.startWidth + deltaPct)));
      }}
      onPointerUp={event => {
        if (dragStateRef.current) {
          dragStateRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }
      }}
      onPointerCancel={() => {
        dragStateRef.current = null;
      }}
      onDoubleClick={() => onChange(50)}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          adjustWidth(5);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          adjustWidth(-5);
        }
      }}
      className="hidden lg:flex w-2.5 h-full shrink-0 touch-none select-none cursor-col-resize items-center justify-center bg-[#0a1628] border-x border-[#1a2d47] hover:bg-[#132238] active:bg-blue-900/40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 group"
      title={`Drag to resize ${panelLabel.toLowerCase()} (double-click to reset)`}
    >
      <span className="h-10 w-1 rounded-full bg-gray-500/80 transition-colors group-hover:bg-blue-300 group-active:bg-blue-300" />
    </div>
  );
};

const PaperViewerPage: React.FC = () => {
  const shortcutPreferences = useShortcutPreferences();
  const base = useRouteBase();
  const { level, board, subject, year, paperKey, unit } = useParams<PaperViewerProps>();
  const showPeriodicTable = shouldAppendPeriodicTable(level, board, subject);
  const dataSheetInfo = getDataSheetViewerInfo(level, board, subject, unit);
  const mathFormulaSheetUrl = getMathFormulaSheetUrl(level, board, subject);
  const isIalMathSubject = isIalMath(level, board, subject);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user: authUser } = useAuth();
  const { role: userRole } = useUserRole(authUser?.id);
  const isAdmin = userRole === 'admin';
  const canBookmark = Boolean(authUser);
  const { preferGeneratedPastpapers, setPreferGeneratedPastpapers } = usePreferGeneratedPastpapers();
  const [paperSettingsOpen, setPaperSettingsOpen] = useState(false);
  const paperSettingsRef = useRef<HTMLDivElement | null>(null);

  // The URL shows the unified "Mathematics" subject; resolve the real branch
  // (Pure / Mechanics / Statistics / Decision) from the unit segment, falling
  // back to the legacy URL hash if needed.
  const dataSubject = isUnifiedMathLabel(level, board, subject)
    ? (getBranchFromMathUnit(unit) ?? readBranchFromHash(location.hash))
    : subject;

  const [questionIndex, setQuestionIndex] = useState(0);
  const [questionJumpInput, setQuestionJumpInput] = useState('1');
  const [papers, setPapers] = useState<PaperEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [pdfViewerOpen, setPdfViewerOpen] = useState(false);
  const [currentPdf, setCurrentPdf] = useState<PaperEntry | null>(null);
  const [viewMode, setViewMode] = useState<'single' | 'full'>('full');
  const [markSchemeOpen, setMarkSchemeOpen] = useState(false);
  const [markSchemeOpenFull, setMarkSchemeOpenFull] = useState(false);
  const [mcqPanelOpenFull, setMcqPanelOpenFull] = useState(true);
  const [completedQuestionPaths, setCompletedQuestionPaths] = useState<Set<string>>(() => loadCompletedQuestions());
  const [bookmarkedQuestions, setBookmarkedQuestions] = useState<QuestionBookmark[]>(() => loadBookmarkedQuestions());

  useEffect(() => {
    const syncCompleted = () => setCompletedQuestionPaths(loadCompletedQuestions());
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

  const [isMerging, setIsMerging] = useState(false);
  const [fullPaperPdfUrl, setFullPaperPdfUrl] = useState<string | null>(null);
  const [fullPaperMsUrl, setFullPaperMsUrl] = useState<string | null>(null);
  // The merged paper is a blob with a new address on every load, so its annotations are saved
  // under the paper itself. Real and generated papers have different pages.
  const [fullPaperAnnotationKey, setFullPaperAnnotationKey] = useState('');

  // Annotation temp states
  const [annotations, setAnnotations] = useState<Record<string, string>>({});
  const [msAnnotations, setMsAnnotations] = useState<Record<string, string>>({});
  const [fullPaperBlankPagesByKey, setFullPaperBlankPagesByKey] = useState<Record<string, number>>(
    () => loadBlankPagesByKey(FULL_PAPER_BLANK_PAGES_KEY)
  );
  const [fullPaperSideBlankPagesByKey, setFullPaperSideBlankPagesByKey] = useState<SideBlankPagesByPaper>(
    () => loadSideBlankPagesByKey(FULL_PAPER_SIDE_BLANK_PAGES_KEY)
  );
  const [singleBlankPagesByUrl, setSingleBlankPagesByUrl] = useState<Record<string, number>>(
    () => loadBlankPagesByKey(URL_BLANK_PAGES_KEY)
  );
  const [singleSideBlankPagesByUrl, setSingleSideBlankPagesByUrl] = useState<SideBlankPagesByPaper>(
    () => loadSideBlankPagesByKey(URL_SIDE_BLANK_PAGES_KEY)
  );

  const fullPaperStorageKey = useMemo(
    () => [level || '', board || '', dataSubject || '', year || '', unit || '', paperKey || ''].join('/'),
    [level, board, dataSubject, year, unit, paperKey]
  );
  const fullPaperMsStorageKey = `${fullPaperStorageKey}/ms`;
  const activeFullPaperBlankKey = markSchemeOpenFull && fullPaperMsUrl
    ? fullPaperMsStorageKey
    : fullPaperStorageKey;

  const fullPaperExtraBlankPages = fullPaperBlankPagesByKey[fullPaperStorageKey] ?? 0;
  const fullPaperSideBlankPages = fullPaperSideBlankPagesByKey[fullPaperStorageKey] ?? {};

  const paperCheckStorageKey = useMemo(
    () => `quiz_check_results_paper_${fullPaperStorageKey}`,
    [fullPaperStorageKey],
  );
  const [fullCheckResults, setFullCheckResults] = useState<Record<string, string>>(() =>
    readAllCheckResults(`quiz_check_results_paper_${[level || '', board || '', dataSubject || '', year || '', unit || '', paperKey || ''].join('/')}`),
  );
  const [fullCheckErrors, setFullCheckErrors] = useState<Record<string, string>>({});
  const [checkingQuestionIds, setCheckingQuestionIds] = useState<Set<string>>(new Set());
  const [isCheckingAll, setIsCheckingAll] = useState(false);
  const [checkResultsVersion, setCheckResultsVersion] = useState(0);
  const [fullCheckPanelOpen, setFullCheckPanelOpen] = useState(false);
  const [fullExplanations, setFullExplanations] = useState<Record<string, string>>({});
  const [fullExplanationErrors, setFullExplanationErrors] = useState<Record<string, string>>({});
  const [explainingPaperQuestionId, setExplainingPaperQuestionId] = useState<string | null>(null);

  useEffect(() => {
    setFullCheckResults(readAllCheckResults(paperCheckStorageKey));
    setFullCheckErrors({});
    setFullExplanations({});
    setFullExplanationErrors({});
  }, [paperCheckStorageKey]);

  useEffect(() => {
    const syncCheckResults = (event: Event) => {
      const detail = (event as CustomEvent<{ storageKey?: string }>).detail;
      if (!detail?.storageKey || detail.storageKey === paperCheckStorageKey) {
        setFullCheckResults(readAllCheckResults(paperCheckStorageKey));
      }
    };
    window.addEventListener('learnmates:check-results-updated', syncCheckResults);
    return () => window.removeEventListener('learnmates:check-results-updated', syncCheckResults);
  }, [paperCheckStorageKey]);

  const totalPaperMark = useMemo(() => {
    let gained = 0;
    let total = 0;
    let hasAny = false;
    for (const entry of papers) {
      const answer = fullCheckResults[entry.pdfUrl];
      if (!answer) continue;
      const parsed = parseTopicalCheck(answer);
      for (const section of parsed.sections) {
        if (!section.mark) continue;
        const match = section.mark.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
        if (!match) continue;
        gained += Number(match[1]);
        total += Number(match[2]);
        hasAny = true;
      }
    }
    if (!hasAny) return null;
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
    const badgeClass = total > 0 && gained >= total
      ? 'bg-green-100 text-green-800 border-green-300 dark:bg-green-900/60 dark:text-green-200 dark:border-green-700'
      : gained > 0
        ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700'
        : 'bg-red-100 text-red-800 border-red-300 dark:bg-red-900/60 dark:text-red-200 dark:border-red-700';
    return { text: `${fmt(gained)} / ${fmt(total)}`, badgeClass };
  }, [fullCheckResults, papers]);

  const toQuestionPayload = useCallback((entry: PaperEntry): Question => ({
    id: entry.pdfUrl,
    title: entry.fileName,
    questionContent: entry.pdfUrl,
    questionContentType: 'pdf',
    markScheme: entry.msUrl,
    markSchemeType: entry.msUrl ? 'pdf' : undefined,
    topicMatches: entry.topicMatches,
    unit: entry.unit,
    isMcq: Boolean(entry.mcqAnswer),
    mcqAnswer: entry.mcqAnswer,
  }), []);

  const [fullMcqSelections, setFullMcqSelections] = useState<Record<number, string>>({});
  const [confirmRecheckAll, setConfirmRecheckAll] = useState(false);
  const [markingNotice, setMarkingNotice] = useState<string | null>(null);
  const nibrasUsage = useNibrasUsage(Boolean(authUser) && fullCheckPanelOpen);
  const refreshNibrasUsage = nibrasUsage.refresh;
  // Multiple-choice questions are checked as they are answered, so they have no mark button.
  const markableCount = papers.filter(paper => !paper.mcqAnswer && !paper.isMCQ).length;
  const hasPaperMarks = papers.some(paper => !paper.mcqAnswer && Boolean(fullCheckResults[paper.pdfUrl]));
  const markAllLabel = hasPaperMarks ? 'Re-mark All' : 'Mark All';

  const checkSinglePaperQuestion = useCallback(async (
    entry: PaperEntry,
    index: number,
    options?: { force?: boolean },
  ) => {
    if (!authUser) return;

    if (entry.mcqAnswer) {
      const qNum = entry.questionNumber || 0;
      const selected = fullMcqSelections[qNum];
      const mcqResult = buildMcqCheckResult(selected, entry.mcqAnswer);
      const updated = writeCachedCheckResult(paperCheckStorageKey, entry.pdfUrl, mcqResult);
      setFullCheckResults(updated);
      setFullCheckErrors(prev => {
        if (!prev[entry.pdfUrl]) return prev;
        const next = { ...prev };
        delete next[entry.pdfUrl];
        return next;
      });
      return;
    }

    if (!options?.force) {
      const cached = readCachedCheckResult(paperCheckStorageKey, entry.pdfUrl);
      if (cached) {
        setFullCheckResults(prev => (prev[entry.pdfUrl] === cached ? prev : { ...prev, [entry.pdfUrl]: cached }));
        return;
      }
    }

    if (!entry.msUrl) {
      setFullCheckErrors(prev => ({
        ...prev,
        [entry.pdfUrl]: 'This question is missing its mark scheme.',
      }));
      return;
    }

    const questionObj = toQuestionPayload(entry);
    if (!getTopicalAiSubject(questionObj)) {
      setFullCheckErrors(prev => ({
        ...prev,
        [entry.pdfUrl]: "AI checking is unavailable because this question's subject could not be identified.",
      }));
      return;
    }

    setCheckingQuestionIds(prev => new Set(prev).add(entry.pdfUrl));
    setFullCheckErrors(prev => {
      if (!prev[entry.pdfUrl]) return prev;
      const next = { ...prev };
      delete next[entry.pdfUrl];
      return next;
    });

    try {
      const [questionAnnotations, fullPaperAnnotations] = await Promise.all([
        loadStoredQuestionAnnotations(entry.pdfUrl),
        fullPaperPdfUrl ? loadStoredQuestionAnnotations(fullPaperAnnotationKey) : Promise.resolve(null),
      ]);

      if (!questionAnnotations && !fullPaperAnnotations) {
        setFullCheckErrors(prev => ({
          ...prev,
          [entry.pdfUrl]: 'No annotations found. Please write your working on the paper before checking.',
        }));
        return;
      }

      const totalMarksPromise = loadQuestionTotalMarks(questionObj, entry.msUrl);
      const { files, markSchemeText, questionPaperText, usedFullPaperContext } = await buildFullPaperQuestionCheckImages({
        question: questionObj,
        markSchemeUrl: entry.msUrl,
        fullPaperPdfUrl,
        fullPaperAnnotations,
        questionAnnotations,
        questionIndex: index,
        allQuestionUrls: papers.map(p => p.pdfUrl),
        sendPaperAsText: !preferGeneratedPastpapers,
      });

      const totalMarks = await totalMarksPromise;
      const basePrompt = getTopicalCheckPrompt(questionObj, { includeJsxGraph: isAdmin, totalMarks });
      const prompt = usedFullPaperContext
        ? `Note: The student's full-paper working pages are attached. Grade ONLY Question ${entry.questionNumber || index + 1} against the attached mark scheme.\n\n${basePrompt}`
        : basePrompt;

      const answer = verifyMarks(
        await requestTopicalCheck(questionObj, prompt, files, { markSchemeText, questionPaperText }),
        totalMarks,
      );
      const updated = writeCachedCheckResult(paperCheckStorageKey, entry.pdfUrl, answer);
      setFullCheckResults(updated);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Could not check this question.';
      setFullCheckErrors(prev => ({ ...prev, [entry.pdfUrl]: message }));
    } finally {
      setCheckingQuestionIds(prev => {
        const next = new Set(prev);
        next.delete(entry.pdfUrl);
        return next;
      });
    }
  }, [authUser, fullMcqSelections, fullPaperAnnotationKey, fullPaperPdfUrl, isAdmin, paperCheckStorageKey, papers, preferGeneratedPastpapers, toQuestionPayload]);

  const explainSinglePaperQuestion = useCallback(async (entry: PaperEntry) => {
    if (explainingPaperQuestionId) return;
    const isMcq = Boolean(entry.mcqAnswer);
    const correctAnswer = entry.mcqAnswer?.trim().toUpperCase();
    const markSchemeUrl = isMcq ? null : entry.msUrl || null;
    if (!entry.pdfUrl || (!isMcq && !markSchemeUrl)) {
      setFullExplanationErrors(prev => ({
        ...prev,
        [entry.pdfUrl]: 'This question is missing its question paper or mark scheme.',
      }));
      return;
    }
    const questionObj = toQuestionPayload(entry);
    if (!getTopicalAiSubject(questionObj)) {
      setFullExplanationErrors(prev => ({
        ...prev,
        [entry.pdfUrl]: "AI explanations are unavailable because this question's subject could not be identified.",
      }));
      return;
    }

    setExplainingPaperQuestionId(entry.pdfUrl);
    setFullExplanationErrors(prev => {
      if (!prev[entry.pdfUrl]) return prev;
      const next = { ...prev };
      delete next[entry.pdfUrl];
      return next;
    });

    try {
      const cacheKey = await createTopicalExplanationCacheKey(entry.pdfUrl, markSchemeUrl, isMcq, correctAnswer);
      const { data: sharedExplanation, error: sharedError } = await supabase
        .from('topical_explanations')
        .select('answer')
        .eq('cache_key', cacheKey)
        .maybeSingle();
      if (sharedError) throw new Error(sharedError.message);
      if (sharedExplanation?.answer) {
        setFullExplanations(prev => ({ ...prev, [entry.pdfUrl]: sharedExplanation.answer }));
        return;
      }

      const payload = await buildTopicalExplanationImages(questionObj, markSchemeUrl);
      const prompt = getTopicalExplanationPrompt(questionObj, isMcq, correctAnswer);
      const answer = await requestTopicalCheck(questionObj, prompt, payload.files, {
        action: 'generate',
        cacheKey,
        markSchemeText: payload.markSchemeText,
      });
      setFullExplanations(prev => ({ ...prev, [entry.pdfUrl]: answer }));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Could not generate an explanation.';
      setFullExplanationErrors(prev => ({ ...prev, [entry.pdfUrl]: message }));
    } finally {
      setExplainingPaperQuestionId(null);
    }
  }, [explainingPaperQuestionId, isAdmin, toQuestionPayload]);

  const handleCheckAllPaperQuestions = useCallback(async (options?: { force?: boolean }) => {
    if (!authUser || isCheckingAll || papers.length === 0) return;
    setFullCheckPanelOpen(true);
    setMarkingNotice(null);
    setIsCheckingAll(true);

    try {
      // 1. Grade all MCQs immediately in code without any AI request.
      const nonMcqQueue: Array<{ entry: PaperEntry; index: number }> = [];
      for (let i = 0; i < papers.length; i += 1) {
        const entry = papers[i];
        if (entry.mcqAnswer) {
          const selected = fullMcqSelections[entry.questionNumber || 0];
          const mcqResult = buildMcqCheckResult(selected, entry.mcqAnswer);
          writeCachedCheckResult(paperCheckStorageKey, entry.pdfUrl, mcqResult);
        } else if (options?.force || !readCachedCheckResult(paperCheckStorageKey, entry.pdfUrl)) {
          nonMcqQueue.push({ entry, index: i });
        }
      }
      setFullCheckResults(readAllCheckResults(paperCheckStorageKey));
      setCheckResultsVersion(v => v + 1);

      // Checked before anything is sent, so a paper is never left half marked.
      const hasCredits = async (needed: number) => {
        const usage = await fetchNibrasUsage().catch(() => null);
        if (usage?.remaining === undefined || usage.remaining >= needed) return true;
        setMarkingNotice(`Marking this paper uses ${needed} credits and you have ${usage.remaining} left today. Your allowance resets at midnight UTC.`);
        return false;
      };

      // Marks the given questions in one request.
      const markInOneRequest = async <T extends { entry: PaperEntry; index: number }>(
        items: T[],
        prepare: () => Promise<{
          sampleQuestion: Question;
          questionNumbers: number[];
          payload: PreparedTopicalPayload;
        }>,
        credits: number,
      ) => {
        const errors: Record<string, string> = {};
        try {
          const { sampleQuestion, questionNumbers, payload } = await prepare();
          const prompt = getBulkFullPaperCheckPrompt(sampleQuestion, questionNumbers, {
            questionsAsText: Boolean(payload.questionPaperText),
            questionTotals: payload.questionTotals,
          });
          const bulkAnswer = await requestTopicalCheck(sampleQuestion, prompt, payload.files, {
            markSchemeText: payload.markSchemeText,
            questionPaperText: payload.questionPaperText,
            credits,
          });
          const parsedByNumber = parseBulkFullPaperCheckResults(bulkAnswer, questionNumbers, payload.questionTotals);
          items.forEach((item, position) => {
            const result = parsedByNumber[questionNumbers[position]];
            if (result) {
              writeCachedCheckResult(paperCheckStorageKey, item.entry.pdfUrl, result);
            } else {
              errors[item.entry.pdfUrl] = `The AI response did not return a separate result for Q${questionNumbers[position]}.`;
            }
          });
        } catch (bulkError) {
          const message = bulkError instanceof Error && bulkError.message === 'BULK_PAYLOAD_TOO_LARGE'
            ? 'These questions and their mark schemes exceed the 4 MB upload limit for a single request.'
            : bulkError instanceof Error
              ? bulkError.message
              : 'Could not check these questions.';
          for (const item of items) errors[item.entry.pdfUrl] = message;
        }
        setFullCheckErrors(prev => ({ ...prev, ...errors }));
        setFullCheckResults(readAllCheckResults(paperCheckStorageKey));
        setCheckResultsVersion(v => v + 1);
        setCheckingQuestionIds(prev => {
          const next = new Set(prev);
          for (const item of items) next.delete(item.entry.pdfUrl);
          return next;
        });
      };

      // 2. Full Paper mode: strictly one request for the whole paper, no batches and no fallback.
      if (viewMode === 'full') {
        if (nonMcqQueue.length === 0) return;

        const setQueueError = (message: string) => {
          setFullCheckErrors(prev => {
            const next = { ...prev };
            for (const item of nonMcqQueue) {
              next[item.entry.pdfUrl] = message;
            }
            return next;
          });
        };

        if (!fullPaperPdfUrl) {
          setQueueError('Full paper PDF is still loading. Please wait and try again.');
          return;
        }

        const fullPaperAnnotations = await loadStoredQuestionAnnotations(fullPaperAnnotationKey);
        if (!hasStoredAnnotations(fullPaperAnnotations) || !fullPaperAnnotations) {
          setQueueError('No annotations found on this full paper. Please write your working on the paper before checking.');
          return;
        }

        const checkable = nonMcqQueue.filter(item => Boolean(item.entry.msUrl));
        const missingMs = nonMcqQueue.filter(item => !item.entry.msUrl);
        if (missingMs.length > 0) {
          setFullCheckErrors(prev => {
            const next = { ...prev };
            for (const item of missingMs) {
              next[item.entry.pdfUrl] = 'This question is missing its mark scheme.';
            }
            return next;
          });
        }
        if (checkable.length === 0 || !await hasCredits(MARK_ALL_CREDITS)) return;

        setCheckingQuestionIds(new Set(checkable.map(item => item.entry.pdfUrl)));
        setFullCheckErrors(prev => {
          const next = { ...prev };
          for (const item of checkable) {
            delete next[item.entry.pdfUrl];
          }
          return next;
        });

        await markInOneRequest(checkable, async () => {
          const questionNumbers = checkable.map(item => item.entry.questionNumber || (item.index + 1));
          const sampleQuestion = toQuestionPayload(checkable[0].entry);
          const payload = await buildBulkFullPaperCheckImages({
            fullPaperPdfUrl,
            fullPaperAnnotations,
            markSchemeUrls: checkable.map(item => item.entry.msUrl!),
            questionNumbers,
            questionUrls: checkable.map(item => item.entry.pdfUrl),
            sendPaperAsText: !preferGeneratedPastpapers,
          });
          return { sampleQuestion, questionNumbers, payload };
        }, MARK_ALL_CREDITS);
        return;
      }

      // 3. Individual Question mode: mark all uncached annotated questions, a few per request.
      if (nonMcqQueue.length === 0) return;

      const checkable = nonMcqQueue.filter(item => Boolean(item.entry.msUrl));
      const missingMs = nonMcqQueue.filter(item => !item.entry.msUrl);
      if (missingMs.length > 0) {
        setFullCheckErrors(prev => {
          const next = { ...prev };
          for (const item of missingMs) {
            next[item.entry.pdfUrl] = 'This question is missing its mark scheme.';
          }
          return next;
        });
      }
      if (checkable.length === 0) return;

      const loadedAnnotations = await Promise.all(
        checkable.map(item => loadStoredQuestionAnnotations(item.entry.pdfUrl)),
      );
      const annotatedItems: Array<{
        entry: PaperEntry;
        index: number;
        questionNumber: number;
        annotations: NonNullable<(typeof loadedAnnotations)[number]>;
      }> = [];
      const noAnnotationErrors: Record<string, string> = {};
      for (let i = 0; i < checkable.length; i += 1) {
        const item = checkable[i];
        const ann = loadedAnnotations[i];
        if (hasStoredAnnotations(ann) && ann) {
          annotatedItems.push({
            entry: item.entry,
            index: item.index,
            questionNumber: item.entry.questionNumber || (item.index + 1),
            annotations: ann,
          });
        } else {
          noAnnotationErrors[item.entry.pdfUrl] = 'No annotations found on this question. Please write your working before checking.';
        }
      }
      if (Object.keys(noAnnotationErrors).length > 0) {
        setFullCheckErrors(prev => ({ ...prev, ...noAnnotationErrors }));
      }
      if (annotatedItems.length === 0) return;
      const batches = splitIntoBatches(annotatedItems);
      const batchCredits = splitMarkAllCredits(batches.length);
      if (!await hasCredits(batchCredits.reduce((total, credits) => total + credits, 0))) return;

      setCheckingQuestionIds(new Set(annotatedItems.map(item => item.entry.pdfUrl)));
      setFullCheckErrors(prev => {
        const next = { ...prev };
        for (const item of annotatedItems) {
          delete next[item.entry.pdfUrl];
        }
        return next;
      });

      await runWithLimit(batches, 2, async batch => {
        await markInOneRequest(batch, async () => {
          const payload = await buildBulkIndividualPaperCheckImages(
            batch.map(item => ({
              question: toQuestionPayload(item.entry),
              markSchemeUrl: item.entry.msUrl!,
              annotations: item.annotations,
              questionNumber: item.questionNumber,
            })),
            { sendPaperAsText: !preferGeneratedPastpapers },
          );
          return {
            sampleQuestion: toQuestionPayload(batch[0].entry),
            questionNumbers: batch.map(item => item.questionNumber),
            payload,
          };
        }, batchCredits[batches.indexOf(batch)]);
      });
    } finally {
      setIsCheckingAll(false);
      void refreshNibrasUsage();
    }
  }, [authUser, fullMcqSelections, fullPaperAnnotationKey, fullPaperPdfUrl, isCheckingAll, paperCheckStorageKey, papers, preferGeneratedPastpapers, refreshNibrasUsage, toQuestionPayload, viewMode]);

  // Pressing "Mark All" when the paper already has marks re-checks every question, so
  // confirm first. The very first marking run starts straight away.
  const requestCheckAllPaperQuestions = useCallback(() => {
    if (isCheckingAll || papers.length === 0) return;
    if (!authUser) {
      setMarkingNotice('Sign in to mark your work with Nibras.');
      setFullCheckPanelOpen(true);
      return;
    }
    if (hasPaperMarks) {
      setConfirmRecheckAll(true);
      return;
    }
    void handleCheckAllPaperQuestions({ force: true });
  }, [authUser, handleCheckAllPaperQuestions, hasPaperMarks, isCheckingAll, papers.length]);

  const confirmRecheckAllQuestions = useCallback(() => {
    setConfirmRecheckAll(false);
    void handleCheckAllPaperQuestions({ force: true });
  }, [handleCheckAllPaperQuestions]);

  const updateFullPaperBlankPagesForKey = useCallback((key: string, delta: number) => {
    setFullPaperBlankPagesByKey(prev => {
      const current = prev[key] ?? 0;
      const nextCount = Math.max(0, current + delta);
      const next = { ...prev };
      if (nextCount === 0) {
        delete next[key];
      } else {
        next[key] = nextCount;
      }
      try {
        localStorage.setItem(FULL_PAPER_BLANK_PAGES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const updateFullPaperSideBlankPageForKey = useCallback((
    key: string,
    pageNumber: number,
    side: 'left' | 'right',
    enabled: boolean
  ) => {
    setFullPaperSideBlankPagesByKey(previous => {
      const next = { ...previous };
      const pages = { ...(next[key] ?? {}) };
      const current = pages[pageNumber] ?? { left: false, right: false };
      const updated = { ...current, [side]: enabled };
      if (!updated.left && !updated.right) {
        delete pages[pageNumber];
      } else {
        pages[pageNumber] = updated;
      }
      if (Object.keys(pages).length === 0) {
        delete next[key];
      } else {
        next[key] = pages;
      }
      try {
        localStorage.setItem(FULL_PAPER_SIDE_BLANK_PAGES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const { run: runThrottledDownload, isThrottled: isDownloadThrottled } = useDownloadThrottle();

  const updateFullPaperExtraBlankPages = useCallback(
    (delta: number) => updateFullPaperBlankPagesForKey(fullPaperStorageKey, delta),
    [fullPaperStorageKey, updateFullPaperBlankPagesForKey]
  );

  const updateFullPaperSideBlankPage = useCallback(
    (pageNumber: number, side: 'left' | 'right', enabled: boolean) =>
      updateFullPaperSideBlankPageForKey(fullPaperStorageKey, pageNumber, side, enabled),
    [fullPaperStorageKey, updateFullPaperSideBlankPageForKey]
  );

  const updateSingleBlankPagesForUrl = useCallback((docUrl: string, delta: number) => {
    if (!docUrl) return;
    setSingleBlankPagesByUrl(prev => {
      const current = prev[docUrl] ?? 0;
      const nextCount = Math.max(0, current + delta);
      const next = { ...prev };
      if (nextCount === 0) {
        delete next[docUrl];
      } else {
        next[docUrl] = nextCount;
      }
      try {
        localStorage.setItem(URL_BLANK_PAGES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const updateSingleSideBlankPageForUrl = useCallback((
    docUrl: string,
    pageNumber: number,
    side: 'left' | 'right',
    enabled: boolean
  ) => {
    if (!docUrl) return;
    setSingleSideBlankPagesByUrl(previous => {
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
        localStorage.setItem(URL_SIDE_BLANK_PAGES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  // MCQ checker states
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [isAnswerChecked, setIsAnswerChecked] = useState(false);

  // Full Paper MCQ states
  const [fullMcqChecked, setFullMcqChecked] = useState(false);

  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isSignInPromptOpen, setIsSignInPromptOpen] = useState(false);
  const [showLargeView, setShowLargeView] = useState(false);
  const [showPeriodicTablePopup, setShowPeriodicTablePopup] = useState(false);
  const [showDataSheetPopup, setShowDataSheetPopup] = useState(false);
  const [showMathFormulaSheetPopup, setShowMathFormulaSheetPopup] = useState(false);
  const [largeViewPanelHeight, setLargeViewPanelHeight] = useState(40);
  const [largeViewPanelWidth, setLargeViewPanelWidth] = useState(50);
  const [largeViewAiPanelHeight, setLargeViewAiPanelHeight] = useState(40);
  const [largeViewAiPanelWidth, setLargeViewAiPanelWidth] = useState(40);
  const [largeViewZoom, setLargeViewZoom] = useState(100);
  const [nonMcqSidebarOpen, setNonMcqSidebarOpen] = useState(true);
  const [liveMcqCheckEnabled, setLiveMcqCheckEnabled] = useState(true);
  const [explainButtonTarget, setExplainButtonTarget] = useState<HTMLDivElement | null>(null);
  const [largeViewExplainButtonTarget, setLargeViewExplainButtonTarget] = useState<HTMLDivElement | null>(null);
  const [largeViewExplanationTarget, setLargeViewExplanationTarget] = useState<HTMLDivElement | null>(null);
  const [largeViewExplanationOpen, setLargeViewExplanationOpen] = useState(false);

  useBodyScrollLock(showLargeView);

  useEffect(() => {
    return () => {
      if (fullPaperPdfUrl) URL.revokeObjectURL(fullPaperPdfUrl);
    };
  }, [fullPaperPdfUrl]);

  useEffect(() => {
    return () => {
      if (fullPaperMsUrl) URL.revokeObjectURL(fullPaperMsUrl);
    };
  }, [fullPaperMsUrl]);

  const infoCache = useMemo(() => new Map<string, any[]>(), []);

  const fetchInfoForUnit = useCallback(async (basePath: string): Promise<any[] | undefined> => {
    let info = infoCache.get(basePath);
    if (info) return info;

    try {
      const infoUrl = `${basePath}/info.json`;
      const resolvedInfoUrl = await resolveFromR2(infoUrl);
      const res = await fetch(resolvedInfoUrl || infoUrl, { headers: getAssetAuthHeaders() });
      if (res.ok) {
        const text = await res.text();
        try {
          info = JSON.parse(text);
        } catch {
          const parts = text.split(/\]\s*\n\s*\[/);
          if (parts.length > 1) {
            const combined: any[] = [];
            parts.forEach((seg, idx) => {
              let candidate = seg;
              if (idx > 0) candidate = '[' + candidate;
              if (idx < parts.length - 1) candidate = candidate + ']';
              try {
                const arr = JSON.parse(candidate);
                if (Array.isArray(arr)) combined.push(...arr);
              } catch {
              }
            });
            if (combined.length > 0) info = combined;
          }
        }
        if (info) infoCache.set(basePath, info);
      }
    } catch {
    }
    return info;
  }, [infoCache]);

  const loadPaperQuestions = useCallback(async () => {
    if (!level || !board || !subject || !unit || !paperKey) return;

    setLoading(true);
    const baseUrlPrefix = ((import.meta as any).env?.BASE_URL as string) || '/';
    const basePath = `${baseUrlPrefix}topicals/${level}/${board}/${dataSubject}/${unit}`;
    const info = await fetchInfoForUnit(basePath);

    let subjectMcqAnswers: Record<string, string> | null = null;
    const isMcqSubject = isCambridgeScienceMcqSubject(level, board, subject);
    if (isMcqSubject) {
      try {
        const mcqAnswersUrl = level === 'a-level'
          ? `${baseUrlPrefix}topicals/${level}/${board}/${dataSubject}/AS/mcq_ans.json`
          : `${baseUrlPrefix}topicals/${level}/${board}/${dataSubject}/${dataSubject}/mcq_ans.json`;

        const resolvedMcqAnswersUrl = await resolveFromR2(mcqAnswersUrl);
        const res = await fetch(resolvedMcqAnswersUrl || mcqAnswersUrl, { headers: getAssetAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') subjectMcqAnswers = data;
        }
      } catch (e) { }
    }

    if (info && Array.isArray(info)) {
      const filtered = info
        .filter((entry: any) => {
          const fileName = entry.file_name;
          const entryYear = getYearFromFileName(fileName);
          const entryMonth = getMonthFromFileName(fileName);
          const entryPaperNum = getPaperNumberFromFileName(fileName);
          const entryVariant = getVariantFromFileName(fileName);

          if (entryYear === null) return false;

          const useRawName = usesRawPaperName(level, board, dataSubject || subject);
          const entryPaperStr = entryPaperNum ? `P${entryPaperNum}${entryVariant !== null ? entryVariant : ''}` : '';
          const entryShortName = useRawName
            ? getRawPaperBaseName(fileName).replace(/\s+/g, '_')
            : `${entryMonth} ${entryYear} ${entryPaperStr}`.trim().replace(/\s+/g, '_');

          const normalizedPaperKey = decodeURIComponent(paperKey).replace(/\s+/g, '_');
          return entryShortName === normalizedPaperKey;
        })
        .map((entry: any) => {
          const fileName = entry.file_name;
          const questionNumber = fileName.match(/Q(\d+)$/i)?.[1];
          const pdfUrl = `${basePath}/${fileName}.pdf`;
          let msUrl = deriveMarkSchemeUrl(pdfUrl);
          const isMCQ = entry.MCQ === 'yes' || entry.MCQ === true;

          const entryPaperNum = getPaperNumberFromFileName(fileName);
          const mcqPaperNumbers = (level === 'igcse' || level === 'IGCSE') ? [1, 2] : [1];
          const shouldEnableMcqChecker = isMcqSubject && entryPaperNum !== null && mcqPaperNumbers.includes(entryPaperNum);
          const pKey = getPaperKeyFromFileName(fileName);
          const mcqAnswer = shouldEnableMcqChecker && subjectMcqAnswers && pKey && questionNumber
            ? subjectMcqAnswers[pKey]?.[parseInt(questionNumber, 10) - 1]
            : undefined;

          if (mcqAnswer) {
            msUrl = undefined;
          }

          return {
            fileName,
            year: getYearFromFileName(fileName),
            month: getMonthFromFileName(fileName),
            paperNumber: getPaperNumberFromFileName(fileName),
            variant: getVariantFromFileName(fileName),
            questionNumber: questionNumber ? parseInt(questionNumber, 10) : null,
            pdfUrl,
            msUrl: msUrl || undefined,
            topicMatches: Array.isArray(entry.topic_matches) ? entry.topic_matches : [],
            unit,
            isMCQ,
            mcqAnswer,
          } as PaperEntry;
        })
        .sort((a, b) => (a.questionNumber || 0) - (b.questionNumber || 0));

      setPapers(filtered);
      if (filtered.length > 0) {
        setCurrentPdf(filtered[0]);
        setQuestionIndex(0);
      }
    }
    setLoading(false);
  }, [level, board, subject, dataSubject, unit, paperKey, year, fetchInfoForUnit]);

  useEffect(() => {
    loadPaperQuestions();
  }, [loadPaperQuestions]);

  // ── Deep-link support ───────────────────────────────────────────────────────
  // A shared URL with ?q=<n> opens the individual-question view on that question.
  const appliedQuestionParam = useRef<string | null>(null);

  useEffect(() => {
    if (loading || papers.length === 0) return;
    const qParam = searchParams.get('q');
    if (!qParam || appliedQuestionParam.current === qParam) return;

    const requestedNumber = Number(qParam);
    if (!Number.isInteger(requestedNumber) || requestedNumber < 1) return;

    const matchingIndex = papers.findIndex(paper => paper.questionNumber === requestedNumber);
    const targetIndex = matchingIndex >= 0 ? matchingIndex : requestedNumber - 1;
    if (targetIndex < 0 || targetIndex >= papers.length) return;

    const targetPaper = papers[targetIndex];
    appliedQuestionParam.current = qParam;
    setViewMode('single');
    setQuestionIndex(targetIndex);
    setCurrentPdf(targetPaper);
    setQuestionJumpInput(String(targetPaper.questionNumber || targetIndex + 1));
    setSelectedOption(null);
    setIsAnswerChecked(false);
  }, [loading, papers, searchParams]);

  // Keep ?q=<n> in sync with the question currently being viewed so the link is shareable.
  useEffect(() => {
    if (loading || papers.length === 0) return;
    const qParam = searchParams.get('q');
    // Don't strip a pending ?q= that the restore effect above hasn't applied yet.
    if (viewMode === 'full' && qParam && appliedQuestionParam.current !== qParam) return;

    const desired = viewMode === 'single' && currentPdf
      ? String(currentPdf.questionNumber || questionIndex + 1)
      : null;
    if (desired === (qParam ?? null)) return;

    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (desired) next.set('q', desired);
      else next.delete('q');
      return next;
    }, { replace: true });
  }, [viewMode, currentPdf, questionIndex, loading, papers.length, searchParams, setSearchParams]);

  const startedFullPaperQKeyRef = useRef<string | null>(null);
  const startedFullPaperMsKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!paperSettingsOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (paperSettingsRef.current && !paperSettingsRef.current.contains(event.target as Node)) {
        setPaperSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [paperSettingsOpen]);

  const handleTogglePreferGenerated = useCallback(async () => {
    const nextValue = !preferGeneratedPastpapers;
    startedFullPaperQKeyRef.current = null;
    startedFullPaperMsKeyRef.current = null;
    setFullPaperPdfUrl(null);
    setFullPaperMsUrl(null);
    const { error } = await setPreferGeneratedPastpapers(nextValue);
    if (error) {
      console.error('Failed to update past paper preference:', error);
    }
  }, [preferGeneratedPastpapers, setPreferGeneratedPastpapers]);

  useEffect(() => {
    if (viewMode !== 'full' || fullPaperPdfUrl || papers.length === 0) return;
    const loadKey = `${fullPaperStorageKey}:${preferGeneratedPastpapers ? 'gen' : 'prebuilt'}`;
    if (startedFullPaperQKeyRef.current === loadKey) return;
    startedFullPaperQKeyRef.current = loadKey;

    setIsMerging(true);
    const mergeQ = async () => {
      try {
        if (!preferGeneratedPastpapers) {
          const paperBaseName = getFullPaperBaseName(papers[0]?.fileName, paperDisplayName);
          const prebuiltQBlob = await fetchFullPaperPdfBlob({
            level,
            board,
            subject: dataSubject || subject,
            unit,
            paperBaseName,
            kind: 'Q',
          });
          if (prebuiltQBlob) {
            setFullPaperAnnotationKey(`full-paper:${fullPaperStorageKey}:real`);
            setFullPaperPdfUrl(URL.createObjectURL(prebuiltQBlob));
            return;
          }
        }

        const qItems: MergeItem[] = papers.map(p => ({ id: `q${p.questionNumber}`, url: p.pdfUrl, type: 'pdf' }));
        const qBlob = await generateMergedPDF(qItems, 'Question', {
          title: paperDisplayName,
          subtitle: `${level ? level.toUpperCase() : ''} ${board ? board.charAt(0).toUpperCase() + board.slice(1) : ''} ${subject} - ${unit}`,
          level,
          board,
          subject,
          unit,
          isFullPaper: true,
        });
        setFullPaperAnnotationKey(`full-paper:${fullPaperStorageKey}:generated`);
        setFullPaperPdfUrl(URL.createObjectURL(qBlob));
      } catch (error) {
        console.error("Error generating question paper:", error);
        startedFullPaperQKeyRef.current = null;
      } finally {
        setIsMerging(false);
      }
    };
    mergeQ();
  }, [viewMode, fullPaperPdfUrl, papers, fullPaperStorageKey, preferGeneratedPastpapers]);

  const [isMergingMs, setIsMergingMs] = useState(false);

  useEffect(() => {
    if (viewMode !== 'full' || fullPaperMsUrl || papers.length === 0) return;
    const loadKey = `${fullPaperStorageKey}:${preferGeneratedPastpapers ? 'gen' : 'prebuilt'}`;
    if (startedFullPaperMsKeyRef.current === loadKey) return;
    startedFullPaperMsKeyRef.current = loadKey;

    setIsMergingMs(true);
    const mergeMs = async () => {
      try {
        if (!preferGeneratedPastpapers) {
          const paperBaseName = getFullPaperBaseName(papers[0]?.fileName, paperDisplayName);
          const prebuiltMsBlob = await fetchFullPaperPdfBlob({
            level,
            board,
            subject: dataSubject || subject,
            unit,
            paperBaseName,
            kind: 'MS',
          });
          if (prebuiltMsBlob) {
            setFullPaperMsUrl(URL.createObjectURL(prebuiltMsBlob));
            return;
          }
        }

        const msPapers = papers.filter(p => p.msUrl || p.mcqAnswer);
        if (msPapers.length > 0) {
          const msItems: MergeItem[] = msPapers.map(p => ({
            id: `q${p.questionNumber}`,
            url: p.msUrl || '',
            type: p.mcqAnswer ? 'mcqAnswer' : 'pdf',
            mcqAnswer: p.mcqAnswer
          }));
          const msBlob = await generateMergedPDF(msItems, 'Mark Scheme', {
            title: paperDisplayName,
            subtitle: `${level ? level.toUpperCase() : ''} ${board ? board.charAt(0).toUpperCase() + board.slice(1) : ''} ${subject} - ${unit} (Mark Scheme)`,
            level,
            board,
            subject,
            unit
          });
          setFullPaperMsUrl(URL.createObjectURL(msBlob));
        }
      } catch (error) {
        console.error("Error generating mark scheme:", error);
        startedFullPaperMsKeyRef.current = null;
      } finally {
        setIsMergingMs(false);
      }
    };
    mergeMs();
  }, [viewMode, fullPaperMsUrl, papers, fullPaperStorageKey, preferGeneratedPastpapers]);

  const handleQuestionClick = (entry: PaperEntry, index: number) => {
    setCurrentPdf(entry);
    setQuestionIndex(index);
    setPdfViewerOpen(true);
    setSelectedOption(null);
    setIsAnswerChecked(false);
  };

  const closePdfViewer = () => {
    setPdfViewerOpen(false);
    setCurrentPdf(null);
    setSelectedOption(null);
    setIsAnswerChecked(false);
  };

  const toggleQuestionCompleted = useCallback((pdfUrl: string) => {
    if (!pdfUrl) return;
    setCompletedQuestionPaths(toggleCompletedQuestion(pdfUrl));
  }, []);

  const toggleCurrentQuestionCompleted = useCallback(() => {
    if (currentPdf?.pdfUrl) toggleQuestionCompleted(currentPdf.pdfUrl);
  }, [currentPdf?.pdfUrl, toggleQuestionCompleted]);

  const allPaperQuestionsCompleted = useMemo(
    () => papers.length > 0 && papers.every(p => completedQuestionPaths.has(p.pdfUrl)),
    [papers, completedQuestionPaths]
  );

  const toggleAllPaperQuestionsCompleted = useCallback(() => {
    if (papers.length === 0) return;
    const paths = papers.map(p => p.pdfUrl).filter(Boolean);
    setCompletedQuestionPaths(setQuestionsCompleted(paths, !allPaperQuestionsCompleted));
  }, [papers, allPaperQuestionsCompleted]);

  const bookmarkedIdSet = useMemo(
    () => new Set(canBookmark ? bookmarkedQuestions.map(b => b.id) : []),
    [bookmarkedQuestions, canBookmark]
  );

  const isCurrentQuestionBookmarked =
    canBookmark && isQuestionBookmarked(bookmarkedQuestions, currentPdf?.pdfUrl);

  const toggleCurrentMarkScheme = useCallback(() => {
    const opening = !markSchemeOpen;
    setMarkSchemeOpen(opening);
    if (opening) setNonMcqSidebarOpen(false);
  }, [markSchemeOpen]);

  const toggleFullMarkScheme = useCallback(() => {
    if (papers.some(paper => paper.mcqAnswer)) {
      setFullCheckPanelOpen(false);
      setMcqPanelOpenFull(open => !open);
    } else {
      setMarkSchemeOpenFull(open => !open);
    }
  }, [papers]);

  const toggleFullAiTools = useCallback(() => {
    setFullCheckPanelOpen(open => {
      const next = !open;
      if (next) {
        setMcqPanelOpenFull(false);
      }
      return next;
    });
  }, []);

  const jumpToQuestion = useCallback((event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const requestedNumber = Number(questionJumpInput);
    if (!Number.isInteger(requestedNumber) || requestedNumber < 1) return;

    const matchingQuestionIndex = papers.findIndex(paper => paper.questionNumber === requestedNumber);
    const targetIndex = matchingQuestionIndex >= 0 ? matchingQuestionIndex : requestedNumber - 1;
    if (targetIndex < 0 || targetIndex >= papers.length) return;

    const targetPaper = papers[targetIndex];
    setQuestionIndex(targetIndex);
    setCurrentPdf(targetPaper);
    setSelectedOption(null);
    setIsAnswerChecked(false);
    setQuestionJumpInput(String(targetPaper.questionNumber || targetIndex + 1));
  }, [papers, questionJumpInput]);

  const goToNext = useCallback(() => {
    if (questionIndex < papers.length - 1) {
      setQuestionIndex(i => i + 1);
      setCurrentPdf(papers[questionIndex + 1]);
      setSelectedOption(null);
      setIsAnswerChecked(false);
    }
  }, [papers, questionIndex]);

  const goToPrev = useCallback(() => {
    if (questionIndex > 0) {
      setQuestionIndex(i => i - 1);
      setCurrentPdf(papers[questionIndex - 1]);
      setSelectedOption(null);
      setIsAnswerChecked(false);
    }
  }, [papers, questionIndex]);

  useEffect(() => {
    setQuestionJumpInput(String(currentPdf?.questionNumber || questionIndex + 1));
  }, [currentPdf?.questionNumber, questionIndex]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      ) {
        return;
      }

      if (matchesShortcut(event, shortcutPreferences.toggleMarkScheme) && viewMode === 'single' && currentPdf?.msUrl) {
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleCurrentMarkScheme();
      } else if (
        showLargeView &&
        viewMode === 'single' &&
        currentPdf &&
        !currentPdf.mcqAnswer &&
        matchesShortcut(event, shortcutPreferences.toggleNonMcqSidebar)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setNonMcqSidebarOpen(open => !open);
      } else if (matchesShortcut(event, shortcutPreferences.toggleMarkScheme) && viewMode === 'full' && papers.some(paper => paper.msUrl || paper.mcqAnswer)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleFullMarkScheme();
      } else if (matchesShortcut(event, shortcutPreferences.markComplete) && viewMode === 'single' && currentPdf) {
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleCurrentQuestionCompleted();
      } else if (viewMode === 'single' && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        event.preventDefault();
        event.stopImmediatePropagation();

        if (event.key === 'ArrowRight') goToNext();
        else goToPrev();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [viewMode, currentPdf, papers, goToNext, goToPrev, toggleCurrentMarkScheme, toggleFullMarkScheme, toggleCurrentQuestionCompleted, showLargeView, shortcutPreferences]);

  // Reconstruct display name from loaded papers
  const firstPaper = papers[0];
  const paperDisplayName = firstPaper
    ? usesRawPaperName(level, board, dataSubject || subject)
      ? getRawPaperBaseName(firstPaper.fileName)
      : `${firstPaper.month} ${firstPaper.year} ${firstPaper.paperNumber ? `P${firstPaper.paperNumber}${firstPaper.variant !== null ? firstPaper.variant : ''}` : ''}`.trim()
    : paperKey.replace(/_/g, ' ');

  const subjectCode = useMemo(() => {
    if (!level || !board || !subject) return undefined;
    return (
      getSubjectQualificationCode(level, board, subject) ||
      `${level.toUpperCase()} · ${subject}`
    );
  }, [level, board, subject]);

  const toggleCurrentQuestionBookmark = useCallback(() => {
    if (!canBookmark) {
      setIsSignInPromptOpen(true);
      return;
    }
    if (!currentPdf?.pdfUrl) return;
    const qNum = currentPdf.questionNumber || questionIndex + 1;
    const routeUrl = `${location.pathname}?q=${qNum}`;
    setBookmarkedQuestions(
      toggleQuestionBookmark({
        id: currentPdf.pdfUrl,
        title: `${paperDisplayName} Q${qNum}`,
        source: 'pastpaper',
        routeUrl,
        unit: currentPdf.unit,
        subjectCode,
        questionContent: currentPdf.pdfUrl,
        questionContentType: 'pdf',
        markScheme: currentPdf.msUrl,
        markSchemeType: currentPdf.msUrl ? 'pdf' : undefined,
        mcqAnswer: currentPdf.mcqAnswer,
      })
    );
  }, [currentPdf, questionIndex, location.pathname, paperDisplayName, subjectCode, canBookmark]);
  const examTiming = getExamTiming(
    level || '',
    board || '',
    subject || '',
    unit || '',
    firstPaper?.paperNumber ?? null,
    firstPaper?.variant ?? null,
  );
  const examTimerStorageKey = examTiming
    ? `past_paper_exam_timer_v1_${encodeURIComponent([level, board, subject, paperKey, unit, examTiming.componentCode].join('|'))}`
    : null;

  const [examTimerOpen, setExamTimerOpen] = useState(false);
  const [examTimerRunning, setExamTimerRunning] = useState(false);
  const toggleExamTimerPanel = useCallback(() => setExamTimerOpen(open => !open), []);
  const handleExamTimerRunningChange = useCallback((running: boolean) => setExamTimerRunning(running), []);

  // Handed to the annotation pill so its timer button opens the preset exam
  // countdown in a floating panel.
  const sharedPillTimer = useMemo<SharedPillTimer | null>(
    () => (examTiming && examTimerStorageKey
      ? { open: examTimerOpen, running: examTimerRunning, onToggle: toggleExamTimerPanel }
      : null),
    [examTiming, examTimerStorageKey, examTimerOpen, examTimerRunning, toggleExamTimerPanel]
  );

  const renderExamTimerPanel = () => {
    if (!examTiming || !examTimerStorageKey || !examTimerOpen) return null;

    return createPortal(
      <ExamCountdownTimer
        key={`${examTimerStorageKey}_${examTiming.durationSeconds}`}
        durationSeconds={examTiming.durationSeconds}
        storageKey={examTimerStorageKey}
        onClose={() => setExamTimerOpen(false)}
        onRunningChange={handleExamTimerRunningChange}
      />,
      document.body
    );
  };

  const renderPeriodicTableButton = (largeView = false) => showPeriodicTable && (
    <button
      type="button"
      onClick={() => setShowPeriodicTablePopup(true)}
      aria-haspopup="dialog"
      title="Open the periodic table"
      className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors ${largeView
        ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
        : 'border-emerald-200 bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:border-emerald-500/30 dark:bg-emerald-900/30 dark:text-emerald-400 dark:hover:bg-emerald-900/50'
        }`}
    >
      <Table className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">Periodic Table</span>
      <span className="sm:hidden">PT</span>
    </button>
  );

  const renderDataSheetButton = (largeView = false) => dataSheetInfo && (
    <button
      type="button"
      onClick={() => setShowDataSheetPopup(true)}
      aria-haspopup="dialog"
      title={dataSheetInfo.tooltip}
      className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors ${largeView
        ? 'border-sky-500/30 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
        : 'border-sky-200 bg-sky-100 text-sky-700 hover:bg-sky-200 dark:border-sky-500/30 dark:bg-sky-900/30 dark:text-sky-400 dark:hover:bg-sky-900/50'
        }`}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{dataSheetInfo.buttonLabel}</span>
      <span className="sm:hidden">{dataSheetInfo.shortLabel}</span>
    </button>
  );

  const renderMathFormulaSheetButton = (largeView = false) => mathFormulaSheetUrl && (
    <button
      type="button"
      onClick={() => setShowMathFormulaSheetPopup(true)}
      aria-haspopup="dialog"
      title={isIalMathSubject ? 'Open the math formula booklet' : 'Open the math formula sheet'}
      className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors ${largeView
        ? 'border-violet-500/30 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25'
        : 'border-violet-200 bg-violet-100 text-violet-700 hover:bg-violet-200 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-400 dark:hover:bg-violet-900/50'
        }`}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{isIalMathSubject ? 'Formula Booklet' : 'Formula Sheet'}</span>
      <span className="sm:hidden">{isIalMathSubject ? 'FB' : 'FS'}</span>
    </button>
  );

  const hasFullMarkScheme = papers.some(p => p.msUrl || p.mcqAnswer);
  const shouldPrependSectionB = useMemo(() => (
    viewMode === 'single' &&
    Boolean(currentPdf) &&
    shouldPrependCambridgeChemSectionB({
      level,
      board,
      subject,
      fileNameOrUrl: currentPdf?.fileName || currentPdf?.pdfUrl,
      year: currentPdf?.year,
      paperNumber: currentPdf?.paperNumber,
      questionNumber: currentPdf?.questionNumber,
      fullPaperOnly: false,
    })
  ), [viewMode, currentPdf, level, board, subject]);
  const isCurrentQuestionCompleted = Boolean(currentPdf && completedQuestionPaths.has(currentPdf.pdfUrl));
  const singlePaperViewerUrl = currentPdf && markSchemeOpen && currentPdf.msUrl
    ? currentPdf.msUrl
    : currentPdf?.pdfUrl || '';
  const fullPaperViewerUrl = markSchemeOpenFull && fullPaperMsUrl
    ? fullPaperMsUrl
    : fullPaperPdfUrl || '';

  if (!level || !board || !subject) {
    return (
      <motion.div variants={containerVariants} initial="hidden" animate="visible" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <p>Invalid paper link.</p>
      </motion.div>
    );
  }

  const backUrl = `/pastpapers/${level}/${board}/${subject}`;
  const effectiveSubject = dataSubject || subject || '';
  const levelLabel = level === 'a-level' ? 'A Level' : (level || '').toUpperCase();
  const boardLabel = board === 'cambridge' ? 'Cambridge (CAIE / CIE)' : 'Pearson Edexcel';
  const boardShort = board === 'cambridge' ? 'CAIE' : 'Edexcel';
  const unitLabel = unit && unit.toLowerCase() !== effectiveSubject.toLowerCase() ? ` ${unit}` : '';
  const paperCodeInfo = getPaperCodes({
    level: level || '',
    board: board || '',
    subject: effectiveSubject,
    unit: unit || '',
    year: year || '',
    paperKey: paperDisplayName || paperKey || '',
    hasQP: true,
    hasMS: true,
  });
  const seoCodeSuffix = paperCodeInfo.syllabusCode ? ` (${paperCodeInfo.syllabusCode})` : '';
  const seoCodesText = paperCodeInfo.paperCodes.length > 0 ? ` Paper codes: ${paperCodeInfo.paperCodes.join(', ')}.` : '';
  const seoTitle = `${effectiveSubject}${unitLabel} ${paperDisplayName}${seoCodeSuffix} Question Paper & Mark Scheme | ${levelLabel} ${boardShort} | Learnmates`;
  const seoDescription = `Solve and annotate ${boardLabel} ${levelLabel} ${effectiveSubject}${unitLabel} ${paperDisplayName} (Question Paper & Mark Scheme) online for free.${seoCodesText} Includes PDF viewer, drawing tools, and Nibras AI help.`;
  const seoKeywords = [
    'Learnmates',
    levelLabel,
    board === 'cambridge' ? 'Cambridge, CAIE, CIE, Cambridge International' : 'Edexcel, Pearson Edexcel, IAL',
    effectiveSubject,
    subject !== effectiveSubject ? subject : null,
    paperCodeInfo.syllabusCode,
    unitLabel.trim() || null,
    paperDisplayName,
    year,
    ...paperCodeInfo.paperCodes,
    'past paper',
    'pastpapers',
    'question paper',
    'mark scheme',
    'PDF',
    'free',
  ]
    .filter(Boolean)
    .join(', ');
  const canonicalPaperKey = paperDisplayName || (paperKey ? decodeURIComponent(paperKey).replace(/_/g, ' ') : '');
  const seoPath = `/pastpapers/${[level, board, subject, year, canonicalPaperKey, unit]
    .filter((seg): seg is string => Boolean(seg))
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;

  return (
    <motion.div initial="hidden" animate="visible" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <Seo
        title={seoTitle}
        description={seoDescription}
        keywords={seoKeywords}
        path={seoPath}
      />

      <div className={showLargeView ? 'hidden' : undefined}>
      <div className="mb-6">
        <button
          onClick={() => navigate(backUrl, { state: location.state })}
          className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Papers
        </button>
      </div>

      <motion.div className="mb-8">

        <div className="flex items-start justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">{paperDisplayName}</h1>
            <p className="text-gray-600 dark:text-gray-400 mt-1">{papers.length} questions</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {markableCount > 0 && (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={requestCheckAllPaperQuestions}
                  disabled={isCheckingAll}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 shadow-sm"
                  title={`${markAllLabel}: ${markableCount} questions in this paper (${MARK_ALL_CREDITS} credits)`}
                >
                  <Check className="h-4 w-4" />
                  <span>{isCheckingAll ? 'Marking All…' : `${markAllLabel} (${markableCount}) · ${MARK_ALL_CREDITS} credits`}</span>
                </button>
                {totalPaperMark && (
                  <span className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${totalPaperMark.badgeClass}`}>
                    Total: {totalPaperMark.text}
                  </span>
                )}
              </div>
            )}
            <div className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-lg border border-gray-200 dark:border-gray-700">
              <button
                onClick={() => setViewMode('full')}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${viewMode === 'full'
                  ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                  }`}
              >
                Full Paper
              </button>
              <button
                onClick={() => setViewMode('single')}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${viewMode === 'single'
                  ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                  }`}
              >
                Individual Question
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {loading ? (
        <div className="text-center py-12">
          <div className="inline-block w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
          <p className="mt-4 text-gray-600 dark:text-gray-400">Loading questions...</p>
        </div>
      ) : papers.length === 0 ? (
        <div className="text-center py-12 text-gray-500">
          <p>No questions found for this paper.</p>
        </div>
      ) : viewMode === 'single' && currentPdf ? (
        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-lg flex flex-col w-full border border-gray-200 dark:border-gray-700 relative">
          <div className="sticky top-0 z-10 p-3 sm:p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="justify-self-start">
              <button
                onClick={goToPrev}
                disabled={questionIndex === 0}
                className="px-3 sm:px-4 py-2 text-base text-gray-700 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-lg bg-gray-100 dark:bg-gray-900 hover:bg-gray-200 dark:hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="hidden sm:inline">Previous</span>
                <span className="sm:hidden">Prev</span>
              </button>
            </div>
            <div className="justify-self-center">
              <QuestionNumberJump
                value={questionJumpInput}
                total={papers.length}
                onChange={setQuestionJumpInput}
                onSubmit={jumpToQuestion}
                bookmarked={isCurrentQuestionBookmarked}
                onToggleBookmark={toggleCurrentQuestionBookmark}
              />
            </div>
            <div className="flex items-center justify-self-end gap-2">
              <button
                onClick={goToNext}
                disabled={questionIndex === papers.length - 1}
                className="px-3 sm:px-6 py-2 text-base bg-gray-700 dark:bg-gray-600 text-white rounded-lg hover:bg-gray-600 dark:hover:bg-gray-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 bg-gray-50 dark:bg-gray-900">
            <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">
                  Question {currentPdf.questionNumber || '?'}
                </h3>
                <button
                  type="button"
                  onClick={toggleCurrentQuestionCompleted}
                  aria-pressed={isCurrentQuestionCompleted}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.markComplete)}
                  aria-label={isCurrentQuestionCompleted ? 'Mark question incomplete' : 'Mark question complete'}
                  title={`${isCurrentQuestionCompleted ? 'Mark incomplete' : 'Mark complete'} (${formatShortcut(shortcutPreferences.markComplete)})`}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                    isCurrentQuestionCompleted
                      ? 'border-blue-200 bg-blue-100 text-blue-700 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-300'
                      : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                  }`}
                >
                  <span className={`flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                    isCurrentQuestionCompleted
                      ? 'border-blue-500 bg-blue-500 text-white'
                      : 'border-gray-400 dark:border-gray-500'
                  }`}>
                    {isCurrentQuestionCompleted && <Check className="h-3 w-3" />}
                  </span>
                  Complete
                  <ShortcutKey className="ml-0.5">{formatShortcut(shortcutPreferences.markComplete)}</ShortcutKey>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {currentPdf.msUrl && (
                  <button
                    onClick={toggleCurrentMarkScheme}
                    aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                    title={`${markSchemeOpen ? 'Hide' : 'Show'} Mark Scheme (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                    className={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors border ${markSchemeOpen
                      ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                  >
                    <span className="hidden sm:inline">{markSchemeOpen ? 'Hide Mark Scheme' : 'Show Mark Scheme'}</span>
                    <span className="sm:hidden">MS</span> <ShortcutKey className="ml-1">{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <div ref={setExplainButtonTarget} className="contents" />
                  {renderPeriodicTableButton()}
                  {renderDataSheetButton()}
                  {renderMathFormulaSheetButton()}
                </div>
                <button
                  type="button"
                  onClick={() => setIsReportModalOpen(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50"
                  title="Report this question"
                >
                  <Flag className="w-4 h-4" />
                  <span className="hidden sm:inline">Report</span>
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-4 w-full @container">
              <div className="w-full relative rounded-xl overflow-hidden bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 flex flex-col min-h-0" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
                {!showLargeView ? (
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
                        key={singlePaperViewerUrl}
                        mode="inline"
                        surface="light"
                        pdfUrl={singlePaperViewerUrl}
                        type="pdf"
                        prependCambridgeChemSectionB={shouldPrependSectionB && !markSchemeOpen}
                        extraBlankPages={singleBlankPagesByUrl[singlePaperViewerUrl] ?? 0}
                        sideBlankPages={singleSideBlankPagesByUrl[singlePaperViewerUrl] ?? {}}
                        onSideBlankPageChange={(pageNumber, side, enabled) =>
                          updateSingleSideBlankPageForUrl(singlePaperViewerUrl, pageNumber, side, enabled)
                        }
                        onAddBlankPage={() => updateSingleBlankPagesForUrl(singlePaperViewerUrl, 1)}
                        onRemoveLastBlankPage={() => updateSingleBlankPagesForUrl(singlePaperViewerUrl, -1)}
                        savedAnnotation={markSchemeOpen && currentPdf.msUrl
                          ? msAnnotations[currentPdf.msUrl]
                          : annotations[currentPdf.pdfUrl]}
                        onSaveAnnotation={(data) => {
                          if (markSchemeOpen && currentPdf.msUrl) {
                            setMsAnnotations(prev => ({ ...prev, [currentPdf.msUrl!]: data }));
                          } else {
                            setAnnotations(prev => ({ ...prev, [currentPdf.pdfUrl]: data }));
                          }
                        }}
                      />
                    </SharedPillProvider>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500 dark:text-gray-400 p-8 text-center min-h-[50vh]">
                    <Maximize2 className="w-12 h-12 mb-4 opacity-50" />
                    <p className="text-lg font-medium">Viewing in expanded mode</p>
                    <p className="text-sm opacity-80 mt-1">Inline view is suspended to conserve memory.</p>
                  </div>
                )}
              </div>

              {currentPdf.mcqAnswer && (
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
                          const isSelected = selectedOption === option;
                          const showAnswers = liveMcqCheckEnabled && selectedOption !== null;
                          return (
                            <McqOptionButton
                              key={option}
                              option={option}
                              answer={currentPdf.mcqAnswer}
                              selected={isSelected}
                              showAnswer={showAnswers}
                              surface="themed"
                              className="flex-1 aspect-square min-w-[56px] max-w-[120px] text-lg"
                              onClick={() => setSelectedOption(option)}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <TopicalQuiz
                explanationOnly
                isPastPaper
                quizId={`paper_${fullPaperStorageKey}`}
                onCheckAll={requestCheckAllPaperQuestions}
                hasPaperMarks={hasPaperMarks}
                isCheckingAll={isCheckingAll}
                checkResultsVersion={checkResultsVersion}
                largeViewActive={showLargeView}
                title={`${paperDisplayName} Question ${currentPdf.questionNumber || questionIndex + 1}`}
                questions={[{
                  id: currentPdf.pdfUrl,
                  title: currentPdf.fileName,
                  questionContent: currentPdf.pdfUrl,
                  questionContentType: 'pdf',
                  markScheme: currentPdf.msUrl,
                  markSchemeType: currentPdf.msUrl ? 'pdf' : undefined,
                  topicMatches: currentPdf.topicMatches,
                  unit: currentPdf.unit,
                  isMcq: Boolean(currentPdf.mcqAnswer),
                  mcqAnswer: currentPdf.mcqAnswer,
                } satisfies Question]}
                explainButtonTarget={explainButtonTarget}
                largeViewExplainButtonTarget={largeViewExplainButtonTarget}
                largeViewExplanationTarget={largeViewExplanationTarget}
                onLargeViewExplanationOpenChange={setLargeViewExplanationOpen}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-900 rounded-xl shadow-lg flex flex-col w-full border border-gray-200 dark:border-gray-700 relative">
          <div className="sticky top-0 z-[70] p-3 sm:p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 flex flex-wrap justify-between items-center gap-2">
            <div className="text-sm font-medium text-gray-600 dark:text-gray-400">

              Full Paper Viewer
            </div>
            <div className="flex gap-2 items-center flex-wrap">
              <button
                type="button"
                onClick={toggleAllPaperQuestionsCompleted}
                aria-pressed={allPaperQuestionsCompleted}
                title={allPaperQuestionsCompleted ? 'Unmark all questions in this paper' : 'Mark all questions in this paper complete'}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                  allPaperQuestionsCompleted
                    ? 'border-blue-200 bg-blue-100 text-blue-700 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-300'
                    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                    allPaperQuestionsCompleted
                      ? 'border-blue-500 bg-blue-500 text-white'
                      : 'border-gray-400 dark:border-gray-500'
                  }`}
                >
                  {allPaperQuestionsCompleted && <Check className="h-3 w-3" />}
                </span>
                <span>{allPaperQuestionsCompleted ? 'Paper Complete' : 'Complete Paper'}</span>
              </button>
              {papers.length > 0 && (
                <button
                  type="button"
                  onClick={toggleFullAiTools}
                  aria-pressed={fullCheckPanelOpen}
                  title={fullCheckPanelOpen ? 'Close Nibras' : 'Mark, explain, and get answers'}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors border ${
                    fullCheckPanelOpen
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Ask Nibras</span>
                </button>
              )}
              {(fullPaperPdfUrl || fullPaperMsUrl) && (
                <details className="group relative">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 [&::-webkit-details-marker]:hidden">
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export</span>
                    <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="absolute right-0 top-full z-[80] mt-2 min-w-56 rounded-lg border border-gray-200 bg-white p-1 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                    {fullPaperPdfUrl && (
                      <button
                        type="button"
                        onClick={async event => {
                          event.currentTarget.closest('details')?.removeAttribute('open');
                          await runThrottledDownload(`paper:${paperKey}:questions`, async () => {
                            const filename = `${unit ? `${unit} ` : ''}${paperDisplayName} - Questions.pdf`;
                            await commitDownloadAward({
                              resourceId: `${paperKey}_questions`,
                              resourceName: filename,
                              resourceType: 'paper',
                            });
                            await logDownload({
                              action: 'past_paper_download',
                              url: formatPaperOrTopicalUrl(board || '', level || '', subject || '', filename),
                            });
                            const a = document.createElement('a');
                            a.href = fullPaperPdfUrl;
                            a.download = filename;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                          });
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-blue-600 transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-blue-400 dark:hover:bg-gray-700"
                        title="Download all question papers as merged PDF"
                        disabled={isMerging || isDownloadThrottled(`paper:${paperKey}:questions`)}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>Download Question Paper</span>
                      </button>
                    )}
                    {fullPaperMsUrl && (
                      <button
                        type="button"
                        onClick={async event => {
                          event.currentTarget.closest('details')?.removeAttribute('open');
                          await runThrottledDownload(`paper:${paperKey}:markschemes`, async () => {
                            const filename = `${unit ? `${unit} ` : ''}${paperDisplayName} - Mark Scheme.pdf`;
                            await commitDownloadAward({
                              resourceId: `${paperKey}_markschemes`,
                              resourceName: filename,
                              resourceType: 'paper',
                            });
                            await logDownload({
                              action: 'past_paper_download',
                              url: formatPaperOrTopicalUrl(board || '', level || '', subject || '', filename),
                            });
                            const a = document.createElement('a');
                            a.href = fullPaperMsUrl;
                            a.download = filename;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                          });
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-orange-600 transition-colors hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-orange-400 dark:hover:bg-gray-700"
                        title="Download all mark schemes as merged PDF"
                        disabled={isMergingMs || isDownloadThrottled(`paper:${paperKey}:markschemes`)}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>Download Mark Scheme</span>
                      </button>
                    )}
                  </div>
                </details>
              )}
              {hasFullMarkScheme && (
                <button
                  onClick={toggleFullMarkScheme}
                  disabled={isMerging || isMergingMs}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                  title={`${papers.some(p => p.mcqAnswer) ? (mcqPanelOpenFull ? 'Hide' : 'Show') + ' MCQ Checker' : (markSchemeOpenFull ? 'Hide' : 'Show') + ' Mark Schemes'} (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                  className={`flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors border ${(papers.some(p => p.mcqAnswer) ? mcqPanelOpenFull : markSchemeOpenFull)
                    ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                    : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                    }`}
                >
                  {isMergingMs ? (
                    <div className="w-3 h-3 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                  ) : null}
                  {papers.some(p => p.mcqAnswer) ? (
                    <>
                      <span className="hidden sm:inline">{mcqPanelOpenFull ? 'Hide' : 'Show'} MCQ Checker</span>
                      <span className="sm:hidden">MCQ</span>
                    </>
                  ) : (
                    <>
                      <span className="hidden sm:inline">{markSchemeOpenFull ? 'Hide' : 'Show'} Mark Schemes</span>
                      <span className="sm:hidden">MS</span>
                    </>
                  )}
                  <ShortcutKey>{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                </button>
              )}
              <div ref={paperSettingsRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPaperSettingsOpen(open => !open)}
                  aria-expanded={paperSettingsOpen}
                  aria-haspopup="true"
                  aria-label="Full paper settings"
                  title="Full paper settings"
                  className="inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white p-1.5 text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Settings className="h-4 w-4" aria-hidden="true" />
                </button>
                {paperSettingsOpen && (
                  <div className="absolute right-0 top-full z-[80] mt-2 w-max max-w-[calc(100vw-1rem)] rounded-xl border border-gray-200 bg-white p-3 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <p className="shrink-0 text-sm font-medium text-gray-900 dark:text-gray-100">
                            Prefer generated paper
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={preferGeneratedPastpapers}
                        aria-label="Prefer generated paper"
                        onClick={handleTogglePreferGenerated}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-400 ${
                          preferGeneratedPastpapers
                            ? 'bg-blue-600'
                            : 'bg-slate-200 dark:bg-slate-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                            preferGeneratedPastpapers ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <span className="group relative inline-flex shrink-0">
                        <button
                          type="button"
                          aria-label="Why is generated paper recommended?"
                          aria-describedby="generated-paper-recommendation-tooltip"
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-gray-300 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span
                          id="generated-paper-recommendation-tooltip"
                          role="tooltip"
                          className="invisible absolute right-0 top-full z-10 mt-2 w-64 max-w-[calc(100vw-2rem)] whitespace-normal rounded-lg bg-gray-900 px-3 py-2 text-xs leading-relaxed text-white opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
                        >
                          Recommended by Learnmates. Generating from individual questions first can reduce unnecessary pages and keep the paper shorter.
                        </span>
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-4 bg-gray-50 dark:bg-gray-900">
            {isMerging ? (
              <div className="flex flex-col items-center justify-center py-20">
                <div className="w-12 h-12 border-4 border-blue-300 border-t-blue-600 rounded-full animate-spin mb-4" />
                <p className="text-gray-600 dark:text-gray-400 font-medium">Generating full paper...</p>
                <p className="text-sm text-gray-500 mt-2">Merging {papers.length} questions together</p>
              </div>
            ) : fullPaperPdfUrl ? (
              <div className="flex flex-col lg:flex-row gap-2 sm:gap-4 relative min-w-0 @container">
                <div className="flex-1 flex flex-col relative min-w-0 min-h-0 h-[45vh] lg:h-auto">
                  <div className="w-full min-w-0 relative rounded-xl overflow-hidden bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 flex flex-col flex-1 min-h-0" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
                    {!showLargeView ? (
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
                            key={fullPaperViewerUrl}
                            mode="inline"
                            surface="light"
                            pageBorder
                            pdfUrl={fullPaperViewerUrl}
                            annotationKey={fullPaperViewerUrl === fullPaperPdfUrl ? fullPaperAnnotationKey : undefined}
                            type="pdf"
                            extraBlankPages={fullPaperBlankPagesByKey[activeFullPaperBlankKey] ?? 0}
                            sideBlankPages={fullPaperSideBlankPagesByKey[activeFullPaperBlankKey] ?? {}}
                            onSideBlankPageChange={(pageNumber, side, enabled) =>
                              updateFullPaperSideBlankPageForKey(activeFullPaperBlankKey, pageNumber, side, enabled)
                            }
                            onAddBlankPage={() => updateFullPaperBlankPagesForKey(activeFullPaperBlankKey, 1)}
                            onRemoveLastBlankPage={() => updateFullPaperBlankPagesForKey(activeFullPaperBlankKey, -1)}
                            savedAnnotation={markSchemeOpenFull && fullPaperMsUrl
                              ? msAnnotations[fullPaperMsUrl]
                              : annotations[fullPaperPdfUrl]}
                            onSaveAnnotation={(data) => {
                              if (markSchemeOpenFull && fullPaperMsUrl) {
                                setMsAnnotations(prev => ({ ...prev, [fullPaperMsUrl]: data }));
                              } else {
                                setAnnotations(prev => ({ ...prev, [fullPaperPdfUrl]: data }));
                              }
                            }}
                          />
                        </SharedPillProvider>
                      </>
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500 dark:text-gray-400 p-8 text-center min-h-[50vh]">
                        <Maximize2 className="w-12 h-12 mb-4 opacity-50" />
                        <p className="text-lg font-medium">Viewing in expanded mode</p>
                        <p className="text-sm opacity-80 mt-1">Inline view is suspended to conserve memory.</p>
                      </div>
                    )}
                  </div>
                </div>
                {papers.some(p => p.mcqAnswer) && mcqPanelOpenFull && (
                  <div className="w-full lg:w-72 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-xl lg:shadow-none flex flex-col shrink-0 min-h-0 overflow-hidden h-[35vh] lg:h-auto" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
                    <div className="p-2 sm:p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 rounded-t-xl shrink-0">
                      <McqCheckerHeader
                        title="MCQ Answer Sheet"
                        subtitle={null}
                        surface="themed"
                        enabled={liveMcqCheckEnabled}
                        onToggle={() => setLiveMcqCheckEnabled(prev => !prev)}
                      />
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 sm:p-4 flex flex-col gap-2 sm:gap-3">
                      {papers.filter(p => p.mcqAnswer).map((p) => {
                        const qNum = p.questionNumber || 0;
                        const selected = fullMcqSelections[qNum];
                        return (
                          <div key={qNum} className="flex items-center gap-1.5 sm:gap-3">
                            <span className="font-semibold text-gray-700 dark:text-gray-300 w-5 sm:w-6 text-right shrink-0 text-xs sm:text-sm">{qNum}.</span>
                            <div className="grid grid-cols-4 gap-1 sm:gap-2 flex-1">
                              {['A', 'B', 'C', 'D'].map(opt => {
                                const isSelected = selected === opt;
                                const showAnswers = liveMcqCheckEnabled && selected !== undefined;
                                return (
                                  <McqOptionButton
                                    key={opt}
                                    option={opt}
                                    answer={p.mcqAnswer}
                                    selected={isSelected}
                                    showAnswer={showAnswers}
                                    surface="themed"
                                    className="aspect-square w-full min-w-0 h-7 sm:h-10 shrink-0 text-xs sm:text-sm"
                                    onClick={() => setFullMcqSelections(prev => ({ ...prev, [qNum]: opt }))}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {fullCheckPanelOpen && (
                  <div className="w-full lg:w-96 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-xl lg:shadow-none flex flex-col shrink-0 min-h-0 overflow-hidden h-[40vh] lg:h-auto" style={{ maxHeight: 'min(calc(100cqw * 4 / 3), 85vh)' }}>
                    <FullPaperCheckPanel
                      questions={papers.map(p => ({
                        id: p.pdfUrl,
                        questionNumber: p.questionNumber,
                        isMcq: Boolean(p.mcqAnswer),
                        hasMarkScheme: Boolean(p.msUrl),
                      }))}
                      canCheck={markableCount > 0}
                      notice={markingNotice}
                      usageIndicator={authUser ? (
                        <NibrasUsageIndicator
                          usage={nibrasUsage.usage}
                          loading={nibrasUsage.loading}
                          error={nibrasUsage.error}
                          onRetry={() => void refreshNibrasUsage()}
                          compact
                        />
                      ) : null}
                      results={fullCheckResults}
                      errors={fullCheckErrors}
                      checkingIds={checkingQuestionIds}
                      isCheckingAll={isCheckingAll}
                      onCheckAll={requestCheckAllPaperQuestions}
                      explanations={fullExplanations}
                      explanationErrors={fullExplanationErrors}
                      explainingId={explainingPaperQuestionId}
                      onExplainOne={(_id, idx) => {
                        const entry = papers[idx];
                        if (entry) void explainSinglePaperQuestion(entry);
                      }}
                      onClose={() => setFullCheckPanelOpen(false)}
                      surface="light"
                    />
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
      </div>

      {showLargeView && createPortal(
        <div className="fixed inset-0 z-[100] h-[100dvh] overflow-hidden overscroll-none bg-[#0d1520] flex flex-col">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center px-4 py-3 bg-[#0a1628] border-b border-[#1a2d47] shadow-sm shrink-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 sm:gap-4">
              <button
                onClick={() => setShowLargeView(false)}
                className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
              <h2 className="text-base sm:text-lg font-semibold text-gray-100 hidden sm:block truncate max-w-[200px] md:max-w-xs">
                {paperDisplayName} {viewMode === 'single' && currentPdf ? `- Question ${currentPdf.questionNumber || questionIndex + 1}` : ''}
              </h2>
            </div>

            {viewMode === 'single' && (
              <div className="col-span-2 row-start-2 justify-self-center sm:col-span-1 sm:col-start-2 sm:row-start-1">
                <QuestionNumberJump
                  value={questionJumpInput}
                  total={papers.length}
                  onChange={setQuestionJumpInput}
                  onSubmit={jumpToQuestion}
                  bookmarked={isCurrentQuestionBookmarked}
                  onToggleBookmark={toggleCurrentQuestionBookmark}
                />
              </div>
            )}

            <div className="col-start-2 row-start-1 ml-auto flex flex-wrap items-center justify-end gap-2 sm:col-start-3 sm:row-start-1 sm:gap-4">
              {markableCount > 0 && (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={requestCheckAllPaperQuestions}
                    disabled={isCheckingAll}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    title={`${markAllLabel}: ${markableCount} questions in this paper (${MARK_ALL_CREDITS} credits)`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{isCheckingAll ? 'Marking…' : `${markAllLabel} · ${MARK_ALL_CREDITS} credits`}</span>
                  </button>
                  {totalPaperMark && (
                    <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${totalPaperMark.badgeClass}`}>
                      Total: {totalPaperMark.text}
                    </span>
                  )}
                </div>
              )}
              {renderPeriodicTableButton(true)}
              {renderDataSheetButton(true)}
              {renderMathFormulaSheetButton(true)}
              {viewMode === 'single' && currentPdf?.msUrl && !currentPdf?.mcqAnswer && (
                <button
                  type="button"
                  onClick={toggleCurrentMarkScheme}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                  title={`${markSchemeOpen ? 'Hide' : 'Show'} Mark Scheme (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border ${markSchemeOpen
                    ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                    : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                    }`}
                >
                  <span className="hidden sm:inline">{markSchemeOpen ? 'Hide Mark Scheme' : 'Show Mark Scheme'}</span>
                  <span className="sm:hidden">MS</span> <ShortcutKey className="ml-1">{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                </button>
              )}
              {viewMode === 'full' && hasFullMarkScheme && (
                <button
                  type="button"
                  onClick={toggleFullMarkScheme}
                  aria-keyshortcuts={getAriaShortcut(shortcutPreferences.toggleMarkScheme)}
                  title={`${papers.some(p => p.mcqAnswer) ? (mcqPanelOpenFull ? 'Hide' : 'Show') + ' MCQ Checker' : (markSchemeOpenFull ? 'Hide' : 'Show') + ' Mark Scheme'} (${formatShortcut(shortcutPreferences.toggleMarkScheme)})`}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border ${(papers.some(p => p.mcqAnswer) ? mcqPanelOpenFull : markSchemeOpenFull)
                    ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                    : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                    }`}
                >
                  {papers.some(p => p.mcqAnswer) ? (
                    <>
                      <span className="hidden sm:inline">{mcqPanelOpenFull ? 'Hide' : 'Show'} MCQ Checker</span>
                      <span className="sm:hidden">MCQ</span>
                    </>
                  ) : (
                    <>
                      <span className="hidden sm:inline">{markSchemeOpenFull ? 'Hide' : 'Show'} Mark Scheme</span>
                      <span className="sm:hidden">MS</span>
                    </>
                  )}
                  <ShortcutKey className="ml-1">{formatShortcut(shortcutPreferences.toggleMarkScheme)}</ShortcutKey>
                </button>
              )}
              {viewMode === 'full' && papers.length > 0 && (
                <button
                  type="button"
                  onClick={toggleFullAiTools}
                  aria-pressed={fullCheckPanelOpen}
                  title={fullCheckPanelOpen ? 'Close Nibras' : 'Mark, explain, and get answers'}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors border ${
                    fullCheckPanelOpen
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-gray-800/80 text-gray-200 border-gray-700 hover:bg-gray-700'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Ask Nibras</span>
                </button>
              )}
              {viewMode === 'full' && (
                <button
                  type="button"
                  onClick={toggleAllPaperQuestionsCompleted}
                  aria-pressed={allPaperQuestionsCompleted}
                  title={allPaperQuestionsCompleted ? 'Unmark all questions in this paper' : 'Mark all questions in this paper complete'}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors border ${
                    allPaperQuestionsCompleted
                      ? 'bg-blue-500/20 text-blue-300 border-blue-500/40 hover:bg-blue-500/30'
                      : 'bg-gray-800/80 text-gray-200 border-gray-700 hover:bg-gray-700'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">{allPaperQuestionsCompleted ? 'Paper Complete' : 'Complete Paper'}</span>
                </button>
              )}
              {viewMode === 'single' && currentPdf && !currentPdf.mcqAnswer && (
                <button
                  type="button"
                  onClick={() => setNonMcqSidebarOpen(o => !o)}
                  className={`p-1.5 sm:p-2 rounded-md transition-colors border ${
                    nonMcqSidebarOpen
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

              {viewMode === 'single' && (
                <div className="flex items-center gap-1 sm:gap-2">
                  <button
                    onClick={goToPrev}
                    disabled={questionIndex === 0}
                    className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Previous"
                  >
                    <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
                  </button>
                  <button
                    onClick={goToNext}
                    disabled={questionIndex === papers.length - 1}
                    className="p-1 sm:p-2 text-gray-300 hover:text-white hover:bg-gray-700 rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Next"
                  >
                    <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <SharedPillProvider timer={sharedPillTimer}>
          <div className="flex-1 min-h-0 min-w-0 overflow-hidden relative flex flex-col lg:flex-row">
            <div className="flex-1 relative bg-[#0d1520] flex flex-col min-h-0 min-w-0">
              <UniversalDocumentViewer
                key={viewMode === 'single'
                  ? (currentPdf?.pdfUrl || 'empty')
                  : (fullPaperPdfUrl || 'empty')}
                mode="inline"
                surface="light"
                pageBorder={viewMode === 'full'}
                pdfUrl={viewMode === 'single'
                  ? (currentPdf?.pdfUrl || '')
                  : (fullPaperPdfUrl || '')}
                annotationKey={viewMode === 'full' && fullPaperPdfUrl ? fullPaperAnnotationKey : undefined}
                initialZoom={largeViewZoom}
                onZoomChange={setLargeViewZoom}
                type="pdf"
                prependCambridgeChemSectionB={shouldPrependSectionB}
                extraBlankPages={viewMode === 'full'
                  ? fullPaperExtraBlankPages
                  : (singleBlankPagesByUrl[currentPdf?.pdfUrl || ''] ?? 0)}
                sideBlankPages={viewMode === 'full'
                  ? fullPaperSideBlankPages
                  : (singleSideBlankPagesByUrl[currentPdf?.pdfUrl || ''] ?? {})}
                onSideBlankPageChange={viewMode === 'full'
                  ? updateFullPaperSideBlankPage
                  : (pageNumber, side, enabled) =>
                    updateSingleSideBlankPageForUrl(currentPdf?.pdfUrl || '', pageNumber, side, enabled)}
                onAddBlankPage={viewMode === 'full'
                  ? () => updateFullPaperExtraBlankPages(1)
                  : () => updateSingleBlankPagesForUrl(currentPdf?.pdfUrl || '', 1)}
                onRemoveLastBlankPage={viewMode === 'full'
                  ? () => updateFullPaperExtraBlankPages(-1)
                  : () => updateSingleBlankPagesForUrl(currentPdf?.pdfUrl || '', -1)}
                savedAnnotation={viewMode === 'single'
                  ? (currentPdf ? annotations[currentPdf.pdfUrl] : undefined)
                  : (fullPaperPdfUrl ? annotations[fullPaperPdfUrl] : undefined)}
                onSaveAnnotation={(data) => {
                  if (viewMode === 'single' && currentPdf) {
                    setAnnotations(prev => ({ ...prev, [currentPdf.pdfUrl]: data }));
                  } else if (fullPaperPdfUrl) {
                    setAnnotations(prev => ({ ...prev, [fullPaperPdfUrl]: data }));
                  }
                }}
              />
            </div>

            {(
              (viewMode === 'single' && (
                (markSchemeOpen && currentPdf?.msUrl) || currentPdf?.mcqAnswer || largeViewExplanationOpen
              )) ||
              (viewMode === 'full' && ((markSchemeOpenFull && fullPaperMsUrl) || fullCheckPanelOpen))
            ) && (
              <LargeViewPanelResizer
                value={largeViewPanelHeight}
                onChange={setLargeViewPanelHeight}
                panelLabel={
                  viewMode === 'single' && largeViewExplanationOpen
                    ? 'Explanation'
                    : viewMode === 'full' && fullCheckPanelOpen
                      ? 'Nibras'
                      : (viewMode === 'single' && currentPdf?.mcqAnswer) ||
                        (viewMode === 'full' && papers.some(paper => paper.mcqAnswer) && mcqPanelOpenFull)
                        ? 'MCQ checker'
                        : 'Mark scheme'
                }
              />
            )}

            {viewMode === 'single' && markSchemeOpen && currentPdf?.msUrl && (
              <>
                <LargeViewColumnResizer
                  value={largeViewPanelWidth}
                  onChange={setLargeViewPanelWidth}
                  panelLabel="Mark scheme"
                />
                <div
                  className="flex-[0_0_var(--expanded-panel-height)] lg:flex-[0_0_var(--expanded-panel-width)] relative bg-[#0a1628] flex flex-col min-h-0 min-w-0 border-t lg:border-t-0 border-[#1a2d47]"
                  style={{
                    '--expanded-panel-height': `${largeViewPanelHeight}%`,
                    '--expanded-panel-width': `${largeViewPanelWidth}%`,
                  } as React.CSSProperties}
                >
                  <div className="flex-1 relative min-h-0">
                    <UniversalDocumentViewer
                      key={currentPdf.msUrl}
                      mode="inline"
                      surface="light"
                      pdfUrl={currentPdf.msUrl}
                      type="pdf"
                      savedAnnotation={msAnnotations[currentPdf.msUrl]}
                      onSaveAnnotation={(data) => setMsAnnotations(prev => ({ ...prev, [currentPdf.msUrl!]: data }))}
                    />
                  </div>
                </div>
              </>
            )}

            {viewMode === 'single' && (
              <div
                className={
                  largeViewExplanationOpen
                    ? 'flex-[0_0_var(--expanded-ai-panel-height)] lg:flex-none lg:absolute lg:right-0 lg:top-0 lg:bottom-0 lg:z-20 lg:w-[var(--expanded-ai-panel-width)] relative flex flex-col lg:flex-row min-h-0 min-w-0 lg:shadow-2xl'
                    : 'hidden'
                }
                style={{
                  '--expanded-ai-panel-height': `${largeViewAiPanelHeight}%`,
                  '--expanded-ai-panel-width': `${largeViewAiPanelWidth}%`,
                } as React.CSSProperties}
              >
                {largeViewExplanationOpen && (
                  <>
                    <LargeViewPanelResizer
                      overlay
                      value={largeViewAiPanelHeight}
                      onChange={setLargeViewAiPanelHeight}
                      panelLabel="Nibras"
                    />
                    <LargeViewColumnResizer
                      overlay
                      value={largeViewAiPanelWidth}
                      onChange={setLargeViewAiPanelWidth}
                      panelLabel="Nibras"
                    />
                  </>
                )}
                <div
                  ref={setLargeViewExplanationTarget}
                  className="flex-1 bg-[#0a1628] text-gray-100 flex flex-col min-h-0 min-w-0 border-t lg:border-t-0 lg:border-l border-blue-400/30 lg:border-[#1a2d47] overflow-hidden"
                />
              </div>
            )}

            {viewMode === 'full' && markSchemeOpenFull && fullPaperMsUrl && (
              <>
                <LargeViewColumnResizer
                  value={largeViewPanelWidth}
                  onChange={setLargeViewPanelWidth}
                  panelLabel="Mark scheme"
                />
                <div
                  className="flex-[0_0_var(--expanded-panel-height)] lg:flex-[0_0_var(--expanded-panel-width)] relative bg-[#0a1628] flex flex-col min-h-0 min-w-0"
                  style={{
                    '--expanded-panel-height': `${largeViewPanelHeight}%`,
                    '--expanded-panel-width': `${largeViewPanelWidth}%`,
                  } as React.CSSProperties}
                >
                  <div className="flex-1 relative min-h-0">
                    <UniversalDocumentViewer
                      key={fullPaperMsUrl}
                      mode="inline"
                      surface="light"
                      pageBorder
                      pdfUrl={fullPaperMsUrl}
                      type="pdf"
                      savedAnnotation={msAnnotations[fullPaperMsUrl]}
                      onSaveAnnotation={(data) => setMsAnnotations(prev => ({ ...prev, [fullPaperMsUrl]: data }))}
                    />
                  </div>
                </div>
              </>
            )}

            {/* Non-MCQ overlay sidebar (single view only) */}
            {viewMode === 'single' && currentPdf && !currentPdf.mcqAnswer && (
              <div
                className={`absolute right-0 top-0 bottom-0 w-full lg:w-96 bg-[#0a1628]/95 border-l border-[#1a2d47] flex flex-col px-5 py-6 gap-6 transition-transform duration-300 ease-in-out z-10 ${
                  nonMcqSidebarOpen ? 'translate-x-0' : 'translate-x-full'
                }`}
              >
                {/* Topics and Report */}
                <div className="flex items-start justify-between shrink-0">
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Topics</span>
                    <div className="flex flex-wrap gap-1.5">
                      {currentPdf.topicMatches && currentPdf.topicMatches.length > 0 ? (
                        currentPdf.topicMatches.map(topic => (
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

                <div ref={setLargeViewExplainButtonTarget} className="shrink-0" />

                {/* Question navigation */}
                <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-3">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider shrink-0">Jump to Question</h3>
                  <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-1">
                    {papers.map((p, idx) => (
                      <button
                        key={p.pdfUrl}
                        onClick={() => {
                          setQuestionIndex(idx);
                          setCurrentPdf(papers[idx]);
                          setMarkSchemeOpen(false);
                          setSelectedOption(null);
                        }}
                        className={`w-full text-left px-4 py-3 text-sm rounded-full border-2 transition-all duration-200 flex items-center justify-between gap-2 font-medium ${
                          questionIndex === idx
                            ? 'bg-blue-900 dark:bg-blue-950 border-blue-400 text-white font-semibold shadow-md'
                            : 'border-gray-600/60 bg-gray-800/50 text-gray-300 hover:border-gray-500 hover:bg-gray-700/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-grow">
                          <PaperQuestionCompletionCheckbox
                            checked={completedQuestionPaths.has(p.pdfUrl)}
                            onToggle={() => toggleQuestionCompleted(p.pdfUrl)}
                            shortcutKey={formatShortcut(shortcutPreferences.markComplete)}
                          />
                          <span className="truncate min-w-0 flex-grow">Q{p.questionNumber || idx + 1}</span>
                          {bookmarkedIdSet.has(p.pdfUrl) && (
                            <Bookmark className="w-4 h-4 shrink-0 text-amber-400 fill-amber-400" aria-label="Bookmarked" />
                          )}
                        </div>
                        {questionIndex === idx && <span className="text-[10px] text-blue-400 font-semibold">Viewing</span>}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {viewMode === 'single' && currentPdf?.mcqAnswer && (
              <div
                className="w-full lg:w-80 flex-[0_0_var(--expanded-panel-height)] lg:flex-none flex flex-row lg:flex-col bg-[#0a1628] border-t lg:border-t-0 lg:border-l border-[#1a2d47] overflow-x-auto lg:overflow-y-auto lg:overflow-x-hidden min-h-0 p-3 lg:px-4 lg:py-5 gap-4 lg:gap-5 items-stretch"
                style={{ '--expanded-panel-height': `${largeViewPanelHeight}%` } as React.CSSProperties}
              >
                {/* Topics and Report - hidden on small screens, shown on large */}
                <div className="hidden lg:flex flex-col lg:flex-row items-start justify-between bg-transparent shrink-0 lg:min-w-0">
                  <div className="flex flex-col gap-2 mb-3 lg:mb-0">
                    <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Topics</span>
                    <div className="flex flex-wrap gap-1.5">
                      {currentPdf.topicMatches && currentPdf.topicMatches.length > 0 ? (
                        currentPdf.topicMatches.map(topic => (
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

                {/* MCQ Checker - grows on small screens to fill 50% */}
                <div className="shrink-0 flex flex-col flex-1 lg:flex-none lg:w-auto min-w-0">
                  <div className="flex flex-col gap-3 lg:gap-4">
                    <McqCheckerHeader
                      surface="dark"
                      compact
                      enabled={liveMcqCheckEnabled}
                      onToggle={() => setLiveMcqCheckEnabled(prev => !prev)}
                    />

                    <div className="flex flex-row lg:flex-col w-full gap-2 lg:gap-2.5 justify-start lg:justify-between">
                      {['A', 'B', 'C', 'D'].map(opt => {
                        const isSelected = selectedOption === opt;
                        const showAnswers = liveMcqCheckEnabled && selectedOption !== null;
                        return (
                          <McqOptionButton
                            key={opt}
                            option={opt}
                            answer={currentPdf.mcqAnswer}
                            selected={isSelected}
                            showAnswer={showAnswers}
                            surface="dark"
                            className="flex-1 h-10 lg:w-full lg:h-auto lg:py-2.5 text-sm shrink-0 min-w-0"
                            onClick={() => setSelectedOption(opt)}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <div ref={setLargeViewExplainButtonTarget} className="mt-3 shrink-0 lg:order-first lg:mb-3 lg:mt-0" />
                </div>

                <div className="w-px h-auto lg:w-full lg:h-px bg-gray-700/50 shrink-0" />

                {/* Jump to Question - fixed narrow on mobile */}
                <div className="flex-1 min-w-[120px] lg:overflow-y-auto min-h-0 flex flex-col gap-2 lg:gap-3 lg:w-auto">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider shrink-0">Jump to Q</h3>
                  <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-1">
                    {papers.map((p, idx) => (
                      <button
                        key={p.pdfUrl}
                        onClick={() => {
                          setQuestionIndex(idx);
                          setCurrentPdf(papers[idx]);
                          setMarkSchemeOpen(false);
                          setSelectedOption(null);
                        }}
                        className={`w-full text-left px-4 py-3 text-sm rounded-full border-2 transition-all duration-200 flex items-center justify-between gap-2 font-medium ${
                          questionIndex === idx
                            ? 'bg-blue-900 dark:bg-blue-950 border-blue-400 text-white font-semibold shadow-md'
                            : 'border-gray-600/60 bg-gray-800/50 text-gray-300 hover:border-gray-500 hover:bg-gray-700/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-grow">
                          <PaperQuestionCompletionCheckbox
                            checked={completedQuestionPaths.has(p.pdfUrl)}
                            onToggle={() => toggleQuestionCompleted(p.pdfUrl)}
                            shortcutKey={formatShortcut(shortcutPreferences.markComplete)}
                          />
                          <span className="truncate min-w-0 flex-grow">Q{p.questionNumber || idx + 1}</span>
                          {bookmarkedIdSet.has(p.pdfUrl) && (
                            <Bookmark className="w-4 h-4 shrink-0 text-amber-400 fill-amber-400" aria-label="Bookmarked" />
                          )}
                        </div>
                        {questionIndex === idx && <span className="text-[10px] text-blue-400 font-semibold">Viewing</span>}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {viewMode === 'full' && papers.some(p => p.mcqAnswer) && mcqPanelOpenFull && (
              <div
                className="absolute inset-x-0 bottom-0 z-20 flex h-[var(--expanded-panel-height)] flex-col overflow-hidden border-t border-gray-700 bg-gray-800 lg:inset-y-0 lg:left-auto lg:right-0 lg:h-full lg:w-72 lg:border-l lg:border-t-0"
                style={{ '--expanded-panel-height': `${largeViewPanelHeight}%` } as React.CSSProperties}
              >
                <LargeViewPanelResizer
                  value={largeViewPanelHeight}
                  onChange={setLargeViewPanelHeight}
                  panelLabel="MCQ checker"
                  overlay
                />
                {/* Fixed header - never scrolls */}
                <div className="shrink-0 px-4 py-3 border-b border-gray-700 bg-gray-900/60">
                  <McqCheckerHeader
                    title="MCQ Answer Sheet"
                    subtitle={null}
                    surface="dark"
                    enabled={liveMcqCheckEnabled}
                    onToggle={() => setLiveMcqCheckEnabled(prev => !prev)}
                  />
                </div>
                {/* Scrollable answers */}
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
                  {papers.filter(p => p.mcqAnswer).map((p) => {
                    const qNum = p.questionNumber || 0;
                    const selected = fullMcqSelections[qNum];
                    return (
                      <div key={qNum} className="flex items-center gap-3">
                        <span className="font-semibold text-gray-300 text-sm w-6 text-right shrink-0">{qNum}.</span>
                        <div className="grid grid-cols-4 gap-2 flex-1">
                          {['A', 'B', 'C', 'D'].map(opt => {
                            const isSelected = selected === opt;
                            const showAnswers = liveMcqCheckEnabled && selected !== undefined;
                            return (
                              <McqOptionButton
                                key={opt}
                                option={opt}
                                answer={p.mcqAnswer}
                                selected={isSelected}
                                showAnswer={showAnswers}
                                surface="dark"
                                className={`w-full min-w-0 h-9 sm:h-10 lg:max-w-[44px] shrink-0 text-sm ${
                                  !isSelected && !(showAnswers && opt === p.mcqAnswer) ? 'bg-gray-900' : ''
                                }`}
                                onClick={() => setFullMcqSelections(prev => ({ ...prev, [qNum]: opt }))}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {viewMode === 'full' && fullCheckPanelOpen && (
              <div
                className="flex-[0_0_var(--expanded-ai-panel-height)] lg:flex-none lg:absolute lg:right-0 lg:top-0 lg:bottom-0 lg:z-20 lg:w-[var(--expanded-ai-panel-width)] relative flex flex-col lg:flex-row min-h-0 min-w-0 lg:shadow-2xl"
                style={{
                  '--expanded-ai-panel-height': `${largeViewAiPanelHeight}%`,
                  '--expanded-ai-panel-width': `${largeViewAiPanelWidth}%`,
                } as React.CSSProperties}
              >
                <LargeViewPanelResizer
                  overlay
                  value={largeViewAiPanelHeight}
                  onChange={setLargeViewAiPanelHeight}
                  panelLabel="Nibras"
                />
                <LargeViewColumnResizer
                  overlay
                  value={largeViewAiPanelWidth}
                  onChange={setLargeViewAiPanelWidth}
                  panelLabel="Nibras"
                />
                <div className="flex-1 bg-[#0a1628] flex flex-col min-h-0 min-w-0 border-t lg:border-t-0 lg:border-l border-[#1a2d47] overflow-hidden">
                  <FullPaperCheckPanel
                    questions={papers.map(p => ({
                      id: p.pdfUrl,
                      questionNumber: p.questionNumber,
                      isMcq: Boolean(p.mcqAnswer),
                      hasMarkScheme: Boolean(p.msUrl),
                    }))}
                    canCheck={markableCount > 0}
                      notice={markingNotice}
                      usageIndicator={authUser ? (
                        <NibrasUsageIndicator
                          usage={nibrasUsage.usage}
                          loading={nibrasUsage.loading}
                          error={nibrasUsage.error}
                          onRetry={() => void refreshNibrasUsage()}
                          compact
                        />
                      ) : null}
                    results={fullCheckResults}
                    errors={fullCheckErrors}
                    checkingIds={checkingQuestionIds}
                    isCheckingAll={isCheckingAll}
                    onCheckAll={requestCheckAllPaperQuestions}
                    explanations={fullExplanations}
                    explanationErrors={fullExplanationErrors}
                    explainingId={explainingPaperQuestionId}
                    onExplainOne={(_id, idx) => {
                      const entry = papers[idx];
                      if (entry) void explainSinglePaperQuestion(entry);
                    }}
                    onClose={() => setFullCheckPanelOpen(false)}
                    surface="dark"
                  />
                </div>
              </div>
            )}

          </div>
          </SharedPillProvider>
        </div>,
        document.body
      )}

      {renderExamTimerPanel()}

      <AnimatePresence>
        {confirmRecheckAll && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              onClick={() => setConfirmRecheckAll(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 12 }}
              transition={{ type: 'spring', stiffness: 400, damping: 28 }}
              className="relative w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 shadow-lg dark:border-gray-700 dark:bg-gray-800"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-col items-center gap-4 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/30">
                  <Sparkles className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                </div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">Re-mark all questions?</h3>
                <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                  Every question in this paper will be re-marked and the existing marks replaced. This uses {MARK_ALL_CREDITS} credits and can't be undone.
                </p>
                <div className="mt-1 flex w-full gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmRecheckAll(false)}
                    className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmRecheckAllQuestions}
                    className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700"
                  >
                    Re-mark All
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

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

      <ReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        question={currentPdf ? {
          id: currentPdf.fileName,
          title: currentPdf.fileName,
          questionContent: currentPdf.pdfUrl,
          questionContentType: 'pdf',
          markScheme: currentPdf.msUrl,
          markSchemeType: 'pdf',
          topicMatches: currentPdf.topicMatches,
          unit: currentPdf.unit,
        } : null}
      />

      <SignInPromptModal isOpen={isSignInPromptOpen} onClose={() => setIsSignInPromptOpen(false)} />
    </motion.div>
  );
};

export default PaperViewerPage;