// The local picture engine: stable-diffusion.cpp, installed with consent, one job at a time.
//   status()                 build and models for this machine, what is installed, the queue
//   install({ id, yes })     without yes: what would be downloaded (size, source, license); with yes: download it
//   generate(d)              prompt to pictures (count 1 to 4)
//   edit(d)                  img2img, inpaint, remove, outpaint, variations on a gallery picture or an upload
//   upscale(d)               4 times larger with Real-ESRGAN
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
import { ALL, MODELS, INPAINT, UPSCALERS, ASPECTS, byId, chooseImageModel, dimensions, estimateSeconds, estimateUpscale, gpuMemory, totalBytes } from './catalog.js';
import { SD_RELEASE, buildBytes, installSd, sdInstalled, sdPlatformKey } from './release.js';
import { buildSdArgs } from './args.js';
import { createProgressParser } from './progress.js';
import { Gallery, newId, validId } from './gallery.js';
import { decodePng, expandCanvas, imageSize, isPng } from './png.js';

export class ImageError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/** Neutral fill for "remove object": what the model paints where the selection was. */
export const REMOVE_PROMPT = 'clean empty background, seamless continuation of the surroundings, natural texture';
export const REMOVE_NEGATIVE = 'person, object, text, watermark, logo, frame';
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

  const keyFor = (h) => (o.platformKey !== undefined ? o.platformKey : sdPlatformKey(h, release));
  const binary = (h) => o.binary || sdInstalled(home, keyFor(h), release);
  const installed = (m) => m.files.every((f) => { try { return fs.statSync(path.join(modelsDir, f.file)).size === f.bytes; } catch { return false; } });
  const consentModel = (m) => ({ id: `image:${m.id}`, files: m.files, bytes: totalBytes(m), license: m.license });
  const pathsOf = (m) => Object.fromEntries([...m.files.map((f) => [f.role, path.join(modelsDir, f.file)]), ['loraDir', modelsDir]]);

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
    const want = byId(settings().model);
    if (want && MODELS.includes(want) && installed(want)) return want;
    const rec = chooseImageModel(h).model;
    if (installed(rec)) return rec;
    return MODELS.find(installed) || null;
  }

  const fileInfo = (m) => ({ bytes: totalBytes(m), size: formatBytes(totalBytes(m)), files: m.files.map((f) => ({ file: f.file, bytes: f.bytes, repo: f.repo, license: f.license })) });

  async function status() {
    const h = await hardware();
    const key = keyFor(h);
    const rec = chooseImageModel(h);
    const bin = binary(h);
    const cur = await currentModel();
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
      models: MODELS.map((m) => describe(m, { recommended: m.id === rec.model.id, selected: m.id === cur?.id, sizes: m.sizes, defaults: m.defaults, estimate: est(m), fits: gpuMemory(h) >= m.minVramBytes || m.tier === 'light' })),
      inpaint: INPAINT.map((m) => describe(m, { estimate: est(m) })),
      upscalers: UPSCALERS.map((m) => describe(m, { scale: m.scale })),
      aspects: ASPECTS,
      queue: { running: running ? publicJob(running) : null, waiting: queue.map(publicJob) }
    };
  }

  const publicJob = (j) => ({ jobId: j.id, kind: j.kind, mode: j.mode, count: j.tasks.length, index: j.index, progress: j.progress, estimate: j.estimate });

  /** What an install would download (nothing already there), without starting it. */
  async function plan(id) {
    const h = await hardware();
    const key = keyFor(h);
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
    const m = byId(String(d.id || ''));
    if (!m || !MODELS.includes(m)) throw new ImageError('bad_request', 'unknown picture model');
    writeJson(settingsFile, { ...settings(), model: m.id });
    return { model: m.id };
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
    const bin = binary(h);
    if (!bin) throw new ImageError('needs_install', 'the picture engine is not installed yet');
    const started = Date.now();
    gallery.ensure();
    for (let i = 0; i < job.tasks.length; i++) {
      if (job.cancelled) throw new ImageError('cancelled', 'stopped');
      job.index = i;
      const t = job.tasks[i];
      const id = newId();
      const out = path.join(gallery.tmp, `${id}.png`);
      const args = buildSdArgs({ ...t.args, output: out });
      const t0 = Date.now();
      const r = await runSd(job, bin, args, t.kind === 'upscale' ? 'upscale' : 'generate', i);
      if (!fs.existsSync(out)) throw new ImageError('failed', r.error || 'the picture engine finished without a picture');
      const ms = Date.now() - t0;
      if (t.model && t.kind !== 'upscale') recordTiming(t.model, { ms, steps: t.args.steps, width: t.args.width, height: t.args.height, secondsPerStep: r.secondsPerStep });
      const rec = gallery.add(id, out, { ...t.meta, ms });
      job.results.push(rec);
      bus.live('image.progress', { jobId: job.id, index: i, count: job.tasks.length, phase: 'saved', fraction: (i + 1) / job.tasks.length, imageId: id });
    }
    job.totalMs = Date.now() - started;
    return job.results;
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
          const mem = /out of memory|alloc|cudaMalloc|ErrorOutOfDeviceMemory/i.test(parser.tail(40));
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
    const refused = refusal(`${prompt}\n${d.negative || ''}`, false);
    if (refused) return refused;
    const { h, model } = await needReady();
    const size = model.sizes.includes(Number(d.size)) ? Number(d.size) : model.defaults.size;
    const dim = d.width && d.height ? workSize(model, Number(d.width), Number(d.height)) : dimensions(size, d.aspect);
    const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(d.count) || 1)));
    const steps = Math.max(1, Math.min(150, Math.round(Number(d.steps) || model.defaults.steps)));
    const seed0 = Number.isInteger(d.seed) && d.seed >= 0 ? d.seed : randomSeed();
    const tasks = [];
    for (let i = 0; i < count; i++) {
      const seed = (seed0 + i) % 2 ** 31;
      const args = { mode: 'txt2img', model, paths: pathsOf(model), prompt, negative: d.negative, ...dim, steps, cfg: d.cfg, seed, threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height) };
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
  async function edit(d = {}) {
    const mode = String(d.mode || '');
    if (!['img2img', 'inpaint', 'remove', 'outpaint', 'variations'].includes(mode)) throw new ImageError('bad_request', 'unknown edit');
    const input = resolveInput(d);
    let prompt = String(d.prompt || '').trim();
    if (mode === 'remove') prompt = prompt || REMOVE_PROMPT;
    if (!prompt && mode === 'variations') prompt = input.rec?.prompt || '';
    if (!prompt && mode !== 'outpaint') throw new ImageError('bad_request', 'say what to change');
    const refused = refusal(`${prompt}\n${d.negative || ''}`, input.fromPhoto);
    if (refused) return refused;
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
      const args = { mode: sdMode, model, paths: pathsOf(model), prompt: prompt || 'continue the picture naturally', negative, ...dim, steps, seed, init: initFile, mask: maskFile, strength, threads: threadsFor(h), vaeTiling: vaeTiling(h, dim.width, dim.height) };
      tasks.push({ kind: 'generate', model, args, meta: { mode, prompt, negative: negative || undefined, seed, ...dim, steps, strength, parent, fromPhoto: input.fromPhoto || undefined, model: model.id, modelName: model.name, grow } });
    }
    const one = estimateSeconds(model, h, { ...dim, steps: Math.max(1, Math.round(steps * Math.min(1, strength))), measured: measured(model.id) });
    const job = enqueue({ id: jobId, kind: 'edit', mode, tasks, cleanup, estimate: { seconds: one.seconds * count, low: one.low * count, high: one.high * count, measured: one.measured } });
    return { jobId: job.id, count, estimate: job.estimate, width: dim.width, height: dim.height, model: model.id, parent, promise: job.promise };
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
    gallery, status, install, select, generate, edit, upscale, cancel, generateAndWait, hardware, currentModel,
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
