// The bridge between the citation service (src/cite) and the study toolkit (src/study): reference records of a
// project formatted in any CSL style (bundled or fetched from the open CSL repository), one in-text citation per
// reference, and the [@key] / [@key, p. 12] / [@a; @b] marks of a draft replaced in the order they appear (note
// styles count positions, numeric styles number in citation order).
import { BUNDLED, styleName } from './repo.js';
import { abntEntry } from './index.js';

/** Credit shown wherever CSL styles are used (CC BY-SA 3.0 asks for it). */
export const CSL_ATTRIBUTION = Object.freeze({
  text: 'Citation styles from the Citation Style Language project (citationstyles.org), CC BY-SA 3.0.',
  styles: 'https://github.com/citation-style-language/styles',
  locales: 'https://github.com/citation-style-language/locales',
  license: 'https://creativecommons.org/licenses/by-sa/3.0/'
});

/** The styles offered first in the picker: short label, repository name. */
export const STYLE_PICKS = BUNDLED.map((b) => ({ id: b.name, label: b.label, short: b.aliases[0] }));

/** The study refs.js style ("abnt", "apa", "mla") of a CSL name, or null for every other style. */
export function legacyStyle(style) {
  const n = styleName(style);
  return n === 'associacao-brasileira-de-normas-tecnicas' ? 'abnt' : n === 'apa' ? 'apa' : n === 'modern-language-association' ? 'mla' : null;
}

const CITE_RE = /\[((?:\s*@[\w:.-]+(?:\s*,\s*[^;\]]+)?\s*;?)+)\]/g;
const keyOf = (r) => String(r.key || r.id || '');

/**
 * One formatted reference and one in-text citation per record.
 * @param {ReturnType<import('./index.js').createCite>} cite
 * @param {object[]} records study reference records (src/study/refs.js)
 * @param {{ style: string, lang?: string, format?: 'markdown'|'text'|'html' }} o
 * @returns {Promise<{ style: object, lang: string, entries: Array<{ key: string, text: string }>, cites: Record<string, string>, narrative: Record<string, string> }>}
 */
export async function styledRefs(cite, records, o) {
  const list = (records || []).filter((r) => keyOf(r));
  const format = o.format || 'markdown';
  const base = { style: o.style, lang: o.lang, format, records: list };
  const r = await cite.format({ ...base, cites: list.map((x) => [{ id: keyOf(x) }]) });
  // a second pass with "author only" citations would need suppress-author support per style; the narrative form
  // is built from the parenthetical one where it has the usual "(Name, year)" shape
  const cites = {};
  const narrative = {};
  list.forEach((x, i) => {
    const c = r.citations[i] || '';
    cites[keyOf(x)] = c;
    const m = /^\((.+?),\s*([^,()]+)\)$/.exec(c);
    narrative[keyOf(x)] = m ? `${m[1]} (${m[2]})` : c;
  });
  return { style: r.style, lang: r.lang, entries: r.entries.map((e) => ({ key: String(e.id), text: e.content })), cites, narrative };
}

/**
 * Replaces the [@key] marks of several Markdown texts with citations of a CSL style, in reading order, and
 * returns the reference list for the end of the document.
 * @param {ReturnType<import('./index.js').createCite>} cite
 * @param {string[]} texts
 * @param {object[]} records
 * @param {{ style: string, lang?: string }} o
 * @returns {Promise<{ texts: string[], referenceLines: string[], used: string[], missing: string[], notes: string[] }>}
 */
export async function citeTexts(cite, texts, records, o) {
  const byKey = new Map((records || []).map((r) => [keyOf(r), r]));
  const clusters = [];
  const used = new Set();
  const missing = new Set();
  const marks = texts.map((t) => {
    const out = [];
    String(t ?? '').replace(CITE_RE, (all, inner, at) => {
      const items = inner.split(';').map((s) => s.trim()).filter(Boolean).map((s) => /^@([\w:.-]+?)(?:\s*,\s*(.+))?$/.exec(s));
      if (items.some((m) => !m || !byKey.has(m[1]))) { for (const m of items) if (m && !byKey.has(m[1])) missing.add(m[1]); return all; }
      const cl = items.map((m) => {
        used.add(m[1]);
        const loc = m[2] ? parseLocator(m[2]) : null;
        return { id: m[1], ...(loc || {}) };
      });
      out.push({ at, len: all.length, n: clusters.length });
      clusters.push(cl);
      return all;
    });
    return out;
  });
  const list = [...byKey.values()];
  const r = await cite.format({ style: o.style, lang: o.lang, format: 'markdown', records: list, cites: clusters });
  const note = r.style.format === 'note';
  const notes = [];
  const outTexts = texts.map((t, i) => {
    let s = String(t ?? '');
    for (const m of [...marks[i]].reverse()) {
      const c = r.citations[m.n] || '';
      let rep = c;
      if (note) { notes.push(c); rep = `[^${notes.length}]`; }
      s = s.slice(0, m.at) + rep + s.slice(m.at + m.len);
    }
    return s;
  });
  // notes were pushed in reverse inside each text: number them again in reading order
  if (note) {
    let n = 0;
    const ordered = [];
    for (let i = 0; i < outTexts.length; i++) {
      outTexts[i] = outTexts[i].replace(/\[\^(\d+)\]/g, (all, k) => { ordered.push(notes[Number(k) - 1]); return `[^${++n}]`; });
    }
    notes.splice(0, notes.length, ...ordered);
  }
  const abnt = r.style.name === 'associacao-brasileira-de-normas-tecnicas' || /(^|-)abnt(-|$)/.test(r.style.journal?.name || r.style.name);
  return { texts: outTexts, referenceLines: r.entries.map((e) => (abnt ? abntEntry(e.content) : e.content)), used: [...used], missing: [...missing], notes };
}

/** "p. 12", "pp. 3-5", "cap. 2", "12" to a CSL locator. */
export function parseLocator(s) {
  const t = String(s).trim();
  const m = /^(p{1,2}\.?|pages?|paginas?|p[aá]g\.?|cap\.?|chap\.?|chapter|cap[ií]tulo|vol\.?|v\.|section|se[cç][aã]o|§)\s*(.+)$/i.exec(t);
  if (!m) return { locator: t, label: 'page' };
  const w = m[1].toLowerCase();
  const label = /^(cap|chap)/.test(w) ? 'chapter' : /^(vol|v\.)/.test(w) ? 'volume' : /^(section|se|§)/.test(w) ? 'section' : 'page';
  return { locator: m[2].trim(), label };
}
