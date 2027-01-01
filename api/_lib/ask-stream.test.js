import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { askStreamError, relayAskStream } from './ask-stream.js';

const encoder = new TextEncoder();

async function relay(chunks, failAfter) {
  const sent = [];
  const progress = { sawText: false, finished: false };
  const queue = chunks.map(chunk => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk));
  const body = new ReadableStream({
    pull(controller) {
      if (queue.length) controller.enqueue(queue.shift());
      else if (failAfter) controller.error(new Error('lost'));
      else controller.close();
    },
  });
  let error = null;
  try {
    await relayAskStream(body, chunk => sent.push(chunk), progress);
  } catch (caught) {
    error = caught;
  }
  return { text: Buffer.concat(sent).toString('utf8'), progress, error };
}

describe('relayAskStream', () => {
  it('passes every byte through and notices the end', async () => {
    const input = ': started\n\ndata: {"type":"delta","text":"Hi"}\n\ndata: {"type":"done"}\n\n';
    const { text, progress } = await relay([input]);
    assert.equal(text, input);
    assert.deepEqual(progress, { sawText: true, finished: true });
  });

  it('handles events and characters split across chunks', async () => {
    const input = 'data: {"type":"delta","text":"θ²"}\n\ndata: {"type":"done"}\n\n';
    const bytes = encoder.encode(input);
    const { text, progress } = await relay(Array.from(bytes, byte => Uint8Array.of(byte)));
    assert.equal(text, input);
    assert.deepEqual(progress, { sawText: true, finished: true });
  });

  it('is not finished by an error event, or by answer text that mentions done', async () => {
    const { progress } = await relay([
      'data: {"type":"delta","text":"{\\"type\\":\\"done\\"}"}\n\n',
      'data: {"type":"error","detail":"x"}\n\n',
    ]);
    assert.deepEqual(progress, { sawText: true, finished: false });
  });

  it('keeps the progress made before the connection drops', async () => {
    const { progress, error } = await relay(['data: {"type":"delta","text":"Half"}\n\n'], true);
    assert.equal(error.message, 'lost');
    assert.deepEqual(progress, { sawText: true, finished: false });
  });

  it('formats an error as its own event', () => {
    const line = askStreamError('Try again.').split('\n').find(part => part.startsWith('data:'));
    assert.deepEqual(JSON.parse(line.slice(5)), { type: 'error', detail: 'Try again.' });
  });
});
