// Optional local fine-tuning (LoRA) of the chat model on the person's approved examples. This module decides
// honestly whether the machine can do it, prepares the dataset (chat format JSONL, only approved examples,
// with a held out part for the before and after comparison), scores a model on the held out part, and keeps
// the registry of adapters with one-click activate and rollback. The training run itself needs a capable GPU
// and an external trainer; nothing trains on a machine that cannot.
import fs from 'node:fs';
import path from 'node:path';
import { similarity } from '../assist/bm25.js';

export const LORA_REQ = Object.freeze({ minExamples: 50, minVramBytes: 8e9, appleMinBytes: 16e9, heldOut: 0.15 });
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * Whether this machine can fine-tune, and the plan.
 * @param {{ hardware?: { gpu?: { backend?: string, vramBytes?: number, name?: string, unified?: boolean } | null, ramBytes?: number, diskFreeBytes?: number },
 *   examples?: number, model?: { id?: string, paramsB?: number } }} o
 * @returns {{ eligible: boolean, reasons: string[], gpu: string|null, examples: number, steps: string[], estimate: { minutes: number } | null }}
 */
export function loraPlan(o = {}) {
  const gpu = o.hardware?.gpu || null;
  const n = Math.max(0, Number(o.examples) || 0);
  const reasons = [];
  const vram = gpu && gpu.backend && gpu.backend !== 'cpu' ? Number(gpu.vramBytes) || 0 : 0;
  if (!vram) reasons.push('no_gpu');
  else if (gpu.unified ? vram < LORA_REQ.appleMinBytes * 0.66 : vram < LORA_REQ.minVramBytes) reasons.push('gpu_too_small');
  if (n < LORA_REQ.minExamples) reasons.push('few_examples');
  if (o.hardware?.diskFreeBytes != null && o.hardware.diskFreeBytes < 6e9) reasons.push('low_disk');
  const paramsB = Number(o.model?.paramsB) || 8;
  if (vram && paramsB * 0.75e9 * 1.4 > vram) reasons.push('model_too_big');
  const eligible = reasons.length === 0;
  // A rough estimate: a few seconds per example and epoch for a 4 to 8 B model on a mid range GPU, 3 epochs.
  const estimate = eligible ? { minutes: Math.max(5, Math.round((n * 3 * paramsB * 0.6) / 60)) } : null;
  return {
    eligible, reasons, gpu: gpu?.name || null, examples: n, estimate,
    steps: ['dataset', 'baseline', 'train', 'compare', 'activate']
  };
}

/** A deterministic shuffle so the held out part stays the same between runs. */
function seeded(list, seed = 7) {
  const a = [...list];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The training set and the held out set, as chat format JSONL lines.
 * @param {Array<{ id: string, prompt: string, answer: string }>} examples approved pairs (feedback.approved())
 * @param {{ system?: string, heldOut?: number }} [o]
 * @returns {{ train: string, test: Array<{ prompt: string, answer: string }>, counts: { train: number, test: number } }}
 */
export function buildDataset(examples, o = {}) {
  const list = seeded((examples || []).filter((e) => e && e.prompt && e.answer));
  const nTest = list.length >= 10 ? Math.max(2, Math.round(list.length * (o.heldOut ?? LORA_REQ.heldOut))) : 0;
  const test = list.slice(0, nTest).map((e) => ({ prompt: e.prompt, answer: e.answer }));
  const train = list.slice(nTest).map((e) => JSON.stringify({ messages: [
    ...(o.system ? [{ role: 'system', content: o.system }] : []),
    { role: 'user', content: e.prompt },
    { role: 'assistant', content: e.answer }
  ] })).join('\n');
  return { train: train ? `${train}\n` : '', test, counts: { train: list.length - nTest, test: nTest } };
}

/**
 * Scores a model on the held out examples: how close its answers come to the answers the person approved
 * (word overlap, 0..100). Cheap and local; a rough signal, not a quality guarantee.
 * @param {(prompt: string) => Promise<string>} ask
 * @param {Array<{ prompt: string, answer: string }>} test
 */
export async function scoreModel(ask, test, { signal } = {}) {
  if (!test?.length) return { score: null, n: 0 };
  let sum = 0, n = 0;
  for (const t of test) {
    if (signal?.aborted) break;
    let out = '';
    try { out = String(await ask(t.prompt)); } catch { out = ''; }
    sum += similarity(out, t.answer);
    n++;
  }
  return { score: n ? Math.round((sum / n) * 1000) / 10 : null, n };
}

/**
 * The registry of trained adapters, with the active one and rollback.
 * @param {{ file?: string | null, now?: () => number }} o
 */
export function createAdapters(o = {}) {
  const now = o.now || Date.now;
  let data = { adapters: [], active: null, previous: null };
  if (o.file) { try { const d = JSON.parse(fs.readFileSync(o.file, 'utf8')); if (Array.isArray(d.adapters)) data = { ...data, ...d }; } catch { /* new */ } }
  const save = () => {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    fs.writeFileSync(`${o.file}.tmp`, JSON.stringify(data, null, 1));
    fs.renameSync(`${o.file}.tmp`, o.file);
  };
  return {
    list: () => data.adapters.map((a) => ({ ...a, active: a.id === data.active })),
    active: () => data.adapters.find((a) => a.id === data.active) || null,
    /** @param {{ file: string, base: string, sha256?: string, examples?: number, before?: number|null, after?: number|null }} spec */
    register(spec) {
      if (!spec?.file || !spec.base) throw fail('bad_request', 'An adapter needs its file and base model.');
      const a = { id: `a${now().toString(36)}`, file: String(spec.file), base: String(spec.base), ...(spec.sha256 ? { sha256: spec.sha256 } : {}), examples: spec.examples || 0, before: spec.before ?? null, after: spec.after ?? null, createdAt: new Date(now()).toISOString() };
      data.adapters.push(a);
      save();
      return { ...a };
    },
    activate(id) {
      if (id !== null && !data.adapters.some((a) => a.id === id)) throw fail('not_found', 'That adapter does not exist.');
      if (data.active !== id) { data.previous = data.active; data.active = id; save(); }
      return this.active();
    },
    /** Back to the adapter used before (or the plain model). */
    rollback() {
      const prev = data.previous && data.adapters.some((a) => a.id === data.previous) ? data.previous : null;
      data.previous = data.active;
      data.active = prev;
      save();
      return this.active();
    },
    remove(id) {
      const n = data.adapters.length;
      data.adapters = data.adapters.filter((a) => a.id !== id);
      if (data.active === id) data.active = null;
      if (data.previous === id) data.previous = null;
      save();
      return n !== data.adapters.length;
    },
    clear() { data = { adapters: [], active: null, previous: null }; save(); }
  };
}
