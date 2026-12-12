// The llama-server runtime: the official llama.cpp server (the pinned build in src/brain/pool/release.js,
// downloaded with consent and SHA-256) for what the in-process runtime cannot do: Mixture-of-Experts experts
// kept in RAM with attention on the GPU (--n-cpu-moe), a quantized KV cache that is stable, n-gram or draft
// model speculative decoding, and layers split across the user's own machines over RPC. It listens on
// 127.0.0.1 only and is used through the OpenAI compatible brain.
import { spawn } from 'node:child_process';
import { createOpenAIBrain } from './http.js';
import { freePort } from './pool/lender.js';
import { streamClock } from './local.js';

const KV = new Set(['f16', 'q8_0', 'q4_0', 'q4_1', 'q5_0', 'q5_1', 'iq4_nl']);

/**
 * Arguments for llama-server from a tuned configuration (flag names checked against the b11716 README).
 * @param {{ model: string, port: number, ctx?: number, ngl?: number|'all'|'auto', nCpuMoe?: number, kv?: string, flash?: boolean|'auto',
 *   threads?: number, mmap?: boolean, draft?: string|null, draftMax?: number, ngram?: boolean, rpc?: string[], split?: number[], slots?: number, cacheReuse?: number }} c
 */
export function llamaServerArgs(c) {
  const args = ['-m', c.model, '--host', '127.0.0.1', '--port', String(c.port), '-c', String(c.ctx || 8192), '-np', String(Math.max(1, c.slots || 1))];
  if (c.ngl === 'all' || c.ngl === 'auto') args.push('-ngl', c.ngl);
  else if (Number.isInteger(c.ngl) && c.ngl >= 0) args.push('-ngl', String(c.ngl));
  if (Number.isInteger(c.nCpuMoe) && c.nCpuMoe > 0) args.push('-ncmoe', String(c.nCpuMoe));
  const quantKv = !!c.kv && c.kv !== 'f16' && KV.has(c.kv);
  if (quantKv) args.push('-ctk', c.kv, '-ctv', c.kv);
  // A quantized V cache needs flash attention.
  const flash = quantKv ? 'on' : c.flash === false ? 'off' : c.flash === true ? 'on' : 'auto';
  args.push('-fa', flash);
  if (c.threads > 0) args.push('-t', String(c.threads));
  args.push('-lm', c.mmap === false ? 'none' : 'mmap');
  if (c.draft) {
    args.push('-md', c.draft, '--draft-max', String(c.draftMax || 16), '--draft-min', '1');
  } else if (c.ngram) {
    // Drafting from n-grams already in the conversation: no second model, helps code and edits most.
    args.push('--spec-type', 'ngram-simple');
  }
  if (Array.isArray(c.rpc) && c.rpc.length) {
    args.push('--rpc', c.rpc.join(','));
    if (Array.isArray(c.split) && c.split.length === c.rpc.length + 1) args.push('-ts', c.split.map((x) => Math.max(0, Math.round(x * 100) / 100)).join(','));
  }
  // Reuse the cached prefix of a conversation even when a middle part moved (KV shifting).
  args.push('--cache-reuse', String(c.cacheReuse ?? 256));
  return args;
}

/**
 * Starts llama-server and waits for /health. Returns the brain and a stop function.
 * @param {{ bin: string, model: string, name?: string, config?: any, id?: string, spawnImpl?: typeof spawn, fetchImpl?: typeof fetch,
 *   loadTimeoutMs?: number, port?: number, onLine?: (s: string) => void, pollMs?: number }} o
 */
export async function startLlamaServer(o) {
  const port = o.port || await freePort();
  const args = llamaServerArgs({ ...(o.config || {}), model: o.model, port });
  const proc = (o.spawnImpl || spawn)(o.bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let tail = '';
  let exited = false;
  proc.stderr?.on('data', (c) => { tail = (tail + c).slice(-4000); o.onLine?.(String(c)); });
  const exit = new Promise((resolve) => proc.on('exit', (code) => { exited = true; resolve(code); }));
  const f = o.fetchImpl || fetch;
  const until = Date.now() + (o.loadTimeoutMs ?? 20 * 60_000);
  let ready = false;
  while (!ready && !exited && Date.now() < until) {
    const r = await Promise.race([f(`http://127.0.0.1:${port}/health`).then((x) => x.ok).catch(() => false), exit.then(() => 'exit')]);
    if (r === true) ready = true;
    else if (r !== 'exit') await new Promise((res) => setTimeout(res, o.pollMs ?? 500));
  }
  const stop = () => { if (!exited) { try { proc.kill(); } catch { /* gone */ } } };
  if (!ready) {
    stop();
    const oom = /out of memory|failed to allocate|cudaMalloc|ErrorOutOfDeviceMemory/i.test(tail);
    throw Object.assign(new Error(`${exited ? 'llama-server stopped' : 'llama-server did not load in time'}: ${tail.slice(-300)}`), { code: oom ? 'no_memory' : 'load', args });
  }
  const name = o.name || o.model.split(/[\\/]/).pop();
  const inner = createOpenAIBrain({ url: `http://127.0.0.1:${port}/v1`, model: name, id: o.id || 'local-server', backend: 'llama-server', fetchImpl: o.fetchImpl, slots: Math.max(1, (o.config || {}).slots || 1) });
  // Time to first token and tokens per second, the same numbers the in-process runtime gives.
  const brain = {
    ...inner,
    id: o.id || 'local-server',
    kind: 'local',
    label: name,
    info: () => ({ backend: 'llama-server', model: name, port, config: o.config || {}, args }),
    async chat(messages, options = {}) {
      const clock = streamClock(Date.now());
      let pieces = 0;
      const r = await inner.chat(messages, { ...options, onToken: (t) => { clock.tick(); pieces++; options.onToken?.(t); } });
      return { ...r, ...clock.stats(r.completionTokens || pieces) };
    },
    async close() { try { await inner.close?.(); } catch { /* ignore */ } stop(); }
  };
  return { brain, stop, port, args, exited: exit };
}

/**
 * One timed answer straight from llama-server's /completion, whose timings are exact (prompt and generation
 * measured by the server itself). Used by the auto-tuner.
 * @param {number} port
 * @param {{ fetchImpl?: typeof fetch, prompt?: string, tokens?: number, signal?: AbortSignal }} [o]
 * @returns {Promise<{ tps: number, ttftMs: number, promptTps: number }>}
 */
export async function benchServer(port, o = {}) {
  const f = o.fetchImpl || fetch;
  const prompt = o.prompt || 'Write a short paragraph that explains how a bicycle gear works, in plain words.';
  const res = await f(`http://127.0.0.1:${port}/completion`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: o.signal,
    body: JSON.stringify({ prompt, n_predict: o.tokens || 96, temperature: 0, cache_prompt: false })
  });
  if (!res.ok) throw new Error(`llama-server bench: HTTP ${res.status}`);
  const j = await res.json();
  const t = j.timings || {};
  return { tps: Number(t.predicted_per_second) || 0, ttftMs: Math.round(Number(t.prompt_ms) || 0), promptTps: Number(t.prompt_per_second) || 0 };
}
