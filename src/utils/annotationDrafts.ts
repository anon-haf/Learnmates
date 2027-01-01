import type { StoredVectorAnnotations, StoredVectorPage, VectorAction } from './pdfVectorAnnotationStorage';

/**
 * Keeps the student's working on papers and questions in localStorage for a day, so a refresh
 * or a closed tab does not lose it. localStorage is written at once, which is what makes
 * saving while the page is closing possible.
 */
const DRAFT_PREFIX = 'learnmates:annotation-draft:';
export const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Documents whose newest working did not fit in localStorage. */
const unsavedKeys = new Set<string>();

/** Generated files get a new address on every load, so nothing saved under it could be found again. */
export const canKeepDraft = (key: string) => Boolean(key) && !/^(?:blob|data):/i.test(key);

export const hasUnsavedDraft = (key: string) => unsavedKeys.has(key);

type CompactAction = Omit<VectorAction, 'points'> & { points?: number[] };

// Handwriting is thousands of points. As a flat list of rounded numbers it takes about a
// quarter of the space, which lets a whole paper fit in localStorage.
const compactAction = (action: VectorAction): unknown =>
  action.type === 'freehand'
    ? { ...action, points: action.points.flatMap(({ x, y }) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]) }
    : action;

function expandAction(action: CompactAction): VectorAction {
  if (action.type !== 'freehand') return action as VectorAction;
  const flat = action.points ?? [];
  const points = Array.from({ length: Math.floor(flat.length / 2) }, (_, index) => ({
    x: flat[index * 2],
    y: flat[index * 2 + 1],
  }));
  return { ...action, points } as VectorAction;
}

/** Saved drafts, oldest first. Each value starts with its save time, so reading it is cheap. */
function listDrafts(): Array<{ storageKey: string; savedAt: number }> {
  const drafts: Array<{ storageKey: string; savedAt: number }> = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const storageKey = localStorage.key(index);
    if (!storageKey?.startsWith(DRAFT_PREFIX)) continue;
    drafts.push({ storageKey, savedAt: Number.parseInt(localStorage.getItem(storageKey) ?? '', 10) || 0 });
  }
  return drafts.sort((a, b) => a.savedAt - b.savedAt);
}

const isExpired = (savedAt: number) => Date.now() - savedAt >= DRAFT_LIFETIME_MS;

export function removeExpiredDrafts(): void {
  try {
    for (const draft of listDrafts()) {
      if (isExpired(draft.savedAt)) localStorage.removeItem(draft.storageKey);
    }
  } catch {
    // Storage is blocked, so there is nothing to clean up.
  }
}

export function saveDraft(key: string, annotations: StoredVectorAnnotations): void {
  if (!canKeepDraft(key)) return;
  const storageKey = DRAFT_PREFIX + key;
  const pages = Object.fromEntries(
    Object.entries(annotations.pages).map(([page, data]) => [page, { ...data, actions: data.actions.map(compactAction) }]),
  );
  const value = `${annotations.savedAt}|${JSON.stringify(pages)}`;
  try {
    const olderDrafts = listDrafts().filter(draft => draft.storageKey !== storageKey);
    for (;;) {
      try {
        localStorage.setItem(storageKey, value);
        unsavedKeys.delete(key);
        return;
      } catch (error) {
        // Full: make room by dropping the oldest working on another paper.
        const oldest = olderDrafts.shift();
        if (!oldest) throw error;
        localStorage.removeItem(oldest.storageKey);
      }
    }
  } catch (error) {
    unsavedKeys.add(key);
    console.warn('Could not keep a copy of this working for after a refresh:', error);
  }
}

export function loadDraft(key: string): StoredVectorAnnotations | null {
  if (!canKeepDraft(key)) return null;
  try {
    const value = localStorage.getItem(DRAFT_PREFIX + key);
    if (!value) return null;
    const separator = value.indexOf('|');
    const savedAt = Number(value.slice(0, separator));
    if (separator < 0 || !Number.isFinite(savedAt) || isExpired(savedAt)) {
      removeDraft(key);
      return null;
    }
    const pages = JSON.parse(value.slice(separator + 1)) as Record<string, StoredVectorPage>;
    return {
      version: 2,
      pdfUrl: key,
      savedAt,
      pages: Object.fromEntries(
        Object.entries(pages).map(([page, data]) => [
          page,
          { ...data, actions: (data.actions as unknown as CompactAction[]).map(expandAction) },
        ]),
      ),
    };
  } catch {
    return null;
  }
}

export function removeDraft(key: string): void {
  unsavedKeys.delete(key);
  try {
    localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // Storage is blocked, so no draft was saved.
  }
}
