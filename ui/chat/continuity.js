// Continuity between the phone and the computer, the device side (the desktop window and the Android app
// both run this file; the computer's HiveDesk keeps the shared copy, src/sync/index.js):
//   chats     ui/chat/sync.js createChatSync on top of the local chat store (ui/chat/store.js)
//   settings  language and default thinking effort, last writer wins, applied on the other device
//   files     "Send to the phone / to the computer": parts of 160 KB, SHA-256 checked on arrival
// A sync runs at start, a moment after a chat is saved, when the other side says something changed, and
// every minute while connected. `call(op, args)` reaches the computer: the window maps it to sync.* engine
// commands, the phone to its session commands (sync.push, sync.pull, sync.settings, file.*).

import { createChatSync } from './sync.js';

/** File part size: its base64 stays under the 256 KB string limit of the phone session (ui/phone/core/messages.js). */
export const PART = 160 * 1024;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(bytes) {
  return hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBase64 = (s) => Uint8Array.from(atob(String(s || '')), (c) => c.charCodeAt(0));

/** The chat store module (ui/chat/store.js) in the shape createChatSync wants. */
export const storeAdapter = (store) => ({
  list: () => store.list(),
  get: (id) => store.get(id),
  tombs: () => store.tombs(),
  putSynced: (c) => store.putSynced(c),
  removeSynced: (id) => store.removeSynced(id),
  addTombs: (t) => store.addTombs(t)
});

/**
 * Sends a file to the other device through the computer's box.
 * @param {{ call: (op: 'begin'|'chunk'|'end', a: any) => Promise<any>, bytes: Uint8Array, name: string, mime?: string,
 *   onProgress?: (sent: number, total: number) => void, signal?: AbortSignal }} o
 * @returns {Promise<any>} the box entry
 */
export async function sendFile(o) {
  const bytes = o.bytes instanceof Uint8Array ? o.bytes : new Uint8Array(o.bytes);
  const b = await o.call('begin', { name: o.name, mime: o.mime || 'application/octet-stream', size: bytes.length, sha256: await sha256Hex(bytes) });
  const part = Math.min(PART, b.chunk || PART);
  for (let i = 0, index = 0; i < bytes.length; i += part, index++) {
    if (o.signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'cancelled' });
    await o.call('chunk', { fileId: b.fileId, index, data: toBase64(bytes.subarray(i, i + part)) });
    o.onProgress?.(Math.min(bytes.length, i + part), bytes.length);
  }
  return o.call('end', { fileId: b.fileId });
}

/**
 * Takes a file from the computer's box and checks it.
 * @param {{ call: (op: 'read', a: any) => Promise<any>, file: { fileId: string, size: number, sha256: string }, onProgress?: Function }} o
 * @returns {Promise<Uint8Array>}
 */
export async function receiveFile(o) {
  const out = new Uint8Array(o.file.size);
  let offset = 0;
  for (let guard = 0; guard < 1e6; guard++) {
    const r = await o.call('read', { fileId: o.file.fileId, offset, length: PART });
    const piece = fromBase64(r.data);
    out.set(piece, offset);
    offset += piece.length;
    o.onProgress?.(offset, o.file.size);
    if (r.done || !piece.length) break;
  }
  if (offset !== o.file.size || (await sha256Hex(out)) !== o.file.sha256) throw Object.assign(new Error('the file arrived damaged'), { code: 'bad_checksum' });
  return out;
}

/**
 * The settings half: { key: { v, t } } with the time each was last changed on this device.
 * @param {{ read: () => Record<string, any>, apply: (key: string, value: any) => void, load: () => Promise<any>, save: (m: any) => Promise<void>,
 *   get: () => Promise<{ settings: any }>, put: (s: any) => Promise<{ settings: any }>, now?: () => number }} o
 */
export async function syncSettings(o) {
  const now = o.now || (() => Date.now());
  const known = (await o.load()) || {};
  const current = o.read();
  const mine = {};
  for (const [k, v] of Object.entries(current)) {
    if (v === undefined || v === null) continue;
    mine[k] = known[k] && known[k].v === v ? known[k] : { v, t: now() };
  }
  const r = await o.put(mine);
  const theirs = r?.settings || {};
  const applied = [];
  for (const [k, e] of Object.entries(theirs)) {
    if (!(k in current)) continue;
    if (e.v !== current[k] && !(mine[k]?.t > e.t)) { o.apply(k, e.v); applied.push(k); }
    mine[k] = e;
  }
  await o.save(mine);
  return { applied };
}

/**
 * @param {{ store: any, call: (op: string, a?: any) => Promise<any>, state: { get: () => Promise<any>, set: (s: any) => Promise<void> },
 *   settings?: Parameters<typeof syncSettings>[0] | null, debounceMs?: number, everyMs?: number, batchChars?: number,
 *   onError?: (e: any) => void, onSynced?: (r: any) => void }} o
 *   batchChars: the most characters one push carries (the phone session takes commands up to 512 KB)
 *   call ops: 'push', 'pull' (chats); the settings half has its own get and put
 */
export function createContinuity(o) {
  const chats = createChatSync({
    store: storeAdapter(o.store),
    transport: { push: (d) => o.call('push', d), pull: (d) => o.call('pull', d) },
    state: o.state,
    batchChars: o.batchChars
  });
  let timer = null;
  let every = null;
  let off = null;
  let on = false;

  async function now() {
    if (!on) return null;
    clearTimeout(timer);
    timer = null;
    try {
      const r = await chats.sync();
      if (o.settings) r.settings = await syncSettings(o.settings);
      o.onSynced?.(r);
      return r;
    } catch (e) {
      o.onError?.(e);
      return null;
    }
  }
  const soon = (ms = o.debounceMs ?? 2500) => {
    if (!on) return;
    clearTimeout(timer);
    timer = setTimeout(now, ms);
  };

  return {
    start() {
      if (on) return this;
      on = true;
      off = o.store.onChange?.((e) => { if (!e?.synced) soon(); }) || null;
      every = setInterval(now, o.everyMs ?? 60_000);
      now();
      return this;
    },
    stop() {
      on = false;
      clearTimeout(timer);
      clearInterval(every);
      off?.();
      off = null;
    },
    /** Syncs at once (the other side said something changed, or the person asked). */
    syncNow: now,
    soon,
    get running() { return on; }
  };
}
