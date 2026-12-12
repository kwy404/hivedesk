// Terms of use and privacy in the app: the readable screen (Settings, About, Ctrl K), the acceptance kept by
// the engine (legal.state / legal.accept, src/legal/plugin.js) and, for people who chose their profile before
// the terms existed, a short bar in the chat that asks once. The first run choice (ui/chat/shell.js) shows the
// notice and records the acceptance when the person picks a profile.
import { h, clear } from '../js/dom.js';
import { t, locale, onLocale } from '../js/i18n.js';
import * as net from '../js/net.js';

export const LEGAL_VERSION = '2026-12-12';
const KEY = 'hivedesk.legal';
const SITE = 'https://kwy404.github.io/hivedesk/';
const REPO = 'https://github.com/kwy404/hivedesk/blob/main/';

/** The sections of each text, in order (keys legal.t.<id>.h / .p and legal.p.<id>.h / .p). */
export const TERMS = ['local', 'yours', 'copyright', 'blocks', 'forbidden', 'voice', 'mistakes', 'chirp', 'favo', 'markets', 'routines', 'evolve', 'captcha', 'others', 'warranty', 'changes'];
export const PRIVACY = ['local', 'downloads', 'updates', 'web', 'markets', 'location', 'routines', 'chirp', 'evolve', 'devices', 'addons', 'delete', 'contact'];

/** The site page of a text in the person's language. */
export function siteUrl(kind, loc = locale()) {
  const l = loc === 'zh-CN' ? 'zh-Hans' : loc;
  return `${SITE}${l && l !== 'en' ? `${l}/` : ''}${kind === 'privacy' ? 'privacy' : 'terms'}/`;
}

let styled = false;
export function ensureStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./legal.css', import.meta.url).href;
  document.head.append(link);
}

const savedLocal = () => { try { return localStorage.getItem(KEY) === LEGAL_VERSION; } catch { return false; } };

/** Whether the current version was accepted (the engine knows; the window keeps a copy for the first paint). */
export async function state() {
  try { return await net.command('legal.state', {}, { timeout: 8000 }); } catch { return { version: LEGAL_VERSION, accepted: savedLocal() ? { version: LEGAL_VERSION } : null, needed: !savedLocal(), offline: true }; }
}

/** Records the acceptance of the current version. */
export async function accept(via = 'settings') {
  try { localStorage.setItem(KEY, LEGAL_VERSION); } catch { /* private mode */ }
  try { return await net.command('legal.accept', { version: LEGAL_VERSION, via }, { timeout: 8000 }); } catch { return { version: LEGAL_VERSION, accepted: { version: LEGAL_VERSION, via }, needed: false, offline: true }; }
}

/** The text of one document as an element (also used by the Android app). */
export function textView(kind) {
  ensureStyles();
  const ids = kind === 'privacy' ? PRIVACY : TERMS;
  const p = kind === 'privacy' ? 'legal.p' : 'legal.t';
  return h('div', { class: 'lg-text', dataset: { kind } },
    h('p', { class: 'lg-lead', tx: kind === 'privacy' ? 'legal.privacy.lead' : 'legal.terms.lead' }),
    ids.map((id) => h('section', { class: 'lg-sec' }, h('h3', { tx: `${p}.${id}.h` }), h('p', { tx: `${p}.${id}.p` }))),
    h('p', { class: 'lg-full' },
      h('a', { href: siteUrl(kind), target: '_blank', rel: 'noopener', tx: 'legal.site' }), ' · ',
      h('a', { href: `${REPO}${kind === 'privacy' ? 'PRIVACY.md' : 'TERMS.md'}`, target: '_blank', rel: 'noopener', tx: kind === 'privacy' ? 'legal.fullPrivacy' : 'legal.fullTerms' })),
    h('p', { class: 'lg-ver', tx: 'legal.version', txArgs: { date: LEGAL_VERSION } }));
}

/**
 * The screen with both texts in tabs.
 * @param {{ tab?: 'terms'|'privacy', acceptVia?: string, onAccept?: () => void }} [o]
 *   acceptVia: shows an "I accept" button that records the acceptance
 */
export async function openLegal(o = {}) {
  ensureStyles();
  const { openDialog } = await import('../js/dialog.js');
  let tab = o.tab === 'privacy' ? 'privacy' : 'terms';
  const pane = h('div', { class: 'lg-pane', role: 'tabpanel', tabindex: '0' });
  const tabs = h('div', { class: 'lg-tabs', role: 'tablist' });
  const paint = () => {
    clear(tabs).append(...['terms', 'privacy'].map((k) => h('button', { type: 'button', role: 'tab', class: 'lg-tab', 'aria-selected': String(k === tab), tx: `legal.tab.${k}`, on: { click: () => { tab = k; paint(); } } })));
    clear(pane).append(textView(tab));
    pane.scrollTop = 0;
  };
  paint();
  const body = h('div', { class: 'lg-body' }, tabs, pane);
  let dlg = null;
  if (o.acceptVia) {
    body.append(h('div', { class: 'lg-acts' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', 'data-autofocus': '', tx: 'legal.accept', on: { click: async () => { await accept(o.acceptVia); dlg?.close(); o.onAccept?.(); } } })));
  }
  const off = onLocale(paint);
  dlg = openDialog({ titleKey: 'legal.title', body, cls: 'legal-dlg', wide: true, onClose: off });
  return dlg;
}

/** Settings section: read the texts, and when they were accepted. */
function section() {
  ensureStyles();
  const sec = h('section', { class: 'set-sec set-legal', 'aria-labelledby': 'set-legal-h' });
  const status = h('span', { class: 'small muted', role: 'status' });
  const render = () => {
    clear(sec).append(h('h3', { id: 'set-legal-h', tx: 'legal.title' }),
      h('div', { class: 'set-row' }, h('div', { class: 'grow' }, h('b', { tx: 'legal.settings.title' }), h('span', { tx: 'legal.settings.desc' }), status),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'legal.tab.terms', on: { click: () => openLegal({ tab: 'terms' }) } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'legal.tab.privacy', on: { click: () => openLegal({ tab: 'privacy' }) } })));
    state().then((s) => { status.textContent = s.accepted?.at ? t('legal.acceptedOn', { date: new Date(s.accepted.at).toLocaleDateString(locale()) }) : s.needed ? t('legal.notAccepted') : ''; });
  };
  render();
  onLocale(render);
  return sec;
}

/** The bar in the chat for people who chose a profile before the terms existed. */
async function askOnce() {
  let firstRun = true;
  try { firstRun = !localStorage.getItem('hivedesk.profile'); } catch { /* private mode */ }
  if (firstRun || savedLocal()) return;
  const s = await state();
  if (!s.needed) { try { localStorage.setItem(KEY, LEGAL_VERSION); } catch { /* private mode */ } return; }
  const host = document.querySelector('.chat-layer');
  if (!host || host.querySelector('.lg-bar')) return;
  const bar = h('div', { class: 'lg-bar', role: 'region', ta: 'legal.title' },
    h('span', { tx: 'legal.bar.text' }),
    h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'legal.bar.read', on: { click: () => openLegal({ acceptVia: 'update', onAccept: () => bar.remove() }) } }),
    h('button', { type: 'button', class: 'btn btn-xs btn-primary', tx: 'legal.accept', on: { click: async () => { await accept('update'); bar.remove(); } } }));
  host.prepend(bar);
}

/** Registers the settings section, the Ctrl K entries and the bar. Called once by main.js. */
export function install() {
  (globalThis.hivedeskSettingsSections ||= []).push(section);
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const group = t('legal.title');
    const all = [
      { group, label: t('legal.tab.terms'), icon: 'doc', chat: true, run: () => openLegal({ tab: 'terms' }) },
      { group, label: t('legal.tab.privacy'), icon: 'lock', chat: true, run: () => openLegal({ tab: 'privacy' }) }
    ];
    const s = String(q).toLowerCase();
    return s ? all.filter((c) => c.label.toLowerCase().includes(s) || group.toLowerCase().includes(s)) : all;
  });
  globalThis.hivedeskLegal = { open: openLegal, accept, state, version: LEGAL_VERSION };
  setTimeout(() => { askOnce().catch(() => {}); }, 1500);
}
