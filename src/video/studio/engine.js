// The video editor's engine: the media bin (imported files, gallery pictures, made videos, voiceovers, tones),
// light copies for smooth preview (proxies), saved projects, exports with the social presets, and the tools
// that do the slow work: silence removal, captions from speech, auto reframe, voiceover, a picture from the
// picture engine, a cover picture and the post text per network. Everything runs on this computer with the
// same small ffmpeg the video maker downloads.
//   <home>/studio/media/<med_id>.<ext> + .json (+ .proxy.mp4, .thumb.jpg)
//   <home>/studio/projects/<prj_id>.json
//   <home>/studio/exports/<exp_id>.<mp4|webm|mov|jpg> + .json
// Live frames: studio.progress { jobId, kind, fraction, eta?, stage? }, studio.done { jobId, kind, result }, studio.error { jobId, kind, code, message },
// studio.media { media } (a proxy or a waveform became ready)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { ffmpegInstalled } from '../ffmpeg.js';
import { pickFont } from '../fonts.js';
import { speakNarration } from '../narration.js';
import { createFfmpegProgress } from '../graph.js';
import { checkContent as policyCheck, refusalKey } from '../../policy/content.js';
import { normalizeProject, createProject, keepRanges, clipLength, mediaUsed, trackFor, addClip, newId as modelId, MEDIA_RE, ID_RE, VISUAL, addTrack } from './model.js';
import { PRESETS, FORMATS, presetById, describePreset, checkExport, estimateBytes, aspectOf } from './presets.js';
import { buildRenderArgs, stabKey, filterPath } from './render.js';
import { listedGpuEncoders, encoderTestArgs, pickEncoder, GPU_ENCODERS } from './effects.js';
import { parseProbe, parseSilences, keepFromSilences, peaksOf } from './probe.js';
import { speechPieces, spreadWords, cuesFromWords, toSrt } from './captions.js';
import { parseCube } from './cube.js';
import { focusOf, clipFocus, cropOffset } from './reframe.js';
import { writePosts, NETWORK_RULES } from './social.js';
import { createSmartTools } from './smart.js';

export const EXP_RE = /^exp_[a-z0-9]{6,40}$/;
const EXT = {
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'bmp'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'],
  lut: ['cube']
};
const KIND_OF_EXT = Object.fromEntries(Object.entries(EXT).flatMap(([k, list]) => list.map((e) => [e, k])));
export const MAX_UPLOAD = 8 * 1024 ** 3;
const MAX_INLINE = 96 * 1024 * 1024;

export class StudioError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

const rid = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
const extOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(String(name || ''))?.[1] || '').toLowerCase();
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

/**
 * @param {{ home: string, bus?: object, image?: object, voice?: object, video?: object, turn?: Function, ffmpeg?: string,
 *   spawnImpl?: typeof spawn, fontFile?: string | null, checkContent?: typeof policyCheck, caps?: object, cpus?: number }} o
 */
export function createStudioEngine(o) {
  const home = o.home;
  const bus = o.bus || { live() {} };
  const check = o.checkContent || policyCheck;
  const root = path.join(home, 'studio');
  const dirs = { media: path.join(root, 'media'), projects: path.join(root, 'projects'), exports: path.join(root, 'exports'), tmp: path.join(root, 'tmp') };
  const speedFile = path.join(root, 'speed.json');
  const ffmpegBin = () => o.ffmpeg || ffmpegInstalled(home);
  const mk = (d) => fs.mkdirSync(d, { recursive: true });
  const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeJson = (f, v) => { mk(path.dirname(f)); const t = `${f}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 1) + '\n'); fs.renameSync(t, f); };
  let capsCache = null;
  const jobs = [];
  let running = null;

  function need() {
    const bin = ffmpegBin();
    if (!bin) throw new StudioError('needs_install', 'the video tool (ffmpeg) is not installed yet', { what: 'ffmpeg' });
    return bin;
  }

  /** Runs ffmpeg; resolves { stdout (Buffer), stderr (string tail) }. job: { child, cancelled } for stopping. */
  function run(args, { job, onStdout, keepStdout = false, maxErr = 200000 } = {}) {
    const bin = need();
    mk(dirs.tmp);
    return new Promise((resolve, reject) => {
      let child;
      try { child = (o.spawnImpl || spawn)(bin, args, { cwd: dirs.tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { reject(new StudioError('failed', err.message)); return; }
      if (job) job.child = child;
      const out = [];
      let err = '';
      child.stdout?.on('data', (c) => { if (keepStdout) out.push(c); onStdout?.(c); });
      child.stderr?.on('data', (c) => { err = (err + c).slice(-maxErr); });
      child.on('error', (e) => reject(new StudioError(e.code === 'ENOENT' ? 'needs_install' : 'failed', e.message, { what: 'ffmpeg' })));
      child.on('close', (code) => {
        if (job) job.child = null;
        if (job?.cancelled) return reject(new StudioError('cancelled', 'stopped'));
        if (code !== 0) return reject(new StudioError('failed', err.trim().split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ') || `ffmpeg stopped with code ${code}`, { log: err.slice(-4000) }));
        resolve({ stdout: Buffer.concat(out), stderr: err });
      });
    });
  }

  /** What this ffmpeg can write and draw. */
  async function caps() {
    if (o.caps) return o.caps;
    if (capsCache) return capsCache;
    const bin = need();
    const q = (args) => new Promise((resolve) => execFile(bin, args, { timeout: 20000, windowsHide: true, maxBuffer: 8 << 20 }, (e, so) => resolve(e ? '' : String(so))));
    const [enc, fil] = await Promise.all([q(['-hide_banner', '-encoders']), q(['-hide_banner', '-filters'])]);
    const has = (name, kind = 'V') => new RegExp(`^\\s*${kind}[.A-Z]*\\s+${name}\\b`, 'm').test(enc);
    let h264 = 'mpeg4';
    if (has('libx264')) h264 = 'libx264';
    else if (process.platform === 'darwin' && has('h264_videotoolbox')) h264 = 'h264_videotoolbox';
    else if (process.platform === 'win32' && has('h264_mf')) h264 = 'h264_mf';
    const filt = (n) => new RegExp(`\\b${n}\\b`).test(fil);
    capsCache = {
      h264, vp9: has('libvpx-vp9') ? 'libvpx-vp9' : null, opus: has('libopus', 'A') ? 'libopus' : null,
      drawtext: filt('drawtext'), lut3d: filt('lut3d'), colortemperature: filt('colortemperature'), silencedetect: filt('silencedetect'),
      scdet: filt('scdet'), ebur128: filt('ebur128'), deshake: filt('deshake'), colorkey: filt('colorkey'),
      vidstab: filt('vidstabdetect') && filt('vidstabtransform'), chromakey: filt('chromakey'), loudnorm: filt('loudnorm'),
      gpu: listedGpuEncoders(enc, process.platform)
    };
    return capsCache;
  }

  /** The GPU encoders that really work here (each listed one encodes four tiny frames once; the answer is kept). */
  let gpuCache = null;
  async function gpuWorking({ fresh = false } = {}) {
    if (o.gpuWorking) return o.gpuWorking;
    if (gpuCache && !fresh) return gpuCache;
    const c = await caps();
    const ok = [];
    for (const id of c.gpu || []) {
      try { await run(encoderTestArgs(id)); ok.push(id); } catch { /* listed but no device or driver */ }
    }
    gpuCache = ok;
    return ok;
  }
  async function gpu(d = {}) {
    const c = await caps();
    const working = await gpuWorking({ fresh: !!d.fresh });
    return { listed: c.gpu || [], working, encoders: GPU_ENCODERS.filter((g) => working.includes(g.id)).map((g) => ({ id: g.id, vendor: g.vendor, codec: g.h264 })) };
  }

  async function probeFile(file) {
    // `ffmpeg -i` with no output exits 1; its report is on stderr either way
    const bin = need();
    const text = await new Promise((resolve) => {
      const c = (o.spawnImpl || spawn)(bin, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let e = '';
      c.stderr?.on('data', (d) => { e = (e + d).slice(-100000); });
      c.on('error', () => resolve(''));
      c.on('close', () => resolve(e));
    });
    return parseProbe(text);
  }

  // ---------- media bin ----------

  const metaPath = (id) => path.join(dirs.media, `${id}.json`);
  const mediaMeta = (id) => (MEDIA_RE.test(String(id || '')) ? readJson(metaPath(id)) : null);
  function mediaFile(id, variant = 'orig') {
    const m = mediaMeta(id);
    if (!m) return null;
    const f = variant === 'proxy' ? (m.proxy ? path.join(dirs.media, m.proxy) : null) : variant === 'thumb' ? (m.thumb ? path.join(dirs.media, m.thumb) : null)
      : variant === 'strip' ? (m.strip ? path.join(dirs.media, m.strip.file) : null) : path.join(dirs.media, m.file);
    return f && fs.existsSync(f) ? f : null;
  }
  const publicMedia = (m) => m && ({ ...m, url: `/api/studio/media?id=${m.id}`, proxyUrl: m.proxy ? `/api/studio/media?id=${m.id}&v=proxy` : null, thumbUrl: m.thumb ? `/api/studio/media?id=${m.id}&v=thumb` : null, stripUrl: m.strip ? `/api/studio/media?id=${m.id}&v=strip` : null });

  /**
   * Takes a file already written to the media folder under a temporary name and makes it a media item:
   * checks what it is, makes its thumbnail, waveform and (for video) a proxy in the background.
   */
  async function adopt(tmpFile, { name, kind: hint, source = 'import', extra = {} }) {
    const id = rid('med');
    const ext = extOf(name) || extOf(tmpFile) || 'bin';
    const file = `${id}.${ext}`;
    const abs = path.join(dirs.media, file);
    fs.renameSync(tmpFile, abs);
    try {
      let kind = hint || KIND_OF_EXT[ext];
      const meta = { id, name: safeName(name) || file, file, ext, kind, source, bytes: fs.statSync(abs).size, createdAt: new Date().toISOString(), ...extra };
      if (kind === 'lut') {
        const r = parseCube(fs.readFileSync(abs, 'utf8'));
        if (!r.ok) throw new StudioError('bad_request', `this LUT file cannot be used: ${r.error}`);
        if (r.kind !== '3d') throw new StudioError('bad_request', 'only 3D LUT files (.cube with LUT_3D_SIZE) are supported');
        Object.assign(meta, { lutSize: r.size, title: r.title });
      } else {
        const p = await probeFile(abs);
        if (!p.hasVideo && !p.hasAudio) throw new StudioError('bad_request', 'this file has no picture and no sound that the video tool can read');
        kind = p.still || (KIND_OF_EXT[ext] === 'image' && p.hasVideo) ? 'image' : p.hasVideo ? 'video' : 'audio';
        Object.assign(meta, { kind, duration: kind === 'image' ? null : p.duration, width: p.width || null, height: p.height || null, fps: p.fps || null, hasAudio: p.hasAudio, hasVideo: p.hasVideo, rotation: p.rotation || 0 });
        if (kind !== 'image' && !(p.duration > 0)) throw new StudioError('bad_request', 'the length of this file cannot be read');
      }
      writeJson(metaPath(id), meta);
      if (meta.kind === 'video' || meta.kind === 'image' || meta.kind === 'audio') enqueue({ kind: 'prepare', media: id, low: true });
      return publicMedia(meta);
    } catch (err) {
      fs.rmSync(abs, { force: true });
      throw err;
    }
  }

  function tmpPath(ext = 'bin') { mk(dirs.tmp); mk(dirs.media); return path.join(dirs.media, `.in_${crypto.randomBytes(6).toString('hex')}.${ext}`); }

  /** Streams a request body into the media bin (POST /api/studio/upload?name=...). */
  async function upload(req, name) {
    const ext = extOf(name);
    if (!KIND_OF_EXT[ext]) throw new StudioError('bad_request', `files of type .${ext || '?'} cannot go in the editor`);
    need();
    const tmp = tmpPath(ext);
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_UPLOAD) req.destroy(new StudioError('bad_request', 'the file is too big')); });
    try { await pipeline(req, fs.createWriteStream(tmp)); } catch (err) { fs.rmSync(tmp, { force: true }); throw err.code ? err : new StudioError('failed', err.message); }
    return adopt(tmp, { name });
  }

  /**
   * Adds media: { name, bytes (base64) } | { path } (a file on this computer) | { imageId } (a gallery picture)
   * | { videoId } (a video the video maker made) | { generate: { kind: 'tone', seconds, frequency?, gaps? } }
   * | { generate: { kind: 'shots', colors, shot, frequency?, gaps? } } (a test video with hard cuts).
   */
  async function mediaAdd(d = {}) {
    need();
    mk(dirs.media);
    if (d.imageId) {
      const f = o.image?.filePath(String(d.imageId));
      if (!f) throw new StudioError('not_found', 'that picture is not in the gallery');
      const rec = o.image.get?.(String(d.imageId)) || {};
      const tmp = tmpPath('png');
      fs.copyFileSync(f, tmp);
      return adopt(tmp, { name: `${safeName(rec.prompt || 'picture').slice(0, 60) || 'picture'}.png`, source: 'gallery', extra: { imageId: d.imageId } });
    }
    if (d.videoId) {
      const f = o.video?.filePath(String(d.videoId));
      if (!f) throw new StudioError('not_found', 'that video is not in the list of made videos');
      const tmp = tmpPath('mp4');
      fs.copyFileSync(f, tmp);
      return adopt(tmp, { name: `${d.videoId}.mp4`, source: 'made', extra: { videoId: d.videoId } });
    }
    if (d.generate) return generateMedia(d.generate);
    if (d.path) {
      const p = path.resolve(String(d.path));
      const ext = extOf(p);
      if (!KIND_OF_EXT[ext]) throw new StudioError('bad_request', `files of type .${ext || '?'} cannot go in the editor`);
      if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new StudioError('not_found', 'that file does not exist');
      const tmp = tmpPath(ext);
      fs.copyFileSync(p, tmp);
      return adopt(tmp, { name: path.basename(p) });
    }
    const name = safeName(d.name);
    const ext = extOf(name);
    if (!KIND_OF_EXT[ext]) throw new StudioError('bad_request', `files of type .${ext || '?'} cannot go in the editor`);
    const buf = Buffer.from(String(d.bytes || ''), 'base64');
    if (!buf.length) throw new StudioError('bad_request', 'the file is empty');
    if (buf.length > MAX_INLINE) throw new StudioError('bad_request', 'send big files through the upload');
    const tmp = tmpPath(ext);
    fs.writeFileSync(tmp, buf);
    return adopt(tmp, { name });
  }

  /** A test tone or a sound with silent gaps, made by ffmpeg (lavfi), as a WAV in the bin. */
  async function generateMedia(g = {}) {
    if (g.kind === 'shots') return generateShots(g);
    if (g.kind !== 'tone') throw new StudioError('bad_request', 'only tones and test shots can be generated');
    const seconds = Math.min(600, Math.max(0.2, Number(g.seconds) || 4));
    const f = Math.min(20000, Math.max(20, Number(g.frequency) || 440));
    const gaps = (Array.isArray(g.gaps) ? g.gaps : []).slice(0, 50).map((x) => [Math.max(0, Number(x.s) || 0), Math.min(seconds, Number(x.e) || 0)]).filter(([a, b]) => b > a);
    const silent = gaps.map(([a, b]) => `between(t,${a},${b})`).join('+');
    const expr = `${silent ? `if(${silent},0,` : ''}0.5*sin(2*PI*${f}*t)${silent ? ')' : ''}`;
    const tmp = tmpPath('wav');
    await run(['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=48000:d=${seconds}`, '-ac', '2', '-c:a', 'pcm_s16le', tmp]);
    return adopt(tmp, { name: safeName(g.name) || `tone-${f}hz.wav`, source: 'generated' });
  }

  /**
   * A test video made by ffmpeg: plain color shots joined by hard cuts, with a tone that has silent gaps.
   * { kind: 'shots', colors: ['#rrggbb', ...] (2 to 12), shot: seconds per shot, frequency?, gaps?: [{ s, e }] }
   */
  async function generateShots(g = {}) {
    const colors = (Array.isArray(g.colors) ? g.colors : []).map((x) => String(x)).filter((x) => /^#[0-9a-f]{6}$/i.test(x)).slice(0, 12);
    if (colors.length < 2) throw new StudioError('bad_request', 'give two to twelve colors');
    const shot = Math.min(60, Math.max(0.5, Number(g.shot) || 3));
    const seconds = shot * colors.length;
    const f = Math.min(20000, Math.max(20, Number(g.frequency) || 440));
    const gaps = (Array.isArray(g.gaps) ? g.gaps : []).slice(0, 50).map((x) => [Math.max(0, Number(x.s) || 0), Math.min(seconds, Number(x.e) || 0)]).filter(([a, b]) => b > a);
    const silent = gaps.map(([a, b]) => `between(t,${a},${b})`).join('+');
    const expr = `${silent ? `if(${silent},0,` : ''}0.5*sin(2*PI*${f}*t)${silent ? ')' : ''}`;
    const c = await caps();
    const ins = colors.flatMap((x) => ['-f', 'lavfi', '-i', `color=c=0x${x.slice(1)}:s=640x360:r=25:d=${shot}`]);
    const graph = `${colors.map((_, i) => `[${i}:v]`).join('')}concat=n=${colors.length}:v=1:a=0,format=yuv420p[v]`;
    const tmp = tmpPath('mp4');
    await run(['-hide_banner', '-nostdin', '-y', ...ins, '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=48000:d=${seconds}`, '-filter_complex', graph, '-map', '[v]', '-map', `${colors.length}:a`,
      '-c:v', c.h264 === 'libx264' ? 'libx264' : 'mpeg4', ...(c.h264 === 'libx264' ? ['-preset', 'veryfast'] : ['-q:v', '4']), '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-shortest', '-movflags', '+faststart', tmp]);
    return adopt(tmp, { name: safeName(g.name) || 'test-shots.mp4', source: 'generated' });
  }

  function mediaList() {
    let names = [];
    try { names = fs.readdirSync(dirs.media).filter((x) => /^med_[a-z0-9]+\.json$/.test(x)); } catch { return { items: [] }; }
    return { items: names.map((x) => publicMedia(readJson(path.join(dirs.media, x)))).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) };
  }

  function mediaRemove(id) {
    const m = mediaMeta(id);
    if (!m) throw new StudioError('not_found', 'no such file in the bin');
    for (const f of [m.file, m.proxy, m.thumb, `${id}.json`].filter(Boolean)) fs.rmSync(path.join(dirs.media, f), { force: true });
    return { removed: true };
  }

  /** Thumbnail, waveform and proxy of a media item (a background job). */
  async function prepare(job) {
    const m = mediaMeta(job.media);
    if (!m) return null;
    const src = path.join(dirs.media, m.file);
    if (m.kind === 'video' || m.kind === 'image') {
      const thumb = `${m.id}.thumb.jpg`;
      const at = m.kind === 'video' ? Math.min(1, (m.duration || 0) / 2) : 0;
      await run(['-hide_banner', '-nostdin', '-y', ...(at ? ['-ss', String(at)] : []), '-i', src, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', path.join(dirs.media, thumb)], { job });
      m.thumb = thumb;
    }
    if (m.kind === 'video' && m.duration > 0.2) {
      // a film strip for the timeline: 24 frames side by side, small
      const n = Math.max(2, Math.min(24, Math.round(m.duration * 2)));
      const strip = `${m.id}.strip.jpg`;
      try {
        await run(['-hide_banner', '-nostdin', '-y', '-i', src, '-vf', `fps=${(n / m.duration).toFixed(5)},scale=128:72:force_original_aspect_ratio=increase,crop=128:72,tile=${n}x1`, '-frames:v', '1', '-q:v', '5', path.join(dirs.media, strip)], { job });
        m.strip = { file: strip, n, w: 128, h: 72 };
      } catch { /* the single thumbnail stays */ }
    }
    if (m.kind === 'image' && Math.max(m.width || 0, m.height || 0) > 1600) {
      const proxy = `${m.id}.proxy.jpg`;
      await run(['-hide_banner', '-nostdin', '-y', '-i', src, '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease', '-q:v', '3', path.join(dirs.media, proxy)], { job });
      m.proxy = proxy;
    }
    if (m.hasAudio && m.duration) {
      const { stdout } = await run(['-hide_banner', '-nostdin', '-i', src, '-vn', '-ac', '1', '-ar', '800', '-f', 's16le', 'pipe:1'], { job, keepStdout: true });
      m.peaks = peaksOf(stdout, Math.min(3000, Math.max(20, Math.round(m.duration * 20))));
    }
    if (m.kind === 'video') {
      // a small copy with a key frame every half second, so scrubbing and playing in the window stay smooth
      const proxy = `${m.id}.proxy.mp4`;
      const c = await caps();
      const v = c.h264 === 'libx264' ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-g', '15', '-keyint_min', '15', '-tune', 'fastdecode'] : ['-c:v', c.h264, '-b:v', '900k', '-g', '15'];
      const total = m.duration || 1;
      await run(['-hide_banner', '-nostdin', '-y', '-i', src, '-vf', 'scale=-2:360,format=yuv420p', '-r', String(Math.min(30, Math.round(m.fps || 30))), ...v,
        ...(m.hasAudio ? ['-c:a', 'aac', '-b:a', '96k', '-ac', '2'] : ['-an']), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', path.join(dirs.media, proxy)],
      { job, onStdout: progressOf(job, total) });
      m.proxy = proxy;
    }
    m.ready = true;
    writeJson(metaPath(m.id), m);
    bus.live('studio.media', { media: publicMedia(m) });
    return publicMedia(m);
  }

  // ---------- projects ----------

  const projPath = (id) => path.join(dirs.projects, `${id}.json`);
  function projectNew(d = {}) {
    const pr = presetById(d.preset) || presetById('youtube');
    return { project: createProject({ name: safeName(d.name), width: pr.width, height: pr.height, fps: pr.fps, preset: pr.id }) };
  }
  function projectSave(d = {}) {
    const p = normalizeProject(d.project);
    p.updatedAt = new Date().toISOString();
    writeJson(projPath(p.id), p);
    return { id: p.id, updatedAt: p.updatedAt };
  }
  function projectOpen(id) {
    if (!ID_RE.test(String(id || ''))) throw new StudioError('bad_request', 'bad project id');
    const p = readJson(projPath(id));
    if (!p) throw new StudioError('not_found', 'no such project');
    return { project: normalizeProject(p) };
  }
  function projectList() {
    let names = [];
    try { names = fs.readdirSync(dirs.projects).filter((x) => x.endsWith('.json')); } catch { return { projects: [] }; }
    const out = [];
    for (const x of names) {
      const p = readJson(path.join(dirs.projects, x));
      if (!p?.id) continue;
      const end = (p.clips || []).reduce((m, c) => Math.max(m, (c.start || 0) + ((c.out - c.in) / (c.speed || 1) || 0)), 0);
      out.push({ id: p.id, name: p.name, preset: p.preset, width: p.width, height: p.height, clips: (p.clips || []).length, seconds: Math.round(end * 10) / 10, updatedAt: p.updatedAt });
    }
    return { projects: out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) };
  }
  function projectRemove(id) {
    if (!ID_RE.test(String(id || ''))) throw new StudioError('bad_request', 'bad project id');
    if (!fs.existsSync(projPath(id))) throw new StudioError('not_found', 'no such project');
    fs.rmSync(projPath(id));
    return { removed: true };
  }
  const projectOf = (d) => (d.project ? normalizeProject(d.project) : projectOpen(d.id || d.projectId).project);

  /** The files a render needs: originals, or proxies for a draft. */
  function mediaMap(p, { proxies = false } = {}) {
    const out = {};
    for (const id of mediaUsed(p)) {
      const m = mediaMeta(id);
      if (!m) throw new StudioError('not_found', 'a file used by the project is no longer in the bin');
      const proxy = proxies && m.proxy && m.kind === 'video' ? path.join(dirs.media, m.proxy) : null;
      out[id] = { file: proxy || path.join(dirs.media, m.file), kind: m.kind, duration: m.duration, width: m.width, height: m.height, hasAudio: !!m.hasAudio };
    }
    return out;
  }

  // ---------- jobs (one ffmpeg at a time; exports before background preparation) ----------

  function enqueue(j) {
    const job = { id: rid('job'), fraction: 0, ...j };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    job.promise.catch(() => {});
    if (job.low) jobs.push(job);
    else { const i = jobs.findIndex((x) => x.low); if (i < 0) jobs.push(job); else jobs.splice(i, 0, job); }
    pump();
    return job;
  }

  function pump() {
    if (running || !jobs.length) return;
    const job = running = jobs.shift();
    job.started = Date.now();
    const work = job.kind === 'export' ? doExport(job) : job.kind === 'prepare' ? prepare(job) : Promise.reject(new StudioError('bad_request', 'unknown job'));
    work.then((result) => {
      if (job.kind !== 'prepare') bus.live('studio.done', { jobId: job.id, kind: job.kind, result });
      job.resolve(result);
    }).catch((err) => {
      const code = job.cancelled ? 'cancelled' : err.code || 'failed';
      if (job.kind === 'prepare') { const m = mediaMeta(job.media); if (m) { m.ready = true; m.prepareError = String(err.message || err).slice(0, 300); writeJson(metaPath(m.id), m); bus.live('studio.media', { media: publicMedia(m) }); } }
      else bus.live('studio.error', { jobId: job.id, kind: job.kind, code, message: String(err.message || err) });
      job.reject(Object.assign(err, { code }));
    }).finally(() => {
      if (job.tmp) fs.rmSync(job.tmp, { recursive: true, force: true });
      running = null;
      pump();
    });
  }

  function progressOf(job, total) {
    const p = createFfmpegProgress(total, ({ fraction }) => {
      job.fraction = fraction;
      const el = (Date.now() - job.started) / 1000;
      const eta = fraction > 0.04 ? Math.max(0, Math.round((el * (1 - fraction)) / fraction)) : job.estimate?.seconds ?? null;
      if (job.kind !== 'prepare' || fraction === 1 || Math.round(fraction * 20) !== Math.round((job.lastSent || 0) * 20)) {
        job.lastSent = fraction;
        bus.live('studio.progress', { jobId: job.id, kind: job.kind, media: job.media, fraction, eta });
      }
    });
    return (c) => p.push(c);
  }

  // ---------- export ----------

  /** Seconds a render takes here: learned from the last exports (per output second per megapixel), else a guess. */
  function estimateRender(seconds, width, height, layers, draft) {
    const mp = (width * height) / 1e6;
    const learned = readJson(speedFile, { samples: [] }).samples || [];
    const cpus = o.cpus || 4;
    let per = learned.length ? [...learned].sort((a, b) => a - b)[Math.floor(learned.length / 2)] : 0.9 * Math.max(0.5, 4 / cpus);
    per *= (1 + 0.12 * Math.max(0, layers - 1)) * (draft ? 0.35 : 1);
    const s = Math.max(3, Math.round(seconds * mp * per + 2));
    return { seconds: s, low: Math.max(2, Math.round(s * 0.6)), high: Math.round(s * 1.7 + 3), learned: learned.length > 0 };
  }
  function learn(ms, seconds, width, height, layers, draft) {
    const mp = (width * height) / 1e6;
    if (!seconds || !mp) return;
    const per = ms / 1000 / (seconds * mp) / ((1 + 0.12 * Math.max(0, layers - 1)) * (draft ? 0.35 : 1));
    const cur = readJson(speedFile, { samples: [] });
    writeJson(speedFile, { samples: [...(cur.samples || []), Math.round(per * 1000) / 1000].slice(-7) });
  }

  /**
   * Starts an export. d: { project | id, preset, format: mp4|webm|mov, reframe?: crop|fit|blur, range?, name? }
   * @returns {{ jobId, estimate, warnings, width, height, seconds }}
   */
  async function exportStart(d = {}) {
    const p = projectOf(d);
    let preset = presetById(d.preset) || (d.preset ? null : presetById(p.preset));
    if (d.preset === 'custom' && d.custom && typeof d.custom === 'object') {
      // the person's own: size, frame rate and bitrate (HDR stays off: everything is 8 bit SDR)
      const ev = (v, lo, hi, def) => Math.round(Math.min(hi, Math.max(lo, Number(v) || def)) / 2) * 2;
      preset = { id: 'custom', network: 'file', name: 'Custom', width: ev(d.custom.width, 128, 4096, 1920), height: ev(d.custom.height, 128, 4096, 1080), fps: Math.min(60, Math.max(10, Number(d.custom.fps) || 30)), vbr: Math.min(80000, Math.max(300, Number(d.custom.vbr) || 8000)), abr: Math.min(320, Math.max(64, Number(d.custom.abr) || 192)), maxSeconds: 0, safe: null };
    }
    if (d.preset && !preset) throw new StudioError('bad_request', 'unknown preset');
    const format = FORMATS[d.format] ? d.format : 'mp4';
    const c = await caps();
    if (format === 'webm' && !c.vp9) throw new StudioError('unavailable', 'this ffmpeg cannot write WebM');
    const seconds = Math.max(0, Math.min(d.range?.to ?? Infinity, p.clips.reduce((m, x) => Math.max(m, x.start + clipLength(x)), 0)) - (d.range?.from || 0));
    if (seconds <= 0.04) throw new StudioError('bad_request', 'the timeline is empty');
    const W = preset?.width || p.width, H = preset?.height || p.height;
    const warnings = checkExport(preset, { seconds, width: p.width, height: p.height, estimatedBytes: preset ? estimateBytes(preset, seconds) : 0 });
    const layers = new Set(p.clips.filter((x) => VISUAL.has(x.kind) || x.kind === 'text').map((x) => x.track)).size;
    const estimate = estimateRender(seconds, W, H, layers, !!preset?.draft);
    if (d.loudness !== undefined) p.loudness = d.loudness === null ? undefined : d.loudness;
    const job = enqueue({ kind: 'export', project: normalizeProject(p), preset, format, reframe: d.reframe, range: d.range, name: safeName(d.name || p.name), estimate, seconds, layers, focusX: d.focusX, encoder: d.encoder || p.encoder || 'cpu' });
    bus.live('studio.progress', { jobId: job.id, kind: 'export', fraction: 0, eta: estimate.seconds, stage: 'waiting' });
    return { jobId: job.id, estimate, warnings, width: W, height: H, seconds: Math.round(seconds * 100) / 100, format, preset: preset?.id || null, promise: job.promise };
  }

  /**
   * The motion files of the clips to stabilize (vidstab, two passes: this is the first), kept per source range so
   * the next export reuses them. Without vidstab in this ffmpeg the render falls back to deshake.
   */
  async function stabilizeAll(p, media, job) {
    const c = await caps();
    const out = {};
    if (!c.vidstab) return out;
    const all = [p, ...Object.values(p.nested || {})].flatMap((x) => x.clips || []);
    for (const clip of all) {
      if (clip.kind !== 'video' || !clip.fx?.stabilize || !media[clip.media]) continue;
      const key = stabKey(clip);
      const abs = path.join(dirs.tmp, 'stab', `${key}.trf`);
      if (!fs.existsSync(abs)) {
        mk(path.dirname(abs));
        bus.live('studio.progress', { jobId: job.id, kind: 'export', fraction: 0, stage: 'stabilizing' });
        await run(['-hide_banner', '-nostdin', '-y', '-ss', String(clip.in), '-t', String(Math.max(0.1, clip.out - clip.in)), '-i', media[clip.media].file,
          '-vf', `vidstabdetect=shakiness=6:accuracy=12:fileformat=ascii:result=${filterPath(abs)}`, '-f', 'null', '-'], { job });
      }
      out[key] = abs;
    }
    return out;
  }

  /** Renders each nested sequence the project shows to a file first (inner ones before outer ones). */
  async function renderNested(p, media, job, { fontFile, c, depth, stab = {} }) {
    if (depth > 4) return;
    for (const [id, seq] of Object.entries(p.nested || {})) {
      if (media[id]) continue;
      const sub = normalizeProject({ ...seq, id: modelId('prj'), width: p.width, height: p.height, fps: p.fps, background: p.background, nested: { ...(p.nested || {}), ...(seq.nested || {}) } });
      await renderNested(sub, media, job, { fontFile, c, depth: depth + 1, stab });
      const dur = sub.clips.reduce((m, x) => Math.max(m, x.start + clipLength(x)), 0);
      if (dur <= 0.04) continue;
      const file = path.join(job.tmp, `${id}.mp4`);
      bus.live('studio.progress', { jobId: job.id, kind: 'export', fraction: 0, stage: 'nested' });
      const r = buildRenderArgs(sub, { media, output: file, format: 'mp4', encoders: { h264: c.h264 }, fontFile, textDir: job.tmp, draft: false, stab });
      for (const f of r.files) fs.writeFileSync(f.path, f.content);
      await run(r.args.filter((a, i, arr) => !(a === '-progress' || arr[i - 1] === '-progress')), { job });
      media[id] = { file, kind: 'video', duration: r.total, width: r.width, height: r.height, hasAudio: true };
    }
  }

  async function doExport(job) {
    const p = job.project;
    const c = await caps();
    job.tmp = path.join(dirs.tmp, job.id);
    mk(job.tmp);
    mk(dirs.exports);
    const id = rid('exp');
    const fmt = FORMATS[job.format];
    const out = path.join(job.tmp, `out.${fmt.ext}`);
    const texts = p.clips.filter((x) => x.kind === 'text').map((x) => `${x.text.value} ${(x.text.words || []).map((w) => w.w).join(' ')}`).join(' ');
    const fontFile = texts.trim() && c.drawtext ? (o.fontFile !== undefined ? o.fontFile : pickFont(texts)) : null;
    const media = mediaMap(p, { proxies: !!job.preset?.draft });
    bus.live('studio.progress', { jobId: job.id, kind: 'export', fraction: 0, stage: 'preparing' });
    const stab = await stabilizeAll(p, media, job);
    await renderNested(p, media, job, { fontFile, c, depth: 0, stab });
    let pick = { id: 'cpu', codec: c.h264, gpu: false };
    if (job.format !== 'webm' && job.encoder && job.encoder !== 'cpu') pick = pickEncoder({ want: job.encoder, working: await gpuWorking(), cpu: c.h264 });
    const build = (enc) => buildRenderArgs(p, {
      media, output: out, format: job.format, preset: job.preset, stab,
      encoders: { h264: enc.codec, gpu: enc.gpu, vp9: c.vp9, opus: c.opus }, fontFile, textDir: job.tmp, range: job.range, reframe: job.reframe, focusX: job.focusX, draft: !!job.preset?.draft
    });
    let r = build(pick);
    for (const f of r.files) fs.writeFileSync(f.path, f.content);
    if (texts.trim() && !fontFile) r.warnings.push('text_unavailable');
    if (pick.fallback) r.warnings.push('gpu_unavailable');
    const t0 = Date.now();
    try {
      await run(r.args, { job, onStdout: progressOf(job, r.total) });
    } catch (err) {
      // a GPU encoder can fail mid way (driver, memory): the same render again on the CPU
      if (!pick.gpu || job.cancelled) throw err;
      pick = { id: 'cpu', codec: c.h264, gpu: false };
      r = build(pick);
      r.warnings.push('gpu_failed');
      await run(r.args, { job, onStdout: progressOf(job, r.total) });
    }
    if (!fs.existsSync(out) || !fs.statSync(out).size) throw new StudioError('failed', 'the video tool finished without a file');
    const file = `${id}.${fmt.ext}`;
    fs.renameSync(out, path.join(dirs.exports, file));
    const ms = Date.now() - t0;
    learn(ms, r.total, r.width, r.height, job.layers, !!job.preset?.draft);
    const meta = {
      id, kind: 'video', file, name: job.name || '', format: job.format, mime: fmt.mime, preset: job.preset?.id || null, network: job.preset?.network || null,
      width: r.width, height: r.height, fps: r.fps, seconds: r.total, bytes: fs.statSync(path.join(dirs.exports, file)).size, ms,
      estimate: job.estimate, warnings: r.warnings, reframe: r.reframe, project: p.id, encoder: pick.id, createdAt: new Date().toISOString()
    };
    writeJson(path.join(dirs.exports, `${id}.json`), meta);
    return publicExport(meta);
  }

  const publicExport = (m) => m && ({ ...m, url: `/api/studio/export?id=${m.id}`, downloadUrl: `/api/studio/export?id=${m.id}&download=1`, folder: dirs.exports });
  function exportFile(id) {
    if (!EXP_RE.test(String(id || ''))) return null;
    const m = readJson(path.join(dirs.exports, `${id}.json`));
    if (!m) return null;
    const f = path.join(dirs.exports, m.file);
    return fs.existsSync(f) ? { file: f, meta: m } : null;
  }
  function exportList() {
    let names = [];
    try { names = fs.readdirSync(dirs.exports).filter((x) => /^exp_[a-z0-9]+\.json$/.test(x)); } catch { return { items: [] }; }
    return { items: names.map((x) => publicExport(readJson(path.join(dirs.exports, x)))).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) };
  }
  /** What an exported file really holds (read back by ffmpeg): length, size, sound. */
  async function exportProbe(id) {
    const e = exportFile(id);
    if (!e) throw new StudioError('not_found', 'no such export');
    const r = await probeFile(e.file);
    return { id, duration: r.duration, width: r.width || null, height: r.height || null, fps: r.fps || null, hasAudio: r.hasAudio, hasVideo: r.hasVideo, vcodec: r.vcodec || null, acodec: r.acodec || null, bytes: fs.statSync(e.file).size };
  }
  function exportRemove(id) {
    const e = exportFile(id);
    if (!e) throw new StudioError('not_found', 'no such export');
    fs.rmSync(e.file, { force: true });
    fs.rmSync(path.join(dirs.exports, `${id}.json`), { force: true });
    return { removed: true };
  }

  function cancel(d = {}) {
    let n = 0;
    for (let i = jobs.length - 1; i >= 0; i--) {
      if (!d.jobId || jobs[i].id === d.jobId) {
        const j = jobs.splice(i, 1)[0];
        j.cancelled = true;
        j.reject(new StudioError('cancelled', 'stopped'));
        if (j.kind !== 'prepare') bus.live('studio.error', { jobId: j.id, kind: j.kind, code: 'cancelled', message: 'stopped' });
        n++;
      }
    }
    if (running && (!d.jobId || running.id === d.jobId)) {
      running.cancelled = true;
      const ch = running.child;
      if (ch) { try { ch.kill('SIGTERM'); } catch { /* gone */ } setTimeout(() => { try { if (ch.exitCode == null) ch.kill('SIGKILL'); } catch { /* gone */ } }, 3000).unref?.(); }
      n++;
    }
    return { cancelled: n };
  }

  // ---------- tools ----------

  /** Where a clip's sound comes from: its file and the source range it plays. */
  function sourceOf(p, clipId) {
    const c = p.clips.find((x) => x.id === clipId);
    if (!c) throw new StudioError('not_found', 'no such clip');
    if (c.kind !== 'video' && c.kind !== 'audio') throw new StudioError('bad_request', 'this clip has no sound to analyse');
    const m = mediaMeta(c.media);
    if (!m) throw new StudioError('not_found', 'the clip file is no longer in the bin');
    if (!m.hasAudio) throw new StudioError('bad_request', 'this clip has no sound');
    return { c, m, file: path.join(dirs.media, m.file) };
  }

  /** Silences in a file range (silencedetect). */
  async function detectSilences(file, from, to, { noise = -35, min = 0.4 } = {}) {
    const { stderr } = await run(['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(Math.max(0.05, to - from)), '-i', file, '-vn', '-af',
      `silencedetect=noise=${Math.min(-10, Math.max(-80, Number(noise) || -35))}dB:d=${Math.min(10, Math.max(0.1, Number(min) || 0.4))}`, '-f', 'null', '-'], { maxErr: 2000000 });
    return parseSilences(stderr, to - from).map((x) => ({ s: Math.round((x.s + from) * 1000) / 1000, e: Math.round((x.e + from) * 1000) / 1000 }));
  }

  /**
   * Takes the silent parts out of a clip: { project, clipId, noise?, min?, pad?, allTracks? }
   * @returns {{ project, removed: number, cuts: number, silences }}
   */
  async function removeSilences(d = {}) {
    const p = projectOf(d);
    const c0 = p.clips.find((x) => x.id === d.clipId);
    if (!c0) throw new StudioError('not_found', 'no such clip');
    const pad = Math.min(0.5, Math.max(0, d.pad ?? 0.1));
    const min = Math.max(0.15, Number(d.min) || 0.5);
    let silences, from, to;
    if (c0.kind === 'tone') {
      from = 0; to = clipLength(c0);
      silences = (c0.gaps || []).filter((g) => g.e - g.s >= min);
    } else {
      const { c, file } = sourceOf(p, d.clipId);
      from = c.in; to = c.out;
      silences = await detectSilences(file, from, to, { noise: d.noise, min });
    }
    const keep = keepFromSilences(silences, { from, to, pad, minGap: min });
    const before = clipLength(c0);
    if (!keep.length) throw new StudioError('bad_request', 'the whole clip is silent');
    const np = keepRanges(p, c0.id, keep, { ripple: true, allTracks: !!d.allTracks });
    const after = keep.reduce((n, k) => n + (k.e - k.s), 0) / (c0.kind === 'tone' ? 1 : c0.speed);
    return { project: np, removed: Math.round((before - after) * 1000) / 1000, cuts: Math.max(0, keep.length - 1), silences, keep };
  }

  /** Speech to text of a clip's source range with estimated word times (source seconds). */
  async function transcribeRange(file, from, to, lang, job) {
    if (!o.voice?.transcribe) throw new StudioError('needs_install', 'speech recognition is not available', { what: 'voice' });
    const silences = await detectSilences(file, from, to, { noise: -38, min: 0.35 });
    const rel = silences.map((x) => ({ s: x.s - from, e: x.e - from }));
    const pieces = speechPieces(rel, to - from, { maxLen: 12 });
    const words = [];
    let i = 0;
    for (const pc of pieces) {
      if (job?.cancelled) throw new StudioError('cancelled', 'stopped');
      const { stdout } = await run(['-hide_banner', '-nostdin', '-ss', String(from + pc.s), '-t', String(pc.e - pc.s), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { keepStdout: true });
      let text = '';
      try { text = (await o.voice.transcribe(stdout, lang || 'auto'))?.text || ''; } catch (err) {
        if (err.code === 'needs_download') throw new StudioError('needs_install', 'the local speech model is not installed', { what: 'voice' });
        throw err;
      }
      words.push(...spreadWords(String(text).replace(/\[[^\]]*\]|\([^)]*\)/g, ' '), from + pc.s, from + pc.e));
      bus.live('studio.progress', { jobId: job?.id || null, kind: 'captions', fraction: Math.round((++i / pieces.length) * 1000) / 1000 });
    }
    return words;
  }

  /**
   * Captions from what is said in a clip: { project, clipId, lang?, style?: line|words|pop, y? }
   * Adds one caption clip per cue on a captions track. @returns {{ project, cues, srt, text }}
   */
  async function autoCaptions(d = {}) {
    let p = projectOf(d);
    const { c, file } = sourceOf(p, d.clipId);
    const words = await transcribeRange(file, c.in, c.out, d.lang);
    if (!words.length) return { project: p, cues: [], srt: '', text: '', empty: true };
    // source time to timeline time
    const toT = (s) => c.start + (s - c.in) / c.speed;
    const timeline = words.map((w) => ({ w: w.w, s: toT(w.s), e: toT(w.e) }));
    const cues = cuesFromWords(timeline, { maxWords: d.style === 'pop' ? 3 : 6 });
    let track = p.tracks.find((t) => t.kind === 'text' && t.name === 'captions');
    if (!track) { p = addTrack(p, 'text'); p.tracks[0].name = 'captions'; track = p.tracks[0]; }
    const style = ['line', 'words', 'pop'].includes(d.style) ? d.style : 'words';
    for (const cue of cues) {
      p = addClip(p, {
        kind: 'text', track: track.id, start: cue.s, out: Math.max(0.3, cue.e - cue.s), caption: true, name: cue.text.slice(0, 40),
        text: { value: cue.text, style, anim: 'none', size: style === 'pop' ? 0.075 : 0.055, y: Number(d.y) || 0.8, box: style === 'line', words: cue.words.map((w) => ({ w: w.w, s: w.s - cue.s, e: w.e - cue.s })) }
      });
    }
    return { project: p, cues: cues.map((x) => ({ s: x.s, e: x.e, text: x.text })), srt: toSrt(cues), text: words.map((w) => w.w).join(' '), words: timeline };
  }

  /** The transcript of a clip with word times on the timeline, for editing by text: { project, clipId, lang? } */
  async function transcript(d = {}) {
    const p = projectOf(d);
    const { c, file } = sourceOf(p, d.clipId);
    const words = await transcribeRange(file, c.in, c.out, d.lang);
    return { clipId: c.id, words, text: words.map((w) => w.w).join(' ') };
  }

  /** Cuts a clip down to the given source ranges (from the transcript editor): { project, clipId, keep: [{ s, e }] } */
  function cutTo(d = {}) {
    const p = projectOf(d);
    if (!Array.isArray(d.keep) || !d.keep.length) throw new StudioError('bad_request', 'nothing to keep');
    return { project: keepRanges(p, d.clipId, d.keep.map((k) => ({ s: Number(k.s), e: Number(k.e) })), { ripple: true, allTracks: !!d.allTracks }) };
  }

  /**
   * Auto reframe to another shape (vertical by default): the project takes the preset's size and every picture
   * and video clip is cropped around the detail it shows. { project, preset } @returns {{ project, focus }}
   */
  async function reframe(d = {}) {
    const p = projectOf(d);
    const pr = presetById(d.preset || 'instagram_reels');
    if (!pr) throw new StudioError('bad_request', 'unknown preset');
    const dstAspect = pr.width / pr.height;
    const n = JSON.parse(JSON.stringify(p));
    n.id = modelId('prj');
    n.name = `${p.name || ''}${p.name ? ' ' : ''}(${aspectOf(pr.width, pr.height)})`.trim();
    n.width = pr.width; n.height = pr.height; n.fps = Math.min(p.fps, pr.fps); n.preset = pr.id;
    const focus = {};
    for (const c of n.clips) {
      if (c.kind !== 'video' && c.kind !== 'image') continue;
      const m = mediaMeta(c.media);
      if (!m?.width || !m?.height) continue;
      const src = path.join(dirs.media, m.file);
      const samples = [];
      const W = 64, H = Math.max(8, Math.round((64 * m.height) / m.width));
      const len = clipLength(c);
      const count = c.kind === 'image' ? 1 : Math.min(8, Math.max(2, Math.round(len)));
      const args = c.kind === 'image'
        ? ['-hide_banner', '-nostdin', '-i', src, '-frames:v', '1', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', 'pipe:1']
        : ['-hide_banner', '-nostdin', '-ss', String(c.in), '-t', String(c.out - c.in), '-i', src, '-an', '-vf', `fps=${count}/${Math.max(0.1, c.out - c.in).toFixed(3)},scale=${W}:${H},format=gray`, '-frames:v', String(count), '-f', 'rawvideo', 'pipe:1'];
      const { stdout } = await run(args, { keepStdout: true });
      for (let off = 0; off + W * H <= stdout.length; off += W * H) samples.push(focusOf(stdout.subarray(off, off + W * H), W, H));
      const f = clipFocus(samples);
      c.transform = { ...c.transform, fit: 'cover', focusX: cropOffset(f.x, m.width / m.height, dstAspect), focusY: 0.5 };
      focus[c.id] = { x: f.x, offset: c.transform.focusX, samples: samples.length };
    }
    return { project: normalizeProject(n), focus };
  }

  /** A voiceover in the local voice as a sound in the bin: { text, lang?, voice? } */
  async function voiceover(d = {}) {
    const text = String(d.text || '').trim().slice(0, 5000);
    if (!text) throw new StudioError('bad_request', 'write what the voice should say');
    const r = check(text, { kind: 'text' });
    if (r.blocked) return { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) };
    if (!o.voice?.speak) throw new StudioError('needs_install', 'no local voice is available', { what: 'voice' });
    let out;
    try { out = await speakNarration((x) => o.voice.speak(x), text, { lang: d.lang || 'en', voice: d.voice }); } catch (err) {
      if (err.code === 'needs_download') throw new StudioError('needs_install', 'no local voice is installed for this language', { what: 'voice' });
      throw err;
    }
    need();
    const tmp = tmpPath('wav');
    fs.writeFileSync(tmp, out.wav);
    const media = await adopt(tmp, { name: `${text.slice(0, 40)}.wav`, source: 'voiceover', extra: { text } });
    return { media, seconds: out.seconds };
  }

  /** A picture from the picture engine into the bin: { prompt, aspect? } (waits for the picture). */
  async function generateImage(d = {}) {
    const prompt = String(d.prompt || '').trim().slice(0, 2000);
    if (!prompt) throw new StudioError('bad_request', 'describe the picture first');
    const r = check(prompt, { kind: 'image' });
    if (r.blocked) return { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) };
    if (!o.image) throw new StudioError('needs_install', 'the picture engine is not available', { what: 'image' });
    const st = await o.image.status();
    if (!st.ready) throw new StudioError('needs_install', 'the picture engine is not installed yet', { what: 'image' });
    const g = await o.image.generateAndWait({ prompt, aspect: d.aspect || '16:9', count: 1 });
    if (g.refused) return g;
    const media = await mediaAdd({ imageId: g.images[0].id });
    return { media, imageId: g.images[0].id };
  }

  /**
   * A cover picture: the frame at time t of the project in the preset's shape, with a big title over it.
   * { project, t?, title?, preset? } @returns the export record (a JPG)
   */
  async function cover(d = {}) {
    let p = projectOf(d);
    const preset = presetById(d.preset) || presetById(p.preset) || null;
    const total = p.clips.reduce((m, x) => Math.max(m, x.start + clipLength(x)), 0);
    if (!total) throw new StudioError('bad_request', 'the timeline is empty');
    const t = Math.min(Math.max(0, Number(d.t) || total * 0.3), Math.max(0, total - 0.1));
    const title = String(d.title || '').trim().slice(0, 120);
    if (title) {
      const tr = addTrack(p, 'text');
      p = addClip(tr, { kind: 'text', track: tr.tracks[0].id, start: Math.max(0, t - 0.05), out: 1, text: { value: title, size: 0.1, y: 0.5, box: true, boxOpacity: 0.6, anim: 'none' } });
    }
    const c = await caps();
    const id = rid('exp');
    mk(dirs.exports);
    const tmp = path.join(dirs.tmp, id);
    mk(tmp);
    try {
      const out = path.join(tmp, 'cover.jpg');
      const fontFile = title && c.drawtext ? (o.fontFile !== undefined ? o.fontFile : pickFont(title)) : null;
      const r = buildRenderArgs(p, { media: mediaMap(p), output: out, preset, fontFile, textDir: tmp, range: { from: t, to: Math.min(total, t + 0.2) }, reframe: d.reframe, still: true, encoders: { h264: c.h264 } });
      for (const f of r.files) fs.writeFileSync(f.path, f.content);
      await run(r.args);
      const file = `${id}.jpg`;
      fs.renameSync(out, path.join(dirs.exports, file));
      const meta = { id, kind: 'cover', file, name: title || p.name || '', format: 'jpg', mime: 'image/jpeg', preset: preset?.id || null, width: r.width, height: r.height, t, bytes: fs.statSync(path.join(dirs.exports, file)).size, project: p.id, createdAt: new Date().toISOString(), warnings: r.warnings };
      writeJson(path.join(dirs.exports, `${id}.json`), meta);
      return publicExport(meta);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  /** Title, caption and hashtags per network from the project's words: { project, networks, lang?, transcript? } */
  async function social(d = {}) {
    const p = projectOf(d);
    const words = p.clips.filter((x) => x.kind === 'text').sort((a, b) => a.start - b.start).map((x) => x.text.value).join(' ');
    const text = `${words} ${String(d.transcript || '')}`.replace(/\s+/g, ' ').trim();
    const r = check(`${p.name}\n${text}`, { kind: 'text' });
    if (r.blocked) return { refused: true, rule: r.rule, message: r.message, key: refusalKey(r.rule) };
    const networks = (Array.isArray(d.networks) && d.networks.length ? d.networks : ['instagram', 'tiktok', 'youtube']).filter((n) => NETWORK_RULES[n]);
    return writePosts({ networks, title: d.title || p.name, text, lang: d.lang, turn: o.turn });
  }

  /** Opens the exports folder in the file manager of this computer. */
  function reveal() {
    mk(dirs.exports);
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    try { const c = (o.spawnImpl || spawn)(cmd, [dirs.exports], { detached: true, stdio: 'ignore', windowsHide: false }); c.on?.('error', () => {}); c.unref?.(); } catch { return { opened: false, folder: dirs.exports }; }
    return { opened: true, folder: dirs.exports };
  }

  async function status() {
    const bin = ffmpegBin();
    let c = null;
    if (bin) { try { c = await caps(); } catch { c = null; } }
    let img = null;
    try { img = o.image ? await o.image.status() : null; } catch { img = null; }
    let vs = null;
    try { vs = o.video ? await o.video.status() : null; } catch { vs = null; }
    return {
      ffmpeg: { installed: !!bin, available: vs ? !!vs.ffmpeg?.available : !!bin, size: vs?.ffmpeg?.size || null, downloading: vs?.ffmpeg?.downloading || null, license: vs?.ffmpeg?.license || null },
      caps: c, formats: Object.keys(FORMATS).filter((f) => f !== 'webm' || c?.vp9), gpu: gpuCache,
      presets: PRESETS.map(describePreset),
      tools: { captions: !!o.voice?.transcribe, voiceover: !!o.voice?.speak, image: !!img?.ready, imageInstalled: !!img, writer: !!o.turn, vision: !!o.vision },
      queue: { running: running && running.kind !== 'prepare' ? { jobId: running.id, kind: running.kind, fraction: running.fraction } : null, waiting: jobs.filter((j) => !j.low).length, preparing: (running?.kind === 'prepare' ? 1 : 0) + jobs.filter((j) => j.low).length }
    };
  }

  /** Installs ffmpeg through the video maker (same download, same consent card). */
  async function install(d = {}) {
    if (!o.video?.install) throw new StudioError('unavailable', 'the video tool cannot be installed from here');
    const r = await o.video.install({ what: 'ffmpeg', yes: d.yes === true });
    capsCache = null;
    return r;
  }

  // analysis, editing by prompt, a reference's style, b-roll (src/video/studio/smart.js)
  const smart = createSmartTools({ o, run, caps, mediaMeta, mediaList, dirs, projectOf, detectSilences, transcribeRange, autoCaptions, reframe, generateImage, adopt, tmpPath, bus, check, StudioError });

  return {
    analyze: smart.analyze, editByPrompt: smart.editByPrompt, styleRef: smart.styleRef, broll: smart.broll,
    status, install, caps, gpu, probeFile, upload, mediaAdd, mediaList, mediaRemove, mediaFile, mediaMeta: (id) => publicMedia(mediaMeta(id)),
    projectNew, projectSave, projectOpen, projectList, projectRemove,
    exportStart, exportList, exportRemove, exportFile, exportProbe, cancel,
    removeSilences, autoCaptions, transcript, cutTo, reframe, voiceover, generateImage, cover, social, reveal, detectSilences,
    trackFor, dirs,
    get running() { return running; },
    close() { cancel({}); }
  };
}
