// Shared parts of the absurd panels (ui/absurd): uploads and file links with the engine token, the microphone as a
// 16 kHz WAV, a picture file as a data URL, a "what is missing" card that offers the download, the language picker
// and a small honest note.
import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { call } from '../js/panel.js';
import { LANG_CODES } from '../listen/text.js';
import { openSource, startCapture } from '../listen/capture.js';
import { encodeWav } from '../js/voice/audio.js';

export const src = (p) => net.withToken(p);
export const fileUrl = (kind, id, name, download = false) => src(`/api/absurd/file?kind=${kind}&id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}${download ? '&download=1' : ''}`);
export const lang = () => (LANG_CODES.includes(document.documentElement.lang) ? document.documentElement.lang : 'en');

/** POST raw bytes to an engine route; resolves the JSON answer or throws with its code. */
export async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(net.token ? { Authorization: `Bearer ${net.token}` } : {}) }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message || `failed (${r.status})`), { code: j?.error?.code || 'failed' });
  return j;
}

/** Runs a command and returns { ok, data } or { ok: false, err } without the global notice. */
export async function tryCall(type, data, timeout = 30000) {
  try { return { ok: true, data: await net.command(type, data, { timeout }) }; } catch (err) { return { ok: false, err }; }
}

/** The microphone until stop(): resolves a 16 kHz mono WAV as base64. */
export async function recordMic({ maxSeconds = 90 } = {}) {
  const { stream } = await openSource('mic');
  const parts = [];
  let n = 0;
  let done = false;
  const cap = await startCapture([stream], (s) => { if (done) return; parts.push(s); n += s.length; if (n >= maxSeconds * 16000) finish(); });
  function finish() { if (!done) { done = true; cap.stop(); } }
  return {
    stop() {
      finish();
      const all = new Float32Array(n);
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      const bytes = encodeWav(all, 16000);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    },
    cancel: finish
  };
}

/** A picture file as a PNG data URL (longest side `max`). */
export function pictureData(file, max = 1600) {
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
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('ab.notPicture'))); };
    img.src = url;
  });
}

/** A card that says what is missing and offers the download (the vision model or a chat model). */
export function needsCard(what, { onDone } = {}) {
  const act = h('div', { class: 'wp-row' });
  const start = async () => {
    let r = null;
    if (what === 'vision') r = await call('vision.install', { yes: true, id: (await call('vision.status', {}, { quiet: true }))?.recommended });
    else r = await call('models.analyze', {}, { quiet: true }).then((a) => (a?.recommend?.recommended?.id ? call('models.install', { id: a.recommend.recommended.id, yes: true }) : null));
    act.replaceChildren(h('span', { class: 'wp-muted', tx: r ? 'ab.downloading' : 'ab.failed' }));
    if (r) onDone?.();
  };
  act.append(h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'ab.download', on: { click: start } }));
  return h('div', { class: 'wp-card ab-needs', role: 'status' }, h('div', { class: 'wp-row' }, icon('download'), h('p', { tx: what === 'vision' ? 'ab.needs.vision' : 'ab.needs.model' })), act);
}

/** The plain words of an engine error, with the download card when something is missing. */
export function errorView(err, opts) {
  if (err?.code === 'needs_install') return needsCard(err?.what === 'vision' ? 'vision' : 'model', opts);
  return h('p', { class: 'wp-err', role: 'alert', text: String(err?.message || err || t('ab.failed')) });
}

/** The answer of a command that may be refused by the content rules, as an element, or null when fine. */
export const refusedView = (r) => (r?.refused ? h('p', { class: 'wp-err', role: 'alert', tx: r.key || 'ab.refused' }) : null);

/** A short honest note: what runs here, what does not, and why. */
export const honest = (key, vars) => h('div', { class: 'ab-honest' }, icon('eye'), h('span', { text: t(key, vars) }));

export function langPicker(value, onChange) {
  return h('select', { class: 'wp-sel', ta: 'ab.language', on: { change: (e) => onChange(e.target.value) } }, LANG_CODES.map((c) => h('option', { value: c, selected: c === value, text: t(`captions.lang.${c}`) })));
}

/** Calls fn for every live frame whose type starts with one of the prefixes, until the panel closes. */
export function onLive(ctx, prefixes, fn) {
  const off = net.on('live', (f) => { if (prefixes.some((p) => String(f.type || '').startsWith(p))) fn(f.type, f.data || {}); });
  ctx?.onDispose?.(() => { try { off?.(); } catch { /* gone */ } });
}

export const back = (fn) => h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: fn } }, icon('chevronL'), h('span', { tx: 'ab.back' }));
export const when = (ts) => (ts ? new Date(ts).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'short', timeStyle: 'short' }) : '');
