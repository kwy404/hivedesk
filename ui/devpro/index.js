// The code project window of Dev mode: the coding engine (src/code, commands code.*) on any folder, in one window.
// Left, the file tree (code.tree); right, three tabs: Code (the file open in a plain editor, saved with code.write,
// which takes a checkpoint first), Run (a command run in the project with code.exec, its output live from
// code.event output frames, Stop with code.stop) and Changes (what the assistant changed, as a diff per part with
// Accept and Reject, then Apply; code.changes, code.decide, code.apply, and Undo with code.undo). The box at the
// bottom asks the assistant for a change: code.act with live: false, so nothing reaches the disk before review.
// A command that reaches outside the project asks first (code.confirm frames, answered with code.answer).
// "Big project" sends the request to the long project runner instead (code.longrun.*: a plan and a board built
// task by task in the background); its progress comes as code.longrun frames, with Pause and Resume.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { languageOf, languageLabel } from '../editor/languages.js';
import * as menu from '../js/menu.js';
import { treeMenuItems } from '../devchat/tree.js';

const RECENT_KEY = 'hivedesk.devpro.recent';
const recent = () => { try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 8) : []; } catch { return []; } };
const remember = (root) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([root, ...recent().filter((x) => x !== root)].slice(0, 8))); } catch { /* private window */ } };

/** The lines of a diff part, as the Changes tab shows them: context, removed, added. */
export function hunkLines(hk) {
  return [
    ...(hk.before || []).map((l) => ({ k: ' ', l })),
    ...(hk.removed || []).map((l) => ({ k: '-', l })),
    ...(hk.added || []).map((l) => ({ k: '+', l })),
    ...(hk.after || []).map((l) => ({ k: ' ', l }))
  ];
}

/** Files of a tree node in display order: folders first, then by name. */
export function sortedChildren(node) {
  return [...(node?.children || [])].sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name));
}

function build(host, ctx, opts = {}) {
  host.classList.add('wp', 'dp');
  const S = { root: '', info: null, tree: null, open: new Set(), file: null, text: '', saved: '', tab: 'code', out: [], running: false, exit: null, changes: null, working: false, step: '' };

  const folder = h('input', { class: 'wp-in wp-grow', tp: 'devpro.folderHint', 'aria-label': t('devpro.folder'), value: opts.root || '' });
  const recentSel = h('select', { class: 'wp-sel dp-recent', 'aria-label': t('devpro.recent'), on: { change: (e) => { if (e.target.value) { folder.value = e.target.value; openRoot(); } } } });
  const pick = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'devpro.pick', on: { click: pickFolder } });
  const treeEl = h('nav', { class: 'dp-tree', 'aria-label': t('devpro.files') });
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const pane = h('div', { class: 'dp-pane' });
  const task = h('input', { class: 'wp-in wp-grow', tp: 'devpro.task', 'aria-label': t('devpro.task') });
  const status = h('div', { class: 'dp-status wp-muted', 'aria-live': 'polite' });
  const askRow = h('div', { class: 'wp-row' });
  const longEl = h('div', { class: 'wp-row dp-long', 'aria-live': 'polite' });
  const main = h('div', { class: 'dp-main' }, treeEl, h('div', { class: 'dp-right' }, tabs, pane));
  const empty = h('p', { class: 'wp-muted dp-empty', tx: 'devpro.empty' });

  host.append(
    h('div', { class: 'wp-row' }, icon('folder'), folder, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'devpro.open', on: { click: () => openRoot() } }), pick, recentSel),
    empty, main, askRow, longEl, status);
  folder.addEventListener('keydown', (e) => { if (e.key === 'Enter') openRoot(); });
  task.addEventListener('keydown', (e) => { if (e.key === 'Enter') askChange(); });

  async function pickFolder() {
    // The desktop app has a native folder picker; a browser window types the path.
    try {
      const r = await fetch(net.withToken('/api/desktop/bridge'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pickFolder', data: { title: t('devpro.folder') } }) });
      const p = (await r.json())?.result?.path;
      if (p) { folder.value = p; openRoot(); }
    } catch { folder.focus(); }
  }

  function paintRecent() {
    clear(recentSel);
    const list = recent();
    recentSel.hidden = !list.length;
    recentSel.append(h('option', { value: '', text: t('devpro.recent') }), ...list.map((r) => h('option', { value: r, text: r })));
  }

  async function openRoot() {
    const root = folder.value.trim();
    if (!root) { folder.focus(); return; }
    const info = await call('code.open', { root }, { timeout: 120000 });
    if (!info) return;
    if (S.root && S.root !== info.root) call('folder.unwatch', { root: S.root }, { quiet: true });
    Object.assign(S, { longrun: info.longrun || null, root: info.root, info, file: null, text: '', saved: '', out: [], exit: null, changes: null, open: new Set(), command: null });
    // changes made outside (another editor, a file manager, git) come back live (src/devchat/watch.js)
    call('folder.watch', { root: info.root }, { quiet: true });
    folder.value = info.root;
    remember(info.root);
    ctx.setSub?.(info.name || info.root);
    paintRecent();
    await loadTree();
    await loadChanges();
    paint();
  }

  async function loadTree() {
    if (!S.root) return;
    S.tree = await call('code.tree', { root: S.root, depth: 8 }, { quiet: true });
    paintTree();
  }

  // Right click (or the menu key, Shift F10) on a file or folder: new, rename, duplicate, trash, copy path,
  // show in the file manager, a terminal there, open with the default app or VS Code (ui/devchat/tree.js).
  const menuFor = async (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    const items = await treeMenuItems(S.root, item, { changed: () => loadTree(), opened: (p) => openFile(p) });
    if (e.type === 'keydown') menu.openAt(e.currentTarget, items);
    else menu.open({ x: e.clientX, y: e.clientY, items });
  };
  const nodeMenu = (item) => ({ contextmenu: (e) => menuFor(e, item), keydown: (e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) menuFor(e, item); } });

  function paintTree() {
    clear(treeEl);
    if (!S.tree) return;
    treeEl.append(h('div', { class: 'dp-tree-h', on: { contextmenu: (e) => menuFor(e, { path: '', dir: true, name: S.tree.name || '' }) } }, h('b', { tx: 'devpro.files' }), h('span', { class: 'wp-grow' }),
      h('button', { type: 'button', class: 'ibtn', ta: 'devpro.refresh', title: t('devpro.refresh'), on: { click: loadTree } }, icon('replay'))));
    const walk = (node, prefix, depth) => {
      const ul = h('ul', { role: depth ? 'group' : 'tree' });
      for (const c of sortedChildren(node)) {
        const p = prefix ? `${prefix}/${c.name}` : c.name;
        if (c.dir) {
          const isOpen = S.open.has(p) || (depth === 0 && node.children.length < 6);
          const li = h('li', { role: 'treeitem', 'aria-expanded': String(isOpen) },
            h('button', { type: 'button', class: 'dp-node dp-dir', on: { ...nodeMenu({ path: p, dir: true, name: c.name }), click: () => { if (isOpen) S.open.delete(p); else S.open.add(p); if (isOpen && depth === 0) S.open.add(`!${p}`); paintTree(); } } }, icon('folder'), h('span', { text: c.name })));
          if (isOpen && !S.open.has(`!${p}`)) li.append(walk(c, p, depth + 1));
          ul.append(li);
        } else {
          ul.append(h('li', { role: 'treeitem' }, h('button', { type: 'button', class: `dp-node${S.file === p ? ' on' : ''}`, 'aria-current': S.file === p ? 'true' : null, on: { ...nodeMenu({ path: p, dir: false, name: c.name }), click: () => openFile(p) } }, icon('doc'), h('span', { text: c.name }))));
        }
      }
      if (node.more) ul.append(h('li', { class: 'wp-muted', text: t('devpro.more', { n: node.more }) }));
      return ul;
    };
    treeEl.append(walk(S.tree, '', 0));
  }

  async function openFile(p) {
    if (S.file && S.text !== S.saved && !(await ask({ title: t('devpro.unsaved'), text: t('devpro.discard', { file: S.file }), yes: t('devpro.discardYes') }))) return;
    const r = await call('code.read', { root: S.root, path: p });
    if (!r) return;
    Object.assign(S, { file: p, text: r.text, saved: r.text, tab: 'code' });
    paintTree();
    paint();
  }

  async function save() {
    if (!S.file || S.text === S.saved) return;
    const r = await call('code.write', { root: S.root, path: S.file, text: S.text });
    if (r) { S.saved = S.text; status.textContent = t('devpro.saved'); paintCode(); }
  }

  async function run() {
    const command = S.command ?? '';
    if (!command.trim() || S.running) return;
    S.out = [];
    S.exit = null;
    S.running = true;
    paint();
    const r = await call('code.exec', { root: S.root, command }, { timeout: 30 * 60000 });
    S.running = false;
    S.exit = r;
    if (r && !S.out.length) S.out.push({ stream: 'stdout', text: r.stdout || '' }, { stream: 'stderr', text: r.stderr || '' });
    paint();
    loadTree();
  }

  async function loadChanges() {
    if (!S.root) return;
    S.changes = await call('code.changes', { root: S.root }, { quiet: true });
    paintTabs();
    if (S.tab === 'changes') paintPane();
  }

  async function decide(file, hunk, decision) {
    const r = await call('code.decide', { root: S.root, file, hunk, decision });
    if (r) await loadChanges();
  }

  async function apply() {
    const r = await call('code.apply', { root: S.root });
    if (!r) return;
    status.textContent = t('devpro.applied', { n: (r.written || []).length + (r.deleted || []).length });
    S.lastCheckpoint = r.checkpoint || S.lastCheckpoint;
    await loadChanges();
    await loadTree();
    if (S.file) { const f = await call('code.read', { root: S.root, path: S.file }, { quiet: true }); if (f) { S.text = f.text; S.saved = f.text; paintPane(); } }
  }

  async function undo() {
    const r = await call('code.undo', { root: S.root });
    if (!r) return;
    status.textContent = t('devpro.undone');
    await loadTree();
    if (S.file) { const f = await call('code.read', { root: S.root, path: S.file }, { quiet: true }); if (f) { S.text = f.text; S.saved = f.text; paintPane(); } }
  }

  async function askChange() {
    const what = task.value.trim();
    if (!what || !S.root || S.working) return;
    if (S.long) {
      const r = await call('code.longrun.start', { root: S.root, request: what, replace: true }, { timeout: 10 * 60000 });
      if (r) { S.longrun = r; task.value = ''; paintLong(); }
      return;
    }
    S.working = true;
    S.step = '';
    paintAsk();
    const r = await call('code.act', { root: S.root, task: what, live: false }, { timeout: 60 * 60000 });
    S.working = false;
    status.textContent = r ? String(r.summary || '').slice(0, 300) : '';
    task.value = r ? '' : task.value;
    paintAsk();
    S.tab = 'changes';
    await loadChanges();
    paint();
  }

  function paintLong() {
    clear(longEl);
    const l = S.longrun;
    longEl.hidden = !S.root || !l || l.status === 'none';
    if (longEl.hidden) return;
    const running = l.status === 'running';
    longEl.append(...[icon('plan'), h('span', { class: `hchip${running ? ' hchip-info' : ''}`, ...(running ? { 'data-agent-active': 'true' } : {}), text: t('devpro.longProgress', { done: l.counts?.done || 0, total: l.counts?.total || 0 }) }),
      h('span', { class: 'wp-muted dp-step', text: l.current ? `${l.current.id} ${l.current.title}` : (l.name || '') }),
      running
        ? h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'devpro.pause', on: { click: async () => { const r = await call('code.longrun.pause', { root: S.root }); if (r) { S.longrun = r; paintLong(); } } } })
        : ['paused', 'interrupted', 'done_with_failures'].includes(l.status)
          ? h('button', { type: 'button', class: 'btn btn-xs btn-primary', tx: 'devpro.resume', on: { click: async () => { const r = await call('code.longrun.resume', { root: S.root }); if (r) { S.longrun = r; paintLong(); } } } })
          : null].filter(Boolean));
  }

  function paintAsk() {
    clear(askRow);
    askRow.hidden = !S.root;
    const long = h('input', { type: 'checkbox', checked: !!S.long, on: { change: () => { S.long = long.checked; } } });
    askRow.append(task, h('label', { class: 'dp-longopt' }, long, ' ', h('span', { tx: 'devpro.long' })), S.working
      ? h('button', { type: 'button', class: 'btn btn-sm btn-bad', tx: 'devpro.stop', on: { click: () => call('code.stop', { root: S.root }) } })
      : h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'devpro.ask', on: { click: askChange } }));
    if (S.working) askRow.append(h('span', { class: 'hchip hchip-info', 'data-agent-active': 'true', tx: 'devpro.working' }), h('span', { class: 'wp-muted dp-step', text: S.step }));
  }

  function paintTabs() {
    clear(tabs);
    const n = (S.changes?.files || []).length;
    for (const id of ['code', 'run', 'changes']) {
      tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), on: { click: () => { S.tab = id; paintTabs(); paintPane(); } } },
        h('span', { tx: `devpro.tab.${id}` }), id === 'changes' && n ? h('span', { class: 'hchip', text: String(n) }) : null));
    }
  }

  function paintCode() {
    clear(pane);
    if (!S.file) { pane.append(h('p', { class: 'wp-muted', tx: 'devpro.noFile' })); return; }
    const dirty = S.text !== S.saved;
    const area = h('textarea', { class: 'wp-area dp-editor', spellcheck: false, 'aria-label': S.file, wrap: 'off' });
    area.value = S.text;
    area.addEventListener('input', () => {
      const was = S.text !== S.saved;
      S.text = area.value;
      if (was !== (S.text !== S.saved)) { badge.textContent = t(S.text !== S.saved ? 'devpro.unsaved' : 'devpro.saved'); saveBtn.disabled = S.text === S.saved; }
    });
    area.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      else if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey) {
        e.preventDefault();
        const a = area.selectionStart;
        area.setRangeText('  ', a, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input'));
      }
    });
    const badge = h('span', { class: `hchip${dirty ? ' hchip-warn' : ''}`, tx: dirty ? 'devpro.unsaved' : 'devpro.saved' });
    const saveBtn = h('button', { type: 'button', class: 'btn btn-xs btn-primary', disabled: !dirty, on: { click: save } }, icon('save'), h('span', { tx: 'devpro.save' }));
    pane.append(h('div', { class: 'wp-row' }, h('code', { class: 'dp-path', text: S.file }), h('span', { class: 'wp-muted', text: languageLabel(languageOf(S.file)) }), h('span', { class: 'wp-grow' }), badge, saveBtn), area);
  }

  function paintRun() {
    clear(pane);
    const guess = S.info?.checks?.test || '';
    if (S.command == null) S.command = guess;
    const cmd = h('input', { class: 'wp-in wp-grow dp-mono', tp: 'devpro.commandHint', 'aria-label': t('devpro.command'), value: S.command });
    cmd.addEventListener('input', () => { S.command = cmd.value; });
    cmd.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    const out = h('pre', { class: 'wp-pre dp-out', 'aria-live': 'polite' });
    out.textContent = S.out.map((o) => o.text).join('') || t('devpro.noOutput');
    let line = null;
    if (S.exit?.refused) line = h('p', { class: 'wp-err', tx: 'devpro.refused' });
    else if (S.exit) line = h('p', { class: S.exit.exitCode === 0 ? 'wp-muted' : 'wp-err', text: t('devpro.exit', { code: S.exit.exitCode ?? '-', s: ((S.exit.ms || 0) / 1000).toFixed(1) }) });
    pane.append(h('div', { class: 'wp-row' }, icon('terminal'), cmd, S.running
      ? h('button', { type: 'button', class: 'btn btn-sm btn-bad', tx: 'devpro.stop', on: { click: () => call('code.stop', { root: S.root }) } })
      : h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: run } }, icon('play'), h('span', { tx: 'devpro.run' }))), line, out);
    S.outEl = out;
  }

  function paintChanges() {
    clear(pane);
    const files = S.changes?.files || [];
    if (!files.length) {
      pane.append(h('p', { class: 'wp-muted', tx: 'devpro.noChanges' }), h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: undo } }, icon('undo'), h('span', { tx: 'devpro.undo' }))));
      return;
    }
    const list = h('div', { class: 'wp-list' });
    for (const f of files) {
      const card = h('div', { class: 'dp-file' },
        h('div', { class: 'wp-row' }, h('code', { class: 'dp-path wp-grow', text: f.path }), h('span', { class: 'hchip', tx: `devpro.kind.${f.kind}` }), h('span', { class: 'dp-num', text: `+${f.added} -${f.removed}` }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'devpro.acceptAll', on: { click: () => decide(f.path, null, 'accept') } }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'devpro.rejectAll', on: { click: () => decide(f.path, null, 'reject') } })));
      for (const hk of f.hunks || []) {
        const pre = h('pre', { class: 'dp-diff' });
        for (const x of hunkLines(hk)) pre.append(h('span', { class: x.k === '+' ? 'dp-add' : x.k === '-' ? 'dp-del' : 'dp-ctx', text: `${x.k} ${x.l}\n` }));
        card.append(h('div', { class: `dp-hunk dp-${hk.state}` },
          h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted wp-grow', text: `@@ -${hk.oldStart} +${hk.newStart}` }), h('span', { class: 'hchip', tx: `devpro.state.${hk.state}` }),
            h('button', { type: 'button', class: 'btn btn-xs btn-quiet', 'aria-pressed': String(hk.state === 'accept'), tx: 'devpro.accept', on: { click: () => decide(f.path, hk.id, 'accept') } }),
            h('button', { type: 'button', class: 'btn btn-xs btn-quiet', 'aria-pressed': String(hk.state === 'reject'), tx: 'devpro.reject', on: { click: () => decide(f.path, hk.id, 'reject') } })),
          pre));
      }
      list.append(card);
    }
    pane.append(list, h('div', { class: 'wp-row' }, h('span', { class: 'wp-grow' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: undo } }, icon('undo'), h('span', { tx: 'devpro.undo' })),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: apply } }, icon('check'), h('span', { tx: 'devpro.apply' }))));
  }

  function paintPane() {
    if (S.tab === 'run') paintRun();
    else if (S.tab === 'changes') paintChanges();
    else paintCode();
  }

  function paint() {
    const has = !!S.root;
    empty.hidden = has;
    main.hidden = !has;
    paintTabs();
    paintPane();
    paintAsk();
    paintLong();
  }

  const off = net.on('live', (f) => {
    const d = f.data || {};
    if (f.type === 'code.confirm' && (!d.root || d.root === S.root)) {
      ask({ title: t('devpro.confirm'), text: d.text || '', yes: t('devpro.allow') }).then((yes) => call('code.answer', { id: d.id, yes: !!yes }, { quiet: true }));
      return;
    }
    if (f.type === 'code.longrun' && d.root === S.root) {
      S.longrun = d;
      paintLong();
      if (d.counts?.done !== S.longDone) { S.longDone = d.counts?.done; loadTree(); }
      return;
    }
    if (f.type === 'folder.changed' && d.root === S.root) {
      clearTimeout(S.watchTimer);
      S.watchTimer = setTimeout(loadTree, 250);
      return;
    }
    if (f.type !== 'code.event' || d.root !== S.root) return;
    if (d.type === 'output' && (S.running || S.working)) {
      S.out.push({ stream: d.stream, text: d.text });
      if (S.out.length > 2000) S.out.splice(0, S.out.length - 2000);
      if (S.tab === 'run' && S.outEl) { S.outEl.textContent = S.out.map((o) => o.text).join(''); S.outEl.scrollTop = S.outEl.scrollHeight; }
    } else if (d.type === 'step' && S.working) {
      S.step = `${d.tool || ''}${d.thought ? `: ${String(d.thought).slice(0, 140)}` : ''}`;
      const el = askRow.querySelector('.dp-step');
      if (el) el.textContent = S.step;
    } else if (d.type === 'change') {
      clearTimeout(S.changeTimer);
      S.changeTimer = setTimeout(loadChanges, 300);
    }
  });
  const offL = onLocale(() => { paintRecent(); paint(); paintTree(); });
  ctx.onDispose?.(() => { off(); offL(); clearTimeout(S.changeTimer); clearTimeout(S.watchTimer); if (S.root) call('folder.unwatch', { root: S.root }, { quiet: true }); });
  paintRecent();
  paint();
  if (opts.root) openRoot();
}

definePanel({ id: 'dev-pro', titleKey: 'devpro.title', icon: 'code', size: [1040, 720], min: [320, 420], css: '/devpro/devpro.css', build });

/** Opens the code project window, on a folder when one is given. */
export const open = (o = {}) => openPanel('dev-pro', o);

let installed = false;
/** Called once by the desktop (main.js): Ctrl K entry (Dev mode only) and window.hivedeskDevPro. */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [{ group: t('devpro.title'), label: t('devpro.openPal'), icon: 'code', run: () => open() }]);
  window.hivedeskDevPro = { open };
}
