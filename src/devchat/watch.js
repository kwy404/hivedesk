// Live file watcher of an opened folder: changes made outside HiveDesk (another editor, git, a build) show in the
// file tree and the open file at once. fs.watch with recursive (Windows, macOS, Linux on Node 20 and newer),
// else a light poll of the tree. Ignores .git, node_modules, .hivedesk and the top level names in .gitignore.
// Changes come in short batches: [{ type: 'add'|'change'|'remove', path }].
import fs from 'node:fs';
import path from 'node:path';

const ALWAYS = new Set(['.git', 'node_modules', '.hivedesk', '.DS_Store', '__pycache__', '.venv', 'dist', '.next', '.cache']);
const MAX_POLL = 5000;

/** Names to skip: the fixed ones plus plain top level entries of .gitignore ("build/", "out", "*.log" is skipped). */
export function ignoredNames(root) {
  const set = new Set(ALWAYS);
  try {
    for (const raw of fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/)) {
      const l = raw.trim().replace(/^\/+/, '').replace(/\/+$/, '');
      if (l && !l.startsWith('#') && !l.startsWith('!') && !/[*?[\]/]/.test(l)) set.add(l);
    }
  } catch { /* no .gitignore */ }
  return set;
}

export const isIgnored = (rel, names) => String(rel).split(/[\\/]/).some((p) => names.has(p));

function snapshot(root, names) {
  const map = new Map();
  const walk = (dir, depth) => {
    if (map.size > MAX_POLL || depth > 12) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (names.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (e.isDirectory()) { map.set(`${rel}/`, 0); walk(abs, depth + 1); } else {
        try { const st = fs.statSync(abs); map.set(rel, st.mtimeMs * 1000 + st.size); } catch { /* gone */ }
      }
    }
  };
  walk(root, 0);
  return map;
}

/** The changes between two snapshots. */
export function diffSnapshots(a, b) {
  const out = [];
  for (const [k, v] of b) {
    if (!a.has(k)) out.push({ type: 'add', path: k.replace(/\/$/, ''), dir: k.endsWith('/') });
    else if (a.get(k) !== v) out.push({ type: 'change', path: k });
  }
  for (const k of a.keys()) if (!b.has(k)) out.push({ type: 'remove', path: k.replace(/\/$/, ''), dir: k.endsWith('/') });
  return out;
}

const recursiveOk = () => process.platform === 'win32' || process.platform === 'darwin' || Number(process.versions.node.split('.')[0]) >= 20;

/**
 * Watches a folder.
 * @param {string} root
 * @param {(changes: Array<{ type: string, path: string }>) => void} onChanges
 * @param {{ debounceMs?: number, pollMs?: number, poll?: boolean }} [o]
 * @returns {{ mode: 'watch'|'poll', close(): void }}
 */
export function watchFolder(root, onChanges, o = {}) {
  const names = ignoredNames(root);
  const wait = o.debounceMs ?? 150;
  let pending = new Map();
  let timer = null;
  let closed = false;
  const flush = () => {
    timer = null;
    if (closed || !pending.size) return;
    const list = [...pending.values()];
    pending = new Map();
    try { onChanges(list); } catch { /* the listener must not stop the watcher */ }
  };
  // One entry per path and batch. Windows reports a new file as a rename and then a change: the batch keeps
  // "add"; a file removed and made again in one batch is a "change".
  const queue = (c) => {
    const was = pending.get(c.path);
    let next = c;
    if (was?.type === 'add' && c.type === 'change') next = was;
    else if (was?.type === 'remove' && c.type === 'add') next = { ...c, type: 'change' };
    pending.set(c.path, next);
    if (!timer) { timer = setTimeout(flush, wait); timer.unref?.(); }
  };

  if (!o.poll && recursiveOk()) {
    try {
      const w = fs.watch(root, { recursive: true }, (ev, name) => {
        if (!name) return;
        const rel = String(name).split(path.sep).join('/');
        if (isIgnored(rel, names)) return;
        let type = 'change';
        try { fs.statSync(path.join(root, rel)); if (ev === 'rename') type = 'add'; } catch { type = 'remove'; }
        queue({ type, path: rel });
      });
      w.on('error', () => { /* the folder went away */ });
      return { mode: 'watch', close() { closed = true; clearTimeout(timer); try { w.close(); } catch { /* closed */ } } };
    } catch { /* fall back to the poll */ }
  }
  let last = snapshot(root, names);
  const iv = setInterval(() => {
    const now = snapshot(root, names);
    for (const c of diffSnapshots(last, now)) queue(c);
    last = now;
  }, o.pollMs ?? 1000);
  iv.unref?.();
  return { mode: 'poll', close() { closed = true; clearInterval(iv); clearTimeout(timer); } };
}
