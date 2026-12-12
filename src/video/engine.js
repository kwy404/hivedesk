// The video maker. On every machine: a video built from pictures (made by the picture engine from each
// scene's prompt, or taken from the gallery) with slow pan and zoom, captions and an optional narration in
// the local voice, rendered by a small static ffmpeg. On a capable GPU (8 GB or more and a picture engine
// build): optional AI clips from Wan2.1 1.3B through stable-diffusion.cpp (-M vid_gen); everywhere else
// status says plainly that AI clips are not available here.
//   status(), install({ what: 'ffmpeg' | 'ai', yes }), make(d), cancel({ jobId }), list(), get(id), filePath(id), remove(id)
// Live frames: video.progress { jobId, stage, fraction, scene?, scenes? }, video.done { jobId, video }, video.error { jobId, code, message },
// video.download { id, received, total, bps, done?, error? }
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { formatBytes } from '../brain/hardware.js';
import { downloadModel } from '../brain/models.js';
import { ConsentStore } from '../brain/catalog/consent.js';
import { checkContent as policyCheck, refusalKey } from '../policy/content.js';
import { gpuMemory, speedFactor } from '../image/catalog.js';
import { buildSdArgs } from '../image/args.js';
import { createProgressParser } from '../image/progress.js';
import { FFMPEG_RELEASE, ffmpegInstalled, ffmpegKey, installFfmpeg, probeFfmpeg } from './ffmpeg.js';
import { SIZES, MAX_SCENES, MAX_SECONDS, buildVideoArgs, createFfmpegProgress, fitScenes, wrapCaption } from './graph.js';
import { pickFont } from './fonts.js';
import { speakNarration } from './narration.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const VIDEO_MODELS = JSON.parse(fs.readFileSync(path.join(HERE, 'models.json'), 'utf8')).models;
export const VID_RE = /^vid_[a-z0-9]{6,40}$/;
const FPS = 30;

export class VideoError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

const newId = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
const total = (m) => m.files.reduce((n, f) => n + f.bytes, 0);

/** Wan frame count for a scene: 4k+1 frames (the model's rule), 17 to 81 (1 to 5 seconds at 16 fps). */
export function wanFrames(seconds, fps = 16) {
  const n = Math.round(Math.min(5, Math.max(1, seconds)) * fps);
  return Math.max(17, Math.min(81, Math.round((n - 1) / 4) * 4 + 1));
}

/**
 * Whether AI clips can run here, and why not.
 * @returns {{ available: boolean, reason: 'ok' | 'no_gpu' | 'small_gpu' | 'low_ram' | 'no_engine' }}
 */
export function aiVideoSupport(hw, { engineAvailable }) {
  const m = VIDEO_MODELS[0];
  if (!engineAvailable) return { available: false, reason: 'no_engine' };
  const vram = gpuMemory(hw);
  if (!vram) return { available: false, reason: 'no_gpu' };
  if (vram < m.minVramBytes) return { available: false, reason: 'small_gpu' };
  if (hw.ramBytes && hw.ramBytes < m.minRamBytes) return { available: false, reason: 'low_ram' };
  return { available: true, reason: 'ok' };
}

/**
 * @param {{ home: string, bus?: object, image: object, speak?: (d: object) => Promise<Buffer>, hardware?: () => Promise<object>,
 *   spawnImpl?: typeof spawn, fetchImpl?: typeof fetch, ffmpeg?: string, probe?: object, fontFile?: string | null,
 *   checkContent?: typeof policyCheck, release?: object, killDelayMs?: number }} o
 */
export function createVideoEngine(o) {
  const home = o.home;
  const bus = o.bus || { live() {}, emit() {} };
  const check = o.checkContent || policyCheck;
  const release = o.release || FFMPEG_RELEASE;
  const dir = path.join(home, 'videos');
  const tmpRoot = path.join(dir, 'tmp');
  const modelsDir = path.join(home, 'models', 'video');
  const consent = new ConsentStore(home);
  const downloads = new Map();
  const queue = [];
  let running = null;
  let probed = null;
  const hardware = () => (o.hardware ? o.hardware() : o.image.hardware());
  const ffmpegBin = () => o.ffmpeg || ffmpegInstalled(home, release);
  const wan = VIDEO_MODELS[0];
  const wanInstalled = () => wan.files.every((f) => { try { return fs.statSync(path.join(modelsDir, f.file)).size === f.bytes; } catch { return false; } });

  async function caps() {
    if (o.probe) return o.probe;
    if (!probed) probed = await probeFfmpeg(ffmpegBin());
    return probed;
  }

  async function aiSupport() {
    const h = await hardware();
    const st = await o.image.status();
    return { h, ...aiVideoSupport(h, { engineAvailable: !!st.available }) };
  }

  /** Honest estimate of a make: pictures (or clips) per scene, narration, then encoding. */
  async function estimate(scenes, { ai, size }) {
    const h = await hardware();
    let sec = 0;
    if (ai) {
      for (const s of scenes) {
        const frames = wanFrames(s.seconds);
        sec += wan.cost.loadSeconds + wan.defaults.steps * wan.cost.stepSeconds * (frames / wan.cost.baseFrames) * Math.max(0.5, speedFactor(h));
      }
    } else {
      const st = await o.image.status();
      const m = st.models.find((x) => x.selected) || st.models.find((x) => x.recommended);
      const per = m?.estimate?.[String(m.defaults?.size)]?.seconds || 30;
      sec += scenes.filter((s) => !s.imageId).length * per;
    }
    const px = (SIZES[size] || SIZES.landscape).width * (SIZES[size] || SIZES.landscape).height;
    const length = scenes.reduce((n, s) => n + s.seconds, 0);
    // zoompan plus x264 veryfast: about real time at 720p on 4 cores, slower on small CPUs
    const threads = Math.max(1, h.cpus || 4);
    sec += length * (px / (1280 * 720)) * Math.max(0.4, 4 / threads) * 1.2;
    sec = Math.max(5, Math.round(sec));
    return { seconds: sec, low: Math.round(sec * 0.6), high: Math.round(sec * 1.6) };
  }

  async function status() {
    const ai = await aiSupport();
    const key = ffmpegKey({}, release);
    const f = key ? release.platforms[key] : null;
    return {
      ffmpeg: {
        installed: !!ffmpegBin(), available: !!key || !!o.ffmpeg, tag: f?.tag || release.tag, source: release.source,
        bytes: f?.bytes || 0, size: f ? formatBytes(f.bytes) : null, license: f?.license || null, downloading: downloads.get('ffmpeg')?.progress || null
      },
      ai: {
        available: ai.available, reason: ai.reason, installed: wanInstalled(), model: { id: wan.id, name: wan.name, bytes: total(wan), size: formatBytes(total(wan)), license: wan.license },
        downloading: downloads.get(wan.id)?.progress || null
      },
      sizes: Object.fromEntries(Object.entries(SIZES).map(([k, v]) => [k, { width: v.width, height: v.height }])),
      queue: { running: running ? { jobId: running.id, stage: running.stage, fraction: running.fraction } : null, waiting: queue.length }
    };
  }

  async function install(d = {}) {
    const what = d.what === 'ai' ? 'ai' : 'ffmpeg';
    let item;
    if (what === 'ffmpeg') {
      const key = ffmpegKey({}, release);
      if (ffmpegBin()) return { what, installed: true };
      if (!key) throw new VideoError('unavailable', 'there is no ffmpeg build for this computer');
      const f = release.platforms[key];
      item = { id: 'ffmpeg', name: `ffmpeg (${f.tag || release.tag})`, bytes: f.bytes, size: formatBytes(f.bytes), source: release.project || release.source, license: f.license, key, sha: [f.sha256] };
    } else {
      const ai = await aiSupport();
      if (!ai.available) throw new VideoError('unavailable', `AI video clips are not available on this computer (${ai.reason})`, { reason: ai.reason });
      if (wanInstalled()) return { what, installed: true };
      item = { id: wan.id, name: wan.name, bytes: total(wan), size: formatBytes(total(wan)), source: [...new Set(wan.files.map((x) => `https://huggingface.co/${x.repo}`))].join(' '), license: wan.license.name, sha: wan.files.map((x) => x.sha256) };
    }
    const out = { what, items: [{ ...item, sha: undefined, key: undefined }], bytes: item.bytes, size: item.size };
    if (d.yes !== true) return { ...out, needsConsent: true };
    if (downloads.has(item.id)) return { ...out, downloading: true };
    consent.grant({ id: `video:${item.id}`, files: item.sha.map((s) => ({ sha256: s })), bytes: item.bytes, license: { id: String(item.license) } }, 'card');
    const ctrl = new AbortController();
    const job = { ctrl, progress: { received: 0, total: item.bytes, bps: 0 } };
    downloads.set(item.id, job);
    const onProgress = (p) => { job.progress = { received: p.received, total: item.bytes, bps: p.bps || 0 }; bus.live('video.download', { id: item.id, ...job.progress }); };
    const run = what === 'ffmpeg'
      ? installFfmpeg(home, item.key, { consented: true, fetchImpl: o.fetchImpl, signal: ctrl.signal, onProgress, release }).then(() => { probed = null; })
      : downloadModel({ id: `video:${wan.id}`, name: wan.name, files: wan.files, bytes: total(wan) }, { home, dir: modelsDir, fetchImpl: o.fetchImpl, signal: ctrl.signal, onProgress });
    job.promise = run
      .then(() => bus.live('video.download', { id: item.id, received: item.bytes, total: item.bytes, done: true }))
      .catch((err) => bus.live('video.download', { id: item.id, error: String(err.message || err), code: err.code || 'failed', ...(err.hint ? { hint: err.hint } : {}) }))
      .finally(() => downloads.delete(item.id));
    return { ...out, downloading: true };
  }

  // ---- make ----

  function normalize(d) {
    const scenes = Array.isArray(d.scenes) ? d.scenes : [];
    if (!scenes.length) throw new VideoError('bad_request', 'add at least one scene');
    if (scenes.length > MAX_SCENES) throw new VideoError('bad_request', `a video has at most ${MAX_SCENES} scenes`);
    const out = scenes.map((s) => {
      const prompt = String(s?.prompt || '').trim().slice(0, 2000);
      const imageId = s?.imageId ? String(s.imageId) : null;
      if (!prompt && !imageId) throw new VideoError('bad_request', 'every scene needs a description or a picture');
      return { prompt, imageId, caption: String(s?.caption || '').trim().slice(0, 300), seconds: Math.min(20, Math.max(1, Number(s?.seconds) || 4)) };
    });
    if (out.reduce((n, s) => n + s.seconds, 0) > MAX_SECONDS) throw new VideoError('bad_request', `a video lasts at most ${MAX_SECONDS / 60} minutes`);
    return out;
  }

  /**
   * @param {{ scenes: Array<{ prompt?: string, imageId?: string, caption?: string, seconds?: number }>, narration?: string,
   *   voice?: string, lang?: string, size?: 'landscape' | 'portrait' | 'square' | 'hd', ai?: boolean }} d
   */
  async function make(d = {}) {
    const scenes = normalize(d);
    const size = SIZES[d.size] ? d.size : 'landscape';
    const narration = String(d.narration || '').trim().slice(0, 5000);
    // the two hard content blocks, before anything runs: every prompt, caption and the narration
    for (const s of scenes) {
      const rec = s.imageId ? o.image.get(s.imageId) : null;
      if (s.imageId && !rec) throw new VideoError('not_found', 'a scene picture is not in the gallery');
      const r = check(`${s.prompt}\n${s.caption}`, { kind: 'image', withPhoto: !!rec?.fromPhoto });
      if (r.blocked) return { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) };
    }
    if (narration) {
      const r = check(narration, { kind: 'text' });
      if (r.blocked) return { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) };
    }
    if (!ffmpegBin()) throw new VideoError('needs_install', 'the video tool (ffmpeg) is not installed yet', { what: 'ffmpeg' });
    let ai = false;
    if (d.ai === true) {
      const sup = await aiSupport();
      if (!sup.available) throw new VideoError('unavailable', `AI video clips are not available on this computer (${sup.reason})`, { reason: sup.reason });
      if (!wanInstalled()) throw new VideoError('needs_install', 'the AI video model is not installed yet', { what: 'ai' });
      ai = true;
    } else if (scenes.some((s) => !s.imageId)) {
      const st = await o.image.status();
      if (!st.ready) throw new VideoError('needs_install', 'the picture engine is not installed yet', { what: 'image' });
    }
    const est = await estimate(scenes, { ai, size });
    const job = { id: newId('job'), videoId: newId('vid'), scenes, size, narration, lang: String(d.voice || d.lang || 'en'), ai, estimate: est, stage: 'waiting', fraction: 0 };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    job.promise.catch(() => {});
    queue.push(job);
    pump();
    return { jobId: job.id, videoId: job.videoId, estimate: est, ai, size, promise: job.promise };
  }

  function pump() {
    if (running || !queue.length) return;
    running = queue.shift();
    const job = running;
    runJob(job)
      .then((video) => { bus.live('video.done', { jobId: job.id, video }); job.resolve(video); })
      .catch((err) => {
        const code = job.cancelled ? 'cancelled' : err.code || 'failed';
        bus.live('video.error', { jobId: job.id, code, message: String(err.message || err), ...(err.hint ? { hint: err.hint } : {}) });
        job.reject(Object.assign(err, { code }));
      })
      .finally(() => {
        if (job.tmp) fs.rmSync(job.tmp, { recursive: true, force: true });
        running = null;
        pump();
      });
  }

  const report = (job, stage, fraction, extra = {}) => {
    job.stage = stage;
    job.fraction = Math.max(job.fraction, Number(fraction.toFixed(4)));
    bus.live('video.progress', { jobId: job.id, stage, fraction: job.fraction, ...extra });
  };
  const stopped = (job) => { if (job.cancelled) throw new VideoError('cancelled', 'stopped'); };

  async function runJob(job) {
    const t0 = Date.now();
    job.tmp = path.join(tmpRoot, job.id);
    fs.mkdirSync(job.tmp, { recursive: true });
    const W = SIZES[job.size].width, H = SIZES[job.size].height;
    const n = job.scenes.length;
    const warnings = [];
    // 1. narration first: its length can stretch the scenes
    let narrationFile = null;
    let narrationSeconds = 0;
    if (job.narration) {
      report(job, 'narration', 0.02);
      try {
        const speak = o.speak;
        if (!speak) throw new VideoError('needs_voice', 'no local voice');
        const r = await speakNarration(speak, job.narration, { lang: job.lang, signal: { get aborted() { return !!job.cancelled; } } });
        narrationFile = path.join(job.tmp, 'narration.wav');
        fs.writeFileSync(narrationFile, r.wav);
        narrationSeconds = r.seconds;
      } catch (err) {
        stopped(job);
        warnings.push(err.code === 'needs_download' || err.code === 'needs_voice' ? 'narration_needs_voice' : 'narration_failed');
      }
    }
    // 2. a picture or a clip per scene
    const span = narrationFile ? [0.06, 0.7] : [0.02, 0.7];
    const media = [];
    for (let i = 0; i < n; i++) {
      stopped(job);
      const s = job.scenes[i];
      const base = span[0] + ((span[1] - span[0]) * i) / n;
      const width = (span[1] - span[0]) / n;
      if (s.imageId) {
        media.push({ kind: 'image', file: o.image.filePath(s.imageId), imageId: s.imageId });
        report(job, 'scenes', base + width, { scene: i + 1, scenes: n });
        continue;
      }
      if (job.ai) {
        const file = await runWan(job, s, i, (f) => report(job, 'scenes', base + width * f, { scene: i + 1, scenes: n }));
        media.push({ kind: 'clip', file });
        continue;
      }
      const r = await o.image.generate({ prompt: s.prompt, aspect: SIZES[job.size].aspect, count: 1 });
      if (r.refused) throw new VideoError('refused', r.message);
      job.imageJob = r.jobId;
      const onLive = setInterval(() => {
        const rj = o.image.running;
        if (rj && rj.id === r.jobId && rj.progress?.fraction) report(job, 'scenes', base + width * rj.progress.fraction, { scene: i + 1, scenes: n });
      }, 250);
      let images;
      try { images = await r.promise; } finally { clearInterval(onLive); job.imageJob = null; }
      media.push({ kind: 'image', file: o.image.filePath(images[0].id), imageId: images[0].id });
      report(job, 'scenes', base + width, { scene: i + 1, scenes: n });
    }
    stopped(job);
    // 3. captions and the ffmpeg run
    const c = await caps();
    const captions = job.scenes.map((s) => s.caption).filter(Boolean);
    const fontFile = captions.length ? (o.fontFile !== undefined ? o.fontFile : pickFont(captions.join(' '))) : null;
    if (captions.length && (!fontFile || !c.drawtext)) warnings.push('captions_unavailable');
    if (!c.h264) warnings.push('not_h264');
    const fontSize = Math.round(Math.min(W, H) / 18);
    const fitted = fitScenes(job.scenes.map((s, i) => ({ ...s, ...media[i] })), narrationSeconds);
    fitted.forEach((s, i) => {
      if (!s.caption || !fontFile || !c.drawtext) return;
      s.captionFile = path.join(job.tmp, `caption${i}.txt`);
      fs.writeFileSync(s.captionFile, wrapCaption(s.caption, { width: W, fontSize }));
    });
    fs.mkdirSync(dir, { recursive: true });
    const outTmp = path.join(job.tmp, 'out.mp4');
    const { args, total: seconds } = buildVideoArgs({ scenes: fitted, width: W, height: H, fps: FPS, output: outTmp, narration: narrationFile, encoder: c.encoder, fontFile: c.drawtext ? fontFile : null });
    report(job, 'render', 0.7);
    await runFfmpeg(job, args, seconds, (f) => report(job, 'render', 0.7 + 0.3 * f));
    if (!fs.existsSync(outTmp)) throw new VideoError('failed', 'the video tool finished without a video');
    const file = path.join(dir, `${job.videoId}.mp4`);
    fs.renameSync(outTmp, file);
    const meta = {
      id: job.videoId, kind: 'video', createdAt: new Date().toISOString(), width: W, height: H, fps: FPS, seconds, size: job.size, ai: job.ai,
      scenes: fitted.map((s) => ({ prompt: s.prompt || undefined, caption: s.caption || undefined, seconds: s.seconds, imageId: s.imageId || undefined })),
      narration: narrationFile ? job.narration : undefined, encoder: c.encoder, warnings, ms: Date.now() - t0, bytes: fs.statSync(file).size
    };
    fs.writeFileSync(path.join(dir, `${job.videoId}.json`), JSON.stringify(meta, null, 1) + '\n');
    return meta;
  }

  function spawnWatched(job, bin, args, onData) {
    return new Promise((resolve, reject) => {
      const sp = o.spawnImpl || spawn;
      let child;
      try { child = sp(bin, args, { cwd: job.tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { reject(new VideoError('failed', err.message)); return; }
      job.child = child;
      let err = '';
      child.stdout?.on('data', (c) => onData(c, 'out'));
      child.stderr?.on('data', (c) => { err = (err + c).slice(-4000); onData(c, 'err'); });
      child.on('error', (e) => { job.child = null; reject(new VideoError(e.code === 'ENOENT' ? 'needs_install' : 'failed', e.message)); });
      child.on('close', (code) => {
        job.child = null;
        if (job.cancelled) return reject(new VideoError('cancelled', 'stopped'));
        if (code !== 0) return reject(new VideoError('failed', err.trim().split(/\r?\n/).filter((l) => !/^\s*$/.test(l)).pop() || `stopped with exit code ${code}`));
        resolve();
      });
    });
  }

  function runFfmpeg(job, args, seconds, onFraction) {
    const p = createFfmpegProgress(seconds, (x) => onFraction(x.fraction));
    return spawnWatched(job, ffmpegBin(), args, (c, kind) => { if (kind === 'out') p.push(c); });
  }

  async function runWan(job, scene, i, onFraction) {
    const bin = await o.image.binaryFor();
    if (!bin) throw new VideoError('needs_install', 'the picture engine is not installed yet', { what: 'image' });
    const h = await hardware();
    const out = path.join(job.tmp, `clip${i}.avi`);
    const paths = Object.fromEntries(wan.files.map((f) => [f.role, path.join(modelsDir, f.file)]));
    const args = buildSdArgs({
      mode: 'video', model: wan, paths, prompt: scene.prompt, width: wan.defaults.width, height: wan.defaults.height,
      frames: wanFrames(scene.seconds, wan.defaults.fps), fps: wan.defaults.fps, seed: Math.floor(Math.random() * 2 ** 31),
      threads: Math.max(1, h.cpu?.cores || 4), output: out
    });
    const parser = createProgressParser({ onProgress: (p) => onFraction(p.fraction) });
    await spawnWatched(job, bin, args, (c) => parser.push(c));
    if (!fs.existsSync(out)) throw new VideoError('failed', parser.lastError || 'the AI clip was not written');
    return out;
  }

  function cancel(d = {}) {
    const id = d.jobId ? String(d.jobId) : null;
    let n = 0;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (!id || queue[i].id === id) {
        const j = queue.splice(i, 1)[0];
        j.cancelled = true;
        j.reject(new VideoError('cancelled', 'stopped'));
        bus.live('video.error', { jobId: j.id, code: 'cancelled', message: 'stopped' });
        n++;
      }
    }
    if (running && (!id || running.id === id)) {
      running.cancelled = true;
      if (running.imageJob) o.image.cancel({ jobId: running.imageJob });
      const child = running.child;
      if (child) {
        try { child.kill('SIGTERM'); } catch { /* gone */ }
        const t = setTimeout(() => { try { if (child.exitCode == null) child.kill('SIGKILL'); } catch { /* gone */ } }, o.killDelayMs ?? 3000);
        t.unref?.();
      }
      n++;
    }
    if (d.downloads) for (const j of downloads.values()) j.ctrl.abort();
    return { cancelled: n };
  }

  const metaOf = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')); } catch { return null; } };

  return {
    status, install, make, cancel, estimate,
    get: (id) => (VID_RE.test(String(id)) ? metaOf(String(id)) : null),
    filePath(id) {
      if (!VID_RE.test(String(id))) return null;
      const f = path.join(dir, `${id}.mp4`);
      return fs.existsSync(f) ? f : null;
    },
    list() {
      let names = [];
      try { names = fs.readdirSync(dir).filter((x) => x.endsWith('.json') && VID_RE.test(x.slice(0, -5))); } catch { return { items: [] }; }
      return { items: names.map((x) => metaOf(x.slice(0, -5))).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) };
    },
    remove(id) {
      if (!VID_RE.test(String(id))) throw new VideoError('bad_request', 'bad video id');
      let had = false;
      for (const ext of ['mp4', 'json']) { const f = path.join(dir, `${id}.${ext}`); if (fs.existsSync(f)) { fs.rmSync(f); had = true; } }
      if (!had) throw new VideoError('not_found', 'no such video');
      return { removed: true };
    },
    get running() { return running; },
    close() { cancel({ downloads: true }); }
  };
}
