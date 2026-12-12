// A large panel over the chat for views that are windows on the desk (mission control, MCP servers and the
// store): Chat mode has no desk, so the same view opens here. Escape or the close button closes it; focus
// returns to where it was.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';

const open = new Map();

/**
 * @param {{ id: string, titleKey: string, build: (host: HTMLElement, ctx: { setSub: (s: string) => void, onDispose: (fn: Function) => void, close: () => void }) => void }} o
 * @returns {{ close: () => void, el: HTMLElement }}
 */
export function openSheet(o) {
  if (open.has(o.id)) { const s = open.get(o.id); s.el.querySelector('.mxs-b')?.focus(); return s; }
  ensureCss('/matrix/sheet.css');
  const returnTo = document.activeElement;
  const disposers = [];
  const sub = h('span', { class: 'mxs-sub' });
  const titleId = `mxs-${o.id}`;
  const body = h('div', { class: 'mxs-b', tabindex: '-1' });
  const scrim = h('div', { class: 'mxs-scrim', on: { pointerdown: () => close() } });
  const el = h('section', { class: 'mxs', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('header', { class: 'mxs-h' },
      h('h2', { id: titleId, class: 'mxs-t', tx: o.titleKey }), sub, h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'ibtn', ta: 'dialog.close', title: t('dialog.close'), on: { click: () => close() } }, icon('x'))),
    body);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.hd-dlg.on')) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);
  document.body.append(scrim, el);
  requestAnimationFrame(() => { scrim.classList.add('on'); el.classList.add('on'); });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    open.delete(o.id);
    document.removeEventListener('keydown', onKey);
    for (const fn of disposers) { try { fn(); } catch { /* closing anyway */ } }
    scrim.remove();
    el.remove();
    try { returnTo?.focus?.(); } catch { /* gone */ }
  }
  const api = { el, close };
  open.set(o.id, api);
  o.build(body, { setSub: (s) => { sub.textContent = s || ''; }, onDispose: (fn) => disposers.push(fn), close });
  body.focus();
  return api;
}

/** Whether the app shows the chat now (no desk to put a window on). */
export const inChat = () => (window.hivedeskChat?.mode?.() || document.documentElement.dataset.appMode) === 'chat';

/** Adds a style sheet once. */
export function ensureCss(href) {
  if (!document.querySelector(`link[href="${href}"]`)) document.head.append(h('link', { rel: 'stylesheet', href }));
}
