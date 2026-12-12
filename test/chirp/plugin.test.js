import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chirpPlugin from '../../src/chirp/plugin.js';
import { snapshotOf, branchState } from '../../src/chirp/core/history.js';
import { threadScript, cardPng } from '../../src/chirp/core/export.js';
import { voiceFor } from '../../src/chirp/core/rooms.js';

function fakeServer() {
  const cmds = new Map();
  return { cmds, command: (n, fn) => cmds.set(n, fn), route: () => {}, run: (n, d = {}) => cmds.get(n)(d, null, { origin: { kind: 'user' } }) };
}

describe('chirp plug-in', () => {
  it('opens a world with the cast, posts for the user, answers, and travels in time', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chirp-p-'));
    let wall = new Date(2026, 5, 1, 14, 0, 0).getTime();
    const now = () => wall;
    const live = [];
    const server = fakeServer();
    const p = await chirpPlugin({ bus: { live: (t, d) => live.push(t) }, server, config: { home }, autostart: false, now });
    const st = await server.run('chirp.state');
    expect(st.cast.length).toBeGreaterThanOrEqual(16);
    await expect(server.cmds.get('chirp.state')({}, null, { origin: { kind: 'peer' } })).rejects.toThrow();
    const mine = await server.run('chirp.post', { text: 'hello @kaito_rates, best anime this season?' });
    for (let i = 0; i < 15; i++) { wall += 10e3; await p.sim.tick(); await p.sim.settle(); }
    const th = await server.run('chirp.thread', { id: mine.id });
    expect(th.replies.length).toBeGreaterThan(0);
    // a day passes: a snapshot, a recap, then the morning paper
    await server.run('chirp.skip', { minutes: 24 * 60 });
    const days = await server.run('chirp.history.days');
    expect(days.days.length).toBeGreaterThan(0);
    const day = await server.run('chirp.history.day', { day: days.days[0] });
    expect(day.posts.some((x) => x.id === mine.id)).toBe(true);
    const papers = await server.run('chirp.papers');
    expect(papers.list.length).toBeGreaterThan(0);
    // what if I had not posted that
    const br = await server.run('chirp.history.branch', { day: days.days[0], without: mine.id });
    expect(br.id).toMatch(/^br_/);
    expect(p.chirp.getPost(mine.id)).toBe(null);
    expect((await server.run('chirp.worlds')).list.length).toBe(2);
    await server.run('chirp.world.open', { id: 'main' });
    expect(p.chirp.getPost(mine.id)).not.toBe(null);
    // events, rooms, export, graph, create a character
    const ev = await server.run('chirp.event.inject', { text: 'A bombshell drops now' });
    expect(ev.status).toBe('live');
    const room = await server.run('chirp.room.start', { topic: 'rust vs vibes' });
    await server.run('chirp.room.say', { id: room.id, text: 'hi everyone' });
    wall += 10e3;
    await p.sim.tick();
    expect((await server.run('chirp.room', { id: room.id })).lines.length).toBeGreaterThan(1);
    const ex = await server.run('chirp.export.thread', { id: mine.id });
    expect(ex.script.srt).toContain('-->');
    const g = await server.run('chirp.graph');
    expect(g.edges.length).toBeGreaterThan(5);
    const c = await server.run('chirp.character.create', { prompt: 'a florist who loves plants' });
    expect(c.age).toBeGreaterThanOrEqual(21);
    expect(live).toContain('chirp.post');
    p.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('branches without a chirp and its replies', () => {
    const snap = { end: 1000, posts: [{ id: 'a', at: 10, likes: [], reposts: [] }, { id: 'b', at: 20, replyTo: 'a', rootId: 'a', likes: [], reposts: [] }, { id: 'c', at: 5, likes: [], reposts: [] }], clock: { now: 900 } };
    const s = branchState(snap, { without: 'a' });
    expect(s.posts.map((x) => x.id)).toEqual(['c']);
    expect(s.clock.now).toBe(10 - 1000);
    expect(typeof snapshotOf).toBe('function');
  });

  it('makes a card and picks voices', () => {
    expect(cardPng('x', 8, 8).subarray(1, 4).toString()).toBe('PNG');
    expect(voiceFor({ id: 'a', voice: 'warm female', age: 30 }, 'pt-BR').lang).toBe('pt-BR');
    expect(typeof threadScript).toBe('function');
  });
});
