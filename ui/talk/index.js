// Just talk: a casual conversation by voice (and text), short natural spoken replies. The view is the orb, the
// style (amigavel, engracado, serio, motivador), the captions, a box to type and the hands free button.
// The logic is ui/talk/controller.js (talk.reply on the engine, sentence by sentence speech, barge in); the
// microphone, voice activity detection, speech to text and the voice come from ui/js/voice (attach()), so the
// same local whisper and Piper voices, their consent and barge in serve both.
import { h, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, locale } from '../js/i18n.js';
import { orbEl } from '../js/orb.js';
import { definePanel, openPanel } from '../js/panel.js';
import { createTalkController } from './controller.js';
import { STYLE_IDS, styleId } from './model.js';

const STYLE_KEY = 'hivedesk.talk.style';
const savedStyle = () => { try { return styleId(localStorage.getItem(STYLE_KEY)); } catch { return 'amigavel'; } };

function build(host, ctx) {
  host.classList.add('wp', 'wp-talk');
  const voice = window.hivedeskVoice;
  let style = savedStyle();
  let detach = null;
  const orb = orbEl({ size: 96, label: t('wiring.talk.title') });
  const state = h('span', { class: 'wp-muted', role: 'status', tx: 'wiring.talk.idle' });
  const caps = h('div', { class: 'wp-caps', 'aria-live': 'polite' });
  const lines = new Map();

  const caption = (c) => {
    const key = c.replyId || `${c.who}${lines.size}`;
    let el = c.replyId ? lines.get(key) : null;
    if (!el) {
      el = h('div', { class: `wp-cap ${c.who === 'user' ? 'user' : ''}` });
      if (c.replyId) lines.set(key, el);
      caps.append(el);
    }
    el.textContent = c.text;
    caps.scrollTop = caps.scrollHeight;
  };
  const setState = (key, orbState) => { state.dataset.tx = key; state.textContent = t(key); orb.setState(orbState); };

  const speaker = voice?.speaker || { say: () => Promise.resolve(), stop() {}, busy: false };
  const ctl = createTalkController({
    command: (name, data) => net.command(name, data, { timeout: 120000 }),
    on: (type, fn) => net.on('live', (f) => { if (f.type === type) fn(f.data); }),
    speaker,
    lang: () => locale(),
    style: () => style,
    convId: 'talk',
    onCaption: caption,
    onError: (code) => setState(code === 'noModel' ? 'wiring.talk.noModel' : 'wiring.talk.failed', 'idle'),
    onEnd: () => stopVoice(),
    say: (key) => { const v = t(key); return v === key ? (key === 'talk.noModel' ? t('wiring.talk.noModel') : '') : v; },
  });

  async function turn(text) {
    setState('wiring.talk.thinking', 'thinking');
    const r = await ctl.turn(text);
    if (!detach) setState('wiring.talk.idle', 'idle');
    return r;
  }

  const styleSel = h('select', { class: 'wp-sel', 'aria-label': t('wiring.talk.style'), on: { change: (e) => { style = styleId(e.target.value); try { localStorage.setItem(STYLE_KEY, style); } catch { /* private mode */ } } } },
    STYLE_IDS.map((s) => h('option', { value: s, selected: s === style, text: t(`wiring.talk.style.${s}`) })));
  const micBtn = h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => (detach ? stopVoice() : startVoice()) } });
  const paintMic = () => { micBtn.textContent = t(detach ? 'wiring.talk.stop' : 'wiring.talk.start'); micBtn.setAttribute('aria-pressed', String(!!detach)); };

  function startVoice() {
    if (!voice?.attach) { setState('wiring.talk.noMic', 'idle'); return; }
    detach = voice.attach({
      turn,
      cancel: () => ctl.cancel(),
      onState: (s, phase) => {
        if (phase === 'listening' || s === 'listening') setState('wiring.talk.listening', 'listening');
        else if (s === 'speaking') setState('wiring.talk.speaking', 'talking');
        else if (s === 'thinking' || phase === 'thinking') setState('wiring.talk.thinking', 'thinking');
        else if (s === 'off') setState('wiring.talk.idle', 'idle');
      },
      onError: (msg) => { state.textContent = msg; orb.setState('idle'); },
    });
    voice.start();
    setState('wiring.talk.listening', 'listening');
    paintMic();
  }
  function stopVoice() {
    ctl.cancel();
    detach?.();
    detach = null;
    setState('wiring.talk.idle', 'idle');
    paintMic();
  }

  const input = h('input', { class: 'wp-in wp-grow', tp: 'wiring.talk.type', on: { keydown: (e) => { if (e.key === 'Enter' && input.value.trim()) { const v = input.value; input.value = ''; turn(v); } } } });
  host.append(
    h('div', { class: 'wp-talk-orb' }, orb, state),
    h('div', { class: 'wp-row', style: 'justify-content:center' }, micBtn, styleSel,
      h('button', { type: 'button', class: 'btn btn-quiet', tx: 'wiring.talk.clear', on: { click: async () => { await net.command('talk.forget', { convId: 'talk' }).catch(() => {}); clear(caps); lines.clear(); } } })),
    caps,
    h('div', { class: 'wp-row' }, input),
    h('p', { class: 'wp-muted', tx: 'wiring.talk.hint' }));
  paintMic();
  const offL = onLocale(paintMic);
  ctx.onDispose?.(() => { stopVoice(); ctl.dispose(); offL(); });
}

definePanel({ id: 'talk', titleKey: 'wiring.talk.title', icon: 'voice', size: [520, 620], min: [320, 420], build });

/** Opens Just talk. */
export const open = () => openPanel('talk');

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [{ group: t('wiring.group'), label: t('wiring.talk.title'), icon: 'voice', chat: true, run: open }]);
  window.hivedeskChat?.addFeatures?.({ talk: () => open() });
  window.hivedeskTalk = { open };
}
