// A lock across processes (the desktop app, a second window, the CLI) around work on one file or folder, with
// lockbadger: an atomic `<target>.lock` folder, refreshed while held, taken over when its owner died.
// Without lockbadger (or on a disk where the lock folder cannot be made) the work runs unlocked, as before.
import fs from 'node:fs';
import path from 'node:path';
import { loadLib, noteUse } from './index.js';

/**
 * Runs fn while holding the lock for `target`. fn gets { via: 'lockbadger' | 'none', waited }.
 * @template T
 * @param {string} target  the file or folder the work writes (it does not have to exist)
 * @param {(info: { via: string, waited: boolean }) => Promise<T>} fn
 * @param {{ signal?: AbortSignal, onWait?: () => void, stale?: number, what?: string }} [o]
 * @returns {Promise<T>}
 */
export async function withFileLock(target, fn, o = {}) {
  const lib = await loadLib('lockbadger');
  if (!lib?.lock || !lib?.tryLock) return fn({ via: 'none', waited: false });
  const stale = o.stale ?? 30_000;
  let release = null;
  let waited = false;
  try {
    fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
    release = await lib.tryLock(target, { stale });
    if (!release) {
      waited = true;
      o.onWait?.();
      release = await lib.lock(target, { stale, signal: o.signal });
    }
  } catch (err) {
    if (o.signal?.aborted) throw o.signal.reason ?? err;
    // A disk that cannot hold the lock folder (read only, odd network share): work unlocked, as before.
    return fn({ via: 'none', waited });
  }
  noteUse('lockbadger', `${o.what || 'lock'}${waited ? ' (waited)' : ''}`);
  try {
    return await fn({ via: 'lockbadger', waited });
  } finally {
    try { await release(); } catch { /* lost or already released: nothing left to clean */ }
  }
}
