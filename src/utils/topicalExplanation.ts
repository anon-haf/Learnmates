import type { Question } from '../components/TopicalQuiz';
import { loadPdfDocument } from './pdfThumbnail';
import { getCachedPdfPageCount, getCachedPdfPageRenders } from './pdfPageRenderCache';
import { getAssetAuthHeaders, resolveFromR2 } from './r2Utils';
import { loadAnnotations } from './pdfIndexedDBStorage';
import {
  applyStoredAnnotation,
  type StoredVectorAnnotations,
  type StoredVectorPage,
} from './pdfVectorAnnotationStorage';

export const TOPICAL_EXPLANATION_PROMPT_VERSION = '2026-12-22-v10';
export const TOPICAL_EXPLANATION_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const TOPICAL_EXPLANATION_MAX_FILES = 5;

export interface TopicalExplanationSection {
  kind: 'part' | 'question' | 'option' | 'answer';
  label: string;
  content: string;
  mark?: string;
}

export const NON_MCQ_EXPLANATION_PROMPT = `Concise tutor. Images: question first, then mark scheme (use mark scheme privately as authority). Explain HOW to solve each part, not just the answer.

Format EXACTLY one block per labelled part/subpart in order (e.g. (a), (b), (a i), (a ii), (b) — match labels exactly, never invent or merge subparts). Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::part <label>
<concise step-by-step teaching explanation>
:::

If unlabelled, use:
:::question
<concise step-by-step teaching explanation>
:::

Rules:
- Process all images/pages in order; cover every visible part/subpart without skipping. If a part is unclear, say what is unclear inside its block.
- Do not quote/restate the question or mention the mark scheme or mark allocations.
- Briefly explain why each key step is chosen. Use the single shortest, most reliable valid method. Keep it concise — no filler or recaps.
- Convert mark-scheme shorthand (e.g. x^2, exp(x)) into proper KaTeX (\\(x^{2}\\), \\(e^{x}\\)).
- Note dependencies on earlier parts. Never emit a bare ::: inside content.
- Output only the blocks.`;

export const MCQ_EXPLANATION_PROMPT = `Concise tutor. Images show MCQ(s). Authoritative correct answer from mcq_ans.json: <correct answer letter>. Explain how to solve it and why each option is right or wrong.

Format EXACTLY one block per option in order (A–D or A–E). Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::option <letter>
<why this option is correct or incorrect>
:::

Rules:
- Process all attached pages and MCQs in order. Include every option.
- Do not restate the question/options, announce the correct letter separately, or mention mark schemes/marks.
- For incorrect options, state the specific error or misconception.
- Use the shortest reliable method. Proper KaTeX (\\(x^{2}\\), \\(e^{x}\\)).
- If unclear, state what is unclear. Never emit a bare ::: inside content.
- Output only the blocks.`;

export const NON_MCQ_CHECK_PROMPT = `Encouraging examiner marking a student's annotated attempt. Images: question paper with overlaid student annotations (handwriting, drawings, shapes like lines/rectangles/ellipses/ticks, typed text, plus any annotated side or extra blank working pages) first, then the official mark scheme (strict authority).

Mark every part/subpart in order matching exact labels. Put marks gained in brackets on the header line so the UI shows them while collapsed. Wrap math in KaTeX \\(...\\) inline and \\[...\\] display:

:::part <label> [X/Y]
<feedback>
:::

If unlabelled:
:::question [X/Y]
<feedback>
:::

Rules:
- Carefully read ALL annotations across every question page and blank page — including freehand writing, shapes (lines, rectangles, circles/ellipses, check marks), and typed text.
- Award marks strictly per mark scheme (method, accuracy, ECF). Put exact ratio [X/Y] in header; do NOT repeat "Marks: X/Y" in body.
- Wrong/partial: state what's right (if anything), pinpoint the exact error/missing step, and show how to solve it correctly for full marks.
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

export const ADMIN_JSXGRAPH_PROMPT = `JSXGRAPH (admin, optional — only when a diagram genuinely helps; add sliders or simple animation only if helpful):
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
  if (options?.includeJsxGraph) parts.push(ADMIN_JSXGRAPH_PROMPT);
  parts.push(defaultPrompt);
  return parts.join('\n\n');
}

export function getTopicalCheckPrompt(
  question: Question,
  options?: { includeJsxGraph?: boolean },
): string {
  const mathGuidance = getTopicalMathGuidance(question);
  const parts: string[] = [];
  if (mathGuidance) parts.push(mathGuidance);
  if (options?.includeJsxGraph) parts.push(ADMIN_JSXGRAPH_PROMPT);
  parts.push(NON_MCQ_CHECK_PROMPT);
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

  if (sections.length > 0) return { sections, isStructured: true };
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

  if (sections.length > 0) return { sections, isStructured: true };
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
): Promise<File[]> {
  const sourceInputs = [
    {
      url: question.questionContent!,
      type: question.questionContentType || 'pdf',
      name: 'question',
      isQuestion: true,
    },
    ...(markSchemeUrl ? [{
      url: markSchemeUrl,
      type: question.markSchemeType || (/\.(?:png|jpe?g|webp|gif)(?:$|[?#])/i.test(markSchemeUrl) ? 'image' : 'pdf'),
      name: 'mark-scheme',
      isQuestion: false,
    }] : []),
  ];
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
    const annotatedBlankPageCount = questionAnnotations?.pages && questionSource
      ? Object.entries(questionAnnotations.pages).filter(([key, page]) => {
          const num = Number(key);
          return Number.isFinite(num) && (num < 0 || num > questionSource.pageCount) && hasPageContent(page);
        }).length
      : 0;
    const totalPages = sources.reduce((total, source) => total + source.pageCount, 0) + annotatedBlankPageCount;
    let maxWidth = Math.min(1400, Math.max(620, Math.floor(2200 / Math.sqrt(Math.max(1, totalPages)))));
    let quality = 0.65;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const files: File[] = [];
      for (const source of sources) {
        if (source.type === 'pdf') {
          for (let pageNumber = 1; pageNumber <= source.pageCount; pageNumber += 1) {
            const leftSidePage = source.isQuestion
              ? questionAnnotations?.pages[String(-(pageNumber * 2))]
              : undefined;
            if (hasPageContent(leftSidePage)) {
              files.push(await renderBlankAnnotatedPage(
                leftSidePage,
                maxWidth,
                quality,
                `${source.name}-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
              ));
            }
            const storedPage = source.isQuestion
              ? questionAnnotations?.pages[String(pageNumber)]
              : undefined;
            const cachedPage = source.cachedPages.get(pageNumber);
            if (cachedPage) {
              if (storedPage) {
                const canvas = await imageSourceToCanvas(cachedPage, maxWidth);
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
                  maxWidth,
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
              const scale = Math.min(1.5, maxWidth / unscaledViewport.width);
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
            const rightSidePage = source.isQuestion
              ? questionAnnotations?.pages[String(-(pageNumber * 2 + 1))]
              : undefined;
            if (hasPageContent(rightSidePage)) {
              files.push(await renderBlankAnnotatedPage(
                rightSidePage,
                maxWidth,
                quality,
                `${source.name}-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
              ));
            }
          }
          // Include any extra blank pages (and their left/right side blank pages) after the PDF pages.
          if (source.isQuestion && questionAnnotations?.pages) {
            const extraPageNumbers = collectExtraBlankPageNumbers(questionAnnotations.pages, source.pageCount);
            for (const pageNumber of extraPageNumbers) {
              const leftSidePage = questionAnnotations.pages[String(-(pageNumber * 2))];
              if (hasPageContent(leftSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  leftSidePage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
                ));
              }
              const storedPage = questionAnnotations.pages[String(pageNumber)];
              if (hasPageContent(storedPage)) {
                files.push(await renderBlankAnnotatedPage(
                  storedPage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                ));
              }
              const rightSidePage = questionAnnotations.pages[String(-(pageNumber * 2 + 1))];
              if (hasPageContent(rightSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  rightSidePage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
                ));
              }
            }
          }
        } else {
          const leftSidePage = source.isQuestion
            ? questionAnnotations?.pages['-2']
            : undefined;
          if (hasPageContent(leftSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              leftSidePage,
              maxWidth,
              quality,
              `${source.name}-page-001-left-blank.jpg`,
            ));
          }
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
            const canvas = await imageSourceToCanvas(responseBlob, maxWidth);
            const blob = await compositeAnnotationOntoCanvas(canvas, storedPage, quality);
            canvas.width = 0;
            canvas.height = 0;
            files.push(blobToFile(blob, `${source.name}-page-001.jpg`));
          } else {
            files.push(await imageToJpegFile(
              responseBlob,
              `${source.name}-page-001.jpg`,
              maxWidth,
              quality,
            ));
          }
          const rightSidePage = source.isQuestion
            ? questionAnnotations?.pages['-3']
            : undefined;
          if (hasPageContent(rightSidePage)) {
            files.push(await renderBlankAnnotatedPage(
              rightSidePage,
              maxWidth,
              quality,
              `${source.name}-page-001-right-blank.jpg`,
            ));
          }
          if (source.isQuestion && questionAnnotations?.pages) {
            const extraPageNumbers = collectExtraBlankPageNumbers(questionAnnotations.pages, 1);
            for (const pageNumber of extraPageNumbers) {
              const leftSidePage = questionAnnotations.pages[String(-(pageNumber * 2))];
              if (hasPageContent(leftSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  leftSidePage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-left-blank.jpg`,
                ));
              }
              const extraStoredPage = questionAnnotations.pages[String(pageNumber)];
              if (hasPageContent(extraStoredPage)) {
                files.push(await renderBlankAnnotatedPage(
                  extraStoredPage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
                ));
              }
              const rightSidePage = questionAnnotations.pages[String(-(pageNumber * 2 + 1))];
              if (hasPageContent(rightSidePage)) {
                files.push(await renderBlankAnnotatedPage(
                  rightSidePage,
                  maxWidth,
                  quality,
                  `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}-right-blank.jpg`,
                ));
              }
            }
          }
        }
      }

      const packedFiles = await packFilesIntoLimit(files, TOPICAL_EXPLANATION_MAX_FILES, quality);
      const totalBytes = packedFiles.reduce((total, file) => total + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) return packedFiles;
      maxWidth = Math.max(420, Math.floor(maxWidth * 0.78));
      quality = Math.max(0.35, quality * 0.82);
    }

    throw new Error('These documents are too large to send together. Please use shorter PDFs or smaller image files.');
  } finally {
    await Promise.all(sources.map(source => source.pdf?.destroy()));
  }
}

export function buildTopicalExplanationImages(question: Question, markSchemeUrl: string | null): Promise<File[]> {
  if (!question.questionContent) throw new Error('The question document is missing.');
  return renderPdfPages(question, markSchemeUrl);
}

export function buildTopicalCheckImages(
  question: Question,
  markSchemeUrl: string,
  annotations: StoredVectorAnnotations,
): Promise<File[]> {
  if (!question.questionContent) throw new Error('The question document is missing.');
  return renderPdfPages(question, markSchemeUrl, annotations);
}
