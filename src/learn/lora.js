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

/**
 * What the fine-tune page shows, in one word: 'ready' (the machine can train now), 'needs_gpu' (no graphics card
 * that can train; the dataset can still be exported and trained elsewhere), 'needs_examples' (too few approved
 * answers yet). The trainer itself is not bundled: an adapter trained elsewhere is added with registerFile.
 * @param {ReturnType<typeof loraPlan>} plan
 */
export function loraState(plan) {
  const r = plan?.reasons || [];
  if (r.includes('no_gpu') || r.includes('gpu_too_small') || r.includes('model_too_big')) return 'needs_gpu';
  if (r.includes('few_examples')) return 'needs_examples';
  if (r.includes('low_disk')) return 'needs_disk';
  return 'ready';
}

/**
 * Writes the dataset (train.jsonl, test.jsonl) of the approved examples into a folder, for a trainer on this
 * machine or another one (llama.cpp finetune, Unsloth, Axolotl, MLX all read chat format JSONL).
 * @param {Array<{ prompt: string, answer: string }>} examples
 * @param {string} dir
 * @returns {{ dir: string, train: string, test: string, counts: { train: number, test: number }, bytes: number }}
 */
export function exportDataset(examples, dir, o = {}) {
  const ds = buildDataset(examples, o);
  fs.mkdirSync(dir, { recursive: true });
  const train = path.join(dir, 'train.jsonl');
  const test = path.join(dir, 'test.jsonl');
  const testText = ds.test.map((t) => JSON.stringify({ messages: [{ role: 'user', content: t.prompt }, { role: 'assistant', content: t.answer }] })).join('\n');
  fs.writeFileSync(train, ds.train);
  fs.writeFileSync(test, testText ? `${testText}\n` : '');
  return { dir, train, test, counts: ds.counts, bytes: Buffer.byteLength(ds.train) + Buffer.byteLength(testText) };
}

const GGUF_TYPES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

/**
 * Reads the metadata of a GGUF file (only the key and value pairs, not the tensors), enough to tell a LoRA
 * adapter (general.type = "adapter", adapter.type = "lora") from a whole model.
 * @param {Uint8Array} buf the first bytes of the file (the metadata comes first; 1 MB is plenty for an adapter)
 * @returns {{ version: number, tensors: number, meta: Record<string, any> }}
 */
export function ggufMeta(buf) {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 24 || b.toString('latin1', 0, 4) !== 'GGUF') throw fail('bad_file', 'This is not a GGUF file.');
  let at = 4;
  const need = (n) => { if (at + n > b.length) throw fail('bad_file', 'The GGUF metadata is cut or too large.'); };
  const u32 = () => { need(4); const v = b.readUInt32LE(at); at += 4; return v; };
  const u64 = () => { need(8); const v = Number(b.readBigUInt64LE(at)); at += 8; return v; };
  const str = () => { const n = u64(); if (n > 1e6) throw fail('bad_file', 'A GGUF text is too long.'); need(n); const s = b.toString('utf8', at, at + n); at += n; return s; };
  const value = (t) => {
    if (t === 8) return str();
    if (t === 9) {
      const et = u32();
      const n = u64();
      if (n > 1e6) throw fail('bad_file', 'A GGUF list is too long.');
      const out = [];
      for (let i = 0; i < n; i++) { const v = value(et); if (out.length < 64) out.push(v); }
      return out;
    }
    const size = GGUF_TYPES[t];
    if (!size) throw fail('bad_file', `Unknown GGUF value type ${t}.`);
    need(size);
    let v;
    if (t === 0) v = b.readUInt8(at); else if (t === 1) v = b.readInt8(at); else if (t === 2) v = b.readUInt16LE(at); else if (t === 3) v = b.readInt16LE(at);
    else if (t === 4) v = b.readUInt32LE(at); else if (t === 5) v = b.readInt32LE(at); else if (t === 6) v = b.readFloatLE(at); else if (t === 7) v = b.readUInt8(at) !== 0;
    else if (t === 10) v = Number(b.readBigUInt64LE(at)); else if (t === 11) v = Number(b.readBigInt64LE(at)); else v = b.readDoubleLE(at);
    at += size;
    return v;
  };
  const version = u32();
  if (version < 2 || version > 3) throw fail('bad_file', `GGUF version ${version} is not supported.`);
  const tensors = u64();
  const kvs = u64();
  if (kvs > 100000) throw fail('bad_file', 'The GGUF metadata is too large.');
  const meta = {};
  for (let i = 0; i < kvs; i++) { const k = str(); meta[k] = value(u32()); }
  return { version, tensors, meta };
}

/**
 * Checks an adapter file before it is added: a GGUF LoRA adapter, and its SHA-256.
 * @param {string} file
 * @returns {Promise<{ file: string, bytes: number, sha256: string, alpha: number|null, arch: string|null, tensors: number }>}
 */
export async function checkAdapterFile(file) {
  const abs = path.resolve(String(file || ''));
  let st;
  try { st = fs.statSync(abs); } catch { throw fail('not_found', 'The adapter file does not exist.'); }
  if (!st.isFile()) throw fail('bad_file', 'The adapter must be a file.');
  const fd = fs.openSync(abs, 'r');
  let head;
  try { head = Buffer.alloc(Math.min(st.size, 4 * 1024 * 1024)); fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
  const g = ggufMeta(head);
  if (g.meta['general.type'] !== 'adapter' || String(g.meta['adapter.type'] || '').toLowerCase() !== 'lora') throw fail('not_adapter', 'This GGUF file is a model, not a LoRA adapter.');
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256');
  await new Promise((resolve, reject) => fs.createReadStream(abs).on('data', (d) => h.update(d)).on('end', resolve).on('error', reject));
  return { file: abs, bytes: st.size, sha256: h.digest('hex'), alpha: typeof g.meta['adapter.lora.alpha'] === 'number' ? g.meta['adapter.lora.alpha'] : null, arch: g.meta['general.architecture'] || null, tensors: g.tensors };
}
