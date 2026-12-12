// The crowd as statistics: millions of procedural people react to posts in aggregate (views, likes, reposts,
// poll votes, short templated comments, marketplace customers) from deterministic rules, never one model call
// and never one stored row per person. Numbers depend only on the post, its author's audience and the clock.
import { unit, pareto, rngOf, fromHex, hash32 } from './seed.js';
import { tribe, tribesOf, tribesOfWords, tribeShare, crowdComment } from './tribes.js';

/** A normal draw from two uniforms (Box Muller). */
const gauss = (u1, u2) => Math.sqrt(-2 * Math.log(Math.max(1e-9, u1))) * Math.cos(2 * Math.PI * u2);

export function createCrowd({ names, expandAt, lang = () => 'pt' }) {
  /** Audience of an account (followers seen by the crowd): a power law for characters, earned for the user. */
  function audienceOf(id, { meFans = 0, followers = 0 } = {}) {
    if (id === 'me') return Math.max(8, Math.round(25 + followers * 40 + meFans));
    if (/^cr[0-9a-z]+$/.test(id)) return expandAt(parseInt(id.slice(2), 36)).followers;
    // core and extended characters: the cast is known in town, so the floor is higher
    return pareto(unit('aud', id), { xmin: 900, alpha: 1.05, max: 2.5e6 });
  }

  /** How strongly the crowd cares about a post's subject: the tribes of its tags and of its author. */
  function appeal(post, author) {
    const words = [...(post.tags || []), ...String(post.text || '').toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 3).slice(0, 40)];
    const ids = new Set([...tribesOfWords(words).keys(), ...tribesOf(author)]);
    let share = 0;
    for (const id of ids) share += tribeShare(id);
    return { tribes: [...ids], share: Math.min(1, share) };
  }

  /**
   * The crowd's numbers for a post at a moment of the simulation clock.
   * @returns {{ views: number, likes: number, reposts: number, comments: number, viral: boolean, tribes: string[] }}
   */
  function stats(post, author, at, extra = {}) {
    if (!post || post.deleted) return { views: 0, likes: 0, reposts: 0, comments: 0, viral: false, tribes: [] };
    const aud = audienceOf(post.authorId, extra);
    const { tribes, share } = appeal(post, author);
    // a lognormal luck per post: most posts are ignored, a few explode
    const luck = Math.exp(1.15 * gauss(unit(post.id, 'l1'), unit(post.id, 'l2')));
    const hours = Math.max(0, (at - post.at) / 3600e3);
    const curve = 1 - Math.exp(-hours / 5);
    const eng = (post.likes?.length || 0) + (post.reposts?.length || 0) * 2 + (post.replies || 0);
    const reach = aud * (0.12 + share * 1.6) * luck * (1 + eng * 0.15) + (post.authorId === 'me' ? 10 : 0);
    const views = Math.floor(reach * curve);
    const rate = 0.018 + 0.05 * unit(post.id, 'rate') + share * 0.04;
    const likes = Math.floor(views * rate);
    const reposts = Math.floor(likes * (0.04 + 0.08 * unit(post.id, 'rp')));
    const comments = Math.floor(likes * (0.015 + 0.03 * unit(post.id, 'cm')));
    return { views, likes, reposts, comments, viral: likes > Math.max(500, aud * 0.4), tribes: tribes.slice(0, 4) };
  }

  /** Crowd votes on a poll: a skewed split of the crowd's voters, deterministic per poll. */
  function pollVotes(post, s) {
    const opts = post.poll?.options || [];
    if (!opts.length) return [];
    const total = Math.floor((s?.likes || 0) * 1.7);
    const w = opts.map((_, i) => unit(post.id, 'poll', i) ** 1.8 + 0.05);
    const sum = w.reduce((a, b) => a + b, 0);
    return w.map((x) => Math.round((total * x) / sum));
  }

  /** People of the crowd who match a set of tribes (sampled, no repeated first names). */
  function matching(key, n, tribesWanted = []) {
    const want = new Set(tribesWanted);
    let tries = 0;
    return names.circle(key, n, (i) => { tries++; if (!want.size || tries > n * 25) return true; return expandAt(i).tribes.some((x) => want.has(x)); });
  }

  /**
   * A few short comments from the crowd under a post (templated, in the commenter's tribe slang).
   * @returns {{ id: string, index: number, text: string, at: number }[]}
   */
  function comments(post, author, at, n = 6) {
    const s = stats(post, author, at);
    const count = Math.min(n, s.comments);
    if (!count) return [];
    const idx = matching(`cm:${post.id}`, count, s.tribes);
    const moods = ['agree', 'funny', 'doubt', 'hype', 'support'];
    return idx.map((i, k) => {
      const p = expandAt(i);
      const r = rngOf(fromHex(p.seed) ^ BigInt(hash32(post.id)));
      const t = tribe(p.tribes.find((x) => s.tribes.includes(x)) || p.tribes[0]);
      return { id: p.id, index: i, name: p.name, handle: p.handle, text: crowdComment(r, t, { lang: lang(), mood: moods[Math.floor(r() * moods.length)], name: '' }), at: post.at + Math.round((k + 1) * (3 + unit(post.id, k) * 50) * 60e3), likes: Math.floor(unit(post.id, 'cl', k) ** 3 * s.likes * 0.05) };
    }).filter((c) => c.at <= at).sort((a, b) => a.at - b.at);
  }

  /**
   * Customers for a product or an app: how many of the crowd buy in a period and a few of them by name.
   * @param {{ key: string, price?: number, tribes?: string[], quality?: number, days?: number }} q
   */
  function customers(q = {}) {
    const key = String(q.key || 'product');
    const price = Math.max(1, Number(q.price) || 50);
    const quality = Math.max(0, Math.min(1, Number(q.quality ?? 0.5)));
    const share = (q.tribes || []).reduce((a, id) => a + tribeShare(id), 0) || 0.05;
    const market = names.size * Math.min(1, share) * 0.0004;
    const demand = market * (0.3 + quality * 1.4) * Math.min(3, 120 / price) ** 0.8 * Math.exp(0.6 * gauss(unit(key, 'd1'), unit(key, 'd2')));
    const count = Math.max(0, Math.floor(demand * Math.max(1, Number(q.days) || 1) / 30));
    const sample = matching(`buy:${key}`, Math.min(8, count), q.tribes || []).map((i) => { const p = expandAt(i); return { id: p.id, name: p.name, handle: p.handle, city: p.city }; });
    return { count, revenue: Math.round(count * price * 100) / 100, sample };
  }

  return { audienceOf, appeal, stats, pollVotes, comments, customers, matching };
}
