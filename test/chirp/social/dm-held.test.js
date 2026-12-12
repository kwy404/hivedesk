// A message the user sends while the character is still writing its reply to the previous one is read at once
// and answered right after that reply. Before, it stayed unread (no receipt) and unanswered until the user wrote
// again: the smoke stage chirp-social timed out on "reads warm DM 2" with the slow CI model.
import { describe, it, expect } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import createSocial from '../../../src/chirp/social/index.js';

const sheet = (name) => ({ name, age: 30, job: 'software developer', bio: 'b', archetype: 'programmer', traits: { o: 0.6, c: 0.5, e: 0.8, a: 0.5, n: 0.5 }, look: { hair: 'short dark hair', build: 'slim', seed: 7 } });
const ticks = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('chirp social: a DM sent while the reply is written', () => {
  it('is read at once and answered after the first reply', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const turns = [];
    const turn = async ({ messages }) => { turns.push(messages); await gate; return { text: `line ${turns.length}` }; };
    const chirp = createChirp({ bus: { live: () => {} }, turn, rnd: () => 0 });
    chirp.setSettings({ budget: { textPerHour: 600, imagesPerDay: 20 } });
    const ana = chirp.characters.add(sheet('Ana Lima'));
    const social = createSocial(chirp, { wait: async () => {}, random: () => 0, sync: true });
    chirp.use(social);

    const first = social.call('chirp.dm.send', { id: ana.id, text: 'hey, how was the meetup?' });
    for (let i = 0; i < 50 && !turns.length; i++) await ticks(5);
    expect(turns.length).toBeGreaterThan(0); // the reply to the first message is being written
    const second = social.call('chirp.dm.send', { id: ana.id, text: 'and did you see the new cafe?' });
    await ticks();
    const mid = await social.call('chirp.dm.open', { id: ana.id });
    const mine = mid.messages.filter((m) => m.from === 'me');
    expect(mine.length).toBe(2);
    expect(mine.every((m) => m.readAt)).toBe(true);

    release();
    const [m1, m2] = await Promise.all([first, second]);
    await social.flush?.();
    for (let i = 0; i < 50; i++) {
      const th = await social.call('chirp.dm.open', { id: ana.id });
      if (th.messages.filter((m) => m.from === ana.id && m.at >= m2.at).length >= 2) break;
      await ticks(5);
    }
    const th = await social.call('chirp.dm.open', { id: ana.id });
    const replies = th.messages.filter((m) => m.from === ana.id);
    expect(m1.id).not.toBe(m2.id);
    expect(replies.length).toBe(2);
    expect(th.memory.join(' ')).toMatch(/cafe/);
  });
});
