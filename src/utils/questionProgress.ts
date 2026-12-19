import {
  getMonthFromFileName,
  getPaperNumberFromFileName,
  getRawPaperBaseName,
  getVariantFromFileName,
  getYearFromFileName,
  usesRawPaperName,
} from './topicalHelpers';
import { supabase } from '../lib/supabaseClient';

export const COMPLETED_QUESTIONS_STORAGE_KEY = 'topical_jump_checked_questions';
export const COMPLETED_QUESTIONS_UPDATED_EVENT = 'question-completion-updated';

export const BOOKMARKED_QUESTIONS_STORAGE_KEY = 'question_bookmarks_v1';
export const BOOKMARKED_QUESTIONS_UPDATED_EVENT = 'question-bookmarks-updated';

export interface QuestionBookmark {
  id: string;
  title: string;
  source: 'topical' | 'pastpaper';
  routeUrl?: string;
  unit?: string;
  subjectCode?: string;
  questionContent?: string;
  questionContentType?: 'image' | 'pdf';
  markScheme?: string;
  markSchemeType?: 'image' | 'pdf';
  mcqAnswer?: string;
  createdAt: number;
}

export function loadCompletedQuestions(): Set<string> {
  try {
    const saved = localStorage.getItem(COMPLETED_QUESTIONS_STORAGE_KEY);
    const paths: unknown = saved ? JSON.parse(saved) : [];
    return new Set(
      Array.isArray(paths)
        ? paths.filter((path): path is string => typeof path === 'string')
        : []
    );
  } catch (error) {
    console.error('Failed to load completed questions:', error);
    return new Set();
  }
}

export function saveCompletedQuestions(paths: Set<string>): void {
  try {
    localStorage.setItem(COMPLETED_QUESTIONS_STORAGE_KEY, JSON.stringify(Array.from(paths)));
    window.dispatchEvent(new CustomEvent(COMPLETED_QUESTIONS_UPDATED_EVENT));
    scheduleCompletedQuestionsPush();
  } catch (error) {
    console.error('Failed to save completed questions:', error);
  }
}

export function toggleCompletedQuestion(path: string): Set<string> {
  const next = loadCompletedQuestions();
  if (next.has(path)) {
    next.delete(path);
  } else {
    next.add(path);
  }
  saveCompletedQuestions(next);
  return next;
}

export function setQuestionsCompleted(paths: string[], completed: boolean): Set<string> {
  const next = loadCompletedQuestions();
  for (const path of paths) {
    if (!path) continue;
    if (completed) {
      next.add(path);
    } else {
      next.delete(path);
    }
  }
  saveCompletedQuestions(next);
  return next;
}

export function normalizeBookmarks(raw: unknown): QuestionBookmark[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): QuestionBookmark | null => {
      if (!item || typeof item !== 'object') return null;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id : '';
      const title = typeof record.title === 'string' ? record.title : '';
      const source = record.source === 'pastpaper' ? 'pastpaper' : record.source === 'topical' ? 'topical' : null;
      if (!id || !source) return null;
      return {
        id,
        title: title || 'Question',
        source,
        routeUrl: typeof record.routeUrl === 'string' ? record.routeUrl : undefined,
        unit: typeof record.unit === 'string' ? record.unit : undefined,
        subjectCode: typeof record.subjectCode === 'string' ? record.subjectCode : undefined,
        questionContent: typeof record.questionContent === 'string' ? record.questionContent : undefined,
        questionContentType:
          record.questionContentType === 'image' || record.questionContentType === 'pdf'
            ? record.questionContentType
            : undefined,
        markScheme: typeof record.markScheme === 'string' ? record.markScheme : undefined,
        markSchemeType:
          record.markSchemeType === 'image' || record.markSchemeType === 'pdf'
            ? record.markSchemeType
            : undefined,
        mcqAnswer: typeof record.mcqAnswer === 'string' ? record.mcqAnswer : undefined,
        createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : Date.now(),
      };
    })
    .filter((item): item is QuestionBookmark => item !== null);
}

export function loadBookmarkedQuestions(): QuestionBookmark[] {
  try {
    const saved = localStorage.getItem(BOOKMARKED_QUESTIONS_STORAGE_KEY);
    if (!saved) return [];
    return normalizeBookmarks(JSON.parse(saved));
  } catch (error) {
    console.error('Failed to load bookmarked questions:', error);
    return [];
  }
}

export function saveBookmarkedQuestions(bookmarks: QuestionBookmark[]): void {
  try {
    localStorage.setItem(BOOKMARKED_QUESTIONS_STORAGE_KEY, JSON.stringify(bookmarks));
    window.dispatchEvent(new CustomEvent(BOOKMARKED_QUESTIONS_UPDATED_EVENT));
    scheduleBookmarksPush();
  } catch (error) {
    console.error('Failed to save bookmarked questions:', error);
  }
}

export function isQuestionBookmarked(bookmarks: QuestionBookmark[], id: string | undefined | null): boolean {
  if (!id) return false;
  return bookmarks.some((item) => item.id === id);
}

export function toggleQuestionBookmark(
  bookmark: Omit<QuestionBookmark, 'createdAt'>
): QuestionBookmark[] {
  const current = loadBookmarkedQuestions();
  const exists = current.some((item) => item.id === bookmark.id);
  const next = exists
    ? current.filter((item) => item.id !== bookmark.id)
    : [{ ...bookmark, createdAt: Date.now() }, ...current];
  saveBookmarkedQuestions(next);
  return next;
}

export function removeQuestionBookmark(id: string): QuestionBookmark[] {
  const current = loadBookmarkedQuestions();
  const next = current.filter((item) => item.id !== id);
  saveBookmarkedQuestions(next);
  return next;
}

export function derivePastPaperUrl(
  questionContent?: string,
  unit?: string,
  fallbackRouteUrl?: string
): string | null {
  if (questionContent) {
    try {
      const pathname = new URL(questionContent, 'https://learnmates.local').pathname;
      const parts = pathname
        .split('/')
        .filter(Boolean)
        .map((part) => decodeURIComponent(part));
      const rootIdx = parts.findIndex((part) => {
        const lower = part.toLowerCase();
        return lower === 'topicals' || lower === 'questions';
      });
      if (rootIdx !== -1 && parts.length >= rootIdx + 5) {
        const rawLevel = parts[rootIdx + 1];
        const level = rawLevel.toLowerCase() === 'alevel' ? 'a-level' : rawLevel;
        const board = parts[rootIdx + 2];
        const subject = parts[rootIdx + 3];
        const hasUnitSegment = parts.length >= rootIdx + 6;
        const resolvedUnit = hasUnitSegment ? parts[rootIdx + 4] : unit || 'All';
        const fileNameWithExt = parts[parts.length - 1];
        const fileName = fileNameWithExt.replace(/\.(pdf|png|jpe?g|webp)$/i, '');

        const year = getYearFromFileName(fileName);
        const month = getMonthFromFileName(fileName);
        const paperNum = getPaperNumberFromFileName(fileName);
        const variant = getVariantFromFileName(fileName);

        if (year !== null && month) {
          const paperStr = paperNum ? `P${paperNum}${variant !== null ? variant : ''}` : '';
          const paperKey = usesRawPaperName(level, board, subject)
            ? getRawPaperBaseName(fileName).replace(/\s+/g, '_')
            : `${month} ${year} ${paperStr}`.trim().replace(/\s+/g, '_');
          const qNum = fileName.match(/Q(\d+)$/i)?.[1];
          const basePath = `/pastpapers/${encodeURIComponent(level)}/${encodeURIComponent(board)}/${encodeURIComponent(subject)}/${year}/${encodeURIComponent(paperKey)}/${encodeURIComponent(resolvedUnit)}`;
          return qNum ? `${basePath}?q=${qNum}` : basePath;
        }
      }
    } catch {
      // Fall through to fallback check
    }
  }

  if (fallbackRouteUrl && /^\/pastpapers\//i.test(fallbackRouteUrl)) {
    return fallbackRouteUrl;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Cross-device sync (Supabase)
//
// Progress is stored per user as a single compact row in each table:
//   * user_completed_questions.question_paths -> text[] of completed paths
//   * user_question_bookmarks.bookmarks      -> jsonb array of bookmarks
// localStorage stays the synchronous source used by the UI; remote writes are
// debounced and reconciled on sign-in. Signed-out users keep working locally
// (the pushes below simply no-op without a session).
// ---------------------------------------------------------------------------

const REMOTE_PUSH_DEBOUNCE_MS = 700;
let completedPushTimer: number | null = null;
let bookmarksPushTimer: number | null = null;

function scheduleCompletedQuestionsPush(): void {
  if (typeof window === 'undefined') return;
  if (completedPushTimer !== null) window.clearTimeout(completedPushTimer);
  completedPushTimer = window.setTimeout(() => {
    completedPushTimer = null;
    void pushCompletedQuestionsToRemote();
  }, REMOTE_PUSH_DEBOUNCE_MS);
}

function scheduleBookmarksPush(): void {
  if (typeof window === 'undefined') return;
  if (bookmarksPushTimer !== null) window.clearTimeout(bookmarksPushTimer);
  bookmarksPushTimer = window.setTimeout(() => {
    bookmarksPushTimer = null;
    void pushBookmarksToRemote();
  }, REMOTE_PUSH_DEBOUNCE_MS);
}

async function getCurrentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

async function pushCompletedQuestionsToRemote(): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) return;
  const { error } = await supabase
    .from('user_completed_questions')
    .upsert({
      user_id: userId,
      question_paths: Array.from(loadCompletedQuestions()),
      updated_at: new Date().toISOString(),
    });
  if (error) console.error('Failed to sync completed questions:', error.message);
}

async function pushBookmarksToRemote(): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) return;
  const { error } = await supabase
    .from('user_question_bookmarks')
    .upsert({
      user_id: userId,
      bookmarks: loadBookmarkedQuestions(),
      updated_at: new Date().toISOString(),
    });
  if (error) console.error('Failed to sync question bookmarks:', error.message);
}

/** Returns null when the user has no stored row yet; throws on a fetch error. */
export async function fetchCompletedQuestionsForUser(userId: string): Promise<string[] | null> {
  const { data, error } = await supabase
    .from('user_completed_questions')
    .select('question_paths')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const raw = (data as { question_paths: unknown }).question_paths;
  return Array.isArray(raw) ? raw.filter((path): path is string => typeof path === 'string') : [];
}

/** Returns null when the user has no stored row yet; throws on a fetch error. */
export async function fetchBookmarksForUser(userId: string): Promise<QuestionBookmark[] | null> {
  const { data, error } = await supabase
    .from('user_question_bookmarks')
    .select('bookmarks')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return normalizeBookmarks((data as { bookmarks: unknown }).bookmarks);
}

export async function saveCompletedQuestionsForUser(userId: string, paths: string[]): Promise<void> {
  const { error } = await supabase
    .from('user_completed_questions')
    .upsert({ user_id: userId, question_paths: paths, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function saveBookmarksForUser(userId: string, bookmarks: QuestionBookmark[]): Promise<void> {
  const { error } = await supabase
    .from('user_question_bookmarks')
    .upsert({ user_id: userId, bookmarks, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/**
 * Pull the user's question progress into the local cache on sign-in.
 * When the user has no remote row yet, seed it from local storage so any
 * pre-existing local progress is preserved. A fetch failure is logged and
 * leaves both local and remote data untouched.
 */
export async function reconcileQuestionProgressForUser(userId: string): Promise<void> {
  try {
    const remoteCompleted = await fetchCompletedQuestionsForUser(userId);
    if (remoteCompleted === null) {
      await saveCompletedQuestionsForUser(userId, Array.from(loadCompletedQuestions()));
    } else {
      localStorage.setItem(COMPLETED_QUESTIONS_STORAGE_KEY, JSON.stringify(remoteCompleted));
      window.dispatchEvent(new CustomEvent(COMPLETED_QUESTIONS_UPDATED_EVENT));
    }
  } catch (error) {
    console.error('Failed to reconcile completed questions:', error);
  }

  try {
    const remoteBookmarks = await fetchBookmarksForUser(userId);
    if (remoteBookmarks === null) {
      await saveBookmarksForUser(userId, loadBookmarkedQuestions());
    } else {
      localStorage.setItem(BOOKMARKED_QUESTIONS_STORAGE_KEY, JSON.stringify(remoteBookmarks));
      window.dispatchEvent(new CustomEvent(BOOKMARKED_QUESTIONS_UPDATED_EVENT));
    }
  } catch (error) {
    console.error('Failed to reconcile question bookmarks:', error);
  }
}
