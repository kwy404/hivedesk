// "Olha essa tela" in the app: the phrase in the chat (ten languages), a panel with the whole screen, the window
// in front or a dragged region, the global hotkey Ctrl+Alt+O, the tray item and the floating assistant. The
// answer is an opinion by kind in the chat, the overlay draws boxes and arrows on the screen (or the marks are
// drawn on the picture in the chat when the system cannot draw over other windows), and it can be read aloud.
// "Assiste comigo" looks every few seconds while a visible bar says it is on, and comments only when useful.
// Nothing leaves this computer: the engine captures, reads and answers locally (src/look).
import { h, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, locale, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { detectLook, detectWatch, lookTalk } from './intent.js';

const PREFS = 'hivedesk.look';
const prefs = (() => { try { return { voice: false, talk: 'normal', ...JSON.parse(localStorage.getItem(PREFS) || '{}') }; } catch { return { voice: false, talk: 'normal' }; } })();
const keep = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* private mode */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chatApi = () => globalThis.hivedeskChat?.chat || null;
const auth = () => (net.token ? { authorization: `Bearer ${net.token}` } : {});

let watch = { on: false };
let bar = null;
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };

/* ---------- desktop window: out of the way while the picture is taken ---------- */

async function desktop(path, body) {
  try { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...auth() }, body: JSON.stringify(body || {}) }); return r.ok; } catch { return false; }
}

/** Minimizes the app window (desktop app) so the screen behind it is what gets captured. */
async function stepAside(ms) {
  const ok = await desktop('/api/desktop/window', { op: 'minimize' });
  await sleep(ok ? ms : 120);
  return ok;
}

/* ---------- the answer in the chat ---------- */

const KIND_KEYS = ['design', 'error', 'essay', 'sheet', 'form', 'scam', 'game', 'chart', 'other'];

/** Draws the boxes, arrows and labels on the captured picture (when the overlay could not draw on the screen). */
export async function markedPicture(r, maxSide = 1280) {
  if (!r?.image || !r.overlay?.length) return null;
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = r.image; });
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const css = getComputedStyle(document.documentElement);
  const accent = css.getPropertyValue('--accent').trim() || '#2563eb';
  // label text in the ink made for the accent (dark ink on the light dark-theme accent), so it stays readable
  const ink = css.getPropertyValue('--accent-ink').trim() || '#fff';
  const ox = r.origin?.x || 0;
  const oy = r.origin?.y || 0;
  const px = (x) => (x - ox) * k;
  const py = (y) => (y - oy) * k;
  g.lineWidth = Math.max(2, 3 * k);
  g.strokeStyle = accent;
  g.fillStyle = accent;
  g.font = `${Math.max(12, Math.round(18 * k))}px system-ui, sans-serif`;
  for (const cmd of r.overlay) {
    if (cmd.t === 'rect') { g.strokeRect(px(cmd.x), py(cmd.y), cmd.w * k, cmd.h * k); }
    else if (cmd.t === 'arrow') {
      const [x1, y1, x2, y2] = [px(cmd.from[0]), py(cmd.from[1]), px(cmd.to[0]), py(cmd.to[1])];
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      const a = Math.atan2(y2 - y1, x2 - x1);
      const s = Math.max(8, 14 * k);
      g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - s * Math.cos(a - 0.45), y2 - s * Math.sin(a - 0.45)); g.lineTo(x2 - s * Math.cos(a + 0.45), y2 - s * Math.sin(a + 0.45)); g.closePath(); g.fill();
    } else if (cmd.t === 'label' && cmd.text) {
      const w = g.measureText(cmd.text).width + 12;
      const x = Math.max(2, Math.min(c.width - w - 2, px(cmd.x) - w / 2));
      const y = Math.max(2, Math.min(c.height - 26 * k - 2, py(cmd.y) - 18 * k));
      g.fillStyle = accent; g.fillRect(x, y, w, Math.max(18, 26 * k));
      g.fillStyle = ink; g.fillText(cmd.text, x + 6, y + Math.max(13, 18 * k));
      g.fillStyle = accent;
    }
  }
  return c.toDataURL('image/jpeg', 0.82);
}

/** The answer as chat text: the kind, the opinion, the verdict, the places it points at. */
export function answerText(r) {
  const kind = KIND_KEYS.includes(r.kind) ? r.kind : 'other';
  const parts = [`**${t(`screenlook.kind.${kind}`)}${r.title ? `: ${r.title}` : ''}**`, r.opinion || ''];
  if (r.verdict) parts.push(`> ${r.verdict}`);
  if (r.points?.length) parts.push(`${t(r.drawn ? 'screenlook.marked' : 'screenlook.markedPicture')}\n${r.points.map((p, i) => `${i + 1}. ${p.label}`).join('\n')}`);
  if (r.via === 'ocr') parts.push(`_${t('screenlook.viaOcr')}_`);
  if (r.masked) parts.push(`_${t('screenlook.masked', { n: r.masked })}_`);
  return parts.filter(Boolean).join('\n\n');
}

function errorText(err) {
  const code = err?.code || '';
  if (code === 'private') return t(`screenlook.private.${['private_window', 'password_app', 'password_field'].includes(err.message) ? err.message : 'private_window'}`);
  if (code === 'needs_vision' || code === 'no_model') return t('screenlook.needsVision');
  if (code === 'no_capture') return t('screenlook.noCapture');
  if (code === 'conflict') return t('screenlook.busy');
  return t('screenlook.failed', { reason: err?.message || String(err) });
}

async function speak(text) {
  const plain = String(text || '').replace(/[*_>#`]/g, '').slice(0, 1200);
  try {
    const r = await fetch('/api/voice/tts', { method: 'POST', headers: { 'content-type': 'application/json', ...auth() }, body: JSON.stringify({ text: plain, lang: locale() }) });
    if (!r.ok) throw new Error('tts');
    const url = URL.createObjectURL(await r.blob());
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    await a.play();
  } catch {
    try { const u = new SpeechSynthesisUtterance(plain); u.lang = locale(); speechSynthesis.cancel(); speechSynthesis.speak(u); } catch { /* no voice here */ }
  }
}

/** Puts a result (or an error) into the chat. */
async function showResult(r, chat, question) {
  const c = chat || chatApi();
  globalThis.hivedeskChat?.setMode?.('chat');
  if (!c) return;
  if (question !== false) await c.addUser(question || t('screenlook.ask'));
  if (r?.refused) { await c.addAssistant({ content: r.message || t('screenlook.failed', { reason: '' }) }); return; }
  const pic = await markedPicture(r).catch(() => null);
  const content = answerText(r);
  await c.addAssistant({ content, images: pic ? [{ dataUrl: pic, prompt: t('screenlook.picture') }] : undefined });
  if (prefs.voice) speak(`${r.opinion || ''} ${r.verdict || ''}`);
}

/**
 * One look now.
 * @param {{ target?: 'screen'|'window'|'region', question?: string, region?: object, chat?: any, echo?: boolean }} [o]
 */
export async function lookNow(o = {}) {
  const target = o.target || 'screen';
  let aside = false;
  try {
    if (target === 'window') { notifyCountdown(); aside = await stepAside(2600); } else if (target === 'screen') aside = await stepAside(650);
    const r = await net.command('look.screen', { target, region: o.region, question: o.question || '', lang: locale() }, { timeout: 240000 });
    if (aside) await desktop('/api/desktop/focus', {});
    await showResult(r, o.chat, o.echo === false ? false : o.question);
    return r;
  } catch (err) {
    if (aside) await desktop('/api/desktop/focus', {});
    const c = o.chat || chatApi();
    if (c) { if (o.echo !== false) await c.addUser(o.question || t('screenlook.ask')); await c.addAssistant({ content: errorText(err) }); }
    return null;
  }
}

function notifyCountdown() {
  try { chatApi()?.toast?.(t('screenlook.windowSoon')); } catch { /* no chat */ }
}

/* ---------- a dragged region ---------- */

/** Shows the whole screen, the person drags a rectangle, then that region is looked at. */
export async function pickRegion(o = {}) {
  const aside = await stepAside(650);
  let shot;
  try { shot = await net.command('screen.capture', { keep: false }, { timeout: 30000 }); } catch (err) { if (aside) await desktop('/api/desktop/focus', {}); chatApi()?.toast?.(errorText(err)); return null; }
  if (aside) await desktop('/api/desktop/focus', {});
  return new Promise((resolve) => {
    const img = h('img', { class: 'lk-reg-img', src: shot.dataUrl, alt: '', draggable: 'false' });
    const box = h('div', { class: 'lk-reg-box', hidden: true });
    const hint = h('p', { class: 'lk-reg-hint', role: 'status', tx: 'screenlook.region.hint' });
    const cancel = h('button', { type: 'button', class: 'btn btn-sm', tx: 'screenlook.cancel', on: { click: () => done(null) } });
    const stage = h('div', { class: 'lk-reg-stage' }, img, box);
    const layer = h('div', { class: 'lk-reg', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('screenlook.region.title') }, h('div', { class: 'lk-reg-top' }, hint, cancel), stage);
    let start = null;
    const rel = (e) => { const b = img.getBoundingClientRect(); return { x: Math.max(0, Math.min(b.width, e.clientX - b.left)), y: Math.max(0, Math.min(b.height, e.clientY - b.top)), b }; };
    stage.addEventListener('pointerdown', (e) => { start = rel(e); stage.setPointerCapture?.(e.pointerId); box.hidden = false; });
    stage.addEventListener('pointermove', (e) => {
      if (!start) return;
      const p = rel(e);
      Object.assign(box.style, { left: `${Math.min(start.x, p.x) + img.offsetLeft}px`, top: `${Math.min(start.y, p.y) + img.offsetTop}px`, width: `${Math.abs(p.x - start.x)}px`, height: `${Math.abs(p.y - start.y)}px` });
    });
    stage.addEventListener('pointerup', (e) => {
      if (!start) return;
      const p = rel(e);
      const k = shot.width / p.b.width;
      const region = { x: Math.round(Math.min(start.x, p.x) * k), y: Math.round(Math.min(start.y, p.y) * k), w: Math.round(Math.abs(p.x - start.x) * k), h: Math.round(Math.abs(p.y - start.y) * k) };
      start = null;
      if (region.w < 12 || region.h < 12) { box.hidden = true; return; }
      done(region);
    });
    const onKey = (e) => { if (e.key === 'Escape') done(null); };
    function done(region) {
      document.removeEventListener('keydown', onKey, true);
      layer.remove();
      resolve(region);
      if (region) lookNow({ ...o, target: 'region', region });
    }
    document.addEventListener('keydown', onKey, true);
    document.body.append(layer);
    cancel.focus();
  });
}

/* ---------- "assiste comigo" ---------- */

function paintBar() {
  if (!watch.on) { bar?.remove(); bar = null; return; }
  if (!bar) {
    bar = h('div', { class: 'lk-watch', role: 'status', 'aria-live': 'polite' });
    document.body.append(bar);
  }
  const sel = h('select', { class: 'wp-sel lk-sel', 'aria-label': t('screenlook.talk.label'), on: { change: (e) => startWatch(e.target.value) } },
    ['quiet', 'normal', 'chatty'].map((v) => h('option', { value: v, selected: watch.talk === v, tx: `screenlook.talk.${v}` })));
  clear(bar).append(
    h('span', { class: 'lk-dot', 'aria-hidden': 'true' }),
    h('b', { tx: 'screenlook.watch.on' }),
    h('span', { class: 'lk-muted', text: t('screenlook.watch.count', { n: watch.comments || 0 }) }),
    sel,
    h('button', { type: 'button', class: 'btn btn-sm', tx: 'screenlook.watch.stop', on: { click: () => stopWatch() } }));
}

export async function startWatch(talk) {
  prefs.talk = ['quiet', 'normal', 'chatty'].includes(talk) ? talk : prefs.talk;
  keep();
  const r = await call('look.watch.start', { talk: prefs.talk, lang: locale(), badgeText: t('screenlook.watch.badge') });
  if (r) { watch = r; paintBar(); changed(); }
  return r;
}

export async function stopWatch() {
  await call('look.watch.stop', {}, { quiet: true });
  watch = { on: false };
  paintBar();
  changed();
}

/* ---------- the panel ---------- */

function build(host, ctx) {
  const body = h('div', { class: 'wp lk-panel' });
  const paint = () => {
    const q = h('input', { class: 'wp-in', id: 'lk-q', type: 'text', maxLength: 1000, tp: 'screenlook.question.ph', 'aria-label': t('screenlook.question') });
    const go = (target) => () => { const question = q.value.trim(); if (target === 'region') pickRegion({ question }); else lookNow({ target, question }); };
    const voice = h('input', { type: 'checkbox', id: 'lk-voice', checked: !!prefs.voice, on: { change: (e) => { prefs.voice = e.target.checked; keep(); } } });
    const talk = h('select', { class: 'wp-sel', id: 'lk-talk', on: { change: (e) => { prefs.talk = e.target.value; keep(); if (watch.on) startWatch(prefs.talk); } } },
      ['quiet', 'normal', 'chatty'].map((v) => h('option', { value: v, selected: prefs.talk === v, tx: `screenlook.talk.${v}` })));
    clear(body).append(
      h('p', { class: 'wp-muted', tx: 'screenlook.intro' }),
      h('label', { for: 'lk-q', class: 'lk-label', tx: 'screenlook.question' }), q,
      h('div', { class: 'wp-row lk-row' },
        h('button', { type: 'button', class: 'btn btn-primary', tx: 'screenlook.screen', on: { click: go('screen') } }),
        h('button', { type: 'button', class: 'btn', tx: 'screenlook.window', on: { click: go('window') } }),
        h('button', { type: 'button', class: 'btn', tx: 'screenlook.region', on: { click: go('region') } })),
      h('div', { class: 'wp-row lk-row' }, voice, h('label', { for: 'lk-voice', tx: 'screenlook.voice' })),
      h('h3', { class: 'lk-h', tx: 'screenlook.watch.title' }),
      h('p', { class: 'wp-muted', tx: 'screenlook.watch.intro' }),
      h('div', { class: 'wp-row lk-row' },
        h('label', { for: 'lk-talk', tx: 'screenlook.talk.label' }), talk,
        watch.on ? h('button', { type: 'button', class: 'btn', tx: 'screenlook.watch.stop', on: { click: () => stopWatch() } }) : h('button', { type: 'button', class: 'btn btn-primary', tx: 'screenlook.watch.start', on: { click: () => startWatch(prefs.talk) } })),
      h('p', { class: 'wp-muted lk-small', tx: 'screenlook.hotkey' }),
      h('p', { class: 'wp-muted lk-small', tx: 'screenlook.privacy' }));
  };
  paint();
  host.append(body);
  listeners.add(paint);
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { listeners.delete(paint); offL(); });
}

definePanel({ id: 'look', titleKey: 'screenlook.title', icon: 'eye', size: [460, 560], min: [300, 380], css: '/look/look.css', build });

export const open = () => openPanel('look');

/* ---------- the chat: the phrase, and frames from the hotkey, the tray and the watch mode ---------- */

async function route({ text, images, chat }) {
  if (images?.length) return false;
  const w = detectWatch(text);
  if (w) {
    await chat.addUser(text);
    if (w.stop) { await stopWatch(); await chat.addAssistant({ content: t('screenlook.watch.stopped') }); return true; }
    const r = await startWatch(lookTalk(text) || prefs.talk);
    await chat.addAssistant({ content: r ? t('screenlook.watch.started', { talk: t(`screenlook.talk.${prefs.talk}`) }) : t('screenlook.failed', { reason: '' }) });
    return true;
  }
  const l = detectLook(text);
  if (!l) return false;
  lookNow({ target: l.target, question: text, chat });
  return true;
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  if (!document.querySelector('link[href="/look/look.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: '/look/look.css' }));
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('screenlook.group'), label: t('screenlook.screenNow'), icon: 'eye', chat: true, run: () => lookNow({ target: 'screen' }) },
    { group: t('screenlook.group'), label: t('screenlook.windowNow'), icon: 'eye', chat: true, run: () => lookNow({ target: 'window' }) },
    { group: t('screenlook.group'), label: t('screenlook.regionNow'), icon: 'eye', chat: true, run: () => pickRegion({}) },
    { group: t('screenlook.group'), label: t(watch.on ? 'screenlook.watch.stop' : 'screenlook.watch.start'), icon: 'preview', chat: true, run: () => (watch.on ? stopWatch() : startWatch(prefs.talk)) },
    { group: t('screenlook.group'), label: t('screenlook.title'), icon: 'eye', chat: true, run: open }
  ]);
  // the chat shell may come up after this module: try again a few times
  const hook = (n) => { if (globalThis.hivedeskChat?.addFeatures) globalThis.hivedeskChat.addFeatures({ route, look: (o) => lookNow(o) }); else if (n > 0) setTimeout(() => hook(n - 1), 1000); };
  hook(20);
  net.on('live', (f) => {
    const type = f?.type;
    const d = f?.data || {};
    if (type === 'look.done') {
      if (d.error) { const c = chatApi(); if (c) c.addAssistant({ content: errorText(d.error) }); }
      else showResult(d.result, null, t(d.via === 'tray' ? 'screenlook.fromTray' : 'screenlook.fromHotkey'));
    } else if (type === 'look.watch') { watch = d.on ? { ...watch, ...d } : { on: false }; paintBar(); changed(); }
    else if (type === 'look.comment') {
      const c = chatApi();
      if (c) c.addAssistant({ content: `${t('screenlook.watch.says')} ${d.text}` });
      if (prefs.voice) speak(d.text);
    }
  });
  call('look.status', {}, { quiet: true }).then((s) => { if (s?.watch?.on) { watch = s.watch; paintBar(); } });
  globalThis.hivedeskLook = { open, lookNow, pickRegion, startWatch, stopWatch };
}
