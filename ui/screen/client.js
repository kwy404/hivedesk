// The window side of screen vision: the engine commands (vision.*, screen.capture), frame uploads to
// POST /api/vision/frames, streamed answers through vision.token live frames, and picture helpers.
// Everything goes to the engine on this computer only.
import { command, on, token } from '../js/net.js';
import { locale, t, has } from '../js/i18n.js';
import { fitSize } from './geometry.js';

const authHeaders = (extra = {}) => ({ ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

let statusCache = null;
/** The vision status (model, sizes, slow or not, image size); cached for a few seconds. */
export async function visionStatus({ fresh = false } = {}) {
  if (!fresh && statusCache && Date.now() - statusCache.at < 5000) return statusCache.value;
  const value = await command('vision.status', {}, { timeout: 60000 });
  statusCache = { at: Date.now(), value };
  return value;
}

export function installVision(id) {
  statusCache = null;
  return command('vision.install', { yes: true, ...(id ? { id } : {}) });
}

/** The longest image side the model gets on this computer (smaller on weak machines). */
export async function maxSide() {
  try { return (await visionStatus()).image?.maxSide || 1280; } catch { return 1280; }
}

/** A screenshot taken by the engine (for a desktop shell without getDisplayMedia). */
export function engineCapture(opts = {}) {
  return command('screen.capture', opts, { timeout: 30000 });
}

/** Uploads one recording frame (JPEG blob) and returns its id. */
export async function uploadFrame(blob, { signal } = {}) {
  const r = await fetch('/api/vision/frames', { method: 'POST', headers: authHeaders({ 'content-type': blob.type || 'image/jpeg' }), body: blob, signal });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error?.message || `frames ${r.status}`), { code: body.error?.code || 'failed' });
  return body.id;
}

let askSeq = 0;
/**
 * Asks the vision model. Tokens arrive through onToken as they are made.
 * @param {{ images?: string[], frames?: string[], question?: string, transcript?: string, mode?: string, onToken?: (s: string) => void, signal?: AbortSignal }} q
 * @returns {Promise<{ text: string, refused?: boolean, message?: string }>}
 */
export async function askVision(q) {
  const askId = `s${Date.now().toString(36)}${++askSeq}`;
  const off = on('live', (f) => { if (f.type === 'vision.token' && f.data?.askId === askId) q.onToken?.(f.data.text || ''); });
  const abort = () => { command('vision.cancel', { askId }).catch(() => {}); };
  q.signal?.addEventListener('abort', abort, { once: true });
  try {
    const r = await command('vision.ask', {
      askId, images: q.images || [], frames: q.frames || [], question: q.question || '', transcript: q.transcript || '', mode: q.mode || 'free', lang: locale()
    }, { timeout: 15 * 60_000 });
    if (r.refused) return { text: '', refused: true, message: has(r.key) ? t(r.key) : r.message };
    return { text: r.text || '' };
  } finally {
    off();
    q.signal?.removeEventListener('abort', abort);
  }
}

/* ---------- pictures ---------- */

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

/** A canvas with the picture scaled so its longest side is at most maxSide. */
export function scaledCanvas(src, maxSide, crop) {
  const sw = crop ? crop.w : src.naturalWidth || src.videoWidth || src.width;
  const sh = crop ? crop.h : src.naturalHeight || src.videoHeight || src.height;
  const { w, h } = fitSize(sw, sh, maxSide || Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (crop) ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
  else ctx.drawImage(src, 0, 0, w, h);
  return c;
}

export const canvasBlob = (c, type = 'image/jpeg', quality = 0.85) => new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), type, quality));

/** A picture as a JPEG data URL at most maxSide on its longest side (smaller to send, faster to read). */
export async function toJpegDataUrl(src, maxSide, quality = 0.85) {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  return scaledCanvas(img, maxSide).toDataURL('image/jpeg', quality);
}

/**
 * Asks about one picture: a photo or screenshot attached to a chat message (also shared from the phone in
 * connected mode). The picture is scaled down for this computer first.
 * @param {string} dataUrl
 * @param {string} question
 * @param {{ mode?: string, onToken?: (s: string) => void, signal?: AbortSignal }} [opts]
 */
export async function askAboutImage(dataUrl, question, opts = {}) {
  const img = await toJpegDataUrl(dataUrl, await maxSide());
  return askVision({ images: [img], question, mode: opts.mode || 'free', onToken: opts.onToken, signal: opts.signal });
}

/** One frame of a screen share stream, drawn on a canvas at full size. */
export async function grabFrame(stream) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  // Let one or two frames arrive so the picture is not black.
  await new Promise((r) => setTimeout(r, 180));
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  video.pause();
  video.srcObject = null;
  return c;
}

/** True when the window can ask the system for a screen share (browsers; some desktop shells cannot). */
export const canShare = () => !!navigator.mediaDevices?.getDisplayMedia;

/** A readable reason for an error, translated when it has a known code. */
export function reasonOf(err) {
  const code = err?.code || err?.name || '';
  if (code === 'NotAllowedError') return t('screen.shot.denied');
  if (code === 'no_capture') return t('screen.shot.noCapture');
  if (code === 'needs_download') return t('screen.setup.needed');
  return String(err?.message || err || '');
}
