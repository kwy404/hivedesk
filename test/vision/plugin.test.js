import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';
import { registerVision } from '../../src/vision/plugin.js';
import { FrameStore, MAX_FRAME_BYTES, sniff, toDataUrl } from '../../src/vision/images.js';
import { PNG, JPEG } from './fake-llama.js';

/** A fake engine server: commands and routes in maps, a request from bytes, a response that records. */
function harness(o = {}) {
  const commands = new Map();
  const routes = new Map();
  const live = [];
  const asked = [];
  const vision = {
    detect: async () => ({}),
    status: () => ({ ready: true }),
    ensure: async () => {},
    select: () => ({}),
    cancelInstall: () => false,
    stop: () => {},
    ask: o.ask || (async (q) => { asked.push(q); q.onToken?.('Hel'); q.onToken?.('lo'); return { text: 'Hello' }; })
  };
  const server = { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  const bus = { live: (type, data) => live.push({ type, data }) };
  const reg = registerVision({ server, vision, bus, capture: o.capture, frames: o.frames });
  const run = (name, data, ctx) => commands.get(name)(data, null, ctx);
  const post = (body, headers = {}) => new Promise((resolve) => {
    const req = Readable.from(body.length ? [body] : []);
    req.headers = headers;
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    routes.get('POST /api/vision/frames')(req, res, new URL('http://x/api/vision/frames'));
  });
  return { commands, routes, live, asked, run, post, reg };
}

describe('vision plug-in', () => {
  it('registers the commands and the frames route', () => {
    const h = harness();
    expect([...h.commands.keys()]).toEqual(expect.arrayContaining(['vision.status', 'vision.install', 'vision.ask', 'vision.cancel', 'screen.capture']));
    expect(h.routes.has('POST /api/vision/frames')).toBe(true);
  });

  it('asks with a mode prompt, streams tokens as live frames and says when it is done', async () => {
    const h = harness();
    const r = await h.run('vision.ask', { askId: 'a1', images: [`data:image/png;base64,${PNG.toString('base64')}`], question: 'What does this mean?', mode: 'explain_error', lang: 'es' });
    expect(r).toEqual({ askId: 'a1', text: 'Hello', mode: 'explain_error' });
    expect(h.live.filter((f) => f.type === 'vision.token').map((f) => f.data)).toEqual([{ askId: 'a1', text: 'Hel' }, { askId: 'a1', text: 'lo' }]);
    expect(h.live.at(-1)).toEqual({ type: 'vision.done', data: { askId: 'a1' } });
    expect(h.asked[0].system).toMatch(/Spanish/);
    expect(h.asked[0].system).toMatch(/numbered steps/);
    expect(h.asked[0].prompt).toMatch(/What does this mean\?/);
  });

  it('runs the content check on the question and returns the refusal', async () => {
    const h = harness();
    const r = await h.run('vision.ask', { images: [`data:image/png;base64,${PNG.toString('base64')}`], question: 'sex with a child' });
    expect(r).toMatchObject({ refused: true, rule: 'minors', key: 'policy.refusal.minors' });
    expect(h.asked).toHaveLength(0);
  });

  it('refuses a Code together guest and a peer', async () => {
    const h = harness();
    await expect(h.run('screen.capture', { as: 'guest1' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(h.run('vision.ask', { images: [] }, { origin: { kind: 'peer', peerId: 'p' } })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('needs at least one picture', async () => {
    const h = harness();
    await expect(h.run('vision.ask', { question: 'hi' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('cancels a running answer', async () => {
    let started;
    const h = harness({ ask: (q) => new Promise((resolve, reject) => { started(); q.signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'aborted' }))); }) });
    const go = new Promise((r) => { started = r; });
    const p = h.run('vision.ask', { askId: 'z', images: [`data:image/png;base64,${PNG.toString('base64')}`] });
    await go;
    expect(await h.run('vision.cancel', { askId: 'z' })).toEqual({ cancelled: true });
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(h.live.at(-1)).toEqual({ type: 'vision.done', data: { askId: 'z', error: 'aborted' } });
  });

  it('screen.capture returns a PNG data URL and keeps a frame id for follow-up questions', async () => {
    let opts = null;
    const h = harness({ capture: async (o) => { opts = o; return { png: PNG, width: 1, height: 1, scale: 1.5, display: { x: 0, y: 0, w: 1, h: 1 } }; } });
    const r = await h.run('screen.capture', { display: 1, region: { x: 10, y: 20, w: 300, h: 200 } });
    expect(opts).toEqual({ display: 1, region: { x: 10, y: 20, w: 300, h: 200 } });
    expect(r.dataUrl).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    expect(r.scale).toBe(1.5);
    expect(r.frameId).toMatch(/^f_/);
    await h.run('vision.ask', { frames: [r.frameId], question: 'and this?' });
    expect(h.asked[0].images[0]).toBe(r.dataUrl);
  });

  it('screen.capture says plainly when capture is not possible', async () => {
    const h = harness({ capture: async () => { throw Object.assign(new Error('no screenshot tool found'), { code: 'no_capture' }); } });
    await expect(h.run('screen.capture', {})).rejects.toMatchObject({ code: 'no_capture' });
  });
});

describe('POST /api/vision/frames', () => {
  it('stores a JPEG frame and the ask uses it', async () => {
    const h = harness();
    const r = await h.post(JPEG, { 'content-type': 'image/jpeg' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ bytes: JPEG.length, type: 'image/jpeg' });
    await h.run('vision.ask', { frames: [r.body.id], question: 'summarize', mode: 'summarize_lesson', transcript: 'hello class' });
    expect(h.asked[0].images[0]).toMatch(/^data:image\/jpeg;base64,/);
    expect(h.asked[0].prompt).toMatch(/hello class/);
  });

  it('refuses a frame over the size limit (by header and by body) with 413', async () => {
    const h = harness();
    const big = Buffer.concat([JPEG, Buffer.alloc(MAX_FRAME_BYTES)]);
    expect((await h.post(big, { 'content-length': String(big.length) })).status).toBe(413);
    const r = await h.post(big, {});
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('too_large');
  });

  it('refuses something that is not a picture with 415 and an empty body with 400', async () => {
    const h = harness();
    expect((await h.post(Buffer.from('GIF89a not supported here'), {})).status).toBe(415);
    expect((await h.post(Buffer.alloc(0), {})).status).toBe(400);
  });

  it('an unknown frame id is not found', async () => {
    const h = harness();
    await expect(h.run('vision.ask', { frames: ['f_nope'] })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('FrameStore', () => {
  it('caps the count and the bytes, dropping the oldest, and expires old frames', () => {
    let now = 0;
    const s = new FrameStore({ maxFrames: 3, maxBytes: JPEG.length * 10, ttlMs: 1000, now: () => now });
    const ids = [1, 2, 3, 4].map(() => s.put(JPEG).id);
    expect(s.frames.size).toBe(3);
    expect(s.get(ids[0])).toBeNull();
    expect(s.get(ids[3])).toBeTruthy();
    now = 5000;
    expect(s.get(ids[3])).toBeNull();
    expect(s.bytes).toBe(0);
  });

  it('knows png, jpeg and webp and rejects the rest', () => {
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(JPEG)).toBe('image/jpeg');
    expect(sniff(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
    expect(sniff(Buffer.from('hello there friend'))).toBeNull();
    expect(toDataUrl(PNG)).toMatch(/^data:image\/png;base64,/);
  });
});
