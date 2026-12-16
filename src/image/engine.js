// The local picture engine: stable-diffusion.cpp, installed with consent, one job at a time.
//   status()                 build and models for this machine, what is installed, the queue
//   install({ id, yes })     without yes: what would be downloaded (size, source, license); with yes: download it
//   generate(d)              prompt to pictures (count 1 to 4)
//   edit(d)                  img2img, inpaint, remove, outpaint, variations, instruct ("change only this"), detail (face
//                            restoration of a marked area: cropped, redrawn larger at a low strength, blended back)
//   upscale(d)               4 times larger with Real-ESRGAN
//   addManual({ id, files }) registers files the user downloaded for a model whose license forbids an automatic download
//   cancel({ jobId })        stop the running job (or drop a waiting one)
//   list(), get(id), remove(id), filePath(id)
// Every job passes checkContent (src/policy/content.js) first: a blocked prompt returns the refusal and
// the sd program is never started. Live frames: image.progress, image.done, image.error, image.download.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { detectHardware, formatBytes } from '../brain/hardware.js';
import { downloadModel } from '../brain/models.js';
import { ConsentStore } from '../brain/catalog/consent.js';
import { checkContent as policyCheck, refusalKey } from '../policy/content.js';
import { ALL, MODELS, INPAINT, UPSCALERS, EDITORS, MANUAL, ASPECTS, byId, chooseImageModel, chooseEditor, dimensions, estimateSeconds, estimateUpscale, fitsMachine, gpuMemory, totalBytes } from './catalog.js';
import { SD_RELEASE, buildBytes, installSd, sdInstalled, sdPlatformKey } from './release.js';
import { buildSdArgs } from './args.js';
import { createProgressParser } from './progress.js';
import { Gallery, newId, validId } from './gallery.js';
import { cropRgba, decodePng, encodePng, expandCanvas, imageSize, isPng, pasteFeathered, resizeRgba } from './png.js';
import { parseEditRequest, classifyEdit, instructPrompt, fallbackPlan, autoMask, meanLuma, isDarker, toneShift } from './wordedit.js';

export class ImageError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/** Neutral fill for "remove object": what the model paints where the selection was. */
export const REMOVE_PROMPT = 'clean empty background, seamless continuation of the surroundings, natural texture';
export const REMOVE_NEGATIVE = 'person, object, text, watermark, logo, frame';
/** The detail pass (face restoration): what the model is asked for inside the marked area. */
export const DETAIL_PROMPT = 'detailed natural face, sharp eyes, clean skin texture, well formed features, high quality';
export const DETAIL_NEGATIVE = 'deformed face, blurry eyes, asymmetric eyes, extra teeth, distorted, low quality';
export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_COUNT = 4;

/** Bytes of a data URL (PNG or JPEG) or of a base64 string. */
export function decodeDataUrl(s) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(s || ''));
  if (!m) throw new ImageError('bad_request', 'the picture must be a PNG or JPEG data URL');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_INPUT_BYTES) throw new ImageError('bad_request', 'the picture is larger than 20 MB');
  if (!imageSize(buf)) throw new ImageError('bad_request', 'the picture must be a PNG or JPEG');
  return buf;
}

/** The longest side a model makes well; bigger inputs are worked on at this size. */
const maxSide = (model) => Math.max(...(model.sizes || [512]));

/** Work size for an input picture: the same shape, multiples of 64, no side over the model's size. */
export function workSize(model, w, h) {
  const cap = maxSide(model);
  const k = Math.min(1, cap / Math.max(w, h));
  const r64 = (v) => Math.max(64, Math.round(v / 64) * 64);
  return { width: r64(w * k), height: r64(h * k) };
}

/**
 * @param {{ home: string, bus?: { live: Function, emit?: Function }, hardware?: () => Promise<object>, fetchImpl?: typeof fetch,
 *   spawnImpl?: typeof spawn, checkContent?: typeof policyCheck, release?: object, platformKey?: string | null, binary?: string,
 *   killDelayMs?: number }} o
 */
export function createImageEngine(o) {
  const home = o.home;
  const bus = o.bus || { live() {}, emit() {} };
  const check = o.checkContent || policyCheck;
  const release = o.release || SD_RELEASE;
  const gallery = new Gallery(home);
  const modelsDir = path.join(home, 'models', 'image');
  const settingsFile = path.join(home, 'images', 'settings.json');
  const timingFile = path.join(home, 'images', 'timing.json');
  const consent = new ConsentStore(home);
  const downloads = new Map();
  const queue = [];
  let running = null;
  let hw = null;
  const hardware = async () => { hw ||= await (o.hardware ? o.hardware() : detectHardware({ home })).catch(() => ({})); return hw; };

  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeJson = (f, v) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); } catch { /* read only */ } };
  const settings = () => readJson(settingsFile, {});

  // A graphics build that crashed once (old driver, missing runtime library, a lost device) is set aside for the
  // CPU build, which is slower but always draws; the mark lives next to the settings and a new build clears it.
  const gpuFailFile = path.join(path.dirname(settingsFile), 'gpu-failed.json');
  const cpuKey = (h) => sdPlatformKey({ ...h, gpu: null }, release);
  const gpuFailed = () => readJson(gpuFailFile, null)?.tag === release.tag;
  const keyFor = (h) => (o.platformKey !== undefined ? o.platformKey : gpuFailed() ? cpuKey(h) : sdPlatformKey(h, release));
  const binary = (h) => o.binary || sdInstalled(home, keyFor(h), release);
  const manualPaths = (id) => settings().manual?.[id] || null;
  const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
  const installed = (m) => {
    if (m.manual) { const p = manualPaths(m.id); return !!p && m.roles.every((r) => isFile(p[r])); }
    return m.files.every((f) => { try { return fs.statSync(path.join(modelsDir, f.file)).size === f.bytes; } catch { return false; } });
  };
  /** A model of the manual list as a usable model (its files are the paths the user gave). */
  function manualModel(id) {
    const e = MANUAL.find((x) => x.id === id);
    if (!e) return null;
    const defaults = { size: 1024, steps: 20, cfg: 1, sampler: 'euler', ...(e.defaults || {}) };
    return { ...e, manual: true, tier: 'manual', minVramBytes: 0, minRamBytes: 0, defaults, sizes: [defaults.size], cost: { stepSeconds: 3, loadSeconds: 30, basePixels: 1048576 }, files: [] };
  }
  const consentModel = (m) => ({ id: `image:${m.id}`, files: m.files, bytes: totalBytes(m), license: m.license });
  const pathsOf = (m) => (m.manual
    ? { ...manualPaths(m.id), loraDir: modelsDir }
    : Object.fromEntries([...m.files.map((f) => [f.role, path.join(modelsDir, f.file)]), ['loraDir', modelsDir]]));

  function measured(id) { return readJson(timingFile, {})[id] || null; }
  function recordTiming(model, { ms, steps, width, height, secondsPerStep }) {
    if (!steps || !secondsPerStep) return;
    const px = (width * height) / (model.cost.basePixels || 262144);
    const step = secondsPerStep / px;
    const load = Math.max(0, ms / 1000 - steps * secondsPerStep);
    const all = readJson(timingFile, {});
    const prev = all[model.id];
    const n = Math.min(10, (prev?.n || 0) + 1);
    all[model.id] = prev
      ? { stepSeconds: prev.stepSeconds + (step - prev.stepSeconds) / n, loadSeconds: prev.loadSeconds + (load - prev.loadSeconds) / n, n }
      : { stepSeconds: step, loadSeconds: load, n: 1 };
    writeJson(timingFile, all);
  }

  /** The generation model: the user's choice when installed, else the recommended one, else any installed. */
  async function currentModel() {
    const h = await hardware();
    const want = byId(settings().model) || manualModel(settings().model);
    if (want && (MODELS.includes(want) || (want.manual && want.kind === 'generate')) && installed(want)) return want;
    const rec = chooseImageModel(h).model;
    if (installed(rec)) return rec;
    return MODELS.find(installed) || null;
  }

  /** The instruction editor: the user's choice when installed, else the one for this machine, else any installed. */
  async function currentEditor() {
    const h = await hardware();
    const want = byId(settings().editor) || manualModel(settings().editor);
    if (want && (EDITORS.includes(want) || (want.manual && want.kind === 'edit')) && installed(want)) return want;
    const rec = chooseEditor(h)?.model;
    if (rec && installed(rec)) return rec;
    return EDITORS.find(installed) || MANUAL.map((x) => manualModel(x.id)).find((x) => x.kind === 'edit' && installed(x)) || null;
  }

  /** Offload weights to RAM when the files are larger than the GPU memory (slower, but it runs). */
  const offloadFor = (h, m) => !!m.defaults?.offload || (gpuMemory(h) > 0 && !m.manual && totalBytes(m) > gpuMemory(h) * 0.9);

  const fileInfo = (m) => ({ bytes: totalBytes(m), size: formatBytes(totalBytes(m)), files: m.files.map((f) => ({ file: f.file, bytes: f.bytes, repo: f.repo, license: f.license })) });

  async function status() {
    const h = await hardware();
    const key = keyFor(h);
    const rec = chooseImageModel(h);
    const bin = binary(h);
    const cur = await currentModel();
    const editor = await currentEditor();
    const recEditor = chooseEditor(h);
    const describe = (m, extra = {}) => ({
      id: m.id, name: m.name, tier: m.tier, family: m.family, license: m.license, ...fileInfo(m),
      installed: installed(m), consented: consent.has(consentModel(m)), downloading: downloads.get(m.id)?.progress || null, ...extra
    });
    const est = (m) => Object.fromEntries((m.sizes || [512]).map((s) => [s, estimateSeconds(m, h, { ...dimensions(s), steps: m.defaults.steps, measured: measured(m.id) })]));
    return {
      available: !!key || !!o.binary,
      platform: key,
      hardware: { os: h.os || process.platform, gpu: h.gpu ? { name: h.gpu.name, backend: h.gpu.backend || null, vramBytes: h.gpu.vramBytes || null } : null, ramBytes: h.ramBytes || null, cpus: h.cpus || null },
      runtime: {
        installed: !!bin, tag: release.tag, source: release.source, license: 'MIT', bytes: key ? buildBytes(key, release) : 0,
        size: key ? formatBytes(buildBytes(key, release)) : null, downloading: downloads.get('runtime')?.progress || null
      },
      recommended: { id: rec.model.id, reason: rec.reason },
      model: cur?.id || null,
      ready: !!bin && !!cur,
      models: MODELS.map((m) => describe(m, { recommended: m.id === rec.model.id, selected: m.id === cur?.id, sizes: m.sizes, defaults: m.defaults, estimate: est(m), fits: m.tier === 'light' || fitsMachine(m, h) })),
      inpaint: INPAINT.map((m) => describe(m, { estimate: est(m) })),
      upscalers: UPSCALERS.map((m) => describe(m, { scale: m.scale })),
      editors: EDITORS.map((m) => describe(m, { recommended: m.id === recEditor?.model.id, selected: m.id === editor?.id, maxRefs: m.maxRefs, estimate: est(m), fits: fitsMachine(m, h) })),
      manual: MANUAL.map((m) => ({ id: m.id, name: m.name, kind: m.kind, family: m.family, roles: m.roles, license: m.license, note: m.note, maxRefs: m.maxRefs || 0, added: installed(manualModel(m.id)) })),
      editor: editor?.id || null,
      recommendedEditor: recEditor ? { id: recEditor.model.id, reason: recEditor.reason } : null,
      capabilities: {
        instruct: !!editor, multiRef: editor?.maxRefs || 0, upscale: UPSCALERS.some(installed), inpaintModel: INPAINT.some(installed),
        // face restoration is the detail pass on an area the user marks (no automatic face detector here)
        faceRestore: 'region'
      },
      aspects: ASPECTS,
      queue: { running: running ? publicJob(running) : null, waiting: queue.map(publicJob) }
    };
  }

  const publicJob = (j) => ({ jobId: j.id, kind: j.kind, mode: j.mode, count: j.tasks.length, index: j.index, progress: j.progress, estimate: j.estimate });

  /** What an install would download (nothing already there), without starting it. */
  async function plan(id) {
    const h = await hardware();
    const key = keyFor(h);
    if (id && MANUAL.some((x) => x.id === id)) throw new ImageError('bad_request', 'this model cannot be downloaded automatically: add its files by hand');
    const m = id ? byId(id) : chooseImageModel(h).model;
    if (!m) throw new ImageError('not_found', 'no such picture model');
    const items = [];
    if (!binary(h)) {
      if (!key) throw new ImageError('unavailable', 'the picture engine has no build for this computer');
      items.push({ id: 'runtime', name: `stable-diffusion.cpp ${release.tag}`, bytes: buildBytes(key, release), size: formatBytes(buildBytes(key, release)), source: release.source, license: 'MIT' });
    }
    if (!installed(m)) items.push({ id: m.id, name: m.name, bytes: totalBytes(m), size: formatBytes(totalBytes(m)), source: [...new Set(m.files.map((f) => `https://huggingface.co/${f.repo}`))].join(' '), license: m.license.name, licenseUrl: m.license.url });
    const bytes = items.reduce((n, x) => n + x.bytes, 0);
    return { model: m, key, items, bytes };
  }

  async function install(d = {}) {
    const p = await plan(d.id ? String(d.id) : null);
    const out = { id: p.model.id, items: p.items, bytes: p.bytes, size: formatBytes(p.bytes) };
    if (!p.items.length) return { ...out, installed: true };
    if (d.yes !== true) return { ...out, needsConsent: true };
    if (downloads.has(p.model.id) || downloads.has('runtime')) return { ...out, downloading: true };
    consent.grant(consentModel(p.model), 'card');
    const ctrl = new AbortController();
    const job = { ctrl, progress: { received: 0, total: p.bytes, bps: 0 } };
    const ids = p.items.map((x) => x.id);
    for (const id of ids) downloads.set(id, job);
    let base = 0;
    const onProgress = (pr) => {
      job.progress = { received: base + pr.received, total: p.bytes, bps: pr.bps || 0 };
      bus.live('image.download', { id: p.model.id, ...job.progress });
    };
    job.promise = (async () => {
      if (ids.includes('runtime')) {
        await installSd(home, p.key, { consented: true, fetchImpl: o.fetchImpl, signal: ctrl.signal, release, onProgress });
        base += buildBytes(p.key, release);
      }
      if (ids.includes(p.model.id)) {
        await downloadModel({ id: `image:${p.model.id}`, name: p.model.name, files: p.model.files, bytes: totalBytes(p.model) }, { home, dir: modelsDir, fetchImpl: o.fetchImpl, signal: ctrl.signal, onProgress });
      }
    })()
      .then(() => {
        bus.live('image.download', { id: p.model.id, received: p.bytes, total: p.bytes, done: true });
        bus.emit?.('image.installed', { id: p.model.id });
      })
      .catch((err) => bus.live('image.download', { id: p.model.id, error: String(err.message || err), code: err.code || 'failed', ...(err.hint ? { hint: err.hint } : {}) }))
      .finally(() => { for (const id of ids) downloads.delete(id); });
    return { ...out, downloading: true };
  }

  function select(d = {}) {
    const id = String(d.id || '');
    const m = byId(id) || manualModel(id);
    if (m && (EDITORS.includes(m) || (m.manual && m.kind === 'edit'))) {
      if (m.manual && !installed(m)) throw new ImageError('bad_request', 'add the files of this model first');
      writeJson(settingsFile, { ...settings(), editor: m.id });
      return { editor: m.id };
    }
    if (!m || !(MODELS.includes(m) || m.manual)) throw new ImageError('bad_request', 'unknown picture model');
    if (m.manual && !installed(m)) throw new ImageError('bad_request', 'add the files of this model first');
    writeJson(settingsFile, { ...settings(), model: m.id });
    return { model: m.id };
  }

  /**
   * Registers files the user downloaded by hand for a model of the manual list (its license does not allow an
   * automatic download). Every role needs an existing file given by its full path.
   * @param {{ id: string, files: Record<string, string> }} d
   */
  function addManual(d = {}) {
    const entry = MANUAL.find((x) => x.id === String(d.id || ''));
    if (!entry) throw new ImageError('bad_request', 'unknown model');
    const files = {};
    for (const role of entry.roles) {
      const f = String(d.files?.[role] || '');
      if (!f || !path.isAbsolute(f) || !isFile(f)) throw new ImageError('bad_request', `pick the ${role} file (a full path to a file on this computer)`);
      files[role] = f;
    }
    const all = settings();
    writeJson(settingsFile, { ...all, manual: { ...(all.manual || {}), [entry.id]: files } });
    return { id: entry.id, added: true };
  }

  function removeManual(d = {}) {
    const all = settings();
    const id = String(d.id || '');
    if (!all.manual?.[id]) return { removed: false };
    const manual = { ...all.manual };
    delete manual[id];
    const next = { ...all, manual };
    if (next.model === id) delete next.model;
    if (next.editor === id) delete next.editor;
    writeJson(settingsFile, next);
    return { removed: true };
  }

  // ---- inputs ----

  /** The input picture of an edit: a gallery id or a data URL (an upload, kept in the gallery as fromPhoto). */
  function resolveInput(d) {
    if (d.imageId) {
      const rec = gallery.get(String(d.imageId));
      const file = gallery.filePath(String(d.imageId));
      if (!rec || !file) throw new ImageError('not_found', 'no such picture in the gallery');
      return { file, rec, fromPhoto: !!rec.fromPhoto, buf: null };
    }
    if (d.image) {
      const buf = decodeDataUrl(d.image);
      return { file: null, rec: null, fromPhoto: d.generated === true ? false : true, buf };
    }
    throw new ImageError('bad_request', 'pick a picture first');
  }

  /**
   * Reference pictures (gallery ids or data URLs) as files; uploads are kept in the gallery as photos.
   * @returns {Array<{ file: string, id: string, fromPhoto: boolean }>}
   */
  function resolveRefs(list, max) {
    const out = [];
    for (const x of (Array.isArray(list) ? list : []).slice(0, Math.max(0, max))) {
      const one = typeof x === 'string' && validId(x) ? resolveInput({ imageId: x }) : resolveInput(typeof x === 'string' ? { image: x } : x || {});
      if (one.file) { out.push({ file: one.file, id: one.rec.id, fromPhoto: one.fromPhoto }); continue; }
      const id = newId();
      gallery.add(id, one.buf, { mode: 'upload', fromPhoto: one.fromPhoto, ...(imageSize(one.buf) || {}) });
      out.push({ file: gallery.filePath(id), id, fromPhoto: one.fromPhoto });
    }
    return out;
  }

  /** The editor or a needs_install error that names the one for this machine (and the plain fallback). */
  async function needEditor() {
    const h = await hardware();
    if (!binary(h)) throw new ImageError('needs_install', 'the picture engine is not installed yet', { needsInstall: true });
    const m = await currentEditor();
    if (m) return { h, model: m };
    const rec = chooseEditor(h);
    throw new ImageError('needs_install', rec ? 'the editor that keeps the rest of the picture is not installed yet' : 'this computer has no graphics card strong enough for the editor that keeps the rest of the picture',
      { needsInstall: true, id: rec?.model.id || null, fallback: 'img2img' });
  }

  function refusal(prompt, withPhoto) {
    const r = check(String(prompt || ''), { kind: 'image', withPhoto: !!withPhoto });
    return r.blocked ? { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) } : null;
  }

  // ---- the queue ----

  function enqueue(job) {
    job.progress = { phase: 'waiting', fraction: 0 };
    job.index = 0;
    job.results = [];
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    job.promise.catch(() => {});
    queue.push(job);
    pump();
    return job;
  }

  function pump() {
    if (running || !queue.length) return;
    running = queue.shift();
    const job = running;
    runJob(job)
      .then((images) => { bus.live('image.done', { jobId: job.id, images }); job.resolve(images); })
      .catch((err) => {
        const code = job.cancelled ? 'cancelled' : err.code || 'failed';
        bus.live('image.error', { jobId: job.id, code, message: String(err.message || err), ...(err.hint ? { hint: err.hint } : {}) });
        job.reject(Object.assign(err, { code }));
      })
      .finally(() => { if (job.cleanup) job.cleanup(); running = null; pump(); });
  }

  async function runJob(job) {
    const h = await hardware();
    let bin = binary(h);
    if (!bin) throw new ImageError('needs_install', 'the picture engine is not installed yet');
    const started = Date.now();
    gallery.ensure();
    for (let i = 0; i < job.tasks.length; i++) {
      if (job.cancelled) throw new ImageError('cancelled', 'stopped');
      job.index = i;
      const t = job.tasks[i];
      const id = newId();
      const out = path.join(gallery.tmp, `${id}.png`);
      const t0 = Date.now();
      let r;
      try {
        r = await runSd(job, bin, buildSdArgs({ ...t.args, output: out }), t.kind === 'upscale' ? 'upscale' : 'generate', i);
      } catch (err) {
        // A crash of the graphics build: the CPU build takes over (toCpu). Out of graphics memory (a small or shared
        // GPU, a Mac VM): once more with the weights kept in RAM and the
        // decoder in tiles, which fits far smaller cards; only a second failure reaches the person.
        if (err.code === 'failed' && !job.cancelled && (await toCpu(job, h, i))) {
          bin = binary(h);
          r = await runSd(job, bin, buildSdArgs({ ...t.args, output: out }), t.kind === 'upscale' ? 'upscale' : 'generate', i);
          r.viaCpu = true;
        } else if (err.code !== 'out_of_memory' || job.cancelled || (t.args.offload && t.args.vaeTiling)) throw err;
        else {
          bus.live('image.progress', { jobId: job.id, index: i, count: job.tasks.length, phase: 'retry_low_memory', fraction: i / job.tasks.length });
          r = await runSd(job, bin, buildSdArgs({ ...t.args, offload: true, vaeTiling: true, output: out }), t.kind === 'upscale' ? 'upscale' : 'generate', i);
        }
      }
      if (!fs.existsSync(out)) throw new ImageError('failed', r.error || 'the picture engine finished without a picture');
      if (t.post) t.post(out);
      const ms = Date.now() - t0;
      if (t.model && t.kind !== 'upscale') recordTiming(t.model, { ms, steps: t.args.steps, width: t.args.width, height: t.args.height, secondsPerStep: r.secondsPerStep });
      const rec = gallery.add(id, out, { ...t.meta, ms });
      job.results.push(rec);
      bus.live('image.progress', { jobId: job.id, index: i, count: job.tasks.length, phase: 'saved', fraction: (i + 1) / job.tasks.length, imageId: id });
    }
    job.totalMs = Date.now() - started;
    return job.results;
  }

  /** The graphics build failed: once, install the CPU build (small) and use it from now on. False when no way. */
  async function toCpu(job, h, index) {
    if (o.binary || o.platformKey !== undefined || gpuFailed()) return false;
    const key = cpuKey(h);
    if (!key || key === sdPlatformKey(h, release)) return false;
    bus.live('image.progress', { jobId: job.id, index, count: job.tasks.length, phase: 'retry_cpu', fraction: index / job.tasks.length });
    try {
      await installSd(home, key, { consented: true, release, fetchImpl: o.fetchImpl, onProgress: (p) => bus.live('image.progress', { jobId: job.id, index, count: job.tasks.length, phase: 'retry_cpu', fraction: index / job.tasks.length, received: p?.received, total: p?.total }) });
    } catch { return false; }
    writeJson(gpuFailFile, { tag: release.tag, at: Date.now(), from: sdPlatformKey(h, release) });
    return !!sdInstalled(home, key, release);
  }

  function runSd(job, bin, args, kind, index) {
    return new Promise((resolve, reject) => {
      const sp = o.spawnImpl || spawn;
      let child;
      try {
        child = sp(bin, args, { cwd: fs.existsSync(modelsDir) ? modelsDir : home, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        reject(new ImageError('failed', `could not start the picture engine: ${err.message}`));
        return;
      }
      job.child = child;
      let sps = null;
      const parser = createProgressParser({
        kind,
        onProgress: (p) => {
          if (p.phase === 'sampling' && p.secondsPerStep) sps = p.secondsPerStep;
          const count = job.tasks.length;
          job.progress = { ...p, fraction: (index + p.fraction) / count };
          bus.live('image.progress', { jobId: job.id, index, count, ...p, fraction: Number(((index + p.fraction) / count).toFixed(4)) });
        }
      });
      child.stdout?.on('data', (c) => parser.push(c));
      child.stderr?.on('data', (c) => parser.push(c));
      child.on('error', (err) => {
        job.child = null;
        reject(new ImageError(err.code === 'ENOENT' ? 'needs_install' : 'failed', `could not start the picture engine: ${err.message}`));
      });
      child.on('close', (code, signal) => {
        parser.end();
        job.child = null;
        if (job.cancelled) return reject(new ImageError('cancelled', 'stopped'));
        if (code !== 0) {
          const msg = parser.lastError || `the picture engine stopped (${signal || `exit code ${code}`})`;
          const mem = /out of memory|alloc|cudaMalloc|ErrorOutOfDeviceMemory|buffer is nil|ggml_metal_synchronize|command buffer \d+ failed/i.test(parser.tail(40));
          return reject(new ImageError(mem ? 'out_of_memory' : 'failed', msg, mem ? { hint: 'Try a smaller size, or close other programs that use the graphics card.' } : { log: parser.tail(20) }));
        }
        resolve({ secondsPerStep: sps, error: parser.lastError });
      });
    });
  }

  function kill(child) {
    if (!child) return;
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    const t = setTimeout(() => { try { if (child.exitCode == null) child.kill('SIGKILL'); } catch { /* gone */ } }, o.killDelayMs ?? 3000);
    t.unref?.();
  }

  function cancel(d = {}) {
    const id = d.jobId ? String(d.jobId) : null;
    let n = 0;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (!id || queue[i].id === id) {
        const j = queue.splice(i, 1)[0];
        j.cancelled = true;
        j.reject(new ImageError('cancelled', 'stopped'));
        bus.live('image.error', { jobId: j.id, code: 'cancelled', message: 'stopped' });
        n++;
      }
    }
    if (running && (!id || running.id === id)) { running.cancelled = true; kill(running.child); n++; }
    if (d.downloads) for (const j of new Set(downloads.values())) j.ctrl.abort();
    return { cancelled: n };
  }

  // ---- jobs ----

  async function needReady() {
    const h = await hardware();
    // The Mac build draws with Metal only; a virtual Mac's Metal cannot hold the model (src/brain/hardware.js).
    if (h.virtualGpu && (h.os || process.platform) === 'darwin') throw new ImageError('virtual_gpu', 'this Mac runs as a virtual machine and its graphics chip cannot make pictures', { hint: 'Pictures work on a Mac with its own graphics chip, or through a paired PC.' });
    if (!binary(h)) throw new ImageError('needs_install', 'the picture engine is not installed yet', { needsInstall: true });
    const m = await currentModel();
    if (!m) throw new ImageError('needs_install', 'no picture model is installed yet', { needsInstall: true });
    return { h, model: m };
  }

  const threadsFor = (h) => Math.max(1, h.cpu?.cores || Math.floor((h.cpus || os.cpus().length) / 2) || 1);
  const vaeTiling = (h, w, hgt) => w * hgt > 768 * 768 && gpuMemory(h) < 8e9;
  const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

  /**
   * Prompt to pictures.
   * @param {{ prompt: string, negative?: string, size?: number, aspect?: string, width?: number, height?: number, steps?: number, seed?: number, count?: number, cfg?: number }} d
   */
  async function generate(d = {}) {
    const prompt = String(d.prompt || '').trim();
    if (!prompt) throw new ImageError('bad_request', 'describe the picture first');
    const hasRefs = Array.isArray(d.refs) && d.refs.length > 0;
    // a reference upload is a photo until the window says it was made here (generated: true)
    const refPhoto = hasRefs && d.refs.some((x) => !(typeof x === 'string' && validId(x) && !gallery.get(x)?.fromPhoto) && !(x && x.generated));
    const refused = refusal(`${prompt}\n${d.negative || ''}`, refPhoto);
    if (refused) return refused;
    if (hasRefs) return withRefs(d, prompt);
    const { h, model } = await needReady();
    const size = model.sizes.includes(Number(d.size)) ? Number(d.size) : model.defaults.size;
    const dim = d.width && d.height ? workSize(model, Number(d.width), Number(d.height)) : dimensions(size, d.aspect);
    const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(d.count) || 1)));
    const steps = Math.max(1, Math.min(150, Math.round(Number(d.steps) || model.defaults.steps)));
    const seed0 = Number.isInteger(d.seed) && d.seed >= 0 ? d.seed : randomSeed();
    const tasks = [];
    for (let i = 0; i < count; i++) {
      const seed = (seed0 + i) % 2 ** 31;
      const args = { mode: 'txt2img', model, paths: pathsOf(model), prompt, negative: d.negative, ...dim, steps, cfg: d.cfg, seed, threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height), offload: offloadFor(h, model) };
      tasks.push({ kind: 'generate', model, args, meta: { mode: 'txt2img', prompt, negative: d.negative || undefined, seed, ...dim, steps, cfg: args.cfg ?? model.defaults.cfg, model: model.id, modelName: model.name } });
    }
    const one = estimateSeconds(model, h, { ...dim, steps, measured: measured(model.id) });
    const job = enqueue({ id: newId('job'), kind: 'generate', mode: 'txt2img', tasks, estimate: { seconds: one.seconds * count, low: one.low * count, high: one.high * count, measured: one.measured } });
    return { jobId: job.id, count, estimate: job.estimate, width: dim.width, height: dim.height, model: model.id, seed: seed0, promise: job.promise };
  }

  /**
   * Edits a picture.
   * @param {{ mode: 'img2img'|'inpaint'|'remove'|'outpaint'|'variations', imageId?: string, image?: string, mask?: string, prompt?: string,
   *   negative?: string, strength?: number, grow?: { left?: number, right?: number, top?: number, bottom?: number }, count?: number, seed?: number, steps?: number }} d
   */
  async function edit(d = {}, internal = null) {
    const mode = String(d.mode || '');
    if (!['img2img', 'inpaint', 'remove', 'outpaint', 'variations', 'instruct', 'detail', 'words'].includes(mode)) throw new ImageError('bad_request', 'unknown edit');
    const input = resolveInput(d);
    let prompt = String(d.prompt || '').trim();
    if (mode === 'remove') prompt = prompt || REMOVE_PROMPT;
    if (mode === 'detail') prompt = prompt ? `${prompt}, ${DETAIL_PROMPT}` : DETAIL_PROMPT;
    if (!prompt && mode === 'variations') prompt = input.rec?.prompt || '';
    if (!prompt && mode !== 'outpaint') throw new ImageError('bad_request', 'say what to change');
    const refPhoto = Array.isArray(d.refs) && d.refs.some((x) => !(typeof x === 'string' && validId(x) && !gallery.get(x)?.fromPhoto));
    const refused = refusal(`${prompt}\n${d.negative || ''}`, input.fromPhoto || refPhoto);
    if (refused) return refused;
    if (mode === 'words') return editByWords(d, input, prompt);
    if (mode === 'instruct') return instruct(d, input, prompt, internal);
    if (mode === 'detail') return detail(d, input, prompt);
    const { h, model: genModel } = await needReady();
    const inpaintModel = INPAINT.find(installed);
    const masked = mode === 'inpaint' || mode === 'remove' || mode === 'outpaint';
    const model = masked && inpaintModel ? inpaintModel : genModel;
    gallery.ensure();
    const jobId = newId('job');
    const tmp = (name) => path.join(gallery.tmp, `${jobId}-${name}`);
    const made = [];
    const cleanup = () => { for (const f of made) fs.rmSync(f, { force: true }); };
    // the input, kept in the gallery when it is an upload (so later edits know it is a photo)
    let parent = input.rec?.id;
    let initFile = input.file;
    let srcBuf = input.buf || fs.readFileSync(input.file);
    if (!input.file) {
      parent = newId();
      gallery.add(parent, srcBuf, { mode: 'upload', fromPhoto: input.fromPhoto, ...(imageSize(srcBuf) || {}) });
      initFile = gallery.filePath(parent);
    }
    if (internal?.initBuf) {
      initFile = tmp('pre.png');
      fs.writeFileSync(initFile, internal.initBuf);
      made.push(initFile);
    }
    let size = imageSize(srcBuf);
    let maskFile = null;
    let grow;
    if (mode === 'outpaint') {
      if (!isPng(srcBuf)) throw new ImageError('bad_request', 'expanding the canvas needs a PNG picture');
      grow = {};
      for (const k of ['left', 'right', 'top', 'bottom']) grow[k] = Math.max(0, Math.min(1024, Math.round(Number(d.grow?.[k]) || 0)));
      if (!Object.values(grow).some(Boolean)) throw new ImageError('bad_request', 'pick at least one side to expand');
      const ex = expandCanvas(decodePng(srcBuf), grow);
      initFile = tmp('canvas.png'); maskFile = tmp('mask.png');
      fs.writeFileSync(initFile, ex.image); fs.writeFileSync(maskFile, ex.mask);
      made.push(initFile, maskFile);
      size = { width: ex.width, height: ex.height };
    } else if (mode === 'inpaint' || mode === 'remove') {
      if (!d.mask) throw new ImageError('bad_request', 'select the area to change first');
      const mbuf = decodeDataUrl(d.mask);
      const ms = imageSize(mbuf);
      if (!ms || ms.width !== size.width || ms.height !== size.height) throw new ImageError('bad_request', 'the selection does not match the picture size');
      maskFile = tmp('mask.png');
      fs.writeFileSync(maskFile, mbuf);
      made.push(maskFile);
    }
    const dim = workSize(model, size.width, size.height);
    const sdMode = mode === 'remove' ? 'inpaint' : mode;
    const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(d.count) || (mode === 'variations' ? 4 : 1))));
    const steps = Math.max(1, Math.min(150, Math.round(Number(d.steps) || model.defaults.steps)));
    const seed0 = Number.isInteger(d.seed) && d.seed >= 0 && mode !== 'variations' ? d.seed : randomSeed();
    const negative = mode === 'remove' ? (d.negative || REMOVE_NEGATIVE) : d.negative;
    // the inpainting model repaints the masked area fully; a regular model keeps some of what was there
    const strength = d.strength != null ? Number(d.strength) : mode === 'variations' ? 0.35 : masked ? (model === inpaintModel ? 1 : 0.85) : model.defaults.strength;
    const tasks = [];
    for (let i = 0; i < count; i++) {
      const seed = (seed0 + i) % 2 ** 31;
      const args = { mode: sdMode, model, paths: pathsOf(model), prompt: prompt || 'continue the picture naturally', negative, ...dim, steps, seed, init: initFile, mask: maskFile, strength, threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height), offload: offloadFor(h, model) };
      tasks.push({ kind: 'generate', model, args, post: internal?.post, meta: { mode, prompt, negative: negative || undefined, seed, ...dim, steps, strength, parent, fromPhoto: input.fromPhoto || undefined, model: model.id, modelName: model.name, grow, ...(internal?.meta || {}) } });
    }
    const one = estimateSeconds(model, h, { ...dim, steps: Math.max(1, Math.round(steps * Math.min(1, strength))), measured: measured(model.id) });
    const job = enqueue({ id: jobId, kind: 'edit', mode, tasks, cleanup, estimate: { seconds: one.seconds * count, low: one.low * count, high: one.high * count, measured: one.measured } });
    return { jobId: job.id, count, estimate: job.estimate, width: dim.width, height: dim.height, model: model.id, parent, promise: job.promise };
  }

  /**
   * The detail pass (face restoration, small areas): the marked area plus a margin is cut out, redrawn at the
   * model's size with a low strength (the same face, sharper), scaled back and blended in with a soft edge.
   * @param {{ region: { x: number, y: number, w: number, h: number }, strength?: number, seed?: number, negative?: string }} d
   */
  async function detail(d, input, prompt) {
    const { h, model: genModel } = await needReady();
    const model = genModel;
    const r = d.region || {};
    const srcBuf = input.buf || fs.readFileSync(input.file);
    if (!isPng(srcBuf)) throw new ImageError('bad_request', 'the detail pass needs a PNG picture');
    const img = decodePng(srcBuf);
    const rw = Math.round(Number(r.w)), rh = Math.round(Number(r.h));
    if (!(rw >= 8 && rh >= 8)) throw new ImageError('bad_request', 'mark the face or the area to fix first');
    // a margin of a quarter on each side gives the model the context around the face
    const side = Math.max(rw, rh) * 1.5;
    const cx = Number(r.x) + rw / 2, cy = Number(r.y) + rh / 2;
    const box = cropRgba(img, { x: cx - side / 2, y: cy - side / 2, w: side, h: side });
    const work = workSize(model, box.width, box.height);
    // never smaller than the area itself: the point is to redraw it with more pixels
    const up = Math.max(1, Math.max(work.width / box.width, work.height / box.height));
    const dim = up > 1 ? work : workSize(model, box.width, box.height);
    gallery.ensure();
    const jobId = newId('job');
    const cropFile = path.join(gallery.tmp, `${jobId}-crop.png`);
    fs.writeFileSync(cropFile, encodePng(resizeRgba(box, dim.width, dim.height)));
    let parent = input.rec?.id;
    if (!input.file) {
      parent = newId();
      gallery.add(parent, srcBuf, { mode: 'upload', fromPhoto: input.fromPhoto, ...(imageSize(srcBuf) || {}) });
    }
    const steps = Math.max(1, Math.min(150, Math.round(Number(d.steps) || model.defaults.steps)));
    const strength = Math.max(0.1, Math.min(0.8, Number(d.strength) || 0.35));
    const seed = Number.isInteger(d.seed) && d.seed >= 0 ? d.seed : randomSeed();
    const negative = d.negative || DETAIL_NEGATIVE;
    const post = (out) => {
      const patch = resizeRgba(decodePng(fs.readFileSync(out)), box.width, box.height);
      const merged = pasteFeathered(img, patch, box.x, box.y, Math.max(4, Math.round(Math.min(box.width, box.height) / 8)));
      fs.writeFileSync(out, encodePng(merged));
    };
    const args = { mode: 'img2img', model, paths: pathsOf(model), prompt, negative, ...dim, steps, seed, init: cropFile, strength, threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height), offload: offloadFor(h, model) };
    const tasks = [{ kind: 'generate', model, args, post, meta: { mode: 'detail', prompt, negative, seed, width: img.width, height: img.height, steps, strength, parent, fromPhoto: input.fromPhoto || undefined, model: model.id, modelName: model.name } }];
    const one = estimateSeconds(model, h, { ...dim, steps: Math.max(1, Math.round(steps * strength)), measured: measured(model.id) });
    const job = enqueue({ id: jobId, kind: 'edit', mode: 'detail', tasks, cleanup: () => fs.rmSync(cropFile, { force: true }), estimate: { seconds: one.seconds, low: one.low, high: one.high, measured: one.measured } });
    return { jobId: job.id, count: 1, estimate: job.estimate, width: img.width, height: img.height, model: model.id, parent, promise: job.promise };
  }

  /**
   * A new picture that keeps the person or product of the reference pictures (multi-image reference), made
   * by the instruction editor.
   */
  async function withRefs(d, prompt) {
    const { h, model } = await needEditor();
    const refs = resolveRefs(d.refs, model.maxRefs || 1);
    const size = model.sizes.includes(Number(d.size)) ? Number(d.size) : model.defaults.size;
    const dim = dimensions(size, d.aspect);
    return instructJob({ h, model, refs, prompt, dim, d, mode: 'reference', parent: refs[0]?.id });
  }

  function instructJob({ h, model, refs, prompt, dim, d, mode, parent, internal = null }) {
    const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(d.count) || 1)));
    const steps = Math.max(1, Math.min(150, Math.round(Number(d.steps) || model.defaults.steps)));
    const seed0 = Number.isInteger(d.seed) && d.seed >= 0 ? d.seed : randomSeed();
    const fromPhoto = refs.some((r) => r.fromPhoto) || undefined;
    const tasks = [];
    for (let i = 0; i < count; i++) {
      const seed = (seed0 + i) % 2 ** 31;
      const args = { mode: 'instruct', model, paths: pathsOf(model), prompt, negative: d.negative, ...dim, steps, seed, refs: refs.map((r) => r.file), threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height), offload: offloadFor(h, model) };
      tasks.push({ kind: 'generate', model, args, post: internal?.post, meta: { mode, prompt, negative: d.negative || undefined, seed, ...dim, steps, parent, refs: refs.map((r) => r.id), fromPhoto, model: model.id, modelName: model.name, ...(internal?.meta || {}) } });
    }
    const one = estimateSeconds(model, h, { ...dim, steps, measured: measured(model.id) });
    const job = enqueue({ id: newId('job'), kind: 'edit', mode, tasks, estimate: { seconds: one.seconds * count, low: one.low * count, high: one.high * count, measured: one.measured } });
    return { jobId: job.id, count, estimate: job.estimate, width: dim.width, height: dim.height, model: model.id, parent, seed: seed0, promise: job.promise };
  }

  /**
   * "Change only this" on a picture ("now make the background blue"): the instruction editor gets the picture
   * (and up to its limit of extra reference pictures) and the request; everything else stays.
   */
  async function instruct(d, input, prompt, internal = null) {
    const { h, model } = await needEditor();
    let parent = input.rec?.id;
    let file = input.file;
    const buf = input.buf || fs.readFileSync(input.file);
    if (!file) {
      parent = newId();
      gallery.add(parent, buf, { mode: 'upload', fromPhoto: input.fromPhoto, ...(imageSize(buf) || {}) });
      file = gallery.filePath(parent);
    }
    const extra = resolveRefs(d.refs, Math.max(0, (model.maxRefs || 1) - 1));
    const refs = [{ file, id: parent, fromPhoto: input.fromPhoto }, ...extra];
    const size = imageSize(buf);
    const dim = workSize(model, size.width, size.height);
    return instructJob({ h, model, refs, prompt, dim, d, mode: 'instruct', parent, internal });
  }

  /**
   * Edit by plain words ("deixa de noite", "troca o fundo por uma praia"): the instruction editor when one is
   * installed (the person's words, the English line for the kind of change and "keep everything else"), else a
   * close redraw on this machine: a masked inpaint of only the area (automatic background, sky or clothes mask)
   * on a PNG, or one img2img pass with a strength by kind, a night grade before it for "make it night" and a
   * levels fix before it for "fix the light". "Make it night" is checked after: a result that did not come out
   * darker gets the night grade, so the asked change is always there. The answer says which way was taken.
   * @param {{ basePrompt?: string, preferClose?: boolean }} d plus the usual imageId or image
   */
  async function editByWords(d, input, words) {
    const instruction = parseEditRequest(words)?.instruction || words;
    const c = classifyEdit(instruction);
    const buf = input.buf || fs.readFileSync(input.file);
    let src = null;
    try { if (isPng(buf)) src = decodePng(buf); } catch { src = null; }
    const before = src ? meanLuma(src) : null;
    const post = c.tone === 'darker' ? (out) => {
      try {
        const img = decodePng(fs.readFileSync(out));
        if (!isDarker(before, meanLuma(img))) fs.writeFileSync(out, encodePng(toneShift(img, 'darken', 0.45)));
      } catch { /* the picture stays as made */ }
    } : null;
    const meta = { words: instruction.slice(0, 300), editKind: c.kind };
    const editor = d.preferClose ? null : await currentEditor().catch(() => null);
    if (editor && binary(await hardware())) {
      const r = await instruct({ ...d, mode: 'instruct' }, input, instructPrompt(c, instruction), { post, meta: { ...meta, route: 'editor' } });
      return { ...r, plan: { route: 'editor', kind: c.kind, model: editor.id } };
    }
    const base = String(d.basePrompt || input.rec?.prompt || '').slice(0, 600);
    const plan = fallbackPlan(c, { png: !!src, basePrompt: base });
    const pass = { ...d, imageId: d.imageId, image: d.imageId ? undefined : d.image, prompt: plan.prompt, strength: plan.strength, count: 1 };
    let initBuf = null;
    if (plan.mode === 'inpaint') pass.mask = `data:image/png;base64,${encodePng(autoMask(src, plan.region)).toString('base64')}`;
    else if (plan.pre && src) initBuf = encodePng(toneShift(src, plan.pre));
    const r = await edit({ ...pass, mode: plan.mode }, { initBuf, post, meta: { ...meta, route: 'close', region: plan.region || undefined } });
    if (r?.refused) return r;
    return { ...r, plan: { route: 'close', kind: c.kind, mode: plan.mode, region: plan.region } };
  }

  async function upscale(d = {}) {
    const input = resolveInput(d);
    const refused = refusal(String(d.prompt || ''), input.fromPhoto);
    if (refused) return refused;
    const h = await hardware();
    if (!binary(h)) throw new ImageError('needs_install', 'the picture engine is not installed yet', { needsInstall: true });
    const up = UPSCALERS.find(installed);
    if (!up) throw new ImageError('needs_install', 'the upscaler is not installed yet', { needsInstall: true, id: UPSCALERS[0].id });
    let parent = input.rec?.id;
    let file = input.file;
    const buf = input.buf || fs.readFileSync(input.file);
    if (!file) {
      parent = newId();
      gallery.add(parent, buf, { mode: 'upload', fromPhoto: input.fromPhoto, ...(imageSize(buf) || {}) });
      file = gallery.filePath(parent);
    }
    const size = imageSize(buf);
    if (size.width * size.height > 2048 * 2048) throw new ImageError('bad_request', 'the picture is already very large');
    const tasks = [{
      kind: 'upscale', model: null,
      args: { mode: 'upscale', init: file, upscaler: path.join(modelsDir, up.files[0].file), threads: threadsFor(h) },
      meta: { mode: 'upscale', prompt: input.rec?.prompt, width: size.width * up.scale, height: size.height * up.scale, parent, fromPhoto: input.fromPhoto || undefined, model: up.id, modelName: up.name }
    }];
    const estimate = estimateUpscale(up, h, size);
    const job = enqueue({ id: newId('job'), kind: 'upscale', mode: 'upscale', tasks, estimate });
    return { jobId: job.id, count: 1, estimate, width: size.width * up.scale, height: size.height * up.scale, model: up.id, parent, promise: job.promise };
  }

  /** Commands answer at once; callers inside the engine (the video maker) await the pictures. */
  async function generateAndWait(d) {
    const r = await generate(d);
    if (r.refused) return r;
    return { ...r, images: await r.promise };
  }

  return {
    gallery, status, install, select, addManual, removeManual, generate, edit, upscale, cancel, generateAndWait, hardware, currentModel, currentEditor,
    list: (d = {}) => gallery.list(d),
    get: (id) => gallery.get(String(id || '')),
    remove(id) {
      const s = String(id || '');
      if (!validId(s)) throw new ImageError('bad_request', 'bad picture id');
      if (!gallery.remove(s)) throw new ImageError('not_found', 'no such picture');
      return { removed: true };
    },
    filePath: (id) => gallery.filePath(String(id || '')),
    binaryFor: async () => binary(await hardware()),
    pathsOf, installed, modelsDir, downloads,
    get running() { return running; },
    get waiting() { return queue.length; },
    close() { cancel({ downloads: true }); }
  };
}

export { ALL as IMAGE_MODELS };
