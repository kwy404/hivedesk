// The open CSL style repository on this machine: a small bundled set (APA 7, MLA 9, Chicago, Harvard, IEEE,
// Vancouver, ISO 690, ABNT) and every other style (more than 10,000, most of them journal styles) fetched on
// demand and cached under <home>/cite. Styles and locales are CC-BY-SA 3.0 (see ATTRIBUTION.txt); the
// files are stored unchanged, so their own attribution travels with them.
//
// Sources (public, no key):
//   index   https://www.zotero.org/styles-files/styles.json  (title, name, dependent, format, fields)
//   styles  https://raw.githubusercontent.com/citation-style-language/styles/master/[dependent/]<name>.csl
//   locales https://raw.githubusercontent.com/citation-style-language/locales/master/locales-<tag>.xml
//
// Nothing is fetched unless a style or locale outside the bundled set is asked for (or the user searches
// the full list). A cached index is refreshed after INDEX_MAX_AGE; when offline the old one is used.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseStyle } from './engine.js';
import { normalizeLang, PRIMARY_DIALECTS } from './locale.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const INDEX_URL = 'https://www.zotero.org/styles-files/styles.json';
export const STYLES_BASE = 'https://raw.githubusercontent.com/citation-style-language/styles/master/';
export const LOCALES_BASE = 'https://raw.githubusercontent.com/citation-style-language/locales/master/';
export const INDEX_MAX_AGE = 14 * 24 * 3600 * 1000;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_INDEX = 16 * 1024 * 1024;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,120}$/;
const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;

/** The bundled styles: short aliases people type, the repository name, and what the style is for. */
export const BUNDLED = [
  { name: 'apa', aliases: ['apa', 'apa7', 'apa 7'], label: 'APA 7' },
  { name: 'modern-language-association', aliases: ['mla', 'mla9', 'mla 9'], label: 'MLA 9' },
  { name: 'chicago-author-date', aliases: ['chicago', 'chicago-ad'], label: 'Chicago (author-date)' },
  { name: 'chicago-notes-bibliography', aliases: ['chicago-notes', 'turabian'], label: 'Chicago (notes)' },
  { name: 'harvard-cite-them-right', aliases: ['harvard'], label: 'Harvard' },
  { name: 'ieee', aliases: ['ieee'], label: 'IEEE' },
  { name: 'nlm-citation-sequence', aliases: ['vancouver', 'nlm'], label: 'Vancouver' },
  { name: 'iso690-author-date-en', aliases: ['iso690', 'iso 690', 'iso-690'], label: 'ISO 690 (author-date)' },
  { name: 'iso690-numeric-en', aliases: ['iso690-numeric'], label: 'ISO 690 (numeric)' },
  { name: 'associacao-brasileira-de-normas-tecnicas', aliases: ['abnt', 'nbr 6023', 'nbr6023'], label: 'ABNT' }
];
const ALIAS = new Map(BUNDLED.flatMap((b) => [[b.name, b.name], ...b.aliases.map((a) => [a, b.name])]));
export const BUNDLED_LOCALES = ['en-US', 'en-GB', 'pt-BR', 'pt-PT', 'es-ES', 'fr-FR', 'de-DE', 'it-IT', 'ja-JP', 'ko-KR', 'zh-CN', 'ru-RU'];

export class CiteError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.code = code; }
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** "http://www.zotero.org/styles/apa" or "apa" or "APA 7" to the repository name "apa". */
export function styleName(id) {
  const s = String(id || '').trim();
  const fromUrl = /\/styles\/([a-z0-9-]+)\/?$/i.exec(s);
  const n = (fromUrl ? fromUrl[1] : s).toLowerCase().replace(/\.csl$/, '');
  return ALIAS.get(n) || n;
}

/** Compact index rows: [title, titleShort, name, dependent 0|1, format, fields joined by ","]. */
export function compactIndex(list) {
  if (!Array.isArray(list)) throw new CiteError('bad_index', 'the style list is not an array');
  return list.filter((s) => s && NAME_RE.test(s.name || '')).map((s) => [String(s.title || s.name), String(s.titleShort || ''), s.name, s.dependent ? 1 : 0, s.categories?.format || '', (s.categories?.fields || []).join(',')]);
}

const rowObj = (r) => ({ title: r[0], titleShort: r[1] || undefined, name: r[2], dependent: !!r[3], format: r[4], fields: r[5] ? r[5].split(',') : [], bundled: BUNDLED.some((b) => b.name === r[2]) });

/**
 * Scores a row for a query: every word must match; exact and prefix matches of the title and the short
 * title rank first, then word starts, then substrings. 0 means no match.
 */
export function scoreRow(row, words, q) {
  const title = fold(row[0]);
  const short = fold(row[1]);
  const name = row[2];
  let score = 0;
  for (const w of words) {
    if (title.includes(w) || short.includes(w) || name.includes(w)) score += new RegExp(`(?:^|[^a-z0-9])${w.replace(/[^a-z0-9]/g, '')}`).test(title) ? 3 : 1;
    else return 0;
  }
  if (title === q || short === q || name === q) score += 100;
  else if (title.startsWith(q) || short.startsWith(q)) score += 20;
  if (!row[3]) score += 2; // independent styles are the general ones
  if (BUNDLED.some((b) => b.name === name)) score += 5;
  return score;
}

/**
 * A style repository on disk.
 * @param {{ home?: string, fetch?: typeof fetch, now?: () => number, offline?: boolean }} [o]
 *   home: the HiveDesk home (cache in <home>/cite); without it nothing is cached.
 */
export function createRepo(o = {}) {
  const doFetch = o.fetch || globalThis.fetch;
  const now = o.now || Date.now;
  const cacheDir = o.home ? path.join(o.home, 'cite') : null;
  let index = null; // { at, rows }
  let indexLoading = null;

  const cachePath = (...p) => (cacheDir ? path.join(cacheDir, ...p) : null);
  const readCache = (file) => { try { return file ? fs.readFileSync(file, 'utf8') : null; } catch { return null; } };
  const writeCache = (file, text) => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  };

  async function get(url, limit = MAX_FILE) {
    if (o.offline) throw new CiteError('offline', 'offline: this style is not on this computer yet');
    if (!doFetch) throw new CiteError('offline', 'no network access here');
    let res;
    try { res = await doFetch(url, { headers: { accept: 'application/xml, application/json, text/plain' }, signal: AbortSignal.timeout(30000) }); } catch (err) { throw new CiteError('offline', `could not reach the style repository (${err.message})`); }
    if (res.status === 404) throw new CiteError('not_found', `not in the repository: ${url}`);
    if (!res.ok) throw new CiteError('fetch_failed', `the repository answered ${res.status}`);
    const text = await res.text();
    if (text.length > limit) throw new CiteError('too_large', 'the file is larger than expected');
    return text;
  }

  /** The bundled style XML or null. */
  function bundledXml(name) {
    if (!BUNDLED.some((b) => b.name === name)) return null;
    return fs.readFileSync(path.join(HERE, 'styles', `${name}.csl`), 'utf8');
  }

  /** The full index (fetched on first use, cached, refreshed when old; old copy when offline). */
  async function loadIndex({ refresh = false } = {}) {
    if (index && !refresh && now() - index.at < INDEX_MAX_AGE) return index;
    if (indexLoading) return indexLoading;
    indexLoading = (async () => {
      const file = cachePath('index.json');
      const cached = readCache(file);
      let old = null;
      if (cached) { try { old = JSON.parse(cached); } catch { old = null; } }
      if (old && !refresh && now() - old.at < INDEX_MAX_AGE) return (index = old);
      try {
        const rows = compactIndex(JSON.parse(await get(INDEX_URL, MAX_INDEX)));
        index = { at: now(), source: INDEX_URL, rows };
        writeCache(file, JSON.stringify(index));
        return index;
      } catch (err) {
        if (old) return (index = old);
        throw err;
      }
    })().finally(() => { indexLoading = null; });
    return indexLoading;
  }

  /** The bundled styles as index rows (always available, also offline). */
  function bundledRows() {
    return BUNDLED.map((b) => {
      const s = parseStyle(bundledXml(b.name));
      return [s.title, b.label, b.name, 0, s.format, s.fields.join(',')];
    });
  }

  return {
    cacheDir,
    styleName,
    /** True when the full index is on disk or in memory. */
    hasIndex: () => !!index || !!readCache(cachePath('index.json')),
    loadIndex,

    /**
     * Searches styles by name, journal, university or alias. Without the full index (offline, or
     * `local`), only the bundled styles are searched.
     * @param {string} query
     * @param {{ limit?: number, format?: string, field?: string, local?: boolean, dependent?: boolean }} [opt]
     */
    async search(query, opt = {}) {
      const q = fold(query).trim();
      const words = q.split(/[^a-z0-9]+/).filter(Boolean);
      let rows = bundledRows();
      let full = false;
      if (!opt.local) {
        try { rows = (await loadIndex()).rows; full = true; } catch { /* offline: bundled only */ }
      }
      const alias = ALIAS.get(q);
      const out = [];
      for (const r of rows) {
        if (opt.format && r[4] !== opt.format) continue;
        if (opt.field && !r[5].split(',').includes(opt.field)) continue;
        if (opt.dependent === false && r[3]) continue;
        const s = !words.length ? 1 : (alias === r[2] ? 1000 : scoreRow(r, words, q));
        if (s) out.push([s, r]);
      }
      out.sort((a, b) => b[0] - a[0] || a[1][0].localeCompare(b[1][0]));
      return { full, total: full ? rows.length : BUNDLED.length, results: out.slice(0, opt.limit || 30).map(([, r]) => rowObj(r)) };
    },

    /**
     * The XML of a style (bundled, cached or fetched) with its metadata. A dependent style (a journal
     * that uses another style) is returned with its parent resolved: `xml` is the parent, `journal`
     * keeps the journal's own data (title, ISSN, author guidelines link).
     * @param {string} id name, alias or style URL
     * @returns {Promise<{ name: string, xml: string, title: string, format: string, fields: string[], source: string,
     *   license: string, sha256: string, journal?: { name, title, issn, eissn, documentation, parent } }>}
     */
    async style(id) {
      const name = styleName(id);
      if (!NAME_RE.test(name)) throw new CiteError('bad_request', 'not a style name');
      const load = async (n, dependentHint) => {
        const b = bundledXml(n);
        if (b) return { xml: b, source: 'bundled' };
        const file = cachePath('styles', `${n}.csl`);
        const c = readCache(file);
        if (c) return { xml: c, source: 'cache' };
        const urls = dependentHint === true ? [`${STYLES_BASE}dependent/${n}.csl`] : dependentHint === false ? [`${STYLES_BASE}${n}.csl`] : [`${STYLES_BASE}${n}.csl`, `${STYLES_BASE}dependent/${n}.csl`];
        let lastErr;
        for (const u of urls) {
          try {
            const xml = await get(u);
            parseStyle(xml); // refuse anything that is not CSL before it is cached
            writeCache(file, xml);
            return { xml, source: u };
          } catch (err) { lastErr = err; if (err.code !== 'not_found') break; }
        }
        throw lastErr.code === 'not_found' ? new CiteError('not_found', `no style named "${n}" in the CSL repository`) : lastErr;
      };
      const hint = index ? index.rows.find((r) => r[2] === name)?.[3] : undefined;
      const first = await load(name, hint === undefined ? undefined : !!hint);
      const meta = parseStyle(first.xml);
      if (!meta.dependent) return { name, xml: first.xml, title: meta.title, format: meta.format, fields: meta.fields, source: first.source, license: meta.license, sha256: sha256(first.xml) };
      const info = meta.root.children.find((c) => typeof c !== 'string' && c.name === 'info');
      const tag = (t) => (info.children.find((c) => typeof c !== 'string' && c.name === t)?.children || []).join('').trim();
      const doc = info.children.find((c) => typeof c !== 'string' && c.name === 'link' && c.attrs.rel === 'documentation')?.attrs.href || '';
      const parentName = styleName(meta.parent);
      const parent = await load(parentName, false);
      const pm = parseStyle(parent.xml);
      return {
        name: parentName, xml: parent.xml, title: pm.title, format: pm.format || meta.format, fields: meta.fields.length ? meta.fields : pm.fields,
        source: parent.source, license: pm.license, sha256: sha256(parent.xml), defaultLocale: meta.defaultLocale || undefined,
        journal: { name, title: meta.title, titleShort: meta.titleShort || undefined, issn: tag('issn') || undefined, eissn: tag('eissn') || undefined, documentation: doc || undefined, parent: parentName }
      };
    },

    /**
     * Locale files for a language: the bundled ones plus the language's own file fetched and cached when it
     * is not bundled (best effort: the engine falls back to en-US).
     * @param {string} lang
     * @returns {Promise<Record<string, string>>}
     */
    async locales(lang) {
      const out = {};
      for (const tag of BUNDLED_LOCALES) out[tag] = fs.readFileSync(path.join(HERE, 'locales', `locales-${tag}.xml`), 'utf8');
      let tag = normalizeLang(lang || 'en-US');
      if (!tag.includes('-')) tag = PRIMARY_DIALECTS[tag] || tag;
      if (out[tag] || !LOCALE_RE.test(tag)) return out;
      const file = cachePath('locales', `locales-${tag}.xml`);
      let xml = readCache(file);
      if (!xml) {
        try { xml = await get(`${LOCALES_BASE}locales-${tag}.xml`); if (!/<locale[\s>]/.test(xml)) throw new CiteError('bad_locale', 'not a CSL locale'); writeCache(file, xml); } catch { xml = null; }
      }
      if (xml) out[tag] = xml;
      return out;
    },

    /** The cached styles (name and size) and the index age. */
    cached() {
      const dir = cachePath('styles');
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.csl')).map((f) => ({ name: f.slice(0, -4), bytes: fs.statSync(path.join(dir, f)).size })); } catch { /* none */ }
      return { styles: files, indexAt: index?.at || null };
    }
  };
}
