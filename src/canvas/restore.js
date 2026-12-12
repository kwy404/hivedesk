// "Restore this step" of the build timeline: puts the files of the project back as they were at one step of
// a crew job (the canvas model keeps every version the crew wrote, and the content a file had before its
// first write). Before anything changes, the current content of every file it touches is saved in
// <project>/.hivedesk/restore/<stamp>/ with a manifest, so "undo" puts the project back exactly. Files the
// model does not know the content of at that step are left alone and counted.
import fs from 'node:fs';
import path from 'node:path';

const STAMP = /^\d{8}-\d{6}-[a-z0-9]{4}$/;

const stampOf = (now = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
};

const readOrNull = (abs) => { try { return fs.statSync(abs).isFile() ? fs.readFileSync(abs, 'utf8') : null; } catch { return null; } };

/**
 * Restores the files a job touched to their content at a step.
 * @param {{ model: { timeline: Function, fileAt: Function }, root: string, resolve: (rel: string) => string,
 *   jobId?: string, seq: number }} o  resolve: a path inside the project (throws outside it)
 * @returns {{ backup: string, written: string[], removed: string[], unknown: string[], same: number }}
 */
export function restoreStep(o) {
  const tl = o.model.timeline(o.jobId);
  if (!tl.job) throw Object.assign(new Error('there is no build to restore'), { code: 'not_found' });
  const seq = Number(o.seq);
  if (!Number.isFinite(seq)) throw Object.assign(new Error('which step?'), { code: 'bad_request' });
  const plan = [];
  const unknown = [];
  let same = 0;
  for (const f of tl.files) {
    const want = o.model.fileAt(f.path, seq);
    if (want === undefined) { unknown.push(f.path); continue; }
    const abs = o.resolve(f.path);
    const now = readOrNull(abs);
    if (now === want) { same++; continue; }
    plan.push({ rel: f.path, abs, now, want });
  }
  const stamp = stampOf();
  const dir = path.join(o.root, '.hivedesk', 'restore', stamp);
  const manifest = { jobId: tl.job.id, seq, at: new Date().toISOString(), files: [] };
  fs.mkdirSync(dir, { recursive: true });
  plan.forEach((p, i) => {
    const entry = { rel: p.rel, existed: p.now !== null };
    if (p.now !== null) { entry.copy = `f${i}`; fs.writeFileSync(path.join(dir, entry.copy), p.now); }
    manifest.files.push(entry);
  });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const written = [];
  const removed = [];
  for (const p of plan) {
    if (p.want === null) { fs.rmSync(p.abs, { force: true }); removed.push(p.rel); continue; }
    fs.mkdirSync(path.dirname(p.abs), { recursive: true });
    fs.writeFileSync(p.abs, p.want);
    written.push(p.rel);
  }
  return { backup: stamp, written, removed, unknown, same };
}

/**
 * Undoes a restore: every file goes back to what it was just before it.
 * @param {{ root: string, resolve: (rel: string) => string, backup: string }} o
 * @returns {{ restored: number }}
 */
export function undoRestore(o) {
  if (!STAMP.test(String(o.backup || ''))) throw Object.assign(new Error('unknown restore'), { code: 'bad_request' });
  const dir = path.join(o.root, '.hivedesk', 'restore', o.backup);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { throw Object.assign(new Error('that restore is no longer here'), { code: 'not_found' }); }
  let restored = 0;
  for (const f of manifest.files || []) {
    const abs = o.resolve(f.rel);
    if (f.existed) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, fs.readFileSync(path.join(dir, f.copy))); } else fs.rmSync(abs, { force: true });
    restored++;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return { restored };
}
