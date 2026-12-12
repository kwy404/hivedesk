// Media of the Chirp world. Pictures go through the existing image engine (src/image), one at a time and within
// the daily budget; the post shows a placeholder until the picture is ready. Light mode and computers without a
// picture model skip pictures (the post keeps its caption). Charts (the finance bro) and meme cards are drawn
// from data by the window, so they cost nothing. Character portraits keep a stored reference for consistency.
import { hashOf } from './characters.js';
import { checkContent } from '../../policy/content.js';

const NEG = 'child, childlike, minor, teen, underage, young looking, school uniform, text, watermark, logo, brand, celebrity, real person, blurry, deformed';

/** What a character would photograph or draw for an image post. */
export function imageIdea(c, rnd = Math.random) {
  const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
  const ideas = {
    anime: ['original anime style illustration of an original heroine with a glowing sword, dynamic pose, detailed background', 'original mecha robot in anime style at sunset over a city', 'original anime style fan art of two rival pilots, dramatic lighting'],
    chef: ['overhead food photo of rustic sourdough bread and butter on a wooden table', 'plated fish stew with herbs in a clay pot, restaurant photo', 'colorful tropical fruit tart, food photography'],
    custom: ['golden hour photo of a river at sunset with boats', 'misty forest path at sunrise, film photo', 'city rooftop at blue hour, cinematic photo'],
    designer: ['minimal swiss style poster with bold geometric shapes, cream and black', 'brand identity mockup on paper cards, soft shadows, no text'],
    musician: ['moody album cover art, synthesizer under neon light, abstract', 'vinyl record on a turntable in a dim room, warm light'],
    gamer: ['concept art of a vast open world fantasy landscape with ruins, original', 'cyberpunk hacker desk with many monitors glowing green, original game style'],
    fitness: ['sunrise running track with dramatic sky, sports photo', 'gym with dumbbells and morning light, sports photography'],
    conspiracy: ['grainy photo of a street lamp glitching with digital artifacts, eerie', 'night sky with strange geometric pattern of stars, eerie photo'],
    oldman: ['old railway station with a vintage train, nostalgic film photo', 'vintage radio on a wooden table, warm nostalgic photo'],
    vibecoder: ['pastel laptop on a cafe table with stickers, cozy photo', 'startup office with beanbags and neon sign, photo'],
    rust: ['mechanical keyboard with orange keycaps on a dark desk, photo', 'close up of rusted metal gears, macro photo'],
    student: ['messy desk with notebooks, coffee cups and highlighters at night, photo'],
    philosopher: ['stack of old books by a window with rain, quiet photo'],
    news: ['radio studio with microphone and on air light, photo'],
    journalist: ['newspaper printing press, motion blur, photo'],
    memelord: ['funny photo of a frog statue wearing sunglasses on a bench'],
    finance: ['city skyline at night with trading screens reflected in glass, photo'],
    programmer: ['dark code editor on a laptop with a coffee mug, desk photo']
  };
  return pick(ideas[c.archetype] || ideas.custom);
}

/** A portrait prompt from the look of a sheet (always a clear adult). */
export function portraitPrompt(c) {
  const l = c.look || {};
  return `portrait photo of a fictional adult ${c.age} year old person, ${l.build || ''} build, ${l.hair || ''}, wearing ${l.clothes || 'casual clothes'}, ${l.style || ''} style, friendly expression, plain soft background, natural light, original character`.replace(/\s+,/g, ',').replace(/\s+/g, ' ');
}

/** A random walk for a chart post (cheap media drawn by the window). */
export function chartData(seed, n = 24) {
  let s = seed >>> 0 || 1;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const out = [];
  let v = 100;
  const drift = r() > 0.5 ? 1 : -1;
  for (let i = 0; i < n; i++) { v = Math.max(5, v + (r() - 0.48) * 8 + drift * 0.6); out.push(Math.round(v * 100) / 100); }
  return out;
}

/**
 * @param {{ chirp: any, image?: any, now?: () => number }} o  image: the engine of src/image (generate -> { promise })
 */
export function createMedia({ chirp, image = null, now = Date.now }) {
  const queue = [];
  let busy = false;
  let dayKey = '';
  let usedToday = 0;
  let lastError = null;
  let lastCode = null;
  let offUntil = 0;
  // a portrait cut short when the app closed is asked again later
  for (const c of chirp.characters.list()) if (c.portraitPending) chirp.characters.update(c.id, { portraitPending: false });

  const available = () => !!image && !chirp.settings.light && typeof image.generate === 'function' && now() >= offUntil;
  function budgetLeft() {
    const k = new Date(now()).toDateString();
    if (k !== dayKey) { dayKey = k; usedToday = 0; }
    return Math.max(0, (chirp.settings.budget?.imagesPerDay ?? 8) - usedToday);
  }

  async function pump() {
    if (busy || !queue.length) return;
    busy = true;
    const job = queue.shift();
    try {
      usedToday++;
      const ask = (refs) => image.generate({ prompt: job.prompt, negative: NEG, aspect: job.aspect || '1:1', count: 1, refs: refs?.length ? refs : undefined, seed: job.seed });
      // the reference picture keeps a face the same; without the editor model it falls back to the plain prompt
      let r;
      try { r = await ask(job.refs); } catch (err) { if (!job.refs?.length) throw err; r = await ask(null); }
      if (r?.refused || r?.blocked) throw new Error('refused');
      const images = r?.images || (r?.promise ? await r.promise : []);
      const img = Array.isArray(images) ? images[0] : null;
      const id = img?.id || img?.imageId || null;
      if (!id) throw new Error('no picture');
      job.done?.(id);
    } catch (err) {
      lastError = String(err?.message || err);
      lastCode = typeof err?.code === 'string' ? err.code : null;
      // no picture engine or model here: stop asking for a while, the posts stay text
      if (['needs_install', 'virtual_gpu', 'unavailable'].includes(err?.code)) { offUntil = now() + 30 * 60e3; job.skip?.(); } else job.fail?.(lastError);
    } finally {
      busy = false;
      setTimeout(pump, 50).unref?.();
    }
  }

  /**
   * Queues a picture for a post; the post shows a placeholder until it is ready.
   * Returns false when pictures are off (light mode, no engine, budget spent).
   */
  function forPost(post, prompt, { aspect = '1:1', refs = [] } = {}) {
    if (!available() || budgetLeft() <= queue.length || queue.length >= 4) return false;
    if (checkContent(prompt, { kind: 'image' }).blocked) return false;
    chirp.patchPost(post.id, { media: { type: 'image', status: 'pending', prompt, aspect } });
    queue.push({
      prompt, aspect, refs, seed: hashOf(post.id) % 2 ** 31,
      done: (id) => chirp.patchPost(post.id, { media: { type: 'image', status: 'ready', imageId: id, prompt, aspect } }),
      fail: () => chirp.patchPost(post.id, { media: { type: 'image', status: 'failed', prompt, aspect } }),
      skip: () => chirp.patchPost(post.id, { media: null, kind: 'text' })
    });
    pump();
    return true;
  }

  /** Queues a portrait (the reference picture of a character), once. */
  function portrait(c) {
    if (!available() || c.avatarImageId || c.portraitPending || budgetLeft() <= queue.length) return false;
    chirp.characters.update(c.id, { portraitPending: true });
    queue.push({
      prompt: portraitPrompt(c), aspect: '1:1', seed: c.look?.seed,
      done: (id) => chirp.characters.update(c.id, { avatarImageId: id, portraitPending: false, look: { ...c.look, ref: id } }),
      fail: () => chirp.characters.update(c.id, { portraitPending: false }),
      skip: () => chirp.characters.update(c.id, { portraitPending: false })
    });
    pump();
    return true;
  }

  return { forPost, portrait, available, budgetLeft, status: () => ({ queued: queue.length, busy, usedToday, available: available(), lastError, lastCode }) };
}
