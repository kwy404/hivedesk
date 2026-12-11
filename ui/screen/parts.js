// Small shared pieces of the screen vision UI: the help kind picker, the question box, the frame strip,
// the streamed answer box, and the stylesheet loader.
import { append, clear, h, mdNode } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { clock } from './geometry.js';

export const MODES = ['free', 'explain_error', 'step_help', 'summarize_lesson', 'find_ui_bug'];

/** Replaces the children of `el`, skipping null and false (native replaceChildren would print them). */
export function fill(el, ...children) {
  clear(el);
  return append(el, children);
}

let cssLoaded = false;
/** Adds screen.css to the page once. */
export function ensureCss() {
  if (cssLoaded || typeof document === 'undefined') return;
  cssLoaded = true;
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('./screen.css', import.meta.url).href }));
}

/** The kind of help as a row of choices. */
export function modePicker(initial = 'free') {
  let value = MODES.includes(initial) ? initial : 'free';
  const name = `sc-mode-${Math.random().toString(36).slice(2, 7)}`;
  const el = h('fieldset', { class: 'sc-modes' },
    h('legend', { class: 'sc-muted', tx: 'screen.mode.label' }),
    MODES.map((m) => h('label', { class: ['sc-chip', m === value && 'on'] },
      h('input', { type: 'radio', name, value: m, checked: m === value, on: { change: () => { value = m; el.querySelectorAll('.sc-chip').forEach((c) => c.classList.toggle('on', c.querySelector('input').value === m)); } } }),
      h('span', { tx: `screen.mode.${m}` }))));
  return { el, get value() { return value; } };
}

export function questionBox(placeholderKey = 'screen.ask.placeholder') {
  return h('textarea', { class: 'sc-q', rows: 2, tp: placeholderKey, maxLength: 2000 });
}

/**
 * The pictures used for an answer, as a strip of thumbnails; a click asks about that one picture.
 * @param {Array<{ url: string, t?: number, id?: string }>} frames
 * @param {{ onPick?: (frame: object, index: number) => void, selected?: number }} [o]
 * @returns {HTMLElement}
 */
export function frameStrip(frames, o = {}) {
  ensureCss();
  const list = h('ol', { class: 'sc-strip-l' });
  frames.forEach((f, i) => {
    const time = f.t != null ? clock(f.t) : String(i + 1);
    const btn = h('button', { type: 'button', class: ['sc-thumb', o.selected === i && 'on'], ta: 'screen.strip.frame', txArgs: { time }, disabled: !o.onPick },
      h('img', { src: f.url, alt: '', loading: 'lazy', decoding: 'async' }),
      h('span', { class: 'sc-thumb-t', text: time }));
    if (o.onPick) btn.addEventListener('click', () => o.onPick(f, i));
    list.append(h('li', null, btn));
  });
  return h('div', { class: 'sc-strip', role: 'group', ta: 'screen.strip.label' },
    h('p', { class: 'sc-muted sc-strip-h', tx: 'screen.strip.label' }),
    list,
    o.onPick && frames.length > 1 ? h('p', { class: 'sc-muted', tx: 'screen.rec.frameHint' }) : null);
}

/**
 * A box that shows a streamed answer (used when the caller has no chat to put it in).
 * @returns {{ el: HTMLElement, token: (s: string) => void, done: (text: string) => void, fail: (msg: string) => void, stop: HTMLButtonElement }}
 */
export function answerBox() {
  let text = '';
  const body = h('div', { class: 'sc-answer-b', 'aria-live': 'polite' }, h('p', { class: 'sc-muted', tx: 'screen.answer.thinking' }));
  const stop = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'screen.answer.stop' });
  const el = h('div', { class: 'sc-answer' }, body, h('div', { class: 'sc-actions' }, stop));
  return {
    el, stop,
    token(s) { text += s; body.replaceChildren(mdNode(text)); },
    done(final) { text = final || text; body.replaceChildren(mdNode(text)); stop.remove(); },
    fail(msg) { body.replaceChildren(h('p', { class: 'sc-err', text: t('screen.answer.failed', { reason: msg }) })); stop.remove(); }
  };
}
