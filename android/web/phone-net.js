// The engine link of the desktop UI modules (ui/js/net.js useRemote) on the phone: Chirp (ui/chirp), routines
// (ui/routines) and markets (ui/markets) call net.command(type, data) as on the computer; here each command
// goes to the paired computer as the phone op of the same name (src/phone/everyday.js), and the computer's
// live frames come back as net 'live' frames. Reads are kept (a small cache in localStorage), so with the
// computer off the last values still show, marked stale with the time they were taken. Commands that only
// make sense at the computer answer phone_unsupported; with no computer and nothing cached, offline.
// Pure: link, store and now are injected (test/android/everyday.test.js).

import { OPS } from '../phone/core/grants.js';

/** Reads whose last answer is kept for offline use. */
export const CACHED = new Set([
  'chirp.state', 'chirp.feed', 'chirp.profile', 'chirp.notifications', 'chirp.trends', 'chirp.characters', 'chirp.dm.list', 'chirp.dm.open',
  'chirp.group.list', 'chirp.group.open', 'chirp.career.profile', 'chirp.career.jobs', 'chirp.photos.feed', 'chirp.photos.grid',
  'favo.state', 'favo.statement', 'favo.dashboard', 'favo.score', 'broker.portfolio', 'broker.assets', 'broker.quote',
  'routines.list', 'routines.get', 'routines.history', 'routines.templates',
  'markets.quote', 'markets.chart', 'markets.rates', 'markets.tesouro', 'markets.watch.list'
]);
export const CACHE_KEYS = 120;
export const CACHE_MAX_CHARS = 200_000;
const PREFIX = 'hd.ev.cache.';

/** The cache key of a read: the op and its data, stable key order. */
export function cacheKey(op, data) {
  const norm = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : Array.isArray(v) ? v.map(norm) : v);
  return `${op}|${JSON.stringify(norm(data || {}))}`;
}

/** A small key-value store over localStorage (or a Map in tests), oldest entries dropped past CACHE_KEYS. */
export function createCache(storage = globalThis.localStorage, now = () => Date.now()) {
  const mem = new Map();
  const ls = storage || { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const indexKey = `${PREFIX}index`;
  const readIndex = () => { try { return JSON.parse(ls.getItem(indexKey) || '[]'); } catch { return []; } };
  return {
    get(key) {
      try { const v = ls.getItem(PREFIX + key); return v ? JSON.parse(v) : null; } catch { return null; }
    },
    set(key, result) {
      let text;
      try { text = JSON.stringify({ at: now(), result }); } catch { return false; }
      if (text.length > CACHE_MAX_CHARS) return false;
      const idx = readIndex().filter((k) => k !== key);
      idx.push(key);
      while (idx.length > CACHE_KEYS) { const old = idx.shift(); try { ls.removeItem(PREFIX + old); } catch { /* fine */ } }
      try { ls.setItem(PREFIX + key, text); ls.setItem(indexKey, JSON.stringify(idx)); return true; } catch { return false; }
    },
    clear() { for (const k of readIndex()) { try { ls.removeItem(PREFIX + k); } catch { /* fine */ } } try { ls.removeItem(indexKey); } catch { /* fine */ } }
  };
}

/** A kept answer, marked as old: the object gets stale and cachedAt (and each item of a list or a quote too). */
export function staleCopy(result, at) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const out = { ...result, stale: true, offline: true, cachedAt: at };
  for (const k of ['items', 'quotes', 'series']) {
    if (Array.isArray(out[k])) out[k] = out[k].map((x) => (x && typeof x === 'object' ? { ...x, stale: true, ...(x.quote && typeof x.quote === 'object' ? { quote: { ...x.quote, stale: true } } : {}) } : x));
  }
  return out;
}

/** Codes that mean "the computer cannot be reached now": the cache may answer. */
const OFFLINE = new Set(['offline', 'timeout', 'not_paired', 'closed', 'unavailable_link']);

/**
 * @param {{ link: { state: string, paired: boolean, everyday: (op: string, a: object) => Promise<any>, allowsOp: (op: string) => boolean, on: Function },
 *   cache?: ReturnType<typeof createCache>, now?: () => number, onLive?: (type: string, data: any) => void, message?: (code: string) => string }} o
 */
export function createPhoneNet(o) {
  const cache = o.cache || createCache(undefined, o.now);
  const message = o.message || ((code) => code);
  const transport = {
    onFrame: null,
    send(frame) {
      if (!frame || frame.kind !== 'command' || typeof frame.id !== 'string') return;
      call(String(frame.type || ''), frame.data || {}).then(
        (result) => transport.onFrame?.({ kind: 'reply', id: frame.id, ok: true, result }),
        (e) => transport.onFrame?.({ kind: 'reply', id: frame.id, ok: false, error: { code: e?.code || 'failed', message: e?.message || message('failed') } })
      );
    }
  };

  /** One command: the computer when it can, else the kept answer, else a plain error. */
  async function call(op, data) {
    if (!OPS[op]?.everyday || op === 'live.on') throw Object.assign(new Error(message('phone_unsupported')), { code: 'phone_unsupported' });
    const key = CACHED.has(op) ? cacheKey(op, data) : null;
    const fromCache = (code) => {
      const hit = key ? cache.get(key) : null;
      if (hit) return staleCopy(hit.result, hit.at);
      throw Object.assign(new Error(message(code)), { code });
    };
    if (!o.link.paired) return fromCache('not_paired');
    if (o.link.state !== 'on') {
      // a reconnect is tried by the link itself; a read answers from the cache at once
      if (key && cache.get(key)) return fromCache('offline');
    }
    try {
      const result = await o.link.everyday(op, data);
      if (key) cache.set(key, result);
      return result;
    } catch (e) {
      if (OFFLINE.has(e?.code)) return fromCache('offline');
      throw Object.assign(new Error(e?.code && e.code !== 'failed' ? message(e.code) || e.message : e?.message || message('failed')), { code: e?.code || 'failed', grant: e?.grant });
    }
  }

  // live frames of the computer, as the desktop UI modules expect them
  o.link.on?.('live', (b) => {
    if (!b || typeof b.type !== 'string') return;
    transport.onFrame?.({ kind: 'live', type: b.type, data: b.data || {} });
    try { o.onLive?.(b.type, b.data || {}); } catch { /* a listener failed */ }
  });

  return { transport, call, cache };
}
