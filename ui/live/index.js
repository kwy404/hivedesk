// Live mode, computer control and screen vision in the window. install() is called once by the desktop
// (ui/js/main.js); it
//   - adds the chat features: "See my screen" (screenshot), record, questions about attached pictures,
//     live mode and "do it for me" (window.hivedeskChat.addFeatures),
//   - shows the live panel: the "live" indicator, what it sees and says, step by step, the mic (hold to
//     talk or hands free), a text box, Stop with its shortcut, the settings (shortcuts, hands free, start
//     with the computer) and the annotated screenshot when this system cannot draw over other windows,
//   - shows the "hivedesk is controlling the PC" bar and the confirmation before steps that cannot be undone,
//   - says what the tutor says (live.say) with the voice chosen in the voice settings.
// Everything runs on this computer.
import { h, clear } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { command, on } from '../js/net.js';
import { openDialog } from '../js/dialog.js';
import { orbEl } from '../js/orb.js';
import { initialLive, reduceLive, orbFor, isActive, controlResultKey, matchCombo, comboLabel } from './state.js';
import { annotateCanvas } from './annotate.js';
import { createLiveVoice } from './voice.js';

const I = {
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  ear: '<path d="M7 10a5 5 0 0 1 10 0c0 3-3 3.5-3 6.5a2.5 2.5 0 0 1-5 0"/><path d="M10 10a2 2 0 0 1 4 0"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  min: '<path d="M6 12h12"/>'
};
const svgI = (name) => h('span', { class: 'lv-i', 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24">${I[name]}</svg>` });

let S = initialLive();
let settings = { hotkeys: { talk: 'ctrl+shift+space', stop: 'ctrl+shift+x', widget: 'ctrl+alt+h' }, handsFree: true, autostart: false };
let support = null;
let voice = null;
let panel = null;
let bar = null;
let confirmDlg = null;
let mode = 'teach';
let widgetShown = false;
const listeners = new Set();
const ownFrames = new Map(); // a frame picture in the chat -> { id, url } (click asks about it)

/* ---------- state from the live frames ---------- */

function apply(type, data) {
  const before = S;
  S = reduceLive(S, type, data);
  if (S === before) return;
  if (type === 'live.annotate' && S.annotate) showPanel();
  if (S.confirm && S.confirm !== before.confirm) askConfirm(S.confirm);
  if (!S.confirm && confirmDlg) { confirmDlg.close(); confirmDlg = null; }
  if (type === 'live.state' && S.state === 'off') voice?.listen(false);
  paint();
  for (const fn of listeners) { try { fn(S); } catch { /* a listener must not break live mode */ } }
}

function wire() {
  on('live', (f) => {
    const type = f.type || '';
    // while the floating assistant is shown it speaks and listens (ui/live/widget.js), so this window stays quiet
    if (type === 'desktop.widget') { widgetShown = !!f.data?.visible; if (widgetShown) { voice?.listen(false); voice?.hush(); } return; }
    if (type === 'live.say') { if (!widgetShown) ensureVoice().say(f.data?.id, f.data?.text); return; }
    if (type === 'live.hush') { voice?.hush(); return; }
    if (type === 'live.listen') { if (!widgetShown && !voice?.listening) ensureVoice().listen(true); return; }
    if (type === 'live.hotkey') { onHotkey(f.data?.id); return; }
    if (type.startsWith('live.') || type.startsWith('control.')) apply(type, f.data);
  });
  document.addEventListener('keydown', (e) => {
    if (matchCombo(e, settings.hotkeys.stop) || (e.key === 'Escape' && S.control.running)) {
      if (isActive(S)) { e.preventDefault(); stopAll(); }
      return;
    }
    if (matchCombo(e, settings.hotkeys.talk)) { e.preventDefault(); onHotkey('talk'); }
  }, true);
}

function onHotkey(id) {
  if (id === 'stop') stopAll();
  else if (id === 'open') showPanel();
  else if (id === 'screenshot' && window.hivedeskChat?.chat) { window.hivedeskChat.setMode?.('chat'); chatFeatures().screenshot({ chat: window.hivedeskChat.chat }); }
  else if (id === 'talk') { showPanel(); if (S.state === 'off') startLive(); else ensureVoice().listen(!voice.listening); }
}

function ensureVoice() {
  if (!voice) {
    voice = createLiveVoice({
      send: (text) => heard(text),
      handsFree: () => settings.handsFree !== false,
      onState: (st) => { if (panel) panel.orb.setState(st === 'idle' ? orbFor(S) : st); paintMic(); },
      onError: (err) => apply('live.error', { code: err?.code || 'mic', message: err?.message || String(err) })
    });
  }
  return voice;
}

/* ---------- engine calls ---------- */

async function refresh() {
  try {
    const st = await command('live.status', {});
    if (st.settings) settings = { ...settings, ...st.settings, hotkeys: { ...settings.hotkeys, ...(st.settings.hotkeys || {}) } };
    support = st.overlay || null;
    if (st.state) S = { ...S, state: st.state, weak: !!st.weak, fps: st.fps ?? S.fps };
    if (st.control) S = { ...S, control: { ...S.control, running: true } };
    paint();
  } catch { /* the engine has no live mode in this build: the panel says so when used */ }
}

/** Resolves true when the vision model is ready (asks to download it first when it is not). */
async function visionReady() {
  const { visionStatus, ensureReady } = await import('../screen/index.js');
  try { if ((await visionStatus({ fresh: true })).ready) return true; } catch { /* the setup card says why */ }
  const body = h('div', { class: 'sc' });
  const dlg = openDialog({ titleKey: 'screen.setup.title', body });
  const ok = await ensureReady(body);
  dlg.close();
  return ok;
}

export async function startLive() {
  showPanel();
  if (S.state !== 'off') return true;
  if (!(await visionReady())) return false;
  try {
    const st = await command('live.start', { lang: locale() }, { timeout: 60000 });
    S = reduceLive(S, 'live.state', { state: st.state || 'watching', weak: !!st.weak, fps: st.fps });
    support = st.overlay || support;
    paint();
    if (settings.handsFree !== false) ensureVoice().listen(true);
    return true;
  } catch (err) {
    apply('live.error', { code: err.code || 'start_failed', message: err.message });
    return false;
  }
}

export async function stopAll() {
  voice?.listen(false);
  voice?.hush();
  await Promise.allSettled([command('live.stop', {}), command('control.stop', {})]);
}

async function heard(text, m) {
  const t0 = String(text || '').trim();
  if (!t0) return;
  if (S.state === 'off' && (m || mode) === 'teach' && !(await startLive())) return;
  try { await command('live.say', { text: t0, lang: locale(), mode: m || mode }, { timeout: 60000 }); } catch (err) {
    apply('live.error', { code: err.code || 'failed', message: err.message });
  }
}

async function saveSettings(patch) {
  try {
    const st = await command('live.settings', patch);
    if (st.settings) settings = { ...settings, ...st.settings };
    return true;
  } catch (err) {
    return err;
  }
}

/* ---------- the panel ---------- */

function showPanel() {
  if (!panel) panel = buildPanel();
  panel.el.hidden = false;
  paint();
}
function hidePanel() { if (panel) panel.el.hidden = true; }

function buildPanel() {
  const orb = orbEl({ size: 36 });
  const live = h('span', { class: 'lv-live', tx: 'live.ui.badge', hidden: true });
  const state = h('span', { class: 'lv-state', role: 'status', 'aria-live': 'polite' });
  const close = h('button', { type: 'button', class: 'lv-ib', ta: 'live.ui.close', title: t('live.ui.close'), on: { click: hidePanel } }, svgI('min'));
  const head = h('header', { class: 'lv-head' }, orb, h('div', { class: 'lv-title' }, h('b', {}, h('span', { tx: 'live.ui.title' }), ' ', live), state), close);
  const lead = h('p', { class: 'lv-lead', tx: 'live.ui.lead' });
  const seg = (m) => h('button', { type: 'button', role: 'radio', class: 'lv-seg-b', dataset: { m }, tx: `live.ui.mode.${m}`, on: { click: () => { mode = m; paint(); } } });
  const modes = h('div', { class: 'lv-seg', role: 'radiogroup' }, seg('teach'), seg('do'));
  const go = h('button', { type: 'button', class: 'lv-btn primary', on: { click: () => (isActive(S) ? stopAll() : startLive()) } });
  const step = h('p', { class: 'lv-step', hidden: true });
  const notes = h('div', { class: 'lv-notes' });
  const shot = h('figure', { class: 'lv-shot', hidden: true });
  const transcript = h('div', { class: 'lv-transcript', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'lv-input', type: 'text', tp: 'live.ui.placeholder', maxLength: 2000, 'aria-label': t('live.ui.placeholder') });
  const send = h('button', { type: 'submit', class: 'lv-btn', tx: 'live.ui.send' });
  const mic = h('button', { type: 'button', class: 'lv-ib lv-mic', ta: 'live.ui.mic', title: t('live.ui.mic') }, svgI('mic'));
  mic.addEventListener('pointerdown', (e) => { e.preventDefault(); mic.setPointerCapture?.(e.pointerId); ensureVoice().pttDown(); mic.classList.add('on'); });
  const up = () => { if (!mic.classList.contains('on')) return; mic.classList.remove('on'); voice?.pttUp(); };
  mic.addEventListener('pointerup', up);
  mic.addEventListener('pointercancel', up);
  mic.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); ensureVoice().pttDown(); mic.classList.add('on'); } });
  mic.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') up(); });
  const ear = h('button', { type: 'button', class: 'lv-ib', ta: 'live.ui.handsFree', title: t('live.ui.handsFree'), 'aria-pressed': 'false', on: { click: () => { const v = ensureVoice(); v.listen(!v.listening); paintMic(); } } }, svgI('ear'));
  const ask = h('form', { class: 'lv-ask', on: { submit: (e) => { e.preventDefault(); const v = input.value; input.value = ''; heard(v); } } }, input, mic, ear, send);
  const el = h('section', { class: 'lv-dock', hidden: true, role: 'region', 'aria-label': t('live.ui.title') },
    h('div', { class: 'lv-panel' }, head, lead, modes, go, step, notes, shot, transcript, ask, settingsBox(), h('p', { class: 'lv-privacy', tx: 'live.ui.privacy' })));
  document.body.append(el);
  return { el, orb, live, state, go, step, notes, shot, transcript, modes, lead, mic, ear };
}

function settingsBox() {
  const saved = h('span', { class: 'lv-saved', role: 'status' });
  const row = (key, field) => h('div', { class: 'lv-row' }, h('label', { tx: key }), field);
  const hk = (id) => {
    const inp = h('input', { type: 'text', value: settings.hotkeys[id] || '', spellcheck: false, 'aria-label': t(`live.ui.hk.${id === 'widget' ? 'widget' : id}`) });
    inp.addEventListener('change', async () => {
      const r = await saveSettings({ hotkeys: { [id]: inp.value.trim().toLowerCase() } });
      saved.textContent = r === true ? t('live.ui.saved') : t('live.ui.hk.invalid');
      if (r !== true) inp.value = settings.hotkeys[id] || '';
      paint();
    });
    return inp;
  };
  const check = (key, prop) => {
    const c = h('input', { type: 'checkbox', checked: settings[prop] !== false && !!settings[prop] });
    c.addEventListener('change', async () => {
      const r = await saveSettings({ [prop]: c.checked });
      saved.textContent = r === true ? t('live.ui.saved') : t('live.ui.error', { reason: r?.message || '' });
      if (r !== true) c.checked = !c.checked;
    });
    return row(key, c);
  };
  const box = h('details', { class: 'lv-settings' }, h('summary', { tx: 'live.ui.settings' }));
  box.addEventListener('toggle', () => {
    if (!box.open) return;
    clear(box).append(...[h('summary', { tx: 'live.ui.settings' }),
      row('live.ui.hk.talk', hk('talk')), row('live.ui.hk.stop', hk('stop')), row('live.ui.hk.widget', hk('widget')), row('live.ui.hk.ask', hk('ask')),
      check('live.ui.handsFree', 'handsFree'), check('live.ui.autostart', 'autostart'),
      support && !support.hotkeys ? h('p', { class: 'lv-muted', tx: 'live.ui.hk.appOnly' }) : null,
      saved].filter(Boolean));
  });
  return box;
}

function paintMic() {
  if (!panel) return;
  panel.ear.setAttribute('aria-pressed', String(!!voice?.listening));
}

function paint() {
  paintBar();
  if (!panel || panel.el.hidden) return;
  const p = panel;
  const active = isActive(S);
  p.live.hidden = !active;
  p.orb.setState(orbFor(S));
  p.state.textContent = S.control.running ? (S.control.say || t('live.ctl.working')) : t(`live.ui.state.${S.state}`);
  p.go.className = `lv-btn ${active ? 'stop' : 'primary'}`;
  p.go.textContent = active ? t('live.ui.stopKey', { key: comboLabel(settings.hotkeys.stop) }) : t('live.ui.start');
  p.lead.hidden = active || S.transcript.length > 0;
  for (const b of p.modes.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.m === mode));
  p.step.hidden = !S.step;
  if (S.step) p.step.textContent = t('live.ui.step', { n: S.step.n, label: S.step.label });
  const notes = [];
  if (S.weak && active) notes.push(h('p', { class: 'lv-note warn', tx: 'live.ui.slow' }));
  if (support && support.native === false && active) notes.push(h('p', { class: 'lv-note', tx: 'live.ui.noOverlay' }));
  if (S.error) notes.push(h('p', { class: 'lv-note warn', role: 'alert', text: errorText(S.error) }));
  if (S.refused) notes.push(h('p', { class: 'lv-note', text: S.refused.message || t('live.say.refused') }));
  const r = controlResultKey(S.control.result);
  if (r && !S.control.running) notes.push(h('p', { class: 'lv-note', text: t(r, { reason: S.control.result.error || S.control.result.reason || '', question: S.control.result.question || '' }) }));
  clear(p.notes).append(...notes);
  paintShot();
  const lines = S.transcript.map((l) => h('div', { class: `lv-line ${l.who}`, text: l.text }));
  clear(p.transcript).append(...lines);
  p.transcript.scrollTop = p.transcript.scrollHeight;
  paintMic();
}

let shotFor = null;
async function paintShot() {
  const p = panel;
  if (!S.annotate) { p.shot.hidden = true; shotFor = null; return; }
  if (shotFor === S.annotate) return;
  shotFor = S.annotate;
  try {
    const c = await annotateCanvas(S.annotate);
    if (shotFor !== S.annotate) return;
    clear(p.shot).append(c, h('figcaption', { tx: 'live.ui.shotCaption' }));
    p.shot.hidden = false;
  } catch { p.shot.hidden = true; }
}

function errorText(e) {
  const known = { no_capture: 'live.ui.err.no_capture', no_vision: 'live.ctl.needsVision', needs_vision: 'live.ctl.needsVision' }[e.code];
  return t('live.ui.error', { reason: known ? t(known) : e.message || e.code });
}

/* ---------- the "controlling the PC" bar ---------- */

let barTimer = null;
function paintBar() {
  if (!bar) {
    bar = {
      el: h('div', { class: 'lv-ctl', role: 'status', 'aria-live': 'assertive', hidden: true }),
      say: h('span', { class: 'lv-ctl-say' })
    };
    bar.el.append(h('span', { class: 'lv-ctl-dot', 'aria-hidden': 'true' }), h('b', { tx: 'live.ctl.bar' }), h('span', { class: 'lv-ctl-hint', tx: 'live.ctl.hint' }), bar.say,
      h('button', { type: 'button', class: 'lv-btn stop', tx: 'live.ctl.stop', on: { click: () => stopAll() } }));
    document.body.append(bar.el);
  }
  const show = S.control.running && S.control.indicator !== false;
  bar.say.textContent = S.control.say || '';
  if (show) { clearTimeout(barTimer); bar.el.hidden = false; bar.el.classList.remove('lv-ctl-end'); }
  else if (!bar.el.hidden) {
    const k = controlResultKey(S.control.result);
    if (k) { bar.say.textContent = t(k, { reason: S.control.result.error || '', question: S.control.result.question || '' }); bar.el.classList.add('lv-ctl-end'); }
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { bar.el.hidden = true; }, k ? 3500 : 0);
  }
}

/* ---------- confirmations ---------- */

function askConfirm(c) {
  confirmDlg?.close();
  const answer = (yes) => {
    confirmDlg?.close();
    confirmDlg = null;
    if (c.via === 'click') command('control.confirm', { confirmId: c.confirmId, yes }).catch(() => {});
    else command('live.say', { text: yes ? 'yes' : 'no', lang: 'en' }).catch(() => {});
    S = { ...S, confirm: null };
  };
  const yes = h('button', { type: 'button', class: 'btn btn-primary', tx: 'live.confirm.yes', on: { click: () => answer(true) } });
  const no = h('button', { type: 'button', class: 'btn', tx: 'live.confirm.no', 'data-autofocus': '', on: { click: () => answer(false) } });
  const body = h('div', { class: 'lv-confirm' },
    h('p', { class: 'lv-confirm-k', tx: `live.confirm.kind.${['delete', 'send', 'payment', 'install', 'settings'].includes(c.kind) ? c.kind : 'other'}` }),
    c.what ? h('p', { class: 'lv-confirm-w', text: c.what }) : null,
    c.text ? h('pre', { class: 'lv-confirm-t', text: c.text }) : null,
    c.via === 'voice' ? h('p', { class: 'lv-muted', tx: 'live.confirm.voice' }) : null,
    h('div', { class: 'lv-confirm-a' }, no, yes));
  confirmDlg = openDialog({ titleKey: 'live.confirm.title', body, cls: 'lv-confirm-dlg', onClose: () => { if (confirmDlg) { confirmDlg = null; answer(false); } } });
}

/* ---------- chat features ---------- */

async function thumb(url, side = 240) {
  const { toJpegDataUrl } = await import('../screen/client.js');
  try { return await toJpegDataUrl(url, side, 0.72); } catch { return null; }
}

function chatFeatures() {
  const screen = () => import('../screen/index.js');
  return {
    /** "See my screen": a screenshot with marks, asked in the chat. */
    screenshot: async ({ chat, question } = {}) => {
      const m = await screen();
      m.openScreenCapture({
        question,
        onAsk: async (q) => {
          const pic = await thumb(q.images[0], 480);
          await chat.addUser(q.question || question || t('live.chat.shotAsk'), { images: pic ? [{ dataUrl: pic, prompt: t('live.chat.shot') }] : [] });
          chat.stream((onToken, signal) => m.askVision({ images: q.images, question: q.question || question || '', mode: q.mode, onToken, signal }).then(visionResult));
        }
      });
    },
    /** A short recording with key moments and narration; the frames used show as a strip, a click asks about one. */
    record: async ({ chat } = {}) => {
      const m = await screen();
      m.openScreenRecorder({
        onAnalyze: async (p) => {
          const pics = [];
          for (const f of (p.thumbs || []).slice(0, 12)) {
            const url = await thumb(f.url);
            if (url) { pics.push({ dataUrl: url, prompt: t('live.chat.frameAt', { s: Math.round((f.t || 0) / 1000) }) }); ownFrames.set(url, { id: f.id, url }); }
          }
          await chat.addUser(p.question || t('live.chat.recordAsk'), { images: pics });
          chat.stream((onToken, signal) => m.askVision({ frames: p.frames, transcript: p.transcript, question: p.question, mode: p.mode, onToken, signal }).then(visionResult));
        }
      });
    },
    /** Pictures attached to a chat message (also a photo from the phone in connected mode). */
    askImage: async ({ images, question, onToken, signal }) => {
      const m = await screen();
      if (!(await visionReady())) return { text: t('live.ctl.needsVision') };
      const side = 1280;
      const { toJpegDataUrl } = await import('../screen/client.js');
      const list = [];
      for (const im of images.slice(0, 4)) list.push(await toJpegDataUrl(im, side));
      return visionResult(await m.askVision({ images: list, question, mode: 'free', onToken, signal }));
    },
    /** Live mode: the panel, on. */
    live: () => { showPanel(); startLive(); },
    /** "Do it for me" from the chat: the steps stream into the answer; Stop in the chat stops the run. */
    control: async ({ chat, goal, text } = {}) => {
      const g = String(goal || text || '').trim();
      if (!g) { mode = 'do'; showPanel(); return; }
      if (!goal) await chat.addUser(g);
      chat.stream((onToken, signal) => runControlInChat(g, onToken, signal));
    }
  };
}

function visionResult(r) {
  if (r?.refused) return { text: r.message || t('live.say.refused') };
  return { text: r?.text || '' };
}

async function runControlInChat(goal, onToken, signal) {
  const st = await command('control.status', {}).catch(() => null);
  if (st && st.support && st.support.ok === false) return { text: t('live.ctl.unsupported', { reason: st.support.hint || st.support.code || '' }) };
  if (!(await visionReady())) return { text: t('live.ctl.needsVision') };
  return new Promise((resolve) => {
    let id = null;
    let said = '';
    const lines = [];
    const off = on('live', (f) => {
      const d = f.data || {};
      if (id && d.id && d.id !== id) return;
      if (f.type === 'control.step' && d.phase === 'plan' && d.action?.say && d.action.say !== said) {
        said = d.action.say;
        const line = `${lines.length ? '\n' : ''}${lines.length + 1}. ${said}`;
        lines.push(said);
        onToken(line);
      } else if (f.type === 'control.done') {
        off();
        const k = controlResultKey({ done: d.done, stoppedBy: d.stoppedBy, question: d.question });
        const end = t(k, { reason: d.error || d.reason || '', question: d.question || '' });
        resolve({ text: `${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}${lines.length ? '\n\n' : ''}${d.say || end}`, stopped: d.stoppedBy === 'user' });
      }
    });
    signal?.addEventListener('abort', () => { command('control.stop', {}).catch(() => {}); }, { once: true });
    command('control.start', { goal }, { timeout: 120000 }).then((r) => { id = r?.id || null; }).catch((err) => {
      off();
      const msg = err.code === 'needs_vision' ? t('live.ctl.needsVision') : err.code === 'refused' ? (err.message || t('live.say.refused')) : t('live.ctl.failed', { reason: err.message || err.code });
      resolve({ text: msg });
    });
  });
}

/** A click on a frame picture of a recording in the chat asks about that moment. */
function frameClicks() {
  document.addEventListener('click', async (e) => {
    const img = e.target?.closest?.('.cx-img');
    if (!img || !ownFrames.has(img.currentSrc || img.src)) return;
    const f = ownFrames.get(img.currentSrc || img.src);
    const chat = window.hivedeskChat?.chat;
    const q = h('textarea', { class: 'sc-q', rows: 2, tp: 'screen.ask.placeholder', maxLength: 2000 });
    const go = h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.ask.send' });
    const body = h('div', { class: 'sc' }, h('img', { class: 'lv-frame-big', src: f.url, alt: '' }), q, h('div', { class: 'sc-actions' }, go));
    const dlg = openDialog({ titleKey: 'live.chat.frameTitle', body });
    q.focus();
    go.addEventListener('click', async () => {
      const question = q.value.trim();
      dlg.close();
      if (!chat) return;
      const { askVision } = await import('../screen/client.js');
      await chat.addUser(question || t('live.chat.frameAsk'), { images: [{ dataUrl: f.url, prompt: t('live.chat.frame') }] });
      chat.stream((onToken, signal) => askVision({ frames: f.id ? [f.id] : [], images: f.id ? [] : [f.url], question, onToken, signal })
        .catch(() => askVision({ images: [f.url], question, onToken, signal })).then(visionResult));
    });
  });
}

/** The state for other modules (the floating widget page builds its own from the same frames). */
export const liveState = () => S;
export const onLiveState = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

let installed = false;
/** Called once by the desktop. */
export function install() {
  if (installed) return;
  installed = true;
  if (!document.querySelector('link[href="/live/live.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: '/live/live.css' }));
  wire();
  frameClicks();
  const add = () => window.hivedeskChat?.addFeatures?.(chatFeatures());
  if (window.hivedeskChat) add(); else setTimeout(add, 0);
  window.hivedeskLive = { open: showPanel, start: startLive, stop: stopAll, state: liveState };
  refresh();
}
