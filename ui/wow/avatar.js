// Talking face (optional, off until turned on in Settings or here): an original drawn character, a round honey
// coloured head with two antennae, never a real person. Its mouth follows the sound the assistant actually plays:
// the voice conversation's own output (window.hivedeskVoice.output) and any read aloud audio, measured with the
// browser's audio analyser on this computer. Nothing leaves the machine and nothing is sent to a server.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel } from '../js/panel.js';
import { src, errorView, tryCall, lang } from './common.js';

const ID = 'wow-avatar';
const KEY = 'hivedesk.wow.avatar';
const NS = 'http://www.w3.org/2000/svg';
export const enabled = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

/** The face: returns { el, mouth(v 0..1), blink() }. */
export function makeFace() {
  const el = svgEl('svg', { viewBox: '0 0 120 120', class: 'wow-face', role: 'img', 'aria-label': t('wow.avatar.face') });
  el.append(
    svgEl('path', { class: 'ring', d: 'M42 20 Q36 6 28 8 M78 20 Q84 6 92 8' }),
    svgEl('circle', { class: 'ring', cx: 27, cy: 8, r: 4 }), svgEl('circle', { class: 'ring', cx: 93, cy: 8, r: 4 }),
    svgEl('path', { class: 'skin', d: 'M60 16 L96 36 Q104 41 104 50 L104 78 Q104 87 96 92 L60 112 L24 92 Q16 87 16 78 L16 50 Q16 41 24 36 Z' }));
  const eyes = [svgEl('ellipse', { class: 'eye', cx: 44, cy: 56, rx: 6, ry: 8 }), svgEl('ellipse', { class: 'eye', cx: 76, cy: 56, rx: 6, ry: 8 })];
  const mouth = svgEl('ellipse', { class: 'mouth', cx: 60, cy: 84, rx: 12, ry: 1.5 });
  el.append(...eyes, mouth);
  return {
    el,
    mouth(v) {
      const k = Math.max(0, Math.min(1, v));
      mouth.setAttribute('ry', (1.5 + k * 9).toFixed(2));
      mouth.setAttribute('rx', (12 - k * 3).toFixed(2));
    },
    blink() { for (const e of eyes) e.classList.add('shut'); setTimeout(() => { for (const e of eyes) e.classList.remove('shut'); }, 140); }
  };
}

/* ---------- what is playing ---------- */
let ctxA = null;
const tapped = new WeakMap();
const playing = new Set();
let patched = false;

/** Read aloud and the panels play <audio>: each one that plays gets a listener, the sound itself is untouched. */
function patchMedia() {
  if (patched || typeof HTMLMediaElement === 'undefined') return;
  patched = true;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    try { if (enabled() || faces.size) tap(this); } catch { /* the sound plays anyway */ }
    return play.apply(this, args);
  };
}

function tap(media) {
  if (tapped.has(media) || typeof media.captureStream !== 'function') return;
  ctxA ||= new AudioContext();
  let an = null;
  const hook = () => {
    try {
      const s = media.captureStream();
      if (!s.getAudioTracks().length) return;
      an = ctxA.createAnalyser();
      an.fftSize = 512;
      ctxA.createMediaStreamSource(s).connect(an);
      tapped.set(media, an);
    } catch { /* another origin or no audio: no lip sync for this one */ }
  };
  media.addEventListener('playing', () => { if (!an) hook(); if (an) playing.add(an); });
  for (const ev of ['pause', 'ended', 'emptied']) media.addEventListener(ev, () => { if (an) playing.delete(an); });
}

const buf = new Uint8Array(512);
function levelOf(an) {
  an.getByteTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < an.fftSize && i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
  return Math.sqrt(s / Math.min(an.fftSize, buf.length));
}

/** The loudness of what the assistant is saying right now (0..1). */
export function speakingLevel() {
  let lv = 0;
  const v = globalThis.hivedeskVoice;
  const out = v?.output;
  if (out && v.state === 'speaking') lv = Math.max(lv, levelOf(out));
  for (const an of playing) lv = Math.max(lv, levelOf(an));
  return Math.min(1, lv * 4);
}

/* ---------- the faces on screen ---------- */
const faces = new Set();
let raf = 0;
let track = null;
function loop() {
  raf = 0;
  if (!faces.size) return;
  let v = speakingLevel();
  if (track && !track.audio.paused) v = Math.max(v, track.mouth[Math.min(track.mouth.length - 1, Math.floor(track.audio.currentTime * track.fps))] || 0);
  for (const f of faces) f.mouth(v);
  raf = requestAnimationFrame(loop);
}
const blinker = () => { for (const f of faces) f.blink(); setTimeout(blinker, 2500 + Math.random() * 3500); };
let blinking = false;

export function mount(face) {
  patchMedia();
  faces.add(face);
  if (!raf) raf = requestAnimationFrame(loop);
  if (!blinking) { blinking = true; setTimeout(blinker, 2000); }
  return () => faces.delete(face);
}

/* ---------- the small face in the corner ---------- */
let dock = null;
export function setEnabled(on, { openPanel: opener } = {}) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode */ }
  if (on && !dock) {
    const f = makeFace();
    dock = h('button', { type: 'button', class: 'wow-dock-face', ta: 'wow.avatar.title', on: { click: () => (opener || open)() } }, f.el);
    document.body.append(dock);
    dock.unmount = mount(f);
  } else if (!on && dock) { dock.unmount(); dock.remove(); dock = null; }
}

/** A Settings section: the switch. */
export function settingsSection() {
  const box = h('input', { type: 'checkbox', checked: enabled(), on: { change: () => setEnabled(box.checked) } });
  return h('section', { class: 'set-sec set-wow-avatar' }, h('h3', { tx: 'wow.avatar.title' }),
    h('label', { class: 'set-row' }, box, h('span', { class: 'grow', tx: 'wow.avatar.toggle' })),
    h('p', { class: 'small muted', tx: 'wow.avatar.about' }));
}

function build(host, ctx) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const f = makeFace();
  ctx.onDispose?.(mount(f));
  const box = h('input', { type: 'checkbox', checked: enabled(), on: { change: () => setEnabled(box.checked) } });
  const text = h('input', { class: 'wp-in wp-grow', value: t('wow.avatar.hello'), ta: 'wow.avatar.sayPh' });
  const err = h('div', { 'aria-live': 'polite' });
  root.append(h('p', { class: 'wow-lead', tx: 'wow.avatar.intro' }), f.el,
    h('label', { class: 'wp-row' }, box, h('span', { tx: 'wow.avatar.toggle' })),
    h('form', { class: 'wp-row', on: { submit: async (e) => {
      e.preventDefault();
      err.replaceChildren();
      const r = await tryCall('wow.avatar.track', { text: text.value.trim(), lang: lang() }, 120000);
      if (!r.ok) { err.replaceChildren(errorView(r.err)); return; }
      if (track) track.audio.pause();
      const audio = new Audio(src(`/api/wow/avatar/audio?id=${r.data.audioId}`));
      track = { audio, mouth: r.data.mouth, fps: r.data.fps };
      audio.play().catch(() => {});
    } } }, text, h('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, icon('volume'), h('span', { tx: 'wow.avatar.say' }))),
    err, h('p', { class: 'wow-honest', tx: 'wow.avatar.about' }));
  ctx.onDispose?.(() => track?.audio.pause());
}

definePanel({ id: ID, titleKey: 'wow.avatar.title', icon: 'face', size: [480, 560], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
