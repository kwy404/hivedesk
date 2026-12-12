// The auto-tuner: on the first run of a model it tries a few configurations around the planner's guess
// (GPU layers, experts kept in RAM, KV cache type, flash attention, threads, draft model), measures tokens per
// second with a short fixed prompt, and saves the fastest one that loaded. Later loads of the same file on
// the same machine use the saved configuration; a hardware change makes it run again.
import fs from 'node:fs';
import path from 'node:path';

/** A key that changes when the hardware that matters for speed changes. */
export function hardwareKey(hw = {}) {
  const ram = Math.round((hw.ramBytes || 0) / 1e9);
  return [hw.os || '', hw.gpu?.name || 'no-gpu', Math.round((hw.gpu?.vramBytes || 0) / 1e9), hw.cpu?.model || hw.cpuModel || '', ram].join('|');
}

/** A key for a model file: its name and size (a different download of the same name is tuned again). */
export function fileKey(file, bytes) {
  return `${path.basename(String(file || ''))}:${bytes || 0}`;
}

const uniq = (list) => {
  const seen = new Set();
  return list.filter((c) => { const k = JSON.stringify(c); if (seen.has(k)) return false; seen.add(k); return true; });
};

/**
 * Configurations to try, the planner's guess first. Small on purpose: each try loads the model.
 * @param {{ config: any, moe: boolean, where: string }} plan from planModel
 * @param {{ layers?: number, threads?: number, cores?: number, draft?: string|null, max?: number }} [o]
 */
export function candidates(plan, o = {}) {
  const base = { ...plan.config };
  const layers = o.layers || 32;
  const out = [base];
  const clampL = (n) => Math.max(0, Math.min(layers, n));
  if (plan.where === 'moe_split') {
    const n = base.nCpuMoe || 0;
    for (const d of [-4, 4, -8]) out.push({ ...base, nCpuMoe: clampL(n + d) });
    out.push({ ...base, nCpuMoe: layers });
  } else if (plan.where === 'partial' && typeof base.ngl === 'number') {
    for (const d of [-2, 2, -4]) out.push({ ...base, ngl: clampL(base.ngl + d) });
  } else if (plan.where === 'cpu') {
    const cores = o.cores || base.threads || 4;
    const threads = o.threads || cores;
    if (threads > cores) out.push({ ...base, threads });
    if (cores > 2) out.push({ ...base, threads: cores - 1 });
  }
  if (base.kv === 'f16') out.push({ ...base, kv: 'q8_0' });
  else out.push({ ...base, kv: 'f16' });
  out.push({ ...base, flash: false });
  if (o.draft) out.push({ ...base, draft: o.draft });
  return uniq(out).slice(0, o.max || 8);
}

/**
 * Runs the trials. `bench(config)` loads with that configuration, writes a fixed short answer and returns
 * { tps, ttftMs } or throws (out of memory, refused option): a failed try is recorded and skipped.
 * @param {{ candidates: any[], bench: (c: any, i: number) => Promise<{ tps: number, ttftMs?: number }>, budgetMs?: number,
 *   onProgress?: (p: { i: number, n: number, config: any, result?: any, error?: string }) => void, signal?: AbortSignal, now?: () => number }} o
 * @returns {Promise<{ best: any|null, tps: number, ttftMs: number|null, tried: any[] }>}
 */
export async function autoTune(o) {
  const now = o.now || Date.now;
  const start = now();
  const tried = [];
  let best = null;
  let slowest = 0;
  for (let i = 0; i < o.candidates.length; i++) {
    if (o.signal?.aborted) break;
    // The first try always runs; the others only when one more try (as long as the slowest so far) still fits
    // in the time budget, so the whole run stays near the budget instead of passing it by a whole load.
    const spent = now() - start;
    if (i > 0 && o.budgetMs && (spent > o.budgetMs || spent + slowest > o.budgetMs)) break;
    const config = o.candidates[i];
    o.onProgress?.({ i, n: o.candidates.length, config });
    const t0 = now();
    try {
      const r = await o.bench(config, i);
      slowest = Math.max(slowest, now() - t0);
      const row = { config, tps: Math.round((r.tps || 0) * 10) / 10, ttftMs: r.ttftMs ?? null };
      tried.push(row);
      if (row.tps > 0 && (!best || row.tps > best.tps * 1.03)) best = row;
      o.onProgress?.({ i, n: o.candidates.length, config, result: row });
    } catch (err) {
      slowest = Math.max(slowest, now() - t0);
      if (o.signal?.aborted) break;
      tried.push({ config, error: String(err?.message || err).slice(0, 200) });
      o.onProgress?.({ i, n: o.candidates.length, config, error: String(err?.message || err) });
    }
  }
  return { best: best?.config || null, tps: best?.tps || 0, ttftMs: best?.ttftMs ?? null, tried, cancelled: !!o.signal?.aborted };
}

/** The saved results: <home>/tune/results.json. */
export function tuneStore(home) {
  const file = home ? path.join(home, 'tune', 'results.json') : null;
  const read = () => {
    if (!file) return {};
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; }
  };
  return {
    file,
    all: read,
    /** The saved best for this file on this hardware, or null. */
    get(key, hw) {
      const r = read()[key];
      return r && r.hw === hardwareKey(hw) ? r : null;
    },
    set(key, hw, result) {
      if (!file) return null;
      const d = read();
      d[key] = {
        hw: hardwareKey(hw), at: new Date().toISOString(), best: result.best, tps: result.tps, ttftMs: result.ttftMs, tried: (result.tried || []).slice(0, 12),
        ...(result.baseTps != null ? { baseTps: result.baseTps } : {}), ...(result.name ? { name: result.name } : {}), ...(result.disk ? { disk: result.disk } : {}),
        ...(result.plannedTps != null ? { plannedTps: result.plannedTps } : {}), ...(result.bytes ? { bytes: result.bytes } : {})
      };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(d, null, 1));
      fs.renameSync(tmp, file);
      return d[key];
    },
    remove(key) {
      if (!file) return false;
      const d = read();
      if (!(key in d)) return false;
      delete d[key];
      fs.writeFileSync(file, JSON.stringify(d, null, 1));
      return true;
    },
    /** Measured tokens per second by file name, for the speed shown before a download (same hardware only). */
    measured(hw) {
      const k = hardwareKey(hw);
      const out = {};
      for (const [key, r] of Object.entries(read())) if (r.hw === k && r.tps > 0) out[key.replace(/:\d+$/, '')] = r.tps;
      return out;
    }
  };
}

/**
 * Options for the in-process runtime (src/brain/local.js) from a tuned configuration.
 * @param {any} c
 */
export function localOptions(c) {
  if (!c) return {};
  const out = {};
  if (typeof c.ngl === 'number') out.gpuLayers = c.ngl;
  else if (c.ngl === 'all') out.gpuLayers = 'max';
  if (c.kv && c.kv !== 'f16') out.kvCacheType = c.kv;
  if (c.flash === false) out.flashAttention = false;
  if (c.draft) out.draftModelPath = c.draft;
  if (Number.isInteger(c.threads) && c.threads > 0) out.threads = c.threads;
  if (typeof c.mmap === 'boolean') out.mmap = c.mmap;
  if (c.gpu === false) out.gpu = false;
  return out;
}

/**
 * Configurations to try with the in-process runtime, after the first (default) load measured `base`:
 * the GPU against the CPU (a weak or virtual GPU can be slower than the CPU), GPU layers around the fitted
 * count, threads, a quantized KV cache, flash attention off, and weights read into RAM instead of mapped.
 * Each entry is a change from the default; the most telling first, because the time budget cuts the tail.
 * @param {{ gpu: boolean, unified?: boolean, gpuLayers?: number, totalLayers?: number, threads?: number|null, flash?: any, kvCacheType?: string, mmap?: boolean }} base  info() of the default load
 * @param {{ cores?: number, logical?: number, fileBytes?: number, freeRam?: number, max?: number }} [o]
 * @returns {any[]} configurations, the first one {} (the default)
 */
export function localCandidates(base, o = {}) {
  const out = [{}];
  const fits = (share) => !o.fileBytes || !o.freeRam || o.fileBytes < o.freeRam * share;
  if (base.gpu) {
    const total = base.totalLayers || 0;
    const got = Number.isInteger(base.gpuLayers) ? base.gpuLayers : total;
    if (total && got < total) for (const d of [-2, 2, -4]) { const n = Math.max(0, Math.min(total, got + d)); if (n !== got) out.push({ ngl: n }); }
    // A small model on the CPU: often as fast on an integrated or virtual GPU, and it leaves the GPU free.
    if (fits(0.6)) out.push({ gpu: false });
  }
  const t = base.threads || o.cores || 0;
  if (t > 2) out.push({ threads: t - 1 });
  if (o.logical && t && o.logical > t) out.push({ threads: o.logical });
  if (o.cores && t && o.cores !== t && o.cores > 0) out.push({ threads: o.cores });
  if ((base.kvCacheType || 'f16') === 'f16') out.push({ kv: 'q8_0' });
  if (base.flash) out.push({ flash: false });
  if (!base.gpu || base.unified) { if (base.mmap !== false && fits(0.5)) out.push({ mmap: false }); }
  return uniq(out).slice(0, o.max || 8);
}

/** Tokens to words for the plain sentence ("about N words per second"): about 0.75 of a word per token. */
export function wordsPerSecond(tps) {
  return tps > 0 ? Math.max(1, Math.round(tps * 0.75)) : 0;
}

/**
 * How far the planner's estimate is from what this computer measured: the newest speed test on this hardware
 * (measured tokens per second over the planner's estimate for that model). Estimates of other models are scaled
 * by it, so a speed shown before a download rests on a real measurement here. Null before any test.
 * @param {ReturnType<typeof tuneStore>} store
 * @param {any} hw
 * @returns {{ factor: number, tps: number, plannedTps: number, model: string, at: string|null } | null}
 */
export function calibrationFrom(store, hw) {
  if (!store || !hw) return null;
  const k = hardwareKey(hw);
  let best = null;
  for (const [key, r] of Object.entries(store.all())) {
    if (!r || r.hw !== k || !(r.tps > 0) || !(r.plannedTps > 0)) continue;
    if (!best || String(r.at) > String(best.at)) best = { ...r, key };
  }
  if (!best) return null;
  const factor = Math.max(0.15, Math.min(4, best.tps / best.plannedTps));
  return { factor: Math.round(factor * 100) / 100, tps: best.tps, plannedTps: best.plannedTps, model: best.name || best.key.replace(/:\d+$/, ''), at: best.at || null };
}
