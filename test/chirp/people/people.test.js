import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNames } from '../../../src/chirp/people/names.js';
import { expand, toSheet } from '../../../src/chirp/people/person.js';
import { seedOf, hex, pareto, unit, fold } from '../../../src/chirp/people/seed.js';
import { createBubble } from '../../../src/chirp/people/bubble.js';
import { salaryOf, OCC } from '../../../src/chirp/people/jobs.js';
import { TRIBES } from '../../../src/chirp/people/tribes.js';
import { MINOR_WORDS } from '../../../src/chirp/people/families.js';
import chirpPlugin from '../../../src/chirp/plugin.js';

const names = createNames({ total: 2_000_000 });
const memStore = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v) }; };

describe('procedural people', () => {
  it('has thousands of names, hundreds of occupations and a big tribe list', () => {
    const c = names.counts();
    expect(c.first).toBeGreaterThan(2000);
    expect(c.surnames).toBeGreaterThan(1000);
    expect(OCC.length).toBeGreaterThan(300);
    expect(TRIBES.length).toBeGreaterThan(50);
  });

  it('expands the same seed into the same person, forever', () => {
    const a = expand({ names, worldSeed: 77n, index: 123456, now: Date.UTC(2026, 11, 12) });
    const b = expand({ names: createNames({ total: 2_000_000 }), worldSeed: 77n, index: 123456, now: Date.UTC(2026, 11, 12) });
    expect(b).toEqual(a);
    expect(a.seed).toHaveLength(16);
    expect(a.age).toBeGreaterThanOrEqual(21);
    expect(a.name && a.handle && a.city !== undefined && a.job).toBeTruthy();
    expect(a.tribes.length).toBeGreaterThan(0);
    const c = expand({ names, worldSeed: 78n, index: 123456, now: Date.UTC(2026, 11, 12) });
    expect(c.seed).not.toBe(a.seed);
    expect(hex(seedOf(1n, 2))).toBe(hex(seedOf(1n, 2)));
    const sheet = toSheet(a);
    expect(sheet.age).toBeGreaterThanOrEqual(21);
    expect(sheet.id).toBe(`x_${a.index.toString(36)}`);
  });

  it('never repeats a first name inside a small circle, and finds people by name', () => {
    for (const key of ['feed', 'friends', 'comments:c_1']) {
      const firsts = names.circle(key, 40).map((i) => fold(names.at(i).first));
      expect(new Set(firsts).size).toBe(firsts.length);
    }
    const found = names.find('maria', 20);
    expect(found.length).toBeGreaterThan(0);
    for (const i of found) expect(fold(names.at(i).full)).toContain('maria');
    let j = 5000;
    while (/[\s-]/.test(names.at(j).first + names.at(j).last)) j++;
    const both = names.find(`${names.at(j).first} ${names.at(j).last}`, 10);
    expect(both.length).toBeGreaterThan(0);
    for (const i of both) expect(fold(names.at(i).full)).toContain(fold(names.at(j).last));
  });

  it('draws follower counts from a power law', () => {
    const xs = Array.from({ length: 20000 }, (_, i) => pareto(unit('t', i))).sort((a, b) => a - b);
    const median = xs[10000];
    const max = xs[xs.length - 1];
    const top = xs.slice(-200).reduce((a, b) => a + b, 0) / xs.reduce((a, b) => a + b, 0);
    expect(median).toBeLessThan(60);
    expect(max).toBeGreaterThan(median * 100);
    expect(top).toBeGreaterThan(0.15);
    const over = (k) => xs.filter((x) => x > k).length;
    const ratio = over(1000) / over(100);
    expect(ratio).toBeGreaterThan(0.03);
    expect(ratio).toBeLessThan(0.2);
  });

  it('ranks For You by the learned bubble, explains why, and obeys mute and lens', () => {
    const store = memStore();
    const b = createBubble({ store, now: () => 0, realNow: () => 0 });
    const mk = (id, tags, authorId = 'a') => ({ id, authorId, text: tags.map((x) => `#${x}`).join(' '), tags, mentions: [], likes: [], reposts: [], replies: 0, quotes: 0, at: 0 });
    for (let i = 0; i < 5; i++) b.learn('like', { post: mk(`l${i}`, ['skate']), author: null });
    const ctx = { person: () => ({}), at: 3600e3, following: new Set() };
    const r = b.rank([mk('x', ['culinaria']), mk('y', ['skate'])], ctx);
    expect(r[0].p.id).toBe('y');
    expect(r[0].why.some((w) => w.code === 'topic' && w.id === 'skate')).toBe(true);
    expect(b.map().topics[0].id).toBe('skate');
    b.mute('skate');
    expect(b.rank([mk('y', ['skate'])], ctx)).toHaveLength(0);
    b.mute('skate', false);
    b.lens('gotico');
    expect(b.rank([mk('y', ['skate'])], ctx)[0].why[0].code).toBe('lens');
    b.reset();
    expect(b.map().topics).toHaveLength(0);
  });

  it('pays by occupation, city and seniority', () => {
    const sp = salaryOf({ job: 'médico', city: 'São Paulo', seniority: 'pleno' });
    const the = salaryOf({ job: 'médico', city: 'Teresina', seniority: 'pleno' });
    const jr = salaryOf({ job: 'médico', city: 'São Paulo', seniority: 'junior' });
    expect(sp.median).toBeGreaterThan(the.median);
    expect(sp.median).toBeGreaterThan(jr.median);
    expect(sp.min).toBeLessThan(sp.max);
  });

  it('marks text about children for the adult mode guard', () => {
    expect(MINOR_WORDS.test('Reunião na escola hoje')).toBe(true);
    expect(MINOR_WORDS.test('Treino de perna hoje')).toBe(false);
  });

  it('runs inside the Chirp plug-in: crowd numbers on the feed, search, promotion, families', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chirp-ppl-'));
    let wall = new Date(2026, 5, 1, 14, 0, 0).getTime();
    const cmds = new Map();
    const server = { command: (n, fn) => cmds.set(n, fn), route: () => {} };
    const run = (n, d = {}) => cmds.get(n)(d, null, { origin: { kind: 'user' } });
    const p = await chirpPlugin({ bus: { live: () => {} }, server, config: { home }, autostart: false, now: () => wall });
    await run('chirp.state');
    const mine = await run('chirp.post', { text: 'primeira volta de #skate na pista nova' });
    wall += 3600e3;
    const feed = await run('chirp.feed', { mode: 'forYou' });
    expect(feed.items.length).toBeGreaterThan(0);
    expect(feed.items[0].crowd).toBeTruthy();
    expect(Array.isArray(feed.items[0].why)).toBe(true);
    const st = await run('chirp.people.stats');
    expect(st.people).toBeGreaterThan(1_000_000);
    const s = await run('chirp.people.search', { q: 'maria', type: 'people' });
    expect(s.people.length).toBeGreaterThan(0);
    const one = s.people.find((x) => String(x.id).startsWith('cr'));
    const a = await run('chirp.people.person', { id: one.id });
    const b2 = await run('chirp.people.person', { id: one.id });
    expect(b2.person.name).toBe(a.person.name);
    const pr = await run('chirp.people.promote', { id: one.id });
    expect(p.chirp.characters.get(pr.id).name).toBe(a.person.name);
    const crowd = await run('chirp.people.crowd', { postId: mine.id });
    expect(crowd.stats.views).toBeGreaterThanOrEqual(0);
    // a family post never reaches the feed in adult mode
    const parent = p.chirp.characters.list()[0];
    const fp = p.chirp.post({ authorId: parent.id, text: 'Festa em casa hoje', meta: { family: true, minor: true } });
    p.chirp.setSettings({ adult: { enabled: true, confirmed: true } });
    const adultFeed = await run('chirp.feed', { mode: 'latest', limit: 100 });
    expect(adultFeed.items.some((x) => x.id === fp.id)).toBe(false);
    p.close();
  });
});
