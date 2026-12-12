// The social side of Chirp, registered into the core with chirp.use(module): DMs with the user, group chats like
// real life, the love life state machine, Adult mode (off by default, 18+ confirmation, PIN lock, absent from the
// store build), Carreira (professional profiles, jobs, recruiters), Fotos (grids, stories, reels, influencers) and
// work drama. The core's plug-in imports this file and calls the default export with the chirp object:
//   const social = (await import('./social/index.js')).default(chirp, { bus, home });  chirp.use(social);
// Commands: chirp.dm.*, chirp.group.*, chirp.love.* (with chirp.love.adult.*), chirp.career.*, chirp.photos.*.
import { ME, sheetOf, castOf, feel, bump, speak, post, chance, liveOf, nowOf, fail, landing, toneOf, rng } from './util.js';
import { createAdult } from './adult.js';
import { createDms } from './dm.js';
import { createGroups } from './groups.js';
import { createLove } from './love.js';
import { createCareer } from './career.js';
import { createPhotos } from './photos.js';
import { createWork } from './work.js';
import { createMedia } from './media.js';

// Mean sim time between beats of each kind; a tick turns them into chances for the time that passed.
let voiceForFn = null;
import('../core/rooms.js').then((m) => { voiceForFn = m.voiceFor || null; }).catch(() => { /* core without rooms: default voice */ });

export const MEAN_MS = { dmStart: 50 * 60e3, groupBeat: 15 * 60e3, loveBeat: 90 * 60e3, careerBeat: 70 * 60e3, photoBeat: 35 * 60e3, workBeat: 45 * 60e3, userLove: 3 * 3600e3 };

/**
 * @param {any} chirp  the core object (src/chirp/core/world.js)
 * @param {{ bus?: any, home?: string, wait?: (ms: number) => Promise<void>, random?: () => number, seed?: number, buildAllowed?: boolean, sync?: boolean }} [o]
 *   sync: run follow-ups (replies) before the command returns; used by tests.
 */
export default function createSocial(chirp, o = {}) {
  // the core's plug-in calls it with one object: { chirp, bus, config: { home }, sim, voice, ... }
  if (chirp && chirp.chirp && !chirp.characters) {
    const a = chirp;
    chirp = a.chirp;
    o = { ...a, home: a.config?.home ? `${a.config.home}` : a.home, ...o };
  }
  const live = liveOf(chirp, o.bus);
  const queue = new Set();
  const moodMap = new Map();
  const ctx = {
    chirp, live,
    now: () => nowOf(chirp),
    r: o.random || (o.seed !== undefined ? rng(o.seed) : Math.random),
    wait: o.wait || ((ms) => new Promise((res) => setTimeout(res, Math.max(0, ms / Math.max(1, Number(chirp?.settings?.speed) || 1))))),
    /** Runs something after the command returned (a reply being written), keeping track for flush(). */
    later(fn) {
      const p = Promise.resolve().then(fn).catch((err) => console.warn('[chirp.social]', err?.message)).finally(() => queue.delete(p));
      queue.add(p);
      return p;
    },
    async flush() { while (queue.size) await Promise.all([...queue]); },
    rates: Object.fromEntries(Object.keys(MEAN_MS).map((k) => [k, 0])),
    moods: { of: (id) => moodMap.get(id) || 'calm', set: (id, m) => moodMap.set(id, m) },
    /** The local voice of a character for voice notes: { voice, rate, lang } (core rooms.js when present). */
    voiceOf: (id) => { const c = sheetOf(chirp, id); return voiceForFn ? voiceForFn(c, chirp?.settings?.lang) : { voice: null, rate: 1, lang: chirp?.settings?.lang || 'en' }; },
    media: createMedia({ home: o.home || chirp?.home }),
    /** A notification for the user: the core keeps it in the bell and sends chirp.notify to the window. */
    notify: (n) => { try { if (typeof chirp?.notify === 'function') chirp.notify(n); else live('chirp.notify', n); } catch { /* no window */ } },
  };
  ctx.rates.dmCooldownMs = 3 * 3600e3;
  ctx.rates.careerStepMs = 2 * 3600e3;
  ctx.adult = createAdult(chirp, { now: () => Date.now(), buildAllowed: o.buildAllowed });
  ctx.dms = createDms(ctx);
  ctx.groups = createGroups(ctx);
  ctx.love = createLove(ctx);
  ctx.career = createCareer(ctx);
  ctx.photos = createPhotos(ctx);
  ctx.work = createWork(ctx);
  ctx.photoOf = (id, scene) => ctx.photos.photoOf(id, scene);

  /** A character vents about the user on the feed; friends of the user step in. */
  ctx.behindBack = async (id, why = 'dm') => {
    const text = await speak(chirp, { characterId: id, kind: 'social.behindback', context: `You are annoyed with the user (the one human) because of ${why === 'post' ? 'something they posted' : 'how they talked to you'}. Post about them on the feed without tagging them: sarcastic, a roast or a rant, as your personality and the tone setting allow.`, maxTokens: 90 });
    if (!text) return null;
    const p = await post(chirp, { authorId: id, text, kind: 'text', tab: 'feed', meta: { social: 'behindback', about: ME } });
    live('chirp.event', { kind: 'social.behindback', who: id, about: ME, postId: p?.id || null });
    const defenders = castOf(chirp).filter((c) => c.id !== id && feel(chirp, c.id, ME).affection >= 65).slice(0, 2);
    for (const d of defenders) {
      const t = await speak(chirp, { characterId: d.id, kind: 'social.defend', context: `${sheetOf(chirp, id)?.name} just posted this about the user, your friend: "${text.slice(0, 280)}". Defend the user in a reply, in your style.`, maxTokens: 70 });
      if (t && p?.id) await post(chirp, { authorId: d.id, text: t, kind: 'text', tab: 'feed', replyTo: p.id, meta: { social: 'defend', about: ME } });
      bump(chirp, d.id, id, { irritation: 10, affection: -5 }, 'defended the user');
    }
    return p;
  };

  let lastAt = 0;
  let busy = false;
  const seenPosts = new Set();
  const offPost = typeof chirp?.on === 'function' ? chirp.on('post', (p) => mod.onPost(p)) : null;
  const loaded = Promise.all([ctx.adult.status(), ctx.dms.load(), ctx.groups.load(), ctx.love.load(), ctx.career.load(), ctx.photos.load()]);

  /** Honest reactions to what the user posts: some like it, some disagree, roast or vent; the boss reacts. */
  async function reactToUser(p) {
    const land = landing(p.text);
    const cast = castOf(chirp).sort(() => ctx.r() - 0.5);
    const critics = cast.filter((c) => { const f = feel(chirp, c.id, ME); return f.irritation >= 40 || f.affection < 35; }).slice(0, 1);
    for (const c of critics) {
      if (!chance(toneOf(chirp) === 'gentle' ? 0.3 : 0.6, ctx.r)) continue;
      const t = await speak(chirp, { characterId: c.id, kind: 'social.disagree', context: `The user (the one human) posted: "${String(p.text || '').slice(0, 280)}". You do not like it or them much. Reply honestly: disagree, be sarcastic or roast them, as your personality and the tone setting allow.`, maxTokens: 70 });
      if (t) await post(chirp, { authorId: c.id, text: t, kind: 'text', tab: p.tab || 'feed', replyTo: p.id, meta: { social: 'disagree' } });
      bump(chirp, c.id, ME, { irritation: land.insult ? 10 : 3 }, 'user post');
      if (feel(chirp, c.id, ME).irritation >= 70 && chance(0.3, ctx.r)) await ctx.behindBack(c.id, 'post');
    }
    await ctx.work.onUserPost(p);
  }

  const R = (fn) => async (data = {}) => { await loaded; return fn(data || {}); };
  const need = (v, name) => { if (v === undefined || v === null || v === '') throw fail('bad_request', `${name} is required.`); return v; };
  const sync = async (x) => { if (o.sync) await ctx.flush(); return x; };
  const mediaRef = (m) => (m && typeof m === 'object' ? m : null);

  const commands = {
    // DMs
    'chirp.dm.list': R(() => ctx.dms.list()),
    'chirp.dm.open': R((d) => ctx.dms.open(need(d.id, 'id'))),
    'chirp.dm.send': R(async (d) => sync(await ctx.dms.send(need(d.id, 'id'), { text: d.text, kind: d.kind, media: mediaRef(d.media) }))),
    'chirp.dm.block': R((d) => ctx.dms.block(need(d.id, 'id'), d.on !== false)),
    'chirp.dm.mute': R((d) => ctx.dms.mute(need(d.id, 'id'), d.on !== false)),
    'chirp.dm.photo': R(async (d) => sync(await ctx.love.askPhoto(need(d.id, 'id'), { explicit: d.explicit === true }))),
    'chirp.dm.upload': R((d) => { const m = ctx.media.save({ data: d.data, mime: d.mime }); return { socialMedia: m.id, mime: m.mime, bytes: m.bytes }; }),
    'chirp.dm.media': R((d) => ({ url: ctx.media.read(d.id) })),
    // groups
    'chirp.group.list': R(() => ctx.groups.list()),
    'chirp.group.seed': R(() => ctx.groups.seed()),
    'chirp.group.open': R((d) => ctx.groups.open(need(d.id, 'id'))),
    'chirp.group.create': R(async (d) => sync(await ctx.groups.create({ name: d.name, members: Array.isArray(d.members) ? d.members : [], kind: d.kind }))),
    'chirp.group.send': R(async (d) => sync(await ctx.groups.send(need(d.id, 'id'), { kind: d.kind, text: d.text, media: mediaRef(d.media), replyTo: d.replyTo || null, poll: d.poll, event: d.event }))),
    'chirp.group.react': R((d) => ctx.groups.react(need(d.id, 'id'), need(d.messageId, 'messageId'), d.reaction)),
    'chirp.group.vote': R((d) => ctx.groups.vote(need(d.id, 'id'), need(d.messageId, 'messageId'), d.option)),
    'chirp.group.rsvp': R((d) => ctx.groups.rsvp(need(d.id, 'id'), need(d.messageId, 'messageId'), d.answer)),
    'chirp.group.pin': R((d) => ctx.groups.pin(need(d.id, 'id'), need(d.messageId, 'messageId'), d.on !== false)),
    'chirp.group.rename': R((d) => ctx.groups.rename(need(d.id, 'id'), d.name)),
    'chirp.group.add': R(async (d) => sync(await ctx.groups.add(need(d.id, 'id'), need(d.memberId, 'memberId')))),
    'chirp.group.remove': R((d) => ctx.groups.remove(need(d.id, 'id'), need(d.memberId, 'memberId'))),
    'chirp.group.admin': R((d) => ctx.groups.setAdmin(need(d.id, 'id'), need(d.memberId, 'memberId'), d.on !== false)),
    'chirp.group.silence': R((d) => ctx.groups.muteMember(need(d.id, 'id'), need(d.memberId, 'memberId'), Number(d.minutes ?? 60))),
    'chirp.group.mute': R((d) => ctx.groups.mute(need(d.id, 'id'), d.on !== false)),
    'chirp.group.leave': R((d) => ctx.groups.leave(need(d.id, 'id'), ME)),
    'chirp.group.sticker': R((d) => ctx.groups.makeSticker({ media: mediaRef(d.media) })),
    // love and Adult mode
    'chirp.love.status': R((d) => ctx.love.statusOf(need(d.id, 'id'))),
    'chirp.love.graph': R(() => ctx.love.graph()),
    'chirp.love.ask': R(async (d) => sync(await ctx.love.ask(need(d.id, 'id'), d.step))),
    'chirp.love.adult.status': R(() => ctx.adult.status()),
    'chirp.love.adult.enable': R((d) => ctx.adult.enable({ confirm18: d.confirm18 === true })),
    'chirp.love.adult.disable': R(() => ctx.adult.disable()),
    'chirp.love.adult.onboarding': R((d) => ctx.adult.answerOnboarding({ yes: d.yes === true, profile: d.profile })),
    'chirp.love.adult.lock': R((d) => ctx.adult.setLock({ pin: d.pin ?? null, oldPin: d.oldPin })),
    'chirp.love.adult.unlock': R((d) => ctx.adult.unlock({ pin: d.pin })),
    'chirp.love.adult.lockNow': R(() => ctx.adult.lockNow()),
    // Carreira
    'chirp.career.profile': R((d) => ctx.career.profile(d.id || ME)),
    'chirp.career.edit': R((d) => ctx.career.editMine(d)),
    'chirp.career.endorse': R((d) => ctx.career.endorse(need(d.id, 'id'), d.skill)),
    'chirp.career.recommend': R(async (d) => sync(await ctx.career.askRecommendation(need(d.id, 'id')))),
    'chirp.career.jobs': R(() => ({ jobs: ctx.career.jobs(), myJob: ctx.career.myJob() })),
    'chirp.career.postJob': R(() => ctx.career.postJob()),
    'chirp.career.apply': R((d) => ctx.career.apply(need(d.jobId, 'jobId'), { note: d.note })),
    'chirp.career.applications': R(() => ctx.career.applications()),
    'chirp.career.offer': R(async (d) => sync(await ctx.career.answerOffer(need(d.id, 'id'), d.accept === true))),
    'chirp.career.companies': R(() => ctx.career.companies()),
    'chirp.career.company': R((d) => { const c = ctx.career.companyById(need(d.id, 'id')); if (!c) throw fail('not_found', 'No such company.'); return { ...c, jobs: ctx.career.jobs().filter((j) => j.companyId === c.id), people: (c.employees || []).map((id) => ({ id, name: sheetOf(chirp, id)?.name || id })) }; }),
    // Fotos
    'chirp.photos.feed': R(async () => ({ posts: await ctx.photos.feed(), stories: ctx.photos.stories(), influencers: ctx.photos.influencers(), filters: ctx.photos.FILTERS })),
    'chirp.photos.grid': R((d) => ctx.photos.grid(need(d.id, 'id'))),
    'chirp.photos.stories': R(() => ctx.photos.stories()),
    'chirp.photos.story': R((d) => ctx.photos.addStory(ME, { media: mediaRef(d.media), text: d.text, filter: d.filter })),
    'chirp.photos.view': R((d) => ctx.photos.viewStory(need(d.id, 'id'))),
    'chirp.photos.post': R(async (d) => sync(await ctx.photos.postMine({ media: mediaRef(d.media), caption: d.caption, filter: d.filter, reel: d.reel === true }))),
    'chirp.photos.like': R((d) => ctx.photos.like(need(d.postId, 'postId'))),
    'chirp.photos.comment': R((d) => ctx.photos.comment(need(d.postId, 'postId'), d.text)),
  };

  const mod = {
    name: 'social',
    ctx,
    commands(register) { for (const [name, fn] of Object.entries(commands)) register(name, fn); },
    /** Direct access for tests and other modules. */
    call(name, data) { const fn = commands[name]; if (!fn) throw fail('not_found', `Unknown command ${name}.`); return fn(data); },
    flush: () => ctx.flush(),
    /**
     * One step of the social world. The core's sim awaits module ticks, so the heavy part (model text) runs in
     * the background and the world keeps moving; a step still running makes the next one skip.
     * Returns { done } (a promise of what happened) for tests.
     */
    tick(sim, at) {
      if (busy) return { skipped: true, done: Promise.resolve(null) };
      busy = true;
      const done = (async () => {
        await loaded;
        const t = Number(at) || ctx.now();
        const dt = Math.max(0, Math.min(3600e3, lastAt ? t - lastAt : 60e3));
        lastAt = t;
        for (const [k, mean] of Object.entries(MEAN_MS)) ctx.rates[k] = 1 - Math.exp(-dt / mean);
        const d = new Date(t);
        const when = { hour: d.getHours(), weekday: d.getDay() };
        const out = {};
        // in this order, each one at most one beat; text goes through the core's throttled say()
        const step = async (k, fn) => { try { out[k] = await fn(); } catch (err) { console.warn('[chirp.social] tick', k, err?.message); } };
        await step('dm', () => ctx.dms.tick(t, when));
        await step('group', () => ctx.groups.tick(t, when));
        await step('love', () => ctx.love.tick(t));
        if (chance(ctx.rates.userLove, ctx.r)) await step('userLove', () => ctx.love.tickUser(t));
        await step('career', () => ctx.career.tick(t));
        await step('photos', () => ctx.photos.tick(t));
        await step('work', () => ctx.work.tick(t, when));
        return out;
      })().finally(() => { busy = false; });
      return { done };
    },
    onPost(p) {
      if (!p || p.authorId !== ME || p.meta?.social || seenPosts.has(p.id)) return;
      seenPosts.add(p.id);
      if (seenPosts.size > 300) seenPosts.delete(seenPosts.values().next().value);
      ctx.later(() => reactToUser(p));
    },
    /** Status line for the profile page of the core: relationship and professional headline. */
    profileExtras(id) { return { love: ctx.love.statusOf(id), headline: ctx.career.profileOf(id)?.headline || '', influencer: ctx.photos.isInfluencer(id) }; },
    close() { offPost?.(); },
  };
  return mod;
}
