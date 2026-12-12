// One procedural person, expanded on demand from a 64-bit seed: name, handle, adult age, city, job and salary,
// personality, interests, tribes, a look for a portrait prompt, a bio and follower counts (power law). The same
// world seed and index always give the same person. Nothing here is stored; only promoted people are saved.
import { seedOf, hex, rngOf, pick, int, fold, pareto, unit } from './seed.js';
import { jobFor, salaryOf, seniorityFor, workLife, routineOf } from './jobs.js';
import { tribe, pickTribes } from './tribes.js';

export const BASE_YEAR = 2026;
const AGES = { old: [62, 88], mid: [36, 61], young: [21, 35] };
const TRAIT_WORDS = {
  o: ['curioso', 'curious'], c: ['organizado', 'organized'], e: ['extrovertido', 'outgoing'], a: ['gentil', 'kind'], n: ['ansioso', 'anxious'],
  lo: ['tradicional', 'traditional'], lc: ['improvisador', 'spontaneous'], le: ['reservado', 'reserved'], la: ['direto', 'blunt'], ln: ['tranquilo', 'calm']
};
const BUILDS = ['slim', 'average build', 'athletic', 'stocky', 'tall and lean', 'broad shouldered', 'curvy', 'heavyset'];
const HAIR = ['short black hair', 'curly hair', 'long straight hair', 'braids', 'shaved head', 'wavy brown hair', 'grey hair', 'dyed red hair', 'afro', 'buzz cut', 'ponytail', 'bald with a beard'];

/** A handle in one of several styles, plain ASCII. */
function handleOf(r, p, t, index) {
  const f = fold(p.first).replace(/[^a-z0-9]/g, '');
  const l = fold(p.last).replace(/[^a-z0-9]/g, '');
  const yy = String((BASE_YEAR - p.age) % 100).padStart(2, '0');
  const topic = fold(pick(r, t?.topics || ['vida'])).replace(/[^a-z0-9]/g, '');
  const styles = [`${f}_${l}`, `${f}${l}${yy}`, `${f}.${l}`.replace('.', '_'), `${f}_${topic}`, `${topic}_${f}`, `${f}${int(r, 1, 999)}`, `${l}_${f}`, `${f}_${l[0] || 'x'}${int(r, 10, 99)}`, `real_${f}${l.slice(0, 3)}`, `${f}${l.slice(0, 1)}_${(index % 97).toString(36)}`];
  return pick(r, styles).replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || `p${index.toString(36)}`;
}

/**
 * Expands person `index` of the crowd.
 * @param {{ names: any, worldSeed: bigint, index: number, lang?: string, now?: number }} o
 */
export function expand({ names, worldSeed, index, lang = 'pt', now = Date.now() }) {
  const n = names.at(index);
  const seed = seedOf(worldSeed, n.index);
  const r = rngOf(seed);
  const [lo, hi] = AGES[n.gen] || AGES.mid;
  const age0 = int(r, lo, hi);
  const birthYear = BASE_YEAR - age0;
  const year = new Date(now).getUTCFullYear();
  const age = Math.max(21, age0 + Math.max(0, year - BASE_YEAR));
  const city = n.cities.length ? pick(r, n.cities) : '';
  const tribes = pickTribes(r, age);
  const t1 = tribe(tribes[0]);
  const job = jobFor(r, age);
  const seniority = seniorityFor(age, r);
  const pay = salaryOf({ occupationId: job.id, city, country: n.country, region: n.region, seniority });
  const salary = Math.round(pay.min + (pay.max - pay.min) * r());
  const traits = { o: r(), c: r(), e: r(), a: r(), n: r() };
  const en = String(lang).startsWith('pt') ? 0 : 1;
  const words = Object.entries(traits).map(([k, v]) => (v > 0.68 ? TRAIT_WORDS[k][en] : v < 0.25 ? TRAIT_WORDS[`l${k}`][en] : null)).filter(Boolean).slice(0, 3);
  const followers = pareto(unit(hex(seed), 'followers'));
  const following = Math.min(7500, 20 + Math.floor(pareto(unit(hex(seed), 'following'), { xmin: 40, alpha: 1.6, max: 7500 }) * 0.8));
  const interests = [...new Set(tribes.flatMap((id) => (tribe(id)?.topics || []).slice(0, 3)))].slice(0, 8);
  const work = workLife(job);
  const look = {
    build: pick(r, BUILDS), hair: pick(r, HAIR), style: t1 ? pick(r, t1.looks || ['casual clothes']) : 'casual clothes',
    seed: Number(seed & 0xffffffffn) >>> 0
  };
  const sexWord = n.sex === 'f' ? 'woman' : 'man';
  const lookPrompt = `portrait photo of an original fictional adult ${sexWord}, ${age} years old, ${look.build}, ${look.hair}, ${look.style}, ${city || 'a city street'}, natural light`;
  const jobTitle = en ? job.en : job.pt;
  const joke0 = t1?.jokes?.length ? pick(r, t1.jokes) : '';
  const joke = joke0 ? joke0[0].toUpperCase() + joke0.slice(1) : '';
  const bio = en
    ? `${jobTitle}${city ? ` in ${city}` : ''}. ${t1 ? t1.en : ''}.`.replace(/\s\./g, '.')
    : `${jobTitle}${city ? ` em ${city}` : ''}. ${t1 ? t1.pt : ''}. ${joke}`.replace(/\s\./g, '.').trim();
  const p = {
    id: `cr${n.index.toString(36)}`, index: n.index, seed: hex(seed), tier: 'crowd', ai: true,
    name: n.full, first: n.first, last: n.last, sex: n.sex, gen: n.gen, age, birthYear,
    country: n.country, region: n.region, group: n.group, city,
    occupationId: job.id, job: jobTitle, sector: job.sector, seniority, salary, salaryRange: { min: pay.min, max: pay.max },
    schedule: work.schedule, traits, personality: words, tribes, interests, look, lookPrompt, bio,
    followers, following, lang: n.country === 'BR' || n.country === 'PT' || n.country === 'AO' ? 'pt' : 'en'
  };
  p.handle = handleOf(r, p, t1, n.index);
  return p;
}

/** A core sheet (src/chirp/core/characters.js) for a promoted person: they become a full character. */
export function toSheet(p) {
  const t1 = tribe(p.tribes[0]);
  return {
    id: `x_${p.index.toString(36)}`, name: p.name, handle: p.handle, age: Math.max(21, p.age), origin: [p.city, p.country === 'BR' ? 'Brasil' : p.country].filter(Boolean).join(', '),
    job: p.job, bio: p.bio, traits: p.traits, archetype: 'custom', tier: 'extended', crowdIndex: p.index, crowdSeed: p.seed,
    occupationId: p.occupationId, salary: p.salary, tribes: p.tribes, city: p.city,
    quirks: (t1?.jokes || []).slice(0, 2), values: p.personality.slice(0, 3), likes: p.interests.slice(0, 6), dislikes: [], topics: p.interests.slice(0, 6),
    style: `${p.personality.join(', ')}; uses slang like ${(t1?.slang || []).slice(0, 3).join(', ')}`,
    voice: `${p.age > 55 ? 'older' : 'adult'} ${p.sex === 'f' ? 'female' : 'male'}`,
    look: { height: '', build: p.look.build, hair: p.look.hair, style: p.look.style, clothes: p.look.style, seed: p.look.seed },
    routine: routineOf(p.schedule), tz: ''
  };
}
