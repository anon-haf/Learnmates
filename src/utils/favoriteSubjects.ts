import type { BoardKey } from './curriculumData';
import { withBase } from './routeBase';
import {
  UNIFIED_MATH_SUBJECT,
  EDEXCEL_MATH_BRANCHES,
  isUnifiedMathLabel,
  isUnifiedMathBranch,
  toDisplaySubject,
  toBranchHash,
} from './unifiedMathSubject';

export interface FavoriteSubject {
  subject: string;
  level: string;
  board: BoardKey;
}

export const FAVORITE_SUBJECTS_KEY = 'favoriteSubjects';

export const getLevelKey = (level: string) => (level.toLowerCase() === 'a-level' ? 'a-level' : 'igcse');

/**
 * Collapse the Edexcel IAL Mathematics branches into the single "Mathematics"
 * subject and drop duplicates. Returns whether anything changed so callers can
 * persist the migrated list (locally and in Supabase).
 */
export function normalizeFavoriteSubjects(subjects: FavoriteSubject[]): {
  subjects: FavoriteSubject[];
  changed: boolean;
} {
  const seen = new Set<string>();
  const normalized: FavoriteSubject[] = [];
  let changed = false;

  for (const fav of subjects) {
    const levelKey = getLevelKey(fav.level);
    const subject = isUnifiedMathBranch(levelKey, fav.board, fav.subject)
      ? UNIFIED_MATH_SUBJECT
      : fav.subject;
    if (subject !== fav.subject) changed = true;

    const key = `${fav.level}||${fav.board}||${subject}`;
    if (seen.has(key)) {
      changed = true;
      continue;
    }
    seen.add(key);
    normalized.push({ ...fav, subject });
  }

  return { subjects: normalized, changed };
}

export function loadFavoriteSubjects(): FavoriteSubject[] {
  try {
    const stored = localStorage.getItem(FAVORITE_SUBJECTS_KEY);
    const parsed: FavoriteSubject[] = stored ? JSON.parse(stored) : [];
    const { subjects, changed } = normalizeFavoriteSubjects(parsed);
    if (changed) saveFavoriteSubjects(subjects);
    return subjects;
  } catch {
    return [];
  }
}

export function saveFavoriteSubjects(subjects: FavoriteSubject[]): void {
  localStorage.setItem(FAVORITE_SUBJECTS_KEY, JSON.stringify(subjects));
  window.dispatchEvent(new CustomEvent('favoriteSubjectsUpdated'));
}

export function getSubjectPaths(subject: FavoriteSubject, base = '') {
  const levelKey = getLevelKey(subject.level);
  const isUnifiedMath =
    isUnifiedMathLabel(levelKey, subject.board, subject.subject) ||
    isUnifiedMathBranch(levelKey, subject.board, subject.subject);
  const displaySubject = toDisplaySubject(levelKey, subject.board, subject.subject);
  const pathBase = `${levelKey}/${subject.board}/${displaySubject}`;
  // Topicals/resources carry the branch in the hash so the real data directory
  // can still be resolved without a separate subject entry.
  const branch = isUnifiedMath
    ? toBranchHash(isUnifiedMathBranch(levelKey, subject.board, subject.subject)
        ? subject.subject
        : EDEXCEL_MATH_BRANCHES[0])
    : '';
  return {
    resources: `${withBase(base, `/curriculum/${pathBase}`)}${branch}`,
    topicals: `${withBase(base, `/topicals/${pathBase}`)}${branch}`,
    pastpapers: withBase(base, `/pastpapers/${pathBase}`),
  };
}
