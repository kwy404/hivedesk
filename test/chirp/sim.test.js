import { describe, it, expect } from 'vitest';
import { createChirp, ME } from '../../src/chirp/core/world.js';
import { seedCast, STARTER_CAST } from '../../src/chirp/core/cast.js';
import { createSim, sentiment } from '../../src/chirp/core/sim.js';

function seeded(seed = 7) {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; };
}

function world({ turn, n = 5, image } = {}) {
  let wall = Date.UTC(2026, 5, 1, 15, 0, 0);
  const now = () => wall;
  const chirp = createChirp({ now, rnd: seeded(), turn });
  seedCast(chirp, n);
  const media = image ? { forPost: (p) => { chirp.patchPost(p.id, { media: { type: 'image', status: 'pending' } }); return true; } } : null;
  const sim = createSim({ chirp, media, now, setTimer: () => 0, clearTimer: () => {} });
  return { chirp, sim, step: (ms) => { wall += ms; } };
}

describe('chirp simulation', () => {
  it('has a full starter cast of adults with distinct archetypes', () => {
    expect(STARTER_CAST.length).toBeGreaterThanOrEqual(16);
    expect(STARTER_CAST.every((c) => c.age >= 21)).toBe(true);
    expect(new Set(STARTER_CAST.map((c) => c.archetype)).size).toBeGreaterThanOrEqual(16);
  });

  it('a tick with a fake brain produces posts, replies and likes, and feelings move', async () => {
    const calls = [];
    const { chirp, sim } = world({ n: 5, turn: async ({ messages }) => { calls.push(messages); return { text: 'a take from the model about this #rust' }; } });
    chirp.setSettings({ speed: 60 });
    const before = JSON.stringify(chirp.affection.dump());
    await sim.advance(30 * 60e3, 24);
    const posts = chirp.posts();
    expect(posts.filter((p) => !p.replyTo).length).toBeGreaterThan(2);
    expect(posts.filter((p) => p.replyTo).length).toBeGreaterThan(0);
    expect(posts.reduce((n, p) => n + p.likes.length, 0)).toBeGreaterThan(0);
    expect(calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(chirp.affection.dump())).not.toBe(before);
  });

  it('answers the user and lives without a model', async () => {
    const { chirp, sim, step } = world({ n: 5 });
    const mine = chirp.post({ authorId: ME, text: '@kaito_rates what is the best anime this season? love it' });
    for (let i = 0; i < 20; i++) { step(10e3); await sim.tick(); await sim.settle(); }
    const replies = chirp.posts().filter((p) => p.replyTo === mine.id);
    expect(replies.some((r) => r.authorId === 'kaito')).toBe(true);
    expect(chirp.notifications().some((n) => n.kind === 'reply')).toBe(true);
    expect(chirp.affection.get('kaito', ME).affection).toBeGreaterThan(35);
  });

  it('reads the mood of a text', () => {
    expect(sentiment('I love this, amazing')).toBeGreaterThan(0);
    expect(sentiment('voce e um idiota, lixo')).toBeLessThan(0);
  });
});
