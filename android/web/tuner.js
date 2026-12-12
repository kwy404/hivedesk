// The on-device auto-tuner: the first time the phone has a model, it measures how fast that model writes
// with a few thread counts, keeps the fastest, and from that one number predicts the speed of every other
// model and quantization the phone could run (the same idea as the desktop tuner, src/brain/tune: speed is
// memory bound, so tokens per second scale with the bytes read per token). It then recommends the best
// model that still answers at a comfortable speed and fits the memory and the free space. The result is
// saved per device (a different phone, or the same phone with a new model list, measures again), and the
// speed of real answers keeps refining it.
//
// GPU layers: the APK's llama.cpp is built for the CPU only (android/overlay/app/src/main/cpp/CMakeLists.txt
// has no Vulkan or OpenCL backend), so the tuner always says gpuLayers 0 and why. Pure module: the phone
// (HiveNative load, complete, unload, addListener) is passed in, so tests run it with fakes.

/** Share of quality kept per quantization (from src/brain/tune/plan.js QUANT_KEEP, the ones the phone uses). */
export const QUANT_KEEP = Object.freeze({ IQ3_XS: 0.89, IQ4_XS: 0.96, Q4_K_M: 0.97, Q5_K_M: 0.985, Q6_K: 0.995, Q8_0: 1 });

/** Below this many tokens per second an answer feels slow on a phone (about 4 words per second). */
export const MIN_TPS = 6;
/** The context the app loads models with, and what the runtime itself needs besides weights and cache. */
const CTX = 4096;
const RUNTIME = 350 * 2 ** 20;
/** Android keeps most of the memory for the system and other apps: a model may use this share of it. */
const RAM_SHARE = 0.45;
/** A bigger model gets a little less out of the memory bandwidth than a small one. */
const SCALE_EFF = 0.9;
/** Mixture-of-experts tokens cost more than their bytes alone (routing, small products). */
const MOE_EFF = 0.6;
/** The fixed question of the benchmark: short, the same on every phone. */
export const BENCH_PROMPT = [
  { role: 'system', content: 'You are a helpful assistant.' },
  { role: 'user', content: 'Count from one to thirty in words, separated by commas.' }
];
export const BENCH_TOKENS = 48;
export const VERSION = 1;

/** A key that changes when what matters for speed changes: the phone, its cores and its memory. */
export function deviceKey(info = {}) {
  const gb = Math.round((Number(info.totalRam) || 0) / 2 ** 30);
  return [info.model || 'phone', info.abi || '', info.cores || 0, gb].join('|');
}

/** Bytes read per generated token: all weights for a dense model, the active share for an MoE one. */
export function activeBytes(m) {
  const p = Number.parseFloat(m.params) || 0;
  const a = Number.parseFloat(m.activeParams) || p;
  return p > 0 && a < p ? m.size * (a / p) : m.size;
}

/** Memory the model needs loaded with the app's context: weights, the KV cache (f16) and the runtime. */
export function ramNeed(m, ctx = CTX) {
  const p = Number.parseFloat(m.params) || m.size / 0.6e9;
  const kvPerToken = m.kvBytesPerToken || Math.round(p * 16e3 + 20e3);
  return m.size + kvPerToken * ctx + RUNTIME;
}

/** True when the model fits this phone's memory, and its file the free space (unless it is already there). */
export function fits(m, info = {}, have = new Set()) {
  const ram = Number(info.totalRam) || 0;
  if (ram > 0 && ramNeed(m) > ram * RAM_SHARE) return false;
  const disk = Number(info.freeDisk);
  if (!have.has(m.file) && Number.isFinite(disk) && disk > 0 && disk < m.size + 256 * 2 ** 20) return false;
  return true;
}

/** Thread counts worth trying on this many cores (big cores are usually 2 to 4; all cores rarely wins). */
export function threadOptions(cores) {
  const c = Math.max(1, Math.round(Number(cores) || 4));
  const list = [Math.max(1, Math.min(4, c - 2)), 2, 4, c >= 8 ? 6 : 0, c > 2 ? c - 1 : 0].filter((n) => n >= 1 && n <= c);
  return [...new Set(list)].slice(0, 4);
}

/**
 * Measures one configuration: loads the model with these threads (a reload when they change), writes the
 * fixed answer and times it. Resolves { tps, ttftMs, tokens }.
 * @param {{ hive: any, model: any, threads: number, now?: () => number, maxTokens?: number }} o
 */
export async function benchOnce(o) {
  const now = o.now || (() => Date.now());
  const id = `bench${Math.random().toString(36).slice(2, 8)}`;
  await o.hive.load({ file: o.model.file, nCtx: 1024, threads: o.threads });
  let first = 0;
  let tokens = 0;
  const sub = await o.hive.addListener('token', (ev) => {
    if (ev?.id !== id) return;
    tokens += 1;
    if (!first) first = now();
  });
  const start = now();
  try {
    await o.hive.complete({ id, messages: BENCH_PROMPT, maxTokens: o.maxTokens || BENCH_TOKENS, temperature: 0, topP: 1 });
  } finally {
    await sub?.remove?.();
  }
  const end = now();
  const genMs = first ? end - first : end - start;
  // The first token includes reading the prompt; the speed counts the tokens after it.
  const tps = tokens > 1 && genMs > 0 ? ((tokens - 1) * 1000) / genMs : 0;
  return { tps: Math.round(tps * 10) / 10, ttftMs: first ? first - start : null, tokens };
}

/**
 * Tries the thread counts in order, within a time budget (the first one always runs), and keeps the fastest
 * that worked (a 3% margin keeps the earlier, lighter choice on a tie). Same shape as the desktop autoTune.
 * @param {{ candidates: number[], bench: (threads: number, i: number) => Promise<{ tps: number, ttftMs?: number|null }>,
 *   budgetMs?: number, now?: () => number, signal?: AbortSignal, onProgress?: (p: any) => void }} o
 */
export async function tuneThreads(o) {
  const now = o.now || (() => Date.now());
  const start = now();
  const tried = [];
  let best = null;
  for (let i = 0; i < o.candidates.length; i++) {
    if (o.signal?.aborted) break;
    if (i > 0 && o.budgetMs && now() - start > o.budgetMs) break;
    const threads = o.candidates[i];
    o.onProgress?.({ i, n: o.candidates.length, threads });
    try {
      const r = await o.bench(threads, i);
      const row = { threads, tps: Math.round((r.tps || 0) * 10) / 10, ttftMs: r.ttftMs ?? null };
      tried.push(row);
      if (row.tps > 0 && (!best || row.tps > best.tps * 1.03)) best = row;
    } catch (err) {
      tried.push({ threads, error: String(err?.message || err).slice(0, 160) });
    }
  }
  return { best, tried };
}

/** Predicted tokens per second of model `m`, from a measured speed of model `ref`. */
export function predictTps(m, ref, refTps) {
  if (!(refTps > 0)) return 0;
  if (m.file === ref.file) return refTps;
  const p = Number.parseFloat(m.params) || 0;
  const moe = p > 0 && (Number.parseFloat(m.activeParams) || p) < p;
  const ratio = activeBytes(ref) / Math.max(1, activeBytes(m));
  const eff = (ratio < 1 ? SCALE_EFF : 1) * (moe ? MOE_EFF : 1);
  return Math.round(refTps * ratio * eff * 10) / 10;
}

const keepOf = (m) => QUANT_KEEP[String(m.quant || 'Q4_K_M').toUpperCase()] ?? 0.9;
/** How good the answers are: the model's chat quality times what its quantization keeps. */
export const scoreOf = (m) => (Number(m.quality) || 0) * keepOf(m);

/**
 * The model to recommend: the best answers among those that fit and write at least MIN_TPS, else the
 * fastest one that fits. `measured` (by model id, from real answers) replaces predictions.
 * @param {any[]} catalog models (android/web/models.js CATALOG)
 * @param {{ info: any, ref: any, refTps: number, have?: Set<string>, measured?: Record<string, number>, bad?: string[], minTps?: number }} o
 */
export function recommend(catalog, o) {
  const minTps = o.minTps ?? MIN_TPS;
  const bad = new Set(o.bad || []);
  const rows = catalog
    .filter((m) => !bad.has(m.id) && fits(m, o.info, o.have))
    .map((m) => ({ id: m.id, tps: o.measured?.[m.id] > 0 ? o.measured[m.id] : predictTps(m, o.ref, o.refTps), score: scoreOf(m), size: m.size, measured: o.measured?.[m.id] > 0 }));
  if (!rows.length) return { pick: null, rows };
  const ok = rows.filter((r) => r.tps >= minTps);
  const pick = ok.length
    ? ok.sort((a, b) => b.score - a.score || b.tps - a.tps)[0]
    : [...rows].sort((a, b) => b.tps - a.tps)[0];
  return { pick, rows: rows.sort((a, b) => b.score - a.score) };
}

/**
 * The whole first-run tuning on a downloaded model: thread counts, then the recommendation.
 * Returns the profile to save (setPref('tune', profile)).
 * @param {{ hive: any, info: any, model: any, catalog: any[], have?: Set<string>, now?: () => number, budgetMs?: number,
 *   signal?: AbortSignal, onProgress?: (p: any) => void, bench?: Function }} o
 */
export async function runTune(o) {
  const cores = Number(o.info?.cores) || 4;
  const bench = o.bench || ((threads) => benchOnce({ hive: o.hive, model: o.model, threads, now: o.now }));
  const r = await tuneThreads({ candidates: threadOptions(cores), bench, budgetMs: o.budgetMs ?? 90_000, now: o.now, signal: o.signal, onProgress: o.onProgress });
  if (!r.best) {
    const why = r.tried.find((x) => x.error)?.error || 'no speed measured';
    throw Object.assign(new Error(`the speed test did not finish: ${why}`), { code: 'tune_failed', tried: r.tried });
  }
  const rec = recommend(o.catalog, { info: o.info, ref: o.model, refTps: r.best.tps, have: o.have });
  return {
    v: VERSION,
    device: deviceKey(o.info),
    at: new Date((o.now || Date.now)()).toISOString(),
    ref: { id: o.model.id, tps: r.best.tps, ttftMs: r.best.ttftMs },
    threads: r.best.threads,
    gpuLayers: 0,
    gpuNote: 'cpu_only_build',
    tried: r.tried,
    pick: rec.pick ? { id: rec.pick.id, tps: rec.pick.tps } : null,
    measured: { [o.model.id]: r.best.tps },
    bad: []
  };
}

/** True when a saved profile belongs to this phone and this version of the tuner. */
export const profileValid = (p, info) => !!p && p.v === VERSION && p.device === deviceKey(info) && p.threads > 0;

/**
 * Folds the speed of a real answer into the profile (a running average, so one slow answer while the phone
 * was busy does not change much). Returns a new profile, or the same one when nothing changed.
 */
export function recordSpeed(profile, id, tps) {
  if (!profile || !(tps > 0) || !id) return profile;
  const old = profile.measured?.[id];
  const next = old > 0 ? Math.round((old * 0.7 + tps * 0.3) * 10) / 10 : Math.round(tps * 10) / 10;
  if (next === old) return profile;
  return { ...profile, measured: { ...(profile.measured || {}), [id]: next } };
}

/** Marks a model that failed to open on this phone, so it is not recommended again. */
export function markBad(profile, id) {
  if (!profile || !id || profile.bad?.includes(id)) return profile;
  return { ...profile, bad: [...(profile.bad || []), id], pick: profile.pick?.id === id ? null : profile.pick };
}
