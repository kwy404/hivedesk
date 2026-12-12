// Screen vision mode, the engine side of "record" and "describe" (1h):
//   recordScreen: a short recording of the screen with the engine's own capture (the path that works in the
//     desktop shell and on every OS, where the page's getDisplayMedia may not). Key frames are kept smartly: every
//     frame where the screen changed (scene change) plus a steady one every few seconds, at most `max`, evenly
//     spread. With ffmpeg installed the whole recording is also an MP4 (H.264 when the build has it).
//   describeScreen: what is on a screenshot in words: the text read by the system's OCR (Windows OCR, the macOS
//     Vision framework, Tesseract on Linux), the window in front, and the local vision model's description when
//     one is installed. Everything stays on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createChangeDetector } from '../live/frames.js';
import { spread } from './catalog.js';

export const RECORD_LIMITS = Object.freeze({ maxSeconds: 180, maxFps: 4, minFps: 0.25, maxKeep: 48, steadyMs: 5000 });

const sleep = (ms, signal) => new Promise((resolve) => {
  if (ms <= 0 || signal?.aborted) return resolve();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener?.('abort', done); resolve(); }
  signal?.addEventListener?.('abort', done, { once: true });
});

/**
 * Which captured frames to keep: changes first, then the steady ones, capped and spread over the recording.
 * @param {Array<{ i: number, at: number, changed: boolean }>} list
 */
export function pickKeyFrames(list, { max = 24, steadyMs = RECORD_LIMITS.steadyMs } = {}) {
  if (!list.length) return [];
  const keep = [];
  let lastAt = -Infinity;
  for (const f of list) {
    const why = f.i === 0 ? 'first' : f.changed ? 'change' : f.at - lastAt >= steadyMs ? 'steady' : null;
    if (why) { keep.push({ ...f, why }); lastAt = f.at; }
  }
  const last = list[list.length - 1];
  if (keep[keep.length - 1]?.i !== last.i) keep.push({ ...last, why: 'last' });
  if (keep.length <= max) return keep;
  const changes = keep.filter((f) => f.why === 'change' || f.why === 'first' || f.why === 'last');
  return spread(changes.length >= max ? changes : keep, max);
}

/**
 * Records the screen.
 * @param {{ capture: () => Promise<{ png: Buffer, width: number, height: number }>, seconds?: number, fps?: number, max?: number,
 *   signal?: AbortSignal, onProgress?: (p: { elapsed: number, captured: number, changes: number }) => void, dir?: string,
 *   now?: () => number, detector?: object }} o
 * @returns {Promise<{ dir: string, captured: number, seconds: number, fps: number, width: number, height: number, keys: Array<{ i: number, at: number, why: string, file: string }> }>}
 */
export async function recordScreen(o) {
  const seconds = Math.max(0.5, Math.min(RECORD_LIMITS.maxSeconds, Number(o.seconds) || 5));
  const fps = Math.max(RECORD_LIMITS.minFps, Math.min(RECORD_LIMITS.maxFps, Number(o.fps) || 2));
  const max = Math.max(1, Math.min(RECORD_LIMITS.maxKeep, Number(o.max) || 24));
  const now = o.now || Date.now;
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'hd-rec-'));
  fs.mkdirSync(dir, { recursive: true });
  const det = o.detector || createChangeDetector({ global: 0.01 });
  const list = [];
  const t0 = now();
  const every = 1000 / fps;
  let size = { width: 0, height: 0 };
  for (let i = 0; ; i++) {
    const due = t0 + i * every;
    if (due - t0 > seconds * 1000 || o.signal?.aborted) break;
    await sleep(due - now(), o.signal);
    if (o.signal?.aborted) break;
    const f = await o.capture();
    const at = now() - t0;
    if (!size.width) size = { width: f.width, height: f.height };
    // every frame of one recording has the first frame's size (the video needs it)
    if (f.width !== size.width || f.height !== size.height) continue;
    const r = det.check(f.png);
    if (r.changed) det.accept(r.thumb);
    const file = path.join(dir, `frame_${String(list.length).padStart(4, '0')}.png`);
    fs.writeFileSync(file, f.png);
    list.push({ i: list.length, at, changed: !!r.changed, file });
    o.onProgress?.({ elapsed: at, captured: list.length, changes: list.filter((x) => x.changed).length });
  }
  const keys = pickKeyFrames(list, { max });
  return { dir, captured: list.length, seconds: list.length ? (list[list.length - 1].at + every) / 1000 : 0, fps, ...size, keys };
}

/**
 * The frames of a recording as an MP4.
 * @param {{ bin: string, dir: string, fps: number, out: string, encoder?: string, execImpl?: Function, timeoutMs?: number }} o
 */
export function encodeVideo(o) {
  const enc = o.encoder || 'libx264';
  const codec = enc === 'libx264' ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26'] : enc === 'mpeg4' ? ['-c:v', 'mpeg4', '-q:v', '4'] : ['-c:v', enc, '-b:v', '4M'];
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(o.fps), '-i', path.join(o.dir, 'frame_%04d.png'),
    '-vf', 'scale=trunc(min(iw\\,1920)/2)*2:-2', ...codec, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', o.out];
  return new Promise((resolve, reject) => {
    (o.execImpl || execFile)(o.bin, args, { timeout: o.timeoutMs ?? 180000, windowsHide: true, maxBuffer: 4 << 20 }, (err, _out, stderr) => {
      if (err) { reject(Object.assign(new Error(`ffmpeg failed: ${String(stderr || err.message).slice(0, 300)}`), { code: 'encode_failed' })); return; }
      resolve({ path: o.out, bytes: fs.statSync(o.out).size, encoder: enc });
    });
  });
}

/**
 * The answer without a vision model: the screen's text lines, the most telling first kept. A menu bar gives many
 * one word lines (File, Edit, View); the longest 12 lines are kept, in their order on the screen.
 */
export function textAnswer(where, text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter((l) => (l.match(/[\p{L}\p{N}]/gu) || []).length >= 2);
  if (!lines.length) return where || null;
  const keep = new Set(lines.map((l, i) => [l.length, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 12).map(([, i]) => i));
  return `${where}The screen shows this text: ${lines.filter((_, i) => keep.has(i)).join(' / ').slice(0, 600)}`;
}

/**
 * What is on one screenshot, in words.
 * @param {{ png: Buffer, ocr?: (png: Buffer) => Promise<string>, ocrKind?: string | null, window?: () => Promise<{ app: string, title: string }>,
 *   vision?: { status?: () => any, ask: Function } | null, question?: string, lang?: string, signal?: AbortSignal }} o
 */
export async function describeScreen(o) {
  const out = { text: '', ocr: o.ocrKind || null, window: null, answer: null, via: 'ocr' };
  if (o.ocr && o.ocrKind) {
    try { out.text = String(await o.ocr(o.png) || '').trim(); } catch (err) { out.ocrError = err.code || String(err.message || err).slice(0, 120); }
  }
  if (o.window) { try { out.window = await o.window(); } catch { out.window = null; } }
  let ready = false;
  try { ready = !!o.vision?.status?.()?.ready; } catch { ready = false; }
  if (ready) {
    const hint = out.text ? `\n\nText on the screen (read by OCR, may have small errors):\n${out.text.slice(0, 3000)}` : '';
    const r = await o.vision.ask({
      images: [`data:image/png;base64,${o.png.toString('base64')}`],
      system: 'You describe screenshots for the person who took them. Be brief and concrete. Answer in the language of the question.',
      prompt: `${o.question || 'Describe what is on this screen in two or three sentences: the app, what it shows, and any message or error.'}${hint}`,
      maxTokens: 300, signal: o.signal
    });
    out.answer = String(r?.text || '').trim() || null;
    out.via = 'vision';
  } else {
    const where = out.window?.app || out.window?.title ? `${[out.window.app, out.window.title].filter(Boolean).join(': ')}. ` : '';
    out.answer = textAnswer(where, out.text);
  }
  return out;
}
