// The conversation list of Chat mode, saved on this device only (IndexedDB, with a memory fallback when the
// browser has none, for example in a private window). One record per conversation, messages inside.
//   { id, title, titled, task, created, updated, mu, messages: [{ id, role, content, ts, u, files?, images?, attachments?, error?, stopped? }] }
// For the chats that follow the person between the phone and the computer (ui/chat/sync.js): put() stamps
// each new or changed message with u (when it was written) and the conversation's own fields with mu, and
// a delete leaves a tombstone in the "tombs" store, so the other device deletes it too.

import { stamp, convKey } from './sync.js';

const DB = 'hivedesk-chat';
const STORE = 'conversations';
const TOMBS = 'tombs';
// Projects (ui/chat/projects.js): folders of chats with shared instructions and files, on this device.
const PROJECTS = 'projects';
let dbp = null;
const mem = new Map();
const memProjects = new Map();
const memTombs = new Map();
const listeners = new Set();
const changed = (e) => { for (const fn of listeners) { try { fn(e); } catch { /* a listener */ } } };

/** Calls fn({ ids, synced }) after conversations change (synced: the change came from the other device). */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      if (!globalThis.indexedDB) return resolve(null);
      const req = indexedDB.open(DB, 3);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(TOMBS)) db.createObjectStore(TOMBS);
        if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbp;
}

function tx(db, mode, fn, name = STORE) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(name, mode);
    const s = t.objectStore(name);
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

async function write(rec) {
  const db = await open();
  if (db) {
    try { await tx(db, 'readwrite', (s) => wrap(s.put(rec))); return; } catch (err) { console.warn('[hivedesk] chat not saved', err?.message); }
  }
  mem.set(rec.id, rec);
}

async function drop(id) {
  const db = await open();
  if (db) { try { await tx(db, 'readwrite', (s) => wrap(s.delete(id))); } catch { /* gone already */ } }
  mem.delete(id);
}

/** Saves a conversation (a structured clone: the caller may keep editing its object). */
export async function put(conv) {
  const prev = await get(conv.id).catch(() => null);
  const s = stamp(prev, JSON.parse(JSON.stringify(conv)));
  await write(s.conv);
  await addTombs(s.tombs);
  changed({ ids: [conv.id], synced: false });
}

export async function remove(id) {
  await drop(id);
  await addTombs({ [convKey(id)]: Date.now() });
  changed({ ids: [id], synced: false });
}

export async function clearAll() {
  const all = await list();
  const now = Date.now();
  const db = await open();
  if (db) await tx(db, 'readwrite', (s) => wrap(s.clear()));
  mem.clear();
  await addTombs(Object.fromEntries(all.map((c) => [convKey(c.id), now])));
  changed({ ids: all.map((c) => c.id), synced: false });
}

/** Every tombstone: { 'c:<conv>' | 'm:<conv>:<msg>': time }. */
export async function tombs() {
  const db = await open();
  if (!db) return Object.fromEntries(memTombs);
  try {
    return await tx(db, 'readonly', async (s) => {
      const [keys, vals] = await Promise.all([wrap(s.getAllKeys()), wrap(s.getAll())]);
      return Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
    }, TOMBS);
  } catch {
    return Object.fromEntries(memTombs);
  }
}

/** Adds tombstones (newer wins). Tombstones older than 180 days are dropped: every device has synced by then. */
export async function addTombs(t) {
  const entries = Object.entries(t || {}).filter(([, v]) => Number(v) > 0);
  if (!entries.length) return;
  const old = Date.now() - 180 * 864e5;
  const db = await open();
  if (db) {
    try {
      await tx(db, 'readwrite', async (s) => {
        for (const [k, v] of entries) {
          const have = await wrap(s.get(k));
          if (!(Number(have) >= Number(v))) s.put(Number(v), k);
        }
        const keys = await wrap(s.getAllKeys());
        const vals = await wrap(s.getAll());
        keys.forEach((k, i) => { if (Number(vals[i]) < old) s.delete(k); });
      }, TOMBS);
      return;
    } catch { /* memory below */ }
  }
  for (const [k, v] of entries) if (!(memTombs.get(k) >= Number(v))) memTombs.set(k, Number(v));
}

/** Saves a conversation that came from the other device, as it is (no new stamps). */
export async function putSynced(conv) {
  await write(JSON.parse(JSON.stringify(conv)));
  changed({ ids: [conv.id], synced: true });
}

/** Removes a conversation the other device deleted. */
export async function removeSynced(id) {
  await drop(id);
  changed({ ids: [id], synced: true });
}

/* ---------- projects ---------- */

/** Every project, newest first. */
export async function listProjects() {
  const db = await open();
  let all = null;
  if (db) { try { all = await tx(db, 'readonly', (s) => wrap(s.getAll()), PROJECTS); } catch { all = null; } }
  return (all || [...memProjects.values()]).sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

export async function putProject(p) {
  const rec = JSON.parse(JSON.stringify({ ...p, updated: Date.now() }));
  const db = await open();
  if (db) { try { await tx(db, 'readwrite', (s) => wrap(s.put(rec)), PROJECTS); changed({ ids: [], projects: true, synced: false }); return rec; } catch { /* memory below */ } }
  memProjects.set(rec.id, rec);
  changed({ ids: [], projects: true, synced: false });
  return rec;
}

export async function removeProject(id) {
  const db = await open();
  if (db) { try { await tx(db, 'readwrite', (s) => wrap(s.delete(id)), PROJECTS); } catch { /* gone */ } }
  memProjects.delete(id);
  changed({ ids: [], projects: true, synced: false });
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
