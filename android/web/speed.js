// The speed work on top of the thread tuner (tuner.js): after the best thread count is known, the phone
// tries the quantized KV cache, the GPU (only when the APK has a GPU backend and ggml found a GPU) and a
// draft model for speculative decoding, each on the same fixed answer, and keeps what is faster. Also the
// per-phone speed report shown in Settings and shared by the person (measured numbers say "measured",
// predictions say "estimated"). Pure module: the plugin is passed in, tests use fakes.

import { BENCH_PROMPT, BENCH_TOKENS, predictTps } from './tuner.js';
import { KV } from './ondevice.js';

/** One timed answer with the plugin's own timings (stats from the native side; wall clock as a fallback). */
export async function benchStats({ hive, model, threads, now = () => Date.now(), maxTokens = BENCH_TOKENS }) {
  await hive.load({ file: model.file, nCtx: 1024, threads });
  const id = `bench${Math.random().toString(36).slice(2, 8)}`;
  let tokens = 0;
  const sub = await hive.addListener('token', (ev) => { if (ev?.id === id) tokens += 1; });
  const start = now();
  let r;
  try {
    r = await hive.complete({ id, messages: BENCH_PROMPT, maxTokens, temperature: 0, topP: 1 });
  } finally {
    await sub?.remove?.();
  }
  const ms = now() - start;
  const st = r?.stats || {};
  const gen = Number(st.tokens) || tokens;
  const genMs = Number(st.genMs) || ms;
  const tps = gen > 0 && genMs > 0 ? Math.round((gen * 10000) / genMs) / 10 : 0;
  const promptTps = st.promptTokens > 0 && st.promptMs > 0 ? Math.round((st.promptTokens * 10000) / st.promptMs) / 10 : null;
  const accept = st.drafted > 0 ? Math.round((st.accepted / st.drafted) * 100) / 100 : null;
  return { tps, promptTps, accept, stats: st };
}

/**
 * The configurations worth trying, the plain one first.
 * @param {{ info: any, gpu: boolean, draft: any|null }} o
 */
export function extraOptions(o) {
  const list = [{ id: 'base', kv: KV.F16, gpuLayers: 0, draft: '' }];
  const ram = (Number(o.info?.totalRam) || 0) / 2 ** 30;
  list.push({ id: 'kv', kv: ram + 0.5 < 6 ? KV.Q4_0 : KV.Q8_0, gpuLayers: 0, draft: '' });
  if (o.gpu) list.push({ id: 'gpu', kv: KV.Q8_0, gpuLayers: 99, draft: '' });
  if (o.draft) list.push({ id: 'draft', kv: KV.Q8_0, gpuLayers: 0, draft: o.draft.file, draftMax: 4 });
  return list;
}

/** The winner: the fastest, but a heavier option must beat the plain one by 5% (a quantized cache wins ties: less memory). */
export function pickExtra(rows) {
  const ok = rows.filter((r) => r.tps > 0);
  if (!ok.length) return null;
  const base = ok.find((r) => r.id === 'base');
  let best = ok.find((r) => r.id === 'kv' && (!base || r.tps >= base.tps * 0.97)) || base || ok[0];
  for (const r of ok) if (r.tps > best.tps * 1.05) best = r;
  return best;
}

/**
 * Tries the extra options on the downloaded model with the tuned threads, keeps the best with setLoadOptions
 * and returns { kv, gpuLayers, draft, draftMax, gpuNote, tried }.
 * @param {{ hive: any, model: any, threads: number, info: any, draft?: any, signal?: AbortSignal, onProgress?: Function, bench?: Function }} o
 */
export async function tuneExtras(o) {
  let gpu = false;
  let gpuNote = 'cpu_only_build';
  try {
    const d = await o.hive.devices();
    gpu = (d?.devices || []).some((x) => x.type === 'gpu' || x.type === 'igpu');
    if (gpu) gpuNote = '';
  } catch { /* an older APK without devices(): CPU */ }
  const opts = extraOptions({ info: o.info, gpu, draft: o.draft || null });
  const bench = o.bench || (() => benchStats({ hive: o.hive, model: o.model, threads: o.threads }));
  const tried = [];
  for (let i = 0; i < opts.length; i++) {
    if (o.signal?.aborted) break;
    const cfg = opts[i];
    o.onProgress?.({ i, n: opts.length, id: cfg.id });
    try {
      await o.hive.setLoadOptions({ kv: cfg.kv, gpuLayers: cfg.gpuLayers, draft: cfg.draft, draftMax: cfg.draftMax || 0 });
      const r = await bench(cfg);
      tried.push({ id: cfg.id, tps: r.tps, promptTps: r.promptTps ?? null, accept: r.accept ?? null });
    } catch (err) {
      tried.push({ id: cfg.id, tps: 0, error: String(err?.message || err).slice(0, 160) });
    }
  }
  const best = pickExtra(tried);
  const cfg = opts.find((c) => c.id === best?.id) || opts[0];
  await o.hive.setLoadOptions({ kv: cfg.kv, gpuLayers: cfg.gpuLayers, draft: cfg.draft, draftMax: cfg.draftMax || 0 }).catch(() => {});
  if (gpu && cfg.gpuLayers === 0) gpuNote = 'gpu_slower';
  return { kv: cfg.kv, gpuLayers: cfg.gpuLayers, draft: cfg.draft, draftMax: cfg.draftMax || 0, gpuNote, tried, best: best?.id || 'base' };
}

const GB = 2 ** 30;
const kvName = (kv) => (kv === KV.Q8_0 ? 'q8_0' : kv === KV.Q4_0 ? 'q4_0' : 'f16');

/**
 * The speed report of this phone: rows of { key, value, kind: 'measured'|'estimated'|'info' } and a plain text
 * version to share. profile: the tuner's saved profile (with extras); catalog: models.js CATALOG; extra: the
 * last measured picture and voice timings ({ imageMs, imageModel, imageSize, sttMs, sttAudioMs, ttsMs, ttsAudioMs }).
 */
export function speedReport({ profile, info = {}, catalog = [], extra = {}, label = (k) => k }) {
  const rows = [];
  rows.push({ key: 'phone', value: `${info.model || '?'} (${info.abi || '?'}, ${info.cores || '?'} cores, ${Math.round((Number(info.totalRam) || 0) / GB)} GB)`, kind: 'info' });
  if (profile?.ref?.tps) {
    const ref = catalog.find((m) => m.id === profile.ref.id);
    for (const m of catalog) {
      const measured = profile.measured?.[m.id];
      const tps = measured > 0 ? measured : ref ? predictTps(m, ref, profile.ref.tps) : 0;
      if (!(tps > 0)) continue;
      rows.push({ key: `model:${m.id}`, name: m.name, value: `${tps} tok/s`, tps, kind: measured > 0 ? 'measured' : 'estimated' });
    }
    rows.push({ key: 'threads', value: String(profile.threads), kind: 'measured' });
    if (profile.extras) {
      rows.push({ key: 'kv', value: kvName(profile.extras.kv), kind: 'measured' });
      rows.push({ key: 'gpu', value: profile.extras.gpuLayers > 0 ? `${profile.extras.gpuLayers} layers` : label(`gpu.${profile.extras.gpuNote || 'cpu'}`), kind: 'measured' });
      const d = profile.extras.tried?.find((t) => t.id === 'draft');
      if (d) rows.push({ key: 'draft', value: `${d.tps} tok/s${d.accept != null ? `, ${Math.round(d.accept * 100)}%` : ''}`, kind: 'measured' });
      const p = profile.extras.tried?.find((t) => t.promptTps);
      if (p) rows.push({ key: 'prompt', value: `${p.promptTps} tok/s`, kind: 'measured' });
    }
  }
  if (extra.imageMs > 0) rows.push({ key: 'image', value: `${(extra.imageMs / 1000).toFixed(1)} s (${extra.imageModel || ''} ${extra.imageSize || ''} px)`, kind: 'measured' });
  if (extra.sttMs > 0 && extra.sttAudioMs > 0) rows.push({ key: 'stt', value: `${(extra.sttMs / extra.sttAudioMs).toFixed(2)}x`, kind: 'measured' });
  if (extra.ttsMs > 0 && extra.ttsAudioMs > 0) rows.push({ key: 'tts', value: `${(extra.ttsMs / extra.ttsAudioMs).toFixed(2)}x`, kind: 'measured' });
  const text = rows.map((r) => `${r.name || label(r.key)}: ${r.value}${r.kind === 'info' ? '' : ` (${label(r.kind)})`}`).join('\n');
  return { rows, text };
}
