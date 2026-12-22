import React, { useState, useEffect, useCallback, useRef } from 'react';
import { logTopicalSearch } from '../utils/logTopicalSearch';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { motion } from 'framer-motion';
import { SubjectConfig } from '../utils/topicalConfig';
import { topicalConfigs } from './topicalpagesdata';
import { downloadMergedTopicalPDFs } from '../utils/topicalPdfExport';
import {
  isPaperFilterSubject,
  isEdexcelALevelPureMathSubject,
  isDifficultyFilterSubject,
  formatDifficultyLabel,
  getDefaultPaperOptions,
  makeKey,
  formatRangeSummary,
} from '../utils/topicalHelpers';
import { useTopicalMatches } from '../hooks/useTopicalMatches';
import {
  UNIFIED_MATH_SUBJECT,
  EDEXCEL_MATH_BRANCHES,
  isEdexcelMathBranch,
  isUnifiedMathLabel,
  isUnifiedMathBranch,
  readBranchFromHash,
  toBranchHash,
  toDisplaySubject,
} from '../utils/unifiedMathSubject';
import LevelBoardSubjectPicker from '../components/topical/LevelBoardSubjectPicker';
import TopicPickerPanel from '../components/topical/TopicPickerPanel';
import FilterBar from '../components/topical/FilterBar';
import MatchesViewerPanel from '../components/topical/MatchesViewerPanel';
import { useRouteBase, withBase } from '../utils/routeBase';
import { loadCompletedQuestions } from '../utils/questionProgress';
import {
  loadTopicalExportPreferences,
  saveTopicalExportPreferences,
  type TopicalExportPreferences,
} from '../utils/topicalExportPreferences';


const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1 } },
};

const itemVariants = {
  hidden: { y: 20, opacity: 0 },
  visible: { y: 0, opacity: 1, transition: { duration: 0.6 } },
};

const topicalOnlyConfigs: SubjectConfig[] = topicalConfigs
  .map(config => ({
    ...config,
    units: config.units.filter(unit => !unit.pastPapersOnly),
  }))
  .filter(config => config.units.length > 0);

// Edexcel IAL Mathematics collapses its three branches (Pure Mathematics /
// Mechanics / Statistics) into a single "Mathematics" subject in the dropdown.
// Only the UI label is unified; each branch keeps its own data directory.
const isGroupedMathLevelBoard = (level: string, board: string) =>
  level === 'a-level' && board === 'edexcel';

const TopicalPages: React.FC = () => {
  const base = useRouteBase();
  const topicalsPath = (...parts: string[]) => withBase(base, `/topicals/${parts.join('/')}`);
  // Unified Edexcel IAL maths keeps "Mathematics" in the path and the real
  // branch (Pure/Mechanics/Statistics) in the hash, so the URL shows one
  // subject while the data still loads from the branch directory.
  const buildTopicalsUrl = (lvl: string, bd: string, subj: string, query = '') => {
    const display = toDisplaySubject(lvl, bd, subj);
    const path = topicalsPath(lvl, bd, display);
    const hash = isUnifiedMathBranch(lvl, bd, subj) ? toBranchHash(subj) : '';
    return `${path}${query}${hash}`;
  };
  const { level: urlLevel, board: urlBoard, subject: urlSubject } = useParams<{ level?: string; board?: string; subject?: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  // ---------------------------------------------------------------------
  // Level / board / subject selection
  // ---------------------------------------------------------------------
  const configs = topicalOnlyConfigs;
  const levels = Array.from(new Set(configs.map(c => c.level)));
  const boardsForLevel = (lvl: string) => Array.from(new Set(configs.filter(c => c.level === lvl).map(c => c.board)));
  const rawSubjectsForLvlBoard = (lvl: string, bd: string) =>
    Array.from(new Set(configs.filter(c => c.level === lvl && c.board === bd).map(c => c.subject)));
  const subjectsForLvlBoard = (lvl: string, bd: string) => {
    const raw = rawSubjectsForLvlBoard(lvl, bd);
    // Collapse the Edexcel IAL maths branches into one "Mathematics" entry.
    if (isGroupedMathLevelBoard(lvl, bd) && raw.some(isEdexcelMathBranch)) {
      const rest = raw.filter(s => !isEdexcelMathBranch(s));
      return [...rest, UNIFIED_MATH_SUBJECT].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    }
    return raw.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  };
  // A branch subject (Pure/Mechanics/Statistics) counts as a valid selection
  // even though the dropdown only lists the grouped "Mathematics" label.
  const isValidSubjectForLevelBoard = (lvl: string, bd: string, subject: string) =>
    !!subject &&
    (isUnifiedMathBranch(lvl, bd, subject) || subjectsForLvlBoard(lvl, bd).includes(subject));

  const [selectedLevel, setSelectedLevel] = useState<string>(urlLevel || '');
  const [selectedBoard, setSelectedBoard] = useState<string>(urlBoard || '');
  // Resolve the grouped "Mathematics" label to the real branch up-front so the
  // initial render already matches the hash and doesn't trigger a reset that
  // would drop incoming query params (e.g. a preselected topic).
  const [selectedSubject, setSelectedSubject] = useState<string>(() =>
    isUnifiedMathLabel(urlLevel, urlBoard, urlSubject) ? readBranchFromHash(location.hash) : (urlSubject || '')
  );
  const previousSelection = useRef({ level: selectedLevel, board: selectedBoard, subject: selectedSubject });

  useEffect(() => {
    setSelectedLevel(urlLevel || '');
    setSelectedBoard(urlBoard || '');
    // The URL carries the grouped "Mathematics" label with the real branch in
    // the hash; resolve it to the branch directory (defaults to Pure
    // Mathematics). A bare branch segment is also accepted for legacy links.
    // Only the Edexcel a-level group is unified — Cambridge/IGCSE also have a
    // subject literally named "Mathematics", so gate on level + board too.
    if (isUnifiedMathLabel(urlLevel, urlBoard, urlSubject)) {
      setSelectedSubject(readBranchFromHash(location.hash));
    } else {
      setSelectedSubject(urlSubject || '');
    }
  }, [urlLevel, urlBoard, urlSubject, location.hash]);

  useEffect(() => {
    if (
      selectedLevel &&
      selectedBoard &&
      selectedSubject &&
      // Guard against navigating to an invalid subject (e.g. a leftover Edexcel
      // branch right after switching the board to Cambridge/IGCSE).
      isValidSubjectForLevelBoard(selectedLevel, selectedBoard, selectedSubject)
    ) {
      // Preserve any existing query params (e.g. a preselected topic) while
      // normalising the path/hash to the current selection.
      const newPathUrl = buildTopicalsUrl(selectedLevel, selectedBoard, selectedSubject, location.search);
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== newPathUrl) {
        navigate(newPathUrl, { replace: true });
      }
    }
  }, [selectedLevel, selectedBoard, selectedSubject]);

  useEffect(() => {
    if (!selectedLevel) return;
    const newBoards = boardsForLevel(selectedLevel);
    if (newBoards.length === 0 || !newBoards.includes(selectedBoard)) {
      setSelectedBoard('');
      setSelectedSubject('');
    } else if (!isValidSubjectForLevelBoard(selectedLevel, selectedBoard, selectedSubject)) {
      setSelectedSubject('');
    } else if (isUnifiedMathLabel(selectedLevel, selectedBoard, selectedSubject)) {
      // The grouped "Mathematics" label was selected directly (e.g. the board
      // was switched to Edexcel while "Mathematics" was active) — resolve it to
      // the default branch so the branch directory actually loads.
      setSelectedSubject(EDEXCEL_MATH_BRANCHES[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLevel, selectedBoard, selectedSubject]);

  const matches = React.useMemo(
    () => configs.filter(c => c.level === selectedLevel && c.board === selectedBoard && c.subject === selectedSubject),
    [configs, selectedLevel, selectedBoard, selectedSubject]
  );

  // Selecting the grouped "Mathematics" label keeps the currently shown branch
  // (or defaults to Pure Mathematics) so the dropdown and the branch switcher
  // stay in sync. Only applies to the Edexcel a-level group, since Cambridge and
  // IGCSE also have a normal subject named "Mathematics".
  const handleSubjectChange = useCallback((value: string) => {
    if (isUnifiedMathLabel(selectedLevel, selectedBoard, value)) {
      setSelectedSubject(prev => (isEdexcelMathBranch(prev) ? prev : EDEXCEL_MATH_BRANCHES[0]));
      return;
    }
    setSelectedSubject(value);
  }, [selectedLevel, selectedBoard]);

  const showMathBranchSwitcher = isUnifiedMathBranch(selectedLevel, selectedBoard, selectedSubject);

  // ---------------------------------------------------------------------
  // Query-param <-> state syncing (topics / mcq / papers)
  // ---------------------------------------------------------------------
  const getTopicsFromQuery = useCallback((): Set<string> => {
    const params = new URLSearchParams(location.search);
    const topicsStr = params.get('topics');
    if (!topicsStr) return new Set();

    const topicKeys = new Set<string>();

    let keysArray: string[] = [];
    if (topicsStr.includes(';;')) {
      keysArray = topicsStr.split(';;');
    } else {
      const partsByComma = topicsStr.split(',');
      const allPartsHaveDoublePipe = partsByComma.every(p => p.includes('||'));
      if (allPartsHaveDoublePipe && partsByComma.length > 1) {
        keysArray = partsByComma;
      } else {
        keysArray = [topicsStr];
      }
    }

    const currentCfg = configs.find(c => c.level === selectedLevel && c.board === selectedBoard && c.subject === selectedSubject);

    keysArray.forEach(key => {
      if (!key) return;
      const parts = key.split('||');

      let unit = '';
      let topic = '';

      if (parts.length === 5) {
        const [keyLevel, keyBoard, keySubject, u, t] = parts;
        if (keyLevel === selectedLevel && keyBoard === selectedBoard && keySubject === selectedSubject) {
          unit = u;
          topic = t;
        }
      } else if (parts.length >= 2) {
        unit = parts[0];
        topic = parts.slice(1).join('||');
      }

      if (unit && topic && currentCfg) {
        // Validate against current config to prevent interference from other subjects' query parameters
        const unitObj = currentCfg.units.find(u => u.unit === unit);
        if (unitObj) {
          const topicObj = unitObj.topics.find(t => t.topic === topic || t.subtopics?.some(st => st.subtopic === topic));
          if (topicObj) {
            topicKeys.add(`${selectedLevel}||${selectedBoard}||${selectedSubject}||${unit}||${topic}`);
          }
        }
      }
    });
    return topicKeys;
  }, [location.search, selectedLevel, selectedBoard, selectedSubject, configs]);

  const getMcqFilterFromQuery = useCallback((): 'all' | 'mcq' | 'theory' => {
    const mcq = new URLSearchParams(location.search).get('mcq');
    return mcq === 'mcq' || mcq === 'theory' ? mcq : 'all';
  }, [location.search]);

  const getPaperFilterFromQuery = useCallback((): Set<number> => {
    const papersStr = new URLSearchParams(location.search).get('papers');
    if (!papersStr || papersStr === 'none') return new Set();
    if (papersStr === 'all') return new Set(getDefaultPaperOptions(selectedLevel, selectedBoard, selectedSubject));
    const papers = new Set<number>();
    papersStr.split(',').forEach(p => {
      const n = parseInt(p, 10);
      if (!isNaN(n)) papers.add(n);
    });
    return papers;
  }, [location.search, selectedLevel, selectedBoard, selectedSubject]);

  const getYearFilterFromQuery = useCallback((): Set<number> => {
    const yearsStr = new URLSearchParams(location.search).get('years');
    if (!yearsStr || yearsStr === 'all') return new Set();
    const years = new Set<number>();
    yearsStr.split(',').forEach(year => {
      const n = parseInt(year, 10);
      if (!isNaN(n)) years.add(n);
    });
    return years;
  }, [location.search]);

  const getOrderFilterFromQuery = useCallback((): 'newest' | 'oldest' | 'random' => {
    const order = new URLSearchParams(location.search).get('order');
    if (order === 'oldest' || order === 'random') return order;
    return 'newest';
  }, [location.search]);

  const getLimitFilterFromQuery = useCallback((): string => {
    return new URLSearchParams(location.search).get('limit') || '';
  }, [location.search]);

  const getStrictFilterFromQuery = useCallback((): boolean => {
    const strict = new URLSearchParams(location.search).get('strict');
    return strict === '1' || strict === 'true';
  }, [location.search]);

  const getMonthFilterFromQuery = useCallback((): Set<string> => {
    const str = new URLSearchParams(location.search).get('months');
    if (!str || str === 'all') return new Set();
    return new Set(str.split(',').map(month => month.trim().slice(0, 3)));
  }, [location.search]);

  const getVariantFilterFromQuery = useCallback((): Set<number> => {
    const str = new URLSearchParams(location.search).get('variants');
    if (!str || str === 'all') return new Set();
    const variants = new Set<number>();
    str.split(',').forEach(v => {
      const n = parseInt(v, 10);
      if (!isNaN(n)) variants.add(n);
    });
    return variants;
  }, [location.search]);

  const getDifficultyFilterFromQuery = useCallback((): Set<number> => {
    const str = new URLSearchParams(location.search).get('difficulty');
    if (!str || str === 'all') return new Set();
    if (str === 'none') return new Set();
    const difficulties = new Set<number>();
    str.split(',').forEach(d => {
      const n = parseInt(d, 10);
      if (n === 1 || n === 2 || n === 3) difficulties.add(n);
    });
    return difficulties;
  }, [location.search]);

  const updateQueryParams = (
    newChecked: Set<string>,
    newMcqFilter: 'all' | 'mcq' | 'theory',
    newPaperFilter?: Set<number>,
    newYearFilter?: Set<number>,
    newOrderFilter?: 'newest' | 'oldest' | 'random',
    newLimitFilter?: string,
    newStrictFilter?: boolean,
    newMonthFilter?: Set<string>,
    newVariantFilter?: Set<number>,
    newDifficultyFilter?: Set<number>
  ) => {
    const monthsToWrite = newMonthFilter ?? monthFilter;
    const variantsToWrite = newVariantFilter ?? variantFilter;
    const difficultiesToWrite = newDifficultyFilter ?? difficultyFilter;
    const params = new URLSearchParams();
    if (newChecked.size > 0) {
      const simplifiedTopics = Array.from(newChecked)
        .map(key => {
          const parts = key.split('||');
          return parts.length > 3 ? parts.slice(3).join('||') : key;
        })
        .join(';;');
      params.set('topics', simplifiedTopics);
    }
    if (newMcqFilter !== 'all') params.set('mcq', newMcqFilter);
    if (newPaperFilter) {
      params.set('papers', newPaperFilter.size === 0 ? 'none' : Array.from(newPaperFilter).sort().join(','));
    }
    if (newYearFilter !== undefined) {
      params.set('years', newYearFilter.size === 0 ? 'all' : Array.from(newYearFilter).sort().join(','));
    }
    if (newOrderFilter && newOrderFilter !== 'newest') {
      params.set('order', newOrderFilter);
    }
    if (newLimitFilter) {
      params.set('limit', newLimitFilter);
    }
    if (newStrictFilter) {
      params.set('strict', '1');
    }
    if (monthsToWrite.size > 0) {
      params.set('months', Array.from(monthsToWrite).join(','));
    }
    if (variantsToWrite.size > 0) {
      params.set('variants', Array.from(variantsToWrite).join(','));
    }
    if (difficultiesToWrite.size > 0 && (availableDifficulties.size === 0 || difficultiesToWrite.size < availableDifficulties.size)) {
      params.set('difficulty', Array.from(difficultiesToWrite).sort((a, b) => a - b).join(','));
    }
    const queryString = params.toString();
    const newUrl = buildTopicalsUrl(selectedLevel, selectedBoard, selectedSubject, queryString ? '?' + queryString : '');
    navigate(newUrl, { replace: true });
  };

  // ---------------------------------------------------------------------
  // Selection state (topics, expansion, filters)
  // ---------------------------------------------------------------------
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedUnits, setExpandedUnits] = useState<Set<string>>(new Set());
  const [needLoad, setNeedLoad] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [mcqFilter, setMcqFilterState] = useState<'all' | 'mcq' | 'theory'>(() => getMcqFilterFromQuery());
  const [paperFilter, setPaperFilterState] = useState<Set<number>>(() => getPaperFilterFromQuery());
  const [yearFilter, setYearFilterState] = useState<Set<number>>(() => getYearFilterFromQuery());
  const [orderFilter, setOrderFilterState] = useState<'newest' | 'oldest' | 'random'>(() => getOrderFilterFromQuery());
  const [limitFilter, setLimitFilterState] = useState<string>(() => getLimitFilterFromQuery());
  const [strictFilter, setStrictFilterState] = useState<boolean>(() => getStrictFilterFromQuery());
  const [monthFilter, setMonthFilterState] = useState<Set<string>>(() => getMonthFilterFromQuery());
  const [variantFilter, setVariantFilterState] = useState<Set<number>>(() => getVariantFilterFromQuery());
  const [difficultyFilter, setDifficultyFilterState] = useState<Set<number>>(() => getDifficultyFilterFromQuery());
  const [excludeCompleted, setExcludeCompleted] = useState(false);
  const [completedQuestionSnapshot, setCompletedQuestionSnapshot] = useState<{ enabled: boolean; paths: Set<string> }>({
    enabled: false,
    paths: new Set(),
  });
  // Collapses the topic tree into a compact summary strip once results have
  // been requested, so the matches viewer can grow into the freed space.
  const [pickerCollapsed, setPickerCollapsed] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null);
  const [loadFeedback, setLoadFeedback] = useState<string | null>(null);
  const [exportPreferences, setExportPreferences] = useState(loadTopicalExportPreferences);
  const {
    extraPageEnabled,
    headerPageEnabled,
    headerSize,
    worksheetEnabled,
    interleaveMsEnabled,
    headerSeparatePageEnabled,
    defaultFormatEnabled,
  } = exportPreferences;
  const setExportPreference = <K extends keyof TopicalExportPreferences,>(
    key: K,
    value: TopicalExportPreferences[K]
  ) => setExportPreferences(previous => ({ ...previous, [key]: value }));
  const [loadId, setLoadId] = useState<number>(0);

  useEffect(() => {
    saveTopicalExportPreferences(exportPreferences);
  }, [exportPreferences]);

  const handleDefaultFormatToggle = (enabled: boolean) => {
    setExportPreference('defaultFormatEnabled', enabled);
  };

  const handleWorksheetToggle = (enabled: boolean) => {
    setExportPreferences(previous => ({
      ...previous,
      worksheetEnabled: enabled,
      headerPageEnabled: enabled ? previous.headerPageEnabled : true,
    }));
  };

  const {
    topicalQuiz,
    loadingProgress,
    availableFilters,
    availablePapers,
    availableYears,
    availableMonths,
    availableVariants,
    availableDifficulties,
    setAvailableFilters,
    setAvailablePapers,
    setAvailableYears,
    setAvailableMonths,
    setAvailableVariants,
    setAvailableDifficulties,
    computeMatches,
    computeAvailableFilters,
    resetResults,
  } = useTopicalMatches();

  // Reset everything when the subject (or higher) changes
  useEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = { level: selectedLevel, board: selectedBoard, subject: selectedSubject };
    if (
      previous.level === selectedLevel &&
      previous.board === selectedBoard &&
      previous.subject === selectedSubject
    ) return;

    setChecked(new Set());
    setExpanded(new Set());
    setExpandedUnits(new Set());
    setHasLoadedOnce(false);
    setPickerCollapsed(false);
    setLoadFeedback(null);
    resetResults();
    setMcqFilterState('all');
    setPaperFilterState(new Set(getDefaultPaperOptions(selectedLevel, selectedBoard, selectedSubject)));
    setYearFilterState(new Set());
    setOrderFilterState('newest');
    setLimitFilterState('');
    setStrictFilterState(false);
    setMonthFilterState(new Set());
    setVariantFilterState(new Set());
    setDifficultyFilterState(new Set());

    if (selectedLevel && selectedBoard && selectedSubject) {
      navigate(buildTopicalsUrl(selectedLevel, selectedBoard, selectedSubject), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLevel, selectedBoard, selectedSubject]);

  useEffect(() => {
    const topicsFromQuery = getTopicsFromQuery();
    setChecked(prev =>
      prev.size !== topicsFromQuery.size || ![...prev].every(item => topicsFromQuery.has(item)) ? topicsFromQuery : prev
    );
  }, [getTopicsFromQuery]);

  useEffect(() => {
    const mcqFromQuery = getMcqFilterFromQuery();
    setMcqFilterState(prev => (prev !== mcqFromQuery ? mcqFromQuery : prev));
  }, [getMcqFilterFromQuery]);

  useEffect(() => {
    const papersFromQuery = getPaperFilterFromQuery();
    setPaperFilterState(prev =>
      prev.size !== papersFromQuery.size || ![...prev].every(p => papersFromQuery.has(p)) ? papersFromQuery : prev
    );
  }, [getPaperFilterFromQuery]);

  useEffect(() => {
    const yearsFromQuery = getYearFilterFromQuery();
    setYearFilterState(prev =>
      prev.size !== yearsFromQuery.size || ![...prev].every(year => yearsFromQuery.has(year)) ? yearsFromQuery : prev
    );
  }, [getYearFilterFromQuery]);

  useEffect(() => {
    const orderFromQuery = getOrderFilterFromQuery();
    setOrderFilterState(prev => (prev !== orderFromQuery ? orderFromQuery : prev));
  }, [getOrderFilterFromQuery]);

  useEffect(() => {
    const limitFromQuery = getLimitFilterFromQuery();
    setLimitFilterState(prev => (prev !== limitFromQuery ? limitFromQuery : prev));
  }, [getLimitFilterFromQuery]);

  useEffect(() => {
    const strictFromQuery = getStrictFilterFromQuery();
    setStrictFilterState(prev => (prev !== strictFromQuery ? strictFromQuery : prev));
  }, [getStrictFilterFromQuery]);

  useEffect(() => {
    const fromQuery = getMonthFilterFromQuery();
    setMonthFilterState(prev => prev.size !== fromQuery.size || ![...prev].every(m => fromQuery.has(m)) ? fromQuery : prev);
  }, [getMonthFilterFromQuery]);

  useEffect(() => {
    const fromQuery = getVariantFilterFromQuery();
    setVariantFilterState(prev => prev.size !== fromQuery.size || ![...prev].every(v => fromQuery.has(v)) ? fromQuery : prev);
  }, [getVariantFilterFromQuery]);

  useEffect(() => {
    const fromQuery = getDifficultyFilterFromQuery();
    if (fromQuery.size > 0) {
      setDifficultyFilterState(prev => prev.size !== fromQuery.size || ![...prev].every(d => fromQuery.has(d)) ? fromQuery : prev);
    }
  }, [getDifficultyFilterFromQuery]);

  const isDecisionBranch = selectedSubject.trim().toLowerCase() === 'decision';
  const isPaperMode = isPaperFilterSubject(selectedLevel, selectedBoard, selectedSubject);
  const showMcqTheoryFilter =
    !isDecisionBranch &&
    !isEdexcelALevelPureMathSubject(selectedLevel, selectedBoard, selectedSubject);
  const showExtraPageOption = isEdexcelALevelPureMathSubject(selectedLevel, selectedBoard, selectedSubject);
  const availablePaperNumbers = getDefaultPaperOptions(selectedLevel, selectedBoard, selectedSubject).filter(n => availablePapers.has(n));
  const isAllPapersSelected = availablePaperNumbers.length > 0 && availablePaperNumbers.every(n => paperFilter.has(n));
  const selectedPaperSummary = isAllPapersSelected
    ? 'All'
    : paperFilter.size === 0
      ? 'No paper selected'
      : availablePaperNumbers.filter(n => paperFilter.has(n)).map(n => `P${n}`).join(', ');
  const availableYearNumbers = Array.from(availableYears).sort((a, b) => b - a);
  const isAllYearsSelected = availableYearNumbers.length > 0 && availableYearNumbers.every(year => yearFilter.has(year));
  const selectedYearSummary = isAllYearsSelected
    ? 'All years'
    : yearFilter.size === 0
      ? 'No year selected'
      : formatRangeSummary(availableYearNumbers.filter(year => yearFilter.has(year)));

  const availableMonthsArr = Array.from(availableMonths).sort();
  const isAllMonthsSelected = availableMonthsArr.length > 0 && (monthFilter.size === 0 || availableMonthsArr.every(m => monthFilter.has(m)));
  const selectedMonthSummary = isAllMonthsSelected ? 'All sessions' : availableMonthsArr.filter(m => monthFilter.has(m)).join(', ');

  const availableVariantsArr = Array.from(availableVariants).sort();
  const isAllVariantsSelected = availableVariantsArr.length > 0 && (variantFilter.size === 0 || availableVariantsArr.every(v => variantFilter.has(v)));
  const selectedVariantSummary = isAllVariantsSelected ? 'All variants' : availableVariantsArr.filter(v => variantFilter.has(v)).join(', ');

  const availableDifficultiesArr = Array.from(availableDifficulties).sort((a, b) => a - b);
  const showDifficultyFilter =
    availableDifficultiesArr.length > 0 ||
    isDifficultyFilterSubject(selectedLevel, selectedBoard, selectedSubject);
  const isAllDifficultiesSelected =
    availableDifficultiesArr.length > 0 &&
    availableDifficultiesArr.every(d => difficultyFilter.has(d));
  const selectedDifficultySummary =
    availableDifficultiesArr.length === 0
      ? 'Difficulty'
      : isAllDifficultiesSelected
        ? 'All difficulties'
        : difficultyFilter.size === 0
          ? 'No difficulty selected'
          : availableDifficultiesArr
              .filter(d => difficultyFilter.has(d))
              .map(formatDifficultyLabel)
              .join(', ');
  // Completed-question exclusion is now applied inside computeMatches *before*
  // limitFilter slices the result, so the max question count always applies last.
  const visibleTopicalQuiz = topicalQuiz;

  const setMcqFilter = (filter: 'all' | 'mcq' | 'theory') => {
    setLoadFeedback(null);
    setMcqFilterState(filter);
    updateQueryParams(checked, filter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter);
  };

  const togglePaperFilter = (paperNum: number | 'all') => {
    setLoadFeedback(null);
    if (paperNum === 'all') {
      const nextSet = isAllPapersSelected ? new Set<number>() : new Set<number>(availablePaperNumbers);
      setPaperFilterState(nextSet);
      updateQueryParams(checked, mcqFilter, nextSet, yearFilter, orderFilter, limitFilter, strictFilter);
      return;
    }
    const nextSet = new Set<number>(paperFilter);
    if (nextSet.has(paperNum)) nextSet.delete(paperNum);
    else nextSet.add(paperNum);
    setPaperFilterState(nextSet);
    updateQueryParams(checked, mcqFilter, nextSet, yearFilter, orderFilter, limitFilter, strictFilter);
  };

  const toggleYearFilter = (yearNum: number | 'all') => {
    setLoadFeedback(null);
    if (yearNum === 'all') {
      const nextSet = isAllYearsSelected ? new Set<number>() : new Set<number>(availableYearNumbers);
      setYearFilterState(nextSet);
      updateQueryParams(checked, mcqFilter, paperFilter, nextSet, orderFilter, limitFilter, strictFilter);
      return;
    }
    const nextSet = new Set<number>(yearFilter);
    if (nextSet.has(yearNum)) nextSet.delete(yearNum);
    else nextSet.add(yearNum);
    setYearFilterState(nextSet);
    updateQueryParams(checked, mcqFilter, paperFilter, nextSet, orderFilter, limitFilter, strictFilter);
  };

  const setOrderFilter = (order: 'newest' | 'oldest' | 'random') => {
    setOrderFilterState(order);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, order, limitFilter, strictFilter);
  };

  const setLimitFilter = (limit: string) => {
    setLimitFilterState(limit);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limit, strictFilter);
  };

  const setStrictFilter = (strict: boolean) => {
    setLoadFeedback(null);
    setStrictFilterState(strict);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strict, monthFilter, variantFilter);
  };

  const toggleMonthFilter = (month: string | 'all') => {
    setLoadFeedback(null);
    if (month === 'all') {
      const nextSet = isAllMonthsSelected ? new Set<string>() : new Set<string>(availableMonthsArr);
      setMonthFilterState(nextSet);
      updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, nextSet, variantFilter);
      return;
    }
    const nextSet = new Set<string>(monthFilter);
    if (nextSet.has(month)) nextSet.delete(month);
    else nextSet.add(month);
    setMonthFilterState(nextSet);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, nextSet, variantFilter);
  };

  const toggleVariantFilter = (variant: number | 'all') => {
    setLoadFeedback(null);
    if (variant === 'all') {
      const nextSet = isAllVariantsSelected ? new Set<number>() : new Set<number>(availableVariantsArr);
      setVariantFilterState(nextSet);
      updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, nextSet);
      return;
    }
    const nextSet = new Set<number>(variantFilter);
    if (nextSet.has(variant)) nextSet.delete(variant);
    else nextSet.add(variant);
    setVariantFilterState(nextSet);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, nextSet);
  };

  const toggleDifficultyFilter = (difficulty: number | 'all') => {
    setLoadFeedback(null);
    if (difficulty === 'all') {
      const nextSet = isAllDifficultiesSelected ? new Set<number>() : new Set<number>(availableDifficultiesArr);
      setDifficultyFilterState(nextSet);
      updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, variantFilter, nextSet);
      return;
    }
    const nextSet = new Set<number>(difficultyFilter);
    if (nextSet.has(difficulty)) nextSet.delete(difficulty);
    else nextSet.add(difficulty);
    setDifficultyFilterState(nextSet);
    updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, variantFilter, nextSet);
  };

  // ---------------------------------------------------------------------
  // Topic / subtopic checkbox handling
  // ---------------------------------------------------------------------
  const isTopicChecked = (cfg: SubjectConfig, unitName: string, topicName: string) => {
    const topicKey = makeKey(cfg.level, cfg.board, cfg.subject, unitName, topicName);
    const unitObj = cfg.units.find(u => u.unit === unitName);
    const topicObj = unitObj?.topics.find(t => t.topic === topicName);
    if (!topicObj) return false;
    if (topicObj.subtopics && topicObj.subtopics.length > 0) {
      return topicObj.subtopics.every(sub => checked.has(makeKey(cfg.level, cfg.board, cfg.subject, unitName, sub.subtopic)));
    }
    return checked.has(topicKey);
  };

  const isTopicPartiallyChecked = (cfg: SubjectConfig, unitName: string, topicName: string) => {
    const unitObj = cfg.units.find(u => u.unit === unitName);
    const topicObj = unitObj?.topics.find(t => t.topic === topicName);
    if (!topicObj?.subtopics || topicObj.subtopics.length === 0) return false;
    const subKeys = topicObj.subtopics.map(sub => makeKey(cfg.level, cfg.board, cfg.subject, unitName, sub.subtopic));
    const checkedCount = subKeys.filter(k => checked.has(k)).length;
    return checkedCount > 0 && checkedCount < subKeys.length;
  };

  const toggleTopic = (cfg: SubjectConfig, unitName: string, topicName: string) => {
    setLoadFeedback(null);
    const topicKey = makeKey(cfg.level, cfg.board, cfg.subject, unitName, topicName);
    const unitObj = cfg.units.find(u => u.unit === unitName);
    const topicObj = unitObj?.topics.find(t => t.topic === topicName);
    const newSet = new Set(checked);
    if (topicObj?.subtopics && topicObj.subtopics.length > 0) {
      const subKeys = topicObj.subtopics.map(sub => makeKey(cfg.level, cfg.board, cfg.subject, unitName, sub.subtopic));
      const allChecked = subKeys.every(k => newSet.has(k));
      if (allChecked) {
        subKeys.forEach(k => newSet.delete(k));
        newSet.delete(topicKey);
      } else {
        subKeys.forEach(k => newSet.add(k));
        newSet.add(topicKey);
      }
    } else {
      if (newSet.has(topicKey)) newSet.delete(topicKey);
      else newSet.add(topicKey);
    }
    setChecked(newSet);
    updateQueryParams(newSet, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter);
  };

  const toggleAllTopics = () => {
    const currentCfg = matches[0];
    if (!currentCfg) return;

    const allKeys: string[] = [];
    currentCfg.units.forEach(unit => {
      unit.topics.forEach(topic => {
        if (topic.subtopics && topic.subtopics.length > 0) {
          topic.subtopics.forEach(sub => {
            allKeys.push(makeKey(currentCfg.level, currentCfg.board, currentCfg.subject, unit.unit, sub.subtopic));
          });
        } else {
          allKeys.push(makeKey(currentCfg.level, currentCfg.board, currentCfg.subject, unit.unit, topic.topic));
        }
      });
    });

    const isAllSelected = allKeys.length > 0 && allKeys.every(k => checked.has(k));
    const newSet = new Set(checked);

    if (isAllSelected) {
      allKeys.forEach(k => newSet.delete(k));
    } else {
      allKeys.forEach(k => newSet.add(k));
    }

    setChecked(newSet);
    updateQueryParams(newSet, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, variantFilter);
  };

  const toggleSubtopic = (cfg: SubjectConfig, unitName: string, topicName: string, subtopicName: string) => {
    setLoadFeedback(null);
    const subKey = makeKey(cfg.level, cfg.board, cfg.subject, unitName, subtopicName);
    const topicKey = makeKey(cfg.level, cfg.board, cfg.subject, unitName, topicName);
    const unitObj = cfg.units.find(u => u.unit === unitName);
    const topicObj = unitObj?.topics.find(t => t.topic === topicName);
    const newSet = new Set(checked);
    if (newSet.has(subKey)) newSet.delete(subKey);
    else newSet.add(subKey);

    const subKeys = topicObj?.subtopics?.map(sub => makeKey(cfg.level, cfg.board, cfg.subject, unitName, sub.subtopic)) || [];
    if (subKeys.length > 0 && subKeys.every(k => newSet.has(k))) newSet.add(topicKey);
    else newSet.delete(topicKey);

    setChecked(newSet);
    updateQueryParams(newSet, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter);
  };

  const toggleExpanded = (cfg: SubjectConfig, unitName: string, topicName: string) => {
    const topicKey = makeKey(cfg.level, cfg.board, cfg.subject, unitName, topicName);
    const newSet = new Set(expanded);
    if (newSet.has(topicKey)) newSet.delete(topicKey);
    else newSet.add(topicKey);
    setExpanded(newSet);
  };

  const toggleUnitExpanded = (cfg: SubjectConfig, unitName: string) => {
    const unitKey = `${cfg.level}||${cfg.board}||${cfg.subject}||${unitName}`;
    const newSet = new Set(expandedUnits);
    if (newSet.has(unitKey)) newSet.delete(unitKey);
    else newSet.add(unitKey);
    setExpandedUnits(newSet);
  };

  // ---------------------------------------------------------------------
  // Load / export actions
  // ---------------------------------------------------------------------
  const getLoadFeedbackMessage = () => {
    if (checked.size === 0) {
      return 'Please select at least one topic before loading matching questions.';
    }
    if (isPaperMode && paperFilter.size === 0) {
      return 'Please select at least one paper before loading matching questions.';
    }
    if (yearFilter.size === 0) {
      return 'Please select at least one year before loading matching questions.';
    }
    if (availableDifficultiesArr.length > 0 && difficultyFilter.size === 0) {
      return 'Please select at least one difficulty before loading matching questions.';
    }
    return null;
  };

  const handleLoad = () => {
    const validationMessage = getLoadFeedbackMessage();
    setLoadFeedback(validationMessage);
    setHasLoadedOnce(true);

    if (validationMessage) {
      resetResults();
      setPickerCollapsed(false);
      setNeedLoad(false);
      return;
    }

    setCompletedQuestionSnapshot({
      enabled: excludeCompleted,
      paths: loadCompletedQuestions(),
    });

    localStorage.removeItem('quiz_annotations_topical');
    localStorage.removeItem('quiz_mcq_answers_topical');

    setLoadId(prev => prev + 1);
    setNeedLoad(true);
  };

  const handleExport = (type: 'questions' | 'markschemes', options?: { extraPage?: boolean; headerPage?: boolean; headerSize?: number; worksheet?: boolean; interleaveMs?: boolean; defaultFormat?: boolean; headerSeparatePage?: boolean }) => {
    // Get topics from localStorage if checked is empty
    const key = `topical_checked_${selectedLevel}_${selectedBoard}_${selectedSubject}`;
    const storedTopicsStr = localStorage.getItem(key);
    let storedTopics: Set<string> | null = null;
    if (storedTopicsStr) {
      try {
        const parsed = JSON.parse(storedTopicsStr);
        if (Array.isArray(parsed)) {
          storedTopics = new Set(parsed);
        }
      } catch (e) {
        console.error('Failed to parse stored topics', e);
      }
    }
    const exportTopics = checked.size > 0 ? checked : (storedTopics || checked);

    console.log('[Export] checked.size:', checked.size);
    console.log('[Export] storedTopics:', storedTopics);
    console.log('[Export] exportTopics.size:', exportTopics.size);
    console.log('[Export] exportTopics:', [...exportTopics]);

    const isDefault = options?.defaultFormat ?? defaultFormatEnabled;
    const activeWorksheet = isDefault ? true : (options?.worksheet ?? worksheetEnabled);
    const activeHeaderPage = isDefault ? true : (options?.headerPage ?? headerPageEnabled);
    const activeHeaderSize = isDefault ? 25 : (options?.headerSize ?? headerSize);
    const activeInterleaveMs = isDefault ? false : (options?.interleaveMs ?? interleaveMsEnabled);
    const activeExtraPage = isDefault ? false : (options?.extraPage ?? extraPageEnabled);
    const activeHeaderSeparatePage = isDefault ? false : (!activeWorksheet && activeHeaderPage ? (options?.headerSeparatePage ?? headerSeparatePageEnabled) : false);

    downloadMergedTopicalPDFs(
      type,
      visibleTopicalQuiz,
      exportTopics,
      { level: selectedLevel, board: selectedBoard, subject: selectedSubject },
      {
        onStart: () => setIsExporting(true),
        onProgress: progress => setExportProgress(progress),
        onDone: () => {
          setIsExporting(false);
          setExportProgress(null);
        },
        onError: message => alert(message),
      },
      {
        extraPage: activeExtraPage,
        headerPage: activeHeaderPage,
        headerSize: activeHeaderSize,
        worksheet: activeWorksheet,
        interleaveMs: activeInterleaveMs,
        headerSeparatePage: activeHeaderSeparatePage,
      },
      {
        papers: Array.from(paperFilter),
        years: Array.from(yearFilter),
        order: orderFilter,
        strict: strictFilter,
        questionType: mcqFilter,
        limit: limitFilter,
        months: Array.from(monthFilter),
        variants: Array.from(variantFilter),
        difficulties: availableDifficultiesArr.length > 0
          ? (isAllDifficultiesSelected ? [] : Array.from(difficultyFilter).sort((a, b) => a - b))
          : undefined,
      }
    );
  };

  useEffect(() => {
    if (checked.size > 0) {
      computeAvailableFilters({ configs, checked, matches, strict: strictFilter });
    } else {
      setAvailableFilters({ hasMCQ: true, hasTheory: true });
      setAvailablePapers(new Set(getDefaultPaperOptions(selectedLevel, selectedBoard, selectedSubject)));
      setAvailableYears(new Set());
      setAvailableMonths(new Set());
      setAvailableVariants(new Set());
      setAvailableDifficulties(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked, matches, configs, selectedBoard, selectedLevel, selectedSubject, strictFilter]);

  useEffect(() => {
    if (
      !showMcqTheoryFilter ||
      (mcqFilter === 'mcq' && !availableFilters.hasMCQ) ||
      (mcqFilter === 'theory' && !availableFilters.hasTheory)
    ) {
      setMcqFilter('all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableFilters, mcqFilter, showMcqTheoryFilter]);

  useEffect(() => {
    if (!isPaperMode || checked.size === 0 || availablePapers.size === 0 || paperFilter.size === 0) return;
    const stillValid = Array.from(paperFilter).filter(p => availablePapers.has(p));
    if (stillValid.length !== paperFilter.size) {
      const newSet = new Set(stillValid);
      setPaperFilterState(newSet);
      updateQueryParams(checked, mcqFilter, newSet, yearFilter, orderFilter, limitFilter, strictFilter);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availablePapers, checked, isPaperMode, mcqFilter, paperFilter, yearFilter, strictFilter]);

  useEffect(() => {
    if (availableYears.size === 0) return;
    const params = new URLSearchParams(location.search);
    const yearsParam = params.get('years');
    if (!yearsParam || yearsParam === 'all' || yearFilter.size === 0) {
      setYearFilterState(new Set(availableYears));
    } else {
      const stillValid = Array.from(yearFilter).filter(year => availableYears.has(year));
      if (stillValid.length !== yearFilter.size) {
        const newSet = new Set(stillValid);
        setYearFilterState(newSet);
        updateQueryParams(checked, mcqFilter, paperFilter, newSet, orderFilter, limitFilter, strictFilter);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableYears]);

  useEffect(() => {
    if (availableDifficulties.size === 0) {
      setDifficultyFilterState(new Set());
      return;
    }
    const params = new URLSearchParams(location.search);
    const diffParam = params.get('difficulty');
    if (!diffParam || diffParam === 'all' || difficultyFilter.size === 0) {
      setDifficultyFilterState(new Set(availableDifficulties));
    } else {
      const stillValid = Array.from(difficultyFilter).filter(d => availableDifficulties.has(d));
      if (stillValid.length !== difficultyFilter.size) {
        const newSet = new Set(stillValid);
        setDifficultyFilterState(newSet);
        updateQueryParams(checked, mcqFilter, paperFilter, yearFilter, orderFilter, limitFilter, strictFilter, monthFilter, variantFilter, newSet);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableDifficulties]);

  useEffect(() => {
    if (!needLoad) return;

    const runLoad = async () => {
      const parsedLimit = parseInt(limitFilter, 10);
      const limitVal = !isNaN(parsedLimit) ? parsedLimit : null;
      const results = await computeMatches({
        configs,
        checked,
        matches,
        mcqFilter,
        paperFilter,
        yearFilter,
        isPaperMode,
        strict: strictFilter,
        orderFilter,
        limitFilter: limitVal,
        monthFilter,
        variantFilter,
        difficultyFilter,
        excludeCompletedPaths: completedQuestionSnapshot.enabled ? completedQuestionSnapshot.paths : undefined,
      });
      setNeedLoad(false);

      if (results.length === 0) {
        setLoadFeedback('This combination does not match any paper. Please contact learnmates.share@gmail.com if you think something is wrong.');
        setPickerCollapsed(false);
      } else {
        setLoadFeedback(null);
        setPickerCollapsed(true);
        // Persist selected topics for export cover page
        const key = `topical_checked_${selectedLevel}_${selectedBoard}_${selectedSubject}`;
        localStorage.setItem(key, JSON.stringify([...checked]));
        console.log('[Load] Saved to localStorage:', key, [...checked]);
        // Log search event to Supabase (non-blocking)
        void logTopicalSearch({
          level: selectedLevel,
          board: selectedBoard,
          subject: selectedSubject,
          topics: Array.from(checked),
          resultCount: results.length,
        });
      }
    };

    void runLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needLoad, checked, matches, mcqFilter, paperFilter, yearFilter, configs, isPaperMode, orderFilter, limitFilter, strictFilter, monthFilter, variantFilter, difficultyFilter]);

  // ---------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------
  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <Helmet>
        <title>Topical Questions Generator | Learnmates</title>
        <meta name="description" content="Generate topical questions from structured IGCSE/A Level configuration, with filtered past paper questions and downloadable PDFs." />
        <meta name="keywords" content="Learnmates, topical questions, past papers, IGCSE, A Level, curriculum, practice questions, exam preparation" />
        <meta property="og:title" content="Topical Questions Generator | Learnmates" />
        <meta property="og:description" content="Generate topical questions from structured IGCSE/A Level configuration, with filtered past paper questions and downloadable PDFs." />
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://www.learnmates.org/topicals" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Topical Questions Generator | Learnmates" />
        <meta name="twitter:description" content="Generate topical questions from structured IGCSE/A Level configuration, with filtered past paper questions and downloadable PDFs." />
      </Helmet>

      <motion.div variants={itemVariants}>
        <h1 className="text-2xl font-bold mb-4">Topical questions Generator</h1>
        <p className="mb-6 text-gray-700 dark:text-gray-300">Choose a level, board and subject from the dropdowns.</p>
      </motion.div>

      <div className="mb-8 bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
        <LevelBoardSubjectPicker
          levels={levels}
          selectedLevel={selectedLevel}
          onLevelChange={setSelectedLevel}
          boardsForLevel={boardsForLevel}
          selectedBoard={selectedBoard}
          onBoardChange={setSelectedBoard}
          subjectsForLevelBoard={subjectsForLvlBoard}
          selectedSubject={selectedSubject}
          onSubjectChange={handleSubjectChange}
        />

        {showMathBranchSwitcher && (
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
            <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Branch</span>
            <div
              className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1 dark:border-gray-700 dark:bg-gray-900"
              role="group"
              aria-label="Choose mathematics branch"
            >
              {EDEXCEL_MATH_BRANCHES.map(branch => (
                <button
                  key={branch}
                  type="button"
                  onClick={() => setSelectedSubject(branch)}
                  aria-pressed={selectedSubject === branch}
                  className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                    selectedSubject === branch
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-700 hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-gray-700'
                  }`}
                >
                  {branch}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {!selectedLevel || !selectedBoard || !selectedSubject ? (
        <p className="text-gray-500">Please select a level, board, and subject to get started.</p>
      ) : matches.length === 0 ? (
        <p className="text-gray-500">No configuration exists for the selected combination.</p>
      ) : (
        matches.map((cfg, idx) => {
          const selectedTopicsCount = cfg.units.reduce((unitAcc, unit) => {
            const countInUnit = unit.topics.reduce((topicAcc, topic) => {
              const topicKey = makeKey(cfg.level, cfg.board, cfg.subject, unit.unit, topic.topic);
              const hasSubtopics = topic.subtopics && topic.subtopics.length > 0;
              if (hasSubtopics) {
                const selectedSubtopicsCount = (topic.subtopics || []).filter(sub =>
                  checked.has(makeKey(cfg.level, cfg.board, cfg.subject, unit.unit, sub.subtopic))
                ).length;
                return topicAcc + selectedSubtopicsCount;
              }
              return topicAcc + (checked.has(topicKey) ? 1 : 0);
            }, 0);
            return unitAcc + countInUnit;
          }, 0);
          const hasAnySelectedTopics = selectedTopicsCount > 0;

          const showUnitTags = cfg.units.length > 1;

          const allTopicKeys: string[] = [];
          cfg.units.forEach(unit => {
            unit.topics.forEach(topic => {
              if (topic.subtopics && topic.subtopics.length > 0) {
                topic.subtopics.forEach(sub => {
                  allTopicKeys.push(makeKey(cfg.level, cfg.board, cfg.subject, unit.unit, sub.subtopic));
                });
              } else {
                allTopicKeys.push(makeKey(cfg.level, cfg.board, cfg.subject, unit.unit, topic.topic));
              }
            });
          });
          const isAllTopicsSelected = allTopicKeys.length > 0 && allTopicKeys.every(k => checked.has(k));

          return (
            <div key={idx} className="mt-8">
              <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                <div className="min-w-0 flex-1">
                  <FilterBar
                    onLoad={handleLoad}
                    isPaperMode={isPaperMode}
                    showMcqTheoryFilter={showMcqTheoryFilter}
                    mcqFilter={mcqFilter}
                    onMcqFilterChange={setMcqFilter}
                    availableFilters={availableFilters}
                    availablePaperNumbers={availablePaperNumbers}
                    paperFilter={paperFilter}
                    isAllPapersSelected={isAllPapersSelected}
                    selectedPaperSummary={selectedPaperSummary}
                    onTogglePaper={togglePaperFilter}
                    availableYears={availableYearNumbers}
                    yearFilter={yearFilter}
                    isAllYearsSelected={isAllYearsSelected}
                    selectedYearSummary={selectedYearSummary}
                    onToggleYear={toggleYearFilter}
                    orderFilter={orderFilter}
                    onOrderFilterChange={setOrderFilter}
                    limitFilter={limitFilter}
                    onLimitFilterChange={setLimitFilter}
                    strict={strictFilter}
                    onStrictChange={setStrictFilter}
                    excludeCompleted={excludeCompleted}
                    onExcludeCompletedChange={setExcludeCompleted}
                    availableMonths={availableMonthsArr}
                    monthFilter={monthFilter}
                    isAllMonthsSelected={isAllMonthsSelected}
                    selectedMonthSummary={selectedMonthSummary}
                    onToggleMonth={toggleMonthFilter}
                    availableVariants={availableVariantsArr}
                    variantFilter={variantFilter}
                    isAllVariantsSelected={isAllVariantsSelected}
                    selectedVariantSummary={selectedVariantSummary}
                    onToggleVariant={toggleVariantFilter}
                    showDifficultyFilter={showDifficultyFilter}
                    availableDifficulties={availableDifficultiesArr}
                    difficultyFilter={difficultyFilter}
                    isAllDifficultiesSelected={isAllDifficultiesSelected}
                    selectedDifficultySummary={selectedDifficultySummary}
                    onToggleDifficulty={toggleDifficultyFilter}
                    hasSelectedTopics={hasAnySelectedTopics}
                  />
                </div>

              </div>

              <div className="md:border-t md:pt-6">
                <div className="flex flex-col md:flex-row justify-start md:gap-6 md:min-h-screen">
                  {/* topic picker column: collapses to a summary strip once results are loaded */}
                  <div
                    className={`w-full mb-6 md:mb-0 transition-all duration-300 ease-in-out ${pickerCollapsed ? 'md:w-0 md:overflow-hidden' : 'md:w-2/6'
                      }`}
                  >
                    <TopicPickerPanel
                      cfg={cfg}
                      checked={checked}
                      expanded={expanded}
                      expandedUnits={expandedUnits}
                      isTopicChecked={isTopicChecked}
                      isTopicPartiallyChecked={isTopicPartiallyChecked}
                      toggleTopic={toggleTopic}
                      toggleSubtopic={toggleSubtopic}
                      toggleExpanded={toggleExpanded}
                      toggleUnitExpanded={toggleUnitExpanded}
                      selectedTopicsCount={selectedTopicsCount}
                      hasAnySelectedTopics={hasAnySelectedTopics}
                      collapsed={pickerCollapsed}
                      onToggleAllTopics={toggleAllTopics}
                      isAllTopicsSelected={isAllTopicsSelected}
                    />
                  </div>

                  {/* viewer column: grows to fill the space the picker gave up */}
                  <div className="w-full md:flex-1 md:min-w-0 md:ml-0 pt-6 md:pt-0 transition-all duration-300 ease-in-out">
                    <MatchesViewerPanel
                      topicalQuiz={visibleTopicalQuiz}
                      hasLoadedOnce={hasLoadedOnce}
                      loadingProgress={loadingProgress}
                      showUnitTags={showUnitTags}
                      onExport={handleExport}
                      onTogglePicker={() => setPickerCollapsed(prev => !prev)}
                      pickerCollapsed={pickerCollapsed}
                      loadFeedback={loadFeedback}
                      showExtraPageOption={showExtraPageOption}
                      extraPageEnabled={extraPageEnabled}
                      onExtraPageToggle={enabled => setExportPreference('extraPageEnabled', enabled)}
                      showHeaderOptions={true}
                      headerPageEnabled={headerPageEnabled}
                      onHeaderPageToggle={enabled => setExportPreference('headerPageEnabled', enabled)}
                      headerSize={headerSize}
                      onHeaderSizeChange={size => setExportPreference('headerSize', size)}
                      showWorksheetOption={true}
                      worksheetEnabled={worksheetEnabled}
                      onWorksheetToggle={handleWorksheetToggle}
                      interleaveMsEnabled={interleaveMsEnabled}
                      onInterleaveMsToggle={enabled => setExportPreference('interleaveMsEnabled', enabled)}
                      defaultFormatEnabled={defaultFormatEnabled}
                      onDefaultFormatToggle={handleDefaultFormatToggle}
                      headerSeparatePageEnabled={headerSeparatePageEnabled}
                      onHeaderSeparatePageToggle={enabled => setExportPreference('headerSeparatePageEnabled', enabled)}
                      loadId={loadId}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })
      )}

      {isExporting && exportProgress && (
        <div
          className="fixed bottom-5 right-5 z-50 w-[min(22rem,calc(100vw-2.5rem))] overflow-hidden rounded-lg border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-700 dark:bg-gray-800 sm:p-5"
          role="status"
          aria-live="polite"
          style={{ animation: 'export-toast-enter 300ms ease-out both' }}
        >
          <style>{`
            @keyframes export-toast-enter {
              from { transform: translateY(10px); opacity: 0; }
              to { transform: translateY(0); opacity: 1; }
            }
            @keyframes export-spin {
              to { transform: rotate(360deg); }
            }
            @keyframes export-sweep {
              from { transform: translateX(-100%); }
              to { transform: translateX(280%); }
            }
            @media (prefers-reduced-motion: reduce) {
              .export-motion { animation: none !important; }
            }
          `}</style>
          <div className="flex items-center gap-3">
            <div
              className="export-motion h-6 w-6 shrink-0 rounded-full border-[3px] border-gray-200 border-t-blue-600 dark:border-gray-600 dark:border-t-blue-400"
              style={{ animation: 'export-spin 850ms linear infinite' }}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="mb-1 text-sm font-semibold text-gray-900 dark:text-gray-100 sm:text-base">Creating PDF</div>
              <div className="text-xs text-gray-600 dark:text-gray-400 sm:text-sm">
                Merging {exportProgress.current} / {exportProgress.total}...
              </div>
            </div>
          </div>
          <div className="mt-4 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
            <div
              className="export-motion h-full w-1/3 rounded-full bg-blue-600 dark:bg-blue-400"
              style={{ animation: 'export-sweep 1.5s ease-in-out infinite' }}
            />
          </div>
        </div>
      )}
    </motion.div>
  );
};



export default TopicalPages;
