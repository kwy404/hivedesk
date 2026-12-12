// The Kiwix library catalog (OPDS feed, public, no key) and the metalink of each file (size, SHA-256, mirrors).
//   feed     https://library.kiwix.org/catalog/v2/entries?lang=por&category=wikipedia&q=...&count=...
//   metalink https://download.kiwix.org/zim/<group>/<file>.zim.meta4
// Content licenses: Wikipedia, Wiktionary, Wikibooks and the other Wikimedia projects are CC BY-SA (text);
// Project Gutenberg books are public domain in the USA; Stack Exchange is CC BY-SA. The catalog entry and the ZIM
// metadata (Creator, Publisher, Source) are shown with every article so the attribution travels with it.

export const CATALOG_URL = 'https://library.kiwix.org/catalog/v2/entries';
const MAX_FEED = 24 * 1024 * 1024;
const MAX_META4 = 256 * 1024;

/** The ISO 639-3 code Kiwix uses for an app locale. */
export const KIWIX_LANG = { en: 'eng', pt: 'por', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', ja: 'jpn', ko: 'kor', zh: 'zho', ru: 'rus' };
export const kiwixLang = (locale) => KIWIX_LANG[String(locale || 'en').slice(0, 2).toLowerCase()] || 'eng';

/** The collections offered first, in this order (Kiwix category names). */
export const COLLECTIONS = ['wikipedia', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikisource', 'wikiversity', 'gutenberg', 'stack_exchange', 'ted', 'other'];

/** What each collection is shared under (shown with the articles). */
export const LICENSES = {
  wikipedia: 'CC BY-SA 4.0', wiktionary: 'CC BY-SA 4.0', wikibooks: 'CC BY-SA 4.0', wikiquote: 'CC BY-SA 4.0', wikivoyage: 'CC BY-SA 4.0',
  wikisource: 'CC BY-SA 4.0', wikiversity: 'CC BY-SA 4.0', wikinews: 'CC BY 2.5', gutenberg: 'Public domain (USA)', stack_exchange: 'CC BY-SA'
};

export class KnowledgeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const decode = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml); return m ? decode(m[1].trim()) : ''; };
const attr = (el, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(el); return m ? decode(m[1]) : ''; };

/**
 * Entries of an OPDS acquisition feed.
 * @param {string} xml
 * @returns {{ total: number, entries: Array<{ id, name, title, summary, lang, flavour, category, tags, articles, media, size, meta4, url, issued, author, publisher, license }> }}
 */
export function parseFeed(xml) {
  const s = String(xml || '');
  if (!/<feed[\s>]/.test(s)) throw new KnowledgeError('bad_catalog', 'The Kiwix catalog answered something that is not a feed.');
  const entries = [];
  for (const m of s.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const link = [...e.matchAll(/<link\b[^>]*>/g)].map((x) => x[0]).find((l) => /acquisition\/open-access/.test(l) && /application\/x-zim/.test(l));
    if (!link) continue;
    const meta4 = attr(link, 'href');
    if (!/^https:\/\//.test(meta4)) continue;
    const category = tag(e, 'category') || 'other';
    const author = /<author>[\s\S]*?<name>([\s\S]*?)<\/name>/.exec(e);
    const publisher = /<publisher>[\s\S]*?<name>([\s\S]*?)<\/name>/.exec(e);
    entries.push({
      id: tag(e, 'id').replace(/^urn:uuid:/, ''), name: tag(e, 'name'), title: tag(e, 'title'), summary: tag(e, 'summary'),
      lang: tag(e, 'language'), flavour: tag(e, 'flavour') || '', category, tags: tag(e, 'tags').split(';').filter((x) => x && !x.startsWith('_')),
      articles: Number(tag(e, 'articleCount')) || 0, media: Number(tag(e, 'mediaCount')) || 0,
      size: Number(attr(link, 'length')) || 0, meta4, url: meta4.replace(/\.meta4$/, ''), issued: tag(e, 'dc:issued').slice(0, 10),
      author: author ? decode(author[1].trim()) : '', publisher: publisher ? decode(publisher[1].trim()) : '',
      license: LICENSES[category] || ''
    });
  }
  return { total: Number(tag(s, 'totalResults')) || entries.length, entries };
}

/** Entries of the same book in several sizes (mini, nopic, maxi) as one item with its flavours, smallest first. */
export function groupFlavours(entries) {
  const by = new Map();
  for (const e of entries) {
    const k = `${e.name}|${e.lang}`;
    if (!by.has(k)) by.set(k, { name: e.name, title: e.title, summary: e.summary, lang: e.lang, category: e.category, author: e.author, license: e.license, flavours: [] });
    by.get(k).flavours.push({ id: e.id, flavour: e.flavour || 'maxi', size: e.size, articles: e.articles, issued: e.issued, meta4: e.meta4, url: e.url });
  }
  const out = [...by.values()];
  for (const g of out) g.flavours.sort((a, b) => a.size - b.size);
  return out;
}

/**
 * A metalink file: size, SHA-256 and the mirror addresses.
 * @returns {{ name: string, size: number, sha256: string|null, urls: string[] }}
 */
export function parseMeta4(xml) {
  const s = String(xml || '');
  const file = /<file\s+name="([^"]+)"/.exec(s);
  if (!file) throw new KnowledgeError('bad_meta4', 'The download description of this file could not be read.');
  const sha = /<hash\s+type="sha-256">\s*([0-9a-fA-F]{64})\s*<\/hash>/.exec(s);
  const urls = [...s.matchAll(/<url\b[^>]*>\s*(https:\/\/[^<\s]+)\s*<\/url>/g)].map((m) => decode(m[1])).filter((u) => /\.zim$/.test(u));
  return { name: decode(file[1]), size: Number(tag(s, 'size')) || 0, sha256: sha ? sha[1].toLowerCase() : null, urls };
}

/**
 * The catalog client.
 * @param {{ fetch?: typeof fetch, base?: string, now?: () => number }} [o]
 */
export function createCatalog(o = {}) {
  const doFetch = o.fetch || globalThis.fetch;
  const now = o.now || Date.now;
  const cache = new Map(); // url -> { at, value }

  async function get(url, limit) {
    if (!doFetch) throw new KnowledgeError('offline', 'No network access here.');
    let res;
    try { res = await doFetch(url, { headers: { accept: 'application/atom+xml, application/xml, */*' }, redirect: 'follow', signal: AbortSignal.timeout(45000) }); } catch (err) {
      throw new KnowledgeError('offline', `The Kiwix library could not be reached (${err.message}).`);
    }
    if (!res.ok) throw new KnowledgeError(res.status === 404 ? 'not_found' : 'fetch_failed', `The Kiwix library answered ${res.status}.`);
    const text = await res.text();
    if (text.length > limit) throw new KnowledgeError('too_large', 'The answer is larger than expected.');
    return text;
  }

  return {
    /**
     * @param {{ lang?: string, category?: string, q?: string, count?: number, start?: number, name?: string }} [q]
     */
    async list(q = {}) {
      const p = new URLSearchParams();
      if (q.lang) p.set('lang', String(q.lang).slice(0, 8));
      if (q.category) p.set('category', String(q.category).slice(0, 40));
      if (q.q) p.set('q', String(q.q).slice(0, 120));
      if (q.name) p.set('name', String(q.name).slice(0, 120));
      p.set('count', String(Math.max(1, Math.min(500, Number(q.count) || 60))));
      if (q.start) p.set('start', String(Math.max(0, Number(q.start) || 0)));
      const url = `${o.base || CATALOG_URL}?${p}`;
      const hit = cache.get(url);
      if (hit && now() - hit.at < 3600_000) return hit.value;
      const value = parseFeed(await get(url, MAX_FEED));
      cache.set(url, { at: now(), value });
      if (cache.size > 50) cache.delete(cache.keys().next().value);
      return value;
    },
    /** The metalink of a file (its .meta4 address or the .zim address). */
    async meta4(url) {
      const u = String(url || '');
      if (!/^https:\/\/[^\s]+\.zim(\.meta4)?$/.test(u)) throw new KnowledgeError('bad_request', 'That is not a ZIM download address.');
      return parseMeta4(await get(u.endsWith('.meta4') ? u : `${u}.meta4`, MAX_META4));
    }
  };
}
