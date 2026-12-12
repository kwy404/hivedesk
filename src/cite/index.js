// Citations for the rest of HiveDesk: pick any CSL style (bundled or from the open repository), format a
// bibliography and in-text citations from CSL-JSON items or from the study reference records
// (src/study/refs.js), in HTML, plain text, Markdown or RTF.
//
//   const cite = createCite({ home });
//   await cite.format({ style: 'apa', lang: 'pt-BR', records, cites: [[{ id: 'silva2020', locator: '12' }]] })
//   -> { style: { name, title, format, journal? }, citations: string[], bibliography: string,
//        entries: [{ id, content, text }] }
import { createEngine } from './engine.js';
import { normalizeItem, fromStudyRecord } from './data.js';
import { createRepo, CiteError, BUNDLED } from './repo.js';

export { CiteError, BUNDLED };
export { createRepo } from './repo.js';
export { createEngine, parseStyle } from './engine.js';
export { fromStudyRecord, toStudyRecord, normalizeItem } from './data.js';

const MAX_ITEMS = 2000;
const FORMATS = new Set(['html', 'text', 'markdown', 'rtf']);

/**
 * @param {{ home?: string, fetch?: typeof fetch, offline?: boolean, repo?: ReturnType<typeof createRepo> }} [o]
 */
export function createCite(o = {}) {
  const repo = o.repo || createRepo(o);
  const engines = new Map(); // `${name}|${lang}` -> engine (styles are immutable once loaded)

  async function engineFor(styleId, lang) {
    const st = await repo.style(styleId);
    const wanted = lang || st.defaultLocale || '';
    const key = `${st.name}|${wanted}|${st.sha256}`;
    if (!engines.has(key)) {
      const locales = await repo.locales(wanted || 'en-US');
      if (engines.size > 24) engines.delete(engines.keys().next().value);
      engines.set(key, createEngine({ style: st.xml, locales, lang: wanted || undefined, forceLang: !!lang, format: 'html' }));
    }
    return { st, engine: engines.get(key) };
  }

  return {
    repo,
    search: (q, opt) => repo.search(q, opt),

    /**
     * Formats citations and a bibliography.
     * @param {{ style: string, lang?: string, format?: 'html'|'text'|'markdown'|'rtf', items?: object[], records?: object[],
     *   cites?: Array<Array<{ id: string, locator?: string, label?: string, prefix?: string, suffix?: string }>>,
     *   bibliography?: boolean }} req
     *   items: CSL-JSON; records: study reference records (converted). lang: the language of the output
     *   (terms, dates); without it the style's own default language is used.
     */
    async format(req = {}) {
      if (!req.style) throw new CiteError('bad_request', 'choose a citation style');
      const format = FORMATS.has(req.format) ? req.format : 'html';
      const raw = Array.isArray(req.items) ? req.items : Array.isArray(req.records) ? req.records.map(fromStudyRecord) : [];
      if (raw.length > MAX_ITEMS) throw new CiteError('too_large', `at most ${MAX_ITEMS} references at once`);
      const items = raw.map((it, i) => normalizeItem(it, i));
      const ids = new Set(items.map((x) => x.id));
      const clusters = (Array.isArray(req.cites) ? req.cites : []).map((c) => ({ cites: (Array.isArray(c) ? c : [c]).filter((x) => x && ids.has(String(x.id))).map((x) => ({ ...x, id: String(x.id) })) })).filter((c) => c.cites.length);
      const { st, engine } = await engineFor(req.style, req.lang);
      const r = engine.process({ items, clusters, bibliography: req.bibliography === false ? false : 'all', format });
      let body = r.bibliography?.body || '';
      let entries = r.bibliography?.entries || [];
      if (st.name === 'associacao-brasileira-de-normas-tecnicas' || /(^|-)abnt(-|$)/.test(st.journal?.name || st.name)) {
        // NBR 6023: every reference ends with a period and page ranges use a hyphen
        entries = entries.map((e) => {
          const content = abntEntry(e.content);
          body = body.split(e.content).join(content);
          return { ...e, content };
        });
      }
      return {
        style: { name: st.name, title: st.title, format: st.format, license: st.license, journal: st.journal },
        lang: engine.lang,
        citations: r.citations,
        bibliography: body,
        entries
      };
    }
  };
}

/** @param {string} s one formatted ABNT reference (text, markdown or html) */
export function abntEntry(s) {
  const out = String(s).replace(/\u2013/g, '-');
  const m = /^([\s\S]*?)((?:\s|<\/[a-z]+>)*)$/i.exec(out);
  return /[.?!]$/.test(m[1]) || !m[1] ? out : `${m[1]}.${m[2]}`;
}

/**
 * The bridge src/study/refs.js uses when it is present: formats study records with any CSL style.
 * @param {ReturnType<typeof createCite>} cite
 * @param {object[]} records
 * @param {{ style: string, lang?: string, format?: string }} o
 * @returns {Promise<string[]>} one formatted reference per entry, in the style's order
 */
export async function formatRecords(cite, records, o) {
  const r = await cite.format({ ...o, records, format: o.format || 'markdown' });
  return r.entries.map((e) => e.content);
}
