import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark, Maximize2, Trash2 } from 'lucide-react';
import {
  BOOKMARKED_QUESTIONS_UPDATED_EVENT,
  QuestionBookmark,
  derivePastPaperUrl,
  loadBookmarkedQuestions,
  removeQuestionBookmark,
} from '../utils/questionProgress';
import { getLevelBoardSubjectFromUrl } from '../utils/referenceSheets';
import { getSubjectQualificationCode } from '../data/examTimings';
import TopicalQuiz, { type Question } from './TopicalQuiz';
import { Badge, Card } from '@/components/ui';
import ExportMenu from './topical/ExportMenu';
import { mergeTopicalPDFs } from '../utils/topicalPdfExport';
import {
  loadTopicalExportPreferences,
  saveTopicalExportPreferences,
  type TopicalExportPreferences,
} from '../utils/topicalExportPreferences';

interface SubjectMeta {
  code?: string;
  label?: string;
}

function resolveSubjectMeta(bookmark: QuestionBookmark): SubjectMeta {
  const info =
    getLevelBoardSubjectFromUrl(bookmark.questionContent) ||
    getLevelBoardSubjectFromUrl(bookmark.routeUrl);
  if (info) {
    const code =
      bookmark.subjectCode ||
      getSubjectQualificationCode(info.level, info.board, info.subject) ||
      undefined;
    const levelLabel = info.level.toLowerCase() === 'igcse' ? 'IGCSE' : 'A Level';
    const subjectLabel = info.subject.replace(/_/g, ' ');
    return {
      code,
      label: `${levelLabel} ${subjectLabel}`,
    };
  }
  if (bookmark.routeUrl) {
    const parts = bookmark.routeUrl.split('?')[0].split('/').filter(Boolean);
    if (parts[0] === 'pastpapers' && parts.length >= 4) {
      const [, level, board, subject] = parts.map((p) => decodeURIComponent(p));
      const code =
        bookmark.subjectCode ||
        getSubjectQualificationCode(level, board, subject) ||
        undefined;
      const levelLabel = level.toLowerCase() === 'igcse' ? 'IGCSE' : 'A Level';
      const subjectLabel = subject.replace(/_/g, ' ');
      return {
        code,
        label: `${levelLabel} ${subjectLabel}`,
      };
    }
  }
  return {
    code: bookmark.subjectCode,
    label: bookmark.subjectCode,
  };
}

interface ViewerSessionState {
  questions: Question[];
  startIndex: number;
  title: string;
}

export const HomeBookmarks: React.FC = () => {
  const navigate = useNavigate();
  const [bookmarks, setBookmarks] = useState<QuestionBookmark[]>(() => loadBookmarkedQuestions());
  const [viewerSession, setViewerSession] = useState<ViewerSessionState | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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

  useEffect(() => {
    saveTopicalExportPreferences(exportPreferences);
  }, [exportPreferences]);

  useEffect(() => {
    const sync = () => {
      const latest = loadBookmarkedQuestions();
      setBookmarks(latest);
      if (latest.length === 0) {
        setViewerSession(null);
      }
    };
    window.addEventListener(BOOKMARKED_QUESTIONS_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(BOOKMARKED_QUESTIONS_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const enrichedBookmarks = useMemo(
    () =>
      bookmarks.map((bookmark) => {
        const meta = resolveSubjectMeta(bookmark);
        return {
          bookmark,
          subjectCode: meta.code,
          subjectLabel: meta.label,
          groupKey: meta.code || meta.label || 'Other',
          pastPaperUrl: derivePastPaperUrl(
            bookmark.questionContent,
            bookmark.unit,
            bookmark.routeUrl
          ),
        };
      }),
    [bookmarks]
  );

  const groupedBookmarks = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        subjectCode?: string;
        subjectLabel?: string;
        items: typeof enrichedBookmarks;
      }
    >();

    for (const item of enrichedBookmarks) {
      const existing = groups.get(item.groupKey);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(item.groupKey, {
          key: item.groupKey,
          subjectCode: item.subjectCode,
          subjectLabel: item.subjectLabel,
          items: [item],
        });
      }
    }

    return Array.from(groups.values());
  }, [enrichedBookmarks]);

  const toViewerQuestions = useCallback(
    (items: typeof enrichedBookmarks): Question[] =>
      items
        .filter((item) => Boolean(item.bookmark.questionContent))
        .map(({ bookmark }) => ({
          id: bookmark.id,
          title: bookmark.title,
          questionContent: bookmark.questionContent,
          questionContentType: bookmark.questionContentType || 'pdf',
          markScheme: bookmark.markScheme,
          markSchemeType: bookmark.markSchemeType || bookmark.questionContentType || 'pdf',
          unit: bookmark.unit,
          isMcq: Boolean(bookmark.mcqAnswer),
          mcqAnswer: bookmark.mcqAnswer,
        })),
    []
  );

  const allViewerQuestions = useMemo(
    () => toViewerQuestions(enrichedBookmarks),
    [enrichedBookmarks, toViewerQuestions]
  );
  const hasExportableBookmarks = allViewerQuestions.some(
    (question) =>
      Boolean(question.questionContent) ||
      Boolean(question.markScheme) ||
      Boolean(question.mcqAnswer)
  );

  if (enrichedBookmarks.length === 0) {
    return (
      <Card
        variant="elevated"
        padding="lg"
        className="border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
      >
        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
          <Bookmark className="w-6 h-6 text-amber-500 fill-amber-500 shrink-0" />
          <span className="truncate">Bookmarked Questions</span>
        </h3>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          No bookmarked papers yet.
        </p>
      </Card>
    );
  }

  const openInViewer = (bookmark: QuestionBookmark, scopeItems = enrichedBookmarks, scopeTitle = 'Bookmarked Questions') => {
    const scopedQuestions = toViewerQuestions(scopeItems);
    const idx = scopedQuestions.findIndex((q) => q.id === bookmark.id);
    if (idx !== -1) {
      setViewerSession({
        questions: scopedQuestions,
        startIndex: idx,
        title: scopeTitle,
      });
      return;
    }
    const pastPaperUrl = derivePastPaperUrl(
      bookmark.questionContent,
      bookmark.unit,
      bookmark.routeUrl
    );
    if (pastPaperUrl) {
      navigate(pastPaperUrl);
    }
  };

  const handleRemove = (id: string, event?: React.MouseEvent) => {
    if (event) event.stopPropagation();
    const updated = removeQuestionBookmark(id);
    setBookmarks(updated);
    if (updated.length === 0) {
      setViewerSession(null);
    }
  };

  const handleDefaultFormatToggle = (enabled: boolean) => {
    setExportPreference('defaultFormatEnabled', enabled);
  };

  const handleOpenPastPaper = (question: Question) => {
    const match = enrichedBookmarks.find(
      (item) => item.bookmark.id === question.id || item.bookmark.questionContent === question.questionContent
    );
    const url =
      match?.pastPaperUrl ||
      derivePastPaperUrl(question.questionContent, question.unit, match?.bookmark.routeUrl);
    if (url) {
      setViewerSession(null);
      navigate(url);
    }
  };

  const handleExport = async (
    type: 'questions' | 'markschemes',
    options?: {
      extraPage?: boolean;
      headerPage?: boolean;
      worksheet?: boolean;
      interleaveMs?: boolean;
      headerSize?: number;
      headerSeparatePage?: boolean;
      defaultFormat?: boolean;
    }
  ) => {
    if (isExporting) return;

    const viewerQuestions = viewerSession?.questions ?? allViewerQuestions;
    const exportQuestions = viewerQuestions.filter((question) =>
      type === 'questions'
        ? Boolean(question.questionContent)
        : Boolean(question.markScheme || question.mcqAnswer)
    );
    if (exportQuestions.length === 0) {
      setExportError(`No bookmarked ${type === 'questions' ? 'questions' : 'mark schemes'} are available to export.`);
      return;
    }

    setExportError(null);
    setIsExporting(true);
    setExportProgress({ current: 0, total: exportQuestions.length });

    try {
      const blob = await mergeTopicalPDFs(
        exportQuestions,
        type,
        new Set(),
        { level: '', board: '', subject: 'Bookmarked_Questions' },
        setExportProgress,
        {
          ...options,
          includeCoverPage: false,
        }
      );
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download =
        type === 'questions'
          ? 'Bookmarked_Questions.pdf'
          : 'Bookmarked_Mark_Schemes.pdf';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (error) {
      console.error('Failed to export bookmarked questions:', error);
      setExportError('Failed to export bookmarks. Please try again.');
    } finally {
      setIsExporting(false);
      setExportProgress(null);
    }
  };

  return (
    <>
      <Card
        variant="elevated"
        padding="lg"
        className="border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <Bookmark className="w-6 h-6 text-amber-500 fill-amber-500 shrink-0" />
              <span className="truncate">Bookmarked Questions</span>
            </h3>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 shrink-0">
              {enrichedBookmarks.length}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {allViewerQuestions.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setViewerSession({
                    questions: allViewerQuestions,
                    startIndex: 0,
                    title: 'Bookmarked Questions',
                  })
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 dark:text-blue-300 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 transition-colors shrink-0"
                title="Open all bookmarked questions in full viewer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full Viewer</span>
              </button>
            )}
          </div>
        </div>

        {(isExporting && exportProgress) || exportError ? (
          <div
            className="mb-4 text-xs"
            role={exportError ? 'alert' : 'status'}
            aria-live="polite"
          >
            {exportError ? (
              <span className="text-red-600 dark:text-red-400">{exportError}</span>
            ) : (
              <span className="text-blue-600 dark:text-blue-400">
                Preparing PDF: {exportProgress?.current} / {exportProgress?.total}
              </span>
            )}
          </div>
        ) : null}

        <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
          {groupedBookmarks.map((group) => {
            const groupQuestions = toViewerQuestions(group.items);
            return (
              <div
                key={group.key}
                className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white/70 dark:bg-slate-800/40 p-2.5"
              >
                <div className="flex items-center justify-between gap-2 px-1 pb-2 mb-2 border-b border-slate-200/80 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    {group.subjectCode && (
                      <Badge
                        variant="outline"
                        size="xs"
                        className="font-mono font-semibold text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40"
                      >
                        {group.subjectCode}
                      </Badge>
                    )}
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {group.subjectLabel && group.subjectLabel !== group.subjectCode
                        ? group.subjectLabel
                        : group.subjectCode || 'Bookmarked'}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      ({group.items.length})
                    </span>
                  </div>
                  {groupQuestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setViewerSession({
                          questions: groupQuestions,
                          startIndex: 0,
                          title: group.subjectLabel || group.subjectCode || 'Bookmarked Questions',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/50 transition-colors shrink-0"
                      title="Open all bookmarked questions in this subject"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>Open Group</span>
                    </button>
                  )}
                </div>

                <ul className="space-y-2">
                  {group.items.map(({ bookmark, pastPaperUrl }) => {
                    const canOpen = Boolean(bookmark.questionContent || pastPaperUrl);
                    return (
                      <li key={bookmark.id}>
                        <div
                          role={canOpen ? 'button' : undefined}
                          tabIndex={canOpen ? 0 : undefined}
                          onClick={() => canOpen && openInViewer(bookmark)}
                          onKeyDown={(event) => {
                            if (canOpen && (event.key === 'Enter' || event.key === ' ')) {
                              event.preventDefault();
                              openInViewer(bookmark);
                            }
                          }}
                          className={`group flex items-start justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/70 p-2.5 transition-colors ${
                            canOpen
                              ? 'cursor-pointer hover:border-amber-400 dark:hover:border-amber-500/60 hover:bg-amber-50/40 dark:hover:bg-slate-800'
                              : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            {bookmark.unit && (
                              <div className="mb-1">
                                <Badge
                                  variant="outline"
                                  size="xs"
                                  className="text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700"
                                >
                                  {bookmark.unit}
                                </Badge>
                              </div>
                            )}
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                              {bookmark.title}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(event) => handleRemove(bookmark.id, event)}
                              aria-label={`Remove bookmark for ${bookmark.title}`}
                              title="Remove bookmark"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-900/30 transition-colors shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      {viewerSession && viewerSession.questions.length > 0 && (
        <div className="hidden">
          <TopicalQuiz
            key={`bookmarks-viewer-${viewerSession.title}-${viewerSession.startIndex}`}
            questions={viewerSession.questions}
            title={viewerSession.title}
            quizId="bookmarked_questions_viewer"
            showUnitTags
            initialQuestionIndex={Math.min(
              viewerSession.startIndex,
              viewerSession.questions.length - 1
            )}
            defaultLargeView
            onCloseLargeView={() => setViewerSession(null)}
            onOpenPastPaper={handleOpenPastPaper}
            largeViewActions={
              hasExportableBookmarks ? (
                <ExportMenu
                  onExport={handleExport}
                  showExtraPageOption
                  extraPageEnabled={extraPageEnabled}
                  onExtraPageToggle={enabled => setExportPreference('extraPageEnabled', enabled)}
                  showHeaderOptions
                  headerPageEnabled={headerPageEnabled}
                  onHeaderPageToggle={enabled => setExportPreference('headerPageEnabled', enabled)}
                  headerSize={headerSize}
                  onHeaderSizeChange={size => setExportPreference('headerSize', size)}
                  showWorksheetOption
                  worksheetEnabled={worksheetEnabled}
                  onWorksheetToggle={enabled => setExportPreference('worksheetEnabled', enabled)}
                  interleaveMsEnabled={interleaveMsEnabled}
                  onInterleaveMsToggle={enabled => setExportPreference('interleaveMsEnabled', enabled)}
                  defaultFormatEnabled={defaultFormatEnabled}
                  onDefaultFormatToggle={handleDefaultFormatToggle}
                  headerSeparatePageEnabled={headerSeparatePageEnabled}
                  onHeaderSeparatePageToggle={enabled => setExportPreference('headerSeparatePageEnabled', enabled)}
                />
              ) : null
            }
            largeViewStatus={
              (isExporting && exportProgress) || exportError ? (
                <div className="px-4 py-2 text-center text-xs" role={exportError ? 'alert' : 'status'} aria-live="polite">
                  {exportError ? (
                    <span className="text-red-300">{exportError}</span>
                  ) : (
                    <span className="text-blue-200">
                      Preparing PDF: {exportProgress?.current} / {exportProgress?.total}
                    </span>
                  )}
                </div>
              ) : null
            }
          />
        </div>
      )}
    </>
  );
};
