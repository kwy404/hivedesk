// The chat history on the phone (IndexedDB "hivedesk-chats"): one record per conversation, newest first.
// Nothing leaves the phone; "Delete" removes the record.

const DB = 'hivedesk-chats';
const STORE = 'chats';
export const MAX_CHATS = 300;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('updatedAt', 'updatedAt');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('IndexedDB is not available'));
  });
}

async function tx(mode, fn) {
  const d = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
    });
  } finally {
    d.close();
  }
}

/** A title from the first question: its first line, at most 60 characters. */
export function titleOf(text) {
  const line = String(text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}...` : line;
}

export const newChat = () => ({ id: `ch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: [] });

/** Every conversation without its messages, newest first. */
export async function list() {
  const all = (await tx('readonly', (s) => s.getAll()).catch(() => [])) || [];
  return all.sort((a, b) => b.updatedAt - a.updatedAt).map(({ messages, ...rest }) => ({ ...rest, count: messages?.length || 0 }));
}

export const load = (id) => tx('readonly', (s) => s.get(id)).catch(() => null);

export async function save(chat) {
  if (!chat.messages.length) return;
  chat.updatedAt = Date.now();
  if (!chat.title) chat.title = titleOf(chat.messages.find((m) => m.role === 'user')?.content);
  // Pictures are kept as data URLs; drop the pending flags before storing.
  const clean = { ...chat, messages: chat.messages.map(({ pending, ...m }) => m) };
  await tx('readwrite', (s) => s.put(clean));
  const all = await list();
  for (const old of all.slice(MAX_CHATS)) await remove(old.id);
}

export const remove = (id) => tx('readwrite', (s) => s.delete(id)).catch(() => null);
export const clearAll = () => tx('readwrite', (s) => s.clear()).catch(() => null);
