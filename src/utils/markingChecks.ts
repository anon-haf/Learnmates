/** Pure helpers that keep AI marking honest: page labels, mark totals, and batching. */

/** Questions marked per request when they are marked individually. A full paper always goes in one request. */
export const MARKING_BATCH_SIZE = 4;

export function splitIntoBatches<T>(items: T[], size = MARKING_BATCH_SIZE): T[][] {
  const batchCount = Math.ceil(items.length / size);
  const batches: T[][] = [];
  let offset = 0;
  // Spread the remainder so 5 questions become 3 + 2, not 4 + 1.
  for (let index = 0; index < batchCount; index += 1) {
    const count = Math.ceil((items.length - offset) / (batchCount - index));
    batches.push(items.slice(offset, offset + count));
    offset += count;
  }
  return batches;
}

/** What "Mark All" costs from the daily Nibras allowance. */
export const MARK_ALL_CREDITS = 3;

/**
 * Shares the "Mark All" credits between its requests. Each request costs at least one, so
 * more than three batches cost one credit each.
 */
export function splitMarkAllCredits(requestCount: number): number[] {
  return Array.from({ length: requestCount }, (_, index) =>
    Math.max(1, Math.floor(MARK_ALL_CREDITS / requestCount) + (index < MARK_ALL_CREDITS % requestCount ? 1 : 0)));
}

/** Runs `worker` over `items`, at most `limit` at a time. `worker` must handle its own errors. */
export async function runWithLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await worker(item);
    }
  }));
}

/** Turns a generated page-image filename into a description the AI can rely on. */
export function describePageImage(filename: string): string {
  const name = filename.replace(/\.[a-z]+$/i, '');
  const questionMatch = name.match(/^q(\d+)-/);
  const prefix = questionMatch ? `Q${Number(questionMatch[1])}: ` : '';
  const pageMatch = name.match(/(?:page|blank|clean)-(\d+)/);
  const page = pageMatch ? Number(pageMatch[1]) : null;

  if (name.includes('mark-scheme')) {
    const owners = name.match(/mark-scheme-((?:q\d+-)+)page/)?.[1]
      .split('-')
      .filter(Boolean)
      .map(owner => owner.toUpperCase())
      .join(', ');
    return `${prefix}official mark scheme${owners ? ` for ${owners}` : ''}${page ? `, page ${page}` : ''}`;
  }
  const side = name.endsWith('-left-blank') ? 'left' : name.endsWith('-right-blank') ? 'right' : null;
  const isExtraPage = /(?:^|-)blank-(?:page-)?\d/.test(name);
  if (side) {
    return `${prefix}student's extra working page, added to the ${side} of ${isExtraPage ? 'an added blank page' : `question paper page ${page}`}`;
  }
  if (isExtraPage) return `${prefix}student's extra blank working page, added after the question paper`;
  if (name.includes('-clean-')) return `${prefix}clean copy of the question, page ${page}`;
  if (name.includes('-sheet-')) return `${prefix}several question paper pages joined top to bottom`;
  return page ? `${prefix}question paper page ${page}` : `${prefix}question paper`;
}

/**
 * Full-paper pages: one page can hold several questions, so they are sent in page order
 * without a label each.
 */
const isFullPaperPage = (name: string) => name.startsWith('paper-');

/** Tells the AI what the attached images are, in the order they are attached. */
export function appendImageListToPrompt(prompt: string, files: Array<{ name: string }>): string {
  if (files.length === 0) return prompt;
  const lines: string[] = [];
  const paperPages = files.filter(file => isFullPaperPage(file.name)).length;
  if (paperPages > 0) {
    lines.push(`${paperPages === 1 ? 'Image 1' : `Images 1-${paperPages}`}: the student's paper, in page order`);
  }
  files.forEach((file, index) => {
    if (!isFullPaperPage(file.name)) lines.push(`Image ${index + 1}: ${describePageImage(file.name)}`);
  });
  return `${prompt}\n\nATTACHED IMAGES (in order):\n${lines.join('\n')}`;
}

/**
 * Reads how many marks a question is worth from its question-paper text, or null when the
 * text does not say so clearly.
 */
export function extractQuestionTotalMarks(questionText: string): number | null {
  const totals = [
    ...questionText.matchAll(/\[\s*Total\s*:?\s*(\d{1,3})\s*(?:marks?)?\s*\]/gi),
    ...questionText.matchAll(/\(\s*Total(?:\s+for\s+Question\s+\d+)?\s*(?:is|=|:)?\s*(\d{1,3})\s*marks?\s*\)/gi),
  ].map(match => Number(match[1]));
  if (totals.length > 0) return new Set(totals).size === 1 && totals[0] > 0 ? totals[0] : null;

  // Cambridge maths papers only print the marks for each part: [3]
  const atLineEnd = [...questionText.matchAll(/\[\s*(\d{1,2})\s*\]\s*$/gm)].map(match => Number(match[1]));
  const anywhere = questionText.match(/\[\s*\d{1,2}\s*\]/g) || [];
  // A bracketed number inside a line may or may not be a mark, so do not guess.
  if (atLineEnd.length !== anywhere.length) return null;
  return sumPartMarks(atLineEnd);
}

function sumPartMarks(partMarks: number[]): number | null {
  const sum = partMarks.reduce((total, marks) => total + marks, 0);
  return sum > 0 && partMarks.every(marks => marks > 0 && marks <= 20) ? sum : null;
}

/**
 * Edexcel papers often print only `(4)` under each part, which the text layer sometimes
 * merges into another line. The sum is trusted only when the mark scheme states the same total.
 */
export function confirmTotalWithMarkScheme(questionText: string, markSchemeText: string): number | null {
  const sum = sumPartMarks([...questionText.matchAll(/^\((\d{1,2})\)$/gm)].map(match => Number(match[1])));
  const stated = [...markSchemeText.matchAll(/\(\s*(?:Total\s*)?(\d{1,2})\s*marks?\s*\)|\bTotal\s*:?\s*(\d{1,2})\b|\[(\d{1,2})\]/gi)]
    .map(match => Number(match[1] ?? match[2] ?? match[3]));
  return sum && stated.length === 1 && stated[0] === sum ? sum : null;
}

/** Prompt line stating what a question is worth, so the parts are made to add up to it. */
export function describeTotals(totals: Record<number, number> | undefined, questionNumbers: number[]): string {
  const known = questionNumbers.filter(number => totals?.[number]);
  if (known.length === 0) return '';
  return `\n- Marks available: ${known.map(number => `Q${number} = ${totals![number]}`).join(', ')}. Within each question, the Y values must add up to exactly this.`;
}

const BLOCK_HEADER = /^(:::(part|question)\b.*?\[\s*)(\d+(?:\.\d+)?)(\s*\/\s*)(\d+(?:\.\d+)?)(\s*\].*)$/gm;

/**
 * Checks the arithmetic of a marked answer. A part can never score above its maximum, and a
 * total that does not match the paper is pointed out instead of being shown as if it were right.
 */
export function verifyMarks(answer: string, expectedTotal?: number | null): string {
  let partTotal = 0;
  let questionTotal = 0;
  let hasParts = false;
  let hasImpossibleMark = false;
  const clamped = answer.replace(BLOCK_HEADER, (_line, before, kind, gained, slash, available, after) => {
    if (kind === 'part') {
      hasParts = true;
      partTotal += Number(available);
    } else {
      questionTotal += Number(available);
    }
    const isImpossible = Number(gained) > Number(available);
    hasImpossibleMark = hasImpossibleMark || isImpossible;
    return `${before}${isImpossible ? available : gained}${slash}${available}${after}`;
  });

  // The results panel ignores a question block when there are part blocks, so do the same here.
  const total = hasParts ? partTotal : questionTotal;
  const warnings: string[] = [];
  if (hasImpossibleMark) {
    warnings.push('the AI gave a part more marks than it is worth, so that part was reduced to its maximum.');
  }
  if (expectedTotal && total > 0 && Math.abs(total - expectedTotal) >= 0.01) {
    warnings.push(`the marks below are out of ${total}, but this question is worth ${expectedTotal}.`);
  }
  if (warnings.length === 0) return clamped;

  const warning = `**Check this mark:** ${warnings.join(' Also, ')} Mark it again or compare it with the mark scheme.`;
  return clamped.replace(hasParts ? /^:::part\b.*$/m : /^:::question\b.*$/m, header => `${header}\n${warning}\n`);
}
