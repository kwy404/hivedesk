// A time limit for work that takes a signal (tool calls): deadlynx's withTimeout, so the work is really aborted
// when time runs out or the caller stops, and no timer or listener is left behind. Fallback: the same contract
// with a plain AbortController and setTimeout.
import { loadLib, noteUse } from './index.js';

/** A TimeoutError like the platform's (name 'TimeoutError'). */
export function timeoutError(message) {
  try { return new DOMException(message || 'The operation timed out.', 'TimeoutError'); } catch { return Object.assign(new Error(message || 'The operation timed out.'), { name: 'TimeoutError' }); }
}

export const isTimeout = (err) => err?.name === 'TimeoutError';

function fallback(fn, ms, { signal, message } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const ctrl = new AbortController();
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    const onAbort = () => { done(); ctrl.abort(signal.reason); reject(signal.reason); };
    const timer = Number.isFinite(ms) ? setTimeout(() => { const e = timeoutError(message); done(); ctrl.abort(e); reject(e); }, ms) : null;
    signal?.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(() => fn(ctrl.signal)).then((v) => { done(); resolve(v); }, (e) => { done(); reject(e); });
  });
}

/**
 * Runs fn(signal) with a time limit. Rejects with a TimeoutError (err.via says which code enforced it:
 * 'deadlynx' or 'fallback') or with the caller's abort reason.
 * @template T
 * @param {(signal: AbortSignal) => T | Promise<T>} fn
 * @param {number} ms  Infinity for no limit
 * @param {{ signal?: AbortSignal, message?: string, what?: string }} [o]
 * @returns {Promise<T>}
 */
export async function withDeadline(fn, ms, o = {}) {
  const lib = await loadLib('deadlynx');
  const via = lib?.withTimeout ? 'deadlynx' : 'fallback';
  if (via === 'deadlynx') noteUse('deadlynx', o.what || 'deadline');
  try {
    return await (via === 'deadlynx' ? lib.withTimeout(fn, ms, { signal: o.signal || undefined, message: o.message }) : fallback(fn, ms, o));
  } catch (err) {
    if (isTimeout(err)) { try { err.via = via; } catch { /* a frozen error */ } }
    throw err;
  }
}
