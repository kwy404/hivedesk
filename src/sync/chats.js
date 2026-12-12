// The computer's copy of the chats shared between this computer's window and the paired phone (no cloud).
// Every device pushes what it wrote and pulls what changed since its cursor; the merge is the one of
// ui/chat/sync.js (last writer wins per message id, tombstones for deletes), so the result does not depend
// on the order the devices sync in. Each stored conversation and tombstone carries the sequence number of
// the push that changed it: a cursor is just the last sequence number a device saw.
// Saved as <home>/sync/chats.json (written atomically, a little after the last change).
import fs from 'node:fs';
import path from 'node:path';
import { mergeConv, cleanConv, sameConv, convTime, mergeTombs } from '../../ui/chat/sync.js';

export const CHAT_LIMITS = Object.freeze({ convs: 5000, pushConvs: 400, pushChars: 1_500_000, pullChars: 600_000, tombs: 50_000 });
const TOMB_DAYS = 180;

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ dir: string, now?: () => number, saveMs?: number }} o
 */
export function createChatStore(o) {
  const file = path.join(o.dir, 'chats.json');
  const now = o.now || (() => Date.now());
  let data = { seq: 0, convs: {}, tombs: {} };
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (d && typeof d === 'object' && d.convs && d.tombs) data = { seq: Number(d.seq) || 0, convs: d.convs, tombs: d.tombs };
  } catch { /* first run */ }
  let timer = null;

  function saveNow() {
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(o.dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  }
  const save = () => {
    if (o.saveMs === 0) return saveNow();
    if (!timer) { timer = setTimeout(saveNow, o.saveMs ?? 400); timer.unref?.(); }
    return undefined;
  };

  const tombMap = () => Object.fromEntries(Object.entries(data.tombs).map(([k, v]) => [k, v.t]));

  /**
   * Merges what a device sends. Returns { seq, changed } (changed: how many conversations or tombstones moved).
   * @param {{ convs?: any[], tombs?: Record<string, number> }} d
   */
  function push(d = {}) {
    const convs = Array.isArray(d.convs) ? d.convs : [];
    if (convs.length > CHAT_LIMITS.pushConvs) throw fail('too_large', `send at most ${CHAT_LIMITS.pushConvs} conversations at a time`);
    if (JSON.stringify(d).length > CHAT_LIMITS.pushChars) throw fail('too_large', 'this sync is too large; send it in smaller parts');
    const t = now();
    const seq = data.seq + 1;
    let changed = 0;
    // Tombstones first, so a delete and an older copy in the same push end as a delete.
    for (const [k, v] of Object.entries(d.tombs && typeof d.tombs === 'object' ? d.tombs : {})) {
      const time = Number(v);
      if (!/^(c:[\w.-]{1,80}|m:[\w.-]{1,80}:[\w.-]{1,80})$/.test(k) || !(time > 0) || time > t + 864e5) continue;
      if (data.tombs[k] && data.tombs[k].t >= time) continue;
      data.tombs[k] = { t: time, seq };
      changed += 1;
    }
    const tombs = tombMap();
    const touched = new Set(convs.map((c) => c?.id).filter((id) => typeof id === 'string'));
    for (const k of Object.keys(d.tombs || {})) if (data.tombs[k]?.seq === seq) touched.add(k.split(':')[1]);
    const byId = new Map(convs.filter((c) => c && typeof c.id === 'string' && /^[\w.-]{1,80}$/.test(c.id)).map((c) => [c.id, c]));
    for (const id of touched) {
      const have = data.convs[id]?.conv || null;
      const merged = mergeConv(have, byId.get(id) || null, tombs);
      if (!merged) {
        if (have) { delete data.convs[id]; changed += 1; }
        continue;
      }
      if (have && sameConv(have, merged)) continue;
      data.convs[id] = { conv: merged, seq };
      changed += 1;
    }
    if (!changed) return { seq: data.seq, changed: 0 };
    data.seq = seq;
    trim(t);
    save();
    return { seq, changed };
  }

  function trim(t) {
    const ids = Object.keys(data.convs);
    if (ids.length > CHAT_LIMITS.convs) {
      ids.sort((a, b) => convTime(data.convs[a].conv) - convTime(data.convs[b].conv));
      for (const id of ids.slice(0, ids.length - CHAT_LIMITS.convs)) delete data.convs[id];
    }
    const old = t - TOMB_DAYS * 864e5;
    for (const [k, v] of Object.entries(data.tombs)) if (v.t < old) delete data.tombs[k];
    const keys = Object.keys(data.tombs);
    if (keys.length > CHAT_LIMITS.tombs) {
      keys.sort((a, b) => data.tombs[a].t - data.tombs[b].t);
      for (const k of keys.slice(0, keys.length - CHAT_LIMITS.tombs)) delete data.tombs[k];
    }
  }

  /**
   * What changed after `since`, oldest first, cut at about pullChars (more: true asks for another pull).
   * @returns {{ convs: any[], tombs: Record<string, number>, seq: number, more: boolean }}
   */
  function pull(since = 0) {
    const s = Math.max(0, Number(since) || 0);
    const rows = Object.values(data.convs).filter((r) => r.seq > s).sort((a, b) => a.seq - b.seq);
    const convs = [];
    let size = 0;
    let lastSeq = s;
    let more = false;
    for (const r of rows) {
      const n = JSON.stringify(r.conv).length;
      // Cut only between pushes: the rows of one push share a sequence number and go together.
      if (convs.length && size + n > CHAT_LIMITS.pullChars && r.seq !== lastSeq) { more = true; break; }
      convs.push(r.conv);
      size += n;
      lastSeq = r.seq;
    }
    // Tombstones up to the cut (all of them when nothing was cut).
    const upTo = more ? lastSeq : data.seq;
    const tombs = {};
    for (const [k, v] of Object.entries(data.tombs)) if (v.seq > s && v.seq <= upTo) tombs[k] = v.t;
    return { convs, tombs, seq: more ? lastSeq : data.seq, more };
  }

  return {
    file,
    push,
    pull,
    get seq() { return data.seq; },
    count: () => Object.keys(data.convs).length,
    get: (id) => (data.convs[id] ? cleanConv(data.convs[id].conv) : null),
    list: () => Object.values(data.convs).map((r) => ({ id: r.conv.id, title: r.conv.title || '', updated: convTime(r.conv), messages: r.conv.messages.length })),
    tombs: () => mergeTombs(tombMap()),
    flush() { if (timer) saveNow(); },
    close() { if (timer) saveNow(); }
  };
}
