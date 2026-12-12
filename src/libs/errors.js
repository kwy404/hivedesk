// Structured errors for the engine's error log and file:line hints for the coding agent's fix loop.
// faultferry turns any thrown value (causes, AggregateError, custom fields, cycles) into plain JSON; stacktern
// reads stack lines of V8, Firefox and Safari into frames. Without them: a plain { name, message, code, stack }
// and a regular expression for "file:line:col".
import fs from 'node:fs';
import path from 'node:path';
import { loadLib, noteUse } from './index.js';

const MAX_LINE = 16_000;
const ROTATE_BYTES = 2 * 1024 * 1024;

function plainError(err) {
  if (err && typeof err === 'object') {
    const out = { name: String(err.name || 'Error'), message: String(err.message ?? '').slice(0, 2000) };
    if (err.code !== undefined) out.code = String(err.code);
    if (typeof err.stack === 'string') out.stack = err.stack.slice(0, 6000);
    if (err.cause !== undefined) out.cause = plainError(err.cause);
    return out;
  }
  return { name: 'Error', message: String(err).slice(0, 2000) };
}

const FRAME_RE = /(?:\(|\s|^|@)((?:[A-Za-z]:)?[^\s():@'"`]+\.[A-Za-z0-9]{1,6}):(\d+)(?::(\d+))?/;

function frameOf(f) {
  return { fn: f.functionName || null, file: f.fileName || null, line: f.lineNumber ?? null, col: f.columnNumber ?? null };
}

/** The stack frames of an error (top first, at most 12), with stacktern or the fallback. */
export async function framesOf(err) {
  const st = await loadLib('stacktern');
  const stack = typeof err?.stack === 'string' ? err.stack : '';
  if (!stack) return [];
  if (st?.parse) {
    try { noteUse('stacktern', 'error frames'); return st.parse(stack).filter((f) => !f.isNative && f.fileName).slice(0, 12).map(frameOf); } catch { /* fall back */ }
  }
  const out = [];
  for (const line of stack.split('\n').slice(1)) {
    const m = FRAME_RE.exec(line);
    if (m) out.push({ fn: (/at\s+(?:async\s+)?([^\s(]+)\s+\(/.exec(line) || [])[1] || null, file: m[1], line: Number(m[2]), col: m[3] ? Number(m[3]) : null });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * One error as a structured record: { at, where, error (faultferry wire format or a plain copy), frames, context }.
 * @param {unknown} err
 * @param {{ where?: string, context?: object }} [o]
 */
export async function errorRecord(err, o = {}) {
  const ff = await loadLib('faultferry');
  let error;
  if (ff?.serialize) {
    try { error = ff.serialize(err, { maxDepth: 6, maxLength: 4000, maxItems: 50 }); noteUse('faultferry', o.where || 'error'); } catch { error = plainError(err); }
  } else error = plainError(err);
  return { at: new Date().toISOString(), where: String(o.where || 'engine'), error, frames: await framesOf(err), ...(o.context ? { context: o.context } : {}) };
}

/** Turns a record back into an Error (faultferry deserialize, or a plain Error). */
export async function errorFromRecord(rec) {
  const ff = await loadLib('faultferry');
  if (ff?.deserialize) { try { return ff.deserialize(rec.error); } catch { /* plain */ } }
  return Object.assign(new Error(rec?.error?.message || 'error'), { name: rec?.error?.name || 'Error' });
}

const logs = new Map();

/**
 * The engine's error log: <home>/logs/errors.jsonl, one JSON record per line, rotated at 2 MB (errors.1.jsonl),
 * plus the last records in memory. `line` (optional) also gets a one line summary for the console log.
 * @param {{ home: string, line?: (s: string) => void, keep?: number }} o
 */
export function errorLog(o) {
  const key = path.resolve(o.home);
  if (logs.has(key)) { const l = logs.get(key); if (o.line) l.line = o.line; return l; }
  const dir = path.join(key, 'logs');
  const file = path.join(dir, 'errors.jsonl');
  const ring = [];
  const keep = o.keep ?? 100;
  const api = {
    file,
    line: o.line || null,
    /** Records one error; never throws. Resolves to the record. */
    async record(where, err, context) {
      let rec;
      try { rec = await errorRecord(err, { where, context }); } catch { rec = { at: new Date().toISOString(), where, error: plainError(err), frames: [] }; }
      ring.push(rec);
      if (ring.length > keep) ring.shift();
      try {
        fs.mkdirSync(dir, { recursive: true });
        try { if (fs.statSync(file).size > ROTATE_BYTES) fs.renameSync(file, path.join(dir, 'errors.1.jsonl')); } catch { /* new file */ }
        let text = JSON.stringify(rec);
        if (text.length > MAX_LINE) text = JSON.stringify({ ...rec, error: plainError(err) }).slice(0, MAX_LINE);
        fs.appendFileSync(file, text + '\n');
      } catch { /* a read only home: the memory copy stays */ }
      try {
        const top = rec.frames.find((f) => f.file && !/node_modules|^node:/.test(f.file));
        api.line?.(`error in ${where}: ${rec.error?.message || rec.error?.name}${top ? ` (${top.file}:${top.line})` : ''}`);
      } catch { /* the console log is best effort */ }
      return rec;
    },
    /** The last n records of this engine run, newest last. */
    recent(n = 20) { return ring.slice(-Math.max(1, Math.min(n, keep))); }
  };
  logs.set(key, api);
  return api;
}

// Locations in tool output that are not JS stack lines: compilers, linters and other languages.
const LOCATION_PATTERNS = [
  /(?:^|[\s(\[])(?:file:\/\/)?((?:[A-Za-z]:)?[\w./\\@+~-]+\.[A-Za-z0-9]{1,6}):(\d+)(?::(\d+))?/g, // a.ts:12:5, file:///x/a.js:3
  /(?:^|[\s])((?:[A-Za-z]:)?[\w./\\@+~-]+\.[A-Za-z0-9]{1,6})\((\d+),(\d+)\)/g, // tsc: a.ts(12,5)
  /File "([^"]+)", line (\d+)/g // Python tracebacks
];

/**
 * The files and lines a failing command points at (stack frames first, then compiler and linter lines),
 * relative to `root` and only for files that exist inside it. At most `max`, without repeats.
 * @param {string} output
 * @param {{ root?: string, max?: number }} [o]
 * @returns {Promise<Array<{ file: string, line: number, col: number | null, fn?: string | null }>>}
 */
export async function failurePlaces(output, o = {}) {
  const text = String(output || '').slice(0, 200_000);
  const max = o.max ?? 8;
  const root = o.root ? path.resolve(o.root) : null;
  const found = [];
  const seen = new Set();
  const add = (file, line, col, fn) => {
    if (!file || !Number.isFinite(line) || line <= 0 || found.length >= max) return;
    let f = String(file).replace(/^file:\/\//, '');
    if (/^\/[A-Za-z]:\//.test(f)) f = f.slice(1);
    if (/(^|[\\/])node_modules[\\/]|^node:|^internal\//.test(f)) return;
    if (root) {
      const abs = path.resolve(root, f);
      if (abs !== root && !abs.startsWith(root + path.sep)) return;
      if (!fs.existsSync(abs)) return;
      f = path.relative(root, abs).split(path.sep).join('/');
    }
    const k = `${f}:${line}`;
    if (seen.has(k)) return;
    seen.add(k);
    found.push({ file: f, line, col: Number.isFinite(col) ? col : null, ...(fn ? { fn } : {}) });
  };
  const st = await loadLib('stacktern');
  if (st?.parseFrame) {
    let used = false;
    for (const line of text.split(/\r?\n/)) {
      if (!/^\s+at\s|@/.test(line)) continue;
      let fr = null;
      try { fr = st.parseFrame(line); } catch { fr = null; }
      if (fr && fr.fileName && !fr.isNative) { add(fr.fileName, fr.lineNumber, fr.columnNumber, fr.functionName); used = true; }
    }
    if (used) noteUse('stacktern', 'fix loop places');
  }
  for (const re of LOCATION_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) && found.length < max) add(m[1], Number(m[2]), m[3] ? Number(m[3]) : NaN);
  }
  return found;
}
