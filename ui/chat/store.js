// The conversation list of Chat mode, saved on this device only (IndexedDB, with a memory fallback when the
// browser has none, for example in a private window). One record per conversation, messages inside.
//   { id, title, titled, task, created, updated, messages: [{ id, role, content, ts, files?, images?, attachments?, error?, stopped? }] }

const DB = 'hivedesk-chat';
const STORE = 'conversations';
let dbp = null;
const mem = new Map();

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      if (!globalThis.indexedDB) return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbp;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const wrap = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export const newId = (p = 'c') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Every conversation, newest first, without changing them. */
export async function list() {
  const db = await open();
  const all = db ? await tx(db, 'readonly', (s) => wrap(s.getAll())) : [...mem.values()];
  return (all || []).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated - a.updated);
}

export async function get(id) {
  const db = await open();
  return db ? tx(db, 'readonly', (s) => wrap(s.get(id))) : mem.get(id) || null;
}

/** Saves a conversation (a structured clone: the caller may keep editing its object). */
export async function put(conv) {
  const rec = JSON.parse(JSON.stringify(conv));
  const db = await open();
  if (db) {
    try { await tx(db, 'readwrite', (s) => wrap(s.put(rec))); return; } catch (err) { console.warn('[hivedesk] chat not saved', err?.message); }
  }
  mem.set(rec.id, rec);
}

export async function remove(id) {
  const db = await open();
  if (db) await tx(db, 'readwrite', (s) => wrap(s.delete(id)));
  mem.delete(id);
}

export async function clearAll() {
  const db = await open();
  if (db) await tx(db, 'readwrite', (s) => wrap(s.clear()));
  mem.clear();
}

/** Groups for the side list: today, yesterday, the last 7 days, the last 30 days, older. */
export function groupOf(ts, now = Date.now()) {
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (ts >= start) return 'today';
  if (ts >= start - 864e5) return 'yesterday';
  if (ts >= start - 7 * 864e5) return 'week';
  if (ts >= start - 30 * 864e5) return 'month';
  return 'older';
}

/** Conversations whose title or text has every word of the query (accents and case ignored). */
export function search(convs, q) {
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return convs;
  return convs.filter((c) => {
    const hay = fold(`${c.title} ${(c.messages || []).map((m) => m.content).join(' ')}`);
    return words.every((w) => hay.includes(w));
  });
}
