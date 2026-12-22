// Edexcel IAL Mathematics is presented to learners as a single "Mathematics"
// subject whose Pure / Mechanics / Statistics / Decision 1 branches can be
// switched between in the UI. Further Mathematics remains its own subject.
// The underlying data directories keep using the original branch
// names, so these helpers only translate between the grouped display label and
// the real subject used to build data paths and selection keys.

export const UNIFIED_MATH_SUBJECT = 'Mathematics';

export const EDEXCEL_MATH_BRANCHES = [
  'Pure Mathematics',
  'Mechanics',
  'Statistics',
  'Decision',
] as const;

export type EdexcelMathBranch = (typeof EDEXCEL_MATH_BRANCHES)[number];

export const isEdexcelMathBranch = (subject: string | null | undefined): subject is EdexcelMathBranch =>
  !!subject && (EDEXCEL_MATH_BRANCHES as readonly string[]).includes(subject);

const isGroupedLevelBoard = (level: string | null | undefined, board: string | null | undefined) =>
  (level ?? '').trim().toLowerCase() === 'a-level' &&
  (board ?? '').trim().toLowerCase() === 'edexcel';

// True for the grouped "Mathematics" subject label on Edexcel IAL.
export const isUnifiedMathLabel = (
  level: string | null | undefined,
  board: string | null | undefined,
  subject: string | null | undefined,
) => subject === UNIFIED_MATH_SUBJECT && isGroupedLevelBoard(level, board);

// True when a real branch subject (Pure Mathematics / Mechanics / Statistics / Decision 1)
// belongs to the grouped Edexcel IAL Mathematics subject.
export const isUnifiedMathBranch = (
  level: string | null | undefined,
  board: string | null | undefined,
  subject: string | null | undefined,
) => isEdexcelMathBranch(subject) && isGroupedLevelBoard(level, board);

// "Pure Mathematics" | "Mechanics" | "Statistics" -> "Mathematics".
export const toDisplaySubject = (
  level: string | null | undefined,
  board: string | null | undefined,
  subject: string,
) => (isUnifiedMathBranch(level, board, subject) ? UNIFIED_MATH_SUBJECT : subject);

// "Mathematics" -> the underlying branch subject (defaults to Pure Mathematics).
export const resolveMathBranch = (branch: string | null | undefined): EdexcelMathBranch =>
  isEdexcelMathBranch(branch) ? branch : 'Pure Mathematics';

// Infer the Edexcel IAL Mathematics branch directly from a unit name
// (e.g. "Pure 1" -> "Pure Mathematics", "Mechanics 1" -> "Mechanics",
// "Statistics 1" -> "Statistics", "Decision 1" -> "Decision").
export const getBranchFromMathUnit = (unit: string | null | undefined): EdexcelMathBranch | null => {
  const normalized = (unit ?? '').trim().toLowerCase();
  if (!normalized) return null;
  if (/^pure(?:\s|\d|$)/.test(normalized)) return 'Pure Mathematics';
  if (/^mechanics(?:\s|\d|$)/.test(normalized)) return 'Mechanics';
  if (/^statistics(?:\s|\d|$)/.test(normalized)) return 'Statistics';
  if (/^decision(?:\s|\d|$)/.test(normalized)) return 'Decision';
  return null;
};

// Branches are carried in the URL hash (e.g. /topicals/a-level/edexcel/Mathematics#Pure%20Mathematics)
// so the visible URL keeps the single "Mathematics" subject while the branch
// still drives the real data directory.
export const toBranchHash = (branch: string): string => `#${encodeURIComponent(branch)}`;

export const readBranchFromHash = (hash: string | null | undefined): EdexcelMathBranch => {
  const raw = decodeURIComponent((hash ?? '').replace(/^#/, '')).trim();
  return resolveMathBranch(raw);
};
