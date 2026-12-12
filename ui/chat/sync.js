// Chats that follow the person between the phone and the computer (no cloud: the computer's HiveDesk
// keeps the shared copy, src/sync/chats.js, and the phone reaches it over its paired, end to end encrypted
// session). The same file runs in the desktop window (ui/chat), in the Android app (copied to www/chat) and
// in the engine (imported by src/sync), so the three sides merge the same way.
//
// The rule: last writer wins, per message id. Every message carries `u`, the time it was last written
// (ui/chat/store.js stamps it); the conversation's own fields (title, pin, task, effort) carry `mu`.
// A delete leaves a tombstone ({ 'c:<conv>': time } for a conversation, { 'm:<conv>:<msg>': time } for a
// message) that beats any copy written before it and loses to a copy written after it.

/** Conversation fields that travel (the rest of a record is local, such as the open state). */
export const META = Object.freeze(['title', 'titled', 'pinned', 'task', 'effort', 'created', 'projectId', 'agentId']);
/** Size limits for what travels: a picture larger than this stays on the device it was made on. */
// messages: the newest ones of a conversation that travel (the phone session takes lists of up to 512 items).
export const LIMITS = Object.freeze({ content: 200_000, attachText: 100_000, image: 1_500_000, messages: 500 });

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** When a message was last written. */
export const msgTime = (m) => num(m?.u) || num(m?.ts);
/** When the conversation's own fields were last written. */
export const metaTime = (c) => num(c?.mu) || num(c?.created) || num(c?.updated);
/** The newest write anywhere in the conversation. */
export function convTime(c) {
  let t = metaTime(c);
  for (const m of c?.messages || []) t = Math.max(t, msgTime(m));
  return t;
}

export const convKey = (id) => `c:${id}`;
export const msgKey = (convId, msgId) => `m:${convId}:${msgId}`;

/** A message as it travels: no transient fields, long texts cut, big inline pictures left out. */
export function cleanMessage(m) {
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id) return null;
  const { streaming, thinking, thinkStart, ...rest } = m;
  const out = { ...rest, content: typeof m.content === 'string' ? m.content.slice(0, LIMITS.content) : '' };
  if (Array.isArray(m.images)) out.images = m.images.filter((im) => !(typeof im?.url === 'string' && im.url.startsWith('data:') && im.url.length > LIMITS.image) && !(typeof im?.dataUrl === 'string' && im.dataUrl.length > LIMITS.image));
  if (Array.isArray(m.attachments)) out.attachments = m.attachments.map((a) => (typeof a?.text === 'string' ? { ...a, text: a.text.slice(0, LIMITS.attachText) } : a));
  // A file made by an answer is a blob on the device that made it: only its name and size travel.
  if (Array.isArray(m.files)) out.files = m.files.map(({ blob, ...f }) => f);
  return out;
}

/** A conversation as it travels. */
export function cleanConv(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) return null;
  const out = { id: c.id, updated: num(c.updated), mu: metaTime(c) };
  for (const k of META) if (c[k] !== undefined) out[k] = c[k];
  out.messages = (Array.isArray(c.messages) ? c.messages : []).map(cleanMessage).filter(Boolean).slice(-LIMITS.messages);
  return out;
}

/** Newer wins per key. */
export function mergeTombs(...all) {
  const out = {};
  for (const t of all) for (const [k, v] of Object.entries(t || {})) if (num(v) > num(out[k])) out[k] = num(v);
  return out;
}

/**
 * Merges two copies of one conversation (either may be null) under the tombstones. Returns the merged
 * conversation, or null when a delete wins (a conversation deleted after its last write anywhere).
 */
export function mergeConv(a, b, tombs = {}) {
  const x = a ? cleanConv(a) : null;
  const y = b ? cleanConv(b) : null;
  if (!x && !y) return null;
  const id = (x || y).id;
  const metaFrom = !x ? y : !y ? x : metaTime(y) > metaTime(x) ? y : x;
  const msgs = new Map();
  for (const m of [...(x?.messages || []), ...(y?.messages || [])]) {
    const have = msgs.get(m.id);
    // Same time on both sides: the longer text wins (a finished answer over a cut one), then the lower JSON.
    if (!have || msgTime(m) > msgTime(have) || (msgTime(m) === msgTime(have) && (String(m.content).length > String(have.content).length || (String(m.content).length === String(have.content).length && JSON.stringify(m) < JSON.stringify(have))))) msgs.set(m.id, m);
  }
  const messages = [...msgs.values()]
    .filter((m) => !(num(tombs[msgKey(id, m.id)]) >= msgTime(m)))
    .sort((p, q) => num(p.ts) - num(q.ts) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
  const out = { id, ...Object.fromEntries(META.filter((k) => metaFrom[k] !== undefined).map((k) => [k, metaFrom[k]])), mu: metaTime(metaFrom), messages };
  out.updated = Math.max(num(x?.updated), num(y?.updated), convTime(out));
  if (num(tombs[convKey(id)]) >= convTime(out)) return null;
  return out;
}

/** True when two conversations hold the same synced content. */
export const sameConv = (a, b) => JSON.stringify(a ? cleanConv(a) : null) === JSON.stringify(b ? cleanConv(b) : null);

/**
 * What changed in a conversation between the stored copy and the one being saved, for the store: messages
 * new or changed get `u = now`, removed ones a tombstone, changed own fields `mu = now`.
 * @returns {{ conv: any, tombs: Record<string, number> }}
 */
export function stamp(prev, next, now = Date.now()) {
  const old = new Map((prev?.messages || []).map((m) => [m.id, m]));
  const bare = (m) => { const { u, streaming, thinking, thinkStart, ...r } = m || {}; return JSON.stringify(r); };
  const messages = (next.messages || []).map((m) => {
    const o = m?.id ? old.get(m.id) : null;
    if (o && bare(o) === bare(m)) return { ...m, u: msgTime(o) || now };
    return { ...m, u: now };
  });
  const tombs = {};
  const keep = new Set(messages.map((m) => m.id));
  for (const id of old.keys()) if (!keep.has(id)) tombs[msgKey(next.id, id)] = now;
  const metaChanged = !prev || META.some((k) => k !== 'created' && JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
  const mu = metaChanged ? now : metaTime(prev) || now;
  return { conv: { ...next, mu, messages }, tombs };
}

/** Cuts a list into batches whose JSON stays under `max` characters (one item larger than that goes alone). */
export function batches(items, max = 600_000, maxItems = 200) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const it of items) {
    const n = JSON.stringify(it).length + 1;
    if (cur.length && (size + n > max || cur.length >= maxItems)) { out.push(cur); cur = []; size = 0; }
    cur.push(it);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * The device side of chat sync: sends what changed here since the last sync, then takes what changed on the
 * computer since the last cursor and merges it into the local store.
 * @param {{ store: { list: () => Promise<any[]>, get: (id: string) => Promise<any>, tombs: () => Promise<Record<string, number>>,
 *     putSynced: (c: any) => Promise<void>, removeSynced: (id: string) => Promise<void>, addTombs: (t: Record<string, number>) => Promise<void> },
 *   transport: { push: (d: { convs: any[], tombs: Record<string, number> }) => Promise<any>, pull: (d: { since: number }) => Promise<{ convs: any[], tombs: Record<string, number>, seq: number, more?: boolean }> },
 *   state: { get: () => Promise<{ cursor?: number, pushed?: number }>, set: (s: { cursor: number, pushed: number }) => Promise<void> },
 *   now?: () => number, batchChars?: number }} o
 */
export function createChatSync(o) {
  const now = o.now || (() => Date.now());
  let running = null;

  async function run() {
    const st = (await o.state.get()) || {};
    const pushedBefore = num(st.pushed);
    let cursor = num(st.cursor);
    const started = now();
    // 1. Up: every conversation written since the last push (whole, the computer merges per message) and the new tombstones.
    const local = await o.store.list();
    const tombs = (await o.store.tombs()) || {};
    const upConvs = local.filter((c) => convTime(c) > pushedBefore || num(c.updated) > pushedBefore).map(cleanConv).filter(Boolean);
    const upTombs = Object.fromEntries(Object.entries(tombs).filter(([, t]) => num(t) > pushedBefore));
    let sent = 0;
    const parts = batches(upConvs, o.batchChars);
    if (!parts.length && Object.keys(upTombs).length) parts.push([]);
    for (let i = 0; i < parts.length; i++) {
      await o.transport.push({ convs: parts[i], tombs: i === 0 ? upTombs : {} });
      sent += parts[i].length;
    }
    // 2. Down: what the computer has that changed since the cursor.
    let got = 0;
    let removed = 0;
    for (let guard = 0; guard < 200; guard++) {
      const r = await o.transport.pull({ since: cursor });
      const allTombs = mergeTombs(await o.store.tombs(), r.tombs);
      if (r.tombs && Object.keys(r.tombs).length) await o.store.addTombs(r.tombs);
      for (const rc of r.convs || []) {
        const mine = await o.store.get(rc.id);
        const merged = mergeConv(mine, rc, allTombs);
        if (!merged) { if (mine) { await o.store.removeSynced(rc.id); removed += 1; } continue; }
        if (!sameConv(mine, merged)) { await o.store.putSynced(merged); got += 1; }
      }
      // A conversation deleted on the other side.
      for (const k of Object.keys(r.tombs || {})) {
        if (!k.startsWith('c:')) continue;
        const id = k.slice(2);
        const mine = await o.store.get(id);
        if (mine && num(allTombs[k]) >= convTime(mine)) { await o.store.removeSynced(id); removed += 1; }
      }
      // Messages deleted there and still here.
      for (const k of Object.keys(r.tombs || {})) {
        if (!k.startsWith('m:')) continue;
        const [, convId] = k.split(':');
        const mine = await o.store.get(convId);
        if (!mine) continue;
        const merged = mergeConv(mine, null, allTombs);
        if (merged && !sameConv(mine, merged)) { await o.store.putSynced(merged); got += 1; }
      }
      cursor = Math.max(cursor, num(r.seq));
      if (!r.more) break;
    }
    await o.state.set({ cursor, pushed: started });
    return { sent, got, removed, cursor };
  }

  return {
    /** One sync; a call while one runs waits for it and shares its result. */
    sync() {
      if (!running) running = run().finally(() => { running = null; });
      return running;
    },
    get busy() { return !!running; }
  };
}
