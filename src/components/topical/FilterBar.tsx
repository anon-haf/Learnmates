import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { btnPrimary, btnToggleBase, btnToggleActive, btnToggleInactive } from './ui';
import Dropdown from './Dropdown';
import { Filter, Info } from 'lucide-react';
import { formatDifficultyLabel, getDifficultyDotClass } from '../../utils/topicalHelpers';
interface FilterBarProps {
  onLoad: () => void;
  isPaperMode: boolean;
  showMcqTheoryFilter?: boolean;

  // MCQ / Theory mode
  mcqFilter: 'all' | 'mcq' | 'theory';
  onMcqFilterChange: (filter: 'all' | 'mcq' | 'theory') => void;
  availableFilters: { hasMCQ: boolean; hasTheory: boolean };

  // Paper mode
  availablePaperNumbers: number[];
  paperFilter: Set<number>;
  isAllPapersSelected: boolean;
  selectedPaperSummary: string;
  onTogglePaper: (paperNum: number | 'all') => void;

  // Year mode
  availableYears: number[];
  yearFilter: Set<number>;
  isAllYearsSelected: boolean;
  selectedYearSummary: string;
  onToggleYear: (year: number | 'all') => void;

  // Strict mode: only questions covering exclusively the selected topics
  strict?: boolean;
  onStrictChange?: (strict: boolean) => void;

  // Completed-question mode
  excludeCompleted?: boolean;
  onExcludeCompletedChange?: (excludeCompleted: boolean) => void;

  // Order & Limit
  orderFilter?: 'newest' | 'oldest' | 'random';
  onOrderFilterChange?: (order: 'newest' | 'oldest' | 'random') => void;
  limitFilter?: string;
  onLimitFilterChange?: (limit: string) => void;

  // Month mode
  availableMonths?: string[];
  monthFilter?: Set<string>;
  isAllMonthsSelected?: boolean;
  selectedMonthSummary?: string;
  onToggleMonth?: (month: string | 'all') => void;

  // Variant mode
  availableVariants?: number[];
  variantFilter?: Set<number>;
  isAllVariantsSelected?: boolean;
  selectedVariantSummary?: string;
  onToggleVariant?: (variant: number | 'all') => void;

  // Difficulty mode
  showDifficultyFilter?: boolean;
  availableDifficulties?: number[];
  difficultyFilter?: Set<number>;
  isAllDifficultiesSelected?: boolean;
  selectedDifficultySummary?: string;
  onToggleDifficulty?: (difficulty: number | 'all') => void;

  hasSelectedTopics?: boolean;
}

const McqTheoryToggle: React.FC<{
  mcqFilter: 'all' | 'mcq' | 'theory';
  onChange: (f: 'all' | 'mcq' | 'theory') => void;
  availableFilters: { hasMCQ: boolean; hasTheory: boolean };
}> = ({ mcqFilter, onChange, availableFilters }) => {
  const options: { key: 'all' | 'mcq' | 'theory'; label: string; disabled?: boolean }[] = [
    { key: 'all', label: 'All' },
    { key: 'mcq', label: 'MCQ', disabled: !availableFilters.hasMCQ },
    { key: 'theory', label: 'Theory', disabled: !availableFilters.hasTheory },
  ];

  return (
    <div className="inline-flex gap-2" role="group" aria-label="Filter by MCQ or theory">
      {options.map(opt => (
        <button
          key={opt.key}
          type="button"
          disabled={opt.disabled}
          onClick={() => onChange(opt.key)}
          className={`${btnToggleBase} ${mcqFilter === opt.key ? btnToggleActive : btnToggleInactive}`}
          title={opt.disabled ? `No ${opt.label.toLowerCase()} questions in current selection` : undefined}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
};

const StrictToggle: React.FC<{
  strict: boolean;
  onChange: (strict: boolean) => void;
}> = ({ strict, onChange }) => {
  return (
    <button
      type="button"
      onClick={() => onChange(!strict)}
      className={`${btnToggleBase} ${strict ? btnToggleActive : btnToggleInactive} rounded-lg`}
      title="Strict mode: only show questions that cover exclusively the selected topics"
      aria-pressed={strict}
    >
      Strict
    </button>
  );
};

const CompletedToggle: React.FC<{
  excludeCompleted: boolean;
  onChange: (excludeCompleted: boolean) => void;
}> = ({ excludeCompleted, onChange }) => {
  return (
    <button
      type="button"
      onClick={() => onChange(!excludeCompleted)}
      className={`${btnToggleBase} ${excludeCompleted ? btnToggleActive : btnToggleInactive} rounded-lg`}
      title="Hide questions you have marked as completed"
      aria-pressed={excludeCompleted}
    >
      Exclude completed
    </button>
  );
};

const FilterBar: React.FC<FilterBarProps> = ({
  onLoad,
  isPaperMode,
  showMcqTheoryFilter = true,
  mcqFilter,
  onMcqFilterChange,
  availableFilters,
  availablePaperNumbers,
  paperFilter,
  isAllPapersSelected,
  selectedPaperSummary,
  onTogglePaper,
  availableYears,
  yearFilter,
  isAllYearsSelected,
  selectedYearSummary,
  onToggleYear,
  strict,
  onStrictChange,
  excludeCompleted,
  onExcludeCompletedChange,
  orderFilter,
  onOrderFilterChange,
  limitFilter,
  onLimitFilterChange,
  availableMonths,
  monthFilter,
  isAllMonthsSelected,
  selectedMonthSummary,
  onToggleMonth,
  availableVariants,
  variantFilter,
  isAllVariantsSelected,
  selectedVariantSummary,
  onToggleVariant,
  showDifficultyFilter = false,
  availableDifficulties,
  difficultyFilter,
  isAllDifficultiesSelected,
  selectedDifficultySummary,
  onToggleDifficulty,
  hasSelectedTopics,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showDifficultyInfo, setShowDifficultyInfo] = useState(false);
  const difficultyInfoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showDifficultyInfo) return;
    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (difficultyInfoRef.current && !difficultyInfoRef.current.contains(event.target as Node)) {
        setShowDifficultyInfo(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showDifficultyInfo]);
  // Only clip while the expand/collapse height animation runs. Once settled we
  // must allow overflow, otherwise the absolutely-positioned Month/Variant
  // dropdown panels get clipped by this wrapper.
  const [advancedAnimating, setAdvancedAnimating] = useState(false);
  const hasAdvancedFilters = Boolean(
    onStrictChange || onExcludeCompletedChange || onToggleMonth || onToggleVariant,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
      <button className={btnPrimary} onClick={onLoad}>
          Load matching questions
        </button>

      {isPaperMode ? (
        <Dropdown
          multi
          showAllOption
          buttonLabel={selectedPaperSummary}
          allSelected={isAllPapersSelected}
          onToggleAll={() => onTogglePaper('all')}
          options={availablePaperNumbers.map(n => ({ value: n, label: `P${n}` }))}
          selected={paperFilter}
          onToggle={n => onTogglePaper(Number(n))}
          className="max-w-[280px] shrink-0"
          title="Filter matches by paper"
        />
      ) : showMcqTheoryFilter ? (
        <McqTheoryToggle mcqFilter={mcqFilter} onChange={onMcqFilterChange} availableFilters={availableFilters} />
      ) : null}

      <Dropdown
        multi
        showAllOption
        buttonLabel={selectedYearSummary}
        allSelected={isAllYearsSelected}
        onToggleAll={() => onToggleYear('all')}
        options={availableYears.map(year => ({ value: year, label: String(year) }))}
        selected={yearFilter}
        onToggle={year => onToggleYear(Number(year))}
        className="max-w-[350px] shrink-0"
        disabled={availableYears.length === 0}
        title={
          yearFilter.size > 0
            ? `Filter matches by year (${availableYears.filter(y => yearFilter.has(y)).sort((a, b) => a - b).join(', ')})`
            : 'Filter matches by year'
        }
      />

      {showDifficultyFilter && onToggleDifficulty && (
        <div className="relative inline-flex items-center gap-1 shrink-0" ref={difficultyInfoRef}>
          <Dropdown
            multi
            showAllOption
            buttonLabel={selectedDifficultySummary || 'All difficulties'}
            allSelected={isAllDifficultiesSelected || false}
            onToggleAll={() => onToggleDifficulty('all')}
            options={(availableDifficulties || []).map(d => ({
              value: d,
              label: formatDifficultyLabel(d),
              dotClassName: getDifficultyDotClass(d),
            }))}
            selected={difficultyFilter || new Set()}
            onToggle={d => onToggleDifficulty(Number(d))}
            className="max-w-[260px] shrink-0"
            disabled={!availableDifficulties || availableDifficulties.length === 0}
            title={
              difficultyFilter && difficultyFilter.size > 0
                ? `Filter matches by difficulty (${(availableDifficulties || []).filter(d => difficultyFilter.has(d)).map(formatDifficultyLabel).join(', ')})`
                : 'Filter matches by difficulty'
            }
          />
          <button
            type="button"
            onClick={() => setShowDifficultyInfo(prev => !prev)}
            aria-label="Difficulty rating note"
            aria-expanded={showDifficultyInfo}
            title="About difficulty ratings"
            className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
              showDifficultyInfo
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
                : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-800'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
          {showDifficultyInfo && (
            <div
              role="note"
              className="absolute right-0 sm:left-0 sm:right-auto top-full z-40 mt-2 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-3 text-xs leading-relaxed text-gray-700 shadow-lg dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
            >
              <p className="font-semibold text-gray-900 dark:text-gray-100 mb-1">
                Relative difficulty
              </p>
              <p>
                Difficulty (<span className="text-emerald-600 dark:text-emerald-400 font-medium">Easy</span>,{' '}
                <span className="text-amber-600 dark:text-amber-400 font-medium">Medium</span>,{' '}
                <span className="text-red-600 dark:text-red-400 font-medium">Hard</span>) is relative to this paper and subject, not an objective rating.
              </p>
            </div>
          )}
        </div>
      )}

      {onOrderFilterChange && (
        <Dropdown
          buttonLabel={
            orderFilter === 'oldest'
              ? 'Old → new'
              : orderFilter === 'random'
                ? 'Random / shuffle'
                : 'New → old'
          }
          options={[
            { value: 'newest', label: 'New → old' },
            { value: 'oldest', label: 'Old → new' },
            { value: 'random', label: 'Random / shuffle' },
          ]}
          selectedValue={orderFilter || 'newest'}
          onSelect={value => onOrderFilterChange(value as 'newest' | 'oldest' | 'random')}
          className="min-w-[140px] shrink-0"
          title="Order of matching questions"
        />
      )}

      {onLimitFilterChange && (
        <input
          type="number"
          min="1"
          placeholder="Max"
          className="lm-number-input h-9 w-20 shrink-0 rounded-lg border border-gray-300 bg-white px-2 text-center text-sm text-gray-700 placeholder:text-gray-400 transition-colors hover:border-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:placeholder:text-gray-500 dark:hover:border-gray-600"
          value={limitFilter}
          onChange={(e) => {
            const val = e.target.value;
            if (val === '' || (Number(val) >= 1 && !val.includes('-'))) {
              onLimitFilterChange(val);
            }
          }}
          title="Leave empty to show all matches"
        />
      )}

      {hasAdvancedFilters && (
        <motion.button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          whileTap={{ scale: 0.95 }}
          className={`${btnToggleBase} ${showAdvanced ? btnToggleActive : btnToggleInactive} rounded-lg flex items-center gap-1.5`}
          title="Toggle advanced filters"
        >
          <Filter className="w-4 h-4" />
          Advanced
          <svg className={`w-3 h-3 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </motion.button>
      )}
      </div>

      <AnimatePresence>
      {showAdvanced && hasAdvancedFilters && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          onAnimationStart={() => setAdvancedAnimating(true)}
          onAnimationComplete={() => setAdvancedAnimating(false)}
          className={advancedAnimating ? 'overflow-hidden' : 'overflow-visible'}
        >
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/40">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Advanced filters
            </span>
            {onStrictChange && (
              <StrictToggle
                strict={strict || false}
                onChange={onStrictChange}
              />
            )}
            {onExcludeCompletedChange && (
              <CompletedToggle
                excludeCompleted={excludeCompleted || false}
                onChange={onExcludeCompletedChange}
              />
            )}

            {!hasSelectedTopics ? (
              <span className="text-sm text-gray-500 dark:text-gray-400">
                Please choose a topic first to see available months and variants.
              </span>
            ) : (
              <>
                {onToggleMonth && availableMonths && availableMonths.length > 0 && (
                  <Dropdown
                    multi
                    showAllOption
                    buttonLabel={selectedMonthSummary || 'Months'}
                    allSelected={isAllMonthsSelected || false}
                    onToggleAll={() => onToggleMonth('all')}
                    options={availableMonths.map(m => ({ value: m, label: m }))}
                    selected={monthFilter?.size ? monthFilter : new Set(availableMonths)}
                    onToggle={m => onToggleMonth(m as string)}
                    className="max-w-[280px] shrink-0"
                    title={
                      (monthFilter && monthFilter.size > 0)
                        ? `Filter matches by month (${availableMonths.filter(m => monthFilter.has(m)).join(', ')})`
                        : 'Filter matches by month'
                    }
                  />
                )}

                {onToggleVariant && availableVariants && availableVariants.length > 0 && (
                  <Dropdown
                    multi
                    showAllOption
                    buttonLabel={selectedVariantSummary || 'Variants'}
                    allSelected={isAllVariantsSelected || false}
                    onToggleAll={() => onToggleVariant('all')}
                    options={availableVariants.map(v => ({ value: v, label: `Variant ${v}` }))}
                    selected={variantFilter?.size ? variantFilter : new Set(availableVariants)}
                    onToggle={v => onToggleVariant(Number(v))}
                    className="max-w-[280px] shrink-0"
                    title={
                      (variantFilter && variantFilter.size > 0)
                        ? `Filter matches by variant (${availableVariants.filter(v => variantFilter.has(v)).sort((a, b) => a - b).join(', ')})`
                        : 'Filter matches by variant'
                    }
                  />
                )}
              </>
            )}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
};

export default FilterBar;
