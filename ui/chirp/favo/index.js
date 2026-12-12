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

const NAV = [
  { id: 'home', icon: 'hive', key: 'favo.nav.home' },
  { id: 'invest', icon: 'chart', key: 'favo.nav.invest' },
  { id: 'market', icon: 'tag', key: 'favo.nav.market' },
  { id: 'companies', icon: 'office', key: 'favo.nav.companies' },
  { id: 'work', icon: 'hire', key: 'favo.nav.work' },
  { id: 'dash', icon: 'compass', key: 'favo.nav.dash' }
];
const PARENT = { statement: 'home', card: 'home', loans: 'home', score: 'home', portfolio: 'invest', leaderboard: 'invest', company: 'companies' };
const VIEWS = { home: homeView, statement: statementView, card: cardView, loans: loansView, score: scoreView, invest: investView, portfolio: portfolioView, leaderboard: leaderboardView, market: marketView, companies: companiesView, company: companyView, work: workView, dash: dashView };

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
  const offMoney = onMoney((type, d) => { if (type === 'chirp.notify' || d?.who === 'me' || d?.entry) refresh(); });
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
function registerTab() {
  const c = globalThis.hivedeskChirp;
  if (!c?.registerTab) return false;
  c.registerTab('favo', (host, ctx) => render(host, ctx || {}), { icon: 'hive', labelKey: 'favo.title', render, open: openPanel });
  return true;
}

/** Wires Favo into the app: the Chirp tab, Ctrl K entries and the text of Favo notifications. */
export function install() {
  if (installed) return;
  installed = true;
  globalThis.hivedeskFavo = { render, open: openPanel, noteText };
  if (!registerTab()) {
    // The Chirp UI may load after this module: try again when it says it is ready, and a few times after.
    globalThis.addEventListener?.('hivedesk:chirp-ready', registerTab, { once: true });
    let n = 0;
    const timer = setInterval(() => { if (registerTab() || ++n > 20) clearInterval(timer); }, 1500);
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
