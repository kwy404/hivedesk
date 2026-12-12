// Communities by theme (anime, Rust, conspiracy, music, games, food, fitness, markets, design, study): each has
// members picked by their interests, side conversations posted inside it, and the user can join or leave.
import { ME } from './world.js';

export const COMMUNITIES = [
  { id: 'anime', words: ['anime', 'mecha', 'fanart', 'manga'], archetypes: ['anime', 'memelord'] },
  { id: 'rust', words: ['rust', 'compilers', 'memory'], archetypes: ['rust', 'programmer'] },
  { id: 'dev', words: ['code', 'shipping', 'startups', 'prompting', 'databases'], archetypes: ['programmer', 'vibecoder', 'rust'] },
  { id: 'glitch', words: ['glitch', 'matrix', 'simulation'], archetypes: ['conspiracy', 'philosopher', 'memelord'] },
  { id: 'music', words: ['music', 'synths', 'vinyl', 'demos'], archetypes: ['musician'] },
  { id: 'games', words: ['gaming', 'games', 'speedruns'], archetypes: ['gamer', 'anime'] },
  { id: 'food', words: ['cooking', 'bread', 'recipes'], archetypes: ['chef'] },
  { id: 'fitness', words: ['fitness', 'running'], archetypes: ['fitness'] },
  { id: 'markets', words: ['markets', 'crypto', 'charts'], archetypes: ['finance', 'oldman'] },
  { id: 'design', words: ['design', 'typography', 'photography'], archetypes: ['designer', 'custom'] },
  { id: 'study', words: ['exams', 'study', 'philosophy'], archetypes: ['student', 'philosopher'] }
];

export function createCommunities({ chirp, sim }) {
  let S = chirp.store.get('communities', null) || { joined: [] };
  const save = () => chirp.store.set('communities', S);
  const fold = (s) => String(s || '').toLowerCase();
  const membersOf = (cm) => chirp.characters.list().filter((c) => cm.archetypes.includes(c.archetype) || c.topics.some((t) => cm.words.some((w) => fold(t).includes(w))));

  function list() {
    return COMMUNITIES.map((cm) => {
      const members = membersOf(cm);
      const posts = chirp.posts().filter((p) => p.community === cm.id);
      return { id: cm.id, members: members.map((c) => c.id), count: members.length + (S.joined.includes(cm.id) ? 1 : 0), posts: posts.length, joined: S.joined.includes(cm.id), last: posts.length ? posts[posts.length - 1].at : null };
    });
  }

  /** Side conversations: now and then a member posts inside a community, others answer there. */
  let lastAt = 0;
  async function tick(_c, at) {
    // about one side conversation every two simulated hours
    const dt = lastAt ? Math.max(0, Math.min(at - lastAt, 2 * 3600e3)) : 0;
    lastAt = at;
    if (chirp.rnd() > 0.5 * (dt / 3600e3)) return;
    const cm = COMMUNITIES[Math.floor(chirp.rnd() * COMMUNITIES.length)];
    const members = membersOf(cm);
    if (!members.length) return;
    const c = members[Math.floor(chirp.rnd() * members.length)];
    const text = await chirp.say({ characterId: c.id, kind: 'post for your fan community', context: `You are posting inside the "${cm.id}" community on Chirp, among fans like you. Start a side conversation about ${cm.words[0]}.`, maxTokens: 80 });
    const p = chirp.post({ authorId: c.id, text, community: cm.id });
    const other = members.find((x) => x.id !== c.id);
    if (other && sim) sim.later(at + (5 + chirp.rnd() * 30) * 60e3, async () => { const r = await sim.doReply(other, chirp.clock.now(), chirp.getPost(p.id)); if (r) chirp.patchPost(r.id, { community: cm.id }); });
  }

  return {
    name: 'communities', tick, list,
    join(id, on = true) {
      if (!COMMUNITIES.some((c) => c.id === id)) throw Object.assign(new Error('No such community.'), { code: 'not_found' });
      S.joined = on ? [...new Set([...S.joined, id])] : S.joined.filter((x) => x !== id);
      save();
      if (on) for (const c of membersOf(COMMUNITIES.find((x) => x.id === id))) chirp.affection.bump(c.id, ME, { affection: 1, respect: 1 }, 'joined my community');
      return list().find((c) => c.id === id);
    }
  };
}
