// Population of the Chirp world: millions of procedural people around the core cast. Three tiers: the core
// cast (src/chirp/core/cast.js), extended people (promoted from the crowd when they interact with the user or go
// viral, saved as full characters) and the crowd (seeds expanded on demand, rule driven, statistics only, no
// model calls). Also families, the For You bubble with plain reasons, and search across the whole world.
// Commands (person at this computer only, through the Chirp plug-in):
//   chirp.people.stats {}  chirp.people.person { id | index }  chirp.people.sample { n?, tribe?, key? }
//   chirp.people.search { q, type?: all|people|chirps|tags|photos|jobs|products|sites|groups, tribe?, city?, minFollowers? }
//   chirp.people.promote { id }  chirp.people.crowd { postId }  chirp.people.view { postId }
//   chirp.people.bubble {}  chirp.people.bubble.reset {}  chirp.people.bubble.mute { id, on? }  .boost { id, on? }  .lens { id?, minutes? }
//   chirp.people.character { id }  chirp.people.jobs { q?, city?, seniority? }  chirp.people.salary { occupationId|job, city?, seniority? }
//   chirp.people.customers { key, price?, tribes?, quality?, days? }  chirp.people.tribes {}
// Hooks on chirp.people: feed(d) (For You ranking, crowd numbers, adult mode filter), salaryOf(q), salaryFor(sheet),
// mentionsMinor(text, authorId, meta), customers(q), expand(index).
import { createNames, DEFAULT_TOTAL } from './names.js';
import { expand, toSheet } from './person.js';
import { createCrowd } from './crowd.js';
import { createBubble } from './bubble.js';
import { createFamilies, ADULT_AGE } from './families.js';
import { salaryOf, OCC, SENIORITY, workLife, occupation, workPost } from './jobs.js';
import { TRIBES, tribe, tribesOf, tribePost } from './tribes.js';
import { fromHex, hex, fold, rngOf, seedOf, unit, hash32 } from './seed.js';

const ME = 'me';
const WORLD_SEED = 0x6869766564657365n;
const fail = (code, message) => Object.assign(new Error(message), { code });
const CROWD_ID = /^cr([0-9a-z]{1,8})$/;

/**
 * @param {{ chirp: any, server?: { command: Function }, total?: number, seed?: bigint|string }} o
 */
export function createPeople(o) {
  const { chirp } = o;
  const store = chirp.store;
  const stored = store.get('people.seed', null);
  const worldSeed = o.seed != null ? BigInt(o.seed) : stored ? fromHex(stored) : WORLD_SEED;
  if (!stored) store.set('people.seed', hex(worldSeed));
  const names = createNames({ total: o.total || DEFAULT_TOTAL });
  const lang = () => String(chirp.settings?.lang || 'pt');
  const cache = new Map();
  const expandAt = (i) => {
    const idx = ((Math.floor(i) % names.size) + names.size) % names.size;
    let p = cache.get(idx);
    if (p) return p;
    p = expand({ names, worldSeed, index: idx, lang: lang(), now: chirp.clock.now() });
    cache.set(idx, p);
    if (cache.size > 4000) cache.delete(cache.keys().next().value);
    return p;
  };
  const indexOf = (id) => { const m = CROWD_ID.exec(String(id || '')); return m ? parseInt(m[1], 36) : null; };
  const extId = (index) => `x_${index.toString(36)}`;

  const crowd = createCrowd({ names, expandAt, lang });
  const bubble = createBubble({ store, now: () => chirp.clock.now() });
  const families = createFamilies({
    chirp, names, worldSeed, store, lang,
    onGrown: (kid, parent) => {
      const i = Math.floor(unit('grown', kid.id) * names.size);
      const base = expandAt(i);
      const sheet = toSheet({ ...base, name: `${kid.first} ${kid.last}`.trim(), first: kid.first, sex: kid.sex, age: ADULT_AGE, city: parent?.city || base.city, bio: base.bio });
      return { ...sheet, id: `g_${hash32(kid.id).toString(36)}`, handle: `${fold(kid.first)}_${fold(kid.last).slice(0, 8)}${(hash32(kid.id) % 90) + 10}`.replace(/[^a-z0-9_]/g, ''), tier: 'extended', grownFrom: kid.id };
    }
  });
  const S = { meFans: store.get('people.meFans', 0) || 0, counted: new Set(store.get('people.counted', []) || []), promoted: store.get('people.promoted', []) || [], ticks: 0, whyLog: [] };

  /* ---------- people ---------- */
  function summary(p) {
    return { id: p.id, index: p.index, name: p.name, handle: p.handle, age: p.age, city: p.city, job: p.job, tribes: p.tribes, tribeNames: p.tribes.map((x) => tribe(x)?.pt || x), followers: p.followers, seed: p.seed, look: { seed: p.look.seed }, tier: p.tier, promotedId: chirp.characters.get(extId(p.index)) ? extId(p.index) : null };
  }
  function personFull(p) {
    const w = workLife(occupation(p.occupationId));
    const t = p.tribes.map((x) => tribe(x)).filter(Boolean).map((x) => ({ id: x.id, name: x.pt, en: x.en, slang: (x.slang || []).slice(0, 6), gear: (x.gear || []).slice(0, 4), groups: x.groups || [], rivals: (x.rivals || []).map((r) => tribe(r)?.pt || r), jokes: (x.jokes || []).slice(0, 3) }));
    const r = rngOf(fromHex(p.seed));
    const posts = [0, 1, 2].map((k) => ({ text: k === 1 ? workPost(r, p, lang()) : tribePost(r, tribe(p.tribes[k % p.tribes.length]), { lang: lang(), city: p.city }), at: chirp.clock.now() - Math.floor((k + 1) * (2 + unit(p.seed, k) * 30) * 3600e3) })).filter((x) => x.text);
    return { ...summary(p), first: p.first, last: p.last, sex: p.sex, country: p.country, region: p.region, birthYear: p.birthYear, occupationId: p.occupationId, sector: p.sector, seniority: p.seniority, salary: p.salary, salaryRange: p.salaryRange, schedule: w.schedule, complaints: w.complaints.slice(0, 3), tools: w.tools.slice(0, 4), personality: p.personality, traits: p.traits, interests: p.interests, tribesFull: t, lookPrompt: p.lookPrompt, bio: p.bio, following: p.following, posts };
  }

  /** Makes a crowd person a full character (extended tier); the same index always gives the same character. */
  function promote(index, { reason = 'user', replyTo = null, text = null } = {}) {
    const id = extId(index);
    const have = chirp.characters.get(id);
    if (have && !have.removed) {
      if (replyTo && text) { try { chirp.post({ authorId: id, text, replyTo, kind: 'text' }); } catch { /* the reply is optional */ } }
      return have;
    }
    const p = expandAt(index);
    const c = chirp.characters.add(toSheet(p));
    if (!S.promoted.includes(id)) { S.promoted.push(id); store.set('people.promoted', S.promoted.slice(-400)); }
    try {
      if (replyTo && text) chirp.post({ authorId: c.id, text, replyTo, kind: 'text' });
      else { const r = rngOf(fromHex(p.seed)); const first = tribePost(r, tribe(p.tribes[0]), { lang: lang(), city: p.city }); if (first) chirp.post({ authorId: c.id, text: first, kind: 'text', meta: { promoted: reason } }); }
    } catch { /* the character is there anyway */ }
    chirp.emit?.('character', { id: c.id, promoted: true });
    return c;
  }

  /* ---------- the feed ---------- */
  const adultOn = () => !!chirp.settings?.adult?.enabled;
  const meStats = () => ({ meFans: S.meFans, followers: chirp.followers(ME).length });
  const crowdOf = (p, at = chirp.clock.now()) => crowd.stats(p, chirp.person(p.authorId), at, p.authorId === ME ? meStats() : {});
  function decorate(p, at, why = null) {
    const c = crowdOf(p, at);
    const out = { ...p, crowd: { views: c.views, likes: c.likes, reposts: c.reposts, comments: c.comments, viral: c.viral } };
    if (p.poll) out.crowd.poll = crowd.pollVotes(p, c);
    if (why) out.why = why;
    return out;
  }
  /** chirp.feed with the For You ranking of this person's bubble, crowd numbers and the adult mode guard. */
  function feed(d = {}) {
    const at = chirp.clock.now();
    const limit = Math.max(1, Math.min(100, Number(d.limit) || 30));
    const guard = (list) => (adultOn() ? list.filter((p) => !families.mentionsMinor(p.text, p.authorId, p.meta)) : list);
    if (d.mode === 'forYou' && (!d.before || Number(d.before) >= at)) {
      const base = chirp.feed({ ...d, limit: 100 });
      const ranked = bubble.rank(guard(base.items), { person: chirp.person, at, following: new Set(chirp.following(ME)), crowd: (p) => crowdOf(p, at), meHandle: chirp.me()?.handle }).slice(0, limit);
      S.whyLog = ranked.slice(0, 40).map((x) => ({ id: x.p.id, why: x.why }));
      const items = ranked.map((x) => decorate(x.p, at, x.why));
      return { items, next: items.length ? Math.min(...items.map((p) => p.at)) : null };
    }
    const r = chirp.feed(d);
    return { ...r, items: guard(r.items).map((p) => decorate(p, at)) };
  }

  /* ---------- learning ---------- */
  const off = [];
  const on = (ev, fn) => { const x = chirp.on?.(ev, (data) => { try { fn(data); } catch { /* never breaks the world */ } }); if (typeof x === 'function') off.push(x); };
  on('react', (f) => { if (f.who === ME && f.on) { const p = chirp.getPost(f.id); if (p) bubble.learn(f.kind === 'repost' ? 'repost' : 'like', { post: p, author: chirp.person(p.authorId) }); } });
  on('post', (p) => {
    if (p.authorId === ME) {
      const parent = p.replyTo ? chirp.getPost(p.replyTo) : p.quoteOf ? chirp.getPost(p.quoteOf) : null;
      if (parent) bubble.learn(p.replyTo ? 'reply' : 'quote', { post: parent, author: chirp.person(parent.authorId) });
    }
    // hard block: nothing marked adult may mention a minor
    if (p.meta?.adult && families.mentionsMinor(p.text, p.authorId, { ...p.meta, adult: undefined, minor: p.meta.minor })) chirp.patchPost(p.id, { deleted: true, text: '', media: null });
  });
  on('follow', (f) => { if (f.from === ME) bubble.learn(f.on ? 'follow' : 'unfollow', { author: chirp.person(f.to), personId: f.to }); });
  on('day', () => families.day());

  /** Each sim tick: the user's viral posts earn fans and pull a commenter out of the crowd; extended people post. */
  function tick(_c, at) {
    S.ticks++;
    if (S.ticks % 3 !== 0) return;
    const mine = chirp.posts().filter((p) => p.authorId === ME && !p.deleted && at - p.at < 3 * 24 * 3600e3).slice(-20);
    for (const p of mine) {
      const s = crowdOf(p, at);
      if (at - p.at > 6 * 3600e3 && !S.counted.has(p.id)) { S.counted.add(p.id); S.meFans += Math.floor(s.likes * 0.03); store.set('people.meFans', S.meFans); store.set('people.counted', [...S.counted].slice(-300)); }
      if (s.viral && !S.counted.has(`v:${p.id}`) && S.promoted.length < 300) {
        S.counted.add(`v:${p.id}`);
        const cm = crowd.comments(p, chirp.person(ME), at, 3)[0];
        if (cm) promote(cm.index, { reason: 'viral', replyTo: p.id, text: cm.text });
      }
    }
    // an extended person speaks now and then, from templates (no model)
    const ext = S.promoted.map((id) => chirp.characters.get(id)).filter((c) => c && !c.removed);
    if (ext.length && unit('extpost', at) < 0.25) {
      const c = ext[Math.floor(unit('extwho', at) * ext.length)];
      const r = rngOf(seedOf(worldSeed, hash32(`${c.id}:${at}`)));
      const p = c.crowdIndex != null ? expandAt(c.crowdIndex) : null;
      const text = p && r() < 0.4 ? workPost(r, p, lang()) : tribePost(r, tribe((c.tribes || [])[0]), { lang: lang(), city: c.city || '' });
      if (text) { try { chirp.post({ authorId: c.id, text, kind: 'text' }); } catch { /* skip */ } }
    }
  }

  /* ---------- search ---------- */
  function search(d = {}) {
    const q = String(d.q || '').trim().slice(0, 80);
    const type = d.type || 'all';
    const f = fold(q);
    const want = (k) => type === 'all' || type === k;
    const out = {};
    if (q) bubble.learn('search', { words: q });
    const hit = (s) => !f || fold(s).includes(f);
    if (want('people')) {
      const cast = chirp.characters.list().filter((c) => hit(`${c.name} ${c.handle} ${c.bio} ${c.job}`)).map((c) => ({ id: c.id, name: c.name, handle: c.handle, job: c.job, tier: c.tier || 'core', tribes: tribesOf(c) }));
      let crowdList = (q ? names.find(q, 60) : names.circle(`browse:${chirp.day()}`, 30)).map(expandAt);
      if (d.tribe) crowdList = crowdList.filter((p) => p.tribes.includes(d.tribe));
      if (d.city) crowdList = crowdList.filter((p) => fold(p.city).includes(fold(d.city)));
      if (d.minFollowers) crowdList = crowdList.filter((p) => p.followers >= Number(d.minFollowers));
      if (d.tribe && crowdList.length < 8 && !q) crowdList = crowd.matching(`tribe:${d.tribe}`, 20, [d.tribe]).map(expandAt);
      out.people = [...cast.filter((c) => !d.tribe || c.tribes.includes(d.tribe)).slice(0, 20), ...crowdList.slice(0, 40).map(summary)];
    }
    const posts = chirp.posts().filter((p) => !p.deleted && !(adultOn() && families.mentionsMinor(p.text, p.authorId, p.meta)));
    if (want('chirps')) out.chirps = posts.filter((p) => f && fold(p.text).includes(f)).slice(-30).reverse();
    if (want('photos')) out.photos = posts.filter((p) => (p.media?.type === 'image' || p.tab === 'fotos') && hit(`${p.text} ${p.media?.prompt || ''}`)).slice(-30).reverse();
    if (want('tags')) { const counts = new Map(); for (const p of posts) for (const t of p.tags || []) if (hit(t)) counts.set(t, (counts.get(t) || 0) + 1); out.tags = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag, count]) => ({ tag, count })); }
    if (want('jobs')) {
      out.jobs = { posts: posts.filter((p) => (p.kind === 'job' || p.tab === 'carreira') && hit(p.text)).slice(-20).reverse(), occupations: OCC.filter((x) => hit(`${x.pt} ${x.en}`)).slice(0, 30).map((x) => ({ ...x, pay: salaryOf({ occupationId: x.id, city: d.city || 'São Paulo' }) })) };
    }
    if (want('groups')) {
      const g = [];
      try { for (const c of chirp.moduleList().find((m) => m.name === 'communities')?.list?.() || []) if (hit(`${c.name || ''} ${c.id}`)) g.push({ id: c.id, name: c.name || c.id, kind: 'community' }); } catch { /* none */ }
      for (const t of TRIBES) for (const name of t.groups || []) if (f && fold(name).includes(f)) g.push({ id: `${t.id}:${name}`, name, kind: 'tribe', tribe: t.id, members: crowd.customers({ key: `grp:${name}`, price: 1, tribes: [t.id], quality: 0.9, days: 30 }).count * 3 });
      out.groups = g.slice(0, 30);
    }
    if (want('products') || want('sites')) {
      const econ = chirp.econ?.economy?.S || {};
      if (want('products')) out.products = (Array.isArray(econ.market?.listings) ? econ.market.listings : Object.values(econ.market?.listings || {})).filter((x) => hit(`${x.title || x.name || ''} ${x.description || ''}`)).slice(0, 30);
      if (want('sites')) out.sites = (Array.isArray(econ.companies) ? econ.companies : Object.values(econ.companies || {})).filter((x) => hit(`${x.name || ''} ${x.sector || ''} ${x.site || ''}`)).slice(0, 30).map((x) => ({ id: x.id, name: x.name, site: x.site || `${fold(x.name || x.id).replace(/[^a-z0-9]+/g, '')}.chirp`, sector: x.sector || '' }));
    }
    return { q, type, population: names.size, ...out };
  }

  /* ---------- commands ---------- */
  const personOf = (d) => {
    const i = d.index != null ? Number(d.index) : indexOf(d.id);
    if (i == null || !Number.isFinite(i)) throw fail('not_found', 'No such person.');
    return expandAt(i);
  };
  const commands = {
    'chirp.people.stats': () => ({ ...names.counts(), occupations: OCC.length, tribes: TRIBES.length, extended: S.promoted.length, cast: chirp.characters.list().length, meFans: S.meFans, worldSeed: hex(worldSeed) }),
    'chirp.people.person': (d) => { const p = personOf(d); return { person: personFull(p), promotedId: chirp.characters.get(extId(p.index)) ? extId(p.index) : null }; },
    'chirp.people.sample': (d) => {
      const n = Math.max(1, Math.min(60, Number(d.n) || 24));
      const idx = d.tribe ? crowd.matching(`tribe:${d.tribe}:${d.key || chirp.day()}`, n, [d.tribe]) : names.circle(String(d.key || `near:${chirp.day()}`), n);
      return { list: idx.map(expandAt).map(summary), population: names.size };
    },
    'chirp.people.search': (d) => search(d),
    // a crowd member the person answers or opens becomes a full character; with postId and text, their comment becomes a real reply
    'chirp.people.promote': (d) => {
      const p = personOf(d);
      const parent = d.postId ? chirp.getPost(d.postId) : null;
      const c = promote(p.index, parent && d.text ? { reason: 'reply', replyTo: parent.id, text: String(d.text).slice(0, 280) } : {});
      return { id: c.id, name: c.name, handle: c.handle };
    },
    'chirp.people.crowd': (d) => { const p = chirp.getPost(d.postId); if (!p) throw fail('not_found', 'That chirp is gone.'); const at = chirp.clock.now(); const st = crowdOf(p, at); return { stats: st, comments: crowd.comments(p, chirp.person(p.authorId), at, 8), poll: p.poll ? crowd.pollVotes(p, st) : null, why: S.whyLog.find((x) => x.id === p.id)?.why || null }; },
    'chirp.people.view': (d) => { const p = chirp.getPost(d.postId); if (p) bubble.learn('view', { post: p, author: chirp.person(p.authorId) }); return { ok: !!p }; },
    'chirp.people.bubble': () => ({ ...bubble.map(), recent: S.whyLog.slice(0, 20).map((x) => ({ ...x, text: String(chirp.getPost(x.id)?.text || '').slice(0, 140), authorId: chirp.getPost(x.id)?.authorId || null })), cast: chirp.characters.list().slice(0, 30).map((c) => ({ id: c.id, name: c.name, ...bubble.of(c) })), tribes: bubble.tribesKnown(), mapTribes: bubble.map().tribes }),
    'chirp.people.bubble.reset': () => bubble.reset(),
    'chirp.people.bubble.mute': (d) => bubble.mute(String(d.id || ''), d.on !== false),
    'chirp.people.bubble.boost': (d) => bubble.boost(String(d.id || ''), d.on !== false),
    // d.characterId: see the world as that character does (their bubble), else one of the lenses
    'chirp.people.bubble.lens': (d) => {
      const c = d.characterId ? chirp.characters.get(d.characterId) : null;
      if (c) return bubble.lens(`char:${c.id}`, Number(d.minutes) || 30, tribesOf(c), c.name);
      return bubble.lens(d.id || null, Number(d.minutes) || 30);
    },
    'chirp.people.character': (d) => {
      const c = chirp.characters.get(d.id);
      if (!c) throw fail('not_found', 'No such character.');
      return { id: c.id, tier: c.tier || 'core', audience: crowd.audienceOf(c.id), tribes: tribesOf(c).map((x) => ({ id: x, name: tribe(x)?.pt || x })), bubble: bubble.of(c), family: families.view(c.id), pay: salaryOf({ occupationId: c.occupationId, job: c.job, city: c.city || String(c.origin || '').split(',')[0], age: c.age }) };
    },
    'chirp.people.jobs': (d) => { const f = fold(d.q || ''); return { list: OCC.filter((x) => !f || fold(`${x.pt} ${x.en} ${x.sector}`).includes(f)).slice(0, 80).map((x) => ({ ...x, pay: salaryOf({ occupationId: x.id, city: d.city || 'São Paulo', seniority: d.seniority }), schedule: workLife(x).schedule })), seniority: SENIORITY.map((s) => s.id), total: OCC.length }; },
    'chirp.people.salary': (d) => salaryOf(d),
    'chirp.people.customers': (d) => crowd.customers(d),
    'chirp.people.tribes': () => ({ list: TRIBES.map((t) => ({ id: t.id, name: t.pt, en: t.en, family: t.family, topics: t.topics, slang: (t.slang || []).slice(0, 5), rivals: t.rivals || [] })) })
  };

  const api = {
    feed, expand: expandAt, summary, promote, search, crowd, bubble, families, names,
    salaryOf, salaryFor: (c = {}) => salaryOf({ occupationId: c.occupationId, job: c.job, city: c.city || String(c.origin || '').split(',')[0], age: c.age }).median,
    mentionsMinor: (text, authorId, meta) => families.mentionsMinor(text, authorId, meta),
    customers: (q) => crowd.customers(q)
  };
  chirp.people = api;

  return {
    name: 'people', api, tick,
    commands(register) { for (const [k, fn] of Object.entries(commands)) register(k, (d) => fn(d || {})); },
    close() { for (const f of off) f(); }
  };
}

/** Plug-in entry (src/chirp/plugin.js loads src/chirp/<part>/index.js the same way for social and econ). */
export default function peoplePlugin(o) {
  return createPeople(o);
}
