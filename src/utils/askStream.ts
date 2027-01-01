/** Reading a streamed chat answer from `/api/ask`. */

export function isAskStream(response: Response): boolean {
  return response.ok && (response.headers.get('content-type') || '').includes('text/event-stream');
}

/** An error the tutor service reported itself; its message is safe to show. */
export class AskStreamError extends Error {}

/**
 * Reads the event stream, calling `onText` with the whole answer so far each time it grows.
 * Resolves with the final event, which has the same fields as a non-streamed response.
 */
export async function readAskStream(
  response: Response,
  onText: (answerSoFar: string) => void,
): Promise<Record<string, unknown>> {
  if (!response.body) throw new AskStreamError('The tutor returned an empty response. Please try again.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let answer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      const lengthBefore = answer.length;

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line.slice(5)) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (event.type === 'delta' && typeof event.text === 'string') {
          answer += event.text;
        } else if (event.type === 'done') {
          return { ...event, answer: typeof event.answer === 'string' ? event.answer : answer };
        } else if (event.type === 'error') {
          throw new AskStreamError(
            typeof event.detail === 'string' ? event.detail : 'The tutor is temporarily unavailable. Please try again.',
          );
        }
      }
      if (answer.length > lengthBefore) onText(answer);
    }
  } finally {
    // Stops the request when the reader leaves early, for example after switching chats.
    void reader.cancel().catch(() => undefined);
  }
  throw new AskStreamError('The answer was interrupted before it finished. Please try again.');
}

/**
 * The part of an unfinished answer that is ready to show. Equations, diagrams and past-paper
 * links are held back until they are complete, so students never see their raw code.
 */
export function getShowableAnswer(partial: string): string {
  let end = partial.length;
  const holdFrom = (index: number) => {
    if (index >= 0 && index < end) end = index;
  };

  const fences = [...partial.matchAll(/```/g)];
  if (fences.length % 2 === 1) {
    const start = fences[fences.length - 1].index;
    const language = partial.slice(start + 3).split(/\s/, 1)[0].toLowerCase();
    if ('jsxgraph'.startsWith(language)) holdFrom(start);
  }
  for (const [open, close] of [['\\(', '\\)'], ['\\[', '\\]'], ['[[', ']]']]) {
    const start = partial.lastIndexOf(open);
    if (start >= 0 && partial.indexOf(close, start + open.length) < 0) holdFrom(start);
  }
  const displayMaths = [...partial.matchAll(/\$\$/g)];
  if (displayMaths.length % 2 === 1) holdFrom(displayMaths[displayMaths.length - 1].index);

  // The first half of one of the markers above.
  return partial.slice(0, end).replace(/(?:\\|\[|\$|`{1,2})$/, '');
}
