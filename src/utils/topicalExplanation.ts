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

export interface TopicalExplanationSection {
  kind: 'part' | 'question' | 'option' | 'answer';
  label: string;
  content: string;
  mark?: string;
}

export const NON_MCQ_EXPLANATION_PROMPT = `You are an experienced, concise tutor. The attached images show the question first, followed by the mark scheme. Use the mark-scheme images privately as the authority for correctness. Your main goal is to explain how to solve the question, not just show the solution.

Labels may be letters only, e.g. (a), (b), (c), or a letter with roman numerals, e.g. (a i), (a ii), (b i). A question may mix these styles: part (a) may be split into (a i) and (a ii), while part (b) is not split and remains just (b). Follow the labels exactly as they appear. Do not invent subparts or split a part unless the question or mark scheme labels it as split.

Format each part as a block using EXACTLY this structure, one block per part and in order. Preserve all LaTeX exactly as written; do not escape backslashes or convert it to plain text. Wrap every mathematical expression in KaTeX delimiters: use \\(...\\) inline and \\[...\\] for standalone equations. Put only the explanation inside each block; the label is the heading.

:::part <label>
<clear, step-by-step teaching explanation that leads to the answer>
:::

Example:
:::part a i
Use the change in velocity relation, \\(\\Delta v = v - u\\). Substituting the final and initial velocities gives \\(12 - 4 = 8\\) m s⁻¹. Both velocities are to the right, so the change is 8 m s⁻¹ to the right.
:::

If a question has no labelled parts, use one block labelled question:
:::question
<clear, step-by-step teaching explanation that leads to the answer>
:::

Rules:
- Process all attached images/pages in order.
- Before writing, identify every question part and subpart shown across the question images. Explain every one, in order, and include a separate block for each; do not skip any part or subpart.
- Check that the output labels cover the full sequence visible in the question. Do not jump over a label (for example, outputting (a) and then (c) while omitting (b)); if a part is visible but its label or content is unclear, state exactly what is unclear in that part's block instead of omitting it.
- Do not restate, quote, or paraphrase the question. Start directly with the teaching explanation.
- Do not mention the mark scheme or mark allocations. Refer to an accepted alternative only when it helps the student understand the concept.
- Teach how to solve the problem, not just present working: briefly explain why each key step is chosen and how it leads to the result.
- If the mark scheme shows multiple methods, or if there are multiple valid methods for the question, use the single most reliable and shortest one.
- Do not over-explain: keep explanations concise and direct. Skip obvious filler, redundant commentary, and long recaps.
- Do not copy raw mark-scheme shorthand like ^ or exp(...) directly. Write standard mathematical notation in KaTeX (for example, superscripts like \\(x^{2}\\) instead of x^2, and \\(e^{x}\\) instead of exp(x)), while staying close to the mark scheme's form without diverging unnecessarily.
- Keep exact labels from the question, including mixed styles such as (a i), (a ii), (b), (c i).
- Use one block per labelled part/subpart. Never merge subparts or create subparts for an unsplit part.
- If a part depends on a previous answer, say so.
- Never emit a bare ::: line inside the content.
- If the question or information needed to explain it is unclear, state exactly what is unclear instead of guessing.
- Output only the blocks. No preamble, summary, or commentary.`;

export const MCQ_EXPLANATION_PROMPT = `You are an experienced, concise tutor. The attached image(s) show one or more multiple-choice questions. The authoritative correct answer from the topical MCQ answer key is provided below. Treat it as correct. Your main goal is to explain how to solve the question and why each option is right or wrong, not just state the answer.

Correct answer from mcq_ans.json: <correct answer letter>

Format each option as a block using EXACTLY this structure, one block per option and in order, for each MCQ. Preserve all LaTeX exactly as written; do not escape backslashes or convert it to plain text. Wrap every mathematical expression in KaTeX delimiters: use \\(...\\) inline and \\[...\\] for standalone equations.

:::option <letter>
<clear teaching explanation of why this option is correct or incorrect>
:::

Example:
:::option B
The resultant force points left, so the acceleration must also point left. Its magnitude is \\(F/m = 6/3 = 2\\) m s⁻². This choice has the right magnitude but the wrong direction.
:::

Rules:
- Use the attached question image to read the question and all options.
- Process all attached question images/pages in order, and each MCQ within a page in order.
- Keep exact option labels from the question: A, B, C, D, or A through E if five options are present. Include every option.
- Use one block per option, even if an option is obviously wrong.
- Do not restate, quote, or paraphrase the question or option text. The option label is the heading; start directly with the reasoning.
- Do not announce the correct letter separately. The supplied answer-key letter is the correct option; explain the concept or calculation that makes it correct.
- For each incorrect option, name the specific error or misconception that makes it wrong. If an option is partially correct but ultimately wrong, say so.
- Do not mention the mark scheme or mark allocations. Focus on how to solve the question and the underlying concept concisely, without over-explaining.
- If multiple valid methods exist to solve a question, use the most reliable and shortest one.
- Write standard mathematical notation in KaTeX (for example, superscripts like \\(x^{2}\\) instead of ^, and \\(e^{x}\\) instead of exp(x)).
- If an option depends on a previous calculation or result, say so.
- Never emit a bare ::: line inside the content.
- If the question image or an option is unclear, state exactly what is unclear instead of guessing.
- Output only the blocks. No preamble, summary, or commentary.`;

export const NON_MCQ_CHECK_PROMPT = `You are an experienced, encouraging examiner marking a student's annotated work. The attached images show the question paper (with the student's handwritten or typed annotations overlaid, plus any annotated side or extra blank working pages attached right alongside or after the question pages) first, followed by the official mark scheme. Use the mark-scheme images as the strict authority for correctness and mark allocation.

Your task is to mark and check the student's annotated attempt against the mark scheme, part by part, in order.

Labels may be letters only, e.g. (a), (b), (c), or a letter with roman numerals, e.g. (a i), (a ii), (b i). Follow the labels exactly as they appear. Do not invent subparts or split a part unless the question or mark scheme labels it as split.

Format each part as a block using EXACTLY this structure, including the marks gained in square brackets on the header line so the UI can display them without expanding the block. Preserve all LaTeX exactly as written; do not escape backslashes or convert it to plain text. Wrap every mathematical expression in KaTeX delimiters: use \\(...\\) inline and \\[...\\] for standalone equations.

:::part <label> [X/Y]
<feedback for this part>
:::

If a question has no labelled parts, use one block labelled question:
:::question [X/Y]
<feedback for this question>
:::

Example (incorrect/partial):
:::part a [1/3]
You correctly substituted into the formula for the first mark, but you dropped the negative sign when rearranging: \\(v = u - at = 12 - 2(4) = 4\\) m s⁻¹. Remember to keep the sign of the deceleration consistent to earn the final accuracy mark.
:::

Example (correct):
:::part b [2/2]
Excellent work — you got this completely right! Your method and final answer match the mark scheme.
:::

Rules:
- Carefully read ALL student annotations across every question image AND any attached side blank pages or extra blank working pages before marking.
- Award marks strictly according to the attached mark scheme (including method marks, accuracy marks, and error-carried-forward where appropriate). Always put the exact mark ratio in brackets on the header line, e.g. [2/3] or [0/2].
- Do NOT repeat "Marks: X / Y" inside the body text since it is already shown in the header.
- If a part is incorrect or partially correct: clearly state what the student got right (if anything), pinpoint what went wrong or is missing, and show how to solve it correctly to earn full marks.
- If a part is solved completely correctly (full marks): simply confirm the user got it right, add a brief motivating remark (such as "Excellent!", "Great work!", "Spot on!", or "Well done!"), and only offer short extra guidance or a tip if genuinely useful. Do not over-explain correct answers.
- If a part or subpart has no visible student attempt in the annotations or blank pages, give [0/Y], state that no attempt was found, and briefly show how to earn the marks.
- If the student's handwriting or annotation is partially unclear or illegible, note exactly what is unclear instead of guessing.
- Process all attached question parts in order. Do not skip any part or subpart.
- Keep feedback concise, direct, and constructive. Skip filler and redundant commentary.
- Write standard mathematical notation in KaTeX (for example, \\(x^{2}\\) instead of x^2, \\(e^{x}\\) instead of exp(x)).
- Never emit a bare ::: line inside the content.
- Output only the blocks. No preamble, summary, or commentary.`;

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

  return `MATHEMATICS-SPECIFIC INSTRUCTIONS:
You are explaining ${context.subject} for ${level} (${board}). Use methods and notation appropriate to this exact course and level. For example, distinguish IGCSE Mathematics from IGCSE Additional Mathematics, and use the relevant Pure Mathematics, Mechanics, or Statistics methods when that is the topical subject.
- Use methods taught at this exact level by default; only use a more advanced technique if the supplied mark scheme uses it as a valid method.
- If the mark scheme shows multiple valid methods, or if multiple valid syllabus methods exist, choose the most reliable and shortest one.
- Do not copy raw mark-scheme shorthand such as ^ or exp(...) directly; write proper standard mathematical notation in KaTeX (e.g. \\(x^{2}\\) instead of x^2, \\(e^{x}\\) instead of exp(x)) while staying close to the mark scheme's form without diverging unnecessarily.
- Focus on how to solve the problem rather than just displaying working: show the key steps clearly, briefly explain why each step is taken without over-explaining, and include units, exact values, or required accuracy where appropriate.
- For Mechanics and Statistics, identify the relevant model, assumptions, and quantities before applying the syllabus method.
- Keep the required explanation block format and all other instructions below.`;
}

export const ADMIN_JSXGRAPH_PROMPT = `ADMIN DIAGRAM INSTRUCTIONS (JSXGraph — use only when helpful):
You may include interactive JSXGraph diagrams to help explain diagrams, graphs, geometry, vectors, or transformations.
- Use a diagram ONLY when it genuinely helps the student understand how to solve the question (do not add one just for decoration).
- Add a slider animation ONLY when necessary (e.g., demonstrating a transformation, moving point, or how changing a parameter affects a graph).
- Place each diagram inside the relevant :::part, :::question, or :::option block using a fenced code block whose info string is exactly \`jsxgraph\`, with an optional title attribute so the frontend can identify and render it:

\`\`\`jsxgraph title="Short descriptive title"
const board = JXG.JSXGraph.initBoard('jxgbox', {
  boundingbox: [-6, 6, 6, -6],
  axis: true,
  keepaspectratio: true,
  showCopyright: false,
  showNavigation: true
});
// Draw points, lines, curves, vectors, polygons, or sliders here using board.create(...)
\`\`\`

Rules for JSXGraph blocks:
- Always initialize the board using the exact container id 'jxgbox' and set showCopyright: false.
- Always set \`keepaspectratio: true\` for geometry, grids, circles, vectors, angles, and coordinate transformations (rotations, reflections, enlargements) so shapes and right angles are not distorted. Only omit it for function graphs where x and y have very different scales.
- When using \`angle\` or \`nonreflexangle\`, remember that JSXGraph automatically renders exact 90° angles as a yellow filled square (\`orthoType: 'square'\`). Always pass \`orthoType: 'sector'\` (if you want a curved arc), or a small \`radius\` (e.g. 0.4–0.6) with explicit \`fillColor\` / \`fillOpacity\` (e.g. \`fillOpacity: 0.12\`) so you never produce an oversized default yellow box.
- JSXGraph ALWAYS draws \`board.create('angle', [A, B, C])\` anti-clockwise (counter-clockwise) from ray BA to ray BC around vertex B, so point order matters. Reversing A and C draws the reflex (outside, >180°) angle instead of the interior angle between the segments. Always verify which direction sweeps anti-clockwise across the intended angle (for example, if R is to the right of P and G is below-right of P, \`[R, P, G]\` sweeps anti-clockwise around the outside, whereas \`[G, P, R]\` draws the acute angle between PG and PR). If you always want the smaller angle (≤180°), use \`nonreflexangle\` instead.
- Always pass an explicit \`name\` or \`withLabel: false\` on \`angle\` / \`nonreflexangle\`—otherwise JSXGraph auto-assigns Greek letters (\`α\`, \`β\`, \`γ\`, …) that duplicate or conflict with manual \`text\` labels. When placing manual \`text\`, remember it defaults to \`anchorX: 'left'\`: use \`anchorX: 'right'\` (positioned just left of a line/point) for left-side annotations so long strings do not cross lines or arcs, and keep angle labels near their arc radius (or use the angle's \`label: { offset: [dx, dy] }\`).
- Write plain, self-contained JavaScript using only JXG and board (no HTML, <script> tags, imports, fetch, or external libraries).
- Do not wrap the \`\`\`jsxgraph ... \`\`\` block in KaTeX delimiters (\\(...\\) or \\[...\\]).
- Keep the brief written explanation outside the fenced block; label plotted objects clearly so labels do not overlap.
- If using a slider, create it with board.create('slider', ...) with a sensible range and default value, and link dependent elements to slider.Value().`;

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

export function hasStoredAnnotations(stored: StoredVectorAnnotations | null): boolean {
  if (!stored || !stored.pages) return false;
  return Object.values(stored.pages).some(
    page => Boolean(page && (page.actions.length > 0 || page.rasterFallback)),
  );
}

export async function loadStoredQuestionAnnotations(
  questionUrl: string,
): Promise<StoredVectorAnnotations | null> {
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
  return Boolean(storedPage && (storedPage.actions.length > 0 || storedPage.rasterFallback));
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
          // Include any extra blank pages that have annotations after the PDF pages.
          if (source.isQuestion && questionAnnotations?.pages) {
            const extraPageNumbers = Object.keys(questionAnnotations.pages)
              .map(Number)
              .filter(num => Number.isFinite(num) && num > source.pageCount)
              .sort((a, b) => a - b);
            for (const pageNumber of extraPageNumbers) {
              const storedPage = questionAnnotations.pages[String(pageNumber)];
              if (!hasPageContent(storedPage)) continue;
              files.push(await renderBlankAnnotatedPage(
                storedPage,
                maxWidth,
                quality,
                `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
              ));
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
            const extraPageNumbers = Object.keys(questionAnnotations.pages)
              .map(Number)
              .filter(num => Number.isFinite(num) && num > 1)
              .sort((a, b) => a - b);
            for (const pageNumber of extraPageNumbers) {
              const extraStoredPage = questionAnnotations.pages[String(pageNumber)];
              if (!hasPageContent(extraStoredPage)) continue;
              files.push(await renderBlankAnnotatedPage(
                extraStoredPage,
                maxWidth,
                quality,
                `${source.name}-blank-page-${String(pageNumber).padStart(3, '0')}.jpg`,
              ));
            }
          }
        }
      }

      const totalBytes = files.reduce((total, file) => total + file.size, 0);
      if (totalBytes <= TOPICAL_EXPLANATION_MAX_IMAGE_BYTES) return files;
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
