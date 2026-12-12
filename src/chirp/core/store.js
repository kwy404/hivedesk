// Chirp persistence: small JSON files under <home>/chirp/ (one per key), JSON lines for append-only logs, and
// one snapshot per simulated day under <home>/chirp/days/<YYYY-MM-DD>.json (time travel reads them back).
// Writes are debounced and atomic (temp file then rename); without a home everything stays in memory (tests).
import fs from 'node:fs';
import path from 'node:path';

const SAFE = /^[a-z0-9][a-z0-9._-]{0,80}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/**
 * @param {{ home?: string|null, dir?: string, delayMs?: number }} o  dir overrides <home>/chirp (a branch world)
 */
export function createStore({ home = null, dir = null, delayMs = 800 } = {}) {
  const root = dir || (home ? path.join(home, 'chirp') : null);
  const cache = new Map();
  const dirty = new Set();
  const logs = new Map();
  let timer = null;

  const fileOf = (key) => {
    if (!SAFE.test(key)) throw new Error(`bad store key ${key}`);
    return root ? path.join(root, `${key}.json`) : null;
  };

  function get(key, fallback = undefined) {
    if (cache.has(key)) return cache.get(key);
    let v = fallback;
    if (root) {
      try { v = JSON.parse(fs.readFileSync(fileOf(key), 'utf8')); } catch { v = fallback; }
    }
    if (v !== undefined) cache.set(key, v);
    return v;
  }

  function set(key, value) {
    fileOf(key);
    cache.set(key, value);
    if (!root) return value;
    dirty.add(key);
    if (!timer) {
      timer = setTimeout(flush, delayMs);
      timer.unref?.();
    }
    return value;
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!root) return;
    for (const key of [...dirty]) {
      dirty.delete(key);
      try { writeAtomic(fileOf(key), JSON.stringify(cache.get(key))); } catch { /* next flush tries again */ dirty.add(key); }
    }
  }

  /** Appends one item to a JSON lines log (kept in memory too, last 2000). */
  function append(log, item) {
    fileOf(log);
    const list = logs.get(log) || [];
    list.push(item);
    if (list.length > 2000) list.splice(0, list.length - 2000);
    logs.set(log, list);
    if (root) {
      try { fs.mkdirSync(root, { recursive: true }); fs.appendFileSync(path.join(root, `${log}.jsonl`), `${JSON.stringify(item)}\n`); } catch { /* memory keeps it */ }
    }
    return item;
  }

  /** The last n items of a log. */
  function tail(log, n = 200) {
    if (!logs.has(log) && root) {
      try {
        const lines = fs.readFileSync(path.join(root, `${log}.jsonl`), 'utf8').trim().split('\n').slice(-2000);
        logs.set(log, lines.filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
      } catch { logs.set(log, []); }
    }
    return (logs.get(log) || []).slice(-n);
  }

  const days = new Map();
  /** Saves the snapshot of one simulated day. */
  function snapshot(day, data) {
    if (!DAY.test(day)) throw new Error('bad day');
    days.set(day, data);
    if (root) { try { writeAtomic(path.join(root, 'days', `${day}.json`), JSON.stringify(data)); } catch { /* memory keeps it */ } }
    return day;
  }
  function readSnapshot(day) {
    if (!DAY.test(day)) return null;
    if (days.has(day)) return days.get(day);
    if (!root) return null;
    try { return JSON.parse(fs.readFileSync(path.join(root, 'days', `${day}.json`), 'utf8')); } catch { return null; }
  }
  function listSnapshots() {
    const set = new Set(days.keys());
    if (root) { try { for (const f of fs.readdirSync(path.join(root, 'days'))) if (DAY.test(f.slice(0, 10)) && f.endsWith('.json')) set.add(f.slice(0, 10)); } catch { /* none yet */ } }
    return [...set].sort();
  }

  return { root, get, set, flush, append, tail, snapshot, readSnapshot, listSnapshots, close: flush };
}
