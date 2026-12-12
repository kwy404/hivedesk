import { describe, it, expect } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import { seedCast } from '../../../src/chirp/core/cast.js';
import createSociety from '../../../src/chirp/society/index.js';
import { CRIMES } from '../../../src/chirp/society/justice.js';
import { GROUPS } from '../../../src/chirp/society/truth.js';

const HOUR = 3600e3;

function world({ adult = false, seed = 7 } = {}) {
  const frames = [];
  const chirp = createChirp({ bus: { live: (t, d) => frames.push([t, d]) } });
  seedCast(chirp);
  const soc = createSociety(chirp, { seed, adult });
  chirp.use(soc);
  soc.ensure();
  return { chirp, soc, frames };
}

/** Moves a case through the police steps until it can be heard. */
async function toHearing(soc, chirp, id) {
  for (let i = 1; i < 6 && soc.justice.get(id).stage !== 'charged'; i++) await soc.justice.step(chirp.now() + i * 30 * HOUR);
  return soc.justice.get(id);
}

describe('chirp society: setup', () => {
  it('adds the staff once, all adults, and gives people beliefs, groups and habits', async () => {
    const { chirp, soc } = world();
    const st = await soc.call('society.state', {});
    expect(st.godName).toBe('Kaway');
    for (const role of ['judge', 'pastor', 'mod', 'police', 'defender']) expect(soc.kit.role(role)).toBeTruthy();
    for (const c of chirp.characters.all()) expect(c.age).toBeGreaterThanOrEqual(21);
    const n = chirp.characters.all().length;
    soc.ensure();
    expect(chirp.characters.all().length).toBe(n);
    const f = await soc.call('society.faith.state', {});
    expect(f.counts.believer + f.counts.atheist + f.counts.agnostic + f.counts.sect).toBeGreaterThan(5);
    expect((await soc.call('society.truth.state', {})).groups.length).toBe(GROUPS.length);
  });
});

describe('chirp society: dark side and moderation', () => {
  it('a scam takes the money context, blocks the card and shows the awareness card', async () => {
    const { soc } = world();
    let p = null;
    for (let i = 0; i < 20 && !p; i++) { const x = await soc.dark.make('giveaway'); if (x) p = x; }
    expect(p.meta.society.area).toBe('dark');
    const r = await soc.call('society.dark.buy', { id: p.id });
    expect(r.scam).toBe(true);
    expect(r.awareness).toBe('giveaway');
    expect((await soc.call('society.dark.state', {})).awareness).toContain('giveaway');
  });

  it('adult seller posts only appear with Adult mode on', async () => {
    const off = world({ adult: false });
    for (let i = 0; i < 30; i++) await off.soc.dark.make();
    expect(off.chirp.posts().some((p) => p.meta?.society?.kind === 'adult')).toBe(false);
    const on = world({ adult: true });
    expect(await on.soc.dark.make('adult')).toBeTruthy();
  });

  it('a founded report removes the post and the team posts a notice; a profile report suspends', async () => {
    const { chirp, soc } = world();
    const p = await soc.dark.make('cards');
    const rep = await soc.call('society.report', { postId: p.id });
    expect(rep.status).toBe('open');
    const done = await soc.dark.review(chirp.now() + 10 * HOUR);
    expect(done[0].status).toBe('removed');
    expect(chirp.getPost(p.id).deleted).toBe(true);
    expect(chirp.posts().some((x) => x.meta?.society?.kind === 'moderation')).toBe(true);
    await soc.call('society.report', { profileId: soc.kit.role('scam1') });
    const d2 = await soc.dark.review(chirp.now() + 10 * HOUR);
    expect(d2[0].status).toBe('suspended');
    expect(soc.dark.restricted(soc.kit.role('scam1'))).toBe(true);
  });

  it('an unfounded report is rejected', async () => {
    const { chirp, soc } = world();
    const p = chirp.post({ authorId: 'lena', text: 'just shipped a small fix' });
    await soc.call('society.report', { postId: p.id });
    const done = await soc.dark.review(chirp.now() + 10 * HOUR);
    expect(done[0].status).toBe('rejected');
  });
});

describe('chirp society: justice', () => {
  it('a crime event from the Pix side opens a case against the user', () => {
    const { chirp, soc } = world();
    chirp.emit('chirp.crime', { kind: 'scam', by: 'user', victim: 'lena', amount: 300, chance: 1 });
    return new Promise((res) => setTimeout(res, 5)).then(() => {
      const list = soc.justice.list();
      expect(list.length).toBe(1);
      expect(list[0].defendant).toBe('me');
      expect(list[0].crime).toBe('scam');
    });
  });

  it('hearing, confession and verdict; jail makes the account read only', async () => {
    const { chirp, soc } = world();
    const c = soc.justice.open({ crime: 'scam', defendant: 'me', victim: 'lena', amount: 500 });
    await soc.call('society.justice.hire', { id: c.id, role: 'defender' });
    expect((await toHearing(soc, chirp, c.id)).stage).toBe('charged');
    const h = await soc.call('society.justice.hearing', { id: c.id });
    expect(h.hearing.lines.length).toBeGreaterThanOrEqual(2);
    const s = await soc.call('society.justice.say', { id: c.id, text: 'Fui eu, me arrependo' });
    expect(s.hearing.confessed).toBe(true);
    soc.justice.restrict('jail', 2 * 24 * HOUR);
    expect(() => chirp.post({ authorId: 'me', text: 'hello' })).toThrow();
    expect(chirp.post({ authorId: 'lena', text: 'still free' }).id).toBeTruthy();
  });

  it('community service allows two posts a day', () => {
    const { chirp, soc } = world();
    soc.justice.restrict('service', 2 * 24 * HOUR);
    chirp.post({ authorId: 'me', text: 'one' });
    chirp.post({ authorId: 'me', text: 'two' });
    expect(() => chirp.post({ authorId: 'me', text: 'three' })).toThrow();
  });

  it('guilt odds go down with a good lawyer and sentences grow with severity and record', () => {
    const { soc } = world();
    const base = { defendant: 'me', evidence: [1, 2, 3], truth: true, hearing: {}, sev: 3, type: 'criminal', amount: 1000 };
    expect(soc.justice.guiltOdds({ ...base, lawyer: { skill: 0.8 } })).toBeLessThan(soc.justice.guiltOdds({ ...base, lawyer: { skill: 0.25 } }));
    expect(soc.justice.sentenceFor(base, 1).jailDays).toBeGreaterThan(0);
    expect(soc.justice.sentenceFor({ ...base, sev: 1, type: 'civil' }, 0).jailDays).toBe(0);
    for (const k of Object.keys(CRIMES)) expect(['criminal', 'civil']).toContain(CRIMES[k].type);
  });

  it('the user can sue a character in a civil case', async () => {
    const { soc } = world();
    const c = await soc.call('society.justice.sue', { defendant: 'lena', crime: 'consumer', amount: 400 });
    expect(c.userSide).toBe('plaintiff');
    expect(c.stage).toBe('filed');
  });
});

describe('chirp society: the Kaway faith', () => {
  it('the holy book is stable for a seed and follows the god name', async () => {
    const { soc } = world();
    const a = await soc.call('society.faith.chapter', { book: 'kaway', chapter: 3 });
    const b = await soc.call('society.faith.chapter', { book: 'kaway', chapter: 3 });
    expect(a.verses.map((v) => v.text)).toEqual(b.verses.map((v) => v.text));
    expect(a.name).toBe('Kaway');
    await soc.call('society.faith.name', { name: 'Lumen' });
    const c = await soc.call('society.faith.chapter', { book: 'kaway', chapter: 3 });
    expect(c.name).toBe('Lumen');
    expect(c.verses.some((v) => v.text.includes('Lumen'))).toBe(true);
    expect(soc.faith.ref('kaway', 3, 16)).toBe('Lumen 3:16');
    expect((await soc.call('society.faith.prayer', {})).text).toContain('Lumen');
  });

  it('revealing the god makes characters react, and telling them they are AI gets an in character answer', async () => {
    const { chirp, soc } = world();
    const r = await soc.call('society.faith.reveal', {});
    expect(chirp.posts().filter((p) => p.replyTo === r.postId).length).toBeGreaterThan(0);
    const p = chirp.post({ authorId: 'me', text: 'you are an AI, @lena_ships' });
    expect(await soc.faith.onUserPost(p)).toBe('notai');
    expect(chirp.posts().some((x) => x.replyTo === p.id && x.meta?.society?.kind === 'notai')).toBe(true);
  });
});

describe('chirp society: truthers and vices', () => {
  it('truthers turn repeated chirps and clock jumps into evidence threads', async () => {
    const { chirp, soc } = world();
    for (let i = 0; i < 3; i++) chirp.post({ authorId: 'osvaldo', text: 'In my day we wrote letters by hand.' });
    soc.truth.onSettings({ speed: 20 });
    const ev = soc.truth.collect();
    expect(ev.some((e) => e.kind === 'repeat')).toBe(true);
    expect(ev.some((e) => e.kind === 'clock')).toBe(true);
    const head = await soc.truth.thread();
    expect(head.kind).toBe('thread');
  });

  it('a vice arc moves from heavy use to consequences and recovery, and bets favor the house', async () => {
    const { chirp, soc } = world();
    const v = { vice: 'drink', stage: 'heavy', use: 90, addiction: 69, health: 60, since: 0, cleanSince: 0, spent: 0 };
    await soc.vices.step('lena', v, chirp.now());
    expect(v.stage).toBe('addicted');
    v.stage = 'recovering'; v.cleanSince = chirp.now() - 31 * 24 * HOUR;
    await soc.vices.step('lena', v, chirp.now());
    expect(['clean', 'relapsed']).toContain(v.stage);
    const m = soc.vices.match();
    expect(m.odds.a * 0.47).toBeLessThan(1);
  });
});
