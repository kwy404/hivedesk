// Favo, the simulated bank app of the Chirp world (fictional money F$, honey amber brand, never a real bank):
// home, card, Pix, savings, loans, score, brokerage, marketplace, companies, work and the economy dashboard.
// Reachable from the Chirp UI as a tab (globalThis.hivedeskChirp.registerTab('favo', render, meta)) and from
// Ctrl K as a full window panel. render(host) mounts the app into any element.
import { h, icon, clear, debounce } from '../../js/dom.js';
import { t, onLocale } from '../../js/i18n.js';
import { onMoney } from './kit.js';
import { homeView, statementView, cardView, loansView, scoreView, noteText } from './bank.js';
import { investView, portfolioView, leaderboardView } from './invest.js';
import { marketView } from './market.js';
import { companiesView, companyView } from './company.js';
import { workView } from './work.js';
import { dashView } from './dash.js';
import { pixView, installDmHooks } from './pix.js';
import { debtView } from './debt.js';

const NAV = [
  { id: 'home', icon: 'hive', key: 'favo.nav.home' },
  { id: 'invest', icon: 'chart', key: 'favo.nav.invest' },
  { id: 'market', icon: 'tag', key: 'favo.nav.market' },
  { id: 'companies', icon: 'office', key: 'favo.nav.companies' },
  { id: 'work', icon: 'hire', key: 'favo.nav.work' },
  { id: 'dash', icon: 'compass', key: 'favo.nav.dash' }
];
const PARENT = { statement: 'home', card: 'home', loans: 'home', score: 'home', pix: 'home', debt: 'home', portfolio: 'invest', leaderboard: 'invest', company: 'companies' };
const VIEWS = { pix: pixView, debt: debtView, home: homeView, statement: statementView, card: cardView, loans: loansView, score: scoreView, invest: investView, portfolio: portfolioView, leaderboard: leaderboardView, market: marketView, companies: companiesView, company: companyView, work: workView, dash: dashView };

/** The Favo mark: a rounded hexagon cell with an F, drawn in the brand amber. */
export function favoMark(size = 28) {
  return h('svg', { class: 'fv-mark', attrs: { viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': 'true' } },
    h('svg:path', { attrs: { d: 'M16 2.5l11.7 6.75v13.5L16 29.5 4.3 22.75V9.25z', class: 'fv-mark-cell' } }),
    h('svg:path', { attrs: { d: 'M12.5 22V10.5h8M12.5 16h6', class: 'fv-mark-f' } }));
}

/**
 * Mounts Favo into an element. Returns { go, dispose }.
 * @param {HTMLElement} host
 * @param {{ start?: string, onClose?: () => void }} [o]
 */
export function render(host, o = {}) {
  let view = o.start && VIEWS[o.start] ? o.start : 'home';
  let arg = null;
  const nav = h('nav', { class: 'fv-nav', 'aria-label': t('favo.title') });
  const main = h('div', { class: 'fv-main', role: 'region', 'aria-live': 'polite' });
  const back = h('button', { type: 'button', class: 'btn btn-sm btn-quiet fv-back', ta: 'favo.back', hidden: true, on: { click: () => go(PARENT[view] || 'home') } }, icon('chevronL'));
  const app = h('div', { class: 'fv-app' },
    h('header', { class: 'fv-top' }, back, favoMark(), h('b', { class: 'fv-brand', tx: 'favo.brand' }), h('span', { class: 'fv-badge-sim', tx: 'favo.simBadge' }),
      o.onClose ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet fv-close', ta: 'favo.close', on: { click: o.onClose } }, icon('x')) : null),
    nav, main);
  const drawNav = () => {
    const top = PARENT[view] || view;
    clear(nav).append(...NAV.map((n) => h('button', { type: 'button', class: ['fv-tab', n.id === top ? 'is-on' : ''], 'aria-current': n.id === top ? 'page' : null, on: { click: () => go(n.id) } }, icon(n.icon), h('span', { tx: n.key }))));
    back.hidden = !PARENT[view];
  };
  function go(next, a = null) {
    view = VIEWS[next] ? next : 'home';
    arg = a;
    drawNav();
    main.scrollTop = 0;
    return VIEWS[view](main, go, arg);
  }
  const refresh = debounce(() => { if (['home', 'statement', 'card', 'dash'].includes(view) && !document.querySelector('.fv-sheet-back')) go(view, arg); }, 2500);
  // the Chirp window may replace this view without telling us: a detached Favo stops listening on its next event
  const offMoney = onMoney((type, d) => { if (!app.isConnected) { offMoney(); offLocale(); return; } if (type === 'chirp.notify' || d?.who === 'me' || d?.entry) refresh(); });
  const offLocale = onLocale(() => go(view, arg));
  clear(host).append(app);
  go(view);
  return { go, dispose: () => { offMoney(); offLocale(); app.remove(); } };
}

/** Favo as a full window panel (Ctrl K, or when the Chirp UI has no tab bar). */
export function openPanel(start = 'home') {
  document.querySelector('.fv-overlay')?.remove();
  const host = h('div', { class: 'fv-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('favo.title') });
  let r = null;
  const close = () => { document.removeEventListener('keydown', onKey); r?.dispose(); host.remove(); };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.fv-sheet-back')) close(); };
  document.addEventListener('keydown', onKey);
  document.body.append(host);
  r = render(host, { start, onClose: close });
  return { close, go: r.go };
}

let installed = false;
/** Mounts Favo for the Chirp window, disposing it when the person leaves the section. */
const mount = (host, api) => {
  const r = render(host, api || {});
  try { api?.onLeave?.(() => r.dispose()); } catch { /* older window */ }
  return () => r.dispose();
};
const META = { icon: 'hive', labelKey: 'favo.title', render: mount, open: openPanel };
/** Registers Favo in the Chirp window: a side menu section when it has them, else a tab (or queued until it loads). */
export function registerChirp(c = globalThis.hivedeskChirp) {
  if (c?.registerSection) { c.registerSection('favo', META); return true; }
  if (c?.registerTab) { c.registerTab('favo', mount, META); return true; }
  const g = (globalThis.hivedeskChirp ||= {});
  (g.pendingSections ||= {}).favo = META;
  return false;
}

/** Toasts for Favo notifications (limit offers, late invoices, hires, payslips), with a button to open Favo. */
let toastOff = null;
function watchNotes() {
  if (toastOff) return;
  toastOff = onMoney((type, n) => {
    if (type !== 'chirp.notify' || !n?.key) return;
    import('../../js/notify.js').then(({ notify }) => notify({ title: t('favo.title'), body: noteText(n), tone: /late|blocked|collections|bankrupt|scammed|strike|lowCash|dismissed/.test(n.key) ? 'warn' : 'info', key: `favo-${n.key}`, actions: [{ label: t('favo.open'), primary: true, run: () => openPanel('home') }] })).catch(() => {});
  });
}

/** Wires Favo into the app: the Chirp tab, Ctrl K entries and the text of Favo notifications. */
export function install() {
  if (installed) return;
  installed = true;
  globalThis.hivedeskFavo = { render, open: openPanel, noteText, registerChirp };
  installDmHooks();
  watchNotes();
  if (!registerChirp()) {
    // The Chirp window may load after this module: register for real once it is there.
    let n = 0;
    const timer = setInterval(() => { const c = globalThis.hivedeskChirp; if (((c?.registerSection || c?.registerTab) && registerChirp()) || ++n > 120) clearInterval(timer); }, 1000);
  }
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const all = [
      { group: t('favo.title'), label: t('favo.title'), icon: 'hive', run: () => openPanel('home') },
      { group: t('favo.title'), label: t('favo.nav.invest'), icon: 'chart', run: () => openPanel('invest') },
      { group: t('favo.title'), label: t('favo.nav.market'), icon: 'tag', run: () => openPanel('market') },
      { group: t('favo.title'), label: t('favo.nav.companies'), icon: 'office', run: () => openPanel('companies') },
      { group: t('favo.title'), label: t('favo.nav.work'), icon: 'hire', run: () => openPanel('work') }
    ];
    const s = String(q).toLowerCase();
    return s ? all.filter((c) => c.label.toLowerCase().includes(s) || c.group.toLowerCase().includes(s)) : all;
  });
  if (!document.querySelector('link[data-favo-css]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('./favo.css', import.meta.url).href, dataset: { favoCss: '1' } }));
}

export default install;
if (typeof window !== 'undefined' && !globalThis.__favoNoAuto) install();
