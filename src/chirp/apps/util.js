// Shared pieces of the in-world apps of Chirp (Prive, the .hive web, Rumo rides and Panela delivery): the state
// box, money through the Favo bank (fictional F$ only, src/chirp/econ), the Adult mode gate of chirp-social, the
// picture queue on the image engine (placeholders when it is not installed) and small helpers.
// Every brand here is original and fictional; no real platform, store, bank, URL or person.
import { checkContent } from '../../policy/content.js';
import { adultBuildAllowed } from '../social/adult.js';

export const ME = 'me';
export const DAY = 86400000;
export const HOUR = 3600000;
export const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const fail = (code, message = code) => Object.assign(new Error(message), { code });

let idn = 0;
export const newId = (p) => `${p}_${Date.now().toString(36)}${(idn++ % 1296).toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 5)}`;

/** A stable 32 bit hash of a string. */
export function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Seeded random numbers (mulberry32). */
export function makeRng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (arr, rnd = Math.random) => arr[Math.floor(rnd() * arr.length) % arr.length];

/** Fills {name} placeholders. */
export const fill = (s, p = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (p[k] ?? m));

/** A slug for in-world names and domains. */
export const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** The in-world weather of a sim day and hour: deterministic, so every view agrees (no real weather). */
export function weatherAt(at) {
  const day = Math.floor(at / DAY);
  const r = makeRng(hash(`wx${day}`))();
  const hour = new Date(at).getUTCHours();
  const rainyDay = r < 0.3;
  const raining = rainyDay && (hour >= 14 || hour < 2 || r < 0.12);
  return { raining, kind: raining ? 'rain' : r > 0.75 ? 'sun' : 'cloud', temp: Math.round(18 + r * 14 - (raining ? 4 : 0)) };
}
/** Rush hours of the in-world city (morning, lunch, evening). */
export function rushAt(at) {
  const hr = new Date(at).getUTCHours() + new Date(at).getUTCMinutes() / 60;
  return (hr >= 7 && hr < 9.5) || (hr >= 11.5 && hr < 13.5) || (hr >= 17.5 && hr < 20.5);
}

/**
 * The context every app shares.
 * @param {any} chirp the world
 * @param {{ handlers?: Map<string, Function>, image?: any, adult?: () => boolean, now?: () => number, seed?: number }} o
 */
export function createCtx(chirp, o = {}) {
  const fresh = () => ({ v: 1, wallet: { me: 500 }, prive: null, web: null, go: null });
  const S = { ...fresh(), ...(chirp.store?.get?.('apps', null) || {}) };
  let dirty = false;
  let timer = null;
  const save = (now = false) => {
    dirty = true;
    if (now) { flush(); return; }
    if (!timer) { timer = setTimeout(flush, 1500); timer.unref?.(); }
  };
  function flush() { clearTimeout(timer); timer = null; if (!dirty) return; dirty = false; try { chirp.store?.set?.('apps', S); } catch { /* next time */ } }

  const nowFn = o.now || (() => (typeof chirp.now === 'function' ? chirp.now() : Date.now()));
  const rnd = makeRng(o.seed ?? (hash(String(nowFn())) || 7));
  const cast = () => (chirp.characters?.list?.() || []).filter((c) => !c.removed);
  const sheet = (id) => chirp.characters?.get?.(id) || null;
  const lang = () => chirp.settings?.lang || 'en';
  const pt = () => /^pt/.test(lang());

  /* ---------- money: the Favo bank when it is loaded, a small local purse otherwise (tests) ---------- */
  const L = () => chirp.econ?.economy?.E?.L || null;
  const balance = (id = ME) => {
    const l = L();
    if (l) return l.wallet(id).balance;
    if (S.wallet[id] === undefined) S.wallet[id] = id === ME ? 500 : 2000;
    return S.wallet[id];
  };
  /** Moves F$ from one person to another; throws no_funds when the payer cannot afford it. */
  const pay = (from, to, amount, cat, data = {}) => {
    amount = round2(amount);
    if (!(amount > 0)) throw fail('bad_amount');
    if (balance(from) < amount) throw fail('no_funds');
    const l = L();
    if (l) { l.wallet(to); l.transfer(from, to, amount, cat, data); } else { S.wallet[from] = round2(balance(from) - amount); S.wallet[to] = round2(balance(to) + amount); }
    if (from === ME || to === ME) chirp.live?.('chirp.money', { who: ME, app: cat, amount: from === ME ? -amount : amount });
    save();
    return { amount, balance: balance(ME) };
  };
  /** Money that comes from or goes to the world itself (fees, the platform, fuel). */
  const adjust = (id, amount, cat, data = {}) => {
    amount = round2(amount);
    const l = L();
    if (l) l.move(id, amount, cat, data); else S.wallet[id] = round2(balance(id) + amount);
    if (id === ME) chirp.live?.('chirp.money', { who: ME, app: cat, amount });
    save();
  };

  /* ---------- Adult mode (chirp-social owns it: on, confirmed 18+, and unlocked) ---------- */
  let adultCache = false;
  const fallbackAdult = () => !!(chirp.settings?.adult?.enabled && !chirp.settings?.adult?.lock && adultBuildAllowed());
  const refreshAdult = async () => {
    if (o.adult) { adultCache = !!o.adult(); return adultCache; }
    const h = o.handlers?.get?.('chirp.love.adult.status');
    if (h) { try { const s = await h({}); adultCache = !!s?.active; return adultCache; } catch { /* below */ } }
    adultCache = fallbackAdult();
    return adultCache;
  };
  const adult = () => (o.adult ? !!o.adult() : adultCache && !!chirp.settings?.adult?.enabled);

  /* ---------- pictures on the image engine, a few a day, placeholders otherwise ---------- */
  const image = o.image || chirp.image || null;
  const queue = [];
  let busy = false;
  let day = '';
  let used = 0;
  let offUntil = 0;
  const canPicture = () => !!image?.generate && !chirp.settings?.light && Date.now() >= offUntil;
  async function pump() {
    if (busy || !queue.length) return;
    busy = true;
    const job = queue.shift();
    try {
      const r = await image.generate({ prompt: job.prompt, aspect: job.aspect || '1:1', count: 1, seed: job.seed });
      if (r?.refused || r?.blocked) throw new Error('refused');
      const imgs = r?.images || (r?.promise ? await r.promise : []);
      const id = Array.isArray(imgs) ? (imgs[0]?.id || imgs[0]?.imageId) : null;
      if (!id) throw new Error('no picture');
      job.done(id);
      save();
    } catch (err) {
      if (['needs_install', 'virtual_gpu', 'unavailable'].includes(err?.code)) offUntil = Date.now() + 30 * 60e3;
    } finally { busy = false; setTimeout(pump, 80).unref?.(); }
  }
  /** Queues a picture; done(imageId) runs when it is ready. False when pictures are off (a placeholder stays). */
  const picture = (prompt, done, { aspect = '1:1', seed } = {}) => {
    const k = new Date().toDateString();
    if (k !== day) { day = k; used = 0; }
    const budget = Math.max(2, Math.floor((chirp.settings?.budget?.imagesPerDay ?? 8) / 2));
    if (!canPicture() || used >= budget || queue.length >= 4) return false;
    if (checkContent(prompt, { kind: 'image' }).blocked) return false;
    used++;
    queue.push({ prompt, done, aspect, seed: seed ?? (hash(prompt) % 2 ** 31) });
    pump();
    return true;
  };

  /** Text in character for what the person sees: the model when it is free, the template otherwise. */
  const say = async (c, context, fallback) => {
    try {
      if (c && chirp.canUseModel?.() && typeof chirp.say === 'function' && !checkContent(context, { kind: 'text' }).blocked) {
        const t = await chirp.say({ characterId: c.id, kind: 'dm', context, maxTokens: 90, toId: ME });
        if (t && !checkContent(t, { kind: 'text' }).blocked) return t;
      }
    } catch { /* template below */ }
    return fallback;
  };

  /** A chirp by a character (or the user) about an app; returns the post or null. */
  const post = (authorId, text, meta = {}) => {
    if (!text || checkContent(text, { kind: 'text' }).blocked) return null;
    try { return chirp.post({ authorId, text: String(text).slice(0, 500), kind: 'text', tab: 'feed', meta: { app: true, ...meta } }); } catch { return null; }
  };
  const notify = (key, params = {}, extra = {}) => { try { chirp.notify?.({ kind: 'apps', key, params, from: extra.from, ...extra }); } catch { /* no window */ } };

  return { chirp, S, save, flush, now: nowFn, rnd, cast, sheet, lang, pt, balance, pay, adjust, adult, refreshAdult, picture, canPicture, say, post, notify, live: (type, data) => chirp.live?.(type, data) };
}
