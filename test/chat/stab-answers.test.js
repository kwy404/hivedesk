// Answers that never arrived (stabilization 1.5.0-beta.2), reproduced through the real chat engine, the real
// scheduler and the real OpenAI compatible brain against a fake llama.cpp server over HTTP: a model that never
// starts, an answer that stops in the middle, a 500, a server that closes early, an empty answer, a brain that
// goes away mid answer, the first question of a fresh install while the model downloads, and a window that
// lost its connection picking the answer up again.
import { describe, it, expect, afterEach } from 'vitest';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createOpenAIBrain } from '../../src/brain/http.js';
import { createChat } from '../../src/chat/index.js';
import { fakeLlama } from '../brain/fake-llama.js';

const open = [];
afterEach(async () => { for (const s of open.splice(0)) await s.close(); });

async function setup(plan, timeouts = {}) {
  const s = await fakeLlama(plan);
  open.push(s);
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createOpenAIBrain({ url: `${s.url}/v1`, model: 'qwen2.5-0.5b', backend: 'llama-server', id: 'local' });
  scheduler.addBrain(brain);
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const chat = createChat({ bus, scheduler, ctxSize: () => 4096, ttc: () => false, timeouts: { firstTokenMs: 400, idleMs: 400, pollMs: 20, ...timeouts } });
  return { s, bus, scheduler, brain, chat, live };
}
const q = (content) => ({ messages: [{ role: 'user', content }], lang: 'pt-BR', effort: 'fast' });
const frames = (live, type, reqId) => live.filter((f) => f.type === type && f.data.reqId === reqId).map((f) => f.data);

describe('answers that do not come', () => {
  it('a normal answer streams, with the status thinking then answering', async () => {
    const { chat, live } = await setup([{ pieces: ['A capital ', 'do Brasil ', 'é Brasília.'], splitBytes: true }]);
    const r = await chat.send({ reqId: 'ok1', ...q('Qual a capital do Brasil?') });
    expect(r.text).toBe('A capital do Brasil é Brasília.');
    expect(frames(live, 'assist.token', 'ok1').map((f) => f.text).join('')).toBe(r.text);
    expect(frames(live, 'assist.status', 'ok1').map((f) => f.state)).toEqual(['thinking', 'answering']);
    expect(chat.resume('ok1')).toMatchObject({ state: 'done', result: { text: r.text } });
  });

  it('a model that never starts answering ends with first_token_timeout, not a chat that waits forever', async () => {
    const { chat, live } = await setup([{ pieces: ['nunca'], stallAfter: 0 }]);
    const t0 = Date.now();
    const err = await chat.send({ reqId: 'ft', ...q('Oi') }).catch((e) => e);
    expect(err.code).toBe('first_token_timeout');
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(frames(live, 'chat.done', 'ft').length).toBe(1);
    expect(chat.resume('ft')).toMatchObject({ state: 'failed', error: { code: 'first_token_timeout' } });
  });

  it('an answer that stops in the middle ends with stalled and keeps what came', async () => {
    const { chat } = await setup([{ pieces: ['Primeira parte, ', 'segunda parte, ', 'nunca chega'], stallAfter: 2 }]);
    const err = await chat.send({ reqId: 'st', ...q('Explique') }).catch((e) => e);
    expect(err.code).toBe('stalled');
    expect(err.partial).toBe('Primeira parte, segunda parte, ');
  });

  it('a 500 from the model server is model_error, and Retry (a new send) answers', async () => {
    const { chat } = await setup([{ status: 500 }, { pieces: ['Agora sim.'] }]);
    await expect(chat.send({ reqId: 'e1', ...q('Oi') })).rejects.toMatchObject({ code: 'model_error' });
    const r = await chat.send({ reqId: 'e2', ...q('Oi') });
    expect(r.text).toBe('Agora sim.');
  });

  it('a server that closes early is stream_closed with the partial text', async () => {
    const { chat } = await setup([{ pieces: ['Meia ', 'resposta', ' que some'], closeAfter: 2 }]);
    const err = await chat.send({ reqId: 'cl', ...q('Oi') }).catch((e) => e);
    expect(err.code).toBe('stream_closed');
    expect(err.partial).toBe('Meia resposta');
  });

  it('an answer without a single word is empty_answer, never an empty bubble', async () => {
    const { chat } = await setup([{ pieces: [] }]);
    await expect(chat.send({ reqId: 'em', ...q('Oi') })).rejects.toMatchObject({ code: 'empty_answer' });
  });

  it('the brain going away in the middle (a model switch) ends with stalled instead of hanging', async () => {
    const { chat, scheduler } = await setup([{ pieces: ['a', 'b', 'c', 'd', 'e', 'f'], delayMs: 100 }]);
    const p = chat.send({ reqId: 'gone', ...q('Oi') }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 150));
    scheduler.removeBrain('local', 'switched');
    const err = await p;
    expect(err.code).toBe('stalled');
  });

  it('a window that lost its connection picks up the text so far, then the whole answer', async () => {
    const { chat } = await setup([{ pieces: ['um ', 'dois ', 'tres ', 'quatro'], delayMs: 80 }]);
    const p = chat.send({ reqId: 'rs', ...q('Conte') });
    await new Promise((r) => setTimeout(r, 200));
    const mid = chat.resume('rs');
    expect(mid.state).toBe('running');
    expect(mid.text.length).toBeGreaterThan(0);
    expect('um dois tres quatro'.startsWith(mid.text)).toBe(true);
    await p;
    expect(chat.resume('rs')).toMatchObject({ state: 'done', result: { text: 'um dois tres quatro' } });
    expect(chat.resume('nope')).toEqual({ state: 'unknown' });
  });
});

describe('the first question of a fresh install', () => {
  it('waits while the model downloads and loads, shows the percent, then answers', async () => {
    const s = await fakeLlama([{ pieces: ['Hello!'] }]);
    open.push(s);
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    const live = [];
    bus.onLive((type, data) => live.push({ type, data }));
    const chat = createChat({ bus, scheduler, ttc: () => false, timeouts: { pollMs: 20 } });
    bus.emit('brain.status', { state: 'downloading', backend: 'local', model: 'Qwen2.5 0.5B' });
    const p = chat.send({ reqId: 'fresh', ...q('Hi') });
    await new Promise((r) => setTimeout(r, 50));
    bus.live('brain.download.progress', { model: 'Qwen2.5 0.5B', received: 45, total: 100, bps: 1 });
    bus.emit('brain.status', { state: 'loading', backend: 'local', model: 'Qwen2.5 0.5B' });
    bus.live('brain.load.progress', { model: 'Qwen2.5 0.5B', pct: 40 });
    await new Promise((r) => setTimeout(r, 50));
    scheduler.addBrain(createOpenAIBrain({ url: `${s.url}/v1`, model: 'q', backend: 'llama-server', id: 'local' }));
    bus.emit('brain.status', { state: 'ready', backend: 'local', model: 'Qwen2.5 0.5B' });
    const r = await p;
    expect(r.text).toBe('Hello!');
    const st = frames(live, 'assist.status', 'fresh');
    expect(st).toContainEqual(expect.objectContaining({ state: 'downloading', pct: 45 }));
    expect(st).toContainEqual(expect.objectContaining({ state: 'loading', pct: 40 }));
  });

  it('fails at once with no_model when the model needs a yes or failed, with the brain status for the buttons', async () => {
    const bus = new EventBus();
    const chat = createChat({ bus, scheduler: new Scheduler(bus), ttc: () => false, timeouts: { pollMs: 20 } });
    bus.emit('brain.status', { state: 'needs_download', backend: 'local', model: 'Qwen2.5 0.5B', consent: true });
    await expect(chat.send(q('Oi'))).rejects.toMatchObject({ code: 'no_model', brain: { state: 'needs_download' } });
    bus.emit('brain.status', { state: 'error', backend: 'local', code: 'no_memory', detail: 'not enough RAM' });
    await expect(chat.send(q('Oi'))).rejects.toMatchObject({ code: 'no_model', brain: { state: 'error', code: 'no_memory' } });
    expect(chat.status()).toMatchObject({ ready: false, state: 'error', code: 'no_memory' });
  });

  it('a download that fails while the question waits ends the wait with no_model', async () => {
    const bus = new EventBus();
    const chat = createChat({ bus, scheduler: new Scheduler(bus), ttc: () => false, timeouts: { pollMs: 20 } });
    bus.emit('brain.status', { state: 'downloading', backend: 'local' });
    const p = chat.send({ reqId: 'df', ...q('Oi') }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 50));
    bus.emit('brain.status', { state: 'error', backend: 'local', code: 'no_network' });
    const err = await p;
    expect(err).toMatchObject({ code: 'no_model', brain: { code: 'no_network' } });
  });

  it('Stop while waiting for the model ends the wait at once', async () => {
    const bus = new EventBus();
    const chat = createChat({ bus, scheduler: new Scheduler(bus), ttc: () => false, timeouts: { pollMs: 20 } });
    bus.emit('brain.status', { state: 'loading', backend: 'local' });
    const p = chat.send({ reqId: 'sw', ...q('Oi') });
    await new Promise((r) => setTimeout(r, 30));
    expect(chat.stop('sw')).toBe(true);
    expect(await p).toMatchObject({ stopped: true });
  });
});
