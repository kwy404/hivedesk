// Reviewable multi-file edits: the agent proposes changes, the person sees each file as a diff split
// into hunks and accepts or rejects every hunk on its own; only the accepted parts are written.
//
//   const set = createChangeSet({ root, id }); set.propose('src/a.js', newText);
//   set.view() -> files with hunks; set.decide(file, hunkId, 'accept' | 'reject'); await set.apply({ checkpoints });
import fs from 'node:fs';
import path from 'node:path';
import { diffLines, unifiedDiff } from '../tools/diff.js';
import { resolveInside } from './repo.js';
import { applyEdit } from '../fastcode/apply.js';

/**
 * Splits the change between two texts into hunks: each run of changed lines between unchanged
 * ones is one hunk, with up to `context` lines around it for display.
 * @returns {Array<{ id: number, oldStart: number, oldLines: number, newStart: number, newLines: number, removed: string[], added: string[], before: string[], after: string[] }>}
 */
export function computeHunks(before, after, context = 3) {
  const ops = diffLines(before ?? '', after ?? '');
  const hunks = [];
  let a = 1;
  let b = 1;
  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === ' ') { a++; b++; i++; continue; }
    const start = i;
    const h = { id: hunks.length, oldStart: a, newStart: b, removed: [], added: [], before: [], after: [] };
    while (i < ops.length && ops[i].op !== ' ') {
      if (ops[i].op === '-') { h.removed.push(ops[i].line); a++; } else { h.added.push(ops[i].line); b++; }
      i++;
    }
    h.oldLines = h.removed.length;
    h.newLines = h.added.length;
    for (let k = Math.max(0, start - context); k < start; k++) h.before.push(ops[k].line);
    for (let k = i; k < Math.min(ops.length, i + context) && ops[k].op === ' '; k++) h.after.push(ops[k].line);
    hunks.push(h);
  }
  return hunks;
}

/**
 * Builds the text with only some hunks applied.
 * @param {string} before
 * @param {string} after
 * @param {Set<number> | number[]} accepted hunk ids to take from `after`
 */
export function applyHunks(before, after, accepted) {
  const take = accepted instanceof Set ? accepted : new Set(accepted);
  const ops = diffLines(before ?? '', after ?? '');
  const total = computeHunks(before, after, 0).length;
  if (take.size === 0) return before ?? '';
  if ([...Array(total).keys()].every((k) => take.has(k))) return after ?? '';
  const out = [];
  let id = -1;
  let i = 0;
  let lastRunAtEnd = { accepted: false, atEnd: false };
  while (i < ops.length) {
    if (ops[i].op === ' ') { out.push(ops[i].line); i++; continue; }
    id++;
    const ok = take.has(id);
    while (i < ops.length && ops[i].op !== ' ') {
      if (ops[i].op === '-' && !ok) out.push(ops[i].line);
      if (ops[i].op === '+' && ok) out.push(ops[i].line);
      i++;
    }
    lastRunAtEnd = { accepted: ok, atEnd: i >= ops.length };
  }
  const endsWithNl = (t) => !t || t.endsWith('\n');
  const finalNl = lastRunAtEnd.atEnd ? endsWithNl(lastRunAtEnd.accepted ? after : before) : endsWithNl(before);
  return out.join('\n') + (out.length && finalNl ? '\n' : '');
}

let seq = 0;

/**
 * A set of proposed changes to files of one project.
 * @param {{ root: string, id?: string, title?: string }} o
 */
export function createChangeSet(o) {
  const id = o.id || `cs_${Date.now().toString(36)}_${(++seq).toString(36)}`;
  /** @type {Map<string, { path: string, before: string | null, after: string | null, decisions: Map<number, 'accept' | 'reject'> }>} */
  const files = new Map();
  let applied = null;

  const read = (rel) => {
    const abs = resolveInside(o.root, rel);
    try { return fs.readFileSync(abs, 'utf8'); } catch { return null; }
  };

  const set = {
    id,
    title: o.title || '',
    /** Proposes the new full text of a file (null deletes it). Proposing again replaces the earlier proposal. */
    propose(rel, after, { before } = {}) {
      const p = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
      resolveInside(o.root, p);
      const cur = files.get(p);
      const base = cur ? cur.before : before !== undefined ? before : read(p);
      if (base === after) { files.delete(p); return null; }
      files.set(p, { path: p, before: base, after, decisions: new Map() });
      return set.fileView(p);
    },
    /**
     * Proposes an exact search and replace inside a file (the text must appear once).
     * @returns {{ ok: boolean, error?: string }}
     */
    proposeEdit(rel, search, replace) {
      const p = String(rel).replace(/\\/g, '/');
      const cur = files.get(p);
      const text = cur ? cur.after : read(p);
      if (text == null) return { ok: false, error: `${p} does not exist` };
      const n = text.split(search).length - 1;
      if (search && n === 0) {
        // fast apply: the same lines with another indent or a small copying slip still land (src/fastcode/apply.js)
        const r = applyEdit(text, search, replace);
        if (r.ok) { set.propose(p, r.text); return { ok: true, how: r.how }; }
      }
      if (!search || n === 0) return { ok: false, error: `the text to replace was not found in ${p}; read the file again and copy it exactly` };
      if (n > 1) return { ok: false, error: `the text to replace appears ${n} times in ${p}; include more surrounding lines so it is unique` };
      set.propose(p, text.replace(search, () => replace));
      return { ok: true };
    },
    /** The current proposed text of a file (or what is on disk). */
    current(rel) {
      const f = files.get(rel);
      return f ? f.after : read(rel);
    },
    fileView(rel) {
      const f = files.get(rel);
      if (!f) return null;
      const hunks = computeHunks(f.before ?? '', f.after ?? '').map((h) => ({ ...h, state: f.decisions.get(h.id) || 'pending' }));
      const kind = f.before == null ? 'new' : f.after == null ? 'deleted' : 'modified';
      return { path: f.path, kind, hunks, added: hunks.reduce((s, h) => s + h.newLines, 0), removed: hunks.reduce((s, h) => s + h.oldLines, 0), patch: unifiedDiff(f.path, f.before, f.after) };
    },
    view() {
      return { id, title: set.title, applied, files: [...files.keys()].map((p) => set.fileView(p)) };
    },
    get size() { return files.size; },
    paths: () => [...files.keys()],
    /** Accepts or rejects one hunk, or every hunk of a file when hunk is omitted. */
    decide(rel, hunk, decision) {
      const f = files.get(rel);
      if (!f) throw Object.assign(new Error(`no proposed change to ${rel}`), { code: 'not_found' });
      if (!['accept', 'reject', 'pending'].includes(decision)) throw Object.assign(new Error('decision must be accept or reject'), { code: 'bad_request' });
      const ids = hunk === undefined || hunk === null ? computeHunks(f.before ?? '', f.after ?? '', 0).map((h) => h.id) : [Number(hunk)];
      for (const h of ids) {
        if (decision === 'pending') f.decisions.delete(h); else f.decisions.set(h, decision);
      }
      return set.fileView(rel);
    },
    decideAll(decision) {
      for (const p of files.keys()) set.decide(p, null, decision);
      return set.view();
    },
    /**
     * Writes the accepted hunks (pending ones count as `pendingAs`, accept by default in act mode).
     * A checkpoint of every touched file is taken first when a checkpoint store is given.
     * @returns {Promise<{ written: string[], deleted: string[], skipped: string[], checkpoint?: string }>}
     */
    async apply({ checkpoints, pendingAs = 'reject', label } = {}) {
      const plan = [];
      for (const f of files.values()) {
        const ids = computeHunks(f.before ?? '', f.after ?? '', 0).map((h) => h.id);
        const take = ids.filter((h) => (f.decisions.get(h) || pendingAs) === 'accept');
        if (!take.length) {
          // Nothing taken: the file must hold its original text (in live mode the disk has the new one).
          const disk = read(f.path);
          if (disk === f.before) plan.push({ f, skip: true });
          else plan.push({ f, restore: true });
          continue;
        }
        if (f.after == null) { plan.push({ f, del: take.length === ids.length }); continue; }
        plan.push({ f, text: applyHunks(f.before ?? '', f.after, take) });
      }
      const touched = plan.filter((x) => !x.skip).map((x) => x.f.path);
      let checkpoint;
      if (checkpoints && touched.length) checkpoint = (await checkpoints.create(touched, { label: label || set.title || 'changes' })).id;
      const out = { written: [], deleted: [], skipped: [] };
      for (const x of plan) {
        const abs = resolveInside(o.root, x.f.path);
        if (x.skip) { out.skipped.push(x.f.path); continue; }
        if (x.restore) {
          if (x.f.before == null) { try { fs.rmSync(abs); } catch { /* already gone */ } out.deleted.push(x.f.path); } else {
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, x.f.before);
            out.written.push(x.f.path);
          }
          continue;
        }
        if (x.f.after == null) {
          if (x.del) { try { fs.rmSync(abs); } catch { /* already gone */ } out.deleted.push(x.f.path); } else out.skipped.push(x.f.path);
          continue;
        }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, x.text);
        out.written.push(x.f.path);
      }
      applied = { at: new Date().toISOString(), ...out, ...(checkpoint ? { checkpoint } : {}) };
      return applied;
    },
    clear() { files.clear(); applied = null; }
  };
  return set;
}
