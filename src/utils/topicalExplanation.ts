import type { Question } from '../components/TopicalQuiz';
import { loadPdfDocument } from './pdfThumbnail';
import { getCachedPdfPageCount, getCachedPdfPageRenders } from './pdfPageRenderCache';
import { getAssetAuthHeaders, resolveFromR2 } from './r2Utils';
import { loadAnnotations } from './pdfIndexedDBStorage';
import { supabase } from '../lib/supabaseClient';
import {
  applyStoredAnnotation,
  type StoredVectorAnnotations,
  type StoredVectorPage,
} from './pdfVectorAnnotationStorage';
import {
  appendMarkSchemeTextToPrompt,
  appendQuestionPaperTextToPrompt,
  extractMarkSchemeText,
  extractQuestionPaperText,
  type PdfTextDocumentLike,
} from './markSchemeText';
import {
  appendImageListToPrompt,
  confirmTotalWithMarkScheme,
  describeTotals,
  extractQuestionTotalMarks,
  verifyMarks,
} from './markingChecks';

export { appendMarkSchemeTextToPrompt, appendQuestionPaperTextToPrompt } from './markSchemeText';

export const TOPICAL_EXPLANATION_PROMPT_VERSION = '2027-01-01-v14';
export const TOPICAL_EXPLANATION_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const TOPICAL_EXPLANATION_MAX_FILES = 5;

/** Pixel-width target for a page the student wrote on — handwriting needs the extra detail. */
export const WRITTEN_PAGE_MAX_WIDTH = 1200;
/** Pixel-width target for pages without handwriting (printed text, diagrams, scans). */
export const DIAGRAM_PAGE_MAX_WIDTH = 600;
/** Pixel-width target for mark-scheme pages sent as images — small indices must stay legible. */
const MARK_SCHEME_PAGE_MAX_WIDTH = 1000;
/** Keeps unusually narrow PDF pages from being enlarged far beyond their detail. */
const MAX_PAGE_RENDER_SCALE = 2.2;
const PAGE_IMAGE_QUALITY = 0.65;
/** Renders start at full size and are only reduced when the upload limit is exceeded. */
const MAX_RENDER_ATTEMPTS = 6;

/** Picks the next page width and JPEG quality after an attempt came out too large. */
function shrinkToBudget(maxWidth: number, quality: number, totalBytes: number): { maxWidth: number; quality: number } {
  const ratio = Math.sqrt(TOPICAL_EXPLANATION_MAX_IMAGE_BYTES / totalBytes) * 0.95;
  return {
    maxWidth: Math.max(400, Math.floor(maxWidth * Math.min(0.9, ratio))),
    // Blurry strokes are harder to read than small ones, so quality drops slowly.
    quality: Math.max(0.35, quality * 0.9),
  };
}

/**
 * Caps a page's render width by tier: pages with handwriting keep up to `WRITTEN_PAGE_MAX_WIDTH`
 * (down to the payload-pressure `baseMaxWidth`), other pages are capped at `DIAGRAM_PAGE_MAX_WIDTH`.
 */
function pageImageWidth(baseMaxWidth: number, hasInk: boolean): number {
  return Math.min(baseMaxWidth, hasInk ? WRITTEN_PAGE_MAX_WIDTH : DIAGRAM_PAGE_MAX_WIDTH);
}

/** Question-page images plus the document text extracted from the PDF text layers. */
export interface PreparedTopicalPayload {
  files: File[];
  /** Mark-scheme text sent to the AI in the prompt. Empty when there is no usable text layer. */
  markSchemeText: string;
  /**
   * Question-paper text (past papers only). When present, only pages the student wrote on
   * are included as images; the questions themselves travel as this text.
   */
  questionPaperText?: string;
  /** Marks each question is worth, keyed by question number, when the paper states it. */
  questionTotals?: Record<number, number>;
}

/** Reads a question or mark-scheme PDF's text. */
async function loadPdfText(url: string): Promise<string> {
  const pdf = await loadPdfDocument(url);
  try {
    return (await extractQuestionPaperText(pdf as unknown as PdfTextDocumentLike, { skipFirstPage: false })).text;
  } finally {
    await pdf.destroy();
  }
}

/** Reads what each question is worth. Best effort: questions that do not say are left out. */
async function loadQuestionTotals(
  questions: Array<{ questionNumber: number; url: string | undefined; markSchemeUrl?: string | null }>,
): Promise<Record<number, number>> {
  const totals: Record<number, number> = {};
  await Promise.all(questions.map(async ({ questionNumber, url, markSchemeUrl }) => {
    if (!url) return;
    try {
      const text = await loadPdfText(url);
      const total = extractQuestionTotalMarks(text)
        ?? (markSchemeUrl ? confirmTotalWithMarkScheme(text, await loadPdfText(markSchemeUrl)) : null);
      if (total) totals[questionNumber] = total;
    } catch {
      // The total is only a cross-check, so marking continues without it.
    }
  }));
  return totals;
}

export interface TopicalExplanationSection {
  kind: 'part' | 'question' | 'option' | 'answer';
  label: string;
  content: string;
  mark?: string;
}

export const NON_MCQ_EXPLANATION_PROMPT = `Patient, clear tutor. Images: the question paper pages. The official mark scheme is provided as extracted text after the images (use it privately as authority). Your job is to EXPLAIN the answer and teach the student how to arrive at it — NEVER just state the final answer or copy mark-scheme points.

Format EXACTLY one block per labelled part/subpart in order (e.g. (a), (b), (a i), (a ii), (b) — match labels exactly, never invent or merge subparts). Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::part <label>
<step-by-step teaching explanation>
:::

If unlabelled, use:
:::question
<step-by-step teaching explanation>
:::

Rules:
- Process all images/pages in order; cover every visible part/subpart without skipping. If a part is unclear, say what is unclear inside its block.
- Never output a bare value, equation, or one-line answer without explaining WHY it is true and HOW it is obtained from the question's data and underlying concept/principle.
- Walk through the reasoning step by step: explain why each formula, rule, or reagent/step is chosen, show the substitution/intermediate steps clearly, and connect them to the final result.
- Do not quote/restate the question or mention the mark scheme or mark allocations.
- Use the single shortest, most reliable valid method. Keep it clear and focused — no filler or recaps.
- Convert mark-scheme shorthand (e.g. x^2, exp(x)) into proper KaTeX (\\(x^{2}\\), \\(e^{x}\\)).
- Note dependencies on earlier parts. Never emit a bare ::: inside content.
- Output only the blocks.`;

export const MCQ_EXPLANATION_PROMPT = `Patient, clear tutor. Images show MCQ(s). Authoritative correct answer from mcq_ans.json: <correct answer letter>. Your job is to EXPLAIN how to solve the question and why each option is right or wrong — NEVER just announce which letter is right.

Format EXACTLY one block per option in order (A–D or A–E). Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::option <letter>
<clear explanation of why this option is correct or incorrect>
:::

Rules:
- Process all attached pages and MCQs in order. Include every option.
- For the correct option, teach the full reasoning step by step (key concept/formula, how the question's values lead to it, and why it satisfies the condition) rather than just stating it is right.
- For incorrect options, state the specific error, calculation mistake, or misconception that makes it wrong.
- Do not restate the question/options, announce the correct letter separately, or mention mark schemes/marks.
- Use the shortest reliable method. Proper KaTeX (\\(x^{2}\\), \\(e^{x}\\)).
- If unclear, state what is unclear. Never emit a bare ::: inside content.
- Output only the blocks.`;

export const NON_MCQ_CHECK_PROMPT = `Encouraging examiner marking a student's annotated attempt. Images: question paper with overlaid student annotations (handwriting, drawings, shapes like lines/rectangles/ellipses/ticks, typed text, plus any annotated side or extra blank working pages). The official mark scheme is provided as extracted text after the images (strict authority); any mark-scheme page that text cannot show faithfully (such as stacked fractions or diagrams) is attached as an image after the question pages instead.

Mark every part/subpart in order matching exact labels. Put marks gained in brackets on the header line so the UI shows them while collapsed. Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::part <label> [X/Y]
<feedback>
:::

If unlabelled (no parts at all):
:::question [X/Y]
<feedback>
:::

Rules:
- Carefully read ALL annotations across every question page and blank page — including freehand writing, shapes (lines, rectangles, circles/ellipses, check marks), and typed text.
- This is marking, not a lesson on the whole question. Focus on what the student got wrong: keep each part as long as it needs to explain the exact mistake and the fix, but don't re-teach concepts they clearly applied correctly and don't pad with filler.
- If the question has labelled parts (e.g. (a), (b)), output ONLY :::part blocks — NEVER add an extra :::question or overall/total summary block (the UI calculates the total mark automatically). Only use :::question when the question has no parts.
- Award marks strictly per mark scheme (method, accuracy, ECF). Put exact ratio [X/Y] in header; do NOT repeat "Marks: X/Y" or "Overall: X/Y" in body.
- Wrong/partial: briefly note what's right (if anything), then concentrate on the exact error/missing step and show how to correct it.
- Full marks (correct): confirm it's right with brief encouragement (e.g. "Excellent!", "Great work!", "Spot on!"). Add a tip only if genuinely useful — don't over-explain.
- No attempt visible: give [0/Y], state no attempt was found, and briefly show how to earn the marks.
- If handwriting/annotation is unclear, state what is unclear instead of guessing.
- Never emit a bare ::: inside content. Output only the blocks.`;

interface TopicalAiContext {
  level: string;
  board: string;
  subject: string;
}

function getTopicalAiContext(question: Question): TopicalAiContext | null {
  const questionUrl = question.questionContent;
  if (!questionUrl) return null;

  try {
    const pathname = new URL(questionUrl, window.location.origin).pathname;
    const parts = pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
    if (parts[0] !== 'topicals' || parts.length < 4) return null;

    const [, level, board, subject] = parts;
    return { level, board, subject };
  } catch {
    return null;
  }
}

export function getTopicalAiSubject(question: Question): string | null {
  const context = getTopicalAiContext(question);
  if (!context) return null;

  const normalizedLevel = context.level.toLowerCase();
  const normalizedBoard = context.board.toLowerCase();
  const levelPrefix = normalizedLevel === 'igcse'
    ? 'IG'
    : normalizedLevel === 'ial' || (normalizedLevel === 'a-level' && normalizedBoard === 'edexcel')
      ? 'IAL'
      : normalizedLevel === 'a-level'
        ? 'A'
        : normalizedLevel.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const knownSubjectSuffix: Record<string, string> = {
    physics: 'Phy',
    chemistry: 'Chem',
    biology: 'Bio',
  };
  const subjectSuffix = knownSubjectSuffix[context.subject.toLowerCase()]
    || context.subject.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
  return levelPrefix && subjectSuffix ? `${levelPrefix}_${subjectSuffix}` : null;
}

export function getTopicalMathGuidance(question: Question): string | null {
  const context = getTopicalAiContext(question);
  if (!context || !/(math|mechanics|statistics)/i.test(context.subject)) return null;

  const level = context.level.toLowerCase() === 'igcse'
    ? 'IGCSE'
    : context.level.toLowerCase() === 'ial'
      ? 'International A Level'
      : context.level.toLowerCase() === 'a-level'
        ? 'A Level'
        : context.level;
  const board = context.board.charAt(0).toUpperCase() + context.board.slice(1);

  return `MATH (${level} ${board}, ${context.subject}): Use methods and notation taught at this exact level (only use a more advanced method if the mark scheme does). Choose the shortest reliable valid method. Convert MS shorthand (x^2, exp(x)) to KaTeX. Include units/exact values/required accuracy. For Mechanics/Statistics, state the model and assumptions first.`;
}

export const ADMIN_JSXGRAPH_PROMPT = `JSXGRAPH (optional — only when a diagram genuinely helps; add sliders or simple animation only if helpful):
Put inside the relevant ::: block as a fenced \`jsxgraph\` block (plain JS using only \`JXG\`, \`board\`, and optional \`animate\`, no HTML/imports/KaTeX wrapper):
\`\`\`jsxgraph title="Short title"
const board = JXG.JSXGraph.initBoard('jxgbox', { boundingbox: [-6, 6, 6, -6], axis: true, keepaspectratio: true, showCopyright: false, showNavigation: true });
\`\`\`
Rules:
- Container id \`'jxgbox'\`, \`showCopyright: false\`. Use \`keepaspectratio: true\` for geometry/circles/vectors/angles/transformations (omit only for skewed function scales).
- For \`angle\`/\`nonreflexangle\`: sweeps anti-clockwise from ray BA to BC (reverse order flips interior/reflex; use \`nonreflexangle\` for ≤180°). Always pass \`orthoType: 'sector'\` or small \`radius\` (0.4–0.6) with low \`fillOpacity\` (e.g. 0.12) to avoid oversized yellow 90° squares. Pass explicit \`name\` or \`withLabel: false\` to avoid auto Greek letters; use \`anchorX: 'right'\` for left-side text labels.
- Use ONLY valid JSXGraph element types and API (never invent or borrow names from SVG/Canvas/GeoGebra, e.g. no \`'polyline'\` — use \`'curve'\` with \`[xs, ys]\`, \`'polygonalchain'\`, or \`'segment'\`). Use \`'segment'\` for finite lines (\`'line'\` is infinite).
- Optional simple animation (only when motion clarifies the concept, e.g. moving point, tangent sweep, wave, rotation): call \`animate((t) => { /* t is 0..1; update coords/slider then board.update() */ }, { duration: 4000, loop: true, pingPong: false })\`. It automatically adds Play/Pause and Replay controls — do not write your own \`setInterval\`/\`requestAnimationFrame\` loops.`;

export type ExplanationContentSegment =
  | { type: 'text'; value: string }
  | { type: 'jsxgraph'; title?: string; code: string };

export function parseExplanationContentSegments(content: string): ExplanationContentSegment[] {
  const segments: ExplanationContentSegment[] = [];
  const blockPattern = /```jsxgraph(?:\s+title=["']([^"']*)["'])?[ \t]*\r?\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  let lastIndex = 0;

  while ((match = blockPattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      const text = content.slice(lastIndex, match.index);
      if (text.trim()) segments.push({ type: 'text', value: text });
    }
    const title = match[1]?.trim() || undefined;
    const code = match[2].trim();
    if (code) {
      segments.push({ type: 'jsxgraph', title, code });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    const trailing = content.slice(lastIndex);
    if (trailing.trim() || segments.length === 0) {
      segments.push({ type: 'text', value: trailing });
    }
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: content }];
}

export function getTopicalExplanationPrompt(
  question: Question,
  isMcq: boolean,
  correctAnswer?: string,
  options?: { includeJsxGraph?: boolean },
): string {
  const defaultPrompt = isMcq
    ? MCQ_EXPLANATION_PROMPT.replace('<correct answer letter>', correctAnswer || '')
    : NON_MCQ_EXPLANATION_PROMPT;
  const mathGuidance = getTopicalMathGuidance(question);
  const parts: string[] = [];
  if (mathGuidance) parts.push(mathGuidance);
  if (options?.includeJsxGraph ?? true) parts.push(ADMIN_JSXGRAPH_PROMPT);
  parts.push(defaultPrompt);
  return parts.join('\n\n');
}

export function getTopicalCheckPrompt(
  question: Question,
  options?: { includeJsxGraph?: boolean; totalMarks?: number | null },
): string {
  const mathGuidance = getTopicalMathGuidance(question);
  const parts: string[] = [];
  if (mathGuidance) parts.push(mathGuidance);
  if (options?.includeJsxGraph) parts.push(ADMIN_JSXGRAPH_PROMPT);
  parts.push(options?.totalMarks
    ? `${NON_MCQ_CHECK_PROMPT}\n- This question is worth ${options.totalMarks} marks, so the Y values must add up to exactly ${options.totalMarks}.`
    : NON_MCQ_CHECK_PROMPT);
  return parts.join('\n\n');
}

export const FLUSH_PDF_ANNOTATIONS_EVENT = 'learnmates:flush-pdf-annotations';

export interface FlushPdfAnnotationsDetail {
  pdfUrl: string;
  promises: Promise<void>[];
}

export function hasStoredAnnotations(stored: StoredVectorAnnotations | null): boolean {
  if (!stored || !stored.pages) return false;
  return Object.values(stored.pages).some(page => hasPageContent(page));
}

export async function loadStoredQuestionAnnotations(
  questionUrl: string,
): Promise<StoredVectorAnnotations | null> {
  if (typeof window !== 'undefined') {
    const detail: FlushPdfAnnotationsDetail = { pdfUrl: questionUrl, promises: [] };
    window.dispatchEvent(new CustomEvent<FlushPdfAnnotationsDetail>(FLUSH_PDF_ANNOTATIONS_EVENT, { detail }));
    if (detail.promises.length > 0) {
      await Promise.allSettled(detail.promises);
    }
  }
  const temporary = await loadAnnotations(questionUrl, 'temporary');
  if (hasStoredAnnotations(temporary)) return temporary;
  const permanent = await loadAnnotations(questionUrl, 'permanent');
  if (hasStoredAnnotations(permanent)) return permanent;
  return null;
}

export function createTopicalExplanationCacheKey(
  questionUrl: string,
  markSchemeUrl: string | null,
  isMcq: boolean,
  correctAnswer?: string,
  promptVersion = TOPICAL_EXPLANATION_PROMPT_VERSION,
): Promise<string> {
  const content = [
    promptVersion,
    isMcq ? 'mcq' : 'non-mcq',
    questionUrl,
    isMcq ? correctAnswer?.trim().toUpperCase() || '' : markSchemeUrl || '',
  ].join('\n');
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(content)).then(digest =>
    Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  );
}

export function parseTopicalExplanation(
  answer: string,
  expectedKind: 'part' | 'option',
): { sections: TopicalExplanationSection[]; isStructured: boolean } {
  const sections: TopicalExplanationSection[] = [];
  const blockPattern = /^:::(part|question|option)\s+(.+?)\s*\r?$/gm;
  let match: RegExpExecArray | null;
  let previousMatch: RegExpExecArray | null = null;

  while ((match = blockPattern.exec(answer)) !== null) {
    if (previousMatch) {
      const kind = previousMatch[1] as TopicalExplanationSection['kind'];
      const content = answer
        .slice(previousMatch.index + previousMatch[0].length, match.index)
        .replace(/^\r?\n/, '')
        .replace(/(?:^|\r?\n)[ \t]*:::[ \t]*(?=\r?\n|$)/g, '\n')
        .trim();
      if (kind === 'question' || kind === expectedKind) {
        sections.push({ kind, label: previousMatch[2].trim(), content });
      }
    }
    previousMatch = match;
  }

  if (previousMatch) {
    const kind = previousMatch[1] as TopicalExplanationSection['kind'];
    const content = answer
      .slice(previousMatch.index + previousMatch[0].length)
      .replace(/^\r?\n/, '')
      .replace(/(?:^|\r?\n)[ \t]*:::[ \t]*(?=\r?\n|$)/g, '\n')
      .trim();
    if (kind === 'question' || kind === expectedKind) {
      sections.push({ kind, label: previousMatch[2].trim(), content });
    }
  }

  if (sections.length > 0) {
    const hasPartSection = sections.some(section => section.kind === 'part');
    const filtered = hasPartSection
      ? sections.filter(section => section.kind !== 'question')
      : sections;
    return { sections: filtered.length > 0 ? filtered : sections, isStructured: true };
  }
  return {
    sections: [{ kind: 'answer', label: 'Explanation', content: answer.trim() }],
    isStructured: false,
  };
}

export function parseTopicalCheck(
  answer: string,
): { sections: TopicalExplanationSection[]; isStructured: boolean } {
  const sections: TopicalExplanationSection[] = [];
  const blockPattern = /^:::(part|question)(?:[ \t]+(.+?))?[ \t]*\r?$/gm;
  let match: RegExpExecArray | null;
  let previousMatch: RegExpExecArray | null = null;

  const pushBlock = (headerMatch: RegExpExecArray, rawContent: string) => {
    const kind = headerMatch[1] as 'part' | 'question';
    const rawHeader = (headerMatch[2] || '').trim();
    let label = kind === 'question' ? 'Question' : rawHeader;
    let mark: string | undefined;

    const markMatch = rawHeader.match(/\[\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\]/);
    if (markMatch) {
      mark = `${markMatch[1]}/${markMatch[2]}`;
      const cleanedLabel = rawHeader.replace(markMatch[0], '').trim();
      if (cleanedLabel) label = cleanedLabel;
    }

    const content = rawContent
      .replace(/^\r?\n/, '')
      .replace(/(?:^|\r?\n)[ \t]*:::[ \t]*(?=\r?\n|$)/g, '\n')
      .trim();

    if (!mark) {
      const bodyMarkMatch = content.match(/\*\*\s*Marks?\s*:\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\*\*/i);
      if (bodyMarkMatch) {
        mark = `${bodyMarkMatch[1]}/${bodyMarkMatch[2]}`;
      }
    }

    sections.push({ kind, label, content, mark });
  };

  while ((match = blockPattern.exec(answer)) !== null) {
    if (previousMatch) {
      pushBlock(
        previousMatch,
        answer.slice(previousMatch.index + previousMatch[0].length, match.index),
      );
    }
    previousMatch = match;
  }

  if (previousMatch) {
    pushBlock(
      previousMatch,
      answer.slice(previousMatch.index + previousMatch[0].length),
    );
  }

  if (sections.length > 0) {
    const hasPartSection = sections.some(section => section.kind === 'part');
    const filtered = hasPartSection
      ? sections.filter(section => section.kind !== 'question')
      : sections;
    return { sections: filtered.length > 0 ? filtered : sections, isStructured: true };
  }
  return {
    sections: [{ kind: 'answer', label: 'Check Result', content: answer.trim() }],
    isStructured: false,
  };
}

function blobToFile(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: blob.type });
}

async function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Could not encode a PDF page as an image.')),
      'image/jpeg',
      quality,
    );
  });
}

async function imageToJpegFile(
  imageSource: Blob | string,
  filename: string,
  maxWidth: number,
  quality: number,
): Promise<File> {
  const image = typeof imageSource === 'string'
    ? await createImageBitmap(await fetch(imageSource).then(response => response.blob()))
    : await createImageBitmap(imageSource);
  const scale = Math.min(1, maxWidth / image.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(image.width * scale));
  canvas.height = Math.max(1, Math.floor(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    image.close();
    throw new Error('Your browser could not prepare document images.');
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await canvasToJpeg(canvas, quality);
  canvas.width = 0;
  canvas.height = 0;
  return blobToFile(blob, filename);
}

/** Renders one PDF page to a JPEG blob. Used for mark-scheme pages that have no text layer. */
async function renderPdfPageToJpegBlob(
  pdf: Awaited<ReturnType<typeof loadPdfDocument>>,
  pageNumber: number,
  maxWidth: number,
  quality: number,
): Promise<Blob> {
  const page = await pdf.getPage(pageNumber);
  const unscaledViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(MAX_PAGE_RENDER_SCALE, maxWidth / unscaledViewport.width);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not prepare PDF page images.');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const blob = await canvasToJpeg(canvas, quality);
  canvas.width = 0;
  canvas.height = 0;
  page.cleanup();
  return blob;
}

async function compositeAnnotationOntoCanvas(
  baseCanvas: HTMLCanvasElement,
  storedPage: StoredVectorPage | undefined,
  quality: number,
): Promise<Blob> {
  if (!storedPage || (storedPage.actions.length === 0 && !storedPage.rasterFallback)) {
    return canvasToJpeg(baseCanvas, quality);
  }

  const baseW = baseCanvas.width;
  const baseH = baseCanvas.height;
  const hasExtendedSpace = Boolean(
    storedPage.pageBufferWidth
    && storedPage.pageBufferHeight
    && storedPage.width > 0
    && storedPage.height > storedPage.pageBufferHeight,
  );

  let targetCanvas = baseCanvas;
  let pageBufferWidth = baseW;
  let pageBufferHeight = baseH;
  let createdTarget = false;

  if (hasExtendedSpace) {
    const scaleX = baseW / storedPage.pageBufferWidth!;
    const targetH = Math.max(baseH, Math.round(storedPage.height * scaleX));
    targetCanvas = document.createElement('canvas');
    targetCanvas.width = baseW;
    targetCanvas.height = targetH;
    const targetCtx = targetCanvas.getContext('2d');
    if (!targetCtx) throw new Error('Your browser could not prepare annotated page images.');
    targetCtx.fillStyle = '#fff';
    targetCtx.fillRect(0, 0, baseW, targetH);
    targetCtx.drawImage(baseCanvas, 0, 0, baseW, baseH);
    pageBufferWidth = baseW;
    pageBufferHeight = baseH;
    createdTarget = true;
  }

  const targetCtx = targetCanvas.getContext('2d');
  if (!targetCtx) {
    if (createdTarget) {
      targetCanvas.width = 0;
      targetCanvas.height = 0;
    }
    throw new Error('Your browser could not prepare annotated page images.');
  }

  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = targetCanvas.width;
  overlayCanvas.height = targetCanvas.height;
  const overlayCtx = overlayCanvas.getContext('2d');
  if (overlayCtx) {
    await applyStoredAnnotation(
      overlayCtx,
      overlayCanvas,
      storedPage,
      storedPage.pdfPageWidthAtScale1,
      pageBufferWidth,
      pageBufferHeight,
    );
    targetCtx.drawImage(overlayCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
  }
  overlayCanvas.width = 0;
  overlayCanvas.height = 0;

  const blob = await canvasToJpeg(targetCanvas, quality);
  if (createdTarget) {
    targetCanvas.width = 0;
    targetCanvas.height = 0;
  }
  return blob;
}

async function imageSourceToCanvas(
  imageSource: Blob | string,
  maxWidth: number,
): Promise<HTMLCanvasElement> {
  const image = typeof imageSource === 'string'
    ? await createImageBitmap(await fetch(imageSource).then(response => response.blob()))
    : await createImageBitmap(imageSource);
  const scale = Math.min(1, maxWidth / image.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(image.width * scale));
  canvas.height = Math.max(1, Math.floor(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    image.close();
    throw new Error('Your browser could not prepare document images.');
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

function hasPageContent(storedPage: StoredVectorPage | undefined): storedPage is StoredVectorPage {
  if (!storedPage) return false;
  if (storedPage.rasterFallback) return true;
  return storedPage.actions.some(action => {
    if (action.type === 'text') return action.text.trim().length > 0;
    if (action.type === 'freehand') return action.tool === 'pen' && action.points.length > 0;
    // Shapes: line, rectangle, ellipse, check
    return true;
  });
}

function collectExtraBlankPageNumbers(
  pages: Record<string, StoredVectorPage>,
  basePageCount: number,
): number[] {
  const pageNumbers = new Set<number>();
  for (const key of Object.keys(pages)) {
    const num = Number(key);
    if (!Number.isFinite(num)) continue;
    if (num > basePageCount) {
      pageNumbers.add(num);
    } else if (num < -1) {
      // Side blank pages encode their parent as -(pageNum * 2) (left) and -(pageNum * 2 + 1) (right).
      const parentPage = Math.floor(Math.abs(num) / 2);
      if (parentPage > basePageCount) pageNumbers.add(parentPage);
    }
  }
  return Array.from(pageNumbers).sort((a, b) => a - b);
}

async function renderBlankAnnotatedPage(
  storedPage: StoredVectorPage,
  maxWidth: number,
  quality: number,
  filename: string,
): Promise<File> {
  const canvas = document.createElement('canvas');
  const ratio = storedPage.width > 0 ? storedPage.height / storedPage.width : 1.414;
  canvas.width = Math.max(1, Math.floor(maxWidth));
  canvas.height = Math.max(1, Math.floor(maxWidth * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not prepare annotated blank page images.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await compositeAnnotationOntoCanvas(canvas, storedPage, quality);
  canvas.width = 0;
  canvas.height = 0;
  return blobToFile(blob, filename);
}

async function stitchImageFiles(
  group: File[],
  filename: string,
  quality: number,
): Promise<File> {
  if (group.length === 1) return group[0];

  const bitmaps = await Promise.all(group.map(file => createImageBitmap(file)));
  try {
    const gap = 12;
    const width = Math.max(...bitmaps.map(bitmap => bitmap.width));
    const totalHeight = bitmaps.reduce((sum, bitmap) => sum + bitmap.height, 0) + gap * (bitmaps.length - 1);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = totalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not combine document page images.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, totalHeight);

    let y = 0;
    for (let index = 0; index < bitmaps.length; index += 1) {
      const bitmap = bitmaps[index];
      const x = Math.floor((width - bitmap.width) / 2);
      ctx.drawImage(bitmap, x, y);
      y += bitmap.height;
      if (index < bitmaps.length - 1) {
        ctx.fillStyle = '#d1d5db';
        ctx.fillRect(0, y + Math.floor(gap / 2) - 1, width, 2);
        y += gap;
      }
    }

    const blob = await canvasToJpeg(canvas, quality);
    canvas.width = 0;
    canvas.height = 0;
    return blobToFile(blob, filename);
  } finally {
    bitmaps.forEach(bitmap => bitmap.close());
  }
}

async function packGroupIntoSlots(
  group: File[],
  slots: number,
  prefix: string,
  quality: number,
): Promise<File[]> {
  if (group.length <= slots) return group;
  const result: File[] = [];
  const baseSize = Math.floor(group.length / slots);
  const remainder = group.length % slots;
  let offset = 0;
  for (let i = 0; i < slots; i += 1) {
    const size = baseSize + (i < remainder ? 1 : 0);
    const chunk = group.slice(offset, offset + size);
    offset += size;
    result.push(await stitchImageFiles(
      chunk,
      `${prefix}-sheet-${String(i + 1).padStart(2, '0')}.jpg`,
      quality,
    ));
  }
  return result;
}

async function packFilesIntoLimit(
  files: File[],
  maxFiles: number,
  quality: number,
): Promise<File[]> {
  if (files.length <= maxFiles) return files;

  const questionFiles = files.filter(file => file.name.startsWith('question-'));
  const markSchemeFiles = files.filter(file => file.name.startsWith('mark-scheme-'));
  const otherFiles = files.filter(
    file => !file.name.startsWith('question-') && !file.name.startsWith('mark-scheme-'),
  );

  if (otherFiles.length > 0 || (questionFiles.length === 0 && markSchemeFiles.length === 0)) {
    return packGroupIntoSlots(files, maxFiles, 'pages', quality);
  }

  if (markSchemeFiles.length === 0) {
    return packGroupIntoSlots(questionFiles, maxFiles, 'question', quality);
  }
  if (questionFiles.length === 0) {
    return packGroupIntoSlots(markSchemeFiles, maxFiles, 'mark-scheme', quality);
  }

  const total = questionFiles.length + markSchemeFiles.length;
  let questionSlots = Math.max(1, Math.min(maxFiles - 1, Math.round((questionFiles.length / total) * maxFiles)));
  let markSchemeSlots = maxFiles - questionSlots;
  if (questionSlots > questionFiles.length) {
    questionSlots = questionFiles.length;
    markSchemeSlots = maxFiles - questionSlots;
  } else if (markSchemeSlots > markSchemeFiles.length) {
    markSchemeSlots = markSchemeFiles.length;
    questionSlots = maxFiles - markSchemeSlots;
  }

  const packedQuestion = await packGroupIntoSlots(questionFiles, questionSlots, 'question', quality);
  const packedMarkScheme = await packGroupIntoSlots(markSchemeFiles, markSchemeSlots, 'mark-scheme', quality);
  return [...packedQuestion, ...packedMarkScheme];
}

async function renderPdfPages(
  question: Question,
  markSchemeUrl: string | null,
  questionAnnotations?: StoredVectorAnnotations | null,
  options?: { noFileLimit?: boolean; sendQuestionAsText?: boolean },
): Promise<PreparedTopicalPayload> {
  const sourceInputs = [
    {
      url: question.questionContent!,
      type: question.questionContentType || 'pdf',
      name: 'question',
      isQuestion: true,
    },
  ];
  // Mark schemes are sent as extracted text; only pages without a usable text layer are rendered.
  const markSchemeIsImageFile = markSchemeUrl
    ? question.markSchemeType
      ? question.markSchemeType === 'image'
      : /\.(?:png|jpe?g|webp|gif)(?:$|[?#])/i.test(markSchemeUrl)
    : false;
  let markSchemeText = '';
  let msPdf: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
  let msFallbackPages: number[] = [];
  let msImageBlob: Blob | null = null;
  const sources: Array<{
    url: string;
    type: 'pdf' | 'image';
    name: string;
    isQuestion: boolean;
    pdf: Awaited<ReturnType<typeof loadPdfDocument>> | null;
    cachedPages: Map<number, string>;
    pageCount: number;
  }> = [];

  try {
    if (markSchemeUrl) {
      if (markSchemeIsImageFile) {
        const resolvedMsUrl = (await resolveFromR2(markSchemeUrl)) || markSchemeUrl;
        const absoluteMsUrl = resolvedMsUrl.startsWith('http') || resolvedMsUrl.startsWith('blob:')
          ? resolvedMsUrl
          : new URL(resolvedMsUrl, window.location.origin).href;
        const msResponse = await fetch(absoluteMsUrl, { headers: getAssetAuthHeaders() });
        if (!msResponse.ok) throw new Error(`Could not load the mark-scheme image (${msResponse.status}).`);
        msImageBlob = await msResponse.blob();
      } else {
        msPdf = await loadPdfDocument(markSchemeUrl);
        const extracted = await extractMarkSchemeText(msPdf as unknown as PdfTextDocumentLike);
        markSchemeText = extracted.text;
        msFallbackPages = extracted.imagePages;
      }
    }

    for (const source of sourceInputs) {
      const cachedRenders = source.type === 'pdf' ? getCachedPdfPageRenders(source.url) : [];
      const cachedPages = new Map<number, string>(
        cachedRenders.map((page): [number, string] => [page.pageNumber, page.dataUrl]),
      );
      const cachedPageCount = source.type === 'pdf' ? getCachedPdfPageCount(source.url) : undefined;
      const hasAllCachedPages = Boolean(cachedPageCount)
        && cachedPages.size >= cachedPageCount!
        && Array.from({ length: cachedPageCount! }, (_, index) => cachedPages.has(index + 1)).every(Boolean);
      const pdf = source.type === 'pdf' && !hasAllCachedPages
        ? await loadPdfDocument(source.url)
        : null;
      sources.push({
        ...source,
        pdf,
        cachedPages,
        pageCount: source.type === 'pdf'
          ? pdf?.numPages || cachedPageCount || 0
          : 1,
      });
    }

    const questionSource = sources.find(source => source.isQuestion);
    let maxWidth = WRITTEN_PAGE_MAX_WIDTH;
    let quality = PAGE_IMAGE_QUALITY;

    // Prebuilt question PDFs: send the question text and attach only the pages the student
    // wrote on as images. Falls back to sending every page when there is no usable text.
    let questionPaperText = '';
    let sendQuestionText = false;
    if (options?.sendQuestionAsText && questionSource && questionSource.type === 'pdf') {
      let textDoc = questionSource.pdf;
      let tempDoc: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
      if (!textDoc && questionSource.pageCount > 0) {
        tempDoc = await loadPdfDocument(questionSource.url);
        textDoc = tempDoc;
      }
      if (textDoc) {
        try {
          const extracted = await extractQuestionPaperText(textDoc as unknown as PdfTextDocumentLike, { skipFirstPage: false });
          if (extracted.text.trim()) {
            questionPaperText = extracted.text;
            sendQuestionText = true;
          }
        } finally {
          await tempDoc?.destroy();
        }
      }
    }

    for (let attempt = 0; attempt < MAX_RENDER_ATTEMPTS; attempt += 1) {
      const files: File[] = [];
      for (const source of sources) {
        if (source.type === 'pdf') {
          for (let pageNumber = 1; pageNumber <= source.pageCount; pageNumber += 1) {
            const storedPage = source.isQuestion
              ? questionAnnotations?.pages[String(pageNumber)]
              : undefined;
            const hasInk = hasPageContent(storedPage);
            // In question-text mode, pages the student left untouched travel as text.
            const skipPage = source.isQuestion && sendQuestionText && !hasInk;
            if (!skipPage) {
              const pageWidth = pageImageWidth(maxWidth, hasInk);
              const cachedPage = source.cachedPages.get(pageNumber);
              if (cachedPage) {
                if (storedPage) {
                  const canvas = await imageSourceToCanvas(cachedPage, pageWidth);
                  const blob = await compositeAnnotationOntoCanvas(canvas, storedPage, quality);
                  canvas.width = 0;
                  canvas.height = 0;
                  files.push(blobToFile(
                    blob,
                    `${source.name}-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                  ));
                } else {
                  files.push(await imageToJpegFile(
                    cachedPage,
                    `${source.name}-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                    pageWidth,
                    quality,
                  ));
                }
              } else {
                const pdf = source.pdf;
                if (!pdf) {
                  throw new Error(`Could not load the ${source.name} PDF page ${pageNumber}.`);
                }
                const page = await pdf.getPage(pageNumber);
                const unscaledViewport = page.getViewport({ scale: 1 });
                const scale = Math.min(MAX_PAGE_RENDER_SCALE, pageWidth / unscaledViewport.width);
                const viewport = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d');
                if (!context) throw new Error('Your browser could not prepare PDF page images.');
                canvas.width = Math.max(1, Math.floor(viewport.width));
                canvas.height = Math.max(1, Math.floor(viewport.height));
                context.fillStyle = '#fff';
                context.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvas, canvasContext: context, viewport }).promise;
                const blob = storedPage
                  ? await compositeAnnotationOntoCanvas(canvas, storedPage, quality)
                  : await canvasToJpeg(canvas, quality);
                canvas.width = 0;
                canvas.height = 0;
                page.cleanup();
                files.push(blobToFile(
                  blob,
                  `${source.name}-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                ));
              }
            }
            const leftSidePage = source.isQuestion
              ? questionAnnotations?.pages[String(-(pageNumber * 2))]
              : undefined;
            if (hasPageContent(leftSidePage)) {
              files.push(await renderBlankAnnotatedPage(
                leftSidePage,
                pageImageWidth(maxWidth, true),
                quality,
                `${source.name}-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
              ));
            }
            const rightSidePage = source.isQuestion
              ? questionAnnotations?.pages[String(-(pageNumber * 2 + 1))]
              : undefined;
            if (hasPageContent(rightSidePage)) {
              files.push(await renderBlankAnnotatedPage(
                rightSidePage,
                pageImageWidth(maxWidth, true),
                quality,
                `${source.name}-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
              ));
            }
          }
          // Include any extra blank pages (and their left/right side blank pages) after the PDF pages.
          if (source.isQuestion && questionAnnotations?.pages) {
            const extraPageNumbers = collectExtraBlankPageNumbers(questionAnnotations.pages, source.pageCount);
            for (const pageNumber of extraPageNumbers) {
              const storedPage = questionAnnotations.pages[String(pageNumber)];
              if (hasPageContent(storedPage)) {
                files.push(await renderBlankAnnotatedPage(
                  storedPage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                ));
              }
              const leftSidePage = questionAnnotations.pages[String(-(pageNumber * 2))];
              if (hasPageContent(leftSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  leftSidePage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
                ));
              }
              const rightSidePage = questionAnnotations.pages[String(-(pageNumber * 2 + 1))];
              if (hasPageContent(rightSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  rightSidePage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
                ));
              }
            }
          }
        } else {
          const resolvedUrl = (await resolveFromR2(source.url)) || source.url;
          const absoluteUrl = resolvedUrl.startsWith('http') || resolvedUrl.startsWith('blob:')
            ? resolvedUrl
            : new URL(resolvedUrl, window.location.origin).href;
          const response = await fetch(absoluteUrl, { headers: getAssetAuthHeaders() });
          if (!response.ok) throw new Error(`Could not load the ${source.name} image (${response.status}).`);
          const responseBlob = await response.blob();
          const storedPage = source.isQuestion
            ? questionAnnotations?.pages['1']
            : undefined;
          if (storedPage) {
            const canvas = await imageSourceToCanvas(responseBlob, pageImageWidth(maxWidth, true));
            const blob = await compositeAnnotationOntoCanvas(canvas, storedPage, quality);
            canvas.width = 0;
            canvas.height = 0;
            files.push(blobToFile(blob, `${source.name}-page-001.jpg`));
          } else {
            files.push(await imageToJpegFile(
              responseBlob,
              `${source.name}-page-001.jpg`,
              pageImageWidth(maxWidth, false),
              quality,
            ));
          }
          const leftSidePage = source.isQuestion
            ? questionAnnotations?.pages['-2']
            : undefined;
          if (hasPageContent(leftSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              leftSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${source.name}-page-001-left-blank.jpg`,
            ));
          }
          const rightSidePage = source.isQuestion
            ? questionAnnotations?.pages['-3']
            : undefined;
          if (hasPageContent(rightSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              rightSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${source.name}-page-001-right-blank.jpg`,
            ));
          }
          if (source.isQuestion && questionAnnotations?.pages) {
            const extraPageNumbers = collectExtraBlankPageNumbers(questionAnnotations.pages, 1);
            for (const pageNumber of extraPageNumbers) {
              const extraStoredPage = questionAnnotations.pages[String(pageNumber)];
              if (hasPageContent(extraStoredPage)) {
                files.push(await renderBlankAnnotatedPage(
                  extraStoredPage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                ));
              }
              const leftSidePage = questionAnnotations.pages[String(-(pageNumber * 2))];
              if (hasPageContent(leftSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  leftSidePage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
                ));
              }
              const rightSidePage = questionAnnotations.pages[String(-(pageNumber * 2 + 1))];
              if (hasPageContent(rightSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  rightSidePage,
                  pageImageWidth(maxWidth, true),
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
                ));
              }
            }
          }
        }
      }

      if (msImageBlob) {
        files.push(await imageToJpegFile(
          msImageBlob,
          'mark-scheme-page-001.jpg',
          maxWidth,
          quality,
        ));
      } else if (msPdf && msFallbackPages.length > 0) {
        for (const pageNumber of msFallbackPages) {
          const blob = await renderPdfPageToJpegBlob(msPdf, pageNumber, Math.min(maxWidth, MARK_SCHEME_PAGE_MAX_WIDTH), quality);
          files.push(blobToFile(blob, `mark-scheme-page-${String(pageNumber).padStart(3, '0')}.jpg`));
        }
      }

      const packedFiles = options?.noFileLimit
        ? files
        : await packFilesIntoLimit(files, TOPICAL_EXPLANATION_MAX_FILES, quality);
      const totalBytes = packedFiles.reduce((total, file) => total + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) return { files: packedFiles, markSchemeText, questionPaperText };
      ({ maxWidth, quality } = shrinkToBudget(maxWidth, quality, totalBytes));
    }

    throw new Error('These documents are too large to send together. Please use shorter PDFs or smaller image files.');
  } finally {
    await Promise.all([
      ...sources.map(source => source.pdf?.destroy()),
      msPdf?.destroy(),
    ]);
  }
}

export function buildTopicalExplanationImages(question: Question, markSchemeUrl: string | null): Promise<PreparedTopicalPayload> {
  if (!question.questionContent) throw new Error('The question document is missing.');
  return renderPdfPages(question, markSchemeUrl);
}

export function buildTopicalCheckImages(
  question: Question,
  markSchemeUrl: string,
  annotations: StoredVectorAnnotations,
  options?: { noFileLimit?: boolean; sendQuestionAsText?: boolean },
): Promise<PreparedTopicalPayload> {
  if (!question.questionContent) throw new Error('The question document is missing.');
  return renderPdfPages(question, markSchemeUrl, annotations, options);
}

/**
 * Renders a single question from a Full Paper along with its annotations (either from
 * the full-paper merged PDF or its individual question PDF) and its mark scheme.
 * Never caps the number of image files (`noFileLimit`).
 */
export async function buildFullPaperQuestionCheckImages(params: {
  question: Question;
  markSchemeUrl: string;
  fullPaperPdfUrl: string | null;
  fullPaperAnnotations: StoredVectorAnnotations | null;
  questionAnnotations: StoredVectorAnnotations | null;
  questionIndex: number;
  allQuestionUrls: string[];
  sendPaperAsText?: boolean;
}): Promise<{ files: File[]; markSchemeText: string; usedFullPaperContext: boolean; questionPaperText?: string }> {
  const {
    question,
    markSchemeUrl,
    fullPaperPdfUrl,
    fullPaperAnnotations,
    questionAnnotations,
    questionIndex,
    allQuestionUrls,
    sendPaperAsText = false,
  } = params;

  // Prefer individual question annotations if present, or if no full-paper annotations exist.
  if (hasStoredAnnotations(questionAnnotations) || !fullPaperPdfUrl || !hasStoredAnnotations(fullPaperAnnotations)) {
    const payload = await buildTopicalCheckImages(
      question,
      markSchemeUrl,
      questionAnnotations ?? { version: 1, pdfUrl: question.questionContent || '', savedAt: 0, pages: {} },
      { noFileLimit: true, sendQuestionAsText: sendPaperAsText },
    );
    return {
      files: payload.files,
      markSchemeText: payload.markSchemeText,
      questionPaperText: payload.questionPaperText,
      usedFullPaperContext: false,
    };
  }

  // Try to map the question's exact page range inside the merged full-paper PDF.
  let fullPdf: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
  let msPdf: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
  const individualPdfs: Array<Awaited<ReturnType<typeof loadPdfDocument>> | null> = [];
  let markSchemeText = '';
  let msFallbackPages: number[] = [];

  // Prebuilt papers: send the question text and attach only the pages the student wrote on.
  let questionPaperText = '';
  if (sendPaperAsText && question.questionContent) {
    const qDoc = await loadPdfDocument(question.questionContent);
    try {
      const extracted = await extractQuestionPaperText(
        qDoc as unknown as PdfTextDocumentLike,
        { skipFirstPage: false },
      );
      if (extracted.text.trim()) questionPaperText = extracted.text;
    } finally {
      await qDoc.destroy();
    }
  }
  const sendQuestionText = Boolean(questionPaperText);

  try {
    fullPdf = await loadPdfDocument(fullPaperPdfUrl);
    msPdf = await loadPdfDocument(markSchemeUrl);
    const extracted = await extractMarkSchemeText(msPdf as unknown as PdfTextDocumentLike);
    markSchemeText = extracted.text;
    msFallbackPages = extracted.imagePages;

    const pageCounts: number[] = [];
    for (const url of allQuestionUrls) {
      const cachedCount = getCachedPdfPageCount(url);
      if (cachedCount) {
        pageCounts.push(cachedCount);
      } else {
        const doc = await loadPdfDocument(url);
        individualPdfs.push(doc);
        pageCounts.push(doc.numPages);
      }
    }

    const totalIndividualPages = pageCounts.reduce((sum, count) => sum + count, 0);
    const matchesExactPageLayout = fullPdf.numPages === totalIndividualPages;
    const startPage = matchesExactPageLayout
      ? pageCounts.slice(0, questionIndex).reduce((sum, count) => sum + count, 0) + 1
      : 1;
    const endPage = matchesExactPageLayout
      ? startPage + (pageCounts[questionIndex] || 1) - 1
      : fullPdf.numPages;

    const annotatedExtraPages = fullPaperAnnotations?.pages
      ? collectExtraBlankPageNumbers(fullPaperAnnotations.pages, fullPdf.numPages)
      : [];

    const questionPageNumbers: number[] = [];
    for (let pageNum = startPage; pageNum <= endPage; pageNum += 1) {
      if (matchesExactPageLayout) {
        questionPageNumbers.push(pageNum);
      } else {
        // For prebuilt papers whose cover/page count differs, include only annotated pages
        // from the full paper so we don't blow up the 4.4MB request limit.
        const hasCenter = hasPageContent(fullPaperAnnotations?.pages[String(pageNum)]);
        const hasLeft = hasPageContent(fullPaperAnnotations?.pages[String(-(pageNum * 2))]);
        const hasRight = hasPageContent(fullPaperAnnotations?.pages[String(-(pageNum * 2 + 1))]);
        if (hasCenter || hasLeft || hasRight) {
          questionPageNumbers.push(pageNum);
        }
      }
    }

    let maxWidth = WRITTEN_PAGE_MAX_WIDTH;
    let quality = PAGE_IMAGE_QUALITY;

    for (let attempt = 0; attempt < MAX_RENDER_ATTEMPTS; attempt += 1) {
      const files: File[] = [];

      // If prebuilt layout didn't match 1:1, include the clean individual question PDF first.
      // In question-text mode the questions travel as text, so these clean images are skipped.
      if (!matchesExactPageLayout && question.questionContent && !sendQuestionText) {
        const qDoc = await loadPdfDocument(question.questionContent);
        try {
          for (let p = 1; p <= qDoc.numPages; p += 1) {
            const page = await qDoc.getPage(p);
            const unscaled = page.getViewport({ scale: 1 });
            const scale = Math.min(MAX_PAGE_RENDER_SCALE, pageImageWidth(maxWidth, false) / unscaled.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Your browser could not prepare PDF page images.');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: ctx, viewport }).promise;
            const blob = await canvasToJpeg(canvas, quality);
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
            files.push(blobToFile(blob, `question-clean-${String(p).padStart(3, '0')}.jpg`));
          }
        } finally {
          await qDoc.destroy();
        }
      }

      for (const pageNumber of questionPageNumbers) {
        const storedPage = fullPaperAnnotations?.pages[String(pageNumber)];
        const hasInk = hasPageContent(storedPage);
        // In question-text mode, pages the student left untouched travel as text.
        // Side pages are still checked below.
        if (!sendQuestionText || hasInk) {
          const pageWidth = pageImageWidth(maxWidth, hasInk);
          const page = await fullPdf.getPage(pageNumber);
          const unscaled = page.getViewport({ scale: 1 });
          const scale = Math.min(MAX_PAGE_RENDER_SCALE, pageWidth / unscaled.width);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Your browser could not prepare PDF page images.');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const blob = storedPage
            ? await compositeAnnotationOntoCanvas(canvas, storedPage, quality)
            : await canvasToJpeg(canvas, quality);
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
          files.push(blobToFile(blob, `question-page-${String(pageNumber).padStart(3, '0')}.jpg`));
        }

        const leftSidePage = fullPaperAnnotations?.pages[String(-(pageNumber * 2))];
        if (hasPageContent(leftSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            leftSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `question-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
          ));
        }
        const rightSidePage = fullPaperAnnotations?.pages[String(-(pageNumber * 2 + 1))];
        if (hasPageContent(rightSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            rightSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `question-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
          ));
        }
      }

      for (const pageNumber of annotatedExtraPages) {
        const storedPage = fullPaperAnnotations?.pages[String(pageNumber)];
        if (hasPageContent(storedPage)) {
          files.push(await renderBlankAnnotatedPage(
            storedPage,
            pageImageWidth(maxWidth, true),
            quality,
            `question-blank-${String(pageNumber).padStart(3, '0')}.jpg`,
          ));
        }
        const leftSidePage = fullPaperAnnotations?.pages[String(-(pageNumber * 2))];
        if (hasPageContent(leftSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            leftSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `question-blank-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
          ));
        }
        const rightSidePage = fullPaperAnnotations?.pages[String(-(pageNumber * 2 + 1))];
        if (hasPageContent(rightSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            rightSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `question-blank-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
          ));
        }
      }

      for (const pageNumber of msFallbackPages) {
        const blob = await renderPdfPageToJpegBlob(msPdf, pageNumber, Math.min(maxWidth, MARK_SCHEME_PAGE_MAX_WIDTH), quality);
        files.push(blobToFile(blob, `mark-scheme-page-${String(pageNumber).padStart(3, '0')}.jpg`));
      }

      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) {
        return { files, markSchemeText, questionPaperText: questionPaperText || undefined, usedFullPaperContext: !matchesExactPageLayout };
      }
      ({ maxWidth, quality } = shrinkToBudget(maxWidth, quality, totalBytes));
    }

    throw new Error('These documents are too large to send together. Please use shorter PDFs or smaller image files.');
  } finally {
    await Promise.all([
      fullPdf?.destroy(),
      msPdf?.destroy(),
      ...individualPdfs.map(doc => doc?.destroy()),
    ]);
  }
}

export function buildMcqCheckResult(
  selectedOption: string | null | undefined,
  correctOption: string,
): string {
  const correct = correctOption.trim().toUpperCase();
  const selected = selectedOption?.trim().toUpperCase();
  if (!selected) {
    return `:::question [0/1]\nNo answer was selected. The correct answer is **${correct}**.\n:::`;
  }
  if (selected === correct) {
    return `:::question [1/1]\nCorrect! You selected **${selected}**.\n:::`;
  }
  return `:::question [0/1]\nIncorrect. You selected **${selected}**, but the correct answer is **${correct}**.\n:::`;
}

export function readAllCheckResults(storageKey: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim()) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function readCachedCheckResult(storageKey: string, questionId: string): string | null {
  const all = readAllCheckResults(storageKey);
  return all[questionId] ?? null;
}

export function writeCachedCheckResult(
  storageKey: string,
  questionId: string,
  answer: string,
): Record<string, string> {
  const all = readAllCheckResults(storageKey);
  all[questionId] = answer;
  try {
    localStorage.setItem(storageKey, JSON.stringify(all));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('learnmates:check-results-updated', { detail: { storageKey } }));
    }
  } catch {
    // ignore storage errors
  }
  return all;
}

/** Reads how many marks a single question is worth, or null when its PDF does not say. */
export async function loadQuestionTotalMarks(
  question: Question,
  markSchemeUrl: string | null | undefined,
): Promise<number | null> {
  if (question.questionContentType === 'image') return null;
  const totals = await loadQuestionTotals([{
    questionNumber: 1,
    url: question.questionContent,
    markSchemeUrl: question.markSchemeType === 'image' ? null : markSchemeUrl,
  }]);
  return totals[1] ?? null;
}

export async function requestTopicalCheck(
  question: Question,
  prompt: string,
  files: File[],
  options?: {
    action?: 'generate' | 'followup';
    cacheKey?: string;
    markSchemeText?: string;
    questionPaperText?: string;
    /** Daily Nibras credits this request uses. Default 1. */
    credits?: number;
  },
): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Sign in to use Nibras.');
  }
  const imageBytes = files.reduce((total, file) => total + file.size, 0);
  if (imageBytes > TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) {
    throw new Error('The question and mark-scheme images are too large to send. Please use shorter PDFs.');
  }

  const withImageList = appendImageListToPrompt(prompt, files);
  const withPaperText = appendQuestionPaperTextToPrompt(withImageList, options?.questionPaperText);
  const finalPrompt = appendMarkSchemeTextToPrompt(withPaperText, options?.markSchemeText);
  const formData = new FormData();
  formData.append('subject', getTopicalAiSubject(question) || '');
  formData.append('question', finalPrompt);
  files.forEach(file => formData.append('files', file, file.name));

  const action = options?.action ?? 'followup';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.access_token}`,
    'X-Learnmates-Feature': 'topical-explanation',
    'X-Learnmates-Topical-Action': action,
  };
  if (options?.credits) headers['X-Learnmates-Credits'] = String(options.credits);
  if (action === 'generate' && options?.cacheKey) {
    headers['X-Learnmates-Topical-Cache-Key'] = options.cacheKey;
    if (question.questionContent) {
      headers['X-Learnmates-Topical-Question-Url'] = question.questionContent;
    }
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 115_000);
  let response: Response;
  try {
    response = await fetch('/api/ask', {
      method: 'POST',
      body: formData,
      headers,
      signal: controller.signal,
    });
  } catch (error: unknown) {
    if (controller.signal.aborted) throw new Error('The check request timed out. Please try again.');
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const responseText = await response.text();
  let responsePayload: unknown = null;
  try {
    responsePayload = JSON.parse(responseText);
  } catch {
    responsePayload = null;
  }
  const responseObject = typeof responsePayload === 'object' && responsePayload !== null
    ? responsePayload as { answer?: unknown; detail?: unknown }
    : null;
  const detail = typeof responseObject?.detail === 'string' ? responseObject.detail : null;
  if (!response.ok) {
    if (response.status === 413) throw new Error('The question and mark-scheme images are too large to send.');
    if (response.status === 429) {
      throw new Error(detail || 'The tutor is receiving too many requests. Please wait a moment and try again.');
    }
    const fallbackDetail = responseText && !responseText.trim().startsWith('<')
      ? responseText.trim().slice(0, 200)
      : '';
    throw new Error(detail || fallbackDetail || `The AI tutor could not respond (HTTP ${response.status}). Please try again.`);
  }
  if (typeof responseObject?.answer !== 'string' || !responseObject.answer.trim()) {
    throw new Error('The AI tutor returned an empty or unexpected response. Please try again.');
  }
  return responseObject.answer;
}

export function getBulkFullPaperCheckPrompt(
  sampleQuestion: Question,
  questionNumbers: number[],
  options?: { questionsAsText?: boolean; questionTotals?: Record<number, number> },
): string {
  const mathGuidance = getTopicalMathGuidance(sampleQuestion);
  const parts: string[] = [];
  if (mathGuidance) parts.push(mathGuidance);
  const imagesClause = options?.questionsAsText
    ? "Images: the pages the student wrote on (the question paper with overlaid annotations, plus any blank working pages). For past papers the questions are also provided as extracted text (all pages except the cover and blank pages), so pages the student left untouched are not attached as images — use the question text for them."
    : "Images: the question paper pages with overlaid student annotations (handwriting, drawings, shapes like lines/rectangles/ellipses/ticks, typed text, plus any annotated side or extra blank working pages).";
  parts.push(
    `Encouraging examiner marking a student's full-paper annotated attempt. ${imagesClause} The official mark schemes are provided as extracted text after the images (strict authority), labelled with the question each belongs to; any mark-scheme page that text cannot show faithfully (such as stacked fractions or diagrams) is attached as an image after the question pages instead.

Grade EACH of these questions separately: ${questionNumbers.map(n => `Q${n}`).join(', ')}.

CRITICAL OUTPUT FORMAT:
Wrap EACH question in its own delimiter block in exact numerical order:

===QUESTION <number>===
:::part <label> [X/Y]
<feedback>
:::
===END_QUESTION===

If a question has no sub-parts at all, use :::question [X/Y] inside its ===QUESTION <number>=== block.

Rules:
- Carefully read ALL annotations across every question page and blank page — including freehand writing, shapes (lines, rectangles, circles/ellipses, check marks), and typed text.
- This is marking, not a lesson on the whole paper. Focus on what the student got wrong: keep each part as long as it needs to explain the exact mistake and the fix, but don't re-teach concepts they clearly applied correctly and don't pad with filler.
- If a question has labelled parts (e.g. (a), (b)), output ONLY :::part blocks inside its ===QUESTION <number>=== block — NEVER add an extra :::question or overall/total summary block (the UI calculates the total mark automatically).
- Award marks strictly per mark scheme (method, accuracy, ECF). Put exact ratio [X/Y] in the :::part or :::question header; do NOT repeat "Marks: X/Y" or "Overall: X/Y" in body.
- Wrong/partial: briefly note what's right (if anything), then concentrate on the exact error/missing step and show how to correct it.
- Full marks (correct): confirm it's right with brief encouragement.
- No attempt visible for a question/part: give [0/Y], state no attempt was found, and briefly show how to earn the marks.
- The images may also show working for other questions. Ignore it, unless the student clearly continued one of the questions listed above there.${describeTotals(options?.questionTotals, questionNumbers)}
- Never merge two questions together. Output ONLY the ===QUESTION ...=== blocks.`,
  );
  return parts.join('\n\n');
}

export function parseBulkFullPaperCheckResults(
  rawAnswer: string,
  expectedQuestionNumbers: number[],
  questionTotals: Record<number, number> = {},
): Record<number, string> {
  const results: Record<number, string> = {};
  const blockPattern = /===QUESTION\s+(\d+)\s*===([\s\S]*?)(?:===END_QUESTION===|(?====QUESTION\s+\d+\s*===)|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockPattern.exec(rawAnswer)) !== null) {
    const qNum = Number(match[1]);
    const body = match[2].trim();
    if (Number.isFinite(qNum) && body) {
      results[qNum] = verifyMarks(body, questionTotals[qNum]);
    }
  }
  // If only one question was expected and the model omitted ===QUESTION=== wrappers, use the raw answer.
  if (Object.keys(results).length === 0 && expectedQuestionNumbers.length === 1 && rawAnswer.trim()) {
    const [questionNumber] = expectedQuestionNumbers;
    results[questionNumber] = verifyMarks(rawAnswer.trim(), questionTotals[questionNumber]);
  }
  return results;
}

interface MarkSchemeFallbackSource {
  pdf: Awaited<ReturnType<typeof loadPdfDocument>>;
  pageNumbers: number[];
  label: string;
}

/**
 * Extracts the text of each mark scheme once (de-duplicating documents shared by several
 * questions) and labels it with the question(s) it belongs to. Pages whose text layer is
 * unusable are returned as `fallback` so only those pages are rendered as images.
 */
async function extractMarkSchemesForQuestions(
  entries: Array<{ url: string; questionNumber: number; pdf: Awaited<ReturnType<typeof loadPdfDocument>> }>,
): Promise<{ text: string; fallback: MarkSchemeFallbackSource[] }> {
  const grouped = new Map<string, { questionNumbers: number[]; pdf: Awaited<ReturnType<typeof loadPdfDocument>> }>();
  for (const entry of entries) {
    const existing = grouped.get(entry.url);
    if (existing) {
      if (!existing.questionNumbers.includes(entry.questionNumber)) {
        existing.questionNumbers.push(entry.questionNumber);
      }
    } else {
      grouped.set(entry.url, { questionNumbers: [entry.questionNumber], pdf: entry.pdf });
    }
  }

  const blocks: string[] = [];
  const fallback: MarkSchemeFallbackSource[] = [];
  for (const { questionNumbers, pdf } of grouped.values()) {
    const extracted = await extractMarkSchemeText(pdf as unknown as PdfTextDocumentLike);
    const label = questionNumbers
      .slice()
      .sort((a, b) => a - b)
      .map(n => `Q${n}`)
      .join(', ');
    if (extracted.text) {
      blocks.push(`--- Mark scheme for ${label} ---\n${extracted.text}`);
    }
    if (extracted.imagePages.length > 0) {
      fallback.push({ pdf, pageNumbers: extracted.imagePages, label });
    }
  }
  return { text: blocks.join('\n\n'), fallback };
}

export async function buildBulkFullPaperCheckImages(params: {
  fullPaperPdfUrl: string;
  fullPaperAnnotations: StoredVectorAnnotations;
  markSchemeUrls: string[];
  questionNumbers: number[];
  /** Individual question PDFs (same order as `questionNumbers`), used to read each question's total. */
  questionUrls?: string[];
  /**
   * True for a prebuilt (real) past paper: the questions are sent as extracted text (all
   * pages except the cover and blank pages) and only pages the student wrote on are
   * attached as images. False for an app-generated paper, which is sent entirely as images.
   */
  sendPaperAsText?: boolean;
}): Promise<PreparedTopicalPayload> {
  const { fullPaperPdfUrl, fullPaperAnnotations, markSchemeUrls, questionNumbers, questionUrls = [], sendPaperAsText = false } = params;
  const questionTotalsPromise = loadQuestionTotals(
    questionNumbers.map((questionNumber, index) => ({
      questionNumber,
      url: questionUrls[index],
      markSchemeUrl: markSchemeUrls[index],
    })),
  );
  let fullPdf: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
  const msPdfs: Array<Awaited<ReturnType<typeof loadPdfDocument>>> = [];

  try {
    fullPdf = await loadPdfDocument(fullPaperPdfUrl);
    for (const msUrl of markSchemeUrls) {
      msPdfs.push(await loadPdfDocument(msUrl));
    }
    const { text: markSchemeText, fallback: msFallback } = await extractMarkSchemesForQuestions(
      markSchemeUrls.map((url, index) => ({
        url,
        questionNumber: questionNumbers[index] ?? index + 1,
        pdf: msPdfs[index],
      })),
    );

    let questionPaperText = '';
    if (sendPaperAsText) {
      const extractedPaper = await extractQuestionPaperText(fullPdf as unknown as PdfTextDocumentLike);
      questionPaperText = extractedPaper.text;
    }
    // Only engage text mode when there IS usable text; a scan must fall back to full images
    // or the questions would travel neither as text nor as images.
    const sendQuestionText = questionPaperText.trim().length > 0;

    const extraBlankPages = collectExtraBlankPageNumbers(fullPaperAnnotations.pages, fullPdf.numPages);

    // Pages to attach as images: every page for an app-generated paper, or only the pages
    // the student wrote on for a prebuilt paper (its questions travel as text).
    const imagePageNumbers: number[] = [];
    if (sendQuestionText) {
      for (let pageNumber = 1; pageNumber <= fullPdf.numPages; pageNumber += 1) {
        const hasCenter = hasPageContent(fullPaperAnnotations.pages[String(pageNumber)]);
        const hasLeft = hasPageContent(fullPaperAnnotations.pages[String(-(pageNumber * 2))]);
        const hasRight = hasPageContent(fullPaperAnnotations.pages[String(-(pageNumber * 2 + 1))]);
        if (hasCenter || hasLeft || hasRight) imagePageNumbers.push(pageNumber);
      }
    } else {
      for (let pageNumber = 1; pageNumber <= fullPdf.numPages; pageNumber += 1) {
        imagePageNumbers.push(pageNumber);
      }
    }

    let maxWidth = WRITTEN_PAGE_MAX_WIDTH;
    let quality = PAGE_IMAGE_QUALITY;

    for (let attempt = 0; attempt < MAX_RENDER_ATTEMPTS; attempt += 1) {
      const files: File[] = [];

      for (const pageNumber of imagePageNumbers) {
        const storedPage = fullPaperAnnotations.pages[String(pageNumber)];
        if (!sendQuestionText || hasPageContent(storedPage)) {
          const pageWidth = pageImageWidth(maxWidth, hasPageContent(storedPage));
          const page = await fullPdf.getPage(pageNumber);
          const unscaled = page.getViewport({ scale: 1 });
          const scale = Math.min(MAX_PAGE_RENDER_SCALE, pageWidth / unscaled.width);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Your browser could not prepare PDF page images.');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const blob = storedPage
            ? await compositeAnnotationOntoCanvas(canvas, storedPage, quality)
            : await canvasToJpeg(canvas, quality);
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
          files.push(blobToFile(blob, `paper-page-${String(pageNumber).padStart(3, '0')}.jpg`));
        }

        const leftSidePage = fullPaperAnnotations.pages[String(-(pageNumber * 2))];
        if (hasPageContent(leftSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            leftSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `paper-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
          ));
        }
        const rightSidePage = fullPaperAnnotations.pages[String(-(pageNumber * 2 + 1))];
        if (hasPageContent(rightSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            rightSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `paper-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
          ));
        }
      }

      for (const pageNumber of extraBlankPages) {
        const storedPage = fullPaperAnnotations.pages[String(pageNumber)];
        if (hasPageContent(storedPage)) {
          files.push(await renderBlankAnnotatedPage(
            storedPage,
            pageImageWidth(maxWidth, true),
            quality,
            `paper-blank-${String(pageNumber).padStart(3, '0')}.jpg`,
          ));
        }
        const leftSidePage = fullPaperAnnotations.pages[String(-(pageNumber * 2))];
        if (hasPageContent(leftSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            leftSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `paper-blank-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
          ));
        }
        const rightSidePage = fullPaperAnnotations.pages[String(-(pageNumber * 2 + 1))];
        if (hasPageContent(rightSidePage)) {
          files.push(await renderBlankAnnotatedPage(
            rightSidePage,
            pageImageWidth(maxWidth, true),
            quality,
            `paper-blank-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
          ));
        }
      }

      for (let msIdx = 0; msIdx < msFallback.length; msIdx += 1) {
        const source = msFallback[msIdx];
        for (const pageNumber of source.pageNumbers) {
          const blob = await renderPdfPageToJpegBlob(source.pdf, pageNumber, Math.min(maxWidth, MARK_SCHEME_PAGE_MAX_WIDTH), quality);
          files.push(blobToFile(blob, `mark-scheme-${source.label.toLowerCase().replace(/, /g, '-')}-page-${String(pageNumber).padStart(3, '0')}.jpg`));
        }
      }

      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) {
        return {
          files,
          markSchemeText,
          questionPaperText: sendQuestionText ? questionPaperText : undefined,
          questionTotals: await questionTotalsPromise,
        };
      }
      ({ maxWidth, quality } = shrinkToBudget(maxWidth, quality, totalBytes));
    }

    throw new Error('BULK_PAYLOAD_TOO_LARGE');
  } finally {
    await Promise.all([
      fullPdf?.destroy(),
      ...msPdfs.map(doc => doc.destroy()),
    ]);
  }
}

export async function buildBulkIndividualPaperCheckImages(
  items: Array<{
    question: Question;
    markSchemeUrl: string;
    annotations: StoredVectorAnnotations;
    questionNumber: number;
  }>,
  options?: { sendPaperAsText?: boolean },
): Promise<PreparedTopicalPayload> {
  const questionTotalsPromise = loadQuestionTotals(
    items.map(item => ({
      questionNumber: item.questionNumber,
      url: item.question.questionContent,
      markSchemeUrl: item.markSchemeUrl,
    })),
  );
  const qPdfs: Array<Awaited<ReturnType<typeof loadPdfDocument>>> = [];
  const msPdfs: Array<Awaited<ReturnType<typeof loadPdfDocument>>> = [];

  try {
    for (const item of items) {
      if (!item.question.questionContent) {
        throw new Error(`Q${item.questionNumber} is missing its question PDF.`);
      }
      qPdfs.push(await loadPdfDocument(item.question.questionContent));
      msPdfs.push(await loadPdfDocument(item.markSchemeUrl));
    }

    // Prebuilt papers: send each question's text and attach only the pages the student wrote on.
    const questionTexts: string[] = [];
    if (options?.sendPaperAsText) {
      for (let idx = 0; idx < items.length; idx += 1) {
        try {
          const extracted = await extractQuestionPaperText(
            qPdfs[idx] as unknown as PdfTextDocumentLike,
            { skipFirstPage: false },
          );
          questionTexts.push(extracted.text.trim());
        } catch {
          questionTexts.push('');
        }
      }
    }
    const questionPaperText = questionTexts.filter(Boolean).join('\n\n');

    const { text: markSchemeText, fallback: msFallback } = await extractMarkSchemesForQuestions(
      items.map((item, index) => ({
        url: item.markSchemeUrl,
        questionNumber: item.questionNumber,
        pdf: msPdfs[index],
      })),
    );

    const msFallbackByPdf = new Map(
      msFallback.map(source => [source.pdf, source]),
    );
    let maxWidth = WRITTEN_PAGE_MAX_WIDTH;
    let quality = PAGE_IMAGE_QUALITY;

    for (let attempt = 0; attempt < MAX_RENDER_ATTEMPTS; attempt += 1) {
      const files: File[] = [];

      for (let idx = 0; idx < items.length; idx += 1) {
        const item = items[idx];
        const qDoc = qPdfs[idx];
        const qTag = `q${String(item.questionNumber).padStart(2, '0')}`;
        // In question-text mode, pages the student left untouched travel as text.
        const sendItemText = Boolean(questionTexts[idx]);

        for (let pageNumber = 1; pageNumber <= qDoc.numPages; pageNumber += 1) {
          const storedPage = item.annotations.pages[String(pageNumber)];
          const hasInk = hasPageContent(storedPage);
          // Side pages are still checked below.
          if (!sendItemText || hasInk) {
            const pageWidth = pageImageWidth(maxWidth, hasInk);
            const page = await qDoc.getPage(pageNumber);
            const unscaled = page.getViewport({ scale: 1 });
            const scale = Math.min(MAX_PAGE_RENDER_SCALE, pageWidth / unscaled.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Your browser could not prepare PDF page images.');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: ctx, viewport }).promise;
            const blob = storedPage
              ? await compositeAnnotationOntoCanvas(canvas, storedPage, quality)
              : await canvasToJpeg(canvas, quality);
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
            files.push(blobToFile(blob, `${qTag}-page-${String(pageNumber).padStart(3, '0')}.jpg`));
          }

          const leftSidePage = item.annotations.pages[String(-(pageNumber * 2))];
          if (hasPageContent(leftSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              leftSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${qTag}-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
            ));
          }
          const rightSidePage = item.annotations.pages[String(-(pageNumber * 2 + 1))];
          if (hasPageContent(rightSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              rightSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${qTag}-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
            ));
          }
        }

        const extraBlankPages = collectExtraBlankPageNumbers(item.annotations.pages, qDoc.numPages);
        for (const pageNumber of extraBlankPages) {
          const storedPage = item.annotations.pages[String(pageNumber)];
          if (hasPageContent(storedPage)) {
            files.push(await renderBlankAnnotatedPage(
              storedPage,
              pageImageWidth(maxWidth, true),
              quality,
              `${qTag}-blank-${String(pageNumber).padStart(3, '0')}.jpg`,
            ));
          }
          const leftSidePage = item.annotations.pages[String(-(pageNumber * 2))];
          if (hasPageContent(leftSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              leftSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${qTag}-blank-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
            ));
          }
          const rightSidePage = item.annotations.pages[String(-(pageNumber * 2 + 1))];
          if (hasPageContent(rightSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              rightSidePage,
              pageImageWidth(maxWidth, true),
              quality,
              `${qTag}-blank-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
            ));
          }
        }
      }

      for (let idx = 0; idx < items.length; idx += 1) {
        const source = msFallbackByPdf.get(msPdfs[idx]);
        if (!source) continue;
        const qTag = `q${String(items[idx].questionNumber).padStart(2, '0')}`;
        for (const pageNumber of source.pageNumbers) {
          const blob = await renderPdfPageToJpegBlob(source.pdf, pageNumber, Math.min(maxWidth, MARK_SCHEME_PAGE_MAX_WIDTH), quality);
          files.push(blobToFile(blob, `${qTag}-mark-scheme-page-${String(pageNumber).padStart(3, '0')}.jpg`));
        }
      }

      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) {
        return {
          files,
          markSchemeText,
          questionPaperText: questionPaperText || undefined,
          questionTotals: await questionTotalsPromise,
        };
      }
      ({ maxWidth, quality } = shrinkToBudget(maxWidth, quality, totalBytes));
    }

    throw new Error('BULK_PAYLOAD_TOO_LARGE');
  } finally {
    await Promise.all([
      ...qPdfs.map(doc => doc.destroy()),
      ...msPdfs.map(doc => doc.destroy()),
    ]);
  }
}
