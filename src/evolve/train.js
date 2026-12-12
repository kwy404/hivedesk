// LoRA training inside the loop, on the existing path of src/learn/lora.js: the plan says whether this PC can
// train (a capable GPU, enough verified examples, disk), the dataset is the verified traces plus the answers the
// person liked (chat format JSONL with a held out part), an installed trainer runs it, and the new adapter is
// A/B tested on the held out part before it may be promoted. Nothing trains on a PC that cannot, and an
// adapter that could not be A/B tested is never promoted.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { loraPlan, loraState, buildDataset, exportDataset, scoreModel, checkAdapterFile } from '../learn/lora.js';
import { MARGIN } from './optimize.js';

const exe = (n) => (process.platform === 'win32' ? `${n}.exe` : n);

/**
 * The trainer on this PC: llama.cpp's finetune tool next to an installed llama.cpp build, or a command the person
 * set in HIVEDESK_LORA_TRAINER (it gets: --train <jsonl> --base <gguf> --out <adapter.gguf>). Null when none.
 * @param {{ home: string, env?: Record<string, string | undefined> }} o
 */
export function findTrainer(o) {
  const env = o.env || process.env;
  if (env.HIVEDESK_LORA_TRAINER) return { kind: 'command', bin: env.HIVEDESK_LORA_TRAINER };
  const dir = path.join(o.home, 'runtime');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const n of names.filter((x) => x.startsWith('llama-'))) {
    for (const sub of ['', 'bin', 'build/bin']) {
      const p = path.join(dir, n, sub, exe('llama-finetune'));
      if (fs.existsSync(p)) return { kind: 'llama-finetune', bin: p };
    }
  }
  return null;
}

/** The command line of a trainer. */
export function trainerArgs(trainer, { train, base, out }) {
  if (trainer.kind === 'llama-finetune') return ['-m', base, '-f', train, '--lora-out', out, '--epochs', '2', '-c', '1024', '-b', '32'];
  return ['--train', train, '--base', base, '--out', out];
}

/**
 * One training step of a cycle.
 * @param {{ home: string, traces: Array<{ prompt: string, answer: string }>, liked?: Array<{ prompt: string, answer: string }>, hardware?: any, model?: { id?: string, paramsB?: number, path?: string } | null,
 *   adapters: ReturnType<import('../learn/lora.js').createAdapters>, askBase?: (p: string) => Promise<string>, askWith?: (adapterFile: string) => ((p: string) => Promise<string>) | null,
 *   trainer?: { kind: string, bin: string } | null, exec?: Function, meter?: any, signal?: AbortSignal }} o
 * @returns {Promise<{ state: string, reasons?: string[], adapter?: string, before?: number|null, after?: number|null, promoted?: boolean, why?: string }>}
 */
export async function trainStep(o) {
  const examples = [...(o.traces || []), ...(o.liked || [])].filter((e) => e?.prompt && e?.answer);
  const plan = loraPlan({ hardware: o.hardware || {}, examples: examples.length, model: o.model || {} });
  const state = loraState(plan);
  if (!plan.eligible) return { state, reasons: plan.reasons };
  const trainer = o.trainer === undefined ? findTrainer({ home: o.home }) : o.trainer;
  if (!trainer) return { state: 'needs_trainer', reasons: ['no_trainer'] };
  if (!o.model?.path) return { state: 'needs_model', reasons: ['no_model_file'] };
  const dir = path.join(o.home, 'evolve', 'lora', `run-${Date.now().toString(36)}`);
  const ds = exportDataset(examples, dir);
  const { test } = buildDataset(examples);
  const out = path.join(dir, 'adapter.gguf');
  const run = o.exec || ((bin, args) => new Promise((resolve, reject) => execFile(bin, args, { windowsHide: true, timeout: 6 * 3600_000, maxBuffer: 1 << 22, signal: o.signal }, (err) => (err ? reject(err) : resolve()))));
  try { await run(trainer.bin, trainerArgs(trainer, { train: ds.train, base: o.model.path, out })); } catch (err) { return { state: 'train_failed', why: String(err.message || err).slice(0, 200) }; }
  const chk = await checkAdapterFile(out).catch((err) => ({ ok: false, error: err.message }));
  if (chk && chk.ok === false) return { state: 'bad_adapter', why: String(chk.error || 'not a LoRA adapter') };
  const withAdapter = o.askWith ? o.askWith(out) : null;
  if (!withAdapter || !o.askBase || !test.length) {
    o.adapters.register({ file: out, base: o.model.id || path.basename(o.model.path), examples: examples.length });
    return { state: 'trained_untested', adapter: out, promoted: false, why: 'the adapter could not be A/B tested here, so it is kept off' };
  }
  const before = (await scoreModel(o.askBase, test, { signal: o.signal })).score;
  const after = (await scoreModel(withAdapter, test, { signal: o.signal })).score;
  const a = o.adapters.register({ file: out, base: o.model.id || path.basename(o.model.path), examples: examples.length, before, after });
  if (after != null && before != null && after > before + MARGIN * 100) {
    o.adapters.activate(a.id);
    return { state: 'promoted', adapter: a.id, before, after, promoted: true };
  }
  return { state: 'rejected', adapter: a.id, before, after, promoted: false, why: `held out score ${after} against ${before}` };
}
