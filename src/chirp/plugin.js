// The Chirp plug-in: the living social world of AI characters (src/chirp/core), its social side (DMs, groups,
// love life, Carreira, Fotos: src/chirp/social) and its economy (Favo bank, brokerage, marketplace, companies:
// src/chirp/econ) and its population (millions of procedural people, bubbles, families: src/chirp/people), loaded when present. Commands are for the person at this computer only.
//   chirp.state {}                                   -> settings, clock, me, cast, presence, unread, trends, model, media
//   chirp.feed { tab?, mode?, before?, limit?, authorId?, tag?, community?, kind? } -> { items, next }
//   chirp.thread { id }  chirp.post { text, replyTo?, quoteOf?, kind?, poll?, community?, tab?, media? }
//   chirp.react { id, kind }  chirp.vote { id, option }  chirp.delete { id }  chirp.follow { id, on }
//   chirp.profile { id }  chirp.characters {}  chirp.character.create { prompt? | preset? }  .update { id, patch }  .remove { id }
//   chirp.character.post { id, kind? }  (that character posts now: text, image, poll or thread)
//   chirp.archetypes {}  chirp.me.update { name?, handle?, bio? }  chirp.settings { ...patch }
//   chirp.notifications {}  chirp.notifications.read {}  chirp.trends {}  chirp.search { q }  chirp.graph {}
//   chirp.events {}  chirp.event.inject { text }  chirp.event.schedule { kind, at?, inMinutes?, title?, text? }  chirp.event.cancel { id }
//   chirp.stories {}  chirp.recaps {}  chirp.recap { day? }  chirp.papers {}
//   chirp.rooms {}  chirp.room { id }  chirp.room.start { topic?, hostId? }  chirp.room.join|leave|end { id }  chirp.room.say { id, text }
//   chirp.history.days {}  chirp.history.day { day }  chirp.history.branch { day, without? }  chirp.worlds {}  chirp.world.open { id }
//   chirp.export.thread { id, video? }  chirp.communities {}  chirp.community.join { id, on }  chirp.skip { minutes }
//   chirp.start {}  chirp.stop {}
// Live frames: chirp.post, chirp.update, chirp.react, chirp.count, chirp.follow, chirp.presence, chirp.typing, chirp.stream,
// chirp.notify, chirp.event, chirp.room, chirp.settings, chirp.character, chirp.affection, chirp.me, chirp.world.
import fs from 'node:fs';
import path from 'node:path';
import { createChirp, ME } from './core/world.js';
import { seedCast } from './core/cast.js';
import { createSim } from './core/sim.js';
import { createMedia } from './core/media.js';
import { createNarrator } from './core/narrator.js';
import { createEvents } from './core/events.js';
import { createRooms, voiceFor } from './core/rooms.js';
import { createHistory, branchState } from './core/history.js';
import { createCommunities } from './core/communities.js';
import { createRealWorld } from './core/realworld.js';
import { threadScript, threadVideo } from './core/export.js';
import { EXTRA_ARCHETYPES, sheetFromPreset, sheetFromPrompt } from './core/creator.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const BRANCH_ID = /^br_[a-z0-9]{4,30}$/;

/**
 * @param {{ bus: any, scheduler?: any, server: { command: Function, route?: Function }, config?: { home?: string },
 *   image?: any, voice?: any, video?: any, world?: any, log?: Function, autostart?: boolean, tickMs?: number, now?: () => number }} o
 */
export default async function chirpPlugin(o) {
  const { bus, scheduler, server } = o;
  const home = o.config?.home || null;
  const log = o.log || (() => {});
  const registered = new Set();
  /** @type {any} the open world */
  let W = null;

  /** One registrar for every world: the server command is added once and dispatches to the open world. */
  function registerOn(world) {
    return (name, fn, spec = {}) => {
      world.handlers.set(name, fn);
      if (registered.has(name)) return;
      registered.add(name);
      server.command(name, async (d, client, ctx) => {
        const kind = ctx?.origin?.kind || 'user';
        if (kind !== 'user') throw fail('forbidden', 'Chirp is for the person at this computer.');
        const h = W?.handlers.get(name);
        if (!h) throw fail('unavailable', 'This part of Chirp is not loaded.');
        return h(d || {}, client, ctx);
      }, { local: true, ...spec });
    };
  }

  function worldDir(id) {
    if (!home) return null;
    return id === 'main' ? path.join(home, 'chirp') : path.join(home, 'chirp', 'branches', id);
  }

  /** Settings a new branch keeps from the world it comes from (Adult mode stays with its own confirmation). */
  const carried = (s) => (s ? { running: s.running, speed: s.speed, tone: s.tone, light: s.light, brain: s.brain, lang: s.lang, background: s.background, world: s.world, budget: s.budget, langChosen: s.langChosen } : null);

  async function openWorld(id = 'main', seed = null, settings = null) {
    if (W) { W.sim.close(); for (const m of [W.narrator, W.history]) m?.close?.(); W.chirp.close(); }
    const chirp = createChirp({ dir: worldDir(id), bus, scheduler, turn: o.turn, image: o.image, voice: o.voice, now: o.now });
    if (seed) { chirp.load(seed); chirp.store.set('opened', true); }
    if (settings) { try { chirp.setSettings(settings); } catch { /* the branch keeps its defaults */ } }
    const media = createMedia({ chirp, image: o.image, now: o.now });
    const sim = createSim({ chirp, media, now: o.now });
    const narrator = createNarrator({ chirp, sim });
    const events = createEvents({ chirp, sim, narrator });
    const rooms = createRooms({ chirp, now: o.now });
    const history = createHistory({ chirp });
    const communities = createCommunities({ chirp, sim });
    const realworld = createRealWorld({ chirp, world: o.world, now: o.now });
    for (const m of [narrator, events, rooms, communities, realworld]) chirp.use(m);
    W = { id, chirp, sim, media, narrator, events, rooms, history, communities, realworld, handlers: new Map() };
    const register = registerOn(W);
    coreCommands(W, register);
    chirp.bindCommands(register);
    // the social and econ parts of Chirp, each from its own folder when it is there
    for (const part of ['social', 'econ', 'people', 'apps', 'society']) {
      try {
        // literal paths, so the import also resolves under test runners that rewrite import.meta.url
        const mod = await (part === 'social' ? import('./social/index.js') : part === 'econ' ? import('./econ/index.js') : part === 'people' ? import('./people/index.js') : part === 'society' ? import('./society/index.js') : import('./apps/index.js')).catch((err) => { if (err?.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes(`/${part}/index.js`)) return null; throw err; });
        if (!mod) continue;
        const r = await mod.default?.({ chirp, bus, scheduler, server: { command: register, route: server.route }, config: { home }, image: o.image, voice: o.voice, sim, handlers: W.handlers });
        if (r && typeof r === 'object' && r.name && !chirp.modules().includes(r.name)) chirp.use(r);
      } catch (err) { log(`chirp ${part} failed to load: ${err.message}`); }
    }
    // the world wakes the first time the person opens Chirp, and from then on whenever the app runs
    if (chirp.store.get('opened', false)) activate(W);
    bus?.live?.('chirp.world', { id });
    return W;
  }

  /** Seeds the cast of a new world and starts its clock. */
  function activate(w) {
    const { chirp, sim, media } = w;
    if (!chirp.store.get('opened', false)) chirp.store.set('opened', true);
    if (seedCast(chirp) > 0) chirp.setSettings({});
    // portraits for the cast, a few at a time as the picture budget allows
    if (!chirp.settings.light) for (const c of chirp.characters.list().slice(0, 3)) media.portrait(c);
    if (chirp.settings.running && o.autostart !== false && !sim.running()) sim.start();
  }

  const worlds = () => {
    const out = [{ id: 'main' }];
    const dir = home ? path.join(home, 'chirp', 'branches') : null;
    if (dir) { try { for (const f of fs.readdirSync(dir)) if (BRANCH_ID.test(f)) { let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(dir, f, 'branch.json'), 'utf8')); } catch { /* none */ } out.push({ id: f, ...meta }); } } catch { /* none yet */ } }
    return out.map((w) => ({ ...w, open: W?.id === w.id }));
  };

  function coreCommands(w, reg) {
    const { chirp, sim, narrator, events, rooms, history, communities, media } = w;
    const summary = (c) => ({ id: c.id, handle: c.handle, name: c.name, bio: c.bio, archetype: c.archetype, job: c.job, age: c.age, avatarImageId: c.avatarImageId || null, look: { seed: c.look?.seed }, title: c.title || null, ai: true });
    const state = () => ({
      world: w.id, settings: chirp.settings, clock: chirp.clock.state(), me: chirp.me(), following: chirp.following(ME), cast: chirp.characters.list().map(summary), presence: chirp.presence(),
      unread: chirp.unread(), trends: chirp.trends(8), model: { has: chirp.hasModel(), ok: chirp.modelOk() }, media: media.status(), modules: chirp.modules(),
      sim: { running: sim.running(), stats: sim.stats }, worldNews: w.realworld.state(), rooms: rooms.list().filter((r) => r.live)
    });

    reg('chirp.state', () => { if (!sim.running() || !chirp.characters.all().length) activate(w); chirp.updatePresence(); return state(); });
    // with the chirps the page quotes or answers, so cards can show them
    const withRefs = (r) => ({ ...r, refs: [...new Set(r.items.flatMap((p) => [p.quoteOf, p.replyTo]).filter(Boolean))].map((id) => chirp.getPost(id)).filter(Boolean) });
    // the people part ranks For You by the person's bubble and adds the crowd's numbers when it is loaded
    reg('chirp.feed', (d) => withRefs(chirp.people?.feed ? chirp.people.feed(d) : chirp.feed(d)));
    reg('chirp.thread', (d) => { const t = chirp.thread(d.id); if (!t) throw fail('not_found', 'That chirp is gone.'); return t; });
    reg('chirp.post', (d) => {
      const kind = ['text', 'poll', 'thread', 'image'].includes(d.kind) ? d.kind : 'text';
      return chirp.post({ authorId: ME, text: d.text, kind, replyTo: d.replyTo, quoteOf: d.quoteOf, poll: d.poll, community: d.community || null, tab: d.tab, media: d.media && typeof d.media === 'object' ? { type: 'image', status: 'ready', imageId: String(d.media.imageId || '') } : null });
    });
    reg('chirp.react', (d) => chirp.react(d.id, ME, d.kind === 'repost' ? 'repost' : 'like'));
    reg('chirp.vote', (d) => chirp.vote(d.id, ME, d.option));
    reg('chirp.delete', (d) => ({ removed: chirp.removePost(d.id, ME) }));
    reg('chirp.follow', (d) => { if (!chirp.person(d.id)) throw fail('not_found', 'No such account.'); if (d.on === false) chirp.unfollow(ME, d.id); else { chirp.follow(ME, d.id); chirp.affection.bump(d.id, ME, 2, 'followed me'); } return chirp.profile(d.id); });
    reg('chirp.profile', (d) => {
      const id = d.id || ME;
      const p = chirp.profile(id);
      if (!p) throw fail('not_found', 'No such account.');
      const others = [...chirp.characters.list().map((c) => c.id), ME].filter((x) => x !== id);
      const ties = others.map((x) => ({ id: x, out: chirp.affection.get(id, x), in: chirp.affection.get(x, id), feeling: chirp.affection.feeling(id, x) }))
        .sort((a, b) => (Math.abs(b.out.affection - 35) + b.out.irritation) - (Math.abs(a.out.affection - 35) + a.out.irritation)).slice(0, 8);
      return { profile: p, toMe: id === ME ? null : chirp.affection.get(id, ME), fromMe: id === ME ? null : chirp.affection.get(ME, id), ties, followsMe: chirp.following(id).includes(ME), iFollow: chirp.following(ME).includes(id), mood: sim.mood(id), voice: id === ME ? null : voiceFor(chirp.characters.get(id), chirp.settings.lang), posts: withRefs(chirp.feed({ authorId: id, limit: 30, replies: !!d.replies })) };
    });
    reg('chirp.characters', () => ({ cast: chirp.characters.list().map(summary) }));
    reg('chirp.archetypes', () => ({ list: EXTRA_ARCHETYPES.map((a) => ({ id: a.id, job: a.job, topics: a.topics })) }));
    reg('chirp.character.create', async (d) => {
      let sheet;
      if (d.preset) { const p = EXTRA_ARCHETYPES.find((a) => a.id === d.preset); if (!p) throw fail('not_found', 'No such archetype.'); sheet = sheetFromPreset({ ...p, archetype: 'custom' }, { rnd: chirp.rnd }); sheet.bio = d.bio || sheet.bio; }
      else sheet = await sheetFromPrompt(d.prompt, { turn: chirp.canUseModel() ? chirp.turn : null, rnd: chirp.rnd, lang: chirp.settings.lang });
      const c = chirp.characters.add(sheet);
      media.portrait(c);
      sim.later(chirp.clock.now() + 60e3, () => sim.doPost(c, chirp.clock.now()));
      return summary(c);
    });
    reg('chirp.character.post', async (d) => {
      const c = chirp.characters.get(d.id);
      if (!c || c.removed) throw fail('not_found', 'No such character.');
      const p = await sim.doPost(c, chirp.clock.now(), { kind: ['text', 'image', 'poll', 'thread'].includes(d.kind) ? d.kind : 'text' });
      return { post: chirp.getPost(p.id), pictures: media.status() };
    });
    reg('chirp.character.get', (d) => { const c = chirp.characters.get(d.id); if (!c) throw fail('not_found', 'No such character.'); return c; });
    reg('chirp.character.update', (d) => chirp.characters.update(d.id, d.patch || {}));
    reg('chirp.character.remove', (d) => ({ removed: chirp.characters.remove(d.id) }));
    reg('chirp.me.update', (d) => chirp.setMe(d));
    reg('chirp.settings', (d) => {
      const s = chirp.setSettings(d);
      if (s.running && !sim.running()) sim.start();
      if (!s.running && sim.running()) sim.stop();
      return s;
    });
    reg('chirp.notifications', () => ({ list: chirp.notifications(100), unread: chirp.unread() }));
    reg('chirp.notifications.read', () => chirp.markRead());
    reg('chirp.trends', () => ({ trends: chirp.trends(15) }));
    reg('chirp.search', (d) => chirp.search(d.q));
    reg('chirp.graph', () => {
      const nodes = [{ id: ME, handle: chirp.me().handle, name: chirp.me().name, human: true }, ...chirp.characters.list().map((c) => ({ id: c.id, handle: c.handle, name: c.name, archetype: c.archetype, avatarImageId: c.avatarImageId || null, seed: c.look?.seed }))];
      const ids = new Set(nodes.map((n) => n.id));
      const edges = chirp.affection.pairs().filter((p) => ids.has(p.from) && ids.has(p.to) && p.feeling !== 'neutral');
      return { nodes, edges, stories: narrator.stories({ status: 'open', limit: 20 }) };
    });
    reg('chirp.events', () => ({ list: events.list() }));
    reg('chirp.event.inject', (d) => events.schedule({ kind: 'bombshell', text: String(d.text || '').slice(0, 600), title: d.title }));
    reg('chirp.event.schedule', (d) => events.schedule({ kind: d.kind || 'custom', title: d.title, text: d.text, at: d.at || (Number(d.inMinutes) > 0 ? chirp.clock.now() + Number(d.inMinutes) * 60e3 : null) }));
    reg('chirp.event.cancel', (d) => ({ cancelled: events.cancel(d.id) }));
    reg('chirp.stories', () => ({ list: narrator.stories({ limit: 60 }) }));
    reg('chirp.recaps', () => ({ list: narrator.recaps(), papers: narrator.papers() }));
    reg('chirp.recap', async (d) => narrator.recap(d.day || chirp.day()));
    reg('chirp.papers', () => ({ list: narrator.papers() }));
    reg('chirp.rooms', () => ({ list: rooms.list() }));
    reg('chirp.room', (d) => rooms.get(d.id));
    reg('chirp.room.start', (d) => rooms.start({ topic: d.topic, hostId: d.hostId, speakers: d.speakers || [] }));
    reg('chirp.room.join', (d) => rooms.join(d.id));
    reg('chirp.room.leave', (d) => ({ left: rooms.leave(d.id) }));
    reg('chirp.room.end', (d) => ({ ended: rooms.end(d.id) }));
    reg('chirp.room.say', (d) => rooms.say(d.id, String(d.text || '').slice(0, 600)));
    reg('chirp.history.days', () => ({ days: history.days(), today: chirp.day() }));
    reg('chirp.history.day', (d) => { const r = history.day(String(d.day || '')); if (!r) throw fail('not_found', 'No snapshot for that day.'); return r; });
    reg('chirp.history.branch', async (d) => {
      let day = String(d.day || '');
      if (day === chirp.day() || !day) day = history.saveToday();
      const s = branchState(chirp.store.readSnapshot(day), { without: d.without || null });
      if (!s) throw fail('not_found', 'No snapshot for that day.');
      const id = `br_${Date.now().toString(36)}`;
      if (home) { fs.mkdirSync(worldDir(id), { recursive: true }); fs.writeFileSync(path.join(worldDir(id), 'branch.json'), JSON.stringify({ from: w.id, day, without: d.without || null, createdAt: Date.now() })); }
      chirp.flush();
      await openWorld(id, s, carried(chirp.settings));
      // the state of the branch just opened (not of the world it came from)
      return { id, day, world: W.handlers.get('chirp.state')({}) };
    });
    reg('chirp.worlds', () => ({ list: worlds() }));
    reg('chirp.world.open', async (d) => {
      const id = String(d.id || 'main');
      if (id !== 'main' && !BRANCH_ID.test(id)) throw fail('bad_request', 'No such world.');
      if (id !== 'main' && home && !fs.existsSync(worldDir(id))) throw fail('not_found', 'No such world.');
      chirp.flush();
      await openWorld(id);
      return W.handlers.get('chirp.state')({});
    });
    reg('chirp.export.thread', async (d) => {
      if (!d.video) { const s = threadScript(chirp, d.id); if (!s) throw fail('not_found', 'That chirp is gone.'); return { script: s }; }
      return threadVideo({ chirp, video: o.video, image: o.image, id: d.id });
    });
    reg('chirp.communities', () => ({ list: communities.list() }));
    reg('chirp.community.join', (d) => communities.join(String(d.id || ''), d.on !== false));
    reg('chirp.skip', async (d) => {
      const minutes = Math.max(5, Math.min(24 * 60, Number(d.minutes) || 60));
      const steps = Math.min(48, Math.ceil(minutes / 30));
      await sim.advance((minutes * 60e3) / steps, steps);
      return { clock: chirp.clock.state() };
    });
    reg('chirp.start', () => { chirp.setSettings({ running: true }); sim.start(); return { running: true }; });
    reg('chirp.stop', () => { chirp.setSettings({ running: false }); sim.stop(); return { running: false }; });
  }

  await openWorld('main');

  return {
    get chirp() { return W.chirp; }, get sim() { return W.sim; }, get world() { return W; }, openWorld, worlds,
    close() { try { W?.sim.close(); W?.chirp.close(); } catch { /* closing anyway */ } }
  };
}
