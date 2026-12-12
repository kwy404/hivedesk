// The floating assistant page (ui/live/widget.html), shown by the desktop shell (desktop/widget.js) in a
// small always on top window while the main window is minimized or in the tray, or with the global hotkey.
//   - the orb: drag it anywhere (it snaps to the nearest screen edge and remembers the place), click it to
//     open the card; a red dot while live mode or computer control is on,
//   - the card: a text box (a question is answered right here by the chat model; with live mode on it goes to
//     the tutor), the mic (hold to talk, or hands free in live mode), and quick actions: ask
//     about the screen, a screenshot with marks in the main window, start or stop live mode, open hivedesk.
// It talks to the same engine as the main window (its own WebSocket, same token). While it is shown it is
// the one that speaks the live tutor's answers, so the main window stays quiet (see ui/live/index.js).
import { h, clear } from '../js/dom.js';
import { t, init as initI18n, locale } from '../js/i18n.js';
import * as net from '../js/net.js';
import { orbEl } from '../js/orb.js';
import { initialLive, reduceLive, orbFor, isActive, matchCombo } from './state.js';
import { widgetDrag, clickOrDrag } from './widget-drag.js';

const root = document.querySelector('.lv-fl');
const auth = () => (net.token ? { Authorization: `Bearer ${net.token}` } : {});

/** Asks the desktop shell to move, size or hide this window. Null when this run has no floating window. */
async function shell(op, extra = {}) {
  try {
    const r = await fetch('/api/desktop/widget', { method: 'POST', headers: { 'content-type': 'application/json', ...auth() }, body: JSON.stringify({ op, ...extra }), cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

let S = initialLive();
let visible = true;
let open = false;
let voice = null;
let busy = false;
let hotkeys = { stop: 'ctrl+shift+x', talk: 'ctrl+shift+space' };
const el = {};

try { await initI18n(document.documentElement.dataset.osLocale); } catch { /* keys stay as they are */ }
document.documentElement.lang = locale();
try {
  const theme = localStorage.getItem('hivedesk.theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else if (matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light';
} catch { /* dark stays */ }

function build() {
  const orb = orbEl({ size: 52, label: t('live.widget.label') });
  const dot = h('span', { class: 'lv-fl-live', hidden: true, 'aria-hidden': 'true' });
  const handle = h('div', { class: 'lv-fl-orb', role: 'button', tabindex: '0', ta: 'live.widget.open', title: t('live.widget.drag'), 'aria-expanded': 'false' }, orb, dot);
  const said = h('div', { class: 'lv-fl-said', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'lv-input', type: 'text', tp: 'live.widget.placeholder', maxLength: 2000, 'aria-label': t('live.widget.placeholder') });
  const mic = h('button', { type: 'button', class: 'lv-ib lv-mic', ta: 'live.ui.mic', title: t('live.ui.mic'), html: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>' });
  const form = h('form', { class: 'lv-ask', on: { submit: (e) => { e.preventDefault(); const v = input.value; input.value = ''; send(v); } } }, input, mic, h('button', { type: 'submit', class: 'lv-btn', tx: 'live.widget.send' }));
  const btn = (key, fn, cls = '') => h('button', { type: 'button', class: `lv-btn ${cls}`.trim(), tx: key, on: { click: fn } });
  const askScreen = btn('live.widget.screen', () => askAboutScreen(input.value));
  const shot = btn('live.widget.shot', () => mainDo('screenshot'));
  const opinion = btn('screenlook.widget', () => opinionOnScreen(input.value));
  const liveBtn = btn('live.widget.live', () => toggleLive(), 'primary');
  const doBtn = btn('live.widget.do', () => { const v = input.value.trim(); if (v) { input.value = ''; send(v, 'do'); } else input.focus(); });
  const openMain = btn('live.widget.openMain', () => shell('openMain'));
  const hide = h('button', { type: 'button', class: 'lv-ib', ta: 'live.widget.hide', title: t('live.widget.hide'), on: { click: () => shell('hide') }, html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>' });
  const status = h('p', { class: 'lv-fl-status', role: 'status' });
  const card = h('div', { class: 'lv-fl-card', hidden: true },
    h('div', { class: 'lv-fl-top' }, h('b', { tx: 'live.widget.label' }), hide),
    status, said, form,
    h('div', { class: 'lv-fl-row' }, askScreen, opinion, shot),
    h('div', { class: 'lv-fl-row' }, liveBtn, doBtn),
    h('div', { class: 'lv-fl-row' }, openMain));
  clear(root).append(handle, card);
  Object.assign(el, { orb, dot, handle, said, input, mic, card, liveBtn, askScreen, opinion, status });

  // drag the orb (moves the window), a click without moving opens the card
  const drag = widgetDrag({
    start: () => shell('dragStart'),
    move: (dx, dy) => shell('dragTo', { dx, dy }),
    end: () => shell('dragEnd')
  });
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    handle.setPointerCapture?.(e.pointerId);
    drag.down(e.screenX, e.screenY);
  });
  handle.addEventListener('pointermove', (e) => drag.move(e.screenX, e.screenY));
  const up = (e) => { if (clickOrDrag(drag.up(e.screenX, e.screenY)) === 'click') setOpen(!open); };
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', () => drag.up(null, null));
  handle.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } });

  // hold the mic to talk
  mic.addEventListener('pointerdown', (e) => { e.preventDefault(); mic.setPointerCapture?.(e.pointerId); ensureVoice().then((v) => v?.pttDown()); mic.classList.add('on'); });
  const micUp = () => { if (!mic.classList.contains('on')) return; mic.classList.remove('on'); voice?.pttUp(); };
  mic.addEventListener('pointerup', micUp);
  mic.addEventListener('pointercancel', micUp);
}

async function setOpen(on) {
  if (open === !!on) return;
  open = !!on;
  if (open) await shell('expand', { on: true });
  el.card.hidden = !open;
  el.handle.setAttribute('aria-expanded', String(open));
  if (!open) await shell('expand', { on: false });
  else setTimeout(() => el.input.focus(), 30);
  paint();
}

function paint() {
  const active = isActive(S);
  el.dot.hidden = !active;
  el.orb.setState(busy ? 'thinking' : orbFor(S));
  el.liveBtn.textContent = t(active ? 'live.ui.stop' : 'live.widget.live');
  el.liveBtn.className = `lv-btn ${active ? 'stop' : 'primary'}`;
  el.askScreen.disabled = busy;
  el.opinion.disabled = busy;
  const line = S.control.running ? (S.control.say || t('live.ctl.working'))
    : S.error ? t('live.ui.error', { reason: S.error.message || S.error.code })
      : S.step ? t('live.ui.step', { n: S.step.n, label: S.step.label })
        : active ? t(`live.ui.state.${S.state}`) : '';
  el.status.textContent = line;
  el.status.hidden = !line;
}

function say(text, who = 'assistant') {
  const line = h('div', { class: `lv-line ${who}`, text });
  el.said.append(line);
  while (el.said.childElementCount > 8) el.said.firstElementChild.remove();
  el.said.scrollTop = el.said.scrollHeight;
  return line;
}

/* ---------- actions ---------- */

async function send(text, mode) {
  const q = String(text || '').trim();
  if (!q) return;
  say(q, 'user');
  // live mode on, or "do it": the tutor and computer control; otherwise a plain question, answered right here
  if (!mode && !isActive(S)) { await answer(q); return; }
  try {
    await net.command('live.say', { text: q, lang: locale(), ...(mode ? { mode } : {}) }, { timeout: 60000 });
  } catch (err) { failed(err); }
}

const history = [];
/** A question to the everyday chat model; the answer streams into the card (the last turns are kept for follow ups). */
async function answer(q) {
  busy = true;
  paint();
  const line = say('...');
  let text = '';
  try {
    const { createEngineBackend } = await import('../chat/backend.js');
    const messages = [...history.slice(-6), { role: 'user', content: q }];
    const r = await createEngineBackend().chat({ messages, effort: 'fast', lang: locale(), onToken: (tk) => { text += tk; line.textContent = text; el.said.scrollTop = el.said.scrollHeight; } });
    const final = String(r?.text || text || '').trim();
    line.textContent = final || t('live.widget.noAnswer');
    if (final) history.push({ role: 'user', content: q }, { role: 'assistant', content: final });
  } catch (err) {
    line.remove();
    failed(err);
  } finally {
    busy = false;
    paint();
  }
}

function failed(err) {
  if (err?.code === 'no_vision' || err?.code === 'needs_vision') { say(t('live.widget.needsSetup')); shell('openMain'); return; }
  say(t('live.ui.error', { reason: err?.message || err?.code || '' }));
}

async function toggleLive() {
  if (isActive(S)) { await Promise.allSettled([net.command('live.stop', {}), net.command('control.stop', {})]); return; }
  try {
    const v = await net.command('vision.status', {}, { timeout: 20000 }).catch(() => null);
    if (v && v.ready === false) { say(t('live.widget.needsSetup')); shell('openMain'); return; }
    const st = await net.command('live.start', { lang: locale() }, { timeout: 60000 });
    S = reduceLive(S, 'live.state', { state: st.state || 'watching', weak: !!st.weak, fps: st.fps });
    if (st.weak) say(t('live.ui.slow'));
    paint();
  } catch (err) { failed(err); }
}

/** Takes a screenshot without this window in it and asks the vision model about it; the answer streams here. */
async function askAboutScreen(question) {
  if (busy) return;
  busy = true;
  paint();
  const q = String(question || '').trim();
  if (q) { el.input.value = ''; say(q, 'user'); }
  const line = say('...');
  let text = '';
  try {
    document.body.style.opacity = '0';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))));
    const shot = await net.command('screen.capture', { keep: false }, { timeout: 30000 }).finally(() => { document.body.style.opacity = ''; });
    const { askVision } = await import('../screen/client.js');
    const r = await askVision({ images: [shot.dataUrl], question: q || t('live.widget.screenAsk'), mode: 'free', onToken: (s) => { text += s; line.textContent = text; } });
    line.textContent = r.refused ? (r.message || t('live.say.refused')) : (r.text || text || t('live.widget.noAnswer'));
  } catch (err) {
    line.remove();
    failed(err);
  } finally {
    busy = false;
    paint();
  }
}

/** "Olha essa tela" from here: an opinion by kind (src/look), with marks drawn on the screen; this window hides while the picture is taken. */
async function opinionOnScreen(question) {
  if (busy) return;
  busy = true;
  paint();
  const q = String(question || '').trim();
  if (q) { el.input.value = ''; say(q, 'user'); }
  const line = say('...');
  const show = () => { document.body.style.opacity = ''; };
  const off = net.on('live', (f) => { if (f?.type === 'look.state' && f.data?.phase !== 'capture') show(); });
  const safety = setTimeout(show, 5000);
  try {
    document.body.style.opacity = '0';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))));
    const r = await net.command('look.screen', { target: 'screen', question: q, lang: locale() }, { timeout: 240000 });
    line.textContent = r.refused ? (r.message || t('live.say.refused')) : [r.opinion, r.verdict].filter(Boolean).join(' ') || t('live.widget.noAnswer');
  } catch (err) {
    line.remove();
    failed(err);
  } finally {
    off();
    clearTimeout(safety);
    show();
    busy = false;
    paint();
  }
}

/** Something only the main window has (the screenshot with marks): the main window opens and does it. */
async function mainDo(id) {
  await shell('openMain');
  net.command('live.action', { id }).catch(() => {});
}

/* ---------- voice: this window speaks while it is shown ---------- */

async function ensureVoice() {
  if (voice) return voice;
  try {
    const { createLiveVoice } = await import('./voice.js');
    voice = createLiveVoice({
      send: (text) => send(text),
      handsFree: () => true,
      onState: (st) => el.orb.setState(st === 'idle' ? orbFor(S) : st),
      onError: (err) => say(t('live.ui.error', { reason: err?.message || String(err) }))
    });
  } catch { voice = null; }
  return voice;
}

function caption(d) {
  if (!el.cap) {
    el.cap = h('div', { class: 'lv-fl-said lv-fl-cap', role: 'log', 'aria-live': 'polite' });
    el.said.before(el.cap);
  }
  el.cap.replaceChildren(h('p', { text: String(d.text || '') }), d.translation ? h('p', { text: String(d.translation), style: 'font-weight:600' }) : '');
  if (!open) setOpen(true);
}

net.on('live', (f) => {
  const type = f.type || '';
  const d = f.data || {};
  if (type === 'desktop.widget') { visible = !!d.visible; if (!visible) { voice?.listen(false); voice?.hush(); } return; }
  if (type === 'live.say') {
    if (visible) ensureVoice().then((v) => v?.say(d.id, d.text));
    return;
  }
  if (type === 'live.hush') { voice?.hush(); return; }
  if (type === 'live.listen') { if (visible) ensureVoice().then((v) => { if (v && !v.listening) v.listen(true); }); return; }
  if (type === 'live.transcript' && d.who !== 'user' && d.text) say(String(d.text));
  // live captions (ui/captions): the last line, and its translation, in the open card over other windows
  if (type === 'captions.line') { caption(d); return; }
  if (type === 'captions.state' && !d.running) { el.cap?.remove(); el.cap = null; return; }
  if (type.startsWith('live.') || type.startsWith('control.')) {
    const before = S;
    S = reduceLive(S, type, d);
    if (type === 'live.state' && S.state === 'off') voice?.listen(false);
    if (S !== before) paint();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && open && !isActive(S)) { e.preventDefault(); setOpen(false); return; }
  if (matchCombo(e, hotkeys.stop) || (e.key === 'Escape' && isActive(S))) { e.preventDefault(); Promise.allSettled([net.command('live.stop', {}), net.command('control.stop', {})]); }
});

build();
paint();
net.connect();
const report = () => shell('report', { screen: { x: screen.availLeft || 0, y: screen.availTop || 0, width: screen.availWidth, height: screen.availHeight }, ratio: devicePixelRatio || 1 });
report();
addEventListener('resize', report);
shell('state').then((s) => { if (s) visible = s.visible !== false; });
net.command('live.status', {}).then((st) => {
  if (st?.settings?.hotkeys) hotkeys = { ...hotkeys, ...st.settings.hotkeys };
  if (st?.state) { S = reduceLive(S, 'live.state', { state: st.state, weak: !!st.weak, fps: st.fps }); paint(); }
}).catch(() => {});
