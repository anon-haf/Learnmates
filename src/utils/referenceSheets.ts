import { PDFDocument, PDFPage } from 'pdf-lib';
import { embedVisiblePage } from './pdfContentCrop';

// Shared reference-sheet assets (periodic table, A-Level Physics data sheets, math formula sheets, IAL booklets).

export const PERIODIC_TABLE_URL = '/documents/Periodic table.pdf';
export const PHYSICS_AS_DATA_SHEET_URL = '/documents/physics AS data sheet.pdf';
export const PHYSICS_A2_DATA_SHEET_URL = '/documents/physics A2 data sheet.pdf';
export const IGCSE_MATH_FORMULA_SHEET_URL = '/documents/IGCSE math formula sheet.pdf';
export const IGCSE_ADD_MATH_FORMULA_SHEET_URL = '/documents/IGCSE add math formula sheet.pdf';
export const IAL_MATH_FORMULA_BOOKLET_URL = '/documents/IAL Mathematics Fomula booklet.pdf';
export const IAL_CHEMISTRY_DATA_BOOKLET_URL = '/documents/IAL Chemistry Data booklet.pdf';

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;

export const isIgcseChemistry = (level?: string, subject?: string) =>
  level?.trim().toLowerCase() === 'igcse' && Boolean(subject?.trim().toLowerCase().includes('chemistry'));

export const isCambridgeAlevelChemistry = (level?: string, board?: string, subject?: string) =>
  level?.trim().toLowerCase() === 'a-level' &&
  board?.trim().toLowerCase() === 'cambridge' &&
  Boolean(subject?.trim().toLowerCase().includes('chemistry'));

// IGCSE Chemistry and Cambridge A-Level Chemistry both get the periodic table.
export const shouldAppendPeriodicTable = (level?: string, board?: string, subject?: string) =>
  isIgcseChemistry(level, subject) || isCambridgeAlevelChemistry(level, board, subject);

export const isCambridgeAlevelPhysics = (level?: string, board?: string, subject?: string) =>
  level?.trim().toLowerCase() === 'a-level' &&
  board?.trim().toLowerCase() === 'cambridge' &&
  subject?.trim().toLowerCase() === 'physics';

export const isIalLevel = (level?: string) => {
  const l = level?.trim().toLowerCase();
  return l === 'a-level' || l === 'ial' || l === 'alevel';
};

export const isIalMath = (level?: string, board?: string, subject?: string) => {
  const b = board?.trim().toLowerCase();
  const s = subject?.trim().toLowerCase() || '';
  return isIalLevel(level) &&
    b === 'edexcel' &&
    (s.includes('math') || s.includes('mechanics') || s.includes('statistics'));
};

export const isIalChemistry = (level?: string, board?: string, subject?: string) => {
  const b = board?.trim().toLowerCase();
  const s = subject?.trim().toLowerCase() || '';
  return isIalLevel(level) &&
    b === 'edexcel' &&
    s.includes('chemistry');
};

export const isIgcseMath = (level?: string, board?: string, subject?: string) =>
  level?.trim().toLowerCase() === 'igcse' &&
  board?.trim().toLowerCase() === 'cambridge' &&
  subject?.trim().toLowerCase() === 'mathematics';

export const isIgcseAddMath = (level?: string, board?: string, subject?: string) =>
  level?.trim().toLowerCase() === 'igcse' &&
  board?.trim().toLowerCase() === 'cambridge' &&
  subject?.trim().toLowerCase() === 'additional mathematics';

export const shouldAppendMathFormulaSheet = (level?: string, board?: string, subject?: string) =>
  isIgcseMath(level, board, subject);

export const shouldAppendAddMathFormulaSheet = (level?: string, board?: string, subject?: string) =>
  isIgcseAddMath(level, board, subject);

// Viewer formula sheet/booklet URL (includes IGCSE Math, IGCSE Add Math, and IAL Math).
export const getMathFormulaSheetUrl = (level?: string, board?: string, subject?: string): string | null => {
  if (isIgcseMath(level, board, subject)) return IGCSE_MATH_FORMULA_SHEET_URL;
  if (isIgcseAddMath(level, board, subject)) return IGCSE_ADD_MATH_FORMULA_SHEET_URL;
  if (isIalMath(level, board, subject)) return IAL_MATH_FORMULA_BOOKLET_URL;
  return null;
};

// Export-only formula sheet URL: only IGCSE Math and IGCSE Add Math are printed in exports.
export const getExportMathFormulaSheetUrl = (level?: string, board?: string, subject?: string): string | null => {
  if (isIgcseMath(level, board, subject)) return IGCSE_MATH_FORMULA_SHEET_URL;
  if (isIgcseAddMath(level, board, subject)) return IGCSE_ADD_MATH_FORMULA_SHEET_URL;
  return null;
};

export interface DataSheetViewerInfo {
  url: string;
  title: string;
  buttonLabel: string;
  shortLabel: string;
  tooltip: string;
}

export const getDataSheetViewerInfo = (
  level?: string,
  board?: string,
  subject?: string,
  unit?: string | null,
): DataSheetViewerInfo | null => {
  if (isCambridgeAlevelPhysics(level, board, subject)) {
    return {
      url: getAlevelPhysicsDataSheetUrl(unit),
      title: 'Data Sheet',
      buttonLabel: 'Data Sheet',
      shortLabel: 'DS',
      tooltip: 'Open the physics data sheet',
    };
  }
  if (isIalChemistry(level, board, subject)) {
    return {
      url: IAL_CHEMISTRY_DATA_BOOKLET_URL,
      title: 'Data Booklet',
      buttonLabel: 'Data Booklet',
      shortLabel: 'DB',
      tooltip: 'Open the chemistry data booklet',
    };
  }
  return null;
};

export const getLevelBoardSubjectFromUrl = (
  url?: string,
): { level: string; board: string; subject: string } | null => {
  if (!url) return null;
  try {
    const pathname = new URL(url, window.location.origin).pathname;
    const parts = pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
    if (parts.length < 4) return null;
    const root = parts[0].toLowerCase();
    if (root !== 'topicals' && root !== 'questions') return null;
    const [, rawLevel, board, subject] = parts;
    const level = rawLevel.toLowerCase() === 'alevel' ? 'a-level' : rawLevel;
    return { level, board, subject };
  } catch {
    return null;
  }
};

// AS / A2 (including the *_Practical units) map to their respective data sheet.
// Anything that is not explicitly A2 falls back to the AS sheet.
export const getAlevelPhysicsDataSheetUrl = (unit?: string | null) =>
  unit && /^a2/i.test(unit) ? PHYSICS_A2_DATA_SHEET_URL : PHYSICS_AS_DATA_SHEET_URL;

// Returns the data sheets to include for a set of units, in AS-then-A2 order.
export const getAlevelPhysicsDataSheetUrls = (units: (string | null | undefined)[]): string[] => {
  const urls: string[] = [];
  if (units.some(unit => unit && /^as/i.test(unit))) urls.push(PHYSICS_AS_DATA_SHEET_URL);
  if (units.some(unit => unit && /^a2/i.test(unit))) urls.push(PHYSICS_A2_DATA_SHEET_URL);
  return urls;
};

/**
 * Draws every page of `sourcePdf` onto its own fresh A4 page of `targetDoc`,
 * scaled to fit and centred. Returns the created pages in document order.
 * Reference sheets therefore always end up on full A4 pages regardless of the
 * rest of the document.
 */
export const addReferencePagesAsA4 = async (
  targetDoc: PDFDocument,
  sourcePdf: PDFDocument,
): Promise<PDFPage[]> => {
  const created: PDFPage[] = [];
  const copiedPages = await targetDoc.copyPages(sourcePdf, sourcePdf.getPageIndices());
  for (const page of copiedPages) {
    const { embedded, width, height } = await embedVisiblePage(targetDoc, page);
    if (width <= 0 || height <= 0) continue;
    const newPage = targetDoc.addPage([A4_WIDTH, A4_HEIGHT]);
    const scale = Math.min(A4_WIDTH / width, A4_HEIGHT / height);
    const drawWidth = width * scale;
    const drawHeight = height * scale;
    newPage.drawPage(embedded, {
      x: (A4_WIDTH - drawWidth) / 2,
      y: (A4_HEIGHT - drawHeight) / 2,
      width: drawWidth,
      height: drawHeight,
    });
    created.push(newPage);
  }
  return created;
};

/**
 * Same as {@link addReferencePagesAsA4} but relocates the created A4 pages so
 * they appear starting at `index` (e.g. right after a cover page).
 */
export const insertReferencePagesAsA4 = async (
  targetDoc: PDFDocument,
  sourcePdf: PDFDocument,
  index: number,
): Promise<void> => {
  const before = targetDoc.getPageCount();
  const created = await addReferencePagesAsA4(targetDoc, sourcePdf);
  if (created.length === 0) return;
  for (let i = 0; i < created.length; i++) targetDoc.removePage(before);
  created.forEach((page, i) => targetDoc.insertPage(index + i, page));
};
