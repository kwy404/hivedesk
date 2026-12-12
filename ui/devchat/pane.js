// The right side of the chat first Dev mode. It adapts to what is being built (ui/devchat/logic.js paneFor):
// a website shows the live canvas (the agents' cursors over the real page) with a working preview; a phone app a
// phone frame; a game the running game; an API its endpoints with a try it panel and the logs; a script a
// terminal with its output; data the tables and a chart; a document generator the files it made. Tabs only when
// they are needed (Preview, Code, Files). The preview can be edited in place and shared, published and tested
// from the tools over it (ui/devchat/wow.js).
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import * as wm from '../js/wm.js';
import { t } from '../js/i18n.js';
import { call } from '../js/panel.js';
import * as menu from '../js/menu.js';
import { paneFor } from './logic.js';
import { mountTree } from './tree.js';

const MAX_LOG = 4000;

/** A bar chart (SVG) of the first numeric column of a table. */
export function barChart(table, { width = 420, height = 180 } = {}) {
  const head = table.header || [];
  const col = head.findIndex((_, i) => i > 0 && table.rows.length && table.rows.every((r) => r[i] === undefined || r[i] === '' || Number.isFinite(Number(String(r[i]).replace(',', '.')))));
  if (col < 0) return null;
  const rows = table.rows.slice(0, 24);
  const vals = rows.map((r) => Number(String(r[col]).replace(',', '.')) || 0);
  const max = Math.max(1, ...vals.map(Math.abs));
  const bw = width / Math.max(1, vals.length);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', 'dc-chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${head[col]} / ${head[0] || ''}`);
  vals.forEach((v, i) => {
    const r = document.createElementNS(NS, 'rect');
    const bh = Math.round((Math.abs(v) / max) * (height - 20));
    r.setAttribute('x', String(Math.round(i * bw + 2)));
    r.setAttribute('y', String(height - bh));
    r.setAttribute('width', String(Math.max(1, Math.round(bw - 4))));
    r.setAttribute('height', String(bh));
    const tt = document.createElementNS(NS, 'title');
    tt.textContent = `${rows[i][0] ?? ''}: ${v}`;
    r.append(tt);
    svg.append(r);
  });
  return svg;
}

/**
 * @param {HTMLElement} host
 * @param {{ wow: (tab: string, o: object) => void, onEditMessage?: Function }} o
 */
export function createPane(host, o) {
  const S = { kind: 'none', root: null, tab: null, share: null, edit: false, log: [], scan: null, result: '', file: null, text: '', saved: '', canvas: null, tree: null, base: 'http://127.0.0.1:3000' };
  const tabs = h('div', { class: 'dc-tabs', role: 'tablist', 'aria-label': t('devchat.result') });
  const tools = h('div', { class: 'dc-tools' });
  const body = h('div', { class: 'dc-body' });
  host.append(h('div', { class: 'dc-pane-h' }, tabs, h('span', { class: 'wp-grow' }), tools), body);
  const disposers = [];
  const views = new Map();

  const scope = () => (S.root ? { root: S.root } : {});
  const shareUrl = async () => {
    if (!S.share || S.share.root !== S.root) {
      const r = await call('wow.share', scope(), { quiet: true });
      S.share = r ? { ...r, root: S.root } : null;
    }
    return S.share?.local || null;
  };

  /** One view per tab, built once and kept (the canvas and the frames keep their state). */
  function view(id) {
    if (views.has(id)) return views.get(id);
    const el = h('div', { class: `dc-view dc-view-${id}`, dataset: { view: id } });
    views.set(id, el);
    body.append(el);
    build(id, el);
    return el;
  }

  function frame(el, cls = '') {
    const f = h('iframe', { class: `dc-frame ${cls}`, title: t('devchat.previewTitle'), sandbox: 'allow-scripts allow-forms allow-same-origin allow-popups allow-modals' });
    el.append(f);
    shareUrl().then((u) => { if (u) f.src = S.edit ? `${u}?hdedit=1` : u; else el.append(h('p', { class: 'wp-muted', tx: 'devchat.noPreview' })); });
    return f;
  }

  async function mountCanvas(el) {
    try {
      await import('../canvas/canvas.js');
      const def = wm.typeDef('canvas');
      if (!def) throw new Error('no canvas');
      const ctx = { body: el, el, win: { id: 'dc-canvas' }, setTitle() {}, setSub() {}, setGlyph() {}, onDispose: (fn) => disposers.push(fn), close() {} };
      def.create(ctx);
      S.canvas = el;
    } catch { frame(el); }
  }

  function build(id, el) {
    switch (id) {
      case 'preview':
        if (S.kind === 'web' && !S.root && !S.edit) mountCanvas(el);
        else if (S.kind === 'mobile') {
          const screen = h('div', { class: 'dc-phone-screen' });
          el.append(h('div', { class: 'dc-phone', role: 'group', 'aria-label': t('devchat.phoneFrame') }, screen));
          frame(screen, 'dc-frame-phone');
        } else frame(el);
        break;
      case 'code': buildCode(el); break;
      case 'files': S.tree = mountTree(el, { root: S.root || S.scan?.root, onOpen: (p) => { S.file = p; showTab('code'); openFile(p); } }); disposers.push(() => S.tree?.close()); break;
      case 'endpoints': buildEndpoints(el); break;
      case 'logs':
      case 'terminal': buildTerminal(el); break;
      case 'table': buildTables(el); break;
      case 'output': buildOutputs(el); break;
      default: el.append(h('div', { class: 'md dc-result-text', text: S.result || t('devchat.noResult') }));
    }
  }

  // ---- code: the open file, saved with a checkpoint (code.write) ----
  function buildCode(el) {
    const head = h('div', { class: 'wp-row' }, h('code', { class: 'dc-path wp-grow', text: S.file || '' }));
    const area = h('textarea', { class: 'wp-area dc-editor', spellcheck: false, wrap: 'off', 'aria-label': t('devchat.tab.code') });
    const save = h('button', { type: 'button', class: 'btn btn-xs btn-primary', disabled: true, on: { click: saveFile } }, icon('save'), h('span', { tx: 'devchat.save' }));
    head.append(save);
    area.addEventListener('input', () => { S.text = area.value; save.disabled = S.text === S.saved; });
    area.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); } });
    el.append(head, area);
    el._paint = () => { head.firstChild.textContent = S.file || t('devchat.pickFile'); area.value = S.text; area.disabled = !S.file; save.disabled = S.text === S.saved; };
    el._paint();
  }
  async function openFile(p) {
    const root = S.root || S.scan?.root;
    if (!root) return;
    const r = await call('code.read', { root, path: p }, { quiet: true });
    if (!r) return;
    Object.assign(S, { file: p, text: r.text, saved: r.text });
    views.get('code')?._paint?.();
  }
  async function saveFile() {
    const root = S.root || S.scan?.root;
    if (!S.file || !root || S.text === S.saved) return;
    if (await call('code.write', { root, path: S.file, text: S.text })) { S.saved = S.text; views.get('code')?._paint?.(); }
  }

  // ---- API: endpoints with a try it panel ----
  function buildEndpoints(el) {
    const base = h('input', { class: 'wp-in wp-grow dc-mono', value: S.base, 'aria-label': t('devchat.api.base') });
    base.addEventListener('change', () => { S.base = base.value.trim(); });
    const out = h('pre', { class: 'wp-pre dc-out', 'aria-live': 'polite' });
    const list = h('div', { class: 'dc-endpoints' });
    el.append(h('div', { class: 'wp-row' }, h('span', { tx: 'devchat.api.base' }), base), list, out);
    el._paint = () => {
      clear(list);
      const eps = S.scan?.endpoints || [];
      if (!eps.length) { list.append(h('p', { class: 'wp-muted', tx: 'devchat.api.none' })); return; }
      for (const ep of eps) {
        const body = h('input', { class: 'wp-in dc-mono', tp: 'devchat.api.body', 'aria-label': t('devchat.api.body'), hidden: ep.method === 'GET' || ep.method === 'DELETE' });
        list.append(h('div', { class: 'dc-ep' }, h('span', { class: `hchip dc-m-${ep.method.toLowerCase()}`, text: ep.method }), h('code', { class: 'wp-grow', text: ep.path }), body,
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: async () => {
            out.textContent = t('devchat.api.sending');
            const r = await call('devchat.try', { url: S.base.replace(/\/$/, '') + ep.path.replace(/:(\w+)/g, '1'), method: ep.method, body: body.value || undefined }, { timeout: 30000 });
            out.textContent = r ? `${r.status}  (${r.ms} ms)\n\n${r.body}` : t('devchat.api.failed');
          } } }, icon('play'), h('span', { tx: 'devchat.api.try' }))));
      }
    };
    el._paint();
  }

  // ---- terminal and logs: the output of the commands the agents and the person run ----
  function buildTerminal(el) {
    const cmd = h('input', { class: 'wp-in wp-grow dc-mono', tp: 'devchat.term.hint', 'aria-label': t('devchat.term.command') });
    const pre = h('pre', { class: 'wp-pre dc-out dc-term', 'aria-live': 'polite' });
    const run = async () => {
      const root = S.root || S.scan?.root;
      if (!cmd.value.trim() || !root) return;
      S.log.push({ text: `$ ${cmd.value}\n` });
      el._paint();
      const r = await call('code.exec', { root, command: cmd.value.trim() }, { timeout: 30 * 60000 });
      if (r && !S.log.some((l) => l.live)) S.log.push({ text: `${r.stdout || ''}${r.stderr || ''}` });
      if (r) S.log.push({ text: t('devchat.term.exit', { code: r.exitCode ?? '-' }) + '\n' });
      el._paint();
    };
    cmd.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    el.append(h('div', { class: 'wp-row' }, icon('terminal'), cmd, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: run } }, icon('play'), h('span', { tx: 'devchat.term.run' }))), pre);
    el._paint = () => { pre.textContent = S.log.map((l) => l.text).join('') || t('devchat.term.empty'); pre.scrollTop = pre.scrollHeight; };
    el._paint();
  }

  // ---- data: tables and a chart ----
  function buildTables(el) {
    el._paint = () => {
      clear(el);
      const list = S.scan?.tables || [];
      if (!list.length) { el.append(h('p', { class: 'wp-muted', tx: 'devchat.data.none' })); return; }
      for (const tb of list) {
        const chart = barChart(tb);
        const table = h('table', { class: 'dc-table' }, h('thead', {}, h('tr', {}, ...tb.header.map((c) => h('th', { text: c })))), h('tbody', {}, ...tb.rows.slice(0, 50).map((r) => h('tr', {}, ...r.map((c) => h('td', { text: c }))))));
        el.append(h('h4', { class: 'dc-sub', text: tb.file }), chart || '', h('div', { class: 'dc-scroll' }, table));
      }
    };
    el._paint();
  }

  // ---- documents: the files made ----
  function buildOutputs(el) {
    el._paint = () => {
      clear(el);
      const list = S.scan?.outputs || [];
      if (!list.length) { el.append(h('p', { class: 'wp-muted', tx: 'devchat.out.none' })); return; }
      const root = S.root || S.scan?.root;
      for (const f of list) {
        el.append(h('div', { class: 'dc-ep' }, icon('doc'), h('span', { class: 'wp-grow', text: f.file }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'devchat.out.open', on: { click: () => call('folder.fs', { root, op: 'open', path: f.file }) } }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'devchat.tree.reveal', on: { click: () => call('folder.fs', { root, op: 'reveal', path: f.file }) } })));
      }
    };
    el._paint();
  }

  // ---- tabs and tools ----
  function showTab(id) {
    S.tab = id;
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === id));
    for (const [k, v] of views) v.hidden = k !== id;
    view(id).hidden = false;
    views.get(id)?._paint?.();
  }
  function paintTabs() {
    clear(tabs);
    const { tabs: list } = paneFor(S.kind);
    tabs.hidden = list.length < 2;
    for (const id of list) tabs.append(h('button', { type: 'button', role: 'tab', class: 'dc-tab', dataset: { tab: id }, 'aria-selected': String(S.tab === id), on: { click: () => showTab(id) } }, h('span', { tx: `devchat.tab.${id}` })));
  }
  function paintTools() {
    clear(tools);
    if (!['web', 'mobile', 'game'].includes(S.kind)) return;
    const w = (tab) => () => o.wow(tab, scope());
    tools.append(
      h('button', { type: 'button', class: `btn btn-xs ${S.edit ? 'btn-primary' : 'btn-quiet'} dc-edit-btn`, 'aria-pressed': String(S.edit), title: t('devchat.wow.editHint'), on: { click: () => setEdit(!S.edit) } }, icon('writer'), h('span', { tx: 'devchat.wow.edit' })),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: w('phone') } }, icon('qr'), h('span', { tx: 'devchat.wow.phone' })),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: w('publish') } }, icon('upload'), h('span', { tx: 'devchat.wow.publish' })),
      h('button', { type: 'button', class: 'ibtn', ta: 'devchat.wow.more', title: t('devchat.wow.more'), on: { click: (e) => menu.openAt(e.currentTarget, [
        { label: t('devchat.wow.kit'), icon: 'sparkle', action: w('kit') },
        { label: t('devchat.wow.testers'), icon: 'people', action: w('testers') },
        { label: t('devchat.wow.invite'), icon: 'share', action: w('invite') },
        { label: t('devchat.wow.sketch'), icon: 'image', action: w('sketch') },
        { label: t('devchat.wow.timeline'), icon: 'replay', action: () => wm.open('canvas') }
      ]) } }, icon('more')));
  }
  function setEdit(on) {
    S.edit = !!on;
    const old = views.get('preview');
    if (old) { old.remove(); views.delete('preview'); }
    paintTools();
    showTab('preview');
  }

  // edits made on the page come here from the page's own script (ui/devchat/live.js)
  const onMessage = async (e) => {
    const share = S.share;
    if (!share) return;
    let origin;
    try { origin = new URL(share.local).origin; } catch { return; }
    if (e.origin !== origin) return;
    const d = e.data || {};
    if (d.__hdready) {
      e.source?.postMessage({ __hdlabels: 1, color: t('devchat.edit.color'), bigger: t('devchat.edit.bigger'), smaller: t('devchat.edit.smaller'), up: t('devchat.edit.up'), down: t('devchat.edit.down'), remove: t('devchat.edit.remove'), name: t('devchat.edit.name') }, origin);
      return;
    }
    if (d.__hdedit !== 1) return;
    const r = await call('wow.edit', { ...scope(), page: d.page, at: d.at, change: d.change });
    if (r) o.onEditMessage?.(r);
  };
  window.addEventListener('message', onMessage);
  disposers.push(() => window.removeEventListener('message', onMessage));

  const off = net.on('live', (f) => {
    const d = f?.data || {};
    if (f.type === 'run.output' || (f.type === 'code.event' && d.type === 'output' && (!S.root || d.root === S.root))) {
      S.log.push({ text: String(d.text || ''), live: true });
      if (S.log.length > MAX_LOG) S.log.splice(0, S.log.length - MAX_LOG);
      const v = views.get(S.tab);
      if (v && (S.tab === 'terminal' || S.tab === 'logs')) v._paint?.();
    }
  });
  disposers.push(off);

  return {
    get kind() { return S.kind; },
    get tab() { return S.tab; },
    /** Sets what is being built (and where): the pane rebuilds its views when the kind or the folder changes. */
    async set({ kind, root }) {
      const changed = kind !== S.kind || (root || null) !== S.root;
      if (!changed) return;
      for (const v of views.values()) v.remove();
      views.clear();
      S.tree?.close();
      S.tree = null;
      Object.assign(S, { kind: kind || 'none', root: root || null, share: S.root === (root || null) ? S.share : null, file: null, text: '', saved: '' });
      S.scan = await call('devchat.scan', scope(), { quiet: true });
      host.dataset.kind = S.kind;
      paintTabs();
      paintTools();
      showTab(paneFor(S.kind).tabs[0]);
    },
    /** New files on disk: the data, the endpoints and the outputs are read again. */
    async rescan() {
      S.scan = await call('devchat.scan', scope(), { quiet: true }) || S.scan;
      for (const v of views.values()) v._paint?.();
    },
    setResult(text) { S.result = String(text || ''); const v = views.get('result'); if (v) { clear(v); v.append(h('div', { class: 'md dc-result-text', text: S.result })); } },
    showTab,
    dispose() { for (const fn of disposers.splice(0)) { try { fn(); } catch { /* closing */ } } }
  };
}
