// Shared parts of the wow panels: the microphone as a 16 kHz WAV, uploads and audio links with the engine token,
// a camera frame or a picture file as a data URL, a "what is missing" card that offers the download, and the
// plain progress line.
import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { call } from '../js/panel.js';
import { openSource, startCapture } from '../listen/capture.js';
import { writeWav, rms } from './audio.js';

export const auth = () => (net.token ? { Authorization: `Bearer ${net.token}` } : {});
export const src = (p) => net.withToken(p);

/** POST raw bytes to an engine route; resolves the JSON answer or throws with its code. */
export async function post(path, body, type = 'application/octet-stream') {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': type, ...auth() }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message || `failed (${r.status})`), { code: j?.error?.code || 'failed', what: j?.error?.what });
  return j;
}

/**
 * The microphone until stop(): resolves a 16 kHz mono WAV (Uint8Array). onLevel gets the loudness (0..1).
 * @returns {Promise<{ stop: () => Uint8Array, cancel: () => void, seconds: () => number }>}
 */
export async function recordMic({ onLevel, maxSeconds = 30 } = {}) {
  const { stream } = await openSource('mic');
  const parts = [];
  let n = 0;
  let cap = null;
  let done = false;
  const finish = () => { if (!done) { done = true; cap?.stop(); } };
  cap = await startCapture([stream], (s) => {
    if (done) return;
    parts.push(s);
    n += s.length;
    onLevel?.(Math.min(1, rms(s) * 6));
    if (n >= maxSeconds * 16000) finish();
  });
  return {
    seconds: () => n / 16000,
    stop() {
      finish();
      const all = new Float32Array(n);
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      return writeWav(all, 16000);
    },
    cancel: finish
  };
}

/** A picture file as a data URL, made smaller (longest side `max`) as a JPEG. */
export function fileToDataUrl(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not a picture')); };
    img.src = url;
  });
}

/** One frame of a playing <video> as a JPEG data URL. */
export function frameOf(video, max = 1024) {
  const w = video.videoWidth || 640;
  const hh = video.videoHeight || 480;
  const k = Math.min(1, max / Math.max(w, hh));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(hh * k);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}

/** A card that says what is missing and offers the download (vision, voice, ffmpeg, model). */
export function needsCard(what, { onDone } = {}) {
  const box = h('div', { class: 'wp-card wow-needs', role: 'status' });
  const msg = h('p', { tx: `wow.needs.${what}` });
  const act = h('div', { class: 'wp-row' });
  box.append(h('div', { class: 'wp-row' }, icon('download'), msg), act);
  const start = async () => {
    let r = null;
    if (what === 'vision') r = await call('vision.install', { yes: true, id: (await call('vision.status', {}, { quiet: true }))?.recommended });
    else if (what === 'ffmpeg') r = await call('video.install', { yes: true });
    else if (what === 'clone') r = await call('wow.voice.install', { yes: true });
    else if (what === 'voice' || what === 'stt' || what === 'model') r = await call('wow.airplane.prepare', { yes: true, lang: document.documentElement.lang || 'en' });
    if (r) { act.replaceChildren(h('span', { class: 'wp-muted', tx: 'wow.downloading' })); onDone?.(); }
  };
  act.append(h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wow.download', on: { click: start } }));
  return box;
}

/** The plain words of an engine error, with the download card when something is missing. */
export function errorView(err, opts) {
  const what = err?.what || (err?.code === 'needs_install' ? 'model' : null);
  if (what && ['vision', 'ffmpeg', 'clone', 'voice', 'stt', 'model'].includes(what)) return needsCard(what, opts);
  return h('p', { class: 'wp-err', role: 'alert', text: String(err?.message || err || t('wow.failed')) });
}

/** Runs a command and returns { ok, data } or { ok: false, err } without the global notice. */
export async function tryCall(type, data, timeout = 30000) {
  try { return { ok: true, data: await net.command(type, data, { timeout }) }; } catch (err) { return { ok: false, err }; }
}

export const lang = () => document.documentElement.lang || 'en';
export const phaseText = (p) => (p ? t(`wow.phase.${p.phase}`) + (p.total ? ` ${Math.round((100 * (p.done || 0)) / p.total)}%` : '') : '');
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
