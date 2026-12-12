// The society of the Chirp world: the dark side with reporting and moderation (dark.js), police, law and justice
// (justice.js), the Kaway faith (faith.js), simulation truthers and conspiracies (truth.js) and vices (vices.js).
// Everything is fiction inside the simulation: fictional money (F$), fictional people, no real methods, links,
// marketplaces, groups or people, and nothing here is legal, health or financial advice. Background beats come
// from templates and rules; the model writes only what the person opens (a hearing, a reply to their own post).
// The core's plug-in calls the default export with { chirp, bus, server, config, sim, ... }; tests call it with
// (chirp, { random, seed, adult }).
// Commands (the person at this computer only):
//   society.state {}                         -> overview of every part (restriction, record, counts)
//   society.dark.state {}  society.dark.buy { id }  society.report { postId? | profileId?, reason? }
//   society.justice.list { all? }  society.justice.get { id }  society.justice.lawyers {}  society.justice.hire { id, role }
//   society.justice.hearing { id }  society.justice.say { id, text }  society.justice.rest { id }  society.justice.appeal { id }
//   society.justice.sue { defendant, crime, amount }
//   society.faith.state {}  society.faith.chapter { book, chapter }  society.faith.prayer {}  society.faith.hymn {}
//   society.faith.tithe { amount }  society.faith.service {}  society.faith.name { name }  society.faith.reveal { text? }
//   society.faith.godProfile { on }  society.faith.godPost { text }  society.faith.bless { id, amount }
//   society.truth.state {}  society.truth.join { id, on }  society.truth.thread {}
//   society.vices.state {}  society.vices.bet { pick: 'a'|'draw'|'b', amount }
// Events in: chirp.on('crime' | 'chirp.crime', { kind, by, victim, amount }) from the Pix side (or any part).
// Live frames out: chirp.event { kind: 'society.*' }, chirp.notify { kind: 'society', society: {...} }.
import { createKit, seedSocietyCast, ME, HOUR, fail } from './kit.js';
import { createDark } from './dark.js';
import { createJustice } from './justice.js';
import { createFaith } from './faith.js';
import { createTruth } from './truth.js';
import { createVices } from './vices.js';
import { landing } from '../social/util.js';

/** Mean sim time between background beats of each kind; a tick turns them into chances for the time that passed. */
export const MEAN_MS = { dark: 90 * 60e3, phish: 12 * HOUR, victim: 10 * HOUR, verse: 2 * HOUR, sect: 6 * HOUR, truther: 8 * HOUR, claim: 2 * HOUR, worse: 10 * HOUR, vice: 100 * 60e3, suit: 14 * HOUR };

const GUARD_TEXT = {
  jailed: { pt: 'Sua conta esta so para leitura enquanto voce cumpre a pena no Chirp (ficcao). Mensagens diretas continuam abertas para visitas.', en: 'Your account is read only while you serve your sentence in Chirp (fiction). Direct messages stay open for visits.' },
  limited: { pt: 'Durante o servico comunitario voce pode publicar duas vezes por dia no Chirp (ficcao).', en: 'During community service you can post twice a day in Chirp (fiction).' },
};

/**
 * @param {any} a the plug-in arguments ({ chirp, bus, ... }) or the chirp object itself (tests)
 * @param {{ random?: () => number, seed?: number, adult?: boolean, bus?: any, realNow?: () => number }} [o]
 */
export default function createSociety(a, o = {}) {
  let chirp = a;
  if (a && a.chirp && !a.characters) { chirp = a.chirp; o = { bus: a.bus, ...o }; }
  const k = createKit(chirp, o);
  const adultActive = () => {
    if (o.adult !== undefined) return !!o.adult;
    const s = chirp?.settings?.adult;
    return !!(s && s.enabled && !s.locked);
  };
  const justice = createJustice(k);
  const dark = createDark(k, { adultActive, crime: (c) => justice.crime(c) });
  const faith = createFaith(k);
  const truth = createTruth(k, { realNow: o.realNow });
  const vices = createVices(k, { justice });

  let ready = false;
  /** Seeds the staff and the beliefs, groups and habits once the core cast exists. */
  function ensure() {
    if (ready) return true;
    if (!chirp?.characters?.all?.().length) return false;
    seedSocietyCast(k);
    faith.seedBeliefs();
    truth.seed();
    vices.seed();
    ready = true;
    return true;
  }

  // the user's own posts go through the justice guard (jail, community service)
  if (chirp && typeof chirp.post === 'function' && !chirp.post.societyGuard) {
    const orig = chirp.post.bind(chirp);
    const guarded = (d = {}) => {
      if (d && d.authorId === ME) {
        try { justice.guardPost(); } catch (err) {
          const l = String(chirp.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en';
          throw Object.assign(new Error(GUARD_TEXT[err.code]?.[l] || err.message), { code: err.code });
        }
      }
      return orig(d);
    };
    guarded.societyGuard = true;
    chirp.post = guarded;
  }

  let lastSpeed = Number.isFinite(Number(chirp?.settings?.speed)) ? Number(chirp.settings.speed) : null;
  const offs = [];
  const on = (ev, fn) => { if (typeof chirp?.on === 'function') offs.push(chirp.on(ev, fn)); };
  const safe = (fn) => (x) => { Promise.resolve().then(() => fn(x)).catch((err) => console.warn('[chirp.society]', err?.message)); };
  on('crime', safe((e) => justice.crime(e)));
  on('chirp.crime', safe((e) => justice.crime(e)));
  on('settings', safe((s) => { truth.onSettings(s); if (ready && Number(s?.speed) !== lastSpeed) { const before = lastSpeed; lastSpeed = Number(s?.speed); if (before !== null) return faith.miracle('clock', { speed: lastSpeed }); } return null; }));
  on('character', safe((e) => { if (ready && e?.action === 'add' && e.character && !k.roleOf(e.character.id) && e.character.id !== 'kaway_verified') return faith.miracle('character', { id: e.character.id, handle: e.character.handle }); return null; }));
  on('post', safe(async (p) => {
    if (!p) return;
    if (p.kind === 'news' && p.meta?.event && ready) await faith.miracle('event', { event: p.meta.event });
    if (p.authorId !== ME || p.meta?.society) return;
    justice.onUserPost(p, landing(p.text));
    await faith.onUserPost(p);
  }));
  let lastAt = 0;
  let lastDay = '';
  let busy = false;
  const rates = Object.fromEntries(Object.keys(MEAN_MS).map((x) => [x, 0]));

  const R = (fn) => async (d = {}) => { ensure(); return fn(d || {}); };
  const need = (v, name) => { if (v === undefined || v === null || v === '') throw fail('bad_request', `${name} is required.`); return v; };
  const overview = () => ({
    restriction: justice.restriction(), record: justice.recordOf(ME), cases: justice.list().filter((c) => c.stage !== 'closed').length,
    godName: k.S.faith?.godName || 'Kaway', awareness: k.S.dark?.awareness || [], cardBlockedUntil: k.S.cardBlockUntil || 0, adult: adultActive(), econ: !!k.econ(),
  });

  const commands = {
    'society.state': R(() => overview()),
    'society.dark.state': R(() => dark.state()),
    'society.dark.buy': R((d) => dark.buy(need(d.id, 'id'))),
    'society.dark.make': R((d) => dark.make(d.kind)),
    'society.report': R((d) => dark.report({ postId: d.postId || null, profileId: d.profileId || null, reason: d.reason })),
    'society.justice.list': R((d) => ({ cases: justice.list({ all: d.all === true }), lawyers: justice.lawyers(), restriction: justice.restriction(), record: justice.recordOf(ME) })),
    'society.justice.get': R((d) => { const c = justice.get(need(d.id, 'id')); if (!c) throw fail('not_found', 'society.err.case'); return c; }),
    'society.justice.lawyers': R(() => ({ lawyers: justice.lawyers() })),
    'society.justice.hire': R((d) => justice.get(justice.hire(need(d.id, 'id'), need(d.role, 'role')).id)),
    'society.justice.hearing': R((d) => justice.hearing(need(d.id, 'id'))),
    'society.justice.say': R((d) => justice.say(need(d.id, 'id'), d.text)),
    'society.justice.rest': R((d) => justice.rest(need(d.id, 'id'))),
    'society.justice.appeal': R((d) => justice.appeal(need(d.id, 'id'))),
    'society.justice.sue': R((d) => justice.sue({ defendant: need(d.defendant, 'defendant'), crime: d.crime, amount: d.amount })),
    'society.faith.state': R(() => faith.state()),
    'society.faith.chapter': R((d) => faith.chapter(String(d.book || 'kaway'), Number(d.chapter) || 1)),
    'society.faith.prayer': R(() => ({ text: faith.prayer() })),
    'society.faith.hymn': R(() => ({ text: faith.hymn() })),
    'society.faith.tithe': R((d) => faith.give(d.amount)),
    'society.faith.service': R(() => faith.service()),
    'society.faith.name': R((d) => ({ godName: faith.setName(d.name) })),
    'society.faith.reveal': R((d) => faith.reveal(d.text)),
    'society.faith.godProfile': R((d) => ({ godProfile: faith.godProfile(d.on !== false) })),
    'society.faith.godPost': R((d) => faith.godPost(d.text)),
    'society.faith.bless': R((d) => faith.blessMoney(need(d.id, 'id'), d.amount)),
    'society.truth.state': R(() => truth.state()),
    'society.truth.join': R((d) => truth.join(String(need(d.id, 'id')), d.on !== false)),
    'society.truth.thread': R(() => truth.thread()),
    'society.vices.state': R(() => vices.state()),
    'society.vices.bet': R((d) => vices.bet(d.pick, d.amount)),
  };

  const mod = {
    name: 'society',
    kit: k, dark, justice, faith, truth, vices, ensure,
    commands(register) { for (const [name, fn] of Object.entries(commands)) register(name, fn); },
    call(name, data) { const fn = commands[name]; if (!fn) throw fail('not_found', `Unknown command ${name}.`); return fn(data); },
    /** One background step; heavy parts run without holding the clock (a busy step makes the next one skip). */
    tick(sim, at) {
      if (busy) return { skipped: true, done: Promise.resolve(null) };
      busy = true;
      const done = (async () => {
        if (!ensure()) return null;
        const t = Number(at) || k.now();
        const dt = Math.max(0, Math.min(3 * HOUR, lastAt ? t - lastAt : 60e3));
        lastAt = t;
        for (const [x, mean] of Object.entries(MEAN_MS)) rates[x] = 1 - Math.exp(-dt / mean);
        const day = new Date(t).toISOString().slice(0, 10);
        const newDay = !!lastDay && day !== lastDay;
        lastDay = day;
        const out = {};
        const step = async (name, fn) => { try { out[name] = await fn(); } catch (err) { console.warn('[chirp.society] tick', name, err?.message); } };
        await step('justice', () => justice.step(t));
        if (k.chance(rates.suit)) await step('suit', () => justice.backgroundSuit());
        await step('dark', () => dark.tick(t, rates));
        await step('faith', () => faith.tick(t, rates, { newDay }));
        await step('truth', () => truth.tick(t, rates));
        await step('vices', () => vices.tick(t, rates));
        k.save();
        return out;
      })().finally(() => { busy = false; });
      return { done };
    },
    flush() { k.saveNow(); },
    close() { for (const off of offs.splice(0)) { try { off?.(); } catch { /* fine */ } } k.saveNow(); },
  };
  return mod;
}
