// Self-repair: reads the app's own error log (<home>/logs/errors.jsonl, src/libs/errors.js), groups the errors,
// and for one group asks the model for a fix: an explanation, a search and replace edit of the file at the top
// of the stack, and a test that shows the bug. The edit is checked against the real file with fast apply and
// turned into a unified diff; the test is run against the current code to see that it reproduces the error.
// The proposal is saved for the person to read and apply: the app NEVER applies a patch to its own code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyEdit } from '../fastcode/apply.js';
import { unifiedDiff } from '../tools/diff.js';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PATCH_SCHEMA = {
  type: 'object',
  properties: {
    explanation: { type: 'string' },
    file: { type: 'string' },
    search: { type: 'string' },
    replace: { type: 'string' },
    test: { type: 'string' }
  },
  required: ['explanation', 'file', 'search', 'replace', 'test']
};

/** Reads the error records (newest last). */
export function readErrors(home, max = 500) {
  const out = [];
  for (const name of ['errors.1.jsonl', 'errors.jsonl']) {
    let text = '';
    try { text = fs.readFileSync(path.join(home, 'logs', name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* a cut line */ }
    }
  }
  return out.slice(-max);
}

/** The app file of a frame (inside the app folder, not node_modules), relative, or null. */
export function appFile(file, root = APP_ROOT) {
  if (!file) return null;
  let f = String(file).replace(/^file:\/\//, '');
  if (/^\/[A-Za-z]:\//.test(f)) f = f.slice(1);
  const abs = path.resolve(f);
  const rel = path.relative(root, abs).replace(/\\/g, '/');
  if (rel.startsWith('..') || path.isAbsolute(rel) || /node_modules|^ui\/vendor|^ui\/editor\/v/.test(rel)) return null;
  return rel;
}

/**
 * Groups errors by where they happened, the message and the first app frame.
 * @returns {Array<{ key: string, where: string, message: string, file: string | null, line: number | null, count: number, last: string, record: object }>}
 */
export function groupErrors(records, root = APP_ROOT) {
  const groups = new Map();
  for (const r of records) {
    const msg = String(r?.error?.message || r?.error?.name || 'error').replace(/\d+/g, 'N').slice(0, 160);
    const top = (r.frames || []).map((f) => ({ ...f, rel: appFile(f.file, root) })).find((f) => f.rel) || null;
    const key = `${r.where}|${msg}|${top ? `${top.rel}:${top.line}` : ''}`;
    const g = groups.get(key) || { key, where: String(r.where || 'engine'), message: String(r?.error?.message || '').slice(0, 300), file: top?.rel || null, line: top?.line ?? null, count: 0, last: r.at, record: r };
    g.count++;
    g.last = r.at;
    g.record = r;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || String(b.last).localeCompare(String(a.last)));
}

/** Lines around a place of a file, numbered. */
export function excerpt(text, line, around = 30) {
  const lines = String(text).split('\n');
  const from = Math.max(0, (line || 1) - 1 - around);
  return lines.slice(from, (line || 1) + around).map((l, i) => `${from + i + 1}| ${l}`).join('\n');
}

/** Runs a node:test file; resolves { ran, failed, output }. */
export function runTest(file, o = {}) {
  return new Promise((resolve) => {
    (o.execFile || execFile)(process.execPath, ['--test', file], { cwd: o.cwd || APP_ROOT, timeout: o.timeoutMs ?? 30000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      resolve({ ran: true, failed: !!err, output: `${stdout || ''}${stderr || ''}`.slice(-3000) });
    });
  });
}

/**
 * Proposes a patch for one error group.
 * @param {{ group: ReturnType<typeof groupErrors>[number], turn: Function, root?: string, dir: string, read?: (rel: string) => string | null, run?: typeof runTest, meter?: any, signal?: AbortSignal }} o
 * @returns {Promise<{ id: string, status: 'proposed'|'no_patch', explanation: string, file?: string, diff?: string, test?: string, reproduced?: boolean | null, why?: string }>}
 */
export async function proposeRepair(o) {
  const root = o.root || APP_ROOT;
  const read = o.read || ((rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } });
  const g = o.group;
  const id = `r${Date.now().toString(36)}`;
  const source = g.file ? read(g.file) : null;
  if (!source) return save(o.dir, { id, at: Date.now(), group: g.key, status: 'no_patch', explanation: '', why: 'the error does not point at a file of the app' });
  o.meter?.turn();
  const r = await o.turn({
    workerId: 'evolve', purpose: 'repair', noRetry: true, signal: o.signal,
    messages: [
      { role: 'system', content: 'You fix a bug in a Node.js app. Give a short explanation, one search and replace edit of the file (search copied exactly from the file), and a node:test test file (ESM, import from the file by a path relative to the app folder starting with ./) that fails now and passes after the fix. Reply with JSON only.' },
      { role: 'user', content: `Error in ${g.where}: ${g.message}\nSeen ${g.count} times.\nStack:\n${(g.record.frames || []).slice(0, 8).map((f) => `  at ${f.fn || '?'} (${appFile(f.file, root) || f.file}:${f.line})`).join('\n')}\n${g.record.context ? `Context: ${JSON.stringify(g.record.context).slice(0, 600)}\n` : ''}\nFile ${g.file}:\n${excerpt(source, g.line)}` }
    ],
    options: { schema: PATCH_SCHEMA, maxTokens: 1800, temperature: 0.2, profile: 'think' }
  });
  const j = r?.json || {};
  const file = String(j.file || g.file).replace(/\\/g, '/').replace(/^\.\//, '');
  const before = file === g.file ? source : read(file);
  if (before == null || file.startsWith('..')) return save(o.dir, { id, at: Date.now(), group: g.key, status: 'no_patch', explanation: String(j.explanation || ''), why: 'the patch names a file that is not in the app' });
  const applied = applyEdit(before, String(j.search || ''), String(j.replace || ''));
  if (!applied.ok) return save(o.dir, { id, at: Date.now(), group: g.key, status: 'no_patch', explanation: String(j.explanation || ''), why: `the edit does not fit the file: ${applied.error}` });
  const diff = unifiedDiff(file, before, applied.text);
  const test = String(j.test || '');
  // reproduce: the test should fail on the code as it is now (it runs from a temp file, the app is not changed)
  let reproduced = null;
  if (test.trim() && o.run !== null) {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-repair-')), 'repro.test.mjs');
    fs.writeFileSync(tmp, test.replace(/from\s+(['"])\.\/(.+?)\1/g, (_m, q, p) => `from ${q}${pathToFileURL(path.join(root, p)).href}${q}`));
    try { reproduced = (await (o.run || runTest)(tmp, { cwd: root })).failed; } catch { reproduced = null; } finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
  }
  return save(o.dir, { id, at: Date.now(), group: g.key, status: 'proposed', explanation: String(j.explanation || '').slice(0, 1200), file, diff, test, reproduced, how: applied.how });
}

function save(dir, rec) {
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${rec.id}.json`), JSON.stringify(rec, null, 1));
    if (rec.diff) fs.writeFileSync(path.join(dir, `${rec.id}.diff`), rec.diff);
  }
  return rec;
}

/** The saved proposals, newest first. */
export function listRepairs(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
  return names.map((n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, 50);
}
