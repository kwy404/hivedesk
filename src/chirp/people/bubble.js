// Social bubbles and the For You algorithm: local weights per topic, tribe and author learned from what the
// person likes, reposts, answers, follows, opens and searches; mute and boost; a temporary lens ("see the world
// as a gamer"); and plain reasons for every recommended post. Characters have bubbles too (from their tribes).
import { tribesOf, tribesOfWords, tribe, TRIBES } from './tribes.js';
import { fold } from './seed.js';

const SIGNAL = { like: 1, repost: 1.6, reply: 2.2, quote: 1.8, follow: 3, view: 0.3, search: 0.6, unfollow: -2.5, hide: -3 };
export const LENSES = { gamer: ['esports', 'gamers_casuais', 'anime_cosplay', 'rpg_mesa'], investidor: ['finance_bros', 'cripto', 'concurseiros'], gotico: ['goth', 'metal', 'emo', 'punk'], atleta: ['academia', 'corrida', 'crossfit', 'futebol'], artista: ['fotografia', 'hiphop_grafite', 'artesanato', 'rave'] };
const DAY = 24 * 3600e3;
const empty = () => ({ topics: {}, tribes: {}, authors: {}, muted: [], boosted: [], lens: null, events: 0, decayedAt: 0 });

/** Features of a post: its hashtags, the tribes it talks about, the author's tribes. */
export function featuresOf(post, author) {
  const words = [...(post.tags || []), ...String(post.text || '').toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 3).slice(0, 60)];
  const t = new Map(tribesOfWords(words));
  for (const id of tribesOf(author)) t.set(id, (t.get(id) || 0) + 1);
  return { topics: (post.tags || []).map(fold).slice(0, 8), tribes: [...t.keys()].slice(0, 6), author: post.authorId };
}

/** Normalized shares (0..1 that sum to 1) of a weight map, top n. */
export function shares(map, n = 10) {
  const list = Object.entries(map || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const sum = list.reduce((a, [, v]) => a + v, 0) || 1;
  return list.slice(0, n).map(([id, v]) => ({ id, pct: Math.round((v / sum) * 1000) / 10 }));
}

export function createBubble({ store, key = 'people.bubble', now = () => Date.now(), realNow = () => Date.now() }) {
  let B = { ...empty(), ...(store?.get?.(key, null) || {}) };
  const save = () => store?.set?.(key, B);
  const add = (m, k, v) => { if (!k) return; m[k] = Math.max(-20, Math.min(60, (m[k] || 0) + v)); };

  function decay() {
    const t = now();
    if (!B.decayedAt) { B.decayedAt = t; return; }
    const days = (t - B.decayedAt) / DAY;
    if (days < 1) return;
    const k = 0.97 ** days;
    for (const m of [B.topics, B.tribes, B.authors]) for (const x of Object.keys(m)) { m[x] *= k; if (Math.abs(m[x]) < 0.05) delete m[x]; }
    B.decayedAt = t;
  }

  /** Learns from one signal on a post (or a search, a follow). */
  function learn(kind, { post = null, author = null, words = null, personId = null } = {}) {
    const w = SIGNAL[kind] ?? 0.5;
    decay();
    if (post) {
      const f = featuresOf(post, author);
      for (const x of f.topics) add(B.topics, x, w);
      for (const x of f.tribes) add(B.tribes, x, w * 0.8);
      if (f.author && f.author !== 'me') add(B.authors, f.author, w * 0.6);
    }
    if (author && !post) { for (const x of tribesOf(author)) add(B.tribes, x, w); if (personId) add(B.authors, personId, w); }
    if (words) {
      const list = fold(words).split(/[^a-z0-9_]+/).filter((x) => x.length > 2).slice(0, 6);
      for (const [id] of tribesOfWords(list)) add(B.tribes, id, w);
      for (const x of list) if (x.length > 3) add(B.topics, x, w * 0.5);
    }
    B.events++;
    save();
  }

  const lensOn = () => (B.lens && B.lens.until > realNow() ? B.lens : null);

  /** The person's affinity to a post, with the reasons (codes for the UI). */
  function affinity(post, author, weights = null) {
    const W = weights || B;
    const f = featuresOf(post, author);
    const muted = new Set(B.muted);
    if (f.topics.some((x) => muted.has(x)) || f.tribes.some((x) => muted.has(x))) return { score: -1, reasons: [{ code: 'muted' }], f };
    const total = Object.values(W.tribes || {}).reduce((a, v) => a + Math.max(0, v), 0) + Object.values(W.topics || {}).reduce((a, v) => a + Math.max(0, v), 0) || 1;
    let s = 0;
    const reasons = [];
    for (const x of f.topics) { const v = W.topics?.[x] || 0; if (v > 0) { s += v / total; reasons.push({ code: 'topic', id: x, pct: Math.round((v / total) * 100) }); } }
    for (const x of f.tribes) { const v = W.tribes?.[x] || 0; if (v > 0) { s += (v / total) * 0.8; reasons.push({ code: 'tribe', id: x, name: tribe(x)?.pt || x, pct: Math.round((v / total) * 100) }); } }
    const a = B.authors[f.author] || 0;
    if (a > 0) { s += Math.min(0.5, a / 20); reasons.push({ code: 'author', id: f.author }); }
    const boosted = new Set(B.boosted);
    if (f.topics.some((x) => boosted.has(x)) || f.tribes.some((x) => boosted.has(x))) { s += 0.8; reasons.push({ code: 'boost' }); }
    return { score: s, reasons: reasons.sort((x, y) => (y.pct || 0) - (x.pct || 0)).slice(0, 4), f };
  }

  /**
   * Ranks candidate posts for For You.
   * @param {any[]} posts
   * @param {{ person: (id:string)=>any, at: number, following: Set<string>, crowd?: (p:any)=>any, meHandle?: string }} ctx
   */
  function rank(posts, ctx) {
    const lens = lensOn();
    const weights = lens ? { topics: {}, tribes: Object.fromEntries((lens.tribes || LENSES[lens.id] || []).map((x) => [x, 10])) } : null;
    const scored = [];
    for (const p of posts) {
      const author = ctx.person(p.authorId);
      const af = affinity(p, author, weights);
      if (af.score < 0) continue;
      const age = Math.max(0, (ctx.at - p.at) / 3600e3);
      const crowd = ctx.crowd ? ctx.crowd(p) : null;
      const eng = p.likes.length + p.reposts.length * 2 + p.replies * 1.5 + (p.quotes || 0) * 2 + (crowd ? Math.log10(1 + crowd.likes) * 2 : 0);
      const follow = ctx.following.has(p.authorId);
      const mention = ctx.meHandle && (p.mentions || []).includes(ctx.meHandle);
      const near = (follow ? 3 : 0) + (p.authorId === 'me' ? 2 : 0) + (mention ? 4 : 0);
      const score = ((1 + eng + near) * (1 + af.score * 3)) / (age + 2) ** 1.3;
      const why = [...af.reasons];
      if (lens) why.unshift({ code: 'lens', id: lens.id, name: lens.name || undefined });
      if (follow) why.push({ code: 'follow' });
      if (mention) why.push({ code: 'mention' });
      if (crowd?.viral) why.push({ code: 'viral', n: crowd.likes });
      else if (eng > 6) why.push({ code: 'popular', n: Math.round(eng) });
      if (age < 1) why.push({ code: 'fresh' });
      if (!why.length) why.push({ code: 'explore' });
      scored.push({ p, score, why: why.slice(0, 4) });
    }
    return scored.sort((a, b) => b.score - a.score);
  }

  /** The bubble map: shares of tribes and topics in percent. */
  function map() {
    decay();
    const lens = lensOn();
    return {
      tribes: shares(B.tribes, 12).map((x) => ({ ...x, name: tribe(x.id)?.pt || x.id, en: tribe(x.id)?.en || x.id })),
      topics: shares(B.topics, 12), authors: shares(B.authors, 6), muted: B.muted, boosted: B.boosted, events: B.events,
      lens: lens ? { id: lens.id, until: lens.until, custom: !!lens.tribes } : null, lenses: Object.keys(LENSES)
    };
  }

  /** The bubble of a character: from their tribes and topics. */
  function of(c) {
    const t = {};
    for (const id of tribesOf(c)) t[id] = 3;
    for (const x of [...(c?.topics || []), ...(c?.likes || [])]) for (const [id] of tribesOfWords(String(x).split(/\s+/))) t[id] = (t[id] || 0) + 1;
    return { tribes: shares(t, 6).map((x) => ({ ...x, name: tribe(x.id)?.pt || x.id })) };
  }

  return {
    learn, affinity, rank, map, of,
    reset() { B = empty(); save(); return map(); },
    mute(id, on = true) { const s = new Set(B.muted); if (on) s.add(fold(id)); else s.delete(fold(id)); B.muted = [...s].slice(-60); save(); return map(); },
    boost(id, on = true) { const s = new Set(B.boosted); if (on) s.add(fold(id)); else s.delete(fold(id)); B.boosted = [...s].slice(-60); save(); return map(); },
    /** See the world as a lens (gamer, investidor, gotico...) or as a character (tribes given) for a while. */
    lens(id, minutes = 30, tribes = null, name = null) {
      const custom = Array.isArray(tribes) && tribes.length ? tribes.slice(0, 6) : null;
      B.lens = id && (LENSES[id] || custom) ? { id, tribes: custom, name, until: realNow() + Math.max(5, Math.min(240, minutes)) * 60e3 } : null;
      save();
      return map();
    },
    state: () => B,
    tribesKnown: () => TRIBES.map((t) => ({ id: t.id, name: t.pt, en: t.en, family: t.family }))
  };
}
