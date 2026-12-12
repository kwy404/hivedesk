// Ghost text in the editor: fill in the middle with a small coder model (Qwen2.5-Coder 0.5B to 3B know the
// FIM tokens) through llama-server's /infill endpoint. The server starts on the first request (only when the
// llama.cpp build and a small coder model are already on this PC: nothing is downloaded here), keeps the
// file's prefix cached between keystrokes (cache_prompt) and stops after some minutes without use.
import path from 'node:path';
import { listModelFiles, modelsDir } from '../brain/models.js';
import { resolvePick } from '../brain/catalog/index.js';

/** Small coder models that have FIM tokens, fastest first. */
export const FIM_MODELS = Object.freeze(['qwen2.5-coder-0.5b', 'qwen2.5-coder-1.5b', 'qwen2.5-coder-3b']);
const IDLE_MS = 8 * 60_000;

/** The installed catalog picks of this PC, with their file. */
export function installedPicks(home, extraDirs = []) {
  const out = [];
  for (const f of listModelFiles([modelsDir(home), ...extraDirs])) {
    const p = resolvePick(f.file);
    if (p && p.file === f.file) out.push({ ...p, path: f.path, bytes: f.bytes });
  }
  return out;
}

/** The FIM model to use, or null. */
export function fimModel(picks) {
  for (const id of FIM_MODELS) {
    const p = (picks || []).find((x) => x.modelId === id || String(x.id).startsWith(`${id}:`));
    if (p) return p;
  }
  return null;
}

/**
 * Cleans a completion: stops at the point where it starts repeating the text after the cursor, keeps at most
 * maxLines lines.
 * @param {string} text
 * @param {string} suffix
 * @param {{ maxLines?: number }} [o]
 */
export function trimCompletion(text, suffix, o = {}) {
  let t = String(text || '').replace(/\r/g, '');
  const after = String(suffix || '').split('\n').map((l) => l.trim()).filter(Boolean);
  // the first telling line after the cursor: the completion stops where it starts writing it again
  const next = after.slice(0, 3).find((l) => l.length >= 4);
  if (next) {
    const i = t.indexOf(next);
    if (i >= 0) t = t.slice(0, i).replace(/\s+$/, '');
  }
  // and a closing line that is already there right after the cursor is not written twice
  const tl = t.split('\n');
  if (after[0] && tl.length > 1 && tl[tl.length - 1].trim() === after[0]) t = tl.slice(0, -1).join('\n');
  const lines = t.split('\n');
  const max = o.maxLines ?? 8;
  if (lines.length > max) t = lines.slice(0, max).join('\n');
  return t.replace(/[ \t]+$/, '');
}

/**
 * @param {{ home: string, bin?: () => string | null, start?: Function, fetchImpl?: typeof fetch, now?: () => number, picks?: () => any[], idleMs?: number }} o
 */
export function createFim(o) {
  const f = o.fetchImpl || fetch;
  const now = o.now || Date.now;
  let server = null;
  let starting = null;
  let lastUse = 0;
  let timer = null;
  const stats = { requests: 0, accepted: 0, lastMs: 0 };

  const picks = () => (o.picks ? o.picks() : installedPicks(o.home));

  function status() {
    const model = fimModel(picks());
    const bin = o.bin ? o.bin() : null;
    const reason = !model ? 'no_coder' : !bin && !server ? 'no_server' : null;
    return { available: !reason, reason, model: model ? model.id : null, running: !!server, port: server?.port || null, ...stats };
  }

  async function ensure() {
    if (server) return server;
    if (starting) return starting;
    const model = fimModel(picks());
    const bin = o.bin ? o.bin() : null;
    if (!model) throw Object.assign(new Error('no small coder model is installed (Qwen2.5-Coder 0.5B, 1.5B or 3B)'), { code: 'no_coder' });
    if (!bin) throw Object.assign(new Error('the llama.cpp server is not installed'), { code: 'no_server' });
    const start = o.start || (await import('../brain/runtime-server.js')).startLlamaServer;
    starting = start({ bin, model: model.path, name: path.basename(model.path), id: 'fim', config: { ctx: 4096, slots: 1, cacheReuse: 256 }, loadTimeoutMs: 120_000 })
      .then((s) => { server = s; return s; })
      .finally(() => { starting = null; });
    return starting;
  }

  function idleCheck() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (server && now() - lastUse >= (o.idleMs ?? IDLE_MS)) stop(); else if (server) idleCheck(); }, o.idleMs ?? IDLE_MS);
    timer.unref?.();
  }

  /**
   * One completion at the cursor.
   * @param {{ prefix: string, suffix: string, maxTokens?: number, signal?: AbortSignal }} req
   * @returns {Promise<{ text: string, ms: number, tokens: number }>}
   */
  async function complete(req) {
    const s = await ensure();
    lastUse = now();
    idleCheck();
    const started = now();
    // the last 6000 and the next 2000 characters are plenty of context and keep the request quick
    const prefix = String(req.prefix || '').slice(-6000);
    const suffix = String(req.suffix || '').slice(0, 2000);
    const res = await f(`http://127.0.0.1:${s.port}/infill`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: req.signal,
      body: JSON.stringify({ input_prefix: prefix, input_suffix: suffix, n_predict: Math.min(128, req.maxTokens || 64), temperature: 0, top_k: 20, cache_prompt: true, stop: ['\n\n\n'] })
    });
    if (!res.ok) throw Object.assign(new Error(`infill: HTTP ${res.status}`), { code: 'fim_failed' });
    const j = await res.json();
    stats.requests++;
    stats.lastMs = now() - started;
    return { text: trimCompletion(j.content || '', suffix), ms: stats.lastMs, tokens: Number(j.tokens_predicted) || 0 };
  }

  function stop() {
    clearTimeout(timer);
    try { server?.stop?.(); } catch { /* gone */ }
    server = null;
  }

  return { status, complete, stop, accepted() { stats.accepted++; }, ensure };
}
