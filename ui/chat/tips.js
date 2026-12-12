// First-run tips of the chat: a quiet card under the suggestions of a new chat with three short tips (the
// command palette, files and voice, the effort and model chips). "Got it" hides them for good; the close
// button hides them for this session only. Plain DOM, shared by the desktop and the phone.
import { h } from '../js/dom.js';
import { t, fmtKeys } from '../js/i18n.js';
import { ic } from './icons.js';

export const TIPS_KEY = 'hivedesk.chat.tips';
let hiddenThisSession = false;

/** True while the tips still show (not dismissed for good, not closed in this session). */
export function tipsWanted(storage = globalThis.localStorage) {
  if (hiddenThisSession) return false;
  try { return storage?.getItem(TIPS_KEY) !== 'done'; } catch { return true; }
}

/** The tip keys for a layout: the phone has no keyboard shortcut. */
export function tipKeys(mode = 'desktop') {
  return mode === 'mobile' ? ['side', 'attach', 'effort'] : ['palette', 'attach', 'effort'];
}

/**
 * The tips card, or null when dismissed.
 * @param {{ mode?: string, storage?: Storage }} [o]
 */
export function tipsCard(o = {}) {
  const storage = o.storage ?? globalThis.localStorage;
  if (!tipsWanted(storage)) return null;
  const card = h('section', { class: 'cx-tips', 'aria-labelledby': 'cx-tips-h' });
  const hide = (forGood) => {
    if (forGood) { try { storage?.setItem(TIPS_KEY, 'done'); } catch { /* private mode */ } } else hiddenThisSession = true;
    card.remove();
  };
  const keys = fmtKeys('Ctrl K').join(' ');
  card.append(
    h('div', { class: 'cx-tips-top' },
      h('h3', { class: 'cx-tips-h', id: 'cx-tips-h', tx: 'cx.tips.title' }),
      h('button', { type: 'button', class: 'cx-ib cx-tips-x', ta: 'cx.tips.close', on: { click: () => hide(false) } }, ic('x'))),
    h('ul', { class: 'cx-tips-l' }, tipKeys(o.mode).map((k) => h('li', { class: 'cx-tip' }, ic(k === 'palette' ? 'search' : k === 'attach' ? 'clip' : k === 'side' ? 'side' : 'gauge'), h('span', { text: t(`cx.tips.${k}`, { keys }) })))),
    h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-tips-ok', tx: 'cx.tips.ok', on: { click: () => hide(true) } }));
  return card;
}

/** For tests: forget the session close. */
export function resetTipsSession() { hiddenThisSession = false; }
