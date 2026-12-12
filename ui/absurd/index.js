// The nine big helpers in the app: each panel opens from the chat tools, Ctrl K (Chat mode too) and the dock button
// (one window that lists them all). Site to app is for Dev mode only.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ensureCss, definePanel, openPanel } from '../js/panel.js';

const load = {
  overnight: () => import('./overnight.js'),
  teach: () => import('./teach.js'),
  phone: () => import('./phone.js'),
  exam: () => import('./exam.js'),
  notebook: () => import('./notebook.js'),
  debate: () => import('./debate.js'),
  game: () => import('./game.js'),
  siteapp: () => import('./siteapp.js'),
  nightly: () => import('./nightly.js')
};
const ICONS = { overnight: 'clock', teach: 'eye', phone: 'phone', exam: 'cap', notebook: 'notes', debate: 'people', game: 'play', siteapp: 'cube', nightly: 'chart' };
const KEYS = { overnight: 'on', teach: 'tw', phone: 'ph', exam: 'ex', notebook: 'nb', debate: 'db', game: 'gm', siteapp: 'sa', nightly: 'nt' };
const CHAT = { overnight: 'abOvernight', teach: 'abTeach', phone: 'abPhone', exam: 'abExam', notebook: 'abNotebook', debate: 'abDebate', game: 'abGame', siteapp: 'abSiteApp', nightly: 'abNightly' };
export const FEATURES = Object.keys(load);
const title = (id) => `ab.${KEYS[id]}.title`;

/** Opens one panel: 'overnight', 'teach', 'phone', 'exam', 'notebook', 'debate', 'game', 'siteapp' or 'nightly'. */
export async function openAbsurd(id) {
  const m = await (load[id] || load.overnight)();
  return m.open();
}

export function install() {
  ensureCss('/absurd/absurd.css');
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const s = String(q).toLowerCase();
    const all = FEATURES.map((id) => ({ group: t('ab.group'), label: t(title(id)), icon: ICONS[id], chat: id !== 'siteapp', run: () => openAbsurd(id) }));
    return s ? all.filter((c) => c.label.toLowerCase().includes(s) || t('ab.group').toLowerCase().includes(s)) : all;
  });
  globalThis.hivedeskChat?.addFeatures?.(Object.fromEntries(FEATURES.map((id) => [CHAT[id], () => openAbsurd(id)])));
  globalThis.hivedeskAbsurd = { open: openAbsurd, features: FEATURES };
}

/* ---------- the hub: the nine in one window (the dock button) ---------- */
definePanel({
  id: 'ab-hub', titleKey: 'ab.group', icon: 'star', size: [560, 640], css: '/absurd/absurd.css',
  build(host) {
    host.append(h('div', { class: 'wp ab' }, h('p', { class: 'ab-lead', tx: 'ab.hub.intro' }),
      h('div', { class: 'wp-list' }, FEATURES.map((id) => h('button', { type: 'button', class: 'wp-item ab-hub-item', on: { click: () => openAbsurd(id) } },
        icon(ICONS[id]), h('div', { class: 'wp-grow' }, h('b', { tx: title(id) }), h('span', { class: 'wp-muted', tx: `ab.${KEYS[id]}.d` })))))));
  }
});
export const openHub = () => openPanel('ab-hub');
export const open = openHub;
