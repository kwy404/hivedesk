// The name space of the crowd: millions of people laid out by origin group, so the name of a person comes
// straight from their index and a name search can list every index with that name without scanning.
// Index layout inside a group: j = ((k * L + first) << 1) | sex, surname = k mod S, second surname = (k / S) mod S.
import { GROUPS, FIRST, SURNAMES } from './data/names.js';
import { fold, unit } from './seed.js';

export const DEFAULT_TOTAL = 8_000_000;
const split = (s) => String(s || '').split('|').map((x) => x.trim()).filter(Boolean);
/** Groups whose people carry two surnames (Brazil and Portugal). */
const TWO = new Set(['BR', 'PT']);

/** Builds the name index for a population size. */
export function createNames({ total = DEFAULT_TOTAL } = {}) {
  const groups = [];
  const wsum = GROUPS.reduce((n, g) => n + (FIRST[g.id] ? g.weight || 1 : 0), 0);
  let off = 0;
  for (const g of GROUPS) {
    const fl = FIRST[g.id];
    if (!fl) continue;
    const f = split(fl.f); const m = split(fl.m);
    const s = split(SURNAMES[g.surnames] || SURNAMES.br);
    if (!f.length || !m.length || !s.length) continue;
    let count = Math.max(2, Math.round((total * (g.weight || 1)) / wsum));
    count -= count % 2;
    groups.push({ ...g, f, m, s, ff: f.map(fold), mf: m.map(fold), sf: s.map(fold), cities: split(g.cities), off, count, two: TWO.has(g.country) });
    off += count;
  }
  const size = off;

  const groupAt = (i) => {
    let lo = 0; let hi = groups.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (groups[mid].off <= i) lo = mid; else hi = mid - 1; }
    return groups[lo];
  };

  /** The name parts of index i. */
  function at(i) {
    const idx = ((Math.floor(Number(i)) % size) + size) % size;
    const g = groupAt(idx);
    const j = idx - g.off;
    const sex = j & 1 ? 'm' : 'f';
    const list = sex === 'f' ? g.f : g.m;
    const rest = Math.floor(j / 2);
    const fi = rest % list.length;
    const k = Math.floor(rest / list.length);
    const si = k % g.s.length;
    const s2 = Math.floor(k / g.s.length) % g.s.length;
    const first = list[fi];
    const last = g.s[si];
    const middle = g.two && s2 !== si && (k + fi) % 3 === 0 ? g.s[s2] : null;
    return { index: idx, group: g.id, country: g.country, region: g.region || '', gen: g.gen, sex, first, last, middle, full: [first, middle, last].filter(Boolean).join(' '), cities: g.cities };
  }

  /** Indexes of people whose name matches the words (a first name, a surname, or both), up to limit. */
  function find(q, limit = 40) {
    const words = fold(q).split(/\s+/).filter((w) => w.length >= 2).slice(0, 3);
    if (!words.length) return [];
    const [a, b] = words;
    const out = [];
    const match = (x, w) => x === w || (w.length >= 3 && x.startsWith(w));
    for (const g of groups) {
      for (const sex of ['f', 'm']) {
        const L = sex === 'f' ? g.f.length : g.m.length;
        const lf = sex === 'f' ? g.ff : g.mf;
        const half = g.count / 2;
        const firsts = lf.map((x, i) => (match(x, a) ? i : -1)).filter((x) => x >= 0);
        const lastsB = b ? g.sf.map((x, i) => (match(x, b) ? i : -1)).filter((x) => x >= 0) : [];
        const add = (fi, k) => { const rest = k * L + fi; if (rest < half) out.push(g.off + rest * 2 + (sex === 'm' ? 1 : 0)); };
        if (firsts.length && b) { for (const fi of firsts) for (const si of lastsB) for (let t = 0; t < 3; t++) add(fi, si + t * g.s.length); }
        else if (firsts.length) { for (const fi of firsts) for (let k = 0; k < 4; k++) add(fi, (k * 7919 + fi) % g.s.length); }
        if (!b) {
          // one word may also be a surname
          const lasts = g.sf.map((x, i) => (match(x, a) ? i : -1)).filter((x) => x >= 0);
          for (const si of lasts) for (let fi = 0; fi < Math.min(L, 3); fi++) add((fi * 31 + si) % L, si);
        }
      }
      if (out.length >= limit * 3) break;
    }
    // a stable spread over groups, then the limit
    return [...new Set(out)].sort((x, y) => unit('find', x) - unit('find', y)).slice(0, limit);
  }

  /**
   * A small circle of people with no repeated first names (a feed screen, a friend list, a comment section).
   * @param {string} key  what the circle belongs to (stable)
   * @param {number} n
   * @param {(i:number)=>boolean} [accept]  extra filter on an index
   */
  function circle(key, n, accept = null) {
    const seen = new Set();
    const out = [];
    for (let t = 0; out.length < n && t < n * 40; t++) {
      const i = Math.floor(unit(key, t) * size);
      const p = at(i);
      const f = fold(p.first);
      if (seen.has(f)) continue;
      if (accept && !accept(i)) continue;
      seen.add(f);
      out.push(i);
    }
    return out;
  }

  const counts = () => ({ people: size, groups: groups.length, first: groups.reduce((n, g) => n + g.f.length + g.m.length, 0), surnames: new Set(groups.flatMap((g) => g.s)).size });
  return { size, groups, at, find, circle, counts };
}
