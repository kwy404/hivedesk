// The in-world apps of Chirp in the window: Prive, the .hive web, Rumo and Panela, each a section of the Chirp
// side navigation (registerSection), a Ctrl K entry, toasts for their notifications, and internal links in
// chirps (hivedesk://prive/<id> and name.hive) turned into buttons that open the app inside HiveDesk. Nothing
// here opens a real URL.
import { h } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { onLive } from './kit.js';
import { renderPrive } from './prive.js';
import { renderWeb } from './web.js';
import { renderGo } from './go.js';

const APPS = {
  prive: { icon: 'star', labelKey: 'apps.prive.brand', mount: (host, a) => renderPrive(host, { target: a?.id || a?.target }) },
  hiveweb: { icon: 'globe', labelKey: 'apps.web.brand', mount: (host, a) => renderWeb(host, { target: a?.domain || a?.target }) },
  rumo: { icon: 'compass', labelKey: 'apps.rumo.brand', mount: (host, a) => renderGo(host, { mode: 'rumo', target: a?.order }) },
  panela: { icon: 'tag', labelKey: 'apps.panela.brand', mount: (host, a) => renderGo(host, { mode: 'panela', target: a?.order }) }
};

/** Opens an app section in the Chirp window (args: { id } for Prive, { domain } for the web). */
export function openApp(id, args = {}) {
  const c = globalThis.hivedeskChirp;
  if (c?.open) c.open(id, args);
}

function register(c = globalThis.hivedeskChirp) {
  if (!c?.registerSection) return false;
  for (const [id, d] of Object.entries(APPS)) {
    c.registerSection(id, { icon: d.icon, labelKey: d.labelKey, render: (host, api) => { const r = d.mount(host, api); try { api?.onLeave?.(() => r?.dispose?.()); } catch { /* older window */ } } });
  }
  return true;
}

const PRIVE_RE = /hivedesk:\/\/prive\/([a-z0-9_]{2,40})/gi;
const HIVE_RE = /\b([a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?\.hive)\b/gi;
/** Turns internal links in the text of a chirp into buttons. */
export function linkify(el) {
  if (!el || el.dataset.apLinks) return;
  el.dataset.apLinks = '1';
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/hivedesk:\/\/prive\/|\.hive\b/i.test(n.nodeValue)) nodes.push(n);
  for (const n of nodes) {
    const s = n.nodeValue;
    const parts = [];
    let last = 0;
    const all = [...s.matchAll(PRIVE_RE)].map((m) => ({ i: m.index, len: m[0].length, text: m[0], go: () => openApp('prive', { id: m[1] }) }))
      .concat([...s.matchAll(HIVE_RE)].map((m) => ({ i: m.index, len: m[0].length, text: m[0], go: () => openApp('hiveweb', { domain: m[1] }) })))
      .sort((a, b) => a.i - b.i);
    for (const m of all) {
      if (m.i < last) continue;
      if (m.i > last) parts.push(document.createTextNode(s.slice(last, m.i)));
      parts.push(h('button', { type: 'button', class: 'ap-link', text: m.text, on: { click: (e) => { e.stopPropagation(); e.preventDefault(); m.go(); } } }));
      last = m.i + m.len;
    }
    if (!parts.length) continue;
    if (last < s.length) parts.push(document.createTextNode(s.slice(last)));
    n.replaceWith(...parts);
  }
}
function watchLinks() {
  const scan = (root) => { if (root.nodeType !== 1) return; if (root.matches?.('.chp-rich, .chp-text')) linkify(root); root.querySelectorAll?.('.chp-rich, .chp-text').forEach(linkify); };
  const mo = new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) scan(n); });
  mo.observe(document.body, { childList: true, subtree: true });
  scan(document.body);
}

/** Toasts for the apps' notifications (new subscriber, tip, sale, courier coming, viral site), with an Open action. */
function watchNotes() {
  onLive((type, n) => {
    if (type !== 'chirp.notify' || n?.kind !== 'apps' || !n.key) return;
    const app = n.app === 'web' ? 'hiveweb' : n.app || 'prive';
    const args = app === 'prive' ? { id: n.target } : app === 'hiveweb' ? { domain: n.target } : { order: n.target };
    try { notify({ title: t(`apps.${app === 'hiveweb' ? 'web' : app}.brand`), body: t(n.key, n.params || {}), tone: /phished|deactivated|wrong|cold|lowRating|rude/.test(n.key) ? 'warn' : 'info', key: `apps-${n.key}`, actions: [{ label: t('apps.open'), primary: true, run: () => openApp(app, args) }] }); } catch { /* no toasts */ }
  });
}

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  if (!document.querySelector('link[data-apps-css]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('./apps.css', import.meta.url).href, dataset: { appsCss: '1' } }));
  globalThis.hivedeskApps = { open: openApp, linkify };
  if (!register()) {
    const g = (globalThis.hivedeskChirp ||= {});
    let n = 0;
    const timer = setInterval(() => { if (register(globalThis.hivedeskChirp) || ++n > 120) clearInterval(timer); }, 1000);
    void g;
  }
  watchNotes();
  try { watchLinks(); } catch { /* no DOM observer */ }
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const all = Object.entries(APPS).map(([id, d]) => ({ group: t('chirp.title'), label: t(d.labelKey), icon: d.icon, run: () => openApp(id) }));
    const s = String(q).toLowerCase();
    return s ? all.filter((c) => c.label.toLowerCase().includes(s)) : all;
  });
}

export default install;
