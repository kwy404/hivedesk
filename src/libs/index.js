// The owner's small libraries (github.com/kwy404, MIT, pinned in package.json "dependencies"). Every one is
// loaded lazily with import() the first time it is needed, and every caller has a plain fallback, so a
// missing or broken package never stops the engine: it only loses the extra precision the library adds.
// libsStatus() tells which ones are present and how often a real engine path used each (the smoke stage
// test/smoke/stages/libs.mjs asks for it through the `libs.status` command).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The runtime libraries the engine uses, with the place each one serves. */
export const RUNTIME_LIBS = [
  { name: 'deadlynx', use: 'deadlines and cancellation of tool calls (src/mcp/manager.js)' },
  { name: 'lockbadger', use: 'cross-process lock for model and runtime downloads (src/brain/models.js, src/brain/runtime.js)' },
  { name: 'faultferry', use: 'structured errors in the engine log (src/libs/errors.js)' },
  { name: 'stacktern', use: 'stack frames in the engine log and file:line hints in the coding fix loop (src/code/agent.js)' },
  { name: 'ttyhawk', use: 'color detection of the terminal setup (src/wizard/index.js)' },
  { name: '@kwy404/graphemely', use: 'safe truncation of titles with emoji (src/libs/text.js)' },
  { name: 'numberparrot', use: 'pt-BR numbers and money in spreadsheet import (src/libs/numbers.js)' }
];

const cache = new Map();
const loaded = new Map();
const uses = new Map();
const failures = new Map();
let importer = (name) => import(name);

/**
 * The library module, or null when it cannot be loaded (never throws). Cached per name.
 * @param {string} name
 * @returns {Promise<any | null>}
 */
export function loadLib(name) {
  if (!cache.has(name)) {
    cache.set(name, Promise.resolve().then(() => importer(name)).then((m) => { loaded.set(name, m); return m; }, (err) => { loaded.set(name, null); failures.set(name, String(err?.code || err?.message || err).slice(0, 200)); return null; }));
  }
  return cache.get(name);
}

/** The module if loadLib already finished with it, else undefined (null when it failed). For sync callers. */
export function libNow(name) { return loaded.get(name); }

/** Starts loading some libraries in the background (sync code then finds them with libNow). */
export function preloadLibs(names) { for (const n of names) loadLib(n); }

/** Counts one real use of a library by an engine path (shown by libsStatus). */
export function noteUse(name, what) {
  const u = uses.get(name) || { count: 0, last: null, at: 0 };
  u.count += 1;
  u.last = String(what || '').slice(0, 120);
  u.at = Date.now();
  uses.set(name, u);
}

function versionOf(name) {
  try {
    const entry = fileURLToPath(import.meta.resolve(name));
    for (let dir = path.dirname(entry), i = 0; i < 6; i++, dir = path.dirname(dir)) {
      const f = path.join(dir, 'package.json');
      if (fs.existsSync(f)) {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (j.name === name) return { version: j.version, dir };
      }
    }
  } catch { /* not installed */ }
  return { version: null, dir: null };
}

/** Which libraries are present, their versions, and how often each was used since the engine started. */
export async function libsStatus() {
  const libs = [];
  for (const l of RUNTIME_LIBS) {
    const m = await loadLib(l.name);
    const v = versionOf(l.name);
    const u = uses.get(l.name);
    libs.push({ name: l.name, use: l.use, loaded: !!m, version: v.version, dir: v.dir, error: m ? null : failures.get(l.name) || null, uses: u ? u.count : 0, last: u ? u.last : null });
  }
  return { libs };
}

/** Tests only: replace the importer (to simulate a missing package) and forget what was loaded. */
export function _setImporter(fn) {
  importer = fn || ((name) => import(name));
  cache.clear();
  loaded.clear();
  failures.clear();
  uses.clear();
}
