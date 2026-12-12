// The screen vision plug-in of the engine (loaded by src/index.js like the voice and GitHub plug-ins).
//
// Commands (the person at this computer only; a Code together guest or a peer never reaches them):
//   vision.status  {}                                   model, device, sizes, what is installed, slow or not
//   vision.install { yes: true, id? }                   the yes (size shown first): download the runtime and model
//   vision.install.cancel {}                            stop the download (the .part stays for resume)
//   vision.select  { id | null }                        another catalog model (null: back to the recommendation)
//   vision.ask     { askId?, images?: [dataUrl], frames?: [frameId], question, transcript?, mode, lang? }
//                  -> { askId, text } | { refused: true, rule, key, message }   tokens stream as live frames
//   vision.cancel  { askId }                            stop that answer now
//   vision.stop    {}                                   stop llama-server now (frees its memory)
//   screen.capture { display?, region?: {x,y,w,h}, keep? } -> { dataUrl, frameId, width, height, scale }
//   screen.record  { seconds?, fps?, max?, video? }     a short recording with the engine's capture (record.js):
//                  -> { frames: [{ id, at, why }], captured, seconds, fps, width, height, video: { id, bytes, encoder } | { skipped } }
//                  progress as screen.recording { elapsed, captured, changes } frames; screen.record.stop {} ends it early
//   screen.describe { frameId?, question?, lang? }      a screenshot (or a kept frame) in words: OCR text, window, description
//                  -> { text, ocr, window, answer, via: 'vision'|'ocr', frameId }
// Routes:
//   POST /api/vision/frames   body: one JPEG (or PNG, WebP) frame, at most 4 MB -> { id, bytes, type }
//   GET  /api/screen/recording?id=<video id>   the MP4 of a recording
// Live frames: vision.token { askId, text }, vision.done { askId, error? }, vision.download { id, phase, received, total, bps, done?, error? }
import { checkContent, refusalKey } from '../policy/content.js';
import { createVision, VisionError } from './index.js';
import { FrameStore, MAX_FRAME_BYTES, MAX_IMAGE_BYTES, MAX_IMAGES } from './images.js';
import { MODES, buildPrompt } from './prompts.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { recordScreen, encodeVideo, describeScreen } from './record.js';

const STATUS = { bad_request: 400, bad_type: 415, not_found: 404, too_large: 413, forbidden: 403, conflict: 409 };
const MAX_CAPTURE_BYTES = MAX_IMAGE_BYTES;
const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'too_large', 'needs_consent', 'needs_download', 'no_capture', 'aborted'];

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

/** Reads a request body up to `limit` bytes; over it, rejects with too_large and drains the rest. */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => new VisionError('too_large', `a frame is ${Math.round(limit / 1024 / 1024)} MB at most`);
    if (Number(req.headers?.['content-length']) > limit) { req.resume(); reject(tooLarge()); return; }
    let size = 0;
    let over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; reject(tooLarge()); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

/** Screen capture is for the person at this computer: never a Code together guest (`as`), a peer or the crew. */
function localOnly(d, ctx) {
  if (d && typeof d === 'object' && d.as) throw new VisionError('forbidden', 'screen vision is for the person at this computer');
  const kind = ctx?.origin?.kind;
  if (kind && kind !== 'user' && kind !== 'system') throw new VisionError('forbidden', 'screen vision is for the person at this computer');
}

const regionOf = (r) => (r && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(Number(r[k]))) && Number(r.w) > 0 && Number(r.h) > 0
  ? { x: Math.round(Number(r.x)), y: Math.round(Number(r.y)), w: Math.round(Number(r.w)), h: Math.round(Number(r.h)) } : undefined);

/**
 * Registers the commands and the route.
 * @param {{ server: { command: Function, route: Function }, vision: ReturnType<typeof createVision>, bus: any, frames?: FrameStore,
 *   capture?: (opts: object) => Promise<{ png: Buffer, width: number, height: number, scale: number }>, maxFrameBytes?: number }} o
 */
export function registerVision(o) {
  const { server, vision, bus } = o;
  const frames = o.frames || new FrameStore({ maxFrameBytes: o.maxFrameBytes || MAX_FRAME_BYTES });
  const asks = new Map();
  let seq = 0;
  const capture = o.capture || (async (opts) => {
    let mod;
    try { mod = await import('../control/screen.js'); } catch {
      throw new VisionError('no_capture', 'screen capture is not available in this build');
    }
    return mod.captureScreen(opts);
  });

  const wrap = (fn) => async (d, client, ctx) => {
    localOnly(d, ctx);
    try { return await fn(d || {}, client, ctx); } catch (err) {
      const code = PASS.includes(err.code) ? err.code : /^vision_/.test(err.code || '') ? err.code : 'internal';
      throw Object.assign(new VisionError(code, String(err.message || err)), err.info ? { info: err.info } : {});
    }
  };

  server.command('vision.status', wrap(async () => { await vision.detect?.(); return vision.status(); }));

  server.command('vision.install', wrap(async (d) => {
    if (d.yes !== true) throw new VisionError('bad_request', 'vision.install needs yes: true from the user');
    if (d.id) vision.select(String(d.id));
    // The download runs on; progress comes as vision.download live frames.
    vision.ensure({ consent: true }).catch(() => { /* reported through vision.download */ });
    return { installing: true };
  }));
  server.command('vision.install.cancel', wrap(() => ({ cancelled: vision.cancelInstall() })));
  server.command('vision.select', wrap((d) => vision.select(d.id ?? null)));
  server.command('vision.stop', wrap(() => { vision.stop(); return {}; }));

  server.command('vision.ask', wrap(async (d) => {
    const askId = /^[\w-]{1,40}$/.test(String(d.askId || '')) ? String(d.askId) : `v_${Date.now().toString(36)}${++seq}`;
    const question = String(d.question || '').slice(0, 4000);
    const transcript = String(d.transcript || '').slice(0, 8000);
    for (const text of [question, transcript]) {
      const c = checkContent(text, { kind: 'text' });
      if (c.blocked) return { askId, refused: true, rule: c.rule, key: refusalKey(c.rule), message: c.message };
    }
    const mode = MODES.includes(d.mode) ? d.mode : 'free';
    const urls = [];
    for (const id of (Array.isArray(d.frames) ? d.frames : []).slice(0, 96)) urls.push(frames.dataUrl(id));
    for (const img of (Array.isArray(d.images) ? d.images : []).slice(0, MAX_IMAGES)) urls.push(String(img));
    if (!urls.length) throw new VisionError('bad_request', 'vision.ask needs at least one image or frame');
    const { system, prompt } = buildPrompt({ mode, question, transcript, lang: typeof d.lang === 'string' ? d.lang : undefined, frames: urls.length });
    const ctrl = new AbortController();
    asks.set(askId, ctrl);
    try {
      const r = await vision.ask({ images: urls, prompt, system, maxTokens: mode === 'summarize_lesson' ? 1400 : 1024, signal: ctrl.signal, onToken: (text) => bus.live('vision.token', { askId, text }) });
      bus.live('vision.done', { askId });
      return { askId, text: r.text, mode };
    } catch (err) {
      bus.live('vision.done', { askId, error: err.code || 'failed' });
      throw err;
    } finally {
      asks.delete(askId);
    }
  }));

  server.command('vision.cancel', wrap((d) => {
    const c = asks.get(String(d.askId || ''));
    if (!c) return { cancelled: false };
    c.abort();
    return { cancelled: true };
  }));

  server.command('screen.capture', wrap(async (d) => {
    const opts = {};
    if (Number.isInteger(d.display)) opts.display = d.display;
    const region = regionOf(d.region);
    if (region) opts.region = region;
    let shot;
    try { shot = await capture(opts); } catch (err) {
      throw new VisionError(err.code === 'no_capture' ? 'no_capture' : 'internal', String(err.message || err));
    }
    const png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png);
    const out = { dataUrl: `data:image/png;base64,${png.toString('base64')}`, width: shot.width, height: shot.height, scale: shot.scale ?? 1 };
    // Kept for a follow-up question without sending the picture back (a capture may be larger than an upload).
    if (d.keep !== false) {
      try { out.frameId = frames.put(png, MAX_CAPTURE_BYTES).id; } catch { /* too large to keep */ }
    }
    return out;
  }));

  // ---------- recording and describing ----------
  let recording = null;
  const recDir = o.home ? path.join(o.home, 'vision', 'recordings') : null;
  server.command('screen.record', wrap(async (d) => {
    if (recording) throw new VisionError('conflict', 'a recording is already running');
    const ctrl = new AbortController();
    recording = ctrl;
    const tmp = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'hd-rec-'));
    try {
      let rec;
      try {
        rec = await recordScreen({
          capture: () => capture({}), seconds: d.seconds, fps: d.fps, max: d.max, signal: ctrl.signal, dir: tmp,
          onProgress: (p) => bus.live('screen.recording', p)
        });
      } catch (err) {
        throw new VisionError(err.code === 'no_capture' ? 'no_capture' : 'internal', String(err.message || err));
      }
      const out = { captured: rec.captured, seconds: rec.seconds, fps: rec.fps, width: rec.width, height: rec.height, frames: [] };
      for (const k of rec.keys) {
        try { out.frames.push({ id: frames.put(fs.readFileSync(k.file), MAX_CAPTURE_BYTES).id, at: k.at, why: k.why }); } catch { /* too large to keep */ }
      }
      if (d.video === false) out.video = { skipped: 'not_asked' };
      else {
        const bin = o.ffmpeg ? await o.ffmpeg() : null;
        if (!bin || !recDir || rec.captured < 2) out.video = { skipped: bin ? 'too_short' : 'no_ffmpeg' };
        else {
          fs.mkdirSync(recDir, { recursive: true });
          const id = `rec_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
          let encoder = 'libx264';
          try { encoder = (await (await import('../video/ffmpeg.js')).probeFfmpeg(bin)).encoder; } catch { /* the default */ }
          try {
            const v = await encodeVideo({ bin, dir: tmp, fps: rec.fps, out: path.join(recDir, `${id}.mp4`), encoder });
            out.video = { id, bytes: v.bytes, encoder: v.encoder };
          } catch (err) { out.video = { skipped: 'encode_failed', error: String(err.message).slice(0, 200) }; }
        }
      }
      return out;
    } finally {
      recording = null;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }));
  server.command('screen.record.stop', wrap(() => { const r = !!recording; recording?.abort(); return { stopped: r }; }));

  server.command('screen.describe', wrap(async (d) => {
    let png;
    let frameId = null;
    if (d.frameId) {
      const f = frames.get(d.frameId);
      if (!f) throw new VisionError('not_found', 'that frame is gone (frames are kept for 30 minutes)');
      png = f.buf;
      frameId = String(d.frameId);
    } else {
      let shot;
      try { shot = await capture({}); } catch (err) { throw new VisionError(err.code === 'no_capture' ? 'no_capture' : 'internal', String(err.message || err)); }
      png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png);
      try { frameId = frames.put(png, MAX_CAPTURE_BYTES).id; } catch { /* too large to keep */ }
    }
    const question = String(d.question || '').slice(0, 2000);
    if (question) {
      const c = checkContent(question, { kind: 'text' });
      if (c.blocked) return { refused: true, rule: c.rule, key: refusalKey(c.rule), message: c.message };
    }
    const os = await import('../wow/osinfo.js').catch(() => ({}));
    const kind = os.systemOcr ? os.systemOcr() : null;
    const r = await describeScreen({ png, ocrKind: kind, ocr: (buf) => os.ocrPng(buf), window: os.activeWindow ? () => os.activeWindow() : null, vision: d.model === false ? null : vision, question, lang: d.lang });
    return { ...r, frameId };
  }));

  server.route('GET', '/api/screen/recording', async (req, res) => {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    const file = recDir && /^rec_[a-z0-9]+$/.test(id) ? path.join(recDir, `${id}.mp4`) : null;
    if (!file || !fs.existsSync(file)) return sendJson(res, 404, { error: { code: 'not_found', message: 'no such recording' } });
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': fs.statSync(file).size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
  });

  server.route('POST', '/api/vision/frames', async (req, res) => {
    try {
      const buf = await readBody(req, frames.o.maxFrameBytes);
      sendJson(res, 200, frames.put(buf));
    } catch (err) {
      sendJson(res, STATUS[err.code] || 500, { error: { code: err.code || 'internal', message: String(err.message || err) } });
    }
  });

  return { frames, asks };
}

/** The plug-in entry: same shape as src/voice/index.js voicePlugin. */
export default function visionPlugin({ bus, server, config = {}, log }) {
  if (!config.home) return null;
  const vision = createVision({ home: config.home, bus, log });
  // ffmpeg for the MP4 of a recording: the one the video plug-in downloaded (never downloaded from here)
  const ffmpeg = async () => { try { return (await import('../video/ffmpeg.js')).ffmpegInstalled(config.home) || null; } catch { return null; } };
  registerVision({ server, vision, bus, home: config.home, ffmpeg });
  return vision;
}
