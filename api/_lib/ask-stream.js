/**
 * Passes a server-sent-event answer from the tutor API through to the browser.
 *
 * @param {ReadableStream<Uint8Array>} body Upstream response body.
 * @param {(chunk: Uint8Array) => void} write Sends a chunk to the browser.
 * @param {{ sawText: boolean, finished: boolean }} progress Updated as events pass through, so
 *   the caller still knows how far the answer got when this throws:
 *   `sawText` once any answer text was sent, `finished` once the whole answer was.
 */
export async function relayAskStream(body, write, progress) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    write(value);

    pending += decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let event;
      try {
        event = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (event?.type === 'delta') progress.sawText = true;
      if (event?.type === 'done') progress.finished = true;
    }
  }
}

/** @param {string} detail */
export function askStreamError(detail) {
  // The leading blank line ends any event that was cut off half way.
  return `\n\ndata: ${JSON.stringify({ type: 'error', detail })}\n\n`;
}
