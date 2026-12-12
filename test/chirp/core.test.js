import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChirp, tagsOf, cleanSettings } from '../../src/chirp/core/world.js';

const sheet = (name, extra = {}) => ({ name, age: 30, job: 'tester', bio: 'b', archetype: 'programmer', traits: { o: 0.5, c: 0.5, e: 0.9, a: 0.5, n: 0.5 }, ...extra });

describe('chirp core', () => {
  it('adds adult characters only and posts, reacts, threads and feeds', async () => {
    const live = [];
    const chirp = createChirp({ bus: { live: (t, d) => live.push([t, d]) } });
    expect(() => chirp.characters.add(sheet('Kid', { age: 17 }))).toThrow(/adult/);
    const a = chirp.characters.add(sheet('Ana Lima'));
    const b = chirp.characters.add(sheet('Bruno Souza'));
    expect(a.ai).toBe(true);
    const p = chirp.post({ authorId: a.id, text: 'hello #rust @you' });
    expect(p.tags).toEqual(['rust']);
    const r = chirp.post({ authorId: b.id, text: 'hi', replyTo: p.id });
    expect(chirp.getPost(p.id).replies).toBe(1);
    chirp.react(p.id, b.id, 'like');
    expect(chirp.getPost(p.id).likes).toEqual([b.id]);
    expect(chirp.affection.get(a.id, b.id).affection).toBeGreaterThan(35);
    const f = chirp.feed({ tab: 'feed', mode: 'latest' });
    expect(f.items.map((x) => x.id)).toEqual([p.id]);
    expect(chirp.thread(p.id).replies[0].id).toBe(r.id);
    expect(live.some(([t]) => t === 'chirp.post')).toBe(true);
    expect(chirp.notifications().some((n) => n.kind === 'mention')).toBe(true);
    expect(chirp.trends()[0].tag).toBe('rust');
    chirp.follow('me', a.id);
    expect(chirp.feed({ mode: 'following' }).items.length).toBe(1);
  });

  it('speaks with templates without a model and with the model when one is given', async () => {
    const c1 = createChirp({});
    const a = c1.characters.add(sheet('Ana Lima'));
    expect((await c1.say({ characterId: a.id })).length).toBeGreaterThan(3);
    const c2 = createChirp({ turn: async ({ messages }) => ({ text: `"Ana Lima: model says ${messages.length}"` }) });
    const b = c2.characters.add(sheet('Ana Lima'));
    expect(await c2.say({ characterId: b.id, context: 'x' })).toBe('model says 2');
  });

  it('modules, settings, persistence', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chirp-'));
    const c = createChirp({ home });
    const seen = [];
    c.on('post', (p) => seen.push(p.id));
    c.use({ name: 'm', commands: (reg) => reg('chirp.x.y', () => 1) });
    const cmds = [];
    c.bindCommands((n) => cmds.push(n));
    expect(cmds).toEqual(['chirp.x.y']);
    const a = c.characters.add(sheet('Ana Lima'));
    c.post({ authorId: a.id, text: 'saved' });
    expect(seen.length).toBe(1);
    expect(() => c.setSettings({ adult: { enabled: true } })).toThrow();
    expect(c.setSettings({ speed: 20, tone: 'savage' }).speed).toBe(20);
    c.flush();
    const again = createChirp({ home });
    expect(again.characters.list().length).toBe(1);
    expect(again.posts()[0].text).toBe('saved');
    expect(again.settings.tone).toBe('savage');
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('parses tags and checks settings', () => {
    expect(tagsOf('a #Anime and @Bob_1').mentions).toEqual(['bob_1']);
    expect(() => cleanSettings({ speed: 7 })).toThrow();
  });
});
