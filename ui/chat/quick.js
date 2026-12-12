// Quick ask anywhere: a small floating box over whatever is open (Ctrl Alt Space, or the global hotkey of the
// desktop app), and a small bar over any text the person selects with Explain, Translate, Summarize and Rewrite.
// The answer streams in the box; "Continue in chat" takes it into a conversation. Nothing is saved otherwise.
import { h } from '../js/dom.js';
import { t, locale, fmtKeys } from '../js/i18n.js';
import { renderMarkdown } from './markdown.js';
import { ic } from './icons.js';

export const QUICK_ACTIONS = ['explain', 'translate', 'summarize', 'rewrite'];

/** The question a quick action makes of a text. */
export function quickPrompt(action, text, lang = 'en') {
  const s = String(text || '').trim();
  const ask = {
    explain: 'Explain this in simple words, briefly:',
    translate: `Translate this into the language of the locale "${lang}" (or into English if it already is in that language). Answer with the translation only:`,
    summarize: 'Summarize this in a few short bullet points:',
    rewrite: 'Rewrite this to be clearer and well written, keeping its meaning and language. Answer with the new text only:'
  }[action];
  return ask ? `${ask}\n\n${s}` : s;
}

/** Whether a key event is the quick ask shortcut (Ctrl Alt Space, Cmd Option Space on a Mac). */
export const isQuickKey = (e) => (e.ctrlKey || e.metaKey) && e.altKey && (e.code === 'Space' || e.key === ' ');

/**
 * @param {{ backend: any, toChat: (text: string) => void, host?: HTMLElement }} o
 */
export function createQuickAsk(o) {
  let ctrl = null;
  let text = '';
  const input = h('textarea', { class: 'cx-qa-in', rows: 2, tp: 'cx.qa.ph', 'aria-label': t('cx.qa.ph') });
  const out = h('div', { class: 'cx-qa-out', 'aria-live': 'polite' });
  const acts = h('div', { class: 'cx-qa-acts' }, QUICK_ACTIONS.map((a) => h('button', { type: 'button', class: 'cx-chip-b', dataset: { qa: a }, tx: `cx.qa.${a}`, on: { click: () => run(a) } })));
  const goChat = h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-btn-q', hidden: true, on: { click: () => { const q = input.value.trim(); close(); o.toChat(q ? `${q}\n\n${text}` : text); } } }, ic('send'), h('span', { tx: 'cx.qa.toChat' }));
  const box = h('div', { class: 'cx cx-qa', role: 'dialog', 'aria-label': t('cx.qa.title'), hidden: true },
    h('div', { class: 'cx-qa-h' }, ic('spark'), h('strong', { tx: 'cx.qa.title' }), h('span', { class: 'cx-grow' }), h('kbd', { text: fmtKeys('Ctrl Alt Space').join(' ') }),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.cv.close', on: { click: () => close() } }, ic('x'))),
    input, acts, out, h('div', { class: 'cx-qa-foot' }, goChat));
  (o.host || document.body).append(box);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(null); }
    if (e.key === 'Escape') close();
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  // the small bar over selected text
  const bar = h('div', { class: 'cx cx-qa-bar', hidden: true, role: 'toolbar', 'aria-label': t('cx.qa.title') },
    QUICK_ACTIONS.map((a) => h('button', { type: 'button', class: 'cx-qa-bar-b', dataset: { qa: a }, tx: `cx.qa.${a}`, on: { mousedown: (e) => e.preventDefault(), click: () => { const s = selected(); bar.hidden = true; open(s); run(a); } } })));
  (o.host || document.body).append(bar);
  const selected = () => String(globalThis.getSelection?.()?.toString() || '').trim();
  const onUp = (e) => {
    if (box.contains(e.target) || bar.contains(e.target)) return;
    setTimeout(() => {
      const s = selected();
      const node = globalThis.getSelection?.()?.anchorNode;
      const inField = node && (node.nodeType === 1 ? node : node.parentElement)?.closest?.('input, textarea, [contenteditable="true"]');
      if (s.length < 3 || inField) { bar.hidden = true; return; }
      const r = globalThis.getSelection().getRangeAt(0).getBoundingClientRect();
      bar.hidden = false;
      bar.style.left = `${Math.max(8, Math.min(window.innerWidth - bar.offsetWidth - 8, r.left + r.width / 2 - bar.offsetWidth / 2))}px`;
      bar.style.top = `${Math.max(8, r.top - bar.offsetHeight - 8)}px`;
    }, 0);
  };
  const onDown = (e) => { if (!bar.contains(e.target)) bar.hidden = true; };
  document.addEventListener('mouseup', onUp);
  document.addEventListener('mousedown', onDown);

  function open(withText = '') {
    text = String(withText || selected() || '').slice(0, 20000);
    box.hidden = false;
    out.replaceChildren();
    goChat.hidden = true;
    input.value = '';
    input.placeholder = text ? t('cx.qa.phSel', { count: text.length }) : t('cx.qa.ph');
    box.classList.toggle('cx-qa-sel', !!text);
    input.focus();
  }

  function close() { ctrl?.abort(); box.hidden = true; }

  async function run(action) {
    const q = input.value.trim();
    const prompt = action ? quickPrompt(action, text || q, locale()) : (text ? `${q}\n\n${text}` : q);
    if (!prompt.trim()) { input.focus(); return; }
    ctrl?.abort();
    ctrl = new AbortController();
    const my = ctrl;
    let acc = '';
    out.replaceChildren(h('p', { class: 'cx-help', tx: 'cx.qa.thinking' }));
    try {
      const r = await o.backend.chat({ messages: [{ role: 'user', content: prompt }], effort: 'fast', lang: locale(), signal: my.signal, onToken: (tk) => { acc += tk; if (ctrl === my) out.innerHTML = renderMarkdown(acc, { streaming: true }); } });
      if (ctrl !== my) return;
      out.innerHTML = renderMarkdown(r?.text || acc);
      text = text || q;
      goChat.hidden = false;
    } catch (err) {
      if (!my.signal.aborted) out.replaceChildren(h('p', { class: 'cx-help', text: err?.message || t('cx.err.generic') }));
    }
  }

  return { el: box, bar, open, close, run, get isOpen() { return !box.hidden; }, destroy() { document.removeEventListener('mouseup', onUp); document.removeEventListener('mousedown', onDown); box.remove(); bar.remove(); } };
}
