// A light Chirp on the phone alone, for when the computer is not connected: text only, a small cast of five,
// lines from templates (no model runs), the person's own posts with a like or a short reply from the cast,
// and short messages. Lines are stored as i18n keys (android.ev.lc.*), so they follow the app language.
// Everything stays on the phone (localStorage). The full Chirp, with its living world, needs the computer.
// Pure: store, now and rand are injected (test/android/everyday.test.js).

export const CAST = Object.freeze([
  { id: 'lc-ana', name: 'Ana Prado', handle: 'anaprado', role: 'design' },
  { id: 'lc-rafa', name: 'Rafael Costa', handle: 'rafacosta', role: 'dev' },
  { id: 'lc-bia', name: 'Bia Moreira', handle: 'biamoreira', role: 'nurse' },
  { id: 'lc-leo', name: 'Leo Tanaka', handle: 'leotanaka', role: 'chef' },
  { id: 'lc-ines', name: 'Ines Duarte', handle: 'inesduarte', role: 'teacher' }
]);
export const POST_LINES = 10;
export const REPLY_LINES = 6;
export const DM_LINES = 5;
export const EVERY_MS = 25 * 60_000;
export const MAX_POSTS = 150;
const KEY = 'hd.ev.lightChirp';

const pick = (rand, n) => Math.min(n - 1, Math.floor(rand() * n));

/**
 * @param {{ storage?: Storage, now?: () => number, rand?: () => number }} [o]
 */
export function createLocalChirp(o = {}) {
  const now = o.now || (() => Date.now());
  const rand = o.rand || Math.random;
  const mem = new Map();
  const ls = o.storage || { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  let s = load();
  let seq = 0;

  function load() {
    try {
      const v = JSON.parse(ls.getItem(KEY) || 'null');
      if (v && Array.isArray(v.posts)) return { posts: v.posts, dms: v.dms || {}, last: Number(v.last) || 0, liked: v.liked || {} };
    } catch { /* start over */ }
    return { posts: [], dms: {}, last: 0, liked: {} };
  }
  const save = () => { try { ls.setItem(KEY, JSON.stringify({ ...s, posts: s.posts.slice(-MAX_POSTS) })); } catch { /* full: kept in memory */ } };
  const id = (p) => `${p}${now().toString(36)}${(seq++).toString(36)}`;

  /** Posts from the cast since the last visit: one every EVERY_MS, at most 5 at once, 4 on the first open. */
  function catchUp() {
    const t = now();
    let n = s.last ? Math.min(5, Math.floor((t - s.last) / EVERY_MS)) : 4;
    if (n <= 0) return 0;
    for (let i = n; i > 0; i--) {
      const who = CAST[pick(rand, CAST.length)];
      s.posts.push({ id: id('p'), authorId: who.id, line: `android.ev.lc.post.${pick(rand, POST_LINES)}`, at: t - (i - 1) * Math.min(EVERY_MS, 4 * 60_000), likes: Math.floor(rand() * 9), replies: [] });
    }
    s.last = t;
    save();
    return n;
  }

  /** The person's post: one or two of the cast answer a few minutes later (shown when that time comes). */
  function post(text) {
    const body = String(text || '').trim().slice(0, 500);
    if (!body) return null;
    const t = now();
    const p = { id: id('p'), authorId: 'me', text: body, at: t, likes: 0, replies: [] };
    const k = 1 + pick(rand, 2);
    const used = new Set();
    for (let i = 0; i < k; i++) {
      let who = CAST[pick(rand, CAST.length)];
      if (used.has(who.id)) who = CAST.find((c) => !used.has(c.id));
      used.add(who.id);
      p.replies.push({ id: id('r'), authorId: who.id, line: `android.ev.lc.reply.${pick(rand, REPLY_LINES)}`, at: t + (1 + i * 2 + pick(rand, 3)) * 60_000 });
      p.likes += 1;
    }
    s.posts.push(p);
    save();
    return p;
  }

  function like(postId) {
    const p = s.posts.find((x) => x.id === postId);
    if (!p) return null;
    const on = !s.liked[postId];
    if (on) s.liked[postId] = true; else delete s.liked[postId];
    p.likes = Math.max(0, p.likes + (on ? 1 : -1));
    save();
    return { liked: on, likes: p.likes };
  }

  /** The visible feed, newest first: replies only once their time came. */
  function feed(limit = 40) {
    const t = now();
    return s.posts.filter((p) => p.at <= t).slice(-limit).reverse()
      .map((p) => ({ ...p, liked: !!s.liked[p.id], replies: p.replies.filter((r) => r.at <= t) }));
  }

  /** A short message to one of the cast; a templated answer comes a minute later. */
  function dm(characterId, text) {
    const who = CAST.find((c) => c.id === characterId);
    const body = String(text || '').trim().slice(0, 500);
    if (!who || !body) return null;
    const t = now();
    const th = (s.dms[who.id] ||= []);
    th.push({ from: 'me', text: body, at: t });
    th.push({ from: who.id, line: `android.ev.lc.dm.${pick(rand, DM_LINES)}`, at: t + 60_000 });
    s.dms[who.id] = th.slice(-60);
    save();
    return thread(who.id);
  }

  const thread = (characterId) => (s.dms[characterId] || []).filter((m) => m.at <= now());
  const person = (pid) => CAST.find((c) => c.id === pid) || null;

  return { catchUp, post, like, feed, dm, thread, person, cast: () => CAST, reset() { s = { posts: [], dms: {}, last: 0, liked: {} }; save(); } };
}
