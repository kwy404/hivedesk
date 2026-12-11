// The local vision runtime: llama-server (the pinned llama.cpp build) with the image projector (--mmproj)
// on 127.0.0.1 and a free port, started on the first question and stopped after idle minutes so its
// memory is free again. Questions go to its OpenAI compatible /v1/chat/completions with the images as
// data URIs, the answer streams back token by token. Nothing leaves the computer.
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort, relativeTo } from '../voice/whisper.js';

export class VisionError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/**
 * The llama-server arguments. Model files are passed relative to their folder (the working folder), so
 * a user folder with accents on Windows does not break the path.
 * @param {{ model: string, mmproj: string, port: number, ctx?: number, gpu?: boolean, threads?: number, imageMaxTokens?: number, cwd?: string }} o
 * @returns {string[]}
 */
export function buildServerArgs(o) {
  const cwd = o.cwd || path.dirname(o.model);
  const args = [
    '-m', relativeTo(cwd, o.model),
    '--mmproj', relativeTo(cwd, o.mmproj),
    '--host', '127.0.0.1',
    '--port', String(o.port),
    '-c', String(o.ctx || 8192),
    '-np', '1',
    '-ngl', o.gpu ? '99' : '0',
    '--jinja'
  ];
  if (!o.gpu) args.push('--no-mmproj-offload');
  if (o.threads) args.push('-t', String(o.threads));
  if (o.imageMaxTokens) args.push('--image-max-tokens', String(o.imageMaxTokens));
  return args;
}

/** Why llama-server could not start, in words. */
export function startError(code, tail, spawnErr, binary) {
  const last = String(tail || '').split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
  if (spawnErr?.code === 'ENOENT') return new VisionError('vision_missing', `The vision program is missing (${binary}); an antivirus may have quarantined it.`);
  if (spawnErr) return new VisionError('vision_blocked', `The system or an antivirus blocked the vision program from starting (${spawnErr.code || spawnErr.message}).`);
  if (/bind|address already in use|EADDRINUSE/i.test(last)) return new VisionError('vision_failed', `llama-server could not use its port: ${last}`, { portInUse: true });
  if (/failed to (load|read|open)|invalid model|bad magic|mmproj/i.test(last)) return new VisionError('vision_model', `llama-server could not read the vision model: ${last}`);
  if (/out of memory|failed to allocate|cudaMalloc/i.test(last)) return new VisionError('vision_memory', `Not enough memory for the vision model: ${last}`);
  return new VisionError('vision_failed', `llama-server stopped: ${last || `exit ${code}`}`);
}

/**
 * Reads an OpenAI style SSE stream ("data: {...}" lines, "data: [DONE]" at the end).
 * @param {ReadableStream<Uint8Array>} body
 * @param {(delta: string) => void} onDelta
 * @returns {Promise<string>} the whole text
 */
export async function readSse(body, onDelta) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  const line = (l) => {
    const s = l.trim();
    if (!s.startsWith('data:')) return false;
    const payload = s.slice(5).trim();
    if (payload === '[DONE]') return true;
    let j;
    try { j = JSON.parse(payload); } catch { return false; }
    if (j.error) throw new VisionError('vision_failed', `llama-server: ${j.error.message || JSON.stringify(j.error)}`);
    const d = j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.text ?? j.content ?? '';
    if (d) { text += d; onDelta(d); }
    return false;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line(l)) { try { await reader.cancel(); } catch { /* closed */ } return text; }
    }
  }
  if (buf) line(buf);
  return text;
}

export class VisionServer {
  /**
   * @param {{ binary: string, model: string, mmproj: string, gpu?: boolean, ctx?: number, imageMaxTokens?: number, threads?: number,
   *   idleMs?: number, loadTimeoutMs?: number, spawnImpl?: typeof spawn, fetchImpl?: typeof fetch, log?: (s: string) => void }} o
   */
  constructor(o) {
    this.o = { idleMs: 5 * 60_000, loadTimeoutMs: 180_000, threads: Math.max(1, Math.min(8, (os.cpus().length || 4) - 1)), ...o };
    this.child = null;
    this.port = 0;
    this.ready = null;
    this.idle = null;
    this.queue = Promise.resolve();
    this.busy = 0;
  }

  get running() { return !!this.child; }

  same(o) {
    return this.o.binary === o.binary && this.o.model === o.model && this.o.mmproj === o.mmproj && !!this.o.gpu === !!o.gpu && this.o.ctx === o.ctx;
  }

  async start() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      for (let attempt = 0; ; attempt++) {
        try { return await this._launch(); } catch (err) { if (!err.portInUse || attempt >= 2) throw err; }
      }
    })();
    try { await this.ready; } catch (err) { this.ready = null; throw err; }
    return this.ready;
  }

  async _launch() {
    this.port = await freePort();
    const cwd = path.dirname(this.o.model);
    const args = buildServerArgs({ ...this.o, port: this.port, cwd });
    this.o.log?.(`vision: starting llama-server on 127.0.0.1:${this.port}`);
    const child = (this.o.spawnImpl || spawn)(this.o.binary, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    let tail = '';
    let spawnErr = null;
    const onData = (c) => { tail = (tail + c).slice(-3000); };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    const exited = new Promise((resolve) => {
      child.on('exit', (code) => resolve(code));
      child.on('error', (err) => { spawnErr = err; resolve(-1); });
    });
    exited.then(() => { if (this.child === child) { this.child = null; this.ready = null; } });
    const f = this.o.fetchImpl || fetch;
    const deadline = Date.now() + this.o.loadTimeoutMs;
    while (Date.now() < deadline) {
      const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r(undefined), 250))]);
      if (code !== undefined) throw startError(code, tail, spawnErr, this.o.binary);
      try {
        // 503 while the model loads, 200 once it answers.
        const r = await f(`http://127.0.0.1:${this.port}/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) return;
      } catch { /* not up yet */ }
    }
    this.stop();
    throw new VisionError('vision_failed', 'the vision model did not load in time');
  }

  /**
   * One question, one at a time (a second one waits).
   * @param {{ messages: object[], schema?: object, maxTokens?: number, temperature?: number, signal?: AbortSignal, onToken?: (s: string) => void }} q
   * @returns {Promise<string>}
   */
  chat(q) {
    const run = async () => {
      clearTimeout(this.idle);
      this.busy++;
      try {
        await this.start();
        if (q.signal?.aborted) throw new VisionError('aborted', 'stopped');
        const body = {
          messages: q.messages,
          stream: true,
          max_tokens: q.maxTokens || 1024,
          temperature: q.temperature ?? 0.2,
          cache_prompt: true
        };
        if (q.schema) body.response_format = { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: q.schema } };
        const f = this.o.fetchImpl || fetch;
        let r;
        try {
          r = await f(`http://127.0.0.1:${this.port}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: q.signal });
        } catch (err) {
          if (q.signal?.aborted) throw new VisionError('aborted', 'stopped');
          throw new VisionError('vision_failed', `llama-server did not answer: ${err.message || err}`);
        }
        if (!r.ok) {
          const t = await r.text().catch(() => '');
          throw new VisionError('vision_failed', `llama-server answered ${r.status}: ${t.slice(0, 300)}`);
        }
        try {
          return await readSse(r.body, (d) => q.onToken?.(d));
        } catch (err) {
          if (q.signal?.aborted) throw new VisionError('aborted', 'stopped');
          throw err;
        }
      } finally {
        this.busy--;
        this._armIdle();
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  _armIdle() {
    clearTimeout(this.idle);
    if (this.busy > 0) return;
    this.idle = setTimeout(() => { this.o.log?.('vision: idle, stopping llama-server'); this.stop(); }, this.o.idleMs);
    this.idle.unref?.();
  }

  stop() {
    clearTimeout(this.idle);
    const c = this.child;
    this.child = null;
    this.ready = null;
    if (c) { try { c.kill(); } catch { /* gone */ } }
  }
}
