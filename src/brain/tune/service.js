// The speed test of this computer ("Testar velocidade" in Settings, and once by itself after a model download):
// the model in use is loaded with a few configurations in turn (GPU or CPU, GPU layers, threads, KV cache type,
// flash attention, memory mapped weights), each writes a short fixed answer, and the fastest one that loaded is
// saved for this model on this hardware (src/brain/tune/tuner.js tuneStore). Every later load of the model uses it.
//
// Short and cancellable: a time budget (55 s by default) cuts the list, a cancel stops the try that runs (its
// answer is aborted) and loads the model back as it was. The chat waits for the model meanwhile, like it does
// while a model loads; the automatic run after a download gives way at once when the person asks something.
//
// Live frames: models.tune.progress { phase: 'start'|'try'|'result'|'restore', i?, n?, config?, tps?, error? },
// models.tune.done { result }, models.tune.failed { code, message }.
import path from 'node:path';
import { autoTune, localCandidates, localOptions, tuneStore, fileKey, wordsPerSecond } from './tuner.js';
import { planModel } from './plan.js';
import { diskKind } from './disk.js';
import { readGgufFile, shapeFromMeta } from './gguf.js';

export const BENCH_PROMPT = 'Explain in one short paragraph how a bicycle moves forward when you pedal.';
export const DEFAULT_BUDGET_MS = 55_000;
/** The automatic run after a download is shorter: the person may want to chat right away. */
export const FIRST_BUDGET_MS = 30_000;
const MIN_BUDGET_MS = 5_000;
const MAX_BUDGET_MS = 180_000;

class TuneError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * One timed answer of a loaded brain: tokens per second of the generation (the prompt is not counted) and the
 * time to the first token. The answer is cut after `tokens` tokens or `timeoutMs`, whichever comes first.
 * @param {{ chat: Function }} brain
 * @param {{ tokens?: number, timeoutMs?: number, signal?: AbortSignal }} [o]
 */
export async function benchBrain(brain, o = {}) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  o.signal?.addEventListener?.('abort', stop, { once: true });
  const timer = setTimeout(stop, o.timeoutMs || 20_000);
  timer.unref?.();
  let pieces = 0;
  const t0 = Date.now();
  let first = 0;
  try {
    const r = await brain.chat([
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: BENCH_PROMPT }
    ], { maxTokens: o.tokens || 48, temperature: 0, reasoning: false, signal: ctrl.signal, keepPartial: true, onToken: () => { pieces++; if (!first) first = Date.now(); } });
    if (o.signal?.aborted) throw new TuneError('cancelled', 'the speed test was cancelled');
    let tps = Number(r?.tps) || 0;
    // A runtime without its own clock: tokens (or streamed pieces) over the time after the first one.
    if (!(tps > 0)) {
      const n = Number(r?.completionTokens) || pieces;
      const ms = first ? Date.now() - first : Number(r?.ms) || 0;
      tps = n > 1 && ms > 0 ? ((n - 1) * 1000) / ms : 0;
    }
    if (!(tps > 0)) throw new TuneError('no_tokens', 'the model wrote nothing during the speed test');
    return { tps: Math.round(tps * 10) / 10, ttftMs: Number.isFinite(r?.ttftMs) ? r.ttftMs : first ? first - t0 : null };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener?.('abort', stop);
  }
}

/** The plain words of a result: "about N words per second", the verdict and the warnings. */
export function describeResult(r) {
  if (!r) return null;
  const tps = r.tps || 0;
  return {
    tps, words: wordsPerSecond(tps), verdict: tps >= 15 ? 'fast' : tps >= 6 ? 'good' : tps >= 2 ? 'slow' : 'too_slow',
    gain: r.baseTps > 0 && tps > 0 ? Math.round((tps / r.baseTps) * 100) / 100 : null
  };
}

/**
 * @param {{
 *   home: string,
 *   target: () => Promise<{ file: string, name: string, bytes: number, gpu: boolean, unified?: boolean, hw: any } | null>,
 *   suspend: (why: string) => Promise<void>,      takes the model in use out (frees its memory) before the tries
 *   resume: () => Promise<any>,                    loads the model again (with the saved profile, if any)
 *   load: (opts: any) => Promise<{ chat: Function, info?: () => any, close: () => Promise<void> }>,  one try
 *   live?: (type: string, data: any) => void, log?: (line: string) => void,
 *   bench?: typeof benchBrain, diskKindImpl?: typeof diskKind, now?: () => number
 * }} o
 */
export function createTuneService(o) {
  const store = tuneStore(o.home);
  const live = (type, data) => { try { o.live?.(type, data); } catch { /* no window */ } };
  const log = o.log || (() => {});
  const bench = o.bench || benchBrain;
  const now = o.now || Date.now;
  let job = null;
  let last = null;

  async function facts(t) {
    let disk = 'unknown';
    try { disk = (await (o.diskKindImpl || diskKind)(path.dirname(t.file))).kind; } catch { /* unknown */ }
    let shape = null;
    try { shape = shapeFromMeta(readGgufFile(t.file, 8 * 1024 * 1024).meta); } catch { /* the name and size are enough */ }
    let planned = null;
    try { planned = planModel({ name: t.name, bytes: t.bytes, shape }, t.hw || {}, { disk, useGpu: t.gpu }); } catch { /* no estimate */ }
    return { disk, shape, planned };
  }

  /** What Settings shows: the saved result for the model in use, the test that runs, the disk warning. */
  async function status() {
    const t = await o.target().catch(() => null);
    const key = t ? fileKey(t.file, t.bytes) : null;
    let disk = t ? store.get(key, t.hw)?.disk || null : null;
    if (t && !disk) { try { disk = (await (o.diskKindImpl || diskKind)(path.dirname(t.file))).kind; } catch { disk = 'unknown'; } }
    // The profile and the running flag are read after the disk check, together: reading the profile before it
    // and the flag after (Windows asks PowerShell, seconds) said "not running, nothing saved" for a test that
    // had just saved its profile.
    const saved = t ? store.get(key, t.hw) : null;
    if (saved?.disk) disk = saved.disk;
    return {
      model: t?.name || null, key, running: !!job, reason: job?.reason || null, progress: job ? { ...job.progress } : null,
      budgetMs: job?.budgetMs || DEFAULT_BUDGET_MS,
      profile: saved ? { ...saved, ...describeResult(saved) } : null,
      disk, hdd: disk === 'hdd', bytes: t?.bytes || 0,
      last: last ? { ...last } : null
    };
  }

  async function runJob(j, t) {
    const started = now();
    const f = await facts(t);
    const key = fileKey(t.file, t.bytes);
    const emit = (p) => { j.progress = { ...j.progress, ...p, elapsedMs: now() - started }; live('models.tune.progress', { model: t.name, reason: j.reason, budgetMs: j.budgetMs, ...j.progress }); };
    emit({ phase: 'start', i: 0, n: 1 });
    log(`speed test of ${t.name}: up to ${Math.round(j.budgetMs / 1000)} s`);
    await o.suspend('measuring speed');
    let baseInfo = null;
    const one = async (config) => {
      const brain = await o.load(localOptions(config));
      try {
        const info = brain.info?.() || {};
        const r = await bench(brain, { signal: j.ctrl.signal, tokens: 48, timeoutMs: Math.max(4000, Math.min(20_000, j.budgetMs / 3)) });
        return { ...r, info };
      } finally {
        try { await brain.close(); } catch { /* gone */ }
      }
    };
    const onProgress = (offset, total) => (p) => {
      if (p.result) emit({ phase: 'result', i: offset + p.i + 1, n: total(), config: p.config, tps: p.result.tps });
      else if (p.error) emit({ phase: 'result', i: offset + p.i + 1, n: total(), config: p.config, error: String(p.error).slice(0, 200) });
      else emit({ phase: 'try', i: offset + p.i + 1, n: total(), config: p.config });
    };
    let result;
    try {
      // The default first: what the chat used so far, and the base the others are compared with.
      let n = 1;
      const first = await autoTune({ candidates: [{}], signal: j.ctrl.signal, now, onProgress: onProgress(0, () => n),
        bench: async (c) => { const r = await one(c); baseInfo = r.info; return r; } });
      const rest = baseInfo ? localCandidates({ ...baseInfo, gpu: t.gpu && baseInfo.gpu !== 'cpu' && baseInfo.gpu !== false, unified: !!t.unified, threads: baseInfo.threads },
        { cores: t.hw?.cpu?.cores || null, logical: t.hw?.cpu?.threads || t.hw?.cpus || null, fileBytes: t.bytes, freeRam: t.hw?.freeRamBytes || null }).slice(1) : [];
      n = 1 + rest.length;
      const spent = now() - started;
      const second = rest.length && !j.ctrl.signal.aborted && first.tps > 0
        ? await autoTune({ candidates: rest, signal: j.ctrl.signal, now, budgetMs: Math.max(0, j.budgetMs - spent), onProgress: onProgress(1, () => n), bench: one })
        : { best: null, tps: 0, ttftMs: null, tried: [], cancelled: j.ctrl.signal.aborted };
      // A change wins only when it is clearly faster (3%) than the default.
      const winner = second.best && second.tps > first.tps * 1.03 ? second : first;
      result = {
        best: winner.best || {}, tps: winner.tps, ttftMs: winner.ttftMs, baseTps: first.tps, tried: [...first.tried, ...second.tried],
        name: t.name, disk: f.disk, bytes: t.bytes, plannedTps: f.planned?.tps ?? null, ms: now() - started,
        cancelled: j.ctrl.signal.aborted, config: { gpu: !!t.gpu, ...(baseInfo ? { gpuLayers: baseInfo.gpuLayers, totalLayers: baseInfo.totalLayers, threads: baseInfo.threads } : {}) }
      };
      if (result.cancelled) throw new TuneError('cancelled', 'the speed test was cancelled');
      if (!(result.tps > 0)) throw new TuneError('failed', first.tried[0]?.error || 'the model did not answer during the speed test');
      const saved = store.set(key, t.hw, result);
      last = { ...saved, ...describeResult(saved), ms: result.ms, model: t.name };
      log(`speed test of ${t.name}: ${result.tps} tokens/s (default ${result.baseTps}), best ${JSON.stringify(result.best)}, ${Math.round(result.ms / 1000)} s`);
    } finally {
      emit({ phase: 'restore' });
      try { await o.resume(); } catch (err) { log(`after the speed test the model did not load again: ${err.message}`); }
    }
    return last;
  }

  return {
    store,
    status,
    get running() { return !!job; },
    get reason() { return job?.reason || null; },
    /**
     * Starts the speed test and returns at once ({ started, budgetMs }); the end comes as models.tune.done or
     * models.tune.failed. A second call while one runs returns the running one.
     * @param {{ budgetMs?: number, reason?: 'user'|'first' }} [d]
     */
    async run(d = {}) {
      if (job) return { started: false, running: true, budgetMs: job.budgetMs };
      const t = await o.target();
      if (!t) throw new TuneError('no_model', 'no local model is loaded: choose a model first');
      const reason = d.reason === 'first' ? 'first' : 'user';
      const budgetMs = Math.max(MIN_BUDGET_MS, Math.min(MAX_BUDGET_MS, Number(d.budgetMs) || (reason === 'first' ? FIRST_BUDGET_MS : DEFAULT_BUDGET_MS)));
      const j = { reason, budgetMs, ctrl: new AbortController(), progress: { phase: 'start', i: 0, n: 1 } };
      job = j;
      j.promise = runJob(j, t).then((r) => {
        live('models.tune.done', { result: r });
        return r;
      }, (err) => {
        const code = err?.code || 'failed';
        last = { error: code, message: String(err?.message || err), at: new Date().toISOString(), model: t.name };
        live('models.tune.failed', { code, message: last.message, model: t.name });
        return null;
      }).finally(() => { if (job === j) job = null; });
      return { started: true, budgetMs, model: t.name };
    },
    /** Stops the test that runs: the try in progress is aborted and the model loads as before. */
    cancel() {
      if (!job) return { cancelled: false };
      job.ctrl.abort();
      return { cancelled: true };
    },
    /** Resolves when the running test ended (tests, the smoke stage through status polling). */
    wait: () => job?.promise || Promise.resolve(last),
    /** Forgets the saved profile of the model in use (the next load uses the defaults again). */
    async forget() {
      const t = await o.target();
      if (!t) return { removed: false };
      return { removed: store.remove(fileKey(t.file, t.bytes)) };
    },
    /** The saved profile of a file on this hardware, or null (the manager applies it at every load). */
    profileFor(file, bytes, hw) {
      return store.get(fileKey(file, bytes), hw);
    }
  };
}

export { TuneError };
