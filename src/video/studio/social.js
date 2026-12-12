// Post text per network: a title, the caption and hashtags, written by the chat model from what the video
// says (titles, captions, transcript) in the person's language, kept inside each network's limits. Without a
// model, rules make a plain version from the same words. Pure apart from the model call.

export const NETWORK_RULES = {
  instagram: { title: 0, caption: 2200, tags: [3, 8] },
  tiktok: { title: 0, caption: 2200, tags: [3, 6] },
  youtube: { title: 100, caption: 5000, tags: [3, 8] },
  x: { title: 0, caption: 280, tags: [1, 2] },
  linkedin: { title: 0, caption: 3000, tags: [3, 5] },
  facebook: { title: 0, caption: 2000, tags: [2, 5] },
  whatsapp: { title: 0, caption: 700, tags: [0, 0] },
  pinterest: { title: 100, caption: 500, tags: [2, 5] },
  kwai: { title: 0, caption: 300, tags: [3, 6] }
};

const STOP = new Set(('a o os as um uma uns umas de do da dos das e em no na nos nas por para pra com sem que se ao aos como mais muito muita mas ou eu voce ele ela nos eles elas isso este esta esse essa aqui ali la ja nao sim tem ter foi era sao ser estar esta estao vai vou '
  + 'the a an and or of to in on at for with without is are was were be been this that these those it its you your we our they their i my me he she his her as by from about into over not no yes so very just can will do does did have has had '
  + 'el la los las un una y en con por para que es son del al lo le se su sus como pero mas muy').split(' '));

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Hashtags from words that matter (longest and most repeated first), CamelCase without accents. */
export function hashtagsFrom(text, n = 5, extra = []) {
  const counts = new Map();
  for (const raw of String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const w = norm(raw);
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const words = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).map(([w]) => w);
  const tags = [...extra, ...words].map((w) => `#${norm(w).replace(/[^a-zA-Z0-9]/g, '').replace(/^./, (c) => c.toUpperCase())}`).filter((t) => t.length > 2);
  return [...new Set(tags)].slice(0, n);
}

/** A plain post per network without a model. */
export function rulePosts(networks, { title, text }) {
  const base = String(title || '').trim() || String(text || '').split(/[.!?\n]/)[0].trim().slice(0, 80);
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  const out = {};
  for (const n of networks) {
    const r = NETWORK_RULES[n] || NETWORK_RULES.instagram;
    const tags = r.tags[1] ? hashtagsFrom(`${base} ${body}`, r.tags[1], n === 'youtube' ? [] : []) : [];
    let caption = body ? `${base}${base && body ? '\n\n' : ''}${body}` : base;
    const room = r.caption - (tags.join(' ').length + 2);
    if (caption.length > room) caption = `${caption.slice(0, Math.max(0, room - 3)).trim()}...`;
    out[n] = { title: r.title ? base.slice(0, r.title) : '', caption, hashtags: tags };
  }
  return out;
}

/** The model's answer kept inside each network's limits. */
export function fitPosts(networks, json) {
  const out = {};
  for (const n of networks) {
    const r = NETWORK_RULES[n] || NETWORK_RULES.instagram;
    const p = json?.[n] || json?.posts?.[n] || {};
    let tags = (Array.isArray(p.hashtags) ? p.hashtags : String(p.hashtags || '').split(/[\s,]+/))
      .map((t) => `#${String(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`).filter((t) => t.length > 1);
    tags = [...new Set(tags)].slice(0, r.tags[1]);
    let caption = String(p.caption || '').trim();
    const room = r.caption - (tags.join(' ').length + 2);
    if (caption.length > room) caption = `${caption.slice(0, Math.max(0, room - 3)).trim()}...`;
    out[n] = { title: r.title ? String(p.title || '').trim().slice(0, r.title) : '', caption, hashtags: tags };
  }
  return out;
}

const SYSTEM = `You write social media posts for a short video. For each network asked, write:
"title" (only for youtube and pinterest, at most 90 characters, no clickbait in caps), "caption" (in the language of the video text, natural and specific, the network's tone: short and punchy for tiktok, kwai and x, professional for linkedin, searchable for youtube and pinterest), and "hashtags" (an array of words without #, relevant and specific, as many as the network suits: x 1 or 2, instagram 3 to 8, tiktok 3 to 6, linkedin 3 to 5, whatsapp none).
Do not invent facts that are not in the video text. Do not add comments. Answer with JSON only: an object with one key per network.`;

/**
 * @param {{ networks: string[], title?: string, text: string, lang?: string, turn?: Function, signal?: AbortSignal }} o
 * @returns {Promise<{ posts: object, source: 'model' | 'rules' }>}
 */
export async function writePosts(o) {
  const networks = (o.networks || []).filter((n) => NETWORK_RULES[n]);
  if (!networks.length) networks.push('instagram');
  if (o.turn) {
    try {
      const r = await o.turn({
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `Networks: ${networks.join(', ')}\nLanguage: ${o.lang || 'same as the text'}\nVideo title: ${o.title || ''}\nVideo text (titles, captions, what is said):\n${String(o.text || '').slice(0, 4000)}` }],
        options: { temperature: 0.6, maxTokens: 1200, json: true }, signal: o.signal
      });
      const t = String(r?.text || '');
      const json = r?.json || (() => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return a >= 0 && b > a ? JSON.parse(t.slice(a, b + 1)) : null; } catch { return null; } })();
      if (json) {
        const posts = fitPosts(networks, json);
        if (networks.some((n) => posts[n].caption)) return { posts, source: 'model' };
      }
    } catch { /* no model or a bad answer: the rules below */ }
  }
  return { posts: rulePosts(networks, o), source: 'rules' };
}
