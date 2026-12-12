// Notebook photo to digital notes: a photo of a handwritten page becomes notes with headings, math written as LaTeX,
// drawings kept as pictures, a summary and flashcards (sent to Study with one click). Read on this computer by the
// local vision model; nothing is uploaded. src/absurd/notebook.js
import { h, icon, clear, append, mdNode } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, errorView, refusedView, honest, onLive, back, when, fileUrl, lang, langPicker, pictureData } from './common.js';

const ID = 'ab-notebook';

function build(host, ctx, opts = {}) {
  const S = { view: opts.id || null, lang: lang(), phase: null };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? notes(S.view) : home());
  const status = h('p', { class: 'wp-muted', role: 'status' });
  onLive(ctx, ['notebook.progress'], (type, d) => { status.textContent = t(`ab.nb.phase.${d.phase}`); });

  async function home() {
    const list = await call('notebook.list', {}, { quiet: true });
    clear(root);
    const err = h('div');
    const fileIn = h('input', { type: 'file', hidden: true, accept: 'image/*', capture: 'environment', on: { change: async () => {
      const f = fileIn.files[0];
      if (!f) return;
      err.replaceChildren(status);
      status.textContent = t('ab.nb.phase.read');
      let image;
      try { image = await pictureData(f); } catch (e) { err.replaceChildren(errorView(e)); return; }
      makeFrom(image, f.name, err);
    } } });
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.nb.intro' }),
      h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => fileIn.click() } }, icon('camera'), h('span', { tx: 'ab.nb.photo' })), fileIn,
          langPicker(S.lang, (v) => { S.lang = v; })),
        err),
      honest('ab.nb.honest'),
      h('h3', { tx: 'ab.nb.past' }),
      list?.notebooks?.length
        ? h('div', { class: 'wp-list' }, list.notebooks.map((n) => h('div', { class: 'wp-item' },
          icon('notes'), h('div', { class: 'wp-grow' }, h('b', { text: n.title || when(n.created) }), h('span', { class: 'wp-muted', text: n.state === 'done' ? t('ab.nb.count', { cards: n.cards, diagrams: n.diagrams }) : t(`ab.state.${n.state}`) })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.open', on: { click: () => { S.view = n.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('notebook.remove', { id: n.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.nb.none' })]);
  }

  /** Reads a page photo (a data URL) into notes and shows them. */
  async function makeFrom(image, name, err) {
    err.replaceChildren(status);
    status.textContent = t('ab.nb.phase.read');
    const r = await tryCall('notebook.make', { image, name, lang: S.lang }, 600000);
    if (!r.ok) { err.replaceChildren(errorView(r.err, { onDone: paint })); return; }
    const no = refusedView(r.data);
    if (no) { err.replaceChildren(no); return; }
    S.view = r.data.id;
    paint();
  }

  async function notes(id) {
    const r = await call('notebook.get', { id }, { quiet: true });
    const n = r?.notebook;
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: n?.title || '' })));
    if (!n) { root.append(h('p', { class: 'wp-empty', tx: 'ab.gone' })); return; }
    if (n.state !== 'done') { root.append(h('p', { class: 'wp-err', text: n.error || t(`ab.state.${n.state}`) })); return; }
    const out = h('div');
    const md = (r.markdown || '').replace(/!\[[^\]]*\]\(diagram-\d+\.png\)/g, '');
    append(root, [
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const x = await tryCall('notebook.cards', { id }); out.replaceChildren(x.ok ? h('p', { class: 'wp-muted', role: 'status', tx: 'ab.nb.sent' }) : errorView(x.err)); } } }, icon('cap'), h('span', { tx: 'ab.nb.toStudy' })),
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const x = await tryCall('notebook.export', { id, format: 'docx' }, 120000); out.replaceChildren(x.ok ? h('p', { class: 'wp-muted', role: 'status', text: t('ab.nb.saved', { name: x.data?.name || x.data?.file || '' }) }) : errorView(x.err)); } } }, icon('doc'), h('span', { tx: 'ab.nb.export' })),
        h('a', { class: 'btn btn-sm', href: fileUrl('notebook', id, 'notes.md', true), download: 'notes.md' }, icon('download'), h('span', { tx: 'ab.download' }))),
      out,
      mdNode(md, 'wp-md'),
      n.diagrams?.length ? h('h3', { tx: 'ab.nb.diagrams' }) : null,
      n.diagrams?.length ? h('div', { class: 'ab-cards' }, n.diagrams.map((f) => h('img', { class: 'ab-shot', src: fileUrl('notebook', id, f), alt: t('ab.nb.diagram') }))) : null,
      n.cards?.length ? h('h3', { tx: 'ab.nb.cards' }) : null,
      n.cards?.length ? h('div', { class: 'ab-cards' }, n.cards.map((c) => h('div', { class: 'ab-card' }, h('b', { text: c.front }), h('span', { text: c.back })))) : null]);
  }
  // a photo handed over by the chat (an attached page): read it right away
  if (opts.image && !S.view) {
    home().then(() => { const err = h('div'); root.append(err); makeFrom(opts.image, opts.name || 'page.png', err); });
    return;
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.nb.title', icon: 'notes', size: [660, 700], css: '/absurd/absurd.css', build });
export const open = (opts = {}) => openPanel(ID, opts);
