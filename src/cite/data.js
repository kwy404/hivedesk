// Item data for the citation engine: CSL-JSON (the format Zotero, Mendeley, Pandoc and citeproc-js use)
// with tolerant input (dates as "2020-05-01" or numbers, names as "Family, Given" strings), particles split
// out of names, and conversion from and to the reference records of src/study/refs.js. Isomorphic.

/** CSL 1.0.2 item types. */
export const CSL_TYPES = ['article', 'article-journal', 'article-magazine', 'article-newspaper', 'bill', 'book', 'broadcast', 'chapter', 'classic', 'collection', 'dataset', 'document', 'entry', 'entry-dictionary', 'entry-encyclopedia', 'event', 'figure', 'graphic', 'hearing', 'interview', 'legal_case', 'legislation', 'manuscript', 'map', 'motion_picture', 'musical_score', 'pamphlet', 'paper-conference', 'patent', 'performance', 'periodical', 'personal_communication', 'post', 'post-weblog', 'regulation', 'report', 'review', 'review-book', 'software', 'song', 'speech', 'standard', 'thesis', 'treaty', 'webpage'];

/** CSL name variables. */
export const NAME_VARS = ['author', 'chair', 'collection-editor', 'compiler', 'composer', 'container-author', 'contributor', 'curator', 'director', 'editor', 'editorial-director', 'editor-translator', 'executive-producer', 'guest', 'host', 'illustrator', 'interviewer', 'narrator', 'organizer', 'original-author', 'performer', 'producer', 'recipient', 'reviewed-author', 'script-writer', 'series-creator', 'translator'];

/** CSL date variables. */
export const DATE_VARS = ['accessed', 'available-date', 'event-date', 'issued', 'original-date', 'submitted'];

/** CSL number variables. */
export const NUMBER_VARS = ['chapter-number', 'citation-number', 'collection-number', 'edition', 'first-reference-note-number', 'issue', 'locator', 'number', 'number-of-pages', 'number-of-volumes', 'page', 'page-first', 'part-number', 'printing-number', 'section', 'supplement-number', 'version', 'volume'];

const PARTICLE_WORD = /^(?:[a-zà-ÿ']+|d'|l')$/;

/**
 * A CSL name object from a string or an object, with particles split out of the family and given names
 * ("van Gogh" -> non-dropping-particle "van"; "Ludwig van" -> dropping-particle "van").
 * @param {string|object} n
 */
export function normalizeName(n) {
  if (!n) return null;
  if (typeof n === 'string') {
    const s = n.trim();
    if (!s) return null;
    if (/^\{.*\}$/.test(s)) return { literal: s.slice(1, -1).trim() };
    if (s.includes(',')) {
      const [family, ...rest] = s.split(',');
      const given = rest.join(',').trim();
      return normalizeName({ family: family.trim(), given });
    }
    const parts = s.split(/\s+/);
    if (parts.length === 1) return { family: parts[0] };
    let i = parts.length - 1;
    while (i > 1 && PARTICLE_WORD.test(parts[i - 1])) i--;
    return normalizeName({ family: parts.slice(i).join(' '), given: parts.slice(0, i).join(' ') });
  }
  if (n.literal) return { literal: String(n.literal) };
  const out = {};
  for (const k of ['family', 'given', 'dropping-particle', 'non-dropping-particle', 'suffix']) if (n[k] != null && String(n[k]).trim()) out[k] = String(n[k]).trim();
  if (n['comma-suffix']) out['comma-suffix'] = true;
  if (n['static-ordering']) out['static-ordering'] = true;
  if (n['parse-names'] === false || n['parse-names'] === 'false') return out;
  if (out.family && !out['non-dropping-particle']) {
    const words = out.family.split(/\s+/);
    let k = 0;
    while (k < words.length - 1 && PARTICLE_WORD.test(words[k])) k++;
    if (k > 0) { out['non-dropping-particle'] = words.slice(0, k).join(' '); out.family = words.slice(k).join(' '); }
    else {
      // d'Alembert, l'Hospital
      const m = /^([dl]')(\p{Lu}.*)$/u.exec(out.family);
      if (m) { out['non-dropping-particle'] = m[1]; out.family = m[2]; }
    }
  }
  if (out.given && !out['dropping-particle']) {
    const words = out.given.split(/\s+/);
    let k = words.length;
    while (k > 1 && PARTICLE_WORD.test(words[k - 1])) k--;
    if (k < words.length) { out['dropping-particle'] = words.slice(k).join(' '); out.given = words.slice(0, k).join(' '); }
  }
  if (out.given && /,\s*(Jr\.?|Sr\.?|I{2,3}|IV)$/.test(out.given) && !out.suffix) {
    const m = /,\s*(Jr\.?|Sr\.?|I{2,3}|IV)$/.exec(out.given);
    out.suffix = m[1];
    out.given = out.given.slice(0, m.index).trim();
  }
  return out;
}

/** A list of CSL names from an array, a single name or a "A; B" / "A and B" string. */
export function normalizeNames(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map(normalizeName).filter(Boolean);
  if (typeof v === 'object') return [normalizeName(v)].filter(Boolean);
  return String(v).split(/\s*;\s*|\s+and\s+/).map(normalizeName).filter(Boolean);
}

/**
 * A CSL date object from "2020", "2020-05", "2020-05-01", "2020/2021", a number, a Date, an EDTF like
 * "2020~" (circa) or a CSL date object.
 * @returns {{ 'date-parts'?: number[][], literal?: string, season?: string|number, circa?: boolean } | null}
 */
export function normalizeDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return { 'date-parts': [[v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()]] };
  if (typeof v === 'number') return { 'date-parts': [[Math.trunc(v)]] };
  if (typeof v === 'object') {
    const out = {};
    if (Array.isArray(v['date-parts'])) {
      const dp = v['date-parts'].map((p) => (Array.isArray(p) ? p : [p]).map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x)).slice(0, 3)).filter((p) => p.length);
      if (dp.length) out['date-parts'] = dp.slice(0, 2);
    } else if (v.year) {
      out['date-parts'] = [[+v.year, ...(v.month ? [+v.month] : []), ...(v.month && v.day ? [+v.day] : [])]];
    }
    if (!out['date-parts'] && v.raw) return { ...normalizeDate(String(v.raw)), ...(v.circa ? { circa: true } : {}) };
    if (v.literal && !out['date-parts']) out.literal = String(v.literal);
    if (v.season != null && v.season !== '') out.season = v.season;
    if (v.circa) out.circa = true;
    return Object.keys(out).length ? out : null;
  }
  const s = String(v).trim();
  const circa = /[~?]$|^(c\.|ca\.|circa)\s*/i.test(s);
  const core = s.replace(/[~?]$/, '').replace(/^(c\.|ca\.|circa)\s*/i, '');
  const one = (x) => {
    const m = /^(-?\d{1,4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?(?:T.*)?$/.exec(x.trim());
    if (!m) return null;
    return [+m[1], ...(m[2] ? [+m[2]] : []), ...(m[3] ? [+m[3]] : [])];
  };
  const dmy = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(core);
  if (dmy) return { 'date-parts': [[+dmy[3], +dmy[2], +dmy[1]]], ...(circa ? { circa: true } : {}) };
  const range = core.split(/\s*\/\s*(?=-?\d{4})|\s+[\u2013-]\s+/);
  const parts = range.map(one);
  if (parts.length && parts.every(Boolean)) return { 'date-parts': parts.slice(0, 2), ...(circa ? { circa: true } : {}) };
  const year = /\b(\d{4})\b/.exec(core);
  if (year && core.length <= 12) return { 'date-parts': [[+year[1]]], ...(circa ? { circa: true } : {}) };
  return { literal: s };
}

/**
 * A normalized CSL-JSON item: id and type present, names and dates in CSL shape, numbers as strings.
 * Unknown fields are kept.
 * @param {object} raw
 * @param {number} [index]
 */
export function normalizeItem(raw = {}, index = 0) {
  const it = { ...raw };
  it.id = raw.id != null && raw.id !== '' ? String(raw.id) : `item-${index + 1}`;
  it.type = CSL_TYPES.includes(raw.type) ? raw.type : TYPE_ALIASES[raw.type] || 'document';
  for (const v of NAME_VARS) {
    if (raw[v] == null) continue;
    const list = normalizeNames(raw[v]);
    if (list.length) it[v] = list; else delete it[v];
  }
  for (const v of DATE_VARS) {
    if (raw[v] == null) continue;
    const d = normalizeDate(raw[v]);
    if (d) it[v] = d; else delete it[v];
  }
  for (const [k, val] of Object.entries(it)) {
    if (typeof val === 'number' && !DATE_VARS.includes(k)) it[k] = String(val);
    if (typeof val === 'string' && !val.trim()) delete it[k];
  }
  if (it.DOI) it.DOI = String(it.DOI).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  if (!it['container-title-short'] && raw.journalAbbreviation) it['container-title-short'] = raw.journalAbbreviation;
  if (!it['title-short'] && raw.shortTitle) it['title-short'] = raw.shortTitle;
  return it;
}

const TYPE_ALIASES = {
  journalArticle: 'article-journal', bookSection: 'chapter', conferencePaper: 'paper-conference', webpage: 'webpage',
  article: 'article-journal', 'article-journal': 'article-journal', conference: 'paper-conference', web: 'webpage',
  misc: 'document', law: 'legislation', inproceedings: 'paper-conference', phdthesis: 'thesis', mastersthesis: 'thesis',
  techreport: 'report', incollection: 'chapter', inbook: 'chapter', online: 'webpage', proceedings: 'book'
};

/* ---------- src/study/refs.js records ---------- */

const REF_TO_CSL = { book: 'book', article: 'article-journal', chapter: 'chapter', thesis: 'thesis', conference: 'paper-conference', report: 'report', web: 'webpage', law: 'legislation', misc: 'document' };
const CSL_TO_REF = { book: 'book', 'article-journal': 'article', 'article-magazine': 'article', 'article-newspaper': 'article', article: 'article', chapter: 'chapter', thesis: 'thesis', 'paper-conference': 'conference', report: 'report', webpage: 'web', 'post-weblog': 'web', post: 'web', legislation: 'law', bill: 'law', regulation: 'law' };
const DEGREE_GENRE = { mestrado: 'Dissertação (Mestrado)', doutorado: 'Tese (Doutorado)', graduacao: 'Trabalho de Conclusão de Curso (Graduação)', especializacao: 'Monografia (Especialização)' };

/**
 * A CSL-JSON item from a src/study/refs.js record.
 * @param {object} r
 */
export function fromStudyRecord(r = {}) {
  const name = (a) => (typeof a === 'string'
    ? (a.includes(',') ? { family: a.split(',')[0].trim(), given: a.split(',').slice(1).join(',').trim() } : { literal: a.trim() })
    : a.literal ? { literal: a.literal } : { family: a.family, given: a.given });
  // "Silva, Maria; Souza, Joao" as typed by hand is a list too
  const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/\s*;\s*/).filter(Boolean) : []);
  const it = {
    id: r.key || r.id,
    type: REF_TO_CSL[r.type] || 'document',
    title: r.subtitle ? `${r.title}: ${r.subtitle}` : r.title,
    author: list(r.authors).map(name),
    editor: list(r.editors).map(name),
    'container-title': r.container,
    edition: r.edition,
    publisher: r.type === 'thesis' ? r.institution || r.publisher : r.publisher || r.institution,
    'publisher-place': r.place,
    volume: r.volume,
    issue: r.issue,
    page: r.pages,
    DOI: r.doi,
    URL: r.url,
    ISBN: r.isbn,
    ISSN: r.issn,
    note: r.note,
    abstract: r.abstract,
    keyword: (r.keywords || []).join(', ') || undefined,
    genre: r.type === 'thesis' ? DEGREE_GENRE[r.degree] || r.degree : undefined
  };
  if (r.year) it.issued = { 'date-parts': [[+String(r.year).match(/-?\d+/)?.[0] || 0, ...(r.month ? [+r.month] : [])]] };
  if (r.accessed) it.accessed = normalizeDate(r.accessed);
  if (r.type === 'conference' && r.container) it['event-title'] = undefined;
  for (const k of Object.keys(it)) if (it[k] == null || it[k] === '' || (Array.isArray(it[k]) && !it[k].length)) delete it[k];
  return normalizeItem(it);
}

/**
 * A src/study/refs.js record from a CSL-JSON item (the inverse of fromStudyRecord, fields the record
 * shape lacks are dropped).
 * @param {object} raw
 */
export function toStudyRecord(raw = {}) {
  const it = normalizeItem(raw);
  const names = (list) => (list || []).map((n) => (n.literal ? { literal: n.literal } : { family: [n['non-dropping-particle'], n.family].filter(Boolean).join(' '), given: [n.given, n['dropping-particle']].filter(Boolean).join(' ') }));
  const d = it.issued?.['date-parts']?.[0] || [];
  const acc = it.accessed?.['date-parts']?.[0];
  const r = {
    id: it.id, key: it.id, type: CSL_TO_REF[it.type] || 'misc', authors: names(it.author), editors: names(it.editor),
    title: it.title, container: it['container-title'], edition: it.edition, publisher: it.publisher, place: it['publisher-place'],
    year: d[0] ? String(d[0]) : '', month: d[1] ? String(d[1]) : undefined, volume: it.volume, issue: it.issue, pages: it.page,
    doi: it.DOI, url: it.URL, isbn: it.ISBN, issn: it.ISSN, note: it.note, abstract: it.abstract,
    keywords: it.keyword ? String(it.keyword).split(/[;,]/).map((s) => s.trim()).filter(Boolean) : [],
    accessed: acc ? acc.map((x, i) => (i ? String(x).padStart(2, '0') : String(x))).join('-') : undefined,
    institution: it.type === 'thesis' ? it.publisher : undefined
  };
  for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return r;
}
