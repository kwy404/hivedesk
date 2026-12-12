// The streamed answer of a llama.cpp server read by src/brain/http.js, over real HTTP from a fake server:
// characters cut across chunks, the reasoning stream, a 500 and a 503, an error event in the middle, a
// server that closes early, an answer cut at the token limit, and a server that is not running.
import { describe, it, expect, afterEach } from 'vitest';
import { createOpenAIBrain } from '../../src/brain/http.js';
import { fakeLlama } from './fake-llama.js';

const open = [];
afterEach(async () => { for (const s of open.splice(0)) await s.close(); });
async function serve(plan) {
  const s = await fakeLlama(plan);
  open.push(s);
  return { s, brain: createOpenAIBrain({ url: `${s.url}/v1`, model: 'qwen2.5-0.5b', backend: 'llama-server' }) };
}
const ask = [{ role: 'user', content: 'Oi' }];

describe('llama.cpp SSE stream', () => {
  it('joins characters cut across chunks (accents, emoji) and streams every piece once, in order', async () => {
    const pieces = ['Olá, ', 'ação ', 'e coração ', '\u{1F642}', ' \u65E5\u672C\u8A9E', ' fim.'];
    const { brain } = await serve([{ pieces, splitBytes: true }]);
    const got = [];
    const r = await brain.chat(ask, { onToken: (t) => got.push(t) });
    expect(got).toEqual(pieces);
    expect(r.text).toBe(pieces.join(''));
    expect(r.text).not.toContain('\uFFFD');
  });

  it('sends the reasoning of a thinking model to onThought instead of dropping it', async () => {
    const { brain } = await serve([{ reasoning: ['Let me ', 'think.'], pieces: ['42'] }]);
    const thought = [];
    const r = await brain.chat(ask, { onThought: (t) => thought.push(t) });
    expect(thought.join('')).toBe('Let me think.');
    expect(r).toMatchObject({ text: '42', thought: 'Let me think.' });
  });

  it('a 500 is model_error and a 503 while the model loads is loading', async () => {
    const { brain } = await serve([{ status: 500 }, { status: 503 }]);
    await expect(brain.chat(ask, {})).rejects.toMatchObject({ code: 'model_error', status: 500 });
    await expect(brain.chat(ask, {})).rejects.toMatchObject({ code: 'loading', status: 503 });
  });

  it('an error event in the middle ends the answer with model_error and keeps what came before', async () => {
    const { brain } = await serve([{ pieces: ['Uma ', 'resposta ', 'longa'], errorAfter: 2 }]);
    const err = await brain.chat(ask, {}).catch((e) => e);
    expect(err.code).toBe('model_error');
    expect(err.message).toContain('llama_decode failed');
    expect(err.partial).toBe('Uma resposta ');
  });

  it('a server that closes before [DONE] is stream_closed, never a whole answer', async () => {
    const { brain } = await serve([{ pieces: ['Uma ', 'resposta ', 'longa'], closeAfter: 2 }]);
    const err = await brain.chat(ask, {}).catch((e) => e);
    expect(err.code).toBe('stream_closed');
    expect(err.partial).toBe('Uma resposta ');
  });

  it('an answer cut at the token limit says so', async () => {
    const { brain } = await serve([{ pieces: ['a', 'b'], finish: 'length' }]);
    const r = await brain.chat(ask, { maxTokens: 2 });
    expect(r).toMatchObject({ text: 'ab', truncated: true, completionTokens: 2 });
  });

  it('a server that is not running is model_offline', async () => {
    const brain = createOpenAIBrain({ url: 'http://127.0.0.1:9/v1', model: 'x', backend: 'llama-server' });
    await expect(brain.chat(ask, {})).rejects.toMatchObject({ code: 'model_offline' });
  });

  it('a stalled stream ends when the caller aborts (the chat watchdog), it does not hang', async () => {
    const { brain } = await serve([{ pieces: ['um', 'dois', 'tres'], stallAfter: 1 }]);
    const ctrl = new AbortController();
    const got = [];
    setTimeout(() => ctrl.abort(), 300);
    const t0 = Date.now();
    await expect(brain.chat(ask, { signal: ctrl.signal, onToken: (t) => got.push(t) })).rejects.toBeTruthy();
    expect(got).toEqual(['um']);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
