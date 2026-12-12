// Fotos: the visual side of Chirp. Grid profiles of photos and short videos, stories that vanish after 24 hours,
// reels, filters, likes and comments, and influencer characters with sponsored posts for fictional brands.
// Pictures come from the core's image engine (throttled there); user uploads are kept by media.js.
import { ME, newId, cleanText, fail, sheetOf, castOf, feel, bump, trait, speak, post, chance, pick, stateBox, imagePrompt, picture, postWithPicture, DAY } from './util.js';

export const FILTERS = ['none', 'warm', 'cool', 'mono', 'fade', 'vivid', 'noir'];
const BRANDS = ['Lumora', 'Velti', 'Brisa Fit', 'Kaffo', 'Norte Gear', 'Solenne', 'Pipa Snacks', 'Arvo Skin'];
const SCENES = ['a cafe table with coffee and a book', 'a city street at golden hour', 'a home desk setup', 'a plate of food they cooked', 'a gym mirror selfie', 'a concert crowd', 'a park with trees', 'a rainy window', 'a beach at sunset', 'a messy studio'];

/** @param {object} ctx { chirp, live, now, r, media } */
export function createPhotos(ctx) {
  const { chirp, live } = ctx;
  const box = stateBox(chirp, 'social.photos', () => ({ stories: [], influencers: null }));
  const S = () => box.get() || { stories: [] };

  function influencers() {
    const st = S();
    if (!st.influencers) {
      st.influencers = castOf(chirp).filter((c) => trait(c, 'e') >= 0.7 || /influenc|fitness|coach|chef|model|designer/i.test(`${c.archetype || ''} ${c.job || ''}`)).map((c) => c.id).slice(0, 4);
    }
    return st.influencers;
  }
  const isInfluencer = (id) => influencers().includes(id);
  async function feedOf(limit = 100, q = {}) {
    try { const f = await chirp.feed?.({ tab: 'fotos', limit, ...q }); return Array.isArray(f) ? f : f?.items || f?.posts || []; } catch { return []; }
  }

  async function characterPhoto(id, { story = false, sponsored = false, reel = false } = {}) {
    const c = sheetOf(chirp, id);
    if (!c) return null;
    const scene = pick(SCENES, ctx.r);
    const brand = sponsored ? pick(BRANDS, ctx.r) : null;
    const prompt = imagePrompt(c, sponsored ? `a lifestyle product photo with a ${brand} product (fictional brand, no logo text), ${scene}` : scene);
    const filter = pick(FILTERS, ctx.r);
    const caption = await speak(chirp, { characterId: id, kind: sponsored ? 'photos.sponsored' : story ? 'photos.story' : 'photos.caption', context: sponsored ? `Write an influencer caption for a sponsored post for ${brand} (a fictional brand). Mark it as an ad with #ad.` : `Write a short caption for your photo of ${scene}.`, maxTokens: 60 });
    if (story) {
      // a story waits for its picture (stories are pictures); without one it is a text story
      const media = await picture(chirp, { characterId: id, prompt });
      if (!media && !caption) return null;
      return this.addStory(id, { media, text: caption || '', filter });
    }
    if (!caption) return null;
    return postWithPicture(chirp, { authorId: id, text: caption, kind: reel ? 'reel' : 'photo', tab: 'fotos', meta: { filter, sponsored: !!sponsored, brand, scene } }, prompt, id);
  }

  return {
    box,
    async load() { await box.load(); },
    influencers, isInfluencer, FILTERS,
    /** The grid of a profile: their photos and reels, newest first, with counts. */
    async grid(id) {
      const c = sheetOf(chirp, id);
      if (!c) throw fail('not_found', 'No such profile.');
      const posts = (await feedOf(100, { authorId: id })).filter((p) => p.authorId === id && ['photo', 'reel', 'image', 'video'].includes(p.kind));
      return { id, name: c.name, handle: c.handle, avatar: c.avatar || null, influencer: isInfluencer(id), posts, stories: this.stories().filter((s) => s.authorId === id) };
    },
    async feed() { return (await feedOf(80)).filter((p) => ['photo', 'reel', 'image', 'video'].includes(p.kind)); },
    /** Live stories (24 hours), grouped by author, unseen first. */
    stories() {
      const now = ctx.now();
      const st = S();
      const before = st.stories.length;
      st.stories = st.stories.filter((s) => s.expiresAt > now);
      if (st.stories.length !== before) box.save();
      return st.stories.map((s) => ({ ...s, seen: s.views.includes(ME), name: sheetOf(chirp, s.authorId)?.name || s.authorId })).sort((a, b) => Number(a.seen) - Number(b.seen) || b.at - a.at);
    },
    async addStory(authorId, { media = null, text = '', filter = 'none' } = {}) {
      if (!media && !cleanText(text)) throw fail('bad_request', 'A story needs a picture or text.');
      const s = { id: newId('st'), authorId, media, text: cleanText(text, 300), filter: FILTERS.includes(filter) ? filter : 'none', at: ctx.now(), expiresAt: ctx.now() + DAY, views: [] };
      S().stories.unshift(s);
      S().stories.splice(200);
      await box.save();
      live('chirp.story', { story: s });
      return s;
    },
    async viewStory(id, who = ME) {
      const s = S().stories.find((x) => x.id === id);
      if (!s) throw fail('not_found', 'This story is gone.');
      if (!s.views.includes(who)) { s.views.push(who); await box.save(); }
      return s;
    },
    /** The user posts a photo (or a reel) with a filter. */
    async postMine({ media, caption = '', filter = 'none', reel = false } = {}) {
      if (!media) throw fail('bad_request', 'Pick a picture.');
      const p = await post(chirp, { authorId: ME, text: cleanText(caption, 2200), kind: reel ? 'reel' : 'photo', media, tab: 'fotos', meta: { filter: FILTERS.includes(filter) ? filter : 'none' } });
      if (!p) throw fail('unavailable', 'Chirp is not running.');
      ctx.later(() => this.reactToMine(p));
      return p;
    },
    /** Characters like and comment on the user's photo, honestly. */
    async reactToMine(p) {
      const cast = castOf(chirp).sort(() => ctx.r() - 0.5).slice(0, 5);
      for (const c of cast) {
        const f = feel(chirp, c.id, ME);
        if (f.affection >= 40 || chance(0.3, ctx.r)) { try { await chirp.react?.(p.id, c.id, 'like'); } catch { /* ignore */ } }
        if (chance(0.35, ctx.r)) {
          const t = await speak(chirp, { characterId: c.id, kind: 'photos.comment', context: `The user posted a photo with the caption "${p.text || ''}". Comment on it honestly in your style (compliment, joke or roast).`, maxTokens: 50 });
          if (t) await post(chirp, { authorId: c.id, text: t, kind: 'text', tab: 'fotos', replyTo: p.id });
        }
      }
    },
    async like(postId, who = ME) { try { return await chirp.react?.(postId, who, 'like'); } catch (err) { throw fail('bad_request', err?.message || 'like'); } },
    async comment(postId, text) {
      const t = cleanText(text, 1000);
      if (!t) throw fail('bad_request', 'Empty comment.');
      return post(chirp, { authorId: ME, text: t, kind: 'text', tab: 'fotos', replyTo: postId });
    },
    characterPhoto,
    /** One step: someone posts a photo, a story, a reel, or a sponsored post. */
    async tick() {
      if (!chance(ctx.rates.photoBeat, ctx.r)) return null;
      const cast = castOf(chirp);
      if (!cast.length) return null;
      const roll = ctx.r();
      const infl = influencers();
      if (roll < 0.2 && infl.length) return characterPhoto.call(this, pick(infl, ctx.r), { sponsored: true });
      const who = pick(cast, ctx.r);
      if (roll < 0.55) return characterPhoto.call(this, who.id, { story: true });
      return characterPhoto.call(this, who.id, { reel: roll > 0.9 });
    },
    /** A picture of a character for other modules (the aunt's good morning card in the family group). */
    async photoOf(id, scene) { return picture(chirp, { characterId: id, prompt: imagePrompt(sheetOf(chirp, id), scene) }); },
    bumpFollow(id) { bump(chirp, id, ME, { affection: 2 }, 'viewed'); },
  };
}
