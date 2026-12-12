// Live captions and translation: subtitles of what is said in a video, a live, a class or a call, from the
// sound playing on this computer (where the system allows it) or the microphone, read by the local speech to
// text, translated by the local chat model into the chosen language, shown in a caption bar that can be moved
// anywhere (and over other windows through the floating assistant of the desktop app), and saved as a transcript.
// Reached from the chat tools and Ctrl K in Chat mode, and as a window on the Dev desk.
import { h, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtTime } from '../js/i18n.js';
import { definePanel, openPanel, call, saveText } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { createCaptionSession } from './session.js';
import { systemAudioSupport, openSource, startCapture, transcribeWav } from '../listen/capture.js';
import { LANG_CODES } from '../listen/text.js';

const PREFS = 'hivedesk.captions';
const BAR = 'hivedesk.captions.bar';
const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || 'null') }; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

let prefs = load(PREFS, { source: systemAudioSupport() === 'yes' ? 'system' : 'mic', lang: 'auto', to: '', size: 22 });
/** The running session: { session, capture, kind } or null. */
let run = null;
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };

/* ---------- the caption bar ---------- */

let bar = null;
function ensureBar() {
  if (bar) return bar;
  const text = h('div', { class: 'capbar-text a11y-cap-text', role: 'log', 'aria-live': 'polite' });
  const grip = h('button', { type: 'button', class: 'capbar-grip', ta: 'captions.move', title: t('captions.move') }, h('span', { 'aria-hidden': 'true', text: '∷' }));
  const size = (d) => { prefs.size = Math.max(14, Math.min(48, prefs.size + d)); keep(PREFS, prefs); text.style.fontSize = `${prefs.size}px`; };
  const el = h('div', { class: 'capbar', role: 'region', ta: 'captions.title' },
    grip, text,
    h('div', { class: 'capbar-tools' },
      h('button', { type: 'button', class: 'capbar-b', ta: 'captions.smaller', title: t('captions.smaller'), text: 'A-', on: { click: () => size(-2) } }),
      h('button', { type: 'button', class: 'capbar-b', ta: 'captions.bigger', title: t('captions.bigger'), text: 'A+', on: { click: () => size(2) } }),
      h('button', { type: 'button', class: 'capbar-b', tx: 'captions.float', on: { click: () => floatOnTop() } }),
      h('button', { type: 'button', class: 'capbar-b capbar-stop', tx: 'captions.stop', on: { click: () => stop() } })));
  text.style.fontSize = `${prefs.size}px`;
  const pos = load(BAR, { x: null, y: null });
  const place = (x, y) => {
    const w = el.offsetWidth || 600;
    const hgt = el.offsetHeight || 100;
    const nx = Math.max(0, Math.min(innerWidth - Math.min(w, innerWidth), x));
    const ny = Math.max(0, Math.min(innerHeight - Math.min(hgt, innerHeight), y));
    el.style.left = `${nx}px`; el.style.top = `${ny}px`; el.style.bottom = 'auto'; el.style.transform = 'none';
    return { x: nx, y: ny };
  };
  if (pos.x != null) requestAnimationFrame(() => place(pos.x, pos.y));
  // drag with the pointer, or move with the arrow keys on the grip
  let drag = null;
  grip.addEventListener('pointerdown', (e) => { const r = el.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; grip.setPointerCapture?.(e.pointerId); });
  grip.addEventListener('pointermove', (e) => { if (drag) place(e.clientX - drag.dx, e.clientY - drag.dy); });
  grip.addEventListener('pointerup', () => { if (!drag) return; drag = null; const r = el.getBoundingClientRect(); keep(BAR, { x: r.left, y: r.top }); });
  grip.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 40 : 10;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    keep(BAR, place(r.left + d[0], r.top + d[1]));
  });
  document.body.append(el);
  bar = { el, text };
  return bar;
}

function showLine(line) {
  const b = ensureBar();
  b.el.hidden = false;
  const row = (l) => h('div', { class: 'capbar-line' }, h('span', { class: 'capbar-o', text: l.text }), l.translation ? h('span', { class: 'capbar-t', text: l.translation }) : null);
  const last = run?.session.lines.slice(-2) || [line];
  b.text.replaceChildren(...last.map(row));
}

async function floatOnTop() {
  try {
    const r = await fetch('/api/desktop/widget', { method: 'POST', headers: { 'content-type': 'application/json', ...(net.token ? { Authorization: `Bearer ${net.token}` } : {}) }, body: JSON.stringify({ op: 'show' }) });
    if (!r.ok) throw new Error(String(r.status));
    notify({ title: t('captions.floatOn'), tone: 'ok', timeout: 4000 });
  } catch {
    notify({ title: t('captions.floatNo'), body: t('captions.floatNoBody'), tone: 'info', timeout: 8000 });
  }
}

/* ---------- start and stop ---------- */

export async function start(o = {}) {
  if (run) return run;
  const p = { ...prefs, ...o };
  const st = await call('captions.status', {}, { quiet: true });
  if (st && !st.stt.ready) {
    notify({ title: t('captions.needStt'), body: t('captions.needSttBody'), tone: 'warn', sticky: true, key: 'cap-stt', actions: [{ label: t('captions.setup'), primary: true, run: () => import('../js/voice/index.js').then((m) => m.openSttConsent?.()).catch(() => {}) }] });
    return null;
  }
  let src;
  try { src = await openSource(p.source); } catch (err) {
    if (err.code === 'no_system_audio' && p.source === 'system') {
      notify({ title: t('captions.noSystem'), body: t('captions.noSystemBody'), tone: 'warn', timeout: 12000 });
    } else notify({ title: t('captions.noSound'), body: String(err.message || err), tone: 'bad' });
    return null;
  }
  const session = createCaptionSession({
    command: (type, data) => net.command(type, data, { timeout: type === 'captions.translate' ? 60000 : 15000 }),
    transcribe: (wav, lang) => transcribeWav(wav, lang === 'auto' ? '' : lang, { token: net.token }),
    lang: p.lang, to: p.to || null, source: src.kind,
    onLine: (line) => { showLine(line); changed(); },
    onState: (s) => { if (s.error && s.error === 'needs_download') stop(); changed(); }
  });
  try { await session.start(); } catch (err) { src.stream.getTracks().forEach((tr) => tr.stop()); notify({ title: t('captions.failed'), body: String(err.message || err), tone: 'bad' }); return null; }
  const capture = await startCapture([src.stream], (s) => session.push(s));
  capture.onEnded(() => stop());
  run = { session, capture, kind: src.kind, started: Date.now() };
  const b = ensureBar();
  b.el.hidden = false;
  b.text.replaceChildren(h('div', { class: 'capbar-line capbar-wait', tx: 'captions.listening' }));
  changed();
  return run;
}

export async function stop() {
  const r = run;
  if (!r) return null;
  run = null;
  r.capture.stop();
  const out = await r.session.stop();
  if (bar) bar.el.hidden = true;
  changed();
  if (out?.lines) notify({ title: t('captions.saved'), body: t('captions.savedBody', { n: out.lines }), tone: 'ok', timeout: 5000, actions: [{ label: t('captions.open'), run: () => open() }] });
  return out;
}

export const running = () => !!run;

/* ---------- the panel ---------- */

function langOptions(withAuto, value) {
  const list = [...(withAuto ? [['auto', t('captions.auto')]] : [['', t('captions.noTranslate')]]), ...LANG_CODES.map((c) => [c, t(`captions.lang.${c}`)])];
  return list.map(([v, label]) => h('option', { value: v, text: label, selected: v === value }));
}

function build(host, ctx) {
  host.classList.add('wp', 'wp-captions');
  const support = systemAudioSupport();
  const body = h('div', { class: 'cap-body' });
  const past = h('div', { class: 'cap-past' });

  async function paintPast() {
    const r = await call('captions.list', {}, { quiet: true });
    const list = r?.sessions || [];
    clear(past).append(h('h3', { class: 'cap-h', tx: 'captions.past' }));
    if (!list.length) { past.append(h('p', { class: 'wp-muted', tx: 'captions.none' })); return; }
    for (const s of list.slice(0, 30)) {
      const dl = (format) => h('button', { type: 'button', class: 'btn btn-xs btn-quiet', text: format.toUpperCase(), ta: 'captions.download', on: { click: async () => { const f = await call('captions.get', { id: s.id, format }); if (f?.text != null) saveText(f.name, f.text, f.mime); } } });
      past.append(h('div', { class: 'cap-item' },
        h('div', { class: 'grow' }, h('b', { text: s.title || t('captions.untitled') }), h('span', { class: 'wp-muted', text: ` ${fmtTime(s.started)} · ${t('captions.lines', { n: s.lines })}` }), s.preview ? h('p', { class: 'wp-muted cap-prev', text: s.preview }) : null),
        dl('txt'), dl('srt'), dl('vtt'),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'captions.remove', on: { click: async () => { await call('captions.remove', { id: s.id }); paintPast(); } } })));
    }
  }

  function paint() {
    const src = h('select', { class: 'wp-sel', id: 'cap-src', on: { change: (e) => { prefs.source = e.target.value; keep(PREFS, prefs); paint(); } } },
      h('option', { value: 'system', text: t('captions.src.system'), selected: prefs.source === 'system' }),
      h('option', { value: 'mic', text: t('captions.src.mic'), selected: prefs.source === 'mic' }));
    const lang = h('select', { class: 'wp-sel', id: 'cap-lang', on: { change: (e) => { prefs.lang = e.target.value; keep(PREFS, prefs); } } }, langOptions(true, prefs.lang));
    const to = h('select', { class: 'wp-sel', id: 'cap-to', on: { change: (e) => { prefs.to = e.target.value; keep(PREFS, prefs); } } }, langOptions(false, prefs.to));
    const note = prefs.source === 'system'
      ? h('p', { class: `cap-note ${support === 'yes' ? '' : 'cap-warn'}`, role: 'note', tx: support === 'yes' ? 'captions.sys.yes' : support === 'tab' ? 'captions.sys.tab' : 'captions.sys.no' })
      : h('p', { class: 'cap-note', role: 'note', tx: 'captions.mic.note' });
    const go = h('button', { type: 'button', class: `btn ${run ? '' : 'btn-primary'}`, tx: run ? 'captions.stop' : 'captions.start', on: { click: async () => { go.disabled = true; if (run) await stop(); else await start(); go.disabled = false; } } });
    const live = run ? h('p', { class: 'wp-muted', role: 'status', text: t('captions.running', { n: run.session.lines.length }) + (run.session.behind ? ` ${t('captions.behind')}` : '') }) : null;
    clear(body).append(
      h('p', { class: 'wp-muted', tx: 'captions.intro' }),
      h('div', { class: 'cap-grid' },
        h('label', { for: 'cap-src', tx: 'captions.source' }), src,
        h('label', { for: 'cap-lang', tx: 'captions.spoken' }), lang,
        h('label', { for: 'cap-to', tx: 'captions.translate' }), to),
      note,
      h('div', { class: 'wp-row' }, go, run ? h('button', { type: 'button', class: 'btn btn-quiet', tx: 'captions.float', on: { click: () => floatOnTop() } }) : null),
      live,
      h('p', { class: 'wp-muted small', tx: 'captions.private' }));
  }
  paint();
  paintPast();
  host.append(body, past);
  const offC = (() => { const fn = () => { paint(); if (!run) paintPast(); }; listeners.add(fn); return () => listeners.delete(fn); })();
  const offL = onLocale(() => { paint(); paintPast(); });
  ctx.onDispose?.(() => { offC(); offL(); });
}

definePanel({ id: 'captions', titleKey: 'captions.title', icon: 'words', size: [560, 640], min: [320, 420], css: '/captions/captions.css', build });

/** Opens Live captions. */
export const open = () => openPanel('captions');

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  if (!document.querySelector('link[href="/captions/captions.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: '/captions/captions.css' }));
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('captions.group'), label: t('captions.title'), icon: 'words', chat: true, run: open },
    { group: t('captions.group'), label: t(run ? 'captions.stop' : 'captions.startNow'), icon: 'mic', chat: true, run: () => (run ? stop() : start()) }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ captions: () => open() });
  globalThis.hivedeskCaptions = { open, start, stop, running };
}
