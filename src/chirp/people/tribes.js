// Subcultures and hobbies (tribes) of the procedural people: picking tribes for a person, mapping the core
// cast's archetypes and a post's hashtags to tribes, and filling tribe posts and crowd comments from templates.
import * as DATA from './data/tribes.js';
import { fold, pick, weighted } from './seed.js';
import { fill } from './jobs.js';

export const TRIBES = DATA.TRIBES || [];
export const CROWD_COMMENTS = DATA.CROWD_COMMENTS || {};
const BY_ID = new Map(TRIBES.map((t) => [t.id, t]));
export const tribe = (id) => BY_ID.get(String(id || '')) || null;

/** Hashtag word -> tribe ids that use it. */
const BY_TOPIC = new Map();
for (const t of TRIBES) for (const w of [t.id, ...(t.topics || [])]) { const k = fold(w); if (!BY_TOPIC.has(k)) BY_TOPIC.set(k, []); BY_TOPIC.get(k).push(t.id); }

/** The core cast archetypes seen as tribes (for the bubbles and the ranking). */
export const ARCHETYPE_TRIBES = {
  anime: ['anime_cosplay', 'esports'], programmer: ['dev_python', 'dev_data'], rust: ['dev_rust', 'makers'], vibecoder: ['dev_js', 'cripto'],
  oldman: ['colecionadores', 'pesca'], conspiracy: ['true_crime_fans', 'memeiros'], gamer: ['esports', 'gamers_casuais'], musician: ['rave', 'metal'],
  designer: ['fotografia', 'artesanato'], student: ['concurseiros', 'memeiros'], fitness: ['academia', 'crossfit'], chef: ['foodies', 'confeitaria'],
  news: ['leitores'], finance: ['finance_bros', 'cripto'], philosopher: ['leitores', 'cinefilos'], memelord: ['memeiros'], journalist: ['leitores', 'cinefilos']
};

/** Tribes a text or a set of hashtags talks about. */
export function tribesOfWords(words) {
  const out = new Map();
  for (const w of words || []) for (const id of BY_TOPIC.get(fold(w)) || []) out.set(id, (out.get(id) || 0) + 1);
  return out;
}

/** The tribes of any account: a procedural person (tribes field), a core character (archetype and likes), the user. */
export function tribesOf(c) {
  if (!c) return [];
  if (Array.isArray(c.tribes) && c.tribes.length) return c.tribes.filter((x) => BY_ID.has(x));
  const out = new Set(ARCHETYPE_TRIBES[c.archetype] || []);
  for (const [id] of tribesOfWords([...(c.topics || []), ...(c.likes || [])].flatMap((x) => String(x).split(/\s+/)))) out.add(id);
  return [...out].filter((x) => BY_ID.has(x)).slice(0, 4);
}

/** One or two tribes for a person of this age. */
export function pickTribes(r, age) {
  const fits = TRIBES.filter((t) => age >= (t.ageMin || 18) - 3 && age <= (t.ageMax || 99) + 8);
  const pool = fits.length ? fits : TRIBES;
  const a = weighted(r, pool, (t) => t.weight || 1);
  const out = [a.id];
  if (r() < 0.7) {
    const same = pool.filter((t) => t.id !== a.id && (r() < 0.4 ? t.family === a.family : true));
    if (same.length) out.push(weighted(r, same, (t) => t.weight || 1).id);
  }
  return out;
}

const L = (lang) => (String(lang || 'pt').startsWith('pt') ? 'pt' : 'en');

/** A tribe post filled from its templates. */
export function tribePost(r, t, { lang = 'pt', city = '' } = {}) {
  const list = t.posts?.[L(lang)]?.length ? t.posts[L(lang)] : t.posts?.pt || [];
  if (!list.length) return '';
  const rival = tribe(pick(r, t.rivals || [t.id]));
  return fill(pick(r, list), {
    slang: pick(r, t.slang || ['']), gear: pick(r, t.gear || ['']), tag: `#${pick(r, t.topics || [t.id])}`, city,
    rival: rival ? (L(lang) === 'pt' ? rival.pt : rival.en) : '', joke: pick(r, t.jokes || ['']), group: pick(r, t.groups || [''])
  });
}

/** A short crowd comment: from the commenter's tribe when it fits the post, else a generic line. */
export function crowdComment(r, t, { lang = 'pt', mood = 'agree', name = '' } = {}) {
  const l = L(lang);
  if (t && r() < 0.65) {
    const list = t.comments?.[l]?.length ? t.comments[l] : t.comments?.pt || [];
    if (list.length) return fill(pick(r, list), { slang: pick(r, t.slang || ['']), name });
  }
  const g = CROWD_COMMENTS?.[l]?.[mood] || CROWD_COMMENTS?.pt?.[mood] || CROWD_COMMENTS?.pt?.agree || ['!'];
  return fill(pick(r, g), { name });
}

/** Share of the whole population in each tribe (by weight), used for the reach of a post. */
const TOTAL_W = TRIBES.reduce((n, t) => n + (t.weight || 1), 0);
export const tribeShare = (id) => (tribe(id)?.weight || 0) / (TOTAL_W || 1);
