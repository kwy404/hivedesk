// Documentos: one window for the document, spreadsheet and slide editors (ui/docs/doc.js, sheet.js, slides.js).
// The start page makes a new file (blank or from the templates gallery shared by the three editors), opens a file
// from the computer (DOCX, XLSX, PPTX, OpenDocument, CSV, Markdown, HTML, text) and lists "My documents". The
// editors save on their own as you work (docs.save) and download in Office formats, OpenDocument, PDF, CSV,
// Markdown and HTML (docs.export). Files the chat made get an "Edit" button that opens them here. The engine
// side is src/docs/index.js. Reachable from the Dev dock, Ctrl K and the chat tools (Chat mode too).
import { h, icon, clear, ago } from '../js/dom.js';
import { t, onLocale, fmtBytes } from '../js/i18n.js';
import { ic } from '../chat/icons.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask, ensureCss } from '../js/panel.js';
import { lib } from './lib.js';
import { tb, pickFile, fileBase64, download, popMenu } from './common.js';

const KINDS = ['doc', 'sheet', 'deck'];
const GLYPH = { doc: 'doc', sheet: 'sheet', deck: 'slides' };
const OPEN_ACCEPT = '.docx,.xlsx,.pptx,.odt,.ods,.odp,.csv,.tsv,.md,.markdown,.txt,.html,.htm';
const OPENS = /\.(docx|xlsx|pptx|odt|ods|odp|csv|tsv|md|markdown|txt|html?)$/i;
const LONG = { timeout: 180000 };
const SAVE_MS = 1500;

let current = null; // the open window's handler, so a second "open" reuses it

function build(host, ctx, opts = {}) {
  host.classList.add('dc');
  const S = { view: 'home', filter: 'all', templates: null, docs: null, ed: null, id: null, kind: null, dirty: false, saving: null, title: '', lib: null, error: null, session: 0 };
  let saveTimer = 0;

  async function ready() {
    if (S.lib) return S.lib;
    try { S.lib = await lib(); } catch (err) { S.error = String(err?.message || err); }
    return S.lib;
  }

  /* ---------- home ---------- */
  async function home() {
    await flush();
    disposeEditor();
    S.view = 'home';
    ctx.setSub?.('');
    paintHome();
    const [tp, list] = await Promise.all([S.templates ? null : call('docs.templates', {}, { quiet: true }), call('docs.list', {}, { quiet: true })]);
    if (tp) S.templates = tp.templates || [];
    S.docs = list?.documents || [];
    if (S.view === 'home') paintHome();
  }

  function paintHome() {
    clear(host);
    const make = (kind, key) => h('button', { type: 'button', class: 'dc-new', on: { click: () => create({ kind }) } }, h('span', { class: 'dc-new-i' }, icon(GLYPH[kind])), h('span', { tx: key }));
    host.append(
      h('div', { class: 'dc-home' },
        h('section', { class: 'dc-sec' },
          h('h3', { tx: 'docs.home.new' }),
          h('div', { class: 'dc-news' }, make('doc', 'docs.new.doc'), make('sheet', 'docs.new.sheet'), make('deck', 'docs.new.deck'),
            h('button', { type: 'button', class: 'dc-new', on: { click: openFromDisk } }, h('span', { class: 'dc-new-i' }, icon('upload')), h('span', { tx: 'docs.home.open' })))),
        templatesSection(),
        docsSection()));
  }

  function templatesSection() {
    const sec = h('section', { class: 'dc-sec' });
    const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
    for (const f of ['all', ...KINDS]) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.filter === f), tx: `docs.filter.${f}`, on: { click: () => { S.filter = f; paintHome(); } } }));
    sec.append(h('div', { class: 'dc-sec-h' }, h('h3', { tx: 'docs.home.templates' }), tabs));
    const grid = h('div', { class: 'dc-tpls' });
    const list = (S.templates || []).filter((x) => S.filter === 'all' || x.kind === S.filter);
    if (!S.templates) grid.append(h('div', { class: 'wp-empty', role: 'status', tx: 'docs.loading' }));
    for (const x of list) {
      const th = typeof x.theme === 'object' ? x.theme : null;
      const sw = th ? [th.colors.primary, th.colors.accent, th.colors.surface] : null;
      grid.append(h('button', { type: 'button', class: 'dc-tpl', on: { click: () => create({ template: x.id, kind: x.kind }) } },
        h('span', { class: `dc-tpl-p dc-tpl-${x.kind}` }, icon(GLYPH[x.kind]), sw ? h('span', { class: 'dc-sw' }, sw.map((c) => h('i', { style: `background:${c}` }))) : null),
        h('span', { class: 'dc-tpl-n', text: tplName(x) }),
        h('span', { class: 'wp-muted', tx: `docs.kind.${x.kind}` })));
    }
    sec.append(grid);
    return sec;
  }

  function docsSection() {
    const sec = h('section', { class: 'dc-sec' }, h('h3', { tx: 'docs.home.mine' }));
    if (!S.docs) { sec.append(h('div', { class: 'wp-empty', role: 'status', tx: 'docs.loading' })); return sec; }
    if (!S.docs.length) { sec.append(h('div', { class: 'wp-empty', tx: 'docs.home.none' })); return sec; }
    for (const d of S.docs) {
      sec.append(h('div', { class: 'wp-item dc-doc' }, icon(GLYPH[d.kind] || 'doc'),
        h('button', { type: 'button', class: 'dc-doc-o wp-grow', on: { click: () => openSaved(d.id) } }, h('b', { text: d.title || t('docs.untitled') }), h('span', { class: 'wp-muted', text: `${t(`docs.kind.${d.kind}`)} · ${ago(d.updated)}` })),
        h('button', { type: 'button', class: 'ibtn', ta: 'docs.remove', title: t('docs.remove'), on: { click: async () => {
          if (!(await ask({ title: t('docs.remove'), text: t('docs.removeAsk', { title: d.title || t('docs.untitled') }), yes: t('docs.remove') }))) return;
          if (await call('docs.remove', { id: d.id })) { S.docs = S.docs.filter((x) => x.id !== d.id); paintHome(); }
        } } }, icon('trash'))));
    }
    return sec;
  }

  const tplName = (x) => {
    const key = `docs.tpl.${x.id}`;
    const s = t(key);
    return s === key ? x.name : s;
  };

  /* ---------- opening ---------- */
  async function create(o) {
    await flush();
    const r = await call('docs.new', { kind: o.kind, template: o.template, title: o.title || '' });
    if (r?.model) edit(r.model, null);
  }

  async function openFromDisk() {
    const f = await pickFile(OPEN_ACCEPT);
    if (!f) return;
    await openBytes(f.name, await fileBase64(f));
  }

  async function openBytes(name, bytes) {
    await busy();
    const r = await call('docs.import', { name, bytes }, LONG);
    if (r?.model) edit(r.model, null); else if (S.view === 'busy') home();
  }

  async function openSaved(id) {
    await busy();
    const r = await call('docs.open', { id });
    if (r?.model) edit(r.model, r.id); else home();
  }

  async function openChatFile(o) {
    await busy();
    const r = await call('docs.import', o.fileId || o.url ? { fileId: o.fileId, url: o.url } : { name: o.name, bytes: o.bytes }, LONG);
    if (r?.model) edit(r.model, null); else home();
  }

  // The open document is saved before another one takes its place (a second file opened while this window is
  // open used to lose the last edits, and a save still on its way could point the new editor at the old file).
  async function busy() {
    await flush();
    disposeEditor();
    S.view = 'busy';
    clear(host);
    host.append(h('div', { class: 'wp-empty', role: 'status', tx: 'docs.opening' }));
  }

  /* ---------- editing ---------- */
  async function edit(model, id) {
    const L = await ready();
    disposeEditor();
    const session = ++S.session;
    if (!L) { clear(host); host.append(h('div', { class: 'wp-empty' }, h('p', { tx: 'docs.loadFailed' }), h('p', { class: 'wp-muted', text: S.error || '' }))); return; }
    S.view = 'edit';
    S.id = id;
    S.kind = model.kind;
    S.dirty = !id;
    S.title = model.title || '';
    clear(host);
    const title = h('input', { class: 'dc-title', value: S.title, tp: 'docs.untitled', ta: 'docs.titleLabel', on: { input: () => { S.title = title.value; touch(); }, keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); S.ed?.focus(); } } } });
    const state = h('span', { class: 'dc-state', role: 'status' });
    const body = h('div', { class: `dc-ed dc-ed-${model.kind}` });
    const formats = { doc: ['docx', 'pdf', 'odt', 'md', 'html'], sheet: ['xlsx', 'pdf', 'ods', 'csv', 'html', 'md'], deck: ['pptx', 'pdf', 'odp', 'html', 'md'] }[model.kind];
    const head = h('div', { class: 'dc-head' },
      tb('arrow', 'docs.back', () => home(), { cls: 'dc-back', keepFocus: false }),
      h('span', { class: 'dc-kind', title: t(`docs.kind.${model.kind}`) }, icon(GLYPH[model.kind])),
      title, state,
      h('button', { type: 'button', class: 'dc-btn', on: { click: () => save(true) } }, icon('save'), h('span', { tx: 'docs.save' })),
      h('button', { type: 'button', class: 'dc-btn dc-btn-p', on: { click: (e) => popMenu(e.currentTarget, formats.map((f) => ({ label: t(`docs.fmt.${f}`), glyph: 'download', run: () => exportAs(f) }))) } }, icon('download'), h('span', { tx: 'docs.download' })));
    host.append(head, body);
    S.state = state;
    paintState();
    const mount = model.kind === 'sheet' ? (await import('./sheet.js')).mountSheet : model.kind === 'deck' ? (await import('./slides.js')).mountSlides : (await import('./doc.js')).mountDoc;
    if (session !== S.session) return; // another document was opened meanwhile
    try {
      S.ed = mount(body, { model, lib: L, onChange: touch, notify: (msg) => notify({ title: msg, tone: 'info' }) });
    } catch (err) {
      console.warn('[docs] editor failed', err);
      clear(body);
      body.append(h('div', { class: 'wp-empty' }, h('p', { tx: 'docs.loadFailed' }), h('p', { class: 'wp-muted', text: String(err?.message || err) })));
      return;
    }
    ctx.setSub?.(t(`docs.kind.${model.kind}`));
    if (!id) touch();
  }

  function touch() {
    S.dirty = true;
    paintState();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(false), SAVE_MS);
  }

  function paintState() {
    if (!S.state) return;
    S.state.textContent = S.saving ? t('docs.saving') : S.dirty ? t('docs.unsaved') : t('docs.saved');
  }

  function currentModel() {
    const m = S.ed?.model();
    if (m) m.title = S.title.trim();
    return m;
  }

  async function save(loud) {
    clearTimeout(saveTimer);
    if (!S.ed || (!S.dirty && !loud)) return;
    const model = currentModel();
    if (!model) return;
    const session = S.session;
    S.saving = true;
    paintState();
    const r = await call('docs.save', { id: S.id || undefined, model }, { quiet: !loud });
    S.saving = false;
    // the answer belongs to the document that was saved: never give its id to one opened since
    if (session !== S.session) return;
    if (r?.id) { S.id = r.id; S.dirty = false; if (loud) notify({ title: t('docs.savedNote'), tone: 'ok' }); }
    paintState();
  }

  async function flush() { if (S.ed && S.dirty) await save(false); }

  async function exportAs(format) {
    const model = currentModel();
    if (!model) return;
    S.state.textContent = t('docs.exporting');
    const f = await call('docs.export', { model, format }, LONG);
    paintState();
    if (!f?.url) return;
    download(f);
    notify({ title: t('docs.exported', { name: f.name }), tone: 'ok', ...(f.notes?.includes('pdf_fallback_chars') ? { body: t('docs.pdfChars') } : {}) });
  }

  function disposeEditor() {
    clearTimeout(saveTimer);
    try { S.ed?.dispose(); } catch { /* closing anyway */ }
    S.ed = null;
    S.state = null;
  }

  /** Handles an open request (new, template, saved id, chat file, bytes). */
  function handle(o = {}) {
    if (o.fileId || o.url || o.bytes) return openChatFile(o);
    if (o.id) return openSaved(o.id);
    if (o.kind || o.template) return create(o);
    if (S.view !== 'edit') return home();
    return null;
  }

  const me = { handle };
  current = me;
  const offL = onLocale(() => { if (S.view === 'home') paintHome(); });
  ctx.onDispose?.(() => { offL(); flush(); disposeEditor(); if (current === me) current = null; });
  ready();
  if (opts.fileId || opts.url || opts.bytes || opts.id || opts.kind || opts.template) handle(opts); else home();
}

definePanel({ id: 'docs', titleKey: 'docs.title', icon: 'doc', size: [1120, 740], min: [340, 420], css: '/docs/docs.css', build });

/**
 * Opens Documentos: { kind: 'doc'|'sheet'|'deck', template?, id?, fileId?, url?, name?, bytes? } or nothing for the
 * start page.
 */
export function open(o = {}) {
  const live = current;
  const r = openPanel('docs', o);
  if (live && live === current && Object.keys(o).length) live.handle(o);
  return r;
}

/** A chat file chip with "Edit" next to the download, for the files the editors open. */
export function fileCard(f, next) {
  const base = next ? next(f) : plainChip(f);
  if (!OPENS.test(String(f?.name || ''))) return base;
  const edit = h('button', { type: 'button', class: 'cx-file-edit', title: t('docs.editFile'), on: { click: (e) => { e.preventDefault(); e.stopPropagation(); editChatFile(f); } } }, ic('edit'), h('span', { tx: 'docs.edit' }));
  return h('span', { class: 'cx-file-wrap' }, base, edit);
}

function plainChip(f) {
  return h('a', { class: 'cx-file', href: f.url || (f.blob ? URL.createObjectURL(f.blob) : '#'), download: f.name }, ic('file'), h('span', { class: 'cx-file-n', text: f.name }), f.bytes ? h('span', { class: 'cx-file-s', text: fmtBytes(f.bytes) }) : null, ic('download'));
}

async function editChatFile(f) {
  const id = /[?&]id=([a-z0-9]+)/.exec(String(f.url || ''))?.[1];
  if (id && /\/api\/files\/file/.test(f.url)) { open({ fileId: id }); return; }
  let blob = f.blob;
  if (!blob && f.url) { try { blob = await (await fetch(f.url)).blob(); } catch { blob = null; } }
  if (!blob) { notify({ title: t('docs.cantOpen'), tone: 'warn' }); return; }
  open({ name: f.name, bytes: await fileBase64(blob) });
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  ensureCss('/docs/chip.css');
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('docs.title');
    return [
      { group, label: t('docs.pal.open'), icon: 'doc', chat: true, run: () => open() },
      { group, label: t('docs.new.doc'), icon: 'doc', chat: true, run: () => open({ kind: 'doc' }) },
      { group, label: t('docs.new.sheet'), icon: 'sheet', chat: true, run: () => open({ kind: 'sheet' }) },
      { group, label: t('docs.new.deck'), icon: 'slides', chat: true, run: () => open({ kind: 'deck' }) },
      { group, label: t('docs.pal.abnt'), icon: 'cap', chat: true, run: () => open({ template: 'abnt' }) },
    ];
  });
  // The chat's own file chip stays; an earlier fileCard (another feature) is kept under ours.
  const prev = window.hivedeskChat?.features?.fileCard;
  window.hivedeskChat?.addFeatures?.({ docs: () => open(), fileCard: (f) => fileCard(f, prev) });
  window.hivedeskDocs = { open, fileCard };
}

