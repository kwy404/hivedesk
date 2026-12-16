// The heartbeat of Chirp: a tick every few real seconds moves the simulation clock and lets each character act
// by its routine, mood and feelings: post, reply, quote, like, repost, follow and unfollow, argue and make up,
// start hashtags. The user's posts get reactions within seconds of real time at any speed (the user is the
// only human, so everyone notices). Text goes through chirp.say (the chat model in the background lane, one at
// a time, templates when the model is busy or missing); pictures through the media queue.
import { activityAt, hourIn, ONLINE } from './characters.js';
import { feeling } from './affection.js';
import { imageIdea, chartData } from './media.js';
import { ME } from './world.js';

export const TICK_MS = 3000;
const MIN = 60e3;
const HOUR = 3600e3;
/** Base rates per simulated hour for an online, average character. */
export const RATES = { post: 0.45, reply: 0.9, like: 3, repost: 0.25, quote: 0.12, follow: 0.06 };

const POS = /\b(love|great|amazing|awesome|thanks|thank you|congrats|beautiful|nice|good|best|adoro|amei|amo|lindo|linda|incrivel|parabens|obrigad[oa]|otimo|bom demais|perfeito|maravilh\w*|top)\b/i;
const NEG = /\b(hate|trash|stupid|idiot|dumb|ugly|worst|sucks|shut up|cringe|loser|odeio|lixo|idiota|burro|burra|feio|feia|pior|chato|chata|ridicul\w*|cala a boca|otario|vergonha)\b/i;
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** -1..1 how friendly a text sounds (a tiny word list, both languages). */
export function sentiment(text) {
  const t = fold(text);
  let s = 0;
  const pos = t.match(new RegExp(POS.source, 'gi'))?.length || 0;
  const neg = t.match(new RegExp(NEG.source, 'gi'))?.length || 0;
  s = (pos - neg * 1.5) / Math.max(1, pos + neg);
  return Math.max(-1, Math.min(1, s));
}

/** 0..1 how much a text touches what a character loves, and 0..1 what it hates. */
export function interest(c, text) {
  const t = fold(text);
  const hit = (list) => list.reduce((n, w) => n + (w && t.includes(fold(w).split(' ')[0]) ? 1 : 0), 0);
  return { love: Math.min(1, hit([...c.likes, ...c.topics, c.archetype]) / 2), hate: Math.min(1, hit(c.dislikes) / 1.5) };
}

/**
 * @param {{ chirp: any, media?: any, setTimer?: Function, clearTimer?: Function, now?: () => number, rnd?: () => number, maxQueue?: number }} o
 */
export function createSim(o) {
  const { chirp } = o;
  const rnd = o.rnd || chirp.rnd || Math.random;
  const realNow = o.now || Date.now;
  const media = o.media || null;
  const setTimer = o.setTimer || ((fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t; });
  const clearTimer = o.clearTimer || clearInterval;
  /** Delayed actions: { at, real?, run } (real: due by wall time, for reactions to the user). */
  let agenda = [];
  let timer = null;
  let lastSim = chirp.clock.now();
  let lastDay = chirp.day();
  let speaking = 0;
  const maxQueue = o.maxQueue ?? 2;
  const moods = chirp.store.get('moods', {}) || {};
  const stats = { ticks: 0, posts: 0, replies: 0, likes: 0, reposts: 0, quotes: 0, follows: 0, images: 0 };

  const cast = () => chirp.characters.list();
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const weighted = (items, w) => {
    const ws = items.map(w);
    const sum = ws.reduce((a, b) => a + Math.max(0, b), 0);
    if (sum <= 0) return null;
    let r = rnd() * sum;
    for (let i = 0; i < items.length; i++) { r -= Math.max(0, ws[i]); if (r <= 0) return items[i]; }
    return items[items.length - 1];
  };
  const mood = (id) => moods[id] ?? 0;
  const shiftMood = (id, d) => { moods[id] = Math.max(-1, Math.min(1, mood(id) * 0.9 + d)); chirp.store.set('moods', moods); };

  function isOnline(c, at) {
    const act = activityAt(c, hourIn(c.tz, at));
    return { act, p: (ONLINE[act] ?? 0.5) * (0.55 + c.traits.e * 0.7) };
  }

  /** Writes text in character; the model only when few turns wait (else a templated line right away). */
  async function speak(d, { priority = false } = {}) {
    const busy = speaking >= (priority ? maxQueue + 2 : maxQueue);
    speaking++;
    const key = d.key || `${d.characterId}:${realNow()}`;
    const typing = (on) => chirp.live('chirp.typing', { characterId: d.characterId, replyTo: d.replyTo || null, key, on });
    // replies to the user always show the typing mark, written by the model or not, so nobody stares at silence
    if (priority || (!busy && chirp.canUseModel())) typing(true);
    try {
      return await chirp.say({ ...d, template: busy || d.template, lane: priority ? 'owner' : 'peer', onToken: (tok) => chirp.live('chirp.stream', { characterId: d.characterId, key, token: tok }) });
    } finally { speaking--; typing(false); }
  }

  function recent(ms = 6 * HOUR, at = chirp.clock.now()) {
    return chirp.posts().filter((p) => !p.deleted && at - p.at < ms && p.tab === 'feed');
  }

  /* ---------- actions ---------- */
  /** A new post by c; opts.kind ('text', 'image', 'poll', 'thread') skips the roll (the "post now" of the cast). */
  async function doPost(c, at, opts = {}) {
    const trends = chirp.trends(5);
    const r = rnd();
    const useTrend = trends.length && r < 0.25;
    const ctxLines = [];
    if (useTrend) ctxLines.push(`Trending now on Chirp: #${trends[0].tag}. Join the conversation your way.`);
    const ev = chirp.store.get('currentEvent', null);
    if (ev && at - ev.at < 6 * HOUR) ctxLines.push(`Happening now: ${ev.title}. ${ev.text || ''}`);
    const world = chirp.store.get('worldNews', null);
    if (world?.items?.length && rnd() < 0.2) ctxLines.push(`Real world news you saw: ${pick(world.items).title}`);
    ctxLines.push(`It is ${new Date(at).getHours()}h, you are ${isOnline(c, at).act === 'work' ? 'at work' : 'free'}. Mood: ${mood(c.id) > 0.3 ? 'great' : mood(c.id) < -0.3 ? 'bad' : 'ok'}. Write a new post about ${pick(c.topics.length ? c.topics : c.likes)} or your day.`);
    const kindRoll = rnd();
    let kind = 'text';
    let mediaSpec = null;
    if (['text', 'image', 'poll', 'thread'].includes(opts.kind)) kind = opts.kind;
    else if (c.archetype === 'finance' && kindRoll < 0.35) mediaSpec = { type: 'chart', points: chartData(Math.floor(rnd() * 1e9)), label: pick(['$VINI', 'BTC', 'IBOV', '$HYPE', 'GOLD']) };
    else if (kindRoll < 0.12 && ['anime', 'chef', 'custom', 'designer', 'musician', 'gamer', 'conspiracy', 'oldman'].includes(c.archetype)) kind = 'image';
    else if (kindRoll > 0.95) kind = 'poll';
    else if (kindRoll > 0.9 && c.traits.o > 0.6) kind = 'thread';
    const text = await speak({ characterId: c.id, kind: kind === 'image' ? 'caption for a picture you are posting' : kind === 'thread' ? 'thread' : 'post', context: ctxLines.join('\n'), maxTokens: kind === 'thread' ? 220 : 90 });
    let out = text;
    if (useTrend && !out.toLowerCase().includes(`#${trends[0].tag}`) && rnd() < 0.6) out = `${out} #${trends[0].tag}`;
    else if (!/#\w/.test(out) && rnd() < 0.15 && c.topics[0]) out = `${out} #${c.topics[0].replace(/\s+/g, '')}`;
    const post = chirp.post({ authorId: c.id, text: out, kind: kind === 'image' ? 'image' : kind, poll: kind === 'poll' ? { options: pollOptions(c) } : undefined, media: mediaSpec });
    stats.posts++;
    if (kind === 'image' && media) {
      const ok = media.forPost(post, imageIdea(c, rnd), { refs: [] });
      if (ok) stats.images++;
      else chirp.patchPost(post.id, { kind: 'text' });
    }
    return post;
  }

  function pollOptions(c) {
    const sets = { anime: ['mecha', 'isekai', 'slice of life', 'sports'], gamer: ['open world', 'hacker games', 'shooters', 'puzzle'], oldman: ['radio', 'tv', 'newspaper'], chef: ['salty', 'sweet'], rust: ['Rust', 'also Rust'], finance: ['buy', 'sell', 'hold'] };
    return sets[c.archetype] || ['yes', 'no', 'it depends'];
  }

  /** Picks a post worth answering for a character: what it loves, people it feels strongly about, the user. */
  function targetFor(c, at, list = recent(8 * HOUR, at)) {
    const cands = list.filter((p) => p.authorId !== c.id && (!p.replyTo || rnd() < 0.3));
    return weighted(cands.slice(-120), (p) => {
      const m = chirp.affection.get(c.id, p.authorId);
      const i = interest(c, p.text);
      const strong = Math.abs(m.affection - 35) / 40 + m.irritation / 50 + m.attraction / 80;
      const fresh = 1 / (1 + (at - p.at) / HOUR);
      const user = p.authorId === ME ? 1.5 : 0;
      const follows = chirp.following(c.id).includes(p.authorId) ? 0.8 : 0;
      return (0.2 + i.love * 1.2 + i.hate * 1.1 + strong + user + follows) * fresh * (p.replies > 12 ? 0.5 : 1);
    });
  }

  async function doReply(c, at, target = null, { priority = false } = {}) {
    const p = target || targetFor(c, at);
    if (!p) return null;
    const author = chirp.person(p.authorId);
    if (!author) return null;
    const m = chirp.affection.get(c.id, p.authorId);
    const i = interest(c, p.text);
    let f = feeling(m);
    if (i.hate > 0.4 && f === 'neutral') f = 'annoyed';
    const parentLine = p.replyTo ? (() => { const q = chirp.getPost(p.replyTo); const qa = q && chirp.person(q.authorId); return q && qa ? `(It answers @${qa.handle}: "${q.text.slice(0, 200)}")\n` : ''; })() : '';
    const who = p.authorId === ME ? `the user @${author.handle} (the only human here)` : `@${author.handle}`;
    const extra = [
      p.media?.caption || p.media?.prompt ? `Their picture shows: ${String(p.media.caption || p.media.prompt).slice(0, 200)}` : '',
      Array.isArray(p.poll?.options) && p.poll.options.length ? `It is a poll: ${p.poll.options.map((o) => (typeof o === 'string' ? o : o?.label || o?.text || '')).filter(Boolean).join(' / ')}` : '',
      author.bio ? `About @${author.handle}: ${String(author.bio).slice(0, 160)}` : ''
    ].filter(Boolean).join('\n');
    const ctx = `${parentLine}${who} posted: "${p.text.slice(0, 500)}"\n${extra ? `${extra}\n` : ''}You feel ${f} toward them${i.hate > 0.4 ? ', and the topic annoys you' : i.love > 0.4 ? ', and you love the topic' : ''}. Reply to that exact post, about what it says.`;
    const text = await speak({ characterId: c.id, kind: 'reply', toId: p.authorId, context: ctx, maxTokens: 80, replyTo: p.id }, { priority });
    const body = text.toLowerCase().includes(`@${author.handle}`) ? text : `@${author.handle} ${text}`;
    const reply = chirp.post({ authorId: c.id, text: body, replyTo: p.id });
    stats.replies++;
    // the answer moves feelings both ways: friendly answers warm, hostile ones sting
    const s = sentiment(text);
    const hostile = f === 'hostile' || f === 'annoyed' || s < -0.3;
    if (p.authorId !== ME) {
      if (hostile) { chirp.affection.bump(p.authorId, c.id, { irritation: 6, affection: -3, trust: -2 }, 'argued'); chirp.affection.bump(c.id, p.authorId, { irritation: 2 }, 'argued'); shiftMood(p.authorId, -0.15); }
      else { chirp.affection.bump(p.authorId, c.id, 1.5, 'nice reply'); chirp.affection.bump(c.id, p.authorId, 0.8, 'talked'); }
      // a hostile reply may pull a friend of the target in to defend them
      if (hostile && rnd() < 0.35) defend(p.authorId, c.id, reply);
      // and the target may answer back (an argument or a conversation)
      const back = chirp.affection.get(p.authorId, c.id);
      const answerP = hostile ? 0.45 + back.irritation / 200 : 0.25;
      const t = chirp.characters.get(p.authorId);
      if (t && rnd() < answerP && depth(reply) < 6) later(at + (3 + rnd() * 25) * MIN, () => doReply(t, chirp.clock.now(), reply));
      // two that argue a lot and then talk nicely make up
      if (!hostile && back.irritation > 55 && rnd() < 0.3) { chirp.affection.bump(p.authorId, c.id, { irritation: -12, affection: 6 }, 'made up'); chirp.emit('makeup', { a: c.id, b: p.authorId, postId: reply.id }); }
    } else {
      if (hostile) chirp.emit('roast', { from: c.id, postId: reply.id });
    }
    return reply;
  }

  const depth = (p) => { let n = 0; let cur = p; while (cur?.replyTo && n < 20) { cur = chirp.getPost(cur.replyTo); n++; } return n; };

  function defend(victimId, attackerId, attack) {
    const friends = cast().filter((x) => x.id !== attackerId && x.id !== victimId).map((x) => ({ x, m: chirp.affection.get(x.id, victimId) })).filter((v) => v.m.affection > 60 || (victimId === ME && v.m.affection > 52));
    const f = friends.length ? weighted(friends, (v) => v.m.affection - 50) : null;
    if (!f) return;
    later(chirp.clock.now() + (4 + rnd() * 20) * MIN, async () => {
      const a = chirp.person(attackerId);
      const text = await speak({ characterId: f.x.id, kind: 'defend', toId: attackerId, context: `@${a?.handle} was rude to ${victimId === ME ? 'the user' : '@' + chirp.person(victimId)?.handle}: "${attack.text.slice(0, 300)}". Defend them and answer @${a?.handle}.` }, { priority: victimId === ME });
      chirp.post({ authorId: f.x.id, text: text.includes('@') ? text : `@${a?.handle} ${text}`, replyTo: attack.id });
      chirp.affection.bump(attackerId, f.x.id, { irritation: 5 }, 'was called out');
      chirp.affection.bump(victimId, f.x.id, { affection: 6, trust: 5 }, 'defended me');
      chirp.emit('defend', { from: f.x.id, victim: victimId, attacker: attackerId });
      stats.replies++;
    }, victimId === ME);
  }

  function doLike(c, at) {
    const p = weighted(recent(12 * HOUR, at).filter((x) => x.authorId !== c.id && !x.likes.includes(c.id)).slice(-150), (x) => {
      const m = chirp.affection.get(c.id, x.authorId);
      const i = interest(c, x.text);
      return (0.15 + m.affection / 60 + i.love - m.irritation / 80 - i.hate) * (1 + x.likes.length * 0.08);
    });
    if (!p) return null;
    chirp.react(p.id, c.id, 'like');
    stats.likes++;
    return p;
  }

  function doRepost(c, at) {
    const p = weighted(recent(12 * HOUR, at).filter((x) => x.authorId !== c.id && !x.reposts.includes(c.id) && !x.replyTo), (x) => {
      const m = chirp.affection.get(c.id, x.authorId);
      return (m.affection - 45) / 30 + interest(c, x.text).love + x.likes.length * 0.05;
    });
    if (!p) return null;
    chirp.react(p.id, c.id, 'repost');
    stats.reposts++;
    return p;
  }

  async function doQuote(c, at) {
    const p = targetFor(c, at, recent(12 * HOUR, at).filter((x) => !x.replyTo));
    if (!p) return null;
    const a = chirp.person(p.authorId);
    const f = chirp.affection.feeling(c.id, p.authorId);
    const text = await speak({ characterId: c.id, kind: 'quote', toId: p.authorId, context: `You are quoting this post by @${a?.handle} to your followers: "${p.text.slice(0, 400)}". You feel ${f} about them. Add your comment.` });
    const q = chirp.post({ authorId: c.id, text, quoteOf: p.id });
    stats.quotes++;
    if (['hostile', 'annoyed'].includes(f)) chirp.affection.bump(p.authorId, c.id, { irritation: 5, affection: -2 }, 'quoted me');
    return q;
  }

  function doFollow(c) {
    const others = [...cast().map((x) => x.id), ME].filter((id) => id !== c.id);
    const mine = new Set(chirp.following(c.id));
    const id = pick(others);
    const m = chirp.affection.get(c.id, id);
    if (!mine.has(id) && (m.affection > 52 || m.respect > 65 || m.attraction > 50 || (m.irritation > 60 && rnd() < 0.3))) { chirp.follow(c.id, id); stats.follows++; return id; }
    if (mine.has(id) && m.irritation > 78 && m.affection < 30) { chirp.unfollow(c.id, id); return id; }
    return null;
  }

  /* ---------- reactions to the user ---------- */
  function onUserPost(p) {
    const s = sentiment(p.text);
    const replyParent = p.replyTo ? chirp.getPost(p.replyTo) : null;
    const quoted = p.quoteOf ? chirp.getPost(p.quoteOf) : null;
    const mentioned = p.mentions.map((h) => chirp.handleToId(h)).filter((id) => id && id !== ME);
    const direct = new Set([...mentioned, replyParent?.authorId, quoted?.authorId].filter((id) => id && id !== ME));
    const speedK = Math.max(1, (chirp.clock.speed() || 1) / 5);
    const delay = (lo, hi) => ((lo + rnd() * (hi - lo)) * 1000) / speedK;
    for (const c of cast()) {
      const i = interest(c, p.text);
      const m = chirp.affection.get(c.id, ME);
      // what the user says moves how they feel: kind words, shared loves, insults and hated topics
      const toThem = direct.has(c.id);
      const d = { affection: (toThem ? s * 6 : s * 1.2) + i.love * 2 - i.hate * 2, respect: i.love * 1.5 + (s > 0 ? 0.5 : 0), irritation: (toThem && s < 0 ? 10 : 0) + i.hate * 4 - (s > 0 ? 1 : 0) };
      if (toThem || i.love > 0 || i.hate > 0 || Math.abs(s) > 0.3) chirp.affection.bump(c.id, ME, d, toThem ? 'talked to me' : 'read my post');
      const like = !p.replyTo && (m.affection / 120 + i.love * 0.4 - i.hate * 0.4 + (s > 0 ? 0.1 : 0)) > rnd() * 0.9;
      if (like) later(realNow() + delay(3, 40), () => { if (!chirp.getPost(p.id)?.likes.includes(c.id)) { chirp.react(p.id, c.id, 'like'); stats.likes++; } }, true);
    }
    // who answers: everyone named, then a few who care (love or hate the topic, strong feelings, outgoing people)
    const responders = [...direct].map((id) => chirp.characters.get(id)).filter(Boolean);
    const pool = cast().filter((c) => !direct.has(c.id));
    const extra = p.replyTo ? (rnd() < 0.3 ? 1 : 0) : 2 + Math.floor(rnd() * 2);
    for (let n = 0; n < extra && pool.length; n++) {
      const c = weighted(pool, (x) => { const i = interest(x, p.text); const m = chirp.affection.get(x.id, ME); return 0.2 + x.traits.e + i.love * 1.5 + i.hate * 1.5 + Math.abs(m.affection - 35) / 40 + m.irritation / 60; });
      if (!c) break;
      pool.splice(pool.indexOf(c), 1);
      responders.push(c);
    }
    responders.forEach((c, k) => later(realNow() + delay(4 + k * 6, 14 + k * 10), () => doReply(c, chirp.clock.now(), chirp.getPost(p.id), { priority: true }), 'owner'));
    if (!p.replyTo && rnd() < 0.25) {
      const c = weighted(pool, (x) => interest(x, p.text).love + interest(x, p.text).hate + 0.1);
      if (c) later(realNow() + delay(20, 60), async () => { await doQuote(c, chirp.clock.now()); }, true);
    }
  }

  /* ---------- the agenda ---------- */
  function later(at, run, real = false) {
    // answers to the user go out even when the world is paused or stopped: the user is waiting for them
    if (real === 'owner' && !timer && !chirp.settings.running) { const t = setTimeout(() => track(Promise.resolve().then(run)), Math.max(0, at - realNow())); t.unref?.(); return; }
    agenda.push({ at, run, real });
  }

  const inflight = new Set();
  function track(pr) {
    const p2 = Promise.resolve(pr).catch(() => null).finally(() => inflight.delete(p2));
    inflight.add(p2);
    return p2;
  }
  /** Each module ticks on its own: one still busy (writing with the model) skips this tick, none holds the clock. */
  const busyMods = new Set();
  function tickModules(at) {
    for (const m of chirp.moduleList()) {
      if (!m.tick || busyMods.has(m)) continue;
      busyMods.add(m);
      track(Promise.resolve().then(() => m.tick(chirp, at)).finally(() => busyMods.delete(m)));
    }
  }
  /** Waits until every action started so far is done (tests, fast forward). */
  async function settle() { while (inflight.size) await Promise.all([...inflight]); }

  async function runDue() {
    const simAt = chirp.clock.now();
    const wall = realNow();
    const paused = chirp.clock.speed() === 0;
    const due = agenda.filter((a) => (a.real ? a.at <= wall && (!paused || a.real === 'owner') : a.at <= simAt));
    agenda = agenda.filter((a) => !due.includes(a));
    // never awaited here: a slow model turn must not hold the clock (or the user's replies) back
    for (const a of due) track(Promise.resolve().then(a.run));
  }

  /** One step: due actions, then each character rolls for actions over the simulated time that passed. */
  async function tick() {
    stats.ticks++;
    const at = chirp.clock.now();
    const dt = Math.max(0, Math.min(at - lastSim, 2 * HOUR));
    lastSim = at;
    await runDue();
    if (!dt || !chirp.settings.running) return;
    chirp.updatePresence();
    // a blackout: the network is dark, only the agenda runs
    if ((chirp.store.get('blackoutUntil', 0) || 0) > at) { tickModules(at); return; }
    const jobs = [];
    const hours = dt / HOUR;
    for (const c of cast()) {
      const on = isOnline(c, at);
      if (on.p < 0.05) continue;
      const k = on.p * hours * (0.6 + Math.max(0, mood(c.id)) * 0.4 + (c.traits.n > 0.7 && mood(c.id) < -0.3 ? 0.5 : 0));
      const roll = (rate) => { const lambda = rate * k; let n = 0; let p = Math.exp(-lambda); let s = p; const u = rnd(); while (u > s && n < 4) { n++; p *= lambda / n; s += p; } return n; };
      for (let i = roll(RATES.like * (0.6 + c.traits.a * 0.8)); i > 0; i--) doLike(c, at);
      for (let i = roll(RATES.repost); i > 0; i--) doRepost(c, at);
      for (let i = roll(RATES.follow); i > 0; i--) doFollow(c);
      for (let i = roll(RATES.post * (0.5 + c.traits.e)); i > 0; i--) jobs.push(() => doPost(c, at));
      for (let i = roll(RATES.reply * (0.4 + c.traits.e * 0.6 + (1 - c.traits.a) * 0.4)); i > 0; i--) jobs.push(() => doReply(c, at));
      for (let i = roll(RATES.quote); i > 0; i--) jobs.push(() => doQuote(c, at));
    }
    // at high speeds keep the number of writes per tick sane
    for (const j of jobs.slice(0, 6)) track(j());
    const day = chirp.day(at);
    if (day !== lastDay) { const prev = lastDay; lastDay = day; chirp.emit('day', { day, prev, at }); }
    tickModules(at);
    chirp.emit('tick', { at, dt });
    if (stats.ticks % 10 === 0) chirp.saveClock();
  }

  let ticking = false;
  const safeTick = async () => { if (ticking) return; ticking = true; try { await tick(); } finally { ticking = false; } };
  const offPost = chirp.on('post', (p) => { if (p.authorId === ME) onUserPost(p); });

  return {
    tick: safeTick, settle, stats, realNow, agenda: () => agenda.length, mood, moods: () => ({ ...moods }), shiftMood,
    doPost, doReply, doLike, doRepost, doQuote, doFollow, later, sentiment,
    start() { if (!timer) timer = setTimer(safeTick, o.tickMs || TICK_MS); return true; },
    stop() { if (timer) clearTimer(timer); timer = null; },
    running: () => !!timer,
    /** Fast forward: n ticks of `simMs` each (tests and the "skip ahead" button). */
    async advance(simMs, n = 1) {
      for (let i = 0; i < n; i++) { chirp.clock.setSim(chirp.clock.now() + simMs); await safeTick(); await settle(); }
    },
    close() { this.stop(); offPost(); }
  };
}
