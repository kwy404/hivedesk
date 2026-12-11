import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVision, parseJson, visionDir } from '../../src/vision/index.js';
import { VisionServer, readSse } from '../../src/vision/server.js';
import { visionModelById } from '../../src/vision/catalog.js';
import { fakeLlama, PNG } from './fake-llama.js';

const WEAK = async () => ({ os: 'linux', arch: 'x64', ramBytes: 4e9, cpus: 2, gpu: null });
const cleanup = [];
afterEach(() => { while (cleanup.length) cleanup.pop()(); });

function tmpHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-vision-'));
  cleanup.push(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

/** Sparse files of the right size stand in for the model (no disk used), a plain file for llama-server. */
function installFake(home, id = 'smolvlm2-2b') {
  const dir = visionDir(home);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of visionModelById(id).files) { const p = path.join(dir, f.file); fs.writeFileSync(p, ''); fs.truncateSync(p, f.bytes); }
  const bin = path.join(home, 'llama-server');
  fs.writeFileSync(bin, '');
  return { HIVEDESK_LLAMA_SERVER: bin };
}

const live = () => { const frames = []; return { frames, bus: { live: (type, data) => frames.push({ type, data }) } }; };

describe('createVision', () => {
  it('says what it needs before anything is installed, and refuses to download without a yes', async () => {
    const home = tmpHome();
    const v = createVision({ home, hardware: WEAK, env: {} });
    await v.detect();
    const s = v.status();
    expect(s.ready).toBe(false);
    expect(s.model.id).toBe('smolvlm2-2b');
    expect(s.slow).toBe(true);
    expect(s.weak).toBe(true);
    expect(s.image.maxSide).toBe(768);
    expect(s.download.bytes).toBe(s.model.bytes + s.runtime.bytes);
    expect(s.download.size).toMatch(/GB/);
    await expect(v.ensure({})).rejects.toMatchObject({ code: 'needs_consent', info: { model: 'smolvlm2-2b' } });
    let seen = null;
    await expect(v.ensure({ consent: (info) => { seen = info; return false; } })).rejects.toMatchObject({ code: 'needs_consent' });
    expect(seen.bytes).toBe(s.download.bytes);
    await expect(v.ask({ images: [PNG], prompt: 'x' })).rejects.toMatchObject({ code: 'needs_download' });
  });

  it('installs the runtime and both model files after the yes, with progress', async () => {
    const home = tmpHome();
    const calls = [];
    const { bus, frames } = live();
    const v = createVision({
      home, bus, hardware: WEAK, env: {},
      installBuildImpl: async (h, key, o) => { calls.push(['build', key, o.consented]); o.onProgress({ received: 10, bps: 1 }); },
      downloadImpl: async (m, o) => { calls.push(['model', m.files.map((f) => f.file), o.dir]); o.onProgress({ received: 5, bps: 1 }); }
    });
    const progress = [];
    await v.ensure({ consent: true, onProgress: (p) => progress.push(p) });
    expect(calls[0]).toEqual(['build', 'linux-x64', true]);
    expect(calls[1][1]).toEqual(['SmolVLM2-2.2B-Instruct-Q4_K_M.gguf', 'mmproj-SmolVLM2-2.2B-Instruct-Q8_0.gguf']);
    expect(calls[1][2]).toBe(visionDir(home));
    expect(progress.map((p) => p.phase)).toEqual(['runtime', 'model']);
    expect(progress[1].received).toBeGreaterThan(progress[0].received);
    expect(frames.at(-1)).toMatchObject({ type: 'vision.download', data: { done: true } });
    const consent = JSON.parse(fs.readFileSync(path.join(home, 'models', 'consent.json'), 'utf8'));
    expect(Object.keys(consent.accepted)).toEqual(expect.arrayContaining(['vision:smolvlm2-2b']));
  });

  it('asks with the images as data URIs and streams the tokens', async () => {
    const home = tmpHome();
    const env = installFake(home);
    const fake = fakeLlama();
    cleanup.push(fake.close);
    const v = createVision({ home, hardware: WEAK, env, spawnImpl: fake.spawnImpl });
    cleanup.push(() => v.close());
    expect(v.status()).toBeTruthy();
    await v.detect();
    expect(v.status().ready).toBe(true);
    const tokens = [];
    const r = await v.ask({ images: [PNG, `data:image/png;base64,${PNG.toString('base64')}`], prompt: 'What is this?', system: 'Be brief.', onToken: (t) => tokens.push(t) });
    expect(r.text).toBe('The error means the file is missing.');
    expect(tokens.length).toBeGreaterThan(2);
    expect(tokens.join('')).toBe(r.text);
    const req = fake.state.requests[0];
    expect(req.stream).toBe(true);
    expect(req.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
    const parts = req.messages[1].content;
    expect(parts.filter((p) => p.type === 'image_url')).toHaveLength(2);
    expect(parts[0].image_url.url).toMatch(/^data:image\/png;base64,/);
    expect(parts.at(-1)).toEqual({ type: 'text', text: 'What is this?' });
    const sp = fake.state.spawns[0];
    expect(sp.args).toContain('--mmproj');
    expect(sp.args[sp.args.indexOf('--image-max-tokens') + 1]).toBe('256');
    expect(sp.opts.cwd).toBe(visionDir(home));
    expect(fake.state.healthChecks).toBeGreaterThanOrEqual(2);
  });

  it('sends a JSON schema and returns the parsed answer', async () => {
    const home = tmpHome();
    const env = installFake(home);
    const fake = fakeLlama();
    cleanup.push(fake.close);
    const v = createVision({ home, hardware: WEAK, env, spawnImpl: fake.spawnImpl });
    cleanup.push(() => v.close());
    const schema = { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, say: { type: 'string' } }, required: ['x', 'y', 'say'] };
    const r = await v.ask({ images: [PNG], prompt: 'Where is Save?', schema });
    expect(r.json).toEqual({ x: 120, y: 640, say: 'Click Save' });
    expect(fake.state.requests[0].response_format).toEqual({ type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } });
  });

  it('rejects something that is not a picture', async () => {
    const home = tmpHome();
    const env = installFake(home);
    const v = createVision({ home, hardware: WEAK, env });
    await expect(v.ask({ images: ['data:text/plain;base64,aGk='], prompt: 'x' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(v.ask({ images: [Buffer.from('hello world, not an image')], prompt: 'x' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('parses JSON in a code fence or with words around it', () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('Here: {"a":2} done')).toEqual({ a: 2 });
    expect(parseJson('nothing')).toBeUndefined();
  });
});

describe('VisionServer', () => {
  it('stops llama-server after the idle time and starts it again on the next question', async () => {
    const fake = fakeLlama({ loadingChecks: 0 });
    cleanup.push(fake.close);
    const s = new VisionServer({ binary: 'llama-server', model: path.join(os.tmpdir(), 'm.gguf'), mmproj: path.join(os.tmpdir(), 'p.gguf'), idleMs: 150, spawnImpl: fake.spawnImpl });
    cleanup.push(() => s.stop());
    const msg = [{ role: 'user', content: 'hi' }];
    await s.chat({ messages: msg });
    expect(s.running).toBe(true);
    await new Promise((r) => setTimeout(r, 400));
    expect(s.running).toBe(false);
    expect(fake.state.kills).toBe(1);
    await s.chat({ messages: msg });
    expect(fake.state.spawns).toHaveLength(2);
    expect(s.running).toBe(true);
  });

  it('a cancelled question stops with code aborted', async () => {
    const fake = fakeLlama({ loadingChecks: 0, chunkDelayMs: 30, reply: () => 'x'.repeat(300) });
    cleanup.push(fake.close);
    const s = new VisionServer({ binary: 'llama-server', model: '/tmp/m.gguf', mmproj: '/tmp/p.gguf', spawnImpl: fake.spawnImpl });
    cleanup.push(() => s.stop());
    const ctrl = new AbortController();
    let n = 0;
    const p = s.chat({ messages: [{ role: 'user', content: 'hi' }], signal: ctrl.signal, onToken: () => { if (++n === 2) ctrl.abort(); } });
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
  });

  it('explains a llama-server that exits while loading', async () => {
    const { EventEmitter } = await import('node:events');
    const spawnImpl = () => {
      const c = new EventEmitter();
      c.stdout = new EventEmitter();
      c.stderr = new EventEmitter();
      c.kill = () => {};
      setTimeout(() => { c.stderr.emit('data', 'clip_model_load: failed to load mmproj\n'); c.emit('exit', 1); }, 20);
      return c;
    };
    const s = new VisionServer({ binary: 'llama-server', model: '/tmp/m.gguf', mmproj: '/tmp/p.gguf', spawnImpl });
    await expect(s.start()).rejects.toMatchObject({ code: 'vision_model' });
  });

  it('reads an SSE stream split anywhere and reports a server error', async () => {
    const enc = new TextEncoder();
    const body = (chunks) => new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(enc.encode(x)); c.close(); } });
    const got = [];
    const text = await readSse(body(['data: {"choices":[{"delta":{"content":"He"}}]}\n', '\ndata: {"choi', 'ces":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n']), (d) => got.push(d));
    expect(text).toBe('Hello');
    expect(got).toEqual(['He', 'llo']);
    await expect(readSse(body(['data: {"error":{"message":"image too big"}}\n\n']), () => {})).rejects.toMatchObject({ code: 'vision_failed' });
  });
});
