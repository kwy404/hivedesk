// The nine big helpers in the app: each panel opens from the chat tools, Ctrl K (Chat mode too) and the dock button
// (one window that lists them all). Site to app is for Dev mode only.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ensureCss, definePanel, openPanel } from '../js/panel.js';
import * as net from '../js/net.js';
import { isNotebookRequest, notesAnswer } from './notebook-intent.js';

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
  globalThis.hivedeskChat?.addFeatures?.({ route: notebookRoute });
  globalThis.hivedeskAbsurd = { open: openAbsurd, features: FEATURES };
}

/**
 * A photo of a notebook page sent with "passa a limpo" (or the like): the page is read on this computer into
 * notes (headings, LaTeX math, drawings kept), answered in the chat with the summary first, and opened in the
 * Notebook window with the flashcards (one click sends them to Study).
 */
async function notebookRoute({ text, images = [], chat }) {
  if (!images.length || !isNotebookRequest(text)) return false;
  await chat.addUser(text, { attachments: images.map((a) => ({ name: a.name })) });
  await chat.addAssistant({ content: t('media14.nb.working') });
  try {
    const lang = document.documentElement.lang || 'en';
    const r = await net.command('notebook.make', { image: images[0].dataUrl, name: images[0].name, lang }, { timeout: 600000 });
    if (r?.refused) { await chat.addAssistant({ content: r.key && t(r.key) !== r.key ? t(r.key) : r.message || t('media14.nb.failed') }); return true; }
    await chat.addAssistant({ content: `${notesAnswer(r.notebook, r.markdown)}\n\n${t('media14.nb.done', { cards: r.notebook?.cards?.length || 0 })}` });
    const m = await load.notebook();
    m.open({ id: r.id });
  } catch (err) {
    await chat.addAssistant({ content: `${t('media14.nb.failed')} ${err?.message || ''}`.trim() });
  }
  return true;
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
