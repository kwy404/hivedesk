// The thinking effort selector next to the chat input (Auto, Fast, Balanced, Think more, Maximum), the live
// "Thinking..." line with the elapsed time and the collapsible reasoning of an answer, and the discreet speed
// line (time to the first word, words per second) of the debug view. Plain DOM, shared by the desktop chat
// and the Android web app.
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ic } from './icons.js';
import { EFFORTS, normalizeEffort, nextEffort } from './effort.js';

const KEY = 'hivedesk.chat.effort';
const DEBUG_KEY = 'hivedesk.chat.debug';

/** The effort new chats start with: the last one picked, else Auto. */
export function defaultEffort(storage = globalThis.localStorage) {
  try { return normalizeEffort(storage?.getItem(KEY)); } catch { return 'auto'; }
}

export function rememberEffort(e, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, normalizeEffort(e)); } catch { /* private mode */ }
}

export function debugOn(storage = globalThis.localStorage) {
  try { return storage?.getItem(DEBUG_KEY) === '1'; } catch { return false; }
}

export function setDebug(on, storage = globalThis.localStorage) {
  try { storage?.setItem(DEBUG_KEY, on ? '1' : '0'); } catch { /* private mode */ }
}

/** True for the shortcut that cycles the effort: Ctrl+Shift+E (Cmd+Shift+E on a Mac); Shift held backwards with Alt. */
export function isCycleKey(e) {
  return !!((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'E' || e.key === 'e' || e.code === 'KeyE'));
}

/** "12 s" or "1 min 05 s", in the UI language. */
export function elapsedText(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (s < 60) return t('effort.sec', { s });
  return t('effort.minSec', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
}

/**
 * The selector button. `popup(anchor, content)` opens a menu (the chat's own popup helper).
 * @param {{ get: () => string, set: (e: string) => void, popup: (anchor: HTMLElement, content: HTMLElement, dir?: string) => void,
 *   close: () => void, onDebug?: (on: boolean) => void }} o
 */
export function createEffortPicker(o) {
  const label = h('span', { class: 'cx-eff-l' });
  const btn = h('button', { type: 'button', class: 'cx-eff', 'aria-haspopup': 'menu', on: { click: () => open() } }, ic('gauge'), label, ic('down'));
  function paint() {
    const e = normalizeEffort(o.get());
    label.textContent = t(`effort.${e}`);
    btn.dataset.effort = e;
    btn.title = `${t('effort.title')}: ${t(`effort.${e}`)} (Ctrl+Shift+E)`;
    btn.setAttribute('aria-label', btn.title);
  }
  function open() {
    const cur = normalizeEffort(o.get());
    const box = h('div', { class: 'cx-menu cx-eff-menu', role: 'menu' },
      h('div', { class: 'cx-eff-h', tx: 'effort.title' }),
      EFFORTS.map((e) => h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(e === cur), class: `cx-eff-i${e === cur ? ' on' : ''}`, on: { click: () => { o.close(); choose(e); } } },
        h('span', { class: 'cx-eff-t' }, h('span', { tx: `effort.${e}` }), e === cur ? ic('check') : null),
        h('span', { class: 'cx-eff-d', tx: `effort.${e}.d` }))),
      h('div', { class: 'cx-eff-sep' }),
      h('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(debugOn()), class: 'cx-eff-i cx-eff-dbg', on: { click: () => { o.close(); const on = !debugOn(); setDebug(on); o.onDebug?.(on); } } },
        h('span', { class: 'cx-eff-t' }, h('span', { tx: 'effort.debug' }), debugOn() ? ic('check') : null)));
    o.popup(btn, box, 'up');
  }
  function choose(e) {
    o.set(normalizeEffort(e));
    rememberEffort(e);
    paint();
  }
  paint();
  return { el: btn, paint, cycle(dir = 1) { choose(nextEffort(o.get(), dir)); return normalizeEffort(o.get()); } };
}

/**
 * The reasoning of one answer: "Thinking... 12 s" with a stop button while it thinks, then "Thought for
 * 12 s", collapsed; open it to read the reasoning.
 * @param {{ thought?: string, thinking?: boolean, thinkStart?: number, thinkMs?: number, answeredNow?: boolean }} m
 * @param {{ onAnswerNow?: () => void, now?: () => number }} [o]
 */
export function thinkView(m, o = {}) {
  const now = o.now || Date.now;
  const time = h('span', { class: 'cx-think-time' });
  const head = h('summary', { class: 'cx-think-h' }, h('span', { class: 'cx-think-dot', 'aria-hidden': 'true' }), h('span', { class: 'cx-think-l' }), time);
  const body = h('div', { class: 'cx-think-b' });
  const stopBtn = h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-think-now', tx: 'effort.answerNow', on: { click: (e) => { e.preventDefault(); e.stopPropagation(); stopBtn.disabled = true; o.onAnswerNow?.(); } } });
  const el = h('details', { class: 'cx-think' }, head, body);
  let shownLen = -1;
  function update() {
    const live = !!m.thinking;
    el.classList.toggle('live', live);
    head.querySelector('.cx-think-l').textContent = t(live ? 'effort.thinking' : m.answeredNow ? 'effort.thoughtCut' : 'effort.thought');
    const ms = live ? now() - (m.thinkStart || now()) : m.thinkMs;
    time.textContent = ms ? elapsedText(ms) : '';
    if (live && o.onAnswerNow && !stopBtn.isConnected) head.append(stopBtn);
    if (!live && stopBtn.isConnected) stopBtn.remove();
    const text = String(m.thought || '');
    if (text.length !== shownLen) { body.textContent = text; shownLen = text.length; if (el.open && live) body.scrollTop = body.scrollHeight; }
    el.hidden = !live && !text.trim();
  }
  update();
  return { el, update };
}

/** The speed line of an answer in the debug view: "0.8 s to the first word, 21 tokens/s, 1,240 tokens reused". */
export function statsLine(s) {
  if (!s) return '';
  const parts = [];
  if (Number.isFinite(s.ttftMs)) parts.push(t('effort.stat.ttft', { s: (s.ttftMs / 1000).toFixed(s.ttftMs < 10000 ? 2 : 1) }));
  if (Number.isFinite(s.tps)) parts.push(t('effort.stat.tps', { n: s.tps }));
  if (Number.isFinite(s.promptTokens)) parts.push(t('effort.stat.prompt', { n: s.promptTokens }));
  if (Number.isFinite(s.cachedTokens) && s.cachedTokens > 0) parts.push(t('effort.stat.cached', { n: s.cachedTokens }));
  if (Number.isFinite(s.ttcCalls) && s.ttcCalls > 1) parts.push(t('effort.stat.ttc', { n: s.ttcCalls }));
  if (s.plan) parts.push(s.plan);
  if (s.model) parts.push(s.model);
  return parts.join(' · ');
}
