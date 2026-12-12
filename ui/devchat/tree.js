// The file tree of an opened folder, like a real editor: folders first, click to open a file, right click (or the
// context menu key) for New file, New folder, Rename, Duplicate, Delete (to the system trash), Copy path, Reveal
// in Explorer or Finder, Open in a terminal, Open with the default app and Open in VS Code (when installed).
// Changes made outside HiveDesk come in through the watcher (folder.changed) and repaint the tree at once.
import { h, icon, clear, copyText } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { call, ask } from '../js/panel.js';
import * as menu from '../js/menu.js';
import { notify } from '../js/notify.js';

let caps = null;
/** What this computer can do (VS Code installed, a terminal), asked once. */
export async function capabilities() {
  if (!caps) caps = (await call('folder.info', {}, { quiet: true }))?.actions || { vscode: false, terminal: true, reveal: true };
  return caps;
}

/** A name typed by the person (a small dialog with one field). */
function promptName(title, value = '') {
  return new Promise((resolve) => {
    import('../js/dialog.js').then(({ openDialog }) => {
      let done = false;
      const input = h('input', { class: 'wp-in', value, 'aria-label': title, 'data-autofocus': '' });
      const end = (v) => { if (done) return; done = true; resolve(v); dlg.close(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') end(input.value.trim() || null); });
      const body = h('div', { class: 'wp' }, input, h('div', { class: 'wp-row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: t('wiring.cancel'), on: { click: () => end(null) } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', text: t('devchat.tree.ok'), on: { click: () => end(input.value.trim() || null) } })));
      const dlg = openDialog({ title, body, onClose: () => { if (!done) { done = true; resolve(null); } } });
      requestAnimationFrame(() => { input.focus(); const dot = value.lastIndexOf('.'); input.setSelectionRange(0, dot > 0 ? dot : value.length); });
    });
  });
}

/**
 * The right click menu items of a tree entry.
 * @param {string} root the opened folder
 * @param {{ path: string, dir: boolean, name: string }} item path '' is the folder itself
 * @param {{ changed?: () => void, opened?: (p: string) => void }} [on]
 */
export async function treeMenuItems(root, item, on = {}) {
  const c = await capabilities();
  const act = async (op, extra = {}) => {
    const r = await call('folder.fs', { root, op, path: item.path, ...extra });
    if (r) on.changed?.(r);
    return r;
  };
  const items = [
    { label: t('devchat.tree.newFile'), icon: 'plus', action: async () => { const n = await promptName(t('devchat.tree.newFile')); if (n) { const r = await act('newFile', { name: n }); if (r) on.opened?.(r.path); } } },
    { label: t('devchat.tree.newFolder'), icon: 'folder', action: async () => { const n = await promptName(t('devchat.tree.newFolder')); if (n) act('newFolder', { name: n }); } }
  ];
  if (item.path) {
    items.push({ sep: true },
      { label: t('devchat.tree.rename'), icon: 'writer', action: async () => { const n = await promptName(t('devchat.tree.rename'), item.name); if (n && n !== item.name) act('rename', { to: n }); } },
      { label: t('devchat.tree.duplicate'), icon: 'copy', action: () => act('duplicate') },
      { label: t('devchat.tree.trash'), icon: 'trash', action: async () => { if (await ask({ title: t('devchat.tree.trash'), text: t('devchat.tree.trashAsk', { name: item.name }), yes: t('devchat.tree.trashYes') })) act('trash'); } });
  }
  items.push({ sep: true },
    { label: t('devchat.tree.copyPath'), icon: 'copy', action: async () => { const r = await call('folder.fs', { root, op: 'copyPath', path: item.path }); if (r) copyText(r.abs); notify({ title: t('devchat.tree.copied'), tone: 'ok', timeout: 2500 }); } },
    { label: t('devchat.tree.reveal'), icon: 'folder', disabled: !c.reveal, action: () => call('folder.fs', { root, op: 'reveal', path: item.path }) },
    { label: t('devchat.tree.terminal'), icon: 'terminal', disabled: !c.terminal, action: () => call('folder.fs', { root, op: 'terminal', path: item.path }) });
  if (item.path && !item.dir) items.push({ label: t('devchat.tree.openDefault'), icon: 'arrow', action: () => call('folder.fs', { root, op: 'open', path: item.path }) });
  if (c.vscode) items.push({ label: t('devchat.tree.vscode'), icon: 'code', action: () => call('folder.fs', { root, op: 'vscode', path: item.path }) });
  return items;
}

/** Folders first, then by name. */
export const sorted = (node) => [...(node?.children || [])].sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name));

/**
 * A live file tree in host.
 * @param {HTMLElement} host
 * @param {{ root: string, onOpen?: (path: string) => void, selected?: () => string|null }} o
 * @returns {{ refresh(): Promise<void>, setRoot(root: string): void, close(): void }}
 */
export function mountTree(host, o) {
  let root = o.root;
  let tree = null;
  const open = new Set();
  let timer = null;
  const nav = h('nav', { class: 'dc-tree', 'aria-label': t('devchat.files') });
  host.append(nav);

  async function refresh() {
    if (!root) return;
    tree = await call('code.tree', { root, depth: 8 }, { quiet: true });
    paint();
  }
  const menuFor = async (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    const items = await treeMenuItems(root, item, { changed: () => refresh(), opened: (p) => o.onOpen?.(p) });
    if (e.type === 'keydown') menu.openAt(e.currentTarget, items);
    else menu.open({ x: e.clientX, y: e.clientY, items });
  };
  const keyMenu = (item) => (e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) menuFor(e, item); };

  function paint() {
    clear(nav);
    if (!tree) return;
    const head = h('div', { class: 'dc-tree-h', on: { contextmenu: (e) => menuFor(e, { path: '', dir: true, name: tree.name }) } },
      h('b', { text: tree.name || t('devchat.files') }), h('span', { class: 'wp-grow' }),
      h('button', { type: 'button', class: 'ibtn', ta: 'devchat.tree.more', title: t('devchat.tree.more'), on: { click: (e) => menuFor(e, { path: '', dir: true, name: tree.name }) } }, icon('more')));
    const walk = (node, prefix, depth) => {
      const ul = h('ul', { role: depth ? 'group' : 'tree' });
      for (const c of sorted(node)) {
        const p = prefix ? `${prefix}/${c.name}` : c.name;
        const item = { path: p, dir: !!c.dir, name: c.name };
        if (c.dir) {
          const isOpen = open.has(p);
          const li = h('li', { role: 'treeitem', 'aria-expanded': String(isOpen) },
            h('button', { type: 'button', class: 'dc-node dc-dir', dataset: { path: p }, on: { click: () => { if (isOpen) open.delete(p); else open.add(p); paint(); }, contextmenu: (e) => menuFor(e, item), keydown: keyMenu(item) } }, icon('folder'), h('span', { text: c.name })));
          if (isOpen) li.append(walk(c, p, depth + 1));
          ul.append(li);
        } else {
          const on = o.selected?.() === p;
          ul.append(h('li', { role: 'treeitem' }, h('button', { type: 'button', class: `dc-node${on ? ' on' : ''}`, dataset: { path: p }, 'aria-current': on ? 'true' : null, on: { click: () => o.onOpen?.(p), contextmenu: (e) => menuFor(e, item), keydown: keyMenu(item) } }, icon('doc'), h('span', { text: c.name }))));
        }
      }
      if (node.more) ul.append(h('li', { class: 'wp-muted', text: t('devchat.tree.moreFiles', { n: node.more }) }));
      return ul;
    };
    nav.append(head, walk(tree, '', 0));
  }

  const off = net.on('live', (f) => {
    if (f?.type !== 'folder.changed' || f.data?.root !== root) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  });
  const watch = (r) => { if (r) call('folder.watch', { root: r }, { quiet: true }); };
  watch(root);
  refresh();
  return {
    refresh,
    setRoot(r) { if (r === root) return; if (root) call('folder.unwatch', { root }, { quiet: true }); root = r; open.clear(); watch(r); refresh(); },
    close() { off(); clearTimeout(timer); if (root) call('folder.unwatch', { root }, { quiet: true }); }
  };
}
