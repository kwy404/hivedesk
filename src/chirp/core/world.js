// The Chirp world: a local social network where every account except the user is a fictional adult AI
// character. This file is the core API other parts build on (src/chirp/social, src/chirp/econ):
//   createChirp({ home, bus, scheduler, turn, image, voice, now }) -> chirp
//   chirp.store, chirp.characters, chirp.affection, chirp.post/react/feed, chirp.on/emit/use, chirp.say,
//   chirp.settings / setSettings, chirp.follow/unfollow, chirp.notify, chirp.trends, chirp.search, chirp.clock.
// Live frames go to the window over bus.live: chirp.post, chirp.react, chirp.presence, chirp.typing, chirp.dm,
// chirp.notify, chirp.event, chirp.money (dm and money are sent by the social and econ parts through chirp.live).
import { createStore } from './store.js';
import { createCharacters, hourIn, activityAt, ONLINE } from './characters.js';
import { createAffection, feeling } from './affection.js';
import { createClock, dayOf } from './clock.js';
import { line as templateLine } from './templates.js';
import { checkContent } from '../../policy/content.js';

export const ME = 'me';
export const KINDS = ['text', 'image', 'video', 'poll', 'thread', 'job', 'photo', 'story', 'reel', 'audio', 'news'];
export const TABS = ['feed', 'carreira', 'fotos'];
export const TONES = ['gentle', 'normal', 'savage'];
export const DEFAULT_SETTINGS = Object.freeze({
  running: true, speed: 1, tone: 'normal', light: false, brain: 'auto', lang: 'en', background: true,
  budget: { textPerHour: 40, imagesPerDay: 8 },
  adult: { enabled: false, confirmedAt: 0, lock: false },
  world: true
});
const MAX_POSTS = 4000;
const fail = (code, message) => Object.assign(new Error(message), { code });
const clean = (s, max) => String(s ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
let seq = 0;
const newId = (p) => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Hashtags (#word) and mentions (@handle) of a text. */
export function tagsOf(text) {
  const tags = [...String(text || '').matchAll(/(?:^|\s)#([\p{L}\p{N}_]{2,40})/gu)].map((m) => m[1].toLowerCase());
  const mentions = [...String(text || '').matchAll(/(?:^|[\s(])@([a-z0-9_]{2,20})/gi)].map((m) => m[1].toLowerCase());
  return { tags: [...new Set(tags)], mentions: [...new Set(mentions)] };
}

/** Normalizes settings from a patch. */
export function cleanSettings(patch = {}, base = DEFAULT_SETTINGS) {
  const out = { ...DEFAULT_SETTINGS, ...base, budget: { ...DEFAULT_SETTINGS.budget, ...(base.budget || {}) }, adult: { ...DEFAULT_SETTINGS.adult, ...(base.adult || {}) } };
  if (typeof patch.running === 'boolean') out.running = patch.running;
  if (patch.speed !== undefined) {
    const s = Number(patch.speed);
    if (![0, 1, 5, 20, 60].includes(s)) throw fail('bad_request', 'speed must be 0, 1, 5, 20 or 60');
    out.speed = s;
  }
  if (patch.tone !== undefined) { if (!TONES.includes(patch.tone)) throw fail('bad_request', 'tone must be gentle, normal or savage'); out.tone = patch.tone; }
  if (typeof patch.light === 'boolean') out.light = patch.light;
  if (typeof patch.background === 'boolean') out.background = patch.background;
  if (typeof patch.world === 'boolean') out.world = patch.world;
  if (patch.brain !== undefined) { if (!['auto', 'model', 'templates'].includes(patch.brain)) throw fail('bad_request', 'brain must be auto, model or templates'); out.brain = patch.brain; }
  if (typeof patch.langChosen === 'boolean') out.langChosen = patch.langChosen;
  if (typeof patch.lang === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(patch.lang)) out.lang = patch.lang;
  if (patch.budget && typeof patch.budget === 'object') {
    const tph = Number(patch.budget.textPerHour); if (Number.isFinite(tph)) out.budget.textPerHour = Math.max(0, Math.min(600, Math.round(tph)));
    const ipd = Number(patch.budget.imagesPerDay); if (Number.isFinite(ipd)) out.budget.imagesPerDay = Math.max(0, Math.min(200, Math.round(ipd)));
  }
  if (patch.adult && typeof patch.adult === 'object') {
    if (typeof patch.adult.enabled === 'boolean') {
      if (patch.adult.enabled && !patch.adult.confirmed && !out.adult.confirmedAt) throw fail('confirm_age', 'Confirm you are 18 or older first.');
      out.adult.enabled = patch.adult.enabled;
      if (patch.adult.enabled && patch.adult.confirmed) out.adult.confirmedAt = Date.now();
    }
    if (typeof patch.adult.lock === 'boolean') out.adult.lock = patch.adult.lock;
  }
  return out;
}

/**
 * @param {{ home?: string|null, dir?: string|null, bus?: any, scheduler?: any, turn?: Function|null, image?: any, voice?: any,
 *   now?: () => number, rnd?: () => number, check?: Function }} o
 *   turn({ messages, options, signal, lane }) -> { text }: the chat model (scheduler turn); without one, templates speak.
 */
export function createChirp(o = {}) {
  const now = o.now || Date.now;
  const rnd = o.rnd || Math.random;
  const check = o.check || checkContent;
  const store = o.store || createStore({ home: o.home || null, dir: o.dir || null });
  const listeners = new Map();
  const modules = [];
  let registerCommand = null;
  const pendingCommands = [];

  function emit(event, data) {
    for (const fn of listeners.get(event) || []) { try { fn(data); } catch { /* a listener never breaks the world */ } }
    for (const fn of listeners.get('*') || []) { try { fn(event, data); } catch { /* same */ } }
  }
  /** A live frame to the window (chirp.<type>). */
  function live(type, data) { try { o.bus?.live?.(type.startsWith('chirp.') || type.includes('.') ? type : `chirp.${type}`, data); } catch { /* no window */ } }
  const on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event)?.delete(fn); };

  let settings = cleanSettings({}, store.get('settings', {}) || {});
  const clock = createClock({ now, state: store.get('clock', null) || { anchorReal: now(), anchorSim: now(), speed: settings.running ? settings.speed : 0 } });
  const saveClock = () => store.set('clock', clock.state());

  const characters = createCharacters({ store, emit: (e, d) => { emit(e, d); live('chirp.character', d); } });
  const affection = createAffection({ store, emit: (e, d) => { emit(e, d); live('chirp.affection', d); } });

  /** @type {any[]} */
  let posts = store.get('posts', []) || [];
  const byId = new Map(posts.map((p) => [p.id, p]));
  /** @type {Record<string, string[]>} who follows whom: follows[a] = ids a follows */
  let follows = store.get('follows', {}) || {};
  let notifs = store.get('notifs', []) || [];
  let me = { id: ME, handle: 'you', name: 'You', bio: '', ...(store.get('me', {}) || {}), ai: false };
  const presence = new Map();
  const savePosts = () => {
    if (posts.length > MAX_POSTS) { for (const p of posts.splice(0, posts.length - MAX_POSTS)) byId.delete(p.id); }
    store.set('posts', posts);
  };

  /* ---------- people ---------- */
  const person = (id) => (id === ME ? me : characters.get(id));
  const handleToId = (h) => { const x = String(h || '').toLowerCase(); if (x === me.handle || x === 'me') return ME; return characters.byHandle(x)?.id || null; };

  /* ---------- follows ---------- */
  const following = (id) => follows[id] || [];
  const followers = (id) => Object.keys(follows).filter((a) => follows[a].includes(id));
  function follow(a, b, on = true) {
    if (!a || !b || a === b || !person(a) || !person(b)) return false;
    const list = new Set(follows[a] || []);
    const had = list.has(b);
    if (on) list.add(b); else list.delete(b);
    follows[a] = [...list];
    store.set('follows', follows);
    if (had !== on) {
      emit('follow', { from: a, to: b, on });
      live('chirp.follow', { from: a, to: b, on });
      if (b === ME && a !== ME) notify({ kind: on ? 'follow' : 'unfollow', from: a });
    }
    return true;
  }

  /* ---------- notifications (for the user) ---------- */
  function notify(n) {
    const item = { id: newId('n'), at: clock.now(), read: false, ...n };
    notifs.push(item);
    if (notifs.length > 500) notifs = notifs.slice(-500);
    store.set('notifs', notifs);
    emit('notify', item);
    live('chirp.notify', item);
    return item;
  }

  /* ---------- posts ---------- */
  function post(d = {}) {
    const authorId = String(d.authorId || '');
    const author = person(authorId);
    if (!author) throw fail('not_found', 'No such author.');
    const kind = KINDS.includes(d.kind) ? d.kind : 'text';
    const tab = TABS.includes(d.tab) ? d.tab : 'feed';
    const text = clean(d.text, kind === 'thread' || kind === 'news' || kind === 'job' ? 4000 : 1000);
    if (!text && !d.media) throw fail('bad_request', 'A chirp needs text or media.');
    const parent = d.replyTo ? byId.get(String(d.replyTo)) : null;
    if (d.replyTo && !parent) throw fail('not_found', 'The chirp you reply to is gone.');
    const quoted = d.quoteOf ? byId.get(String(d.quoteOf)) : null;
    const { tags, mentions } = tagsOf(text);
    const p = {
      id: newId('c'), authorId, text, kind, tab,
      media: d.media || null, replyTo: parent?.id || null, rootId: parent ? (parent.rootId || parent.id) : null, quoteOf: quoted?.id || null,
      tags, mentions, meta: d.meta && typeof d.meta === 'object' ? d.meta : {},
      at: Number.isFinite(d.at) ? d.at : clock.now(), realAt: now(), likes: [], reposts: [], replies: 0, quotes: 0, views: 0,
      ai: authorId !== ME, community: d.community || null
    };
    if (kind === 'poll') p.poll = { options: (d.poll?.options || []).map((x) => clean(x, 60)).filter(Boolean).slice(0, 4).map((label) => ({ label, votes: [] })), closesAt: p.at + 24 * 3600e3 };
    posts.push(p);
    byId.set(p.id, p);
    if (parent) { parent.replies++; live('chirp.count', { id: parent.id, replies: parent.replies }); }
    if (quoted) { quoted.quotes++; live('chirp.count', { id: quoted.id, quotes: quoted.quotes }); }
    savePosts();
    emit('post', p);
    live('chirp.post', p);
    if (authorId !== ME) {
      if (parent?.authorId === ME) notify({ kind: 'reply', from: authorId, postId: p.id, text: p.text.slice(0, 140) });
      else if (quoted?.authorId === ME) notify({ kind: 'quote', from: authorId, postId: p.id, text: p.text.slice(0, 140) });
      else if (mentions.includes(me.handle)) notify({ kind: 'mention', from: authorId, postId: p.id, text: p.text.slice(0, 140) });
    }
    return p;
  }

  /** Updates a post in place (a picture arrives, a poll vote, a removal); sends the new copy live. */
  function patchPost(id, patch) {
    const p = byId.get(String(id || ''));
    if (!p) return null;
    Object.assign(p, patch);
    savePosts();
    live('chirp.update', p);
    return p;
  }

  function removePost(id, who = ME) {
    const p = byId.get(String(id || ''));
    if (!p) return false;
    if (p.authorId !== who) throw fail('forbidden', 'Only the author can delete a chirp.');
    p.deleted = true;
    p.text = '';
    p.media = null;
    savePosts();
    live('chirp.update', p);
    return true;
  }

  /** Likes or reposts (a second call by the same person takes it back). */
  function react(postId, who, kind = 'like') {
    const p = byId.get(String(postId || ''));
    if (!p) throw fail('not_found', 'That chirp is gone.');
    if (!['like', 'repost'].includes(kind)) throw fail('bad_request', 'like or repost');
    if (!person(who)) throw fail('not_found', 'No such person.');
    // older saves or imported posts may carry a count instead of the list of people
    if (!Array.isArray(p.likes)) p.likes = [];
    if (!Array.isArray(p.reposts)) p.reposts = [];
    const list = kind === 'like' ? p.likes : p.reposts;
    const i = list.indexOf(who);
    const on = i === -1;
    if (on) list.push(who); else list.splice(i, 1);
    savePosts();
    const frame = { id: p.id, who, kind, on, likes: p.likes.length, reposts: p.reposts.length };
    emit('react', frame);
    live('chirp.react', frame);
    if (on && p.authorId !== who) {
      if (p.authorId === ME) notify({ kind, from: who, postId: p.id, text: p.text.slice(0, 140) });
      if (p.authorId !== ME && who !== ME) affection.bump(p.authorId, who, kind === 'repost' ? 1.5 : 0.6, kind);
      if (who === ME && p.authorId !== ME) affection.bump(p.authorId, ME, kind === 'repost' ? 2 : 1, kind);
    }
    return p;
  }

  function vote(postId, who, option) {
    const p = byId.get(String(postId || ''));
    if (!p?.poll) throw fail('not_found', 'No such poll.');
    for (const o2 of p.poll.options) o2.votes = o2.votes.filter((x) => x !== who);
    const opt = p.poll.options[Number(option)];
    if (!opt) throw fail('bad_request', 'No such option.');
    opt.votes.push(who);
    savePosts();
    live('chirp.update', p);
    return p;
  }

  const visible = (p) => !p.deleted || p.replies > 0;
  const isRoot = (p) => !p.replyTo;

  /**
   * A page of the feed.
   * @param {{ tab?: string, mode?: 'forYou'|'following'|'latest', before?: number, limit?: number, authorId?: string, tag?: string, community?: string, replies?: boolean, kind?: string }} q
   */
  function feed(q = {}) {
    const tab = TABS.includes(q.tab) ? q.tab : 'feed';
    const limit = Math.max(1, Math.min(100, Number(q.limit) || 30));
    const before = Number(q.before) || Infinity;
    let list = posts.filter((p) => p.tab === tab && p.at < before && visible(p));
    if (q.authorId) list = list.filter((p) => p.authorId === q.authorId && (q.replies || isRoot(p)));
    else if (!q.replies) list = list.filter(isRoot);
    if (q.tag) list = list.filter((p) => p.tags.includes(String(q.tag).toLowerCase().replace(/^#/, '')));
    if (q.community) list = list.filter((p) => p.community === q.community);
    if (q.kind) list = list.filter((p) => p.kind === q.kind);
    if (q.mode === 'following') {
      const f = new Set([...following(ME), ME]);
      list = list.filter((p) => f.has(p.authorId) || p.reposts.some((r) => f.has(r)));
    }
    if (q.mode === 'forYou') {
      const at = clock.now();
      const f = new Set(following(ME));
      const score = (p) => {
        const age = Math.max(0, (at - p.at) / 3600e3);
        const eng = p.likes.length + p.reposts.length * 2 + p.replies * 1.5 + p.quotes * 2;
        const near = (f.has(p.authorId) ? 3 : 0) + (p.authorId === ME ? 2 : 0) + (p.mentions.includes(me.handle) ? 4 : 0);
        return (1 + eng + near) / (age + 2) ** 1.4;
      };
      // newest first inside the recent window, ranked by score; older pages fall back to time order
      const recent = list.filter((p) => at - p.at < 48 * 3600e3);
      if (!Number.isFinite(before) || before >= at) {
        const ranked = recent.sort((a, b) => score(b) - score(a)).slice(0, limit);
        return { items: ranked, next: ranked.length ? Math.min(...ranked.map((p) => p.at)) : null };
      }
    }
    list = list.sort((a, b) => b.at - a.at).slice(0, limit);
    return { items: list, next: list.length === limit ? list[list.length - 1].at : null };
  }

  /** A post with its ancestors and replies (the thread view). */
  function thread(id) {
    const p = byId.get(String(id || ''));
    if (!p) return null;
    const up = [];
    let cur = p;
    while (cur.replyTo && byId.has(cur.replyTo) && up.length < 30) { cur = byId.get(cur.replyTo); up.unshift(cur); }
    const replies = posts.filter((x) => x.replyTo === p.id).sort((a, b) => a.at - b.at);
    const deeper = posts.filter((x) => x.rootId === (p.rootId || p.id) && x.replyTo !== p.id && x.id !== p.id && !up.includes(x)).sort((a, b) => a.at - b.at).slice(0, 200);
    const quote = p.quoteOf ? byId.get(p.quoteOf) || null : null;
    return { post: p, ancestors: up, replies, deeper, quote };
  }

  /** Trending hashtags of the last simulated day. */
  function trends(n = 10) {
    const since = clock.now() - 24 * 3600e3;
    const counts = new Map();
    for (const p of posts) {
      if (p.at < since || p.deleted) continue;
      for (const t of p.tags) {
        const c = counts.get(t) || { tag: t, count: 0, people: new Set(), score: 0 };
        c.count++;
        c.people.add(p.authorId);
        c.score += 1 + p.likes.length * 0.3 + p.replies * 0.5;
        counts.set(t, c);
      }
    }
    return [...counts.values()].sort((a, b) => b.score - a.score).slice(0, n).map((c) => ({ tag: c.tag, count: c.count, people: c.people.size }));
  }

  function search(q, n = 40) {
    const f = String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    if (!f) return { people: [], posts: [] };
    const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const people = characters.list().filter((c) => fold(`${c.name} ${c.handle} ${c.bio} ${c.job} ${c.archetype}`).includes(f.replace(/^@/, ''))).slice(0, 20);
    const found = posts.filter((p) => !p.deleted && fold(p.text).includes(f)).sort((a, b) => b.at - a.at).slice(0, n);
    return { people, posts: found };
  }

  /* ---------- presence ---------- */
  /** Who is on the network now: from each routine at the simulated hour (stable within the hour). */
  function online(at = clock.now()) {
    const out = {};
    const hourKey = Math.floor(at / 3600e3);
    for (const c of characters.list()) {
      const act = activityAt(c, hourIn(c.tz, at));
      const r = ((hashOfPair(c.id, hourKey) % 1000) / 1000);
      out[c.id] = { online: r < (ONLINE[act] ?? 0.5) * (0.6 + c.traits.e * 0.6), activity: act };
    }
    return out;
  }
  function updatePresence() {
    const cur = online();
    for (const [id, v] of Object.entries(cur)) {
      const prev = presence.get(id);
      if (!prev || prev.online !== v.online || prev.activity !== v.activity) { presence.set(id, v); live('chirp.presence', { id, ...v }); }
    }
    return cur;
  }

  /* ---------- speaking in character ---------- */
  let turnsThisHour = [];
  const turn = o.turn || (o.scheduler?.turn ? async ({ messages, options, signal, lane }) => {
    if (o.scheduler.hasBrain === false) throw new Error('no model');
    return o.scheduler.turn({ workerId: 'chirp', noRetry: true, lane: lane || 'peer', messages, options, signal, purpose: 'chirp' });
  } : null);
  let modelOk = true;

  const canUseModel = () => {
    if (!turn || settings.brain === 'templates') return false;
    if (o.scheduler && o.scheduler.hasBrain === false) return false;
    const hourAgo = now() - 3600e3;
    turnsThisHour = turnsThisHour.filter((t) => t > hourAgo);
    return turnsThisHour.length < settings.budget.textPerHour;
  };

  function describe(c) {
    const t = c.traits;
    const lvl = (v, lo, hi) => (v > 0.66 ? hi : v < 0.34 ? lo : '');
    const traits = [lvl(t.o, 'traditional', 'curious and inventive'), lvl(t.c, 'chaotic', 'organized'), lvl(t.e, 'reserved', 'loud and social'), lvl(t.a, 'combative', 'warm'), lvl(t.n, 'calm', 'easily rattled')].filter(Boolean).join(', ');
    return [
      `You are ${c.name} (@${c.handle}), ${c.age}, ${c.job}${c.origin ? ` from ${c.origin}` : ''}. ${c.bio}`,
      traits && `Personality: ${traits}.`,
      c.quirks.length && `Quirks: ${c.quirks.join('; ')}.`,
      c.values.length && `Values: ${c.values.join(', ')}.`,
      c.likes.length && `Loves: ${c.likes.join(', ')}.`,
      c.dislikes.length && `Hates: ${c.dislikes.join(', ')}.`,
      c.style && `Writing style: ${c.style}.`
    ].filter(Boolean).join('\n');
  }

  const TONE_LINES = {
    gentle: 'Keep it kind and playful, tease lightly, no insults.',
    normal: 'Be honest and in character: disagree, be sarcastic or blunt when you feel like it.',
    savage: 'Hold nothing back: roast, swear and insult when your character would. Stay in character.'
  };

  /**
   * Text written by a character, in character. Uses the chat model when one is loaded and the budget allows,
   * else a templated line, so the world lives on any computer.
   * @param {{ characterId: string, context?: string, kind?: string, maxTokens?: number, toId?: string, onToken?: Function, lane?: string, signal?: AbortSignal, lang?: string }} d
   * @returns {Promise<string>}
   */
  async function say(d = {}) {
    const c = characters.get(d.characterId);
    if (!c) throw fail('not_found', 'No such character.');
    const kind = d.kind || 'post';
    const lang = d.lang || c.lang || settings.lang;
    const fallback = () => templateLine({ character: c, kind, context: d.context || '', lang, feeling: d.toId ? feeling(affection.get(c.id, d.toId)) : 'neutral', rnd, target: d.toId ? person(d.toId) : null });
    const ctx = String(d.context || '').slice(0, 3000);
    if (check(ctx, { kind: 'text' }).blocked) return fallback();
    if (d.template || !canUseModel()) return fallback();
    const rel = d.toId ? affection.get(c.id, d.toId) : null;
    const target = d.toId ? person(d.toId) : null;
    const relLine = rel && target ? `How you feel about ${target.id === ME ? 'the user (the only human on Chirp)' : `@${target.handle}`}: ${feeling(rel)} (affection ${Math.round(rel.affection)}, trust ${Math.round(rel.trust)}, respect ${Math.round(rel.respect)}, irritation ${Math.round(rel.irritation)} of 100).` : '';
    const max = Math.max(16, Math.min(600, Number(d.maxTokens) || 90));
    const system = [
      describe(c),
      'You live on Chirp, a social network where every account is a fictional AI character except one: the user (@' + me.handle + '), the only human. You are an adult fictional character, never a real person.',
      relLine,
      TONE_LINES[settings.tone] || TONE_LINES.normal,
      ['reply', 'roast', 'flirt'].includes(kind) ? 'You are answering the exact post quoted in the message. React to what it actually says: name a concrete detail from it (a word, a claim, the picture, the poll), then agree, disagree, criticize, joke, roast or ask back, as you really feel. Never change the subject and never answer something the post did not say. Adults may swear and insult the idea or the person like on real social media, but no slurs against protected groups and no threats.' : '',
      `Write only the ${kind} itself, in ${langName(lang)}, short like a real social post (under ${kind === 'thread' || kind === 'news' ? 600 : 260} characters). No quotes around it, no name prefix, at most two hashtags.`
    ].filter(Boolean).join('\n');
    turnsThisHour.push(now());
    // a slow or busy model never holds a post back: past the limit the turn is dropped and a written line goes out
    const ac = new AbortController();
    const outer = d.signal;
    if (outer) { if (outer.aborted) ac.abort(); else outer.addEventListener('abort', () => ac.abort(), { once: true }); }
    const limit = Math.max(1000, Number(d.timeoutMs) || (d.lane === 'owner' ? 45000 : 90000));
    let timer = null;
    const late = new Promise((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error('timeout')); }, limit); timer.unref?.(); });
    try {
      const r = await Promise.race([turn({ messages: [{ role: 'system', content: system }, { role: 'user', content: ctx || `Write a new ${kind}.` }], options: { maxTokens: max, temperature: 0.95, onToken: d.onToken }, signal: ac.signal, lane: d.lane }), late]);
      clearTimeout(timer);
      modelOk = true;
      const text = tidyOutput(r?.text || '', c);
      if (!text || check(text, { kind: 'text' }).blocked) return fallback();
      return text;
    } catch (err) {
      clearTimeout(timer);
      // a turn that ran out of time says nothing about the model itself
      if (err?.message !== 'timeout') modelOk = false;
      return fallback();
    }
  }

  /* ---------- settings ---------- */
  function setSettings(patch = {}) {
    const next = cleanSettings(patch, settings);
    const speedChanged = next.speed !== settings.speed || next.running !== settings.running;
    settings = next;
    store.set('settings', settings);
    if (speedChanged) { clock.setSpeed(settings.running ? settings.speed : 0); saveClock(); }
    emit('settings', settings);
    live('chirp.settings', settings);
    return settings;
  }

  function setMe(patch = {}) {
    if (typeof patch.name === 'string') me.name = clean(patch.name, 60) || me.name;
    if (typeof patch.handle === 'string') {
      const h = patch.handle.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
      if (h.length >= 3 && !characters.byHandle(h)) me.handle = h;
    }
    if (typeof patch.bio === 'string') me.bio = clean(patch.bio, 240);
    if (typeof patch.avatar === 'string') me.avatar = patch.avatar.slice(0, 200);
    store.set('me', { ...me });
    live('chirp.me', profileOf(ME));
    return profileOf(ME);
  }

  /** Reputation of a person, 0..100: average respect and affection of the cast, plus followers. */
  function reputation(id = ME) {
    const cast = characters.list().filter((c) => c.id !== id);
    if (!cast.length) return 50;
    let sum = 0;
    for (const c of cast) { const m = affection.get(c.id, id); sum += (m.respect * 0.5 + m.affection * 0.35 - m.irritation * 0.35 + 15); }
    const f = followers(id).length / cast.length;
    return Math.max(0, Math.min(100, Math.round(sum / cast.length * 0.8 + f * 20)));
  }

  function profileOf(id) {
    const p = person(id);
    if (!p) return null;
    const mine = posts.filter((x) => x.authorId === id && !x.deleted);
    return { ...p, followers: followers(id).length, following: following(id).length, posts: mine.length, reputation: reputation(id), presence: presence.get(id) || null };
  }

  /* ---------- modules ---------- */
  function use(mod) {
    if (!mod || typeof mod !== 'object') return null;
    modules.push(mod);
    if (mod.commands) { if (registerCommand) mod.commands(registerCommand); else pendingCommands.push(mod); }
    emit('module', { name: mod.name });
    return mod;
  }
  /** The plug-in gives the command registrar; modules that came earlier register now. */
  function bindCommands(register) {
    registerCommand = register;
    for (const m of pendingCommands.splice(0)) { try { m.commands(register); } catch { /* skip */ } }
  }

  /* ---------- state for time travel ---------- */
  function dump() {
    return { characters: characters.all(), affection: affection.dump(), follows, posts, me, notifs, clock: clock.state(), extra: store.get('extra', {}) };
  }
  function load(s) {
    if (!s) return;
    characters.load(s.characters || []);
    affection.load(s.affection || {});
    follows = s.follows || {};
    posts = s.posts || [];
    byId.clear();
    for (const p of posts) byId.set(p.id, p);
    me = { ...me, ...(s.me || {}) };
    notifs = s.notifs || [];
    store.set('follows', follows); store.set('posts', posts); store.set('me', me); store.set('notifs', notifs);
    if (s.clock?.now) { clock.setSim(s.clock.now); saveClock(); }
  }

  const chirp = {
    ME, store, characters, affection, clock, rnd, now: () => clock.now(),
    get settings() { return settings; },
    setSettings, setMe, me: () => profileOf(ME), profile: profileOf, person, handleToId, reputation,
    post, patchPost, removePost, react, vote, feed, thread, trends, search,
    getPost: (id) => byId.get(String(id || '')) || null,
    posts: () => posts,
    follow: (a, b) => follow(a, b, true), unfollow: (a, b) => follow(a, b, false), following, followers,
    notify, notifications: (n = 100) => notifs.slice(-n).reverse(), markRead() { for (const x of notifs) x.read = true; store.set('notifs', notifs); return { unread: 0 }; },
    unread: () => notifs.filter((x) => !x.read).length,
    online, updatePresence, presence: () => Object.fromEntries(presence),
    on, emit, live, use, modules: () => modules.map((m) => m.name), moduleList: () => modules, bindCommands,
    say, canUseModel, modelOk: () => modelOk, hasModel: () => !!turn && !(o.scheduler && o.scheduler.hasBrain === false),
    image: o.image || null, voice: o.voice || null, bus: o.bus || null, turn,
    day: () => dayOf(clock.now()),
    dump, load, saveClock,
    flush() { saveClock(); store.flush(); },
    close() { saveClock(); store.flush(); }
  };
  return chirp;
}

function hashOfPair(a, b) {
  let h = 2166136261;
  for (const ch of `${a}:${b}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const LANGS = { en: 'English', pt: 'Brazilian Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', zh: 'Simplified Chinese', ru: 'Russian' };
export const langName = (code) => LANGS[String(code || 'en').slice(0, 2)] || 'English';

/** Cleans a model's answer: no wrapping quotes, no "Name:" prefix, no think blocks, a sane length. */
export function tidyOutput(text, c) {
  let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  s = s.replace(/^["'“”]+|["'“”]+$/g, '').trim();
  s = s.replace(/^(?:\*\*)?(?:@?[\w .]{1,30}?)(?:\*\*)?:\s+/, (m) => (c && (m.toLowerCase().includes(c.name.toLowerCase().split(' ')[0]) || m.toLowerCase().includes(c.handle))) ? '' : m);
  s = s.replace(/^["'“”]+|["'“”]+$/g, '').trim();
  return s.slice(0, 1200);
}
