import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Loader2, MessageSquare, Sparkles, X } from 'lucide-react';
import { parseTopicalCheck, parseTopicalExplanation } from '../utils/topicalExplanation';
import { MARK_ALL_CREDITS } from '../utils/markingChecks';
import TopicalExplanationSections from './topical/TopicalExplanationSections';

export interface FullPaperCheckQuestionItem {
  id: string;
  questionNumber: number | null;
  isMcq: boolean;
  hasMarkScheme: boolean;
}

interface FullPaperCheckPanelProps {
  questions: FullPaperCheckQuestionItem[];
  canCheck: boolean;
  /** Why marking could not start, for example not being signed in. */
  notice?: string | null;
  /** Daily usage, shown above the questions. */
  usageIndicator?: React.ReactNode;
  results: Record<string, string>;
  errors: Record<string, string>;
  checkingIds: Set<string>;
  isCheckingAll: boolean;
  onCheckAll: () => void;
  onCheckOne?: (questionId: string, index: number, force?: boolean) => void;
  explanations?: Record<string, string>;
  explanationErrors?: Record<string, string>;
  explainingId?: string | null;
  onExplainOne?: (questionId: string, index: number) => void;
  onClose?: () => void;
  surface?: 'light' | 'dark';
}

function computeTotalMark(answer: string): string | null {
  const parsed = parseTopicalCheck(answer);
  let gained = 0;
  let total = 0;
  let hasAny = false;
  for (const section of parsed.sections) {
    if (!section.mark) continue;
    const match = section.mark.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (!match) continue;
    gained += Number(match[1]);
    total += Number(match[2]);
    hasAny = true;
  }
  if (!hasAny) return null;
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  return `${fmt(gained)} / ${fmt(total)}`;
}

function getMarkBadgeClass(mark: string): string {
  const match = mark.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (!match) return 'bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200';
  const gained = Number(match[1]);
  const total = Number(match[2]);
  if (total > 0 && gained >= total) {
    return 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200';
  }
  if (gained > 0) {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200';
  }
  return 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200';
}

const FullPaperCheckPanel: React.FC<FullPaperCheckPanelProps> = ({
  questions,
  canCheck,
  notice = null,
  usageIndicator = null,
  results,
  errors,
  checkingIds,
  isCheckingAll,
  onCheckAll,
  onCheckOne,
  explanations = {},
  explanationErrors = {},
  explainingId = null,
  onExplainOne,
  onClose,
  surface = 'light',
}) => {
  const [activeTab, setActiveTab] = useState<'check' | 'explain'>(canCheck ? 'check' : 'explain');
  const effectiveTab = canCheck ? activeTab : 'explain';
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const checkedCount = useMemo(
    () => questions.filter(q => Boolean(results[q.id])).length,
    [questions, results],
  );

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const markAllLabel = questions.some(q => !q.isMcq && results[q.id]) ? 'Re-mark All' : 'Mark All';
  const isDark = surface === 'dark';

  return (
    <div
      className={`flex flex-col flex-1 min-h-0 overflow-hidden ${
        isDark
          ? 'bg-[#0a1628] text-gray-100'
          : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
      }`}
    >
      {/* Panel Header */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-2.5 border-b shrink-0 ${
          isDark
            ? 'border-[#1a2d47] bg-[#0a1628]'
            : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-4 w-4 text-blue-400 shrink-0" />
          <h3 className="text-sm font-semibold truncate">Nibras</h3>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {effectiveTab === 'check' && canCheck && (
            <button
              type="button"
              onClick={onCheckAll}
              disabled={isCheckingAll || questions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              title={`Mark all questions in this paper (${MARK_ALL_CREDITS} credits)`}
            >
              {isCheckingAll ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Marking…</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>{markAllLabel} · {MARK_ALL_CREDITS} credits</span>
                </>
              )}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Nibras"
              title="Close Nibras"
              className={`rounded-md p-1 transition-colors ${
                isDark
                  ? 'text-gray-400 hover:bg-gray-800 hover:text-white'
                  : 'text-gray-500 hover:bg-gray-200 dark:text-gray-400 dark:hover:bg-gray-700'
              }`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tool Tabs: Check / Explain / Future Paper Chat */}
      <div
        className={`flex items-center gap-1 px-3 py-2 border-b shrink-0 ${
          isDark
            ? 'border-[#1a2d47] bg-[#0d1b2f]'
            : 'border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/60'
        }`}
      >
        {canCheck && (
          <button
            type="button"
            onClick={() => setActiveTab('check')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              effectiveTab === 'check'
                ? 'bg-emerald-600 text-white'
                : isDark
                  ? 'text-gray-300 hover:bg-gray-800'
                  : 'text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-800'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>Check ({checkedCount}/{questions.length})</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('explain')}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
            effectiveTab === 'explain'
              ? 'bg-blue-600 text-white'
              : isDark
                ? 'text-gray-300 hover:bg-gray-800'
                : 'text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-800'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Explain</span>
        </button>
        <button
          type="button"
          disabled
          title="Chat with AI about this paper (coming soon)"
          className={`ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium opacity-50 cursor-not-allowed ${
            isDark ? 'text-gray-400' : 'text-gray-500 dark:text-gray-400'
          }`}
        >
          <MessageSquare className="h-3 w-3" />
          <span>Chat</span>
          <span className="rounded bg-gray-600/30 px-1 py-0.2 text-[9px] uppercase tracking-wide">Soon</span>
        </button>
      </div>

      {(notice || usageIndicator) && (
        <div className="shrink-0 px-3 pb-1.5">
          {usageIndicator}
          {notice && (
            <p role="alert" className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {notice}
            </p>
          )}
        </div>
      )}

      {/* Question List */}
      <div className="flex-1 overflow-y-auto p-2.5 flex flex-col gap-2">
        {questions.map((q, index) => {
          const qLabel = `Q${q.questionNumber || index + 1}`;
          const isExpanded = expandedIds.has(q.id);

          if (effectiveTab === 'explain') {
            const explanationAnswer = explanations[q.id];
            const explanationError = explanationErrors[q.id];
            const isExplaining = explainingId === q.id;
            const parsedExplanation = explanationAnswer
              ? parseTopicalExplanation(explanationAnswer, q.isMcq ? 'option' : 'part')
              : null;

            return (
              <div
                key={q.id}
                className={`shrink-0 rounded-lg border overflow-hidden ${
                  isDark
                    ? 'border-[#1a2d47] bg-[#0f2038]'
                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => toggleExpand(q.id)}
                    aria-expanded={isExpanded}
                    className="flex flex-1 min-w-0 items-center gap-2 text-left"
                  >
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${
                        isExpanded ? 'rotate-180' : ''
                      }`}
                    />
                    <span className="text-sm font-semibold truncate">{qLabel}</span>
                    {isExplaining ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Explaining
                      </span>
                    ) : explanationAnswer ? (
                      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                        Explained
                      </span>
                    ) : explanationError ? (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-900/60 dark:text-red-200">
                        Error
                      </span>
                    ) : null}
                  </button>

                  {onExplainOne && !explanationAnswer && (
                    <button
                      type="button"
                      disabled={Boolean(explainingId) || (!q.isMcq && !q.hasMarkScheme)}
                      onClick={() => {
                        if (!isExpanded) toggleExpand(q.id);
                        onExplainOne(q.id, index);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 shrink-0"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Explain</span>
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div
                    className={`border-t px-3 py-2.5 text-xs ${
                      isDark
                        ? 'border-[#1a2d47] bg-[#0a1628]'
                        : 'border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/40'
                    }`}
                  >
                    {isExplaining && (
                      <p className="text-blue-400">Preparing explanation for {qLabel}…</p>
                    )}
                    {explanationError && (
                      <p className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                        {explanationError}
                      </p>
                    )}
                    {parsedExplanation && (
                      <TopicalExplanationSections
                        sections={parsedExplanation.sections}
                        isMcq={q.isMcq}
                        variant="explain"
                        title={`${qLabel} Explanation`}
                      />
                    )}
                    {!isExplaining && !explanationError && !parsedExplanation && (
                      <p className={isDark ? 'text-gray-400' : 'text-gray-500 dark:text-gray-400'}>
                        Click Explain to generate a step-by-step explanation for {qLabel}.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          }

          // Check tab
          const answer = results[q.id];
          const error = errors[q.id];
          const isChecking = checkingIds.has(q.id);
          const totalMark = answer ? computeTotalMark(answer) : null;
          const parsed = answer ? parseTopicalCheck(answer) : null;

          return (
            <div
              key={q.id}
              className={`shrink-0 rounded-lg border overflow-hidden ${
                isDark
                  ? 'border-[#1a2d47] bg-[#0f2038]'
                  : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => toggleExpand(q.id)}
                  aria-expanded={isExpanded}
                  className="flex flex-1 min-w-0 items-center gap-2 text-left"
                >
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${
                      isExpanded ? 'rotate-180' : ''
                    }`}
                  />
                  <span className="text-sm font-semibold truncate">{qLabel}</span>
                  {q.isMcq && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                      MCQ
                    </span>
                  )}
                  {isChecking ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Checking
                    </span>
                  ) : totalMark ? (
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${getMarkBadgeClass(totalMark)}`}>
                      {totalMark}
                    </span>
                  ) : error ? (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-900/60 dark:text-red-200">
                      Error
                    </span>
                  ) : (
                    <span className={`text-[11px] ${isDark ? 'text-gray-400' : 'text-gray-500 dark:text-gray-400'}`}>
                      Not checked
                    </span>
                  )}
                </button>

                {onCheckOne && (
                  <button
                    type="button"
                    disabled={isChecking || (!q.isMcq && !q.hasMarkScheme)}
                    onClick={() => {
                      if (!isExpanded) toggleExpand(q.id);
                      onCheckOne(q.id, index, Boolean(answer));
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 shrink-0 ${
                      isDark
                        ? 'border-gray-600 bg-gray-800 text-gray-200 hover:bg-gray-700'
                        : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
                    }`}
                    title={answer ? `Re-mark ${qLabel}` : `Mark ${qLabel}`}
                  >
                    <Check className="h-3 w-3" />
                    <span>{answer ? 'Re-mark' : 'Mark'}</span>
                  </button>
                )}
              </div>

              {isExpanded && (
                <div
                  className={`border-t px-3 py-2.5 text-xs ${
                    isDark
                      ? 'border-[#1a2d47] bg-[#0a1628]'
                      : 'border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/40'
                  }`}
                >
                  {isChecking && (
                    <p className="text-emerald-600 dark:text-emerald-400">
                      Checking {qLabel}…
                    </p>
                  )}
                  {error && (
                    <p className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                      {error}
                    </p>
                  )}
                  {parsed && (
                    <TopicalExplanationSections
                      sections={parsed.sections}
                      isMcq={false}
                      variant="check"
                      title={`${qLabel} Result`}
                    />
                  )}
                  {!isChecking && !error && !parsed && (
                    <p className={isDark ? 'text-gray-400' : 'text-gray-500 dark:text-gray-400'}>
                      {onCheckOne ? `Click Mark or ${markAllLabel} to grade ${qLabel}.` : `Click ${markAllLabel} above to grade ${qLabel}.`}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default FullPaperCheckPanel;
