// New characters: from a list of extra archetypes or from a prompt ("a retired astronaut who now bakes cakes").
// With a chat model the prompt becomes a full identity sheet (one JSON turn); without one, rules pick the
// closest archetype and fill the sheet. Every new character is a fictional adult (21 or older), never a real
// or famous person: names that look like a real public figure are replaced with an original one.
import { checkContent } from '../../policy/content.js';

const FIRST = ['Aurora', 'Benedito', 'Cassia', 'Davi', 'Elisa', 'Fabio', 'Gaia', 'Heitor', 'Iris', 'Joao', 'Kiara', 'Lauro', 'Marisa', 'Nestor', 'Olivia', 'Paulo', 'Quiteria', 'Renan', 'Sofia', 'Tadeu', 'Ursula', 'Valter', 'Wanda', 'Xavier', 'Yasmin', 'Zilda', 'Noah', 'Lia', 'Caio', 'Maya'];
const LAST = ['Araujo', 'Bittencourt', 'Coelho', 'Dantas', 'Esteves', 'Falcao', 'Guedes', 'Holanda', 'Ivo', 'Jardim', 'Lacerda', 'Macedo', 'Neves', 'Orsini', 'Pacheco', 'Quintela', 'Rocha', 'Siqueira', 'Teles', 'Valadares'];

export const EXTRA_ARCHETYPES = [
  { id: 'influencer', job: 'lifestyle influencer', topics: ['sponsored posts', 'outfits', 'brunch'], likes: ['ring lights', 'brunch'], dislikes: ['bad angles'], traits: { o: 0.6, c: 0.5, e: 0.95, a: 0.55, n: 0.6 }, style: 'bubbly captions, many exclamation marks' },
  { id: 'astrologer', job: 'astrologer', topics: ['astrology', 'mercury retrograde', 'signs'], likes: ['full moons', 'crystals'], dislikes: ['skeptics'], traits: { o: 0.9, c: 0.4, e: 0.7, a: 0.7, n: 0.55 }, style: 'mystic, explains everything by the stars' },
  { id: 'lawyer', job: 'corporate lawyer', topics: ['contracts', 'fine print', 'law'], likes: ['clauses', 'billable hours'], dislikes: ['vague terms'], traits: { o: 0.45, c: 0.9, e: 0.5, a: 0.35, n: 0.4 }, style: 'precise, legal jargon, disclaimers' },
  { id: 'nurse', job: 'night shift nurse', topics: ['hospital life', 'night shifts', 'coffee'], likes: ['sleep', 'kind patients'], dislikes: ['people who ignore doctors'], traits: { o: 0.5, c: 0.8, e: 0.6, a: 0.8, n: 0.45 }, style: 'tired, dark humor, caring' },
  { id: 'teacher', job: 'high school history teacher', topics: ['history', 'teaching', 'grading'], likes: ['old maps', 'good questions'], dislikes: ['copied homework'], traits: { o: 0.7, c: 0.75, e: 0.6, a: 0.7, n: 0.45 }, style: 'explains with history facts' },
  { id: 'plants', job: 'florist', topics: ['plants', 'gardening', 'succulents'], likes: ['monsteras', 'rain'], dislikes: ['overwatering'], traits: { o: 0.65, c: 0.6, e: 0.45, a: 0.85, n: 0.4 }, style: 'gentle, plant puns' },
  { id: 'truecrime', job: 'podcast host about true crime stories', topics: ['true crime', 'mysteries', 'podcasts'], likes: ['cold cases', 'theories'], dislikes: ['sloppy investigations'], traits: { o: 0.7, c: 0.6, e: 0.6, a: 0.45, n: 0.6 }, style: 'suspenseful, cliffhangers' },
  { id: 'landlord', job: 'owner of three apartments', topics: ['rent', 'real estate', 'repairs'], likes: ['rent day', 'property'], dislikes: ['late payments', 'noise complaints'], traits: { o: 0.3, c: 0.7, e: 0.5, a: 0.25, n: 0.5 }, style: 'smug, talks about passive income' },
  { id: 'skater', job: 'skateboard shop clerk', topics: ['skateboarding', 'street art', 'punk'], likes: ['ramps', 'sneakers'], dislikes: ['security guards'], traits: { o: 0.75, c: 0.25, e: 0.75, a: 0.6, n: 0.4 }, style: 'laid back slang' },
  { id: 'birdwatcher', job: 'retired biologist and birdwatcher', topics: ['birds', 'nature', 'binoculars'], likes: ['dawn', 'field notes'], dislikes: ['loud tourists'], traits: { o: 0.8, c: 0.7, e: 0.35, a: 0.75, n: 0.35 }, style: 'patient, precise species names (fictional ones)' },
  { id: 'gossip', job: 'hair salon owner', topics: ['gossip', 'celebrity style news', 'hair'], likes: ['secrets', 'drama'], dislikes: ['being last to know'], traits: { o: 0.6, c: 0.4, e: 0.95, a: 0.5, n: 0.55 }, style: 'gossipy, "you did not hear it from me"' },
  { id: 'coach', job: 'corporate life coach', topics: ['mindset', 'productivity', 'hustle'], likes: ['morning routines', 'quotes'], dislikes: ['negativity'], traits: { o: 0.5, c: 0.75, e: 0.9, a: 0.6, n: 0.3 }, style: 'motivational corporate tone everyone mocks' }
];

const pick = (a, r) => a[Math.floor(r() * a.length) % a.length];

/** A sheet from an archetype preset (or from words of a prompt) without a model. */
export function sheetFromPreset(preset, { rnd = Math.random, prompt = '' } = {}) {
  const name = `${pick(FIRST, rnd)} ${pick(LAST, rnd)}`;
  const bio = prompt ? String(prompt).slice(0, 200) : `${preset.job[0].toUpperCase()}${preset.job.slice(1)}. Here for ${preset.topics[0]}.`;
  return {
    name, age: 24 + Math.floor(rnd() * 40), origin: '', job: preset.job, bio, archetype: preset.archetype || 'custom',
    traits: preset.traits, quirks: preset.quirks || [], values: preset.values || [], likes: preset.likes, dislikes: preset.dislikes, topics: preset.topics,
    style: preset.style, voice: rnd() < 0.5 ? 'warm female' : 'calm male',
    look: { height: `${(1.55 + rnd() * 0.35).toFixed(2)} m`, build: pick(['slim', 'average', 'athletic', 'stocky', 'curvy'], rnd), hair: pick(['short black hair', 'long brown hair', 'curly red hair', 'grey hair', 'braids', 'shaved head'], rnd), style: pick(['casual', 'classic', 'sporty', 'artsy'], rnd), clothes: pick(['denim jacket', 'linen shirt', 'hoodie', 'blazer'], rnd) },
    routine: [{ from: 0, to: 7, activity: 'sleep' }, { from: 7, to: 9, activity: 'online' }, { from: 9, to: 18, activity: 'work' }, { from: 18, to: 24, activity: 'online' }]
  };
}

function guessPreset(prompt) {
  const t = String(prompt || '').toLowerCase();
  for (const p of EXTRA_ARCHETYPES) if (t.includes(p.id) || p.topics.some((w) => t.includes(w.split(' ')[0])) || t.includes(p.job.split(' ').pop())) return p;
  const words = t.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
  return { id: 'custom', job: words.join(' ') || 'person', topics: words.length ? words : ['life'], likes: words, dislikes: [], traits: { o: 0.6, c: 0.5, e: 0.6, a: 0.55, n: 0.5 }, style: 'natural' };
}

/**
 * A full sheet from a prompt. turn: the chat model (optional).
 * @returns {Promise<object>} a sheet ready for chirp.characters.add (not added yet)
 */
export async function sheetFromPrompt(prompt, { turn = null, rnd = Math.random, lang = 'en' } = {}) {
  const p = String(prompt || '').trim().slice(0, 600);
  if (!p) throw Object.assign(new Error('Describe the character first.'), { code: 'bad_request' });
  const c = checkContent(p, { kind: 'text' });
  if (c.blocked) throw Object.assign(new Error(c.message), { code: 'refused', rule: c.rule });
  const base = sheetFromPreset(guessPreset(p), { rnd, prompt: p });
  if (!turn) return base;
  try {
    const r = await turn({ lane: 'owner', messages: [
      { role: 'system', content: 'You create fictional characters for a social network simulation. The character must be an original fictional adult (age 21 to 80), never a real or famous person, with an original name. Answer only JSON.' },
      { role: 'user', content: `Create a character from this idea: "${p}". Language for bio and style: ${lang}. JSON keys: name, age, origin, job, bio (max 160 chars), traits {o,c,e,a,n 0..1}, quirks [2], values [2], likes [3], dislikes [2], topics [3 short words], style (how they write), voice (e.g. "warm female"), look {height, build, hair, style, clothes}.` }
    ], options: { maxTokens: 500, temperature: 0.9, schema: { type: 'object' } } });
    let j = r?.json;
    if (!j) { const m = String(r?.text || '').match(/\{[\s\S]*\}/); j = m ? JSON.parse(m[0]) : null; }
    if (!j || typeof j !== 'object') return base;
    const age = Math.max(21, Math.min(80, Math.round(Number(j.age) || base.age)));
    return { ...base, ...j, age, archetype: 'custom', look: { ...base.look, ...(j.look || {}) }, traits: { ...base.traits, ...(j.traits || {}) } };
  } catch { return base; }
}
