// Checkpoints with one-click undo: before the agent changes files it saves the current content of
// each file it is about to touch (or notes that the file did not exist). Undoing a checkpoint puts
// every file touched since then back as it was at that moment. Works in any folder, git or not;
// stored under <home>/code/checkpoints/<project key>/, never inside the project.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveInside } from './repo.js';

const MAX_FILE = 4 * 1024 * 1024;
const KEEP = 200;

/** A short stable key for a project folder. */
export function projectKey(root) {
  return crypto.createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16);
}

/**
 * @param {{ root: string, home: string, now?: () => number }} o
 */
export function createCheckpoints(o) {
  const dir = path.join(o.home, 'code', 'checkpoints', projectKey(o.root));
  const now = o.now || Date.now;
  let seq = 0;

  const indexFile = path.join(dir, 'index.json');
  const loadIndex = () => {
    try { return JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { return { root: o.root, list: [] }; }
  };
  const saveIndex = (idx) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${indexFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(idx));
    fs.renameSync(tmp, indexFile);
  };

  function snapshot(rel) {
    const abs = resolveInside(o.root, rel);
    let st;
    try { st = fs.statSync(abs); } catch { return { path: rel, exists: false }; }
    if (!st.isFile()) return { path: rel, exists: false, skipped: 'not a file' };
    if (st.size > MAX_FILE) return { path: rel, exists: true, skipped: 'too large' };
    return { path: rel, exists: true, data: fs.readFileSync(abs).toString('base64') };
  }

  const api = {
    dir,
    /**
     * Saves the current state of these files.
     * @returns {Promise<{ id: string, label: string, at: string, files: string[] }>}
     */
    async create(paths, { label = 'step', step } = {}) {
      const idx = loadIndex();
      const id = `ck_${now().toString(36)}_${(++seq).toString(36)}`;
      const unique = [...new Set(paths.map((p) => String(p).replace(/\\/g, '/')))];
      const snaps = unique.map(snapshot);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, files: snaps }));
      const rec = { id, label: String(label).slice(0, 200), at: new Date(now()).toISOString(), files: unique, ...(step !== undefined ? { step } : {}) };
      idx.list.push(rec);
      while (idx.list.length > KEEP) {
        const old = idx.list.shift();
        try { fs.rmSync(path.join(dir, `${old.id}.json`)); } catch { /* gone */ }
      }
      saveIndex(idx);
      return rec;
    },
    /** Newest first. */
    list() {
      return loadIndex().list.slice().reverse();
    },
    /**
     * Puts every file touched at or after this checkpoint back as it was when it was taken.
     * A new checkpoint of the current state is taken first, so the undo can itself be undone.
     * @returns {Promise<{ restored: string[], removed: string[], redo: string }>}
     */
    async undo(id) {
      const idx = loadIndex();
      const at = idx.list.findIndex((c) => c.id === id);
      if (at < 0) throw Object.assign(new Error('that checkpoint is not there anymore'), { code: 'not_found' });
      const later = idx.list.slice(at);
      const first = new Map();
      for (const c of later) {
        let data;
        try { data = JSON.parse(fs.readFileSync(path.join(dir, `${c.id}.json`), 'utf8')); } catch { continue; }
        for (const s of data.files) if (!first.has(s.path)) first.set(s.path, s);
      }
      const redo = await api.create([...first.keys()], { label: `before undo of "${idx.list[at].label}"` });
      const out = { restored: [], removed: [], redo: redo.id };
      for (const s of first.values()) {
        if (s.skipped) continue;
        const abs = resolveInside(o.root, s.path);
        if (!s.exists) {
          try { fs.rmSync(abs); out.removed.push(s.path); } catch { /* was not created */ }
          continue;
        }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.from(s.data, 'base64'));
        out.restored.push(s.path);
      }
      return out;
    },
    /** Undoes the newest checkpoint that is not an undo itself. */
    async undoLast() {
      const last = api.list().find((c) => !c.label.startsWith('before undo of'));
      if (!last) throw Object.assign(new Error('there is nothing to undo yet'), { code: 'not_found' });
      return { checkpoint: last, ...(await api.undo(last.id)) };
    }
  };
  return api;
}
