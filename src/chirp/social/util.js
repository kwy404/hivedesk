// Shared helpers of the social side of Chirp (DMs, groups, love life, Carreira, Fotos, work drama).
// Everything talks to the core through the contract in briefs/contracts.md ("Wave 13 contracts"): chirp.store,
// chirp.characters, chirp.affection, chirp.post, chirp.react, chirp.say, chirp.settings and bus.live. Where the
// core does not offer something yet, a small local fallback keeps the feature working.
import crypto from 'node:crypto';
import { checkContent } from '../../policy/content.js';
import { socialLine, feelingWord } from './templates.js';

export const ME = 'me';
export const MIN_AGE = 21;
export const HOUR = 3600e3;
export const DAY = 24 * HOUR;

export const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Number(n) || 0));
export const newId = (p = 'x') => `${p}_${crypto.randomBytes(6).toString('hex')}`;
export const fail = (code, message) => Object.assign(new Error(message), { code });
export const cleanText = (s, max = 2000) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

/** A seeded or default random source: () => [0, 1). */
export function rng(seed) {
  if (seed === undefined) return Math.random;
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (arr, r = Math.random) => (arr.length ? arr[Math.floor(r() * arr.length)] : undefined);
export const chance = (p, r = Math.random) => r() < p;
export const pairKey = (a, b) => [String(a), String(b)].sort().join('|');

/** The core's clock: the sim time when the core has one, else the wall clock. */
export const nowOf = (chirp) => (typeof chirp?.now === 'function' ? Number(chirp.now()) || Date.now() : Date.now());

/** Persistent JSON state on chirp.store under one key, with an in-memory copy and a fallback when no store. */
export function stateBox(chirp, key, initial) {
  let value = null;
  let loading = null;
  const mem = {};
  const store = chirp?.store;
  return {
    async load() {
      if (value) return value;
      loading ||= (async () => {
        let v = null;
        try { v = store?.get ? await store.get(key) : mem[key]; } catch { v = null; }
        value = v && typeof v === 'object' ? { ...initial(), ...v } : initial();
        return value;
      })();
      return loading;
    },
    get: () => value,
    async save() {
      if (!value) return;
      try { if (store?.set) await store.set(key, value); else mem[key] = value; } catch (err) { console.warn('[chirp.social] save', key, err?.message); }
    },
  };
}

/** Sends a live frame to the UI (bus.live), never throws. */
export function liveOf(chirp, bus) {
  const b = bus || chirp?.bus;
  return (type, data) => { try { b?.live?.(type, data); } catch { /* the UI may be gone */ } };
}

/** A character sheet, adult always: an age under 21 is read as 21 (the core never makes younger ones). */
export function sheetOf(chirp, id) {
  if (id === ME) return { id: ME, name: 'me', handle: 'me', human: true };
  let s = null;
  try { s = chirp?.characters?.get?.(id) || null; } catch { s = null; }
  if (!s) return null;
  return { ...s, age: Math.max(MIN_AGE, Number(s.age) || MIN_AGE) };
}
export function castOf(chirp) {
  let list = [];
  try { list = chirp?.characters?.list?.() || []; } catch { list = []; }
  return list.filter((c) => c && c.id && c.id !== ME).map((c) => ({ ...c, age: Math.max(MIN_AGE, Number(c.age) || MIN_AGE) }));
}
export const trait = (c, k, d = 0.5) => (c?.traits && Number.isFinite(Number(c.traits[k])) ? Number(c.traits[k]) : d);

/** The five meters from one to another (0..100 each). */
export function feel(chirp, from, to) {
  let a = null;
  try { a = chirp?.affection?.get?.(from, to) || null; } catch { a = null; }
  return {
    affection: clamp(a?.affection ?? 50), trust: clamp(a?.trust ?? 50), attraction: clamp(a?.attraction ?? 20),
    respect: clamp(a?.respect ?? 50), irritation: clamp(a?.irritation ?? 0),
  };
}
/** Moves the meters: delta is { affection?, trust?, attraction?, respect?, irritation? }. */
export function bump(chirp, from, to, delta, reason) {
  if (!chirp?.affection?.bump) return;
  try { chirp.affection.bump(from, to, delta, reason); } catch {
    // a core that takes one number moves affection only
    try { if (Number.isFinite(delta?.affection)) chirp.affection.bump(from, to, delta.affection, reason); } catch { /* ignore */ }
  }
}

export const toneOf = (chirp) => (['gentle', 'normal', 'savage'].includes(chirp?.settings?.tone) ? chirp.settings.tone : 'normal');

// Worded without the trigger words of the hard blocks, so the rules themselves never trip checkContent.
const HARD_RULES = 'Rules that always apply: everyone in this world is a grown adult, 21 or older, and fictional; never write anyone as younger than that; never imitate or name real, identifiable people.';
const TONE_LINE = {
  gentle: 'Tone setting: gentle. Disagree kindly, no insults, no swearing.',
  normal: 'Tone setting: normal. Be honest; sarcasm and mild swearing are fine when it fits your personality.',
  savage: 'Tone setting: savage. Be brutally honest in character: roasting, insults and swearing are fine when you dislike something.',
};

// Lines of the instructions above: a small model sometimes copies them back as the post itself.
const RULE_ECHOES = ['rules that always apply', 'tone setting:', 'keep it clean: flirting', 'adult mode is on and the user', 'the only real human in this network'];

/** True when a written line repeats the instructions instead of speaking in character. */
export function echoesRules(text) {
  const s = String(text || '').toLowerCase();
  return RULE_ECHOES.some((x) => s.includes(x));
}

/** What core say() is asked to write, in plain words, from a social kind. */
const sayKind = (kind) => (String(kind).startsWith('dm.') ? 'direct message' : String(kind).startsWith('group.') ? 'group chat message' : /comment|defend|disagree|side|bossread|bossreacts|mock/.test(kind) ? 'reply' : 'post');

/**
 * Text in character for one social moment. Checks the two hard blocks before and after (src/policy/content.js),
 * then asks the core (chirp.say), which throttles through the scheduler in the background lane. Without a model
 * (or with the text budget spent) a social template line speaks instead. Returns null when blocked.
 * @param {any} chirp
 * @param {{ characterId: string, kind: string, context: string, maxTokens?: number, adult?: boolean, toId?: string, r?: () => number }} o
 */
export async function speak(chirp, o) {
  const adultLine = o.adult
    ? 'Adult mode is on and the user confirmed they are an adult: flirting and spicy talk between consenting grown-ups is allowed if you, the character, want it; you may also say no, set limits or take it slow.'
    : 'Keep it clean: flirting is fine, nothing explicit.';
  const context = [HARD_RULES, TONE_LINE[toneOf(chirp)], adultLine, 'The user ("me") is the only real human in this network and you know it.', String(o.context || '')].join('\n');
  if (checkContent(context, { kind: 'text' }).blocked) return null;
  const template = () => socialLine(o.kind, { lang: chirp?.settings?.lang, feeling: feelingWord(feel(chirp, o.characterId, o.toId || ME)), r: o.r || chirp?.rnd || Math.random });
  const noModel = typeof chirp?.canUseModel === 'function' && !chirp.canUseModel();
  let out = noModel ? template() : null;
  if (!out) {
    try {
      if (typeof chirp?.say === 'function') out = await chirp.say({ characterId: o.characterId, context, kind: sayKind(o.kind), maxTokens: o.maxTokens || 160, toId: o.toId, lane: 'peer' });
      else if (typeof chirp?.turn === 'function') out = await chirp.turn({ messages: [{ role: 'system', content: context }, { role: 'user', content: `Write the ${sayKind(o.kind)} now, only the text.` }], options: { maxTokens: o.maxTokens || 160 } });
    } catch (err) {
      console.warn('[chirp.social] say', o.kind, err?.message);
      out = null;
    }
    // the core fell back to a feed template (the model failed): a social line fits a DM or a group better
    if (typeof chirp?.modelOk === 'function' && !chirp.modelOk()) out = template() || out;
  }
  let text = cleanText(typeof out === 'string' ? out : out?.text, 1200).replace(/^["']|["']$/g, '');
  // the instructions copied back are not a message: a social line speaks instead
  if (echoesRules(text)) { const line = template(); text = cleanText(typeof line === 'string' ? line : line?.text, 1200); }
  if (!text || echoesRules(text)) return null;
  if (checkContent(text, { kind: 'text' }).blocked) return null;
  return text;
}

/** Image prompt with the always-on rules: clearly adult, original fictional person, never a real one. */
export function imagePrompt(sheet, scene) {
  const look = sheet?.look || {};
  // no names in picture prompts: a name next to a request reads as a real person, and the look sheet is enough
  const who = sheet ? `an original fictional adult, ${Math.max(MIN_AGE, Number(sheet.age) || MIN_AGE)} years old, clearly adult body and face, ${[look.height, look.build, look.hair, look.style, look.clothes].filter(Boolean).join(', ')}` : 'original fictional adults, clearly adult';
  return `${scene}. ${who}. Invented face and body, no likeness to anyone who exists. Photo, natural light.`;
}

export const NEGATIVE = 'child, childlike, minor, teen, underage, young looking, school uniform, text, watermark, logo, brand, celebrity, real person, deformed';
let chain = Promise.resolve();
const used = { day: '', n: 0 };

/**
 * A picture from the image engine (chirp.image.generate, src/image), one at a time and within half of the daily
 * picture budget (the feed keeps the rest). Light mode or no engine: null. The hard blocks run first.
 * Returns { type: 'image', status: 'ready', imageId } or null.
 */
export function picture(chirp, { prompt, characterId, adult = false }) {
  if (checkContent(prompt, { kind: 'image' }).blocked) return Promise.resolve(null);
  const img = chirp?.image;
  if (!img || typeof img.generate !== 'function' || chirp?.settings?.light) return Promise.resolve(null);
  const day = new Date().toDateString();
  if (used.day !== day) { used.day = day; used.n = 0; }
  if (used.n >= Math.max(1, Math.floor((chirp.settings?.budget?.imagesPerDay ?? 8) / 2))) return Promise.resolve(null);
  used.n++;
  const sheet = sheetOf(chirp, characterId);
  const run = async () => {
    try {
      const ask = (refs) => img.generate({ prompt, negative: NEGATIVE, aspect: '1:1', count: 1, refs, seed: sheet?.look?.seed, adult });
      const ref = sheet?.avatarImageId || sheet?.look?.ref;
      let r;
      try { r = await ask(ref ? [ref] : undefined); } catch (err) { if (!ref) throw err; r = await ask(undefined); }
      if (r?.refused || r?.blocked) return null;
      const images = r?.images || (r?.promise ? await r.promise : []);
      const first = Array.isArray(images) ? images[0] : null;
      const id = first?.id || first?.imageId || null;
      return id ? { type: 'image', status: 'ready', imageId: id } : null;
    } catch (err) {
      console.warn('[chirp.social] image', err?.message);
      return null;
    }
  };
  const p = chain.then(run);
  chain = p.catch(() => null);
  return p;
}

/**
 * Posts now with a placeholder picture, and fills it in when the picture is ready (never blocks the world).
 * Without a picture engine the post keeps only its text.
 */
export async function postWithPicture(chirp, data, picturePrompt, characterId) {
  const can = chirp?.image && typeof chirp.image.generate === 'function' && !chirp?.settings?.light && !checkContent(picturePrompt, { kind: 'image' }).blocked;
  const p = await post(chirp, { ...data, media: can ? { type: 'image', status: 'pending', aspect: '1:1' } : data.media });
  if (!p || !can) return p;
  picture(chirp, { prompt: picturePrompt, characterId }).then((m) => {
    try { chirp.patchPost?.(p.id, { media: m || { type: 'image', status: 'failed', aspect: '1:1' } }); } catch { /* the post may be gone */ }
  });
  return p;
}

/** Posts through the core, quietly. */
export async function post(chirp, p) {
  if (typeof chirp?.post !== 'function') return null;
  try { return await chirp.post(p); } catch (err) { console.warn('[chirp.social] post', err?.message); return null; }
}

/** Simple word lists in the 10 languages for how a message lands: insult, praise, flirt. */
const LEX = {
  insult: ['idiot', 'stupid', 'dumb', 'loser', 'shut up', 'hate you', 'ugly', 'trash', 'moron', 'idiota', 'burro', 'burra', 'otario', 'cala a boca', 'te odeio', 'feio', 'feia', 'lixo', 'imbecil', 'estupido', 'tonto', 'cretin', 'dumm', 'scemo', 'バカ', '바보', '笨蛋', 'дурак', 'tu es nul'],
  praise: ['love it', 'amazing', 'great', 'awesome', 'thank', 'proud', 'genius', 'adoro', 'incrivel', 'otimo', 'obrigad', 'parabens', 'genial', 'gracias', 'merci', 'danke', 'grazie', 'bravo', 'ありがとう', '고마워', '谢谢', 'спасибо', 'perfeito', 'brilliant'],
  flirt: ['cute', 'beautiful', 'handsome', 'date', 'kiss', 'miss you', 'gatinha', 'gatinho', 'linda', 'lindo', 'gata', 'gato', 'beijo', 'saudade', 'sair comigo', 'jantar', 'guapa', 'guapo', 'belle', 'beau', 'schon', 'bella', 'bello', 'かわいい', '예뻐', '可爱', 'красив'],
};
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
/** How a message from the user lands: { insult, praise, flirt } counts. */
export function landing(text) {
  const t = fold(text);
  // Latin words match at a word start (thank matches thanks), others anywhere
  const count = (words) => words.reduce((n, w) => { const f = fold(w); return n + (/^[a-z ]+$/.test(f) ? new RegExp(`(?:^|[^a-z])${f}`).test(t) : t.includes(f)) ; }, 0);
  return { insult: count(LEX.insult), praise: count(LEX.praise), flirt: count(LEX.flirt) };
}
