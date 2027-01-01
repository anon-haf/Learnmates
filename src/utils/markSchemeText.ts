/**
 * Mark-scheme text extraction.
 *
 * Mark-scheme pages are sent to the AI as text (read from the PDF text layer) instead of
 * as JPEG images. This removes every mark-scheme image from the request.
 *
 * The extraction is layout-agnostic: it orders glyph runs by their position on the page
 * instead of trusting the PDF content-stream order, which is scrambled for stacked
 * fractions, superscripts, and multi-column layouts (e.g. a CIE "Guidance" column next to
 * an "Answer" column). It does not depend on any board-specific column names.
 *
 * Maths symbols set in the Symbol font arrive as private-use characters that no model can
 * read, so they are decoded back to Unicode, and raised/lowered small text is written as
 * `^(...)` / `_(...)`.
 *
 * A page is reported through `imagePages` — so the caller can fall back to rendering just
 * that page as an image — in three cases:
 *  - it has BOTH an unusable text layer AND a raster image covering most of the page (a true
 *    scan). Pages that merely carry little text (cover, divider, or copyright pages) keep
 *    their text;
 *  - it contains pictures that are part of the answer (diagrams, or symbols pasted into a
 *    line of text as small images);
 *  - its maths cannot be written faithfully on one line (stacked fractions, matrices, tall
 *    brackets) or contains symbols that could not be decoded.
 */

/** Pages with fewer non-space characters than this are treated as having no usable text. */
export const MARK_SCHEME_MIN_PAGE_TEXT_CHARS = 120;

/** A page is treated as a scan when one raster image covers at least this share of it. */
const IMAGE_COVERAGE_THRESHOLD = 0.6;

/** Vertical distance (as a fraction of glyph height) still counted as the same line. */
const LINE_Y_TOLERANCE_RATIO = 0.6;
/** Horizontal gap (as a fraction of the previous glyph width) that implies a word break. */
const WORD_GAP_RATIO = 0.5;

/**
 * pdf.js `OPS` operator numbers used to walk a page operator list. These are a stable,
 * append-only enum in pdf.js; hard-coding them keeps this module free of a pdfjs import.
 */
const OPS_SAVE = 10;
const OPS_RESTORE = 11;
const OPS_TRANSFORM = 12;
const OPS_PAINT_FORM_XOBJECT_BEGIN = 74;
const OPS_PAINT_FORM_XOBJECT_END = 75;
/** Operators that paint a raster image (into the current unit square). */
const IMAGE_OPS = new Set([83, 84, 85, 86, 87, 88, 89]);

type Matrix = [number, number, number, number, number, number];

interface PdfTextItemLike {
  str?: unknown;
  width?: unknown;
  height?: unknown;
  transform?: unknown;
  fontName?: unknown;
}

/** Minimal structural type of a PDF.js page — keeps this module free of pdfjs imports. */
export interface PdfTextPageLike {
  getTextContent(params?: { includeMarkedContent?: boolean }): Promise<{ items: unknown[] }>;
  /** Present on real PDF.js pages; used to detect page-sized raster images. */
  getOperatorList?(): Promise<{ fnArray: unknown[]; argsArray: unknown[] }>;
  getViewport?(params: { scale: number }): { width: number; height: number };
  /** Loaded fonts, used to tell symbol fonts apart. */
  commonObjs?: { has(id: string): boolean; get(id: string): unknown };
  cleanup?(): void;
}

/** Minimal structural type of a PDF.js document. */
export interface PdfTextDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfTextPageLike>;
}

export interface MarkSchemeTextPage {
  pageNumber: number;
  text: string;
  /** True when the text is missing or unfaithful and the page must be sent as an image. */
  needsImage: boolean;
}

export interface ExtractedMarkSchemeText {
  pages: MarkSchemeTextPage[];
  /** Concatenated, page-labelled text for every page that has usable text. */
  text: string;
  /** Page numbers that must fall back to an image (scanned, or maths that text cannot show). */
  imagePages: number[];
}

/** Adobe Symbol encoding, character codes 0x20-0x7E. */
const SYMBOL_LOW = ' !∀#∃%&∋()*+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼';
/** Adobe Symbol encoding, character codes 0xA1-0xE5 (0xE6 and up are bracket pieces). */
const SYMBOL_HIGH = 'ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…|—↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑';

/**
 * Pieces of tall brackets and integrals. The top piece stands for the whole bracket and the
 * others are dropped. Keys are Symbol codes; 0xF8E5-0xF8FE are Adobe's own code points.
 */
const BRACKET_TOPS: Record<number, string> = {
  0xe6: '(', 0xe9: '[', 0xec: '{', 0xf3: '∫', 0xf6: ')', 0xf9: ']', 0xfc: '}',
  0xf8eb: '(', 0xf8ee: '[', 0xf8f1: '{', 0xf8f6: ')', 0xf8f9: ']', 0xf8fc: '}',
};

interface DecodedText {
  text: string;
  /** Characters that could not be decoded. */
  unknown: number;
  /** True when the text contains pieces of a tall bracket, which only wrap stacked maths. */
  tallBracket: boolean;
}

/** Decodes private-use characters. `fontName` distinguishes Symbol from other symbol fonts. */
export function decodeSymbolText(str: string, fontName = ''): DecodedText {
  let text = '';
  let unknown = 0;
  let tallBracket = false;
  const isWingdings = /wingdings/i.test(fontName);
  const isMtExtra = /mt-?\s?extra/i.test(fontName);
  // Body fonts only carry private-use characters for decoration such as list bullets.
  const isBodyFont = /calibri|arial|times|verdana|helvetica/i.test(fontName);

  for (const char of str) {
    const code = char.codePointAt(0)!;
    if (code === 0xfffd) {
      unknown += 1;
      continue;
    }
    if (code < 0xe000 || code > 0xf8ff) {
      if (code >= 32 && (code < 0x7f || code > 0x9f)) text += char;
      else if (/\s/.test(char)) text += ' ';
      else unknown += 1;
      continue;
    }
    if (code >= 0xf8e5 && code <= 0xf8fe) {
      tallBracket = true;
      text += BRACKET_TOPS[code] ?? '';
      continue;
    }
    const symbolCode = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : -1;
    if (isBodyFont) {
      text += '•';
    } else if (isWingdings) {
      // Ticks, crosses, arrows and bullets used as decoration.
      text += symbolCode === 0xfc ? '✓' : symbolCode === 0xfb ? '✗' : symbolCode === 0xe0 ? '→' : '•';
    } else if (isMtExtra) {
      if (symbolCode === 0x72) text += '→';
      else unknown += 1;
    } else if (symbolCode >= 0x20 && symbolCode <= 0x7e) {
      text += SYMBOL_LOW[symbolCode - 0x20];
    } else if (symbolCode >= 0xa1 && symbolCode <= 0xe5) {
      text += SYMBOL_HIGH[symbolCode - 0xa1];
    } else if (symbolCode === 0xf1) {
      text += '〉';
    } else if (symbolCode === 0xf2) {
      text += '∫';
    } else if (symbolCode >= 0xe6 && symbolCode <= 0xfe) {
      tallBracket = true;
      text += BRACKET_TOPS[symbolCode] ?? '';
    } else {
      unknown += 1;
    }
  }
  return { text, unknown, tallBracket };
}

interface GlyphRun {
  x: number;
  y: number;
  height: number;
  width: number;
  str: string;
  /** Set when the run is a superscript or subscript of the text to its left. */
  script?: '^' | '_';
}

/** Largest height (relative to its base) still treated as a superscript or subscript. */
const SCRIPT_HEIGHT_RATIO = 0.85;

/** Moves superscripts and subscripts onto the baseline of the text they belong to. */
function attachScripts(runs: GlyphRun[]): void {
  const original = runs.map(run => ({ run, y: run.y }));
  for (const item of original) {
    const { run } = item;
    let base: (typeof original)[number] | null = null;
    let bestGap = Infinity;
    for (const other of original) {
      if (other === item || run.height > other.run.height * SCRIPT_HEIGHT_RATIO) continue;
      const gap = run.x - (other.run.x + other.run.width);
      const rise = (item.y - other.y) / other.run.height;
      if (gap < -0.15 * other.run.height || gap > 1.2 * other.run.height) continue;
      if (rise < -0.45 || rise > 0.75 || Math.abs(rise) < 0.06) continue;
      if (gap < bestGap) {
        bestGap = gap;
        base = other;
      }
    }
    if (base) {
      run.script = item.y > base.y ? '^' : '_';
      run.y = base.y;
    }
  }
}

/**
 * True when two same-sized pieces of text sit side by side but half a line apart, which is
 * how a fraction (or a matrix row) sits next to the rest of its expression. Ordinary lines
 * are at least a full text height apart, and table columns are separated by a wide gap.
 */
function countStackedRuns(runs: GlyphRun[]): number {
  let count = 0;
  const plain = runs.filter(run => !run.script && /[\p{L}\p{N}=+−]/u.test(run.str));
  for (const run of plain) {
    const isStacked = plain.some(other => {
      const height = Math.max(run.height, other.height);
      if (Math.min(run.height, other.height) < height * 0.6) return false;
      const rise = Math.abs(run.y - other.y);
      if (rise < height * 0.35 || rise > height * 0.95) return false;
      const gap = Math.max(run.x - (other.x + other.width), other.x - (run.x + run.width));
      // Overlapping text is a page header or a merged table cell, not a fraction.
      return gap > -height * 0.3 && gap < height * 0.5;
    });
    if (isStacked) count += 1;
  }
  return count;
}

/**
 * Some recent papers embed maths fonts without character names, so the text layer reads
 * like `!^(!) +"! #$`. Those characters are otherwise rare in a mark scheme.
 */
function looksScrambled(text: string): boolean {
  const scrambled = (text.match(/[!"#$%&]/g) || []).length;
  return scrambled >= 10 && scrambled > text.replace(/\s/g, '').length * 0.04;
}

export interface ReconstructedText {
  text: string;
  /** True when the page's maths does not survive being written as lines of text. */
  hasLayoutMaths: boolean;
  /** Where each piece of text sits on the page. */
  runs: Array<Pick<GlyphRun, 'x' | 'y' | 'width' | 'height'>>;
}

/**
 * Rebuilds readable, line-ordered text from raw PDF.js text items.
 *
 * Items are grouped into lines by their baseline position, then ordered left to right.
 * A space is inserted between runs when their gap implies a word break, so per-glyph
 * item streams rejoin into words instead of `f ( x )`.
 */
export function reconstructPdfTextItems(
  items: unknown[],
  getFontName?: (fontId: string) => string,
): ReconstructedText {
  const runs: GlyphRun[] = [];
  let unknownSymbols = 0;
  let hasTallBracket = false;

  for (const raw of items) {
    const item = raw as PdfTextItemLike;
    if (!item || typeof item.str !== 'string') continue;
    const fontName = typeof item.fontName === 'string' ? getFontName?.(item.fontName) : '';
    const decoded = decodeSymbolText(item.str, fontName);
    unknownSymbols += decoded.unknown;
    hasTallBracket = hasTallBracket || decoded.tallBracket;
    const str = decoded.text;
    if (!str.trim()) continue;
    const transform = item.transform;
    if (!Array.isArray(transform) || transform.length < 6) continue;

    const x = Number(transform[4]);
    const y = Number(transform[5]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    const rawHeight = Math.abs(Number(transform[3]));
    const height = Number.isFinite(rawHeight) && rawHeight > 0
      ? rawHeight
      : typeof item.height === 'number' && item.height > 0
        ? item.height
        : 10;
    const width = typeof item.width === 'number' && item.width > 0
      ? item.width
      : str.length * height * 0.5;

    runs.push({ x, y, height, width, str });
  }

  if (runs.length === 0) return { text: '', hasLayoutMaths: unknownSymbols > 0, runs };

  attachScripts(runs);
  const hasLayoutMaths = unknownSymbols > 0 || hasTallBracket || countStackedRuns(runs) >= 2;

  // Top of the page first, then left to right.
  runs.sort((a, b) => (b.y - a.y) || (a.x - b.x));

  const lines: Array<{ y: number; runs: GlyphRun[] }> = [];
  for (const run of runs) {
    const line = lines[lines.length - 1];
    const tolerance = Math.max(2, run.height * LINE_Y_TOLERANCE_RATIO);
    if (line && Math.abs(line.y - run.y) <= tolerance) {
      line.runs.push(run);
      line.y = (line.y * (line.runs.length - 1) + run.y) / line.runs.length;
    } else {
      lines.push({ y: run.y, runs: [run] });
    }
  }

  const text = lines
    .map(line => {
      line.runs.sort((a, b) => a.x - b.x);
      let out = '';
      let prev: GlyphRun | null = null;
      let openScript: GlyphRun['script'];
      for (const run of line.runs) {
        if (run.script !== openScript) {
          if (openScript) out += ')';
          if (run.script) out = `${out.trimEnd()}${run.script}(`;
          openScript = run.script;
        }
        if (prev) {
          const gap = run.x - (prev.x + prev.width);
          const prevCharWidth = prev.width > 0
            ? prev.width / Math.max(1, prev.str.length)
            : prev.height * WORD_GAP_RATIO;
          const alreadySpaced = /\s$/.test(out) || /^\s/.test(run.str);
          if (!alreadySpaced && !out.endsWith('(') && gap > prevCharWidth * WORD_GAP_RATIO) out += ' ';
        }
        out += run.str;
        prev = run;
      }
      if (openScript) out += ')';
      return out.replace(/\s+/g, ' ').trim();
    })
    .filter(line => line.length > 0)
    .join('\n');
  return { text, hasLayoutMaths: hasLayoutMaths || looksScrambled(text), runs };
}

/** Reads one page's text, looking up real font names only when the page needs decoding. */
async function readPageText(page: PdfTextPageLike): Promise<ReconstructedText> {
  const { items } = await page.getTextContent({ includeMarkedContent: false });
  const needsFonts = items.some(raw => {
    const str = (raw as PdfTextItemLike | null)?.str;
    return typeof str === 'string' && /[\uE000-\uF8FF]/.test(str);
  });
  if (!needsFonts || !page.commonObjs || !page.getOperatorList) return reconstructPdfTextItems(items);

  // Font objects only become available once the page's operators have been loaded.
  try {
    await page.getOperatorList();
  } catch {
    return reconstructPdfTextItems(items);
  }
  const { commonObjs } = page;
  return reconstructPdfTextItems(items, fontId => {
    try {
      const font = commonObjs.has(fontId) ? commonObjs.get(fontId) as { name?: unknown } | null : null;
      return typeof font?.name === 'string' ? font.name : '';
    } catch {
      return '';
    }
  });
}

function isMatrix(value: unknown): value is Matrix {
  return Array.isArray(value) && value.length >= 6 && value.slice(0, 6).every(n => Number.isFinite(Number(n)));
}

/** Composes two affine matrices (matches pdf.js `Util.transform`). */
function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

interface ImageBox {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

/** Box a matrix maps the unit square to — where an image drawn under it lands on the page. */
function matrixBox(m: Matrix): ImageBox {
  const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]];
  const ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
  const left = Math.min(...xs);
  const bottom = Math.min(...ys);
  return { left, bottom, width: Math.max(...xs) - left, height: Math.max(...ys) - bottom };
}

/**
 * Finds where every raster image sits on the page. Images are drawn into the unit square,
 * so the active transformation matrix at each image operator gives its position and size.
 */
async function findImageBoxes(page: PdfTextPageLike): Promise<ImageBox[]> {
  if (typeof page.getOperatorList !== 'function') return [];

  let opList: { fnArray: unknown[]; argsArray: unknown[] };
  try {
    opList = await page.getOperatorList();
  } catch {
    return [];
  }
  if (!Array.isArray(opList?.fnArray)) return [];

  const { fnArray, argsArray } = opList;
  const boxes: ImageBox[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];

  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i] as number;

    if (fn === OPS_SAVE || fn === OPS_PAINT_FORM_XOBJECT_BEGIN) {
      stack.push(ctm);
      if (fn === OPS_PAINT_FORM_XOBJECT_BEGIN) {
        const matrix = (argsArray[i] as unknown[] | undefined)?.[0];
        if (isMatrix(matrix)) ctm = multiplyMatrix(ctm, matrix);
      }
      continue;
    }
    if (fn === OPS_RESTORE || fn === OPS_PAINT_FORM_XOBJECT_END) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      continue;
    }
    if (fn === OPS_TRANSFORM) {
      const matrix = argsArray[i];
      if (isMatrix(matrix)) ctm = multiplyMatrix(ctm, matrix);
      continue;
    }
    if (IMAGE_OPS.has(fn)) {
      // Group operators carry the placement on each image's own transform.
      const first = (argsArray[i] as unknown[] | undefined)?.[0];
      const transforms = (Array.isArray(first) ? first : [])
        .map(candidate => (candidate as { transform?: unknown } | null)?.transform)
        .filter(isMatrix);
      if (transforms.length > 0) {
        for (const transform of transforms) boxes.push(matrixBox(multiplyMatrix(ctm, transform)));
      } else {
        boxes.push(matrixBox(ctm));
      }
    }
  }

  return boxes;
}

/** Share of the page above which a picture is treated as an answer diagram. */
const FIGURE_MIN_COVERAGE = 0.015;

/**
 * Decides whether a page's images carry content its text is missing:
 *  - a scan: the page is one big image and has next to no text;
 *  - a symbol (e.g. ≥) or equation pasted into a line of text as a small picture;
 *  - a diagram or graph that is part of the answer. Logos in the page margins are ignored.
 */
function imagesCarryContent(
  images: ImageBox[],
  runs: Array<Pick<GlyphRun, 'x' | 'y' | 'width' | 'height'>>,
  pageSize: { width: number; height: number } | null,
  sparseText: boolean,
): boolean {
  const pageArea = pageSize ? pageSize.width * pageSize.height : 0;
  if (!pageArea) return false;

  return images.some(image => {
    const coverage = (image.width * image.height) / pageArea;
    if (coverage >= IMAGE_COVERAGE_THRESHOLD) return sparseText;
    if (sparseText) return false;

    const middle = (image.bottom + image.height / 2) / pageSize!.height;
    if (middle < 0.08 || middle > 0.9) return false;
    if (coverage >= FIGURE_MIN_COVERAGE) return true;

    return image.width >= 3 && image.height >= 3 && runs.some(run => {
      const gap = Math.max(run.x - (image.left + image.width), image.left - (run.x + run.width));
      const sameLine = run.y + run.height * 0.35 > image.bottom
        && run.y + run.height * 0.35 < image.bottom + image.height;
      return sameLine && gap < run.height * 0.8 && image.height < run.height * 5;
    });
  });
}

/**
 * Extracts text from every page of a mark-scheme PDF and flags the pages that have no
 * usable text layer so the caller can send those as images instead.
 */
export async function extractMarkSchemeText(pdf: PdfTextDocumentLike): Promise<ExtractedMarkSchemeText> {
  const pages: MarkSchemeTextPage[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    let text = '';
    let needsImage = false;
    let page: PdfTextPageLike | null = null;
    try {
      page = await pdf.getPage(pageNumber);
      const content = await readPageText(page);
      text = content.text;
      const sparseText = text.replace(/\s+/g, '').length < MARK_SCHEME_MIN_PAGE_TEXT_CHARS;
      needsImage = content.hasLayoutMaths || imagesCarryContent(
        await findImageBoxes(page),
        content.runs,
        page.getViewport?.({ scale: 1 }) ?? null,
        sparseText,
      );
    } catch {
      // A page whose text cannot be read is still worth showing.
      needsImage = Boolean(page);
    }

    page?.cleanup?.();

    pages.push({ pageNumber, text, needsImage });
  }

  const text = pages
    .filter(page => !page.needsImage && page.text)
    .map(page => `--- Mark scheme, page ${page.pageNumber} ---\n${page.text}`)
    .join('\n\n');

  return {
    pages,
    text,
    imagePages: pages.filter(page => page.needsImage).map(page => page.pageNumber),
  };
}

/**
 * Appends the extracted mark-scheme text to a prompt. Returns the prompt unchanged when
 * there is no text (e.g. a scanned scheme sent entirely as images).
 */
export function appendMarkSchemeTextToPrompt(prompt: string, markSchemeText: string | null | undefined): string {
  const trimmed = (markSchemeText || '').trim();
  if (!trimmed) return prompt;
  return `${prompt}\n\nOFFICIAL MARK SCHEME (extracted from the official PDF text layer — strict authority; x^(2) is a superscript and x_(1) a subscript):\n${trimmed}\n\nEND OF MARK SCHEME`;
}

/**
 * A page is treated as blank (and skipped) when its text layer has no letters at all
 * (only a footer code) or is a short "blank page" marker.
 */
function isBlankPaperPageText(text: string): boolean {
  const letters = text.replace(/[^a-z]/gi, '').toLowerCase();
  if (letters.length === 0) return true;
  return letters.length <= 30 && letters.includes('blank');
}

export interface ExtractedQuestionPaperText {
  /** Page-labelled text for every content page (cover and blank pages excluded). */
  text: string;
  /** Page numbers skipped as the cover page or as blank pages. */
  skippedPages: number[];
}

/**
 * Extracts the text layer of a past-paper question PDF, sending the questions to the AI as
 * text instead of as page images. The first page (cover) and any blank pages are skipped;
 * pages the student wrote on are still sent as images by the caller.
 *
 * Single-question/topical PDFs have no cover page, so pass `{ skipFirstPage: false }`.
 */
export async function extractQuestionPaperText(
  pdf: PdfTextDocumentLike,
  options?: { skipFirstPage?: boolean },
): Promise<ExtractedQuestionPaperText> {
  const parts: string[] = [];
  const skippedPages: number[] = [];
  const skipFirstPage = options?.skipFirstPage !== false;

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    if (skipFirstPage && pageNumber === 1) {
      skippedPages.push(pageNumber);
      continue;
    }

    let text = '';
    try {
      const page = await pdf.getPage(pageNumber);
      ({ text } = await readPageText(page));
      page.cleanup?.();
    } catch {
      text = '';
    }

    if (isBlankPaperPageText(text)) {
      skippedPages.push(pageNumber);
      continue;
    }

    // Ruled answer lines are long runs of dots or underscores that only pad the prompt.
    const withoutAnswerLines = text.replace(/([._…])(?:\s?\1){5,}/g, '...').replace(/(?:^\.\.\.$\n?){2,}/gm, '...\n');
    parts.push(`--- Question paper, page ${pageNumber} ---\n${withoutAnswerLines}`);
  }

  return { text: parts.join('\n\n'), skippedPages };
}

/**
 * Appends the extracted question-paper text to a prompt. Returns the prompt unchanged when
 * there is no text (e.g. an app-generated paper sent entirely as images).
 */
export function appendQuestionPaperTextToPrompt(prompt: string, questionPaperText: string | null | undefined): string {
  const trimmed = (questionPaperText || '').trim();
  if (!trimmed) return prompt;
  return `${prompt}\n\nQUESTION PAPER (extracted from the official PDF text layer — the questions, with the cover and blank pages omitted; x^(2) is a superscript, x_(1) a subscript, and a stacked fraction may be split over two lines):\n${trimmed}\n\nEND OF QUESTION PAPER`;
}
