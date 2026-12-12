// A CSL 1.0.2 citation processor in plain JavaScript (no dependencies, isomorphic). It reads any
// independent CSL style (the open CSL style repository has more than 10,000, APA, MLA, Chicago, Harvard,
// Vancouver, IEEE, ABNT and ISO 690 among them) and formats citations and bibliographies from CSL-JSON
// items.
//
// Covered: macros, cs:choose with every condition (type, variable, is-numeric, is-uncertain-date, locator,
// position, disambiguate; match all, any, none), cs:group suppression, cs:text (variable, macro, term,
// value; short forms with fallback), cs:number (numeric, ordinal, long-ordinal, roman), cs:label (plural
// rules, locator labels), cs:names (cs:name with every option, cs:name-part, cs:et-al, cs:label, cs:substitute
// with suppression, editor and translator combined, count form), cs:date (localized and own formats, ranges,
// seasons, circa, BC and AD), affixes, formatting, quotes, strip-periods, text-case (title case for English
// only), display, page-range-format (chicago, chicago-15, chicago-16, expanded, minimal, minimal-two),
// sorting (variables and macros, names-min and friends), citation numbers, disambiguation (add-names,
// add-givenname with every rule, disambiguate="true", year suffixes), cite collapsing (citation-number,
// year, year-suffix, year-suffix-ranged), positions for note styles (first, subsequent, ibid,
// ibid-with-locator, near-note), subsequent-author-substitute, second-field-align, hanging-indent and the
// spacing options of the bibliography.
//
// Not covered: cs:intext (CSL 1.1 drafts), the "editortranslator" merge across more than these two roles,
// and the partial rules of subsequent-author-substitute are approximated by the complete ones.
import { parseXml, elements, child, textOf } from './xml.js';
import { readLocaleNode, parseLocale, createLocale, localeChain, normalizeLang } from './locale.js';
import { text, span, isEmpty, plain, richText, applyTextCase, stripPeriods, flatten, serialize } from './format.js';
import { normalizeItem, NAME_VARS, DATE_VARS } from './data.js';

const NAME_OPTION_KEYS = ['and', 'delimiter-precedes-et-al', 'delimiter-precedes-last', 'et-al-min', 'et-al-use-first', 'et-al-use-last', 'et-al-subsequent-min', 'et-al-subsequent-use-first', 'initialize', 'initialize-with', 'name-as-sort-order', 'sort-separator'];
const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const IS_NUMERIC = /^\s*[a-z]*\d+[a-z]*(?:\s*(?:[,&-]|\u2013|and)\s*[a-z]*\d+[a-z]*)*\s*$/i;
const LOCATOR_TERMS = { 'sub verbo': 'sub-verbo', 'sub-verbo': 'sub-verbo' };
const ROMANESQUE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Thai}\s\d\p{P}\p{M}]*$/u;

const toInt = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

function roman(n) {
  let x = Math.trunc(n);
  if (x <= 0 || x >= 4000) return String(n);
  let s = '';
  for (const [v, r] of ROMAN) while (x >= v) { s += r; x -= v; }
  return s;
}

/** True when a value is numeric in the CSL sense ("12", "2nd", "L2", "2-4", "2, 3", "2 & 4"). */
export function isNumeric(v) {
  if (typeof v === 'number') return true;
  if (v == null) return false;
  return IS_NUMERIC.test(String(v));
}

/* ---------- page ranges ---------- */

/**
 * Formats page ranges in a string by a CSL page-range-format.
 * @param {string} value
 * @param {string} [fmt] chicago | chicago-15 | chicago-16 | expanded | minimal | minimal-two | ''
 * @param {string} [delim] the page-range-delimiter term
 */
export function formatPageRange(value, fmt, delim = '\u2013') {
  return String(value).replace(/([a-z]*)(\d+)\s*(?:-+|\u2013|\u2014)\s*([a-z]*)(\d+)/gi, (all, p1, a, p2, b) => {
    if (p1 !== p2 && p2) return `${p1}${a}${delim}${p2}${b}`;
    if (!fmt) return `${p1}${a}${delim}${b}`;
    const A = a;
    let B = b;
    if (B.length < A.length) B = A.slice(0, A.length - B.length) + B;
    if (+B <= +A) return `${p1}${A}${delim}${B}`;
    return `${p1}${A}${delim}${shortenEnd(A, B, fmt)}`;
  });
}

function minimalEnd(A, B, keep) {
  if (A.length !== B.length) return B;
  let i = 0;
  while (i < A.length - 1 && A[i] === B[i]) i++;
  return B.slice(Math.min(i, Math.max(0, B.length - keep)));
}

function shortenEnd(A, B, fmt) {
  if (fmt === 'expanded') return B;
  if (fmt === 'minimal') return minimalEnd(A, B, 1);
  if (fmt === 'minimal-two') return minimalEnd(A, B, 2);
  // Chicago Manual of Style rules (16th edition; the 15th adds the four digit rule).
  const a = +A;
  if (a < 100 || a % 100 === 0) return B;
  if (a % 100 < 10) return minimalEnd(A, B, 1);
  if ((fmt === 'chicago' || fmt === 'chicago-15') && A.length === 4) {
    const changed = [...A].filter((c, i) => c !== B[i]).length;
    if (changed >= 3) return B;
  }
  return minimalEnd(A, B, 2);
}

/* ---------- the style ---------- */

/**
 * Parses a CSL style.
 * @param {string|object} xml
 */
export function parseStyle(xml) {
  const root = typeof xml === 'string' ? parseXml(xml) : xml;
  if (root.name !== 'style') throw Object.assign(new Error('Not a CSL style: the root element is not <style>.'), { code: 'not_csl' });
  const info = child(root, 'info');
  const link = (rel) => elements(info, 'link').find((l) => l.attrs.rel === rel)?.attrs.href || '';
  const macros = new Map(elements(root, 'macro').map((m) => [m.attrs.name, m]));
  const citation = child(root, 'citation');
  const bibliography = child(root, 'bibliography');
  const cat = elements(info, 'category').find((c) => c.attrs['citation-format']);
  return {
    root,
    attrs: root.attrs,
    title: textOf(child(info, 'title')).trim(),
    titleShort: textOf(child(info, 'title-short')).trim(),
    id: textOf(child(info, 'id')).trim(),
    format: cat?.attrs['citation-format'] || '',
    fields: elements(info, 'category').map((c) => c.attrs.field).filter(Boolean),
    parent: link('independent-parent'),
    rights: textOf(child(info, 'rights')).trim(),
    license: child(info, 'rights')?.attrs.license || '',
    authors: elements(info, 'author').map((a) => textOf(child(a, 'name')).trim()).filter(Boolean),
    contributors: elements(info, 'contributor').map((a) => textOf(child(a, 'name')).trim()).filter(Boolean),
    defaultLocale: normalizeLang(root.attrs['default-locale'] || ''),
    locales: elements(root, 'locale'),
    macros,
    citation,
    bibliography,
    dependent: !citation && !!link('independent-parent')
  };
}

/* ---------- the engine ---------- */

/**
 * @typedef {{ id: string, locator?: string, label?: string, prefix?: string, suffix?: string,
 *   'suppress-author'?: boolean, 'author-only'?: boolean }} Cite
 * @typedef {{ id?: string, noteIndex?: number, cites: Cite[] }} Cluster
 */

/**
 * Creates a citation processor for one style.
 * @param {{ style: string|object, locales?: Record<string, string|object>, lang?: string, format?: string,
 *   forceLang?: boolean }} o
 *   locales: locale files by tag ("en-US": xml). The style's default-locale is used unless `forceLang`
 *   is set or the style has none; then `lang` (default en-US).
 */
export function createEngine(o) {
  const style = o.style?.root ? o.style : parseStyle(o.style);
  if (style.dependent) throw Object.assign(new Error('This is a dependent style: load its parent style first.'), { code: 'dependent', parent: style.parent });
  if (!style.citation) throw Object.assign(new Error('The style has no <citation> element.'), { code: 'not_csl' });
  const lang = normalizeLang((o.forceLang ? o.lang : style.defaultLocale || o.lang) || 'en-US');
  const loc = buildLocale(style, lang, o.locales || {});
  const format = o.format || 'html';
  const english = /^en/i.test(lang);
  const sa = style.attrs;
  const opts = {
    demote: sa['demote-non-dropping-particle'] || 'display-and-sort',
    initHyphen: sa['initialize-with-hyphen'] !== 'false',
    pageRange: sa['page-range-format'] || ''
  };
  const quotes = {
    open: loc.term('open-quote') ?? '\u201c', close: loc.term('close-quote') ?? '\u201d',
    openInner: loc.term('open-inner-quote') ?? '\u2018', closeInner: loc.term('close-inner-quote') ?? '\u2019'
  };
  const cit = style.citation.attrs;
  const bib = style.bibliography?.attrs || {};
  const inheritNames = (extra) => {
    const out = {};
    for (const k of NAME_OPTION_KEYS) if (sa[k] != null) out[k] = sa[k];
    if (sa['name-form']) out.form = sa['name-form'];
    if (sa['name-delimiter']) out.delimiter = sa['name-delimiter'];
    if (sa['names-delimiter']) out.namesDelimiter = sa['names-delimiter'];
    for (const k of NAME_OPTION_KEYS) if (extra[k] != null) out[k] = extra[k];
    if (extra['name-form']) out.form = extra['name-form'];
    if (extra['name-delimiter']) out.delimiter = extra['name-delimiter'];
    if (extra['names-delimiter']) out.namesDelimiter = extra['names-delimiter'];
    return out;
  };
  const modeNames = { citation: inheritNames(cit), bibliography: inheritNames(bib) };

  /* ----- variables ----- */

  function getVar(ctx, name) {
    const it = ctx.item;
    switch (name) {
      case 'locator': return ctx.cite?.locator ?? '';
      case 'citation-number': return it['citation-number'] ?? '';
      case 'year-suffix': return ctx.disamb?.yearSuffix ?? '';
      case 'first-reference-note-number': return ctx.cite?.firstNote ?? it['first-reference-note-number'] ?? '';
      case 'page-first': {
        if (it['page-first']) return it['page-first'];
        const m = /^[^\d]*?([a-z]*\d+[a-z]*)/i.exec(String(it.page || ''));
        return m ? m[1] : '';
      }
      case 'citation-label': return it['citation-label'] || citationLabel(it);
      default: {
        const v = it[name];
        if (v == null) return '';
        if (typeof v === 'object') return v;
        return String(v);
      }
    }
  }

  function citationLabel(it) {
    const names = it.author || it.editor || [];
    const fam = names.slice(0, 4).map((n) => (n.family || n.literal || '').replace(/\s+/g, ''));
    const head = fam.length === 1 ? fam[0].slice(0, 4) : fam.length === 2 ? fam.map((f) => f.slice(0, 2)).join('') : fam.map((f) => f[0] || '').join('');
    const y = it.issued?.['date-parts']?.[0]?.[0];
    return `${head}${y ? String(y).slice(-2) : ''}`;
  }

  const has = (ctx, name) => {
    if (ctx.suppressed?.has(name)) return false;
    if (name === 'locator') return !!ctx.cite?.locator;
    if (name === 'year-suffix') return !!ctx.disamb?.yearSuffix;
    if (name === 'citation-number') return ctx.item['citation-number'] != null;
    const v = getVar(ctx, name);
    if (Array.isArray(v)) return v.length > 0;
    if (v && typeof v === 'object') return !!(v['date-parts']?.length || v.literal || v.raw);
    return v !== '' && v != null;
  };

  /* ----- elements ----- */

  function wrap(node, kids, ctx, extra = {}) {
    if (!kids.length || isEmpty(kids)) return [];
    const a = node.attrs;
    let content = kids;
    if (a['text-case']) applyTextCase(content, a['text-case'], { lang, english: isEnglish(ctx) });
    if (a['strip-periods'] === 'true') stripPeriods(content);
    const fmt = {};
    for (const k of ['font-style', 'font-variant', 'font-weight', 'text-decoration', 'vertical-align']) {
      if (a[k]) fmt[k.replace(/-(\w)/g, (m, c) => c.toUpperCase())] = a[k];
    }
    if (a.quotes === 'true') fmt.quotes = true;
    if (extra.link) fmt.link = extra.link;
    if (Object.keys(fmt).length) content = [span(fmt, content)];
    const out = [];
    if (a.prefix && ctx.mode !== 'sort') out.push(text(a.prefix));
    out.push(...content);
    if (a.suffix && ctx.mode !== 'sort') out.push(text(a.suffix));
    if (a.display && ctx.mode !== 'sort') return [span({ display: a.display }, out)];
    return out;
  }

  const isEnglish = (ctx) => {
    const l = ctx.item.language;
    return l ? /^en/i.test(l) : english;
  };

  function renderChildren(node, ctx, delimiter) {
    return joinParts(renderParts(node, ctx), delimiter, ctx);
  }

  /** The non-empty renderings of a node's children; a cs:choose passes its branch's children through, so
   * the delimiter of an enclosing group goes between them. */
  function renderParts(node, ctx) {
    const parts = [];
    for (const c of elements(node)) {
      if (c.name === 'choose') {
        const branch = chooseBranch(c, ctx);
        if (branch) parts.push(...renderParts(branch, ctx));
        continue;
      }
      const r = renderEl(c, ctx);
      if (r.length && !isEmpty(r)) parts.push(r);
    }
    return parts;
  }

  function joinParts(parts, delimiter, ctx) {
    const out = [];
    parts.forEach((p, i) => {
      if (i && delimiter && ctx?.mode !== 'sort') out.push(text(delimiter));
      else if (i && ctx?.mode === 'sort') out.push(text(' '));
      out.push(...p);
    });
    return out;
  }

  function renderEl(node, ctx) {
    switch (node.name) {
      case 'text': return renderText(node, ctx);
      case 'number': return renderNumber(node, ctx);
      case 'label': return renderLabel(node, ctx);
      case 'names': return renderNames(node, ctx);
      case 'date': return renderDate(node, ctx);
      case 'group': return renderGroup(node, ctx);
      case 'choose': return renderChoose(node, ctx);
      default: return [];
    }
  }

  function callVar(ctx, name) {
    ctx.counts.called++;
    if (ctx.substitutedVars) ctx.substitutedVars.add(name);
    return has(ctx, name);
  }

  function renderText(node, ctx) {
    const a = node.attrs;
    if (a.variable) {
      const name = a.variable;
      if (!callVar(ctx, name)) {
        // a short form falls back to the long variable
        return [];
      }
      let v;
      if (a.form === 'short') {
        const short = ctx.item[`${name}-short`] ?? (name === 'container-title' ? ctx.item.journalAbbreviation : undefined);
        v = short != null && short !== '' ? String(short) : getVar(ctx, name);
      } else v = getVar(ctx, name);
      if (typeof v === 'object') return [];
      ctx.counts.hit++;
      if (name === 'page' || (name === 'locator' && /^(page|)$/.test(ctx.cite?.label || 'page'))) v = formatPageRange(v, opts.pageRange, loc.term('page-range-delimiter') ?? '\u2013');
      if (name === 'citation-number' && ctx.mode === 'sort') v = String(v).padStart(8, '0');
      let kids = richText(v);
      if (name === 'year-suffix') kids = [text(v)];
      const link = format === 'html' && (name === 'URL' || name === 'DOI' || name === 'PMID' || name === 'PMCID') ? linkFor(name, v, a.prefix) : '';
      return wrap(node, kids, ctx, link ? { link } : {});
    }
    if (a.macro) {
      const m = style.macros.get(a.macro);
      if (!m) return [];
      if (ctx.depth > 40) return [];
      ctx.depth++;
      const kids = renderChildren(m, ctx, '');
      ctx.depth--;
      return wrap(node, kids, ctx);
    }
    if (a.term) {
      const t = loc.term(a.term, { form: a.form || 'long', plural: a.plural === 'true' });
      return t ? wrap(node, [text(t)], ctx) : [];
    }
    if (a.value != null) return wrap(node, [text(a.value)], ctx);
    return [];
  }

  function linkFor(name, v, prefix = '') {
    const s = String(v);
    if (/^https?:\/\//i.test(s)) return s;
    if (name === 'DOI') return /^https?:/i.test(prefix || '') ? `${prefix}${s}` : `https://doi.org/${s}`;
    if (name === 'PMID') return `https://www.ncbi.nlm.nih.gov/pubmed/${s}`;
    if (name === 'PMCID') return `https://www.ncbi.nlm.nih.gov/pmc/articles/${s}`;
    return '';
  }

  function renderNumber(node, ctx) {
    const a = node.attrs;
    const name = a.variable;
    if (!name || !callVar(ctx, name)) return [];
    const v = String(getVar(ctx, name));
    ctx.counts.hit++;
    if (!isNumeric(v)) return wrap(node, [text(v)], ctx);
    const form = a.form || 'numeric';
    const gender = loc.gender(name === 'locator' ? (ctx.cite?.label || 'page') : name);
    const out = v.replace(/([a-z]*)(\d+)([a-z]*)/gi, (all, pre, num, post) => {
      if (ctx.mode === 'sort') return num.padStart(8, '0');
      if (pre || post) return all;
      if (form === 'ordinal') return loc.ordinal(+num, gender);
      if (form === 'long-ordinal') return loc.longOrdinal(+num, gender);
      if (form === 'roman') return roman(+num);
      return num;
    }).replace(/\s*-\s*/g, name === 'page' ? (loc.term('page-range-delimiter') ?? '\u2013') : '\u2013').replace(/\s*,\s*/g, ', ').replace(/\s*&\s*/g, ' & ');
    return wrap(node, [text(out)], ctx);
  }

  function pluralOf(v) {
    if (typeof v === 'number') return v > 1;
    return /\d\s*(?:[-,&]|\u2013|and)\s*\d/.test(String(v)) || /\d+\s*ff?\.?/i.test(String(v));
  }

  function renderLabel(node, ctx, names) {
    const a = node.attrs;
    let term;
    let plural;
    if (names) {
      term = names.term;
      plural = names.count > 1;
    } else {
      const name = a.variable;
      if (!name || !has(ctx, name)) return [];
      const v = getVar(ctx, name);
      if (name === 'locator') term = LOCATOR_TERMS[ctx.cite?.label] || ctx.cite?.label || 'page';
      else term = name;
      if (name === 'number-of-pages' || name === 'number-of-volumes') plural = toInt(v, 1) > 1 || pluralOf(v);
      else plural = pluralOf(v);
    }
    if (a.plural === 'always') plural = true;
    else if (a.plural === 'never') plural = false;
    const t = loc.term(term, { form: a.form || 'long', plural });
    if (!t) return [];
    return wrap(node, [text(t)], ctx);
  }

  function renderGroup(node, ctx) {
    // The outer counter object is updated in place: an enclosing group keeps a reference to it.
    const outer = ctx.counts;
    const inner = { called: 0, hit: 0 };
    ctx.counts = inner;
    let kids;
    try {
      kids = renderChildren(node, ctx, node.attrs.delimiter || '');
    } finally {
      ctx.counts = outer;
    }
    outer.called += inner.called;
    // CSL: a group that called variables and got none of them is suppressed.
    if (inner.called > 0 && inner.hit === 0) return [];
    outer.hit += inner.hit;
    return wrap(node, kids, ctx);
  }

  function chooseBranch(node, ctx) {
    for (const branch of elements(node)) {
      if (branch.name === 'else' || testCondition(branch, ctx)) return branch;
    }
    return null;
  }

  function renderChoose(node, ctx) {
    const branch = chooseBranch(node, ctx);
    return branch ? renderChildren(branch, ctx, '') : [];
  }

  function testCondition(node, ctx) {
    const a = node.attrs;
    const match = a.match || 'all';
    const results = [];
    const list = (s) => String(s).split(/\s+/).filter(Boolean);
    if (a.type) for (const t of list(a.type)) results.push(ctx.item.type === t);
    if (a.variable) for (const v of list(a.variable)) results.push(has({ ...ctx, substitutedVars: null }, v));
    if (a['is-numeric']) for (const v of list(a['is-numeric'])) results.push(has(ctx, v) && isNumeric(getVar(ctx, v)));
    if (a['is-uncertain-date']) for (const v of list(a['is-uncertain-date'])) results.push(!!ctx.item[v]?.circa);
    if (a.locator) {
      const label = ctx.cite?.locator ? (LOCATOR_TERMS[ctx.cite.label] || ctx.cite.label || 'page') : '';
      for (const v of list(a.locator)) results.push(!!label && (LOCATOR_TERMS[v] || v) === label);
    }
    if (a.position) {
      for (const p of list(a.position)) results.push(testPosition(ctx, p));
    }
    if (a.disambiguate) results.push((a.disambiguate === 'true') === !!ctx.disamb?.flag);
    if (!results.length) return false;
    if (match === 'any') return results.some(Boolean);
    if (match === 'none') return !results.some(Boolean);
    return results.every(Boolean);
  }

  function testPosition(ctx, p) {
    if (ctx.mode !== 'citation') return false;
    const pos = ctx.cite?.position || 'first';
    if (p === 'first') return pos === 'first';
    if (p === 'subsequent') return pos !== 'first';
    if (p === 'ibid') return pos === 'ibid' || pos === 'ibid-with-locator';
    if (p === 'ibid-with-locator') return pos === 'ibid-with-locator';
    if (p === 'near-note') return pos !== 'first' && !!ctx.cite?.nearNote;
    return false;
  }

  /* ----- names ----- */

  function nameOptions(namesNode, nameNode, ctx) {
    const base = { ...(ctx.mode === 'citation' || ctx.sortMode === 'citation' ? modeNames.citation : modeNames.bibliography) };
    const a = nameNode?.attrs || {};
    for (const k of [...NAME_OPTION_KEYS, 'form', 'delimiter']) if (a[k] != null) base[k] = a[k];
    if (ctx.sortKey) {
      base['name-as-sort-order'] = 'all';
      if (ctx.sortKey['names-min'] != null) base['et-al-min'] = ctx.sortKey['names-min'];
      if (ctx.sortKey['names-use-first'] != null) base['et-al-use-first'] = ctx.sortKey['names-use-first'];
      if (ctx.sortKey['names-use-last'] != null) base['et-al-use-last'] = ctx.sortKey['names-use-last'];
    }
    return base;
  }

  function renderNames(node, ctx) {
    const vars = String(node.attrs.variable || '').split(/\s+/).filter(Boolean);
    const nameNode = child(node, 'name');
    const etAlNode = child(node, 'et-al');
    const labelNode = child(node, 'label');
    const substitute = child(node, 'substitute');
    const namesDelim = node.attrs.delimiter ?? (ctx.mode === 'citation' ? modeNames.citation.namesDelimiter : modeNames.bibliography.namesDelimiter) ?? '';
    const lists = [];
    for (const v of vars) {
      ctx.counts.called++;
      if (ctx.substitutedVars) ctx.substitutedVars.add(v);
      if (ctx.suppressed?.has(v)) continue;
      const list = ctx.item[v];
      if (Array.isArray(list) && list.length) lists.push({ v, list });
    }
    // editor and translator that are the same people print once with the combined term
    const ed = lists.find((l) => l.v === 'editor');
    const tr = lists.find((l) => l.v === 'translator');
    if (ed && tr && JSON.stringify(ed.list) === JSON.stringify(tr.list)) {
      lists.splice(lists.indexOf(tr), 1);
      ed.term = 'editortranslator';
    }
    // The first names element that prints something is "the author": suppress-author drops it, author-only
    // and subsequent-author-substitute find it through a marker.
    const suppressThis = ctx.suppressAuthorPending;
    const capture = ctx.captureNames && !ctx.captured;
    if (capture) ctx.captured = true;
    const finish = (out) => {
      if (suppressThis) { ctx.suppressAuthorPending = false; return []; }
      return capture ? [span({ namesMarker: true }, out)] : out;
    };
    if (!lists.length) {
      if (!substitute) { if (capture) ctx.captured = false; return []; }
      for (const s of elements(substitute)) {
        const sub = s.name === 'names' && !child(s, 'name') && !elements(s).length
          ? { ...s, children: [...(nameNode ? [nameNode] : []), ...(etAlNode ? [etAlNode] : []), ...(labelNode ? [labelNode] : [])], attrs: { ...node.attrs, ...s.attrs, variable: s.attrs.variable } }
          : s;
        const used = new Set();
        const prev = ctx.substitutedVars;
        ctx.substitutedVars = used;
        const prevPending = ctx.suppressAuthorPending;
        ctx.suppressAuthorPending = false;
        const r = renderEl(sub, ctx);
        ctx.suppressAuthorPending = prevPending;
        ctx.substitutedVars = prev;
        if (r.length && !isEmpty(r)) {
          for (const v of used) if (has({ ...ctx, suppressed: null }, v)) ctx.suppressed.add(v);
          return finish(wrap(node, r, ctx));
        }
      }
      if (capture) ctx.captured = false;
      return [];
    }
    ctx.counts.hit++;
    if (suppressThis) {
      ctx.suppressAuthorPending = false;
      for (const l of lists) ctx.suppressed.add(l.v);
      return [];
    }
    const o = nameOptions(node, nameNode, ctx);
    if (o.form === 'count') {
      let count = 0;
      for (const l of lists) count += truncated(l.list, o, ctx).shown.length;
      if (!count) return [];
      return finish(wrap(node, [text(ctx.mode === 'sort' ? String(count).padStart(8, '0') : String(count))], ctx));
    }
    const parts = [];
    for (const l of lists) {
      const rendered = renderNameList(l.list, o, nameNode, etAlNode, ctx);
      if (!rendered.length) continue;
      if (labelNode && ctx.mode !== 'sort') {
        const lab = renderLabel(labelNode, ctx, { term: l.term || l.v, count: l.list.length });
        const labelFirst = node.children.indexOf(labelNode) < node.children.indexOf(nameNode);
        parts.push(labelFirst ? [...lab, ...rendered] : [...rendered, ...lab]);
      } else parts.push(rendered);
    }
    return finish(wrap(node, joinParts(parts, namesDelim, ctx), ctx));
  }

  function truncated(list, o, ctx) {
    let min = toInt(o['et-al-min'], 0);
    let first = toInt(o['et-al-use-first'], 0);
    if (ctx.mode === 'citation' && ctx.cite?.position && ctx.cite.position !== 'first') {
      if (o['et-al-subsequent-min'] != null) min = toInt(o['et-al-subsequent-min'], min);
      if (o['et-al-subsequent-use-first'] != null) first = toInt(o['et-al-subsequent-use-first'], first);
    }
    if (ctx.disamb?.useFirst && ctx.mode === 'citation') first = Math.max(first, ctx.disamb.useFirst);
    const etal = min > 0 && first > 0 && list.length >= min && first < list.length;
    return { shown: etal ? list.slice(0, first) : list, etal, useLast: etal && o['et-al-use-last'] === 'true' && list.length >= first + 2 };
  }

  function renderNameList(list, o, nameNode, etAlNode, ctx) {
    const { shown, etal, useLast } = truncated(list, o, ctx);
    const delim = o.delimiter ?? ', ';
    const sortOrder = o['name-as-sort-order'];
    const rendered = shown.map((n, i) => {
      const inverted = sortOrder === 'all' || (sortOrder === 'first' && i === 0);
      return { nodes: renderName(n, o, nameNode, inverted, ctx, i), inverted };
    });
    const out = [];
    const andTerm = o.and === 'text' ? loc.term('and') ?? 'and' : o.and === 'symbol' ? '&' : '';
    const dpl = o['delimiter-precedes-last'] || 'contextual';
    rendered.forEach((r, i) => {
      if (i > 0) {
        const isLast = i === rendered.length - 1 && !etal;
        if (isLast && andTerm) {
          const before = rendered[i - 1];
          const useDelim = dpl === 'always' || (dpl === 'contextual' && rendered.length > 2) || (dpl === 'after-inverted-name' && before.inverted);
          out.push(text(useDelim ? `${delim}${andTerm} ` : ` ${andTerm} `));
        } else out.push(text(delim));
      }
      out.push(...r.nodes);
    });
    if (etal && rendered.length) {
      if (useLast) {
        const lastName = renderName(list[list.length - 1], o, nameNode, sortOrder === 'all', ctx, list.length - 1);
        out.push(text(`${delim}\u2026 `), ...lastName);
      } else if (ctx.mode !== 'sort') {
        const termName = etAlNode?.attrs.term || 'et-al';
        const term = loc.term(termName) ?? 'et al.';
        if (term) {
          const dpe = o['delimiter-precedes-et-al'] || 'contextual';
          const useDelim = dpe === 'always' || (dpe === 'contextual' && rendered.length > 1) || (dpe === 'after-inverted-name' && rendered[rendered.length - 1].inverted);
          out.push(text(useDelim ? delim : ' '));
          out.push(...(etAlNode ? wrap({ attrs: { ...etAlNode.attrs, prefix: undefined, suffix: undefined } }, [text(term)], ctx) : [text(term)]));
        }
      }
    }
    return out;
  }

  function renderName(n, o, nameNode, inverted, ctx, index) {
    if (n.literal) return [text(n.literal)];
    const parts = Object.fromEntries((nameNode ? elements(nameNode, 'name-part') : []).map((p) => [p.attrs.name, p]));
    let form = o.form || 'long';
    let given = n.given || '';
    const level = ctx.mode === 'citation' ? givenLevel(ctx, n, index) : 0;
    if (level >= 1 && form === 'short') form = 'long';
    const withStr = o['initialize-with'];
    if (withStr != null && given && !(level >= 2)) {
      given = initializeGiven(given, withStr, o.initialize !== 'false');
    }
    if (level === 1 && withStr == null && given && o.form === 'short') given = initializeGiven(given, '. ', true);
    const family = n.family || '';
    const dp = n['dropping-particle'] || '';
    const ndp = n['non-dropping-particle'] || '';
    const suffix = n.suffix || '';
    const roman = ROMANESQUE.test(`${family}${given}`);
    const fam = (s) => (parts.family ? wrap(parts.family, [text(s)], ctx) : [text(s)]);
    const giv = (s) => (parts.given ? wrap(parts.given, [text(s)], ctx) : [text(s)]);
    const cat = (...xs) => xs.filter((x) => x && x.length && !isEmpty(x));
    const join = (list, sep) => {
      const out = [];
      list.forEach((x, i) => { if (i) out.push(text(sep)); out.push(...x); });
      return out;
    };
    if (!roman) {
      // East Asian names: family name first, no space and no inversion separator.
      if (form === 'short') return fam(family);
      return [...fam(family), ...(given ? giv(given) : [])];
    }
    if (form === 'short') return fam([ndp, family].filter(Boolean).join(' '));
    const sep = o['sort-separator'] ?? ', ';
    if (inverted || ctx.mode === 'sort') {
      if (opts.demote === 'display-and-sort' || (opts.demote === 'sort-only' && ctx.mode === 'sort')) {
        const g = [given, dp, ndp].filter(Boolean).join(' ');
        return join(cat(fam(family), g ? giv(g) : null, suffix ? [text(suffix)] : null), sep);
      }
      const g = [given, dp].filter(Boolean).join(' ');
      return join(cat(fam([ndp, family].filter(Boolean).join(' ')), g ? giv(g) : null, suffix ? [text(suffix)] : null), sep);
    }
    const head = [];
    if (given) head.push(...giv([given, dp].filter(Boolean).join(' ')), text(' '));
    else if (dp) head.push(...giv(dp), text(' '));
    const tail = fam([ndp, family].filter(Boolean).join(ndp.endsWith("'") ? '' : ' '));
    const sfx = suffix ? [text(n['comma-suffix'] ? `, ${suffix}` : ` ${suffix}`)] : [];
    return [...head, ...tail, ...sfx];
  }

  function initializeGiven(given, withStr, doInit) {
    const hyphen = opts.initHyphen;
    const trimmed = withStr.replace(/\s+$/, '');
    const words = given.split(/\s+/).filter(Boolean);
    const out = [];
    for (const w of words) {
      const pieces = w.split('-').filter(Boolean);
      const ini = pieces.map((p) => {
        const letters = p.replace(/\./g, '');
        const isInitial = /^\p{Lu}+$/u.test(letters) && letters.length <= 2 && (p.includes('.') || letters.length === 1);
        if (!doInit && !isInitial) return { full: true, s: p };
        if (isInitial && letters.length > 1) return { full: false, s: [...letters].map((c) => `${c}${withStr}`).join('') };
        const first = [...letters][0] || '';
        if (!first) return { full: true, s: p };
        return { full: false, s: `${first.toLocaleUpperCase()}${withStr}` };
      });
      let s = '';
      ini.forEach((x, i) => {
        if (i) s = hyphen && !x.full ? `${s.replace(/\s+$/, '')}-` : `${s.replace(/\s+$/, '')}${x.full ? '-' : ''}`;
        s += x.s;
      });
      out.push({ s, full: ini.every((x) => x.full) });
    }
    let res = '';
    out.forEach((x, i) => {
      if (i) res += x.full || out[i - 1].full ? (/\s$/.test(res) ? '' : ' ') : '';
      res += x.s;
    });
    return trimmed === withStr ? res : res.replace(/\s+$/, '');
  }

  function givenLevel(ctx, n, index) {
    const d = ctx.disamb;
    if (!d?.given) return 0;
    const key = nameKey(n);
    if (d.given.has(`${index}|${key}`)) return d.given.get(`${index}|${key}`);
    if (d.given.has(`*|${key}`)) return d.given.get(`*|${key}`);
    return 0;
  }

  /* ----- dates ----- */

  function renderDate(node, ctx) {
    const a = node.attrs;
    const name = a.variable;
    if (!name) return [];
    ctx.counts.called++;
    if (ctx.substitutedVars) ctx.substitutedVars.add(name);
    if (!has(ctx, name)) return [];
    const d = ctx.item[name];
    if (!d || typeof d !== 'object') return [];
    ctx.counts.hit++;
    if (ctx.mode === 'sort') return [text(dateSortKey(d))];
    if (!d['date-parts']?.length) {
      return d.literal ? wrap(node, [text(d.literal)], ctx) : [];
    }
    let partNodes;
    let delimiter = a.delimiter;
    if (a.form) {
      const ld = loc.date(a.form);
      if (!ld) return [];
      const wanted = a['date-parts'] || 'year-month-day';
      const allowed = wanted === 'year' ? ['year'] : wanted === 'year-month' ? ['year', 'month'] : ['year', 'month', 'day'];
      const overrides = Object.fromEntries(elements(node, 'date-part').map((p) => [p.attrs.name, p.attrs]));
      partNodes = elements(ld, 'date-part').filter((p) => allowed.includes(p.attrs.name)).map((p) => {
        const ov = overrides[p.attrs.name] || {};
        const merged = { ...p.attrs, ...ov };
        // affixes of the localized format are kept (the specification forbids them in the style)
        merged.prefix = p.attrs.prefix;
        merged.suffix = p.attrs.suffix;
        return { ...p, attrs: merged };
      });
      if (delimiter == null) delimiter = ld.attrs.delimiter;
    } else partNodes = elements(node, 'date-part');
    const out = renderDateParts(partNodes, d, ctx, delimiter || '', name);
    return wrap({ attrs: { ...a, delimiter: undefined } }, out, ctx);
  }

  function dateSortKey(d) {
    const p = d['date-parts']?.[0];
    if (!p) return d.literal || '';
    const [y, m = 0, day = 0] = p;
    return `${String(y + 10000).padStart(5, '0')}${String(m).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  }

  function renderDateParts(parts, d, ctx, delimiter, varName) {
    const dates = d['date-parts'].map((p) => ({ year: p[0], month: p[1], day: p[2], season: d.season }));
    const one = (dt, list, o = {}) => {
      const out = [];
      list.forEach((p, i) => {
        const r = renderDatePart(p, dt, ctx, varName, {
          noPrefix: o.noPrefixFirst && i === 0,
          noSuffix: o.noSuffixLast && i === list.length - 1
        });
        if (!r.length) return;
        if (out.length && delimiter) out.push(text(delimiter));
        out.push(...r);
      });
      return out;
    };
    const [d1, d2] = dates;
    const usable = parts.filter((p) => valueOf(p.attrs.name, d1) != null);
    if (!d2 || ['year', 'month', 'day'].every((k) => d1[k] === d2[k])) return one(d1, usable);
    // ranges: the largest part that differs decides what repeats
    const diff = d1.year !== d2.year ? 'year' : d1.month !== d2.month ? 'month' : 'day';
    const rangeDelim = (p) => p?.attrs['range-delimiter'] ?? '\u2013';
    if (diff === 'year') {
      const yp = usable.find((p) => p.attrs.name === 'year');
      return [...one(d1, usable, { noSuffixLast: true }), text(rangeDelim(yp)), ...one(d2, usable, { noPrefixFirst: false })];
    }
    const level = diff === 'month' ? ['month', 'day'] : ['day'];
    const idx = usable.map((p, i) => (level.includes(p.attrs.name) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return one(d1, usable);
    const startI = Math.min(...idx);
    const endI = Math.max(...idx);
    const pre = usable.slice(0, startI);
    const mid = usable.slice(startI, endI + 1);
    const post = usable.slice(endI + 1);
    const dp = usable.find((p) => p.attrs.name === diff);
    const out = [];
    const push = (nodes) => { if (nodes.length) { if (out.length && delimiter) out.push(text(delimiter)); out.push(...nodes); } };
    push(one(d1, pre));
    const midOut = [...one(d1, mid, { noSuffixLast: true }), text(rangeDelim(dp)), ...one(d2, mid, { noPrefixFirst: true })];
    push(midOut);
    push(one(d1, post));
    return out;
  }

  function valueOf(name, dt) {
    if (name === 'year') return dt.year ?? null;
    if (name === 'month') return dt.month ?? (dt.season != null && dt.season !== '' ? 'season' : null);
    if (name === 'day') return dt.month ? dt.day ?? null : null;
    return null;
  }

  function renderDatePart(p, dt, ctx, varName, o) {
    const a = p.attrs;
    const name = a.name;
    const v = valueOf(name, dt);
    if (v == null) return [];
    let s = '';
    const form = a.form;
    if (name === 'year') {
      const y = +dt.year;
      if (form === 'short') s = String(Math.abs(y)).slice(-2);
      else if (y < 0) s = `${Math.abs(y)}${loc.term('bc') ?? 'BC'}`;
      else if (y > 0 && y < 1000) s = `${y}${loc.term('ad') ?? 'AD'}`;
      else s = String(y);
      if (ctx.disamb?.yearSuffix && ctx.implicitYearSuffix && !ctx.yearSuffixDone && varName === 'issued') {
        s += ctx.disamb.yearSuffix;
        ctx.yearSuffixDone = true;
      }
    } else if (name === 'month') {
      if (v === 'season' || dt.month > 12) {
        const season = v === 'season' ? dt.season : dt.month - 12;
        const sn = toInt(season, 0);
        s = sn >= 1 && sn <= 4 ? loc.term(`season-0${sn}`) ?? '' : String(season);
      } else {
        const m = +dt.month;
        if (form === 'numeric') s = String(m);
        else if (form === 'numeric-leading-zeros') s = String(m).padStart(2, '0');
        else s = loc.term(`month-${String(m).padStart(2, '0')}`, { form: form === 'short' ? 'short' : 'long' }) ?? String(m);
      }
    } else if (name === 'day') {
      const day = +dt.day;
      if (form === 'numeric-leading-zeros') s = String(day).padStart(2, '0');
      else if (form === 'ordinal') s = loc.options.limitDayOrdinalsToDay1 && day !== 1 ? String(day) : loc.ordinal(day, loc.gender(`month-${String(dt.month).padStart(2, '0')}`));
      else s = String(day);
    }
    if (!s) return [];
    const attrs = { ...a };
    if (o.noPrefix) delete attrs.prefix;
    if (o.noSuffix) delete attrs.suffix;
    return wrap({ attrs }, [text(s)], ctx);
  }

  /* ----- rendering items ----- */

  function newCtx(item, mode, extra = {}) {
    return { item, mode, counts: { called: 0, hit: 0 }, suppressed: new Set(), depth: 0, ...extra };
  }

  function renderLayout(layout, ctx, { affixes = true } = {}) {
    const kids = renderChildren(layout, ctx, '');
    if (!affixes) return kids;
    return wrap({ attrs: { ...layout.attrs, delimiter: undefined } }, kids, ctx);
  }

  const usesYearSuffixVar = JSON.stringify(style.root).includes('"variable":"year-suffix"');

  function renderCite(item, cite, disamb, mode = 'citation') {
    const layout = child(style.citation, 'layout');
    const ctx = newCtx(item, mode, { cite, disamb, implicitYearSuffix: !usesYearSuffixVar });
    if (cite['suppress-author']) ctx.suppressAuthorPending = true;
    if (cite['author-only']) {
      ctx.captureNames = true;
      const all = renderChildren(layout, ctx, '');
      const m = findMarker(all);
      return m ? m.kids : [];
    }
    return renderChildren(layout, ctx, '');
  }

  function findMarker(nodes) {
    for (const n of nodes) {
      if (n.t !== 'span') continue;
      if (n.fmt.namesMarker) return n;
      const f = findMarker(n.kids);
      if (f) return f;
    }
    return null;
  }

  /* ----- sorting ----- */

  const collator = (() => {
    try { return new Intl.Collator(lang, { sensitivity: 'base', numeric: false, ignorePunctuation: false }); } catch { return new Intl.Collator('en'); }
  })();

  function sortKeys(sortNode, item, mode, disamb) {
    if (!sortNode) return [];
    return elements(sortNode, 'key').map((k) => {
      const ctx = newCtx(item, 'sort', { sortKey: k.attrs, disamb, sortMode: mode });
      let v = '';
      let numeric = false;
      if (k.attrs.variable) {
        const name = k.attrs.variable;
        if (NAME_VARS.includes(name)) {
          v = plain(renderNames({ name: 'names', attrs: { variable: name }, children: [] }, ctx));
        } else if (DATE_VARS.includes(name)) {
          v = item[name] ? dateSortKey(item[name]) : '';
        } else if (name === 'citation-number') {
          v = item['citation-number'] ?? '';
          numeric = true;
        } else {
          const raw = getVar(ctx, name);
          v = typeof raw === 'object' ? '' : String(raw);
          if (['volume', 'issue', 'number', 'edition', 'page', 'chapter-number', 'collection-number', 'number-of-pages', 'number-of-volumes'].includes(name) && isNumeric(v)) {
            numeric = true;
            v = toInt(String(v).match(/\d+/)?.[0], 0);
          }
        }
      } else if (k.attrs.macro) {
        const m = style.macros.get(k.attrs.macro);
        v = m ? plain(renderChildren(m, ctx, '')) : '';
      }
      if (typeof v === 'string') v = v.replace(/<[^>]+>/g, '').replace(/^[\s"'\u201c\u2018[(]+/, '').trim();
      return { v, numeric, desc: k.attrs.sort === 'descending' };
    });
  }

  function compareKeys(ka, kb) {
    for (let i = 0; i < ka.length; i++) {
      const a = ka[i];
      const b = kb[i];
      const ea = a.v === '' || a.v == null;
      const eb = b.v === '' || b.v == null;
      if (ea && eb) continue;
      if (ea) return 1;
      if (eb) return -1;
      let c = a.numeric && b.numeric ? Number(a.v) - Number(b.v) : collator.compare(String(a.v), String(b.v));
      if (!c && !(a.numeric && b.numeric)) c = String(a.v) < String(b.v) ? -1 : String(a.v) > String(b.v) ? 1 : 0;
      if (c) return a.desc ? -c : c;
    }
    return 0;
  }

  /* ----- processing ----- */

  /**
   * Formats clusters of citations and the bibliography in one pass (citation numbers, disambiguation,
   * positions and collapsing need the whole document).
   * @param {{ items: object[], clusters?: Cluster[], bibliography?: 'cited'|'all'|false, format?: string }} input
   */
  function process(input) {
    const fmt = input.format || format;
    const items = (input.items || []).map((x, i) => normalizeItem(x, i));
    const byId = new Map(items.map((it) => [it.id, it]));
    const clusters = (input.clusters || []).map((c, i) => ({ noteIndex: c.noteIndex ?? i + 1, ...c, cites: (c.cites || []).filter((x) => byId.has(String(x.id))).map((x) => ({ ...x, id: String(x.id) })) }));
    // registry order: first citation, then the items never cited
    const order = [];
    const seen = new Set();
    for (const c of clusters) for (const x of c.cites) if (!seen.has(x.id)) { seen.add(x.id); order.push(x.id); }
    const bibMode = input.bibliography === undefined ? (clusters.length ? 'cited' : 'all') : input.bibliography;
    if (bibMode === 'all' || !clusters.length) for (const it of items) if (!seen.has(it.id)) { seen.add(it.id); order.push(it.id); }
    const reg = order.map((id) => byId.get(id));
    reg.forEach((it, i) => { it['citation-number'] = String(i + 1); });

    // bibliography order and numbering
    const bibSort = child(style.bibliography, 'sort');
    let bibOrder = reg.slice();
    const disambState = new Map(reg.map((it) => [it.id, {}]));
    const sortBib = () => {
      if (!bibSort) return;
      const keyed = bibOrder.map((it, i) => ({ it, i, k: sortKeys(bibSort, it, 'bibliography', disambState.get(it.id)) }));
      keyed.sort((a, b) => compareKeys(a.k, b.k) || a.i - b.i);
      bibOrder = keyed.map((x) => x.it);
    };
    sortBib();
    const sortUsesNumber = !!bibSort && elements(bibSort, 'key').some((k) => k.attrs.variable === 'citation-number');
    if (bibSort && !sortUsesNumber) {
      bibOrder.forEach((it, i) => { it['citation-number'] = String(i + 1); });
    }

    // disambiguation (citations only; year suffixes also show in the bibliography)
    disambiguate(reg.filter((it) => clusters.some((c) => c.cites.some((x) => x.id === it.id))), disambState, bibOrder);
    if (bibSort) {
      // year suffixes can change a sort by macro output
      sortBib();
      if (!sortUsesNumber) bibOrder.forEach((it, i) => { it['citation-number'] = String(i + 1); });
    }

    // positions (note styles) and the cluster output
    const citeSort = child(style.citation, 'sort');
    const lastNote = new Map();
    let prevCluster = null;
    const citations = clusters.map((c) => {
      const cites = c.cites.map((x) => ({ ...x }));
      cites.forEach((x, i) => {
        const prev = i > 0 ? cites[i - 1] : prevCluster && prevCluster.cites.length === 1 ? prevCluster.cites[0] : null;
        if (!lastNote.has(x.id)) x.position = 'first';
        else if (prev && prev.id === x.id && (i > 0 || prevCluster.noteIndex === c.noteIndex - 1 || prevCluster.noteIndex === c.noteIndex)) {
          if (!x.locator && !prev.locator) x.position = 'ibid';
          else if (x.locator && (x.locator !== prev.locator || (x.label || 'page') !== (prev.label || 'page'))) x.position = 'ibid-with-locator';
          else if (x.locator && !prev.locator) x.position = 'ibid-with-locator';
          else if (x.locator === prev.locator) x.position = 'ibid';
          else x.position = 'subsequent';
        } else x.position = 'subsequent';
        if (lastNote.has(x.id)) {
          const dist = toInt(cit['near-note-distance'], 5);
          x.nearNote = c.noteIndex - lastNote.get(x.id).note <= dist;
          x.firstNote = lastNote.get(x.id).first;
        }
      });
      cites.forEach((x) => {
        const prev = lastNote.get(x.id);
        lastNote.set(x.id, { note: c.noteIndex, first: prev ? prev.first : String(c.noteIndex) });
      });
      prevCluster = { ...c, cites };
      let sorted = cites;
      if (citeSort && cites.length > 1) {
        const keyed = cites.map((x, i) => ({ x, i, k: sortKeys(citeSort, byId.get(x.id), 'citation', disambState.get(x.id)) }));
        keyed.sort((a, b) => compareKeys(a.k, b.k) || a.i - b.i);
        sorted = keyed.map((k) => k.x);
      }
      return renderCluster(sorted, byId, disambState, fmt);
    });

    let bibliography = null;
    if (style.bibliography && bibMode) {
      bibliography = renderBibliography(bibOrder, disambState, fmt);
    }
    return { citations, bibliography };
  }

  function renderCluster(cites, byId, disambState, fmt) {
    const layout = child(style.citation, 'layout');
    const delim = layout.attrs.delimiter ?? '';
    const collapse = cit.collapse || '';
    const pieces = cites.map((x) => {
      const it = byId.get(x.id);
      const d = disambState.get(x.id);
      const body = renderCite(it, x, d);
      const nodes = [];
      if (x.prefix) nodes.push(...richText(x.prefix));
      nodes.push(...body);
      if (x.suffix) nodes.push(...richText(x.suffix));
      return { cite: x, it, d, nodes, plainAffix: !x.prefix && !x.suffix && !x.locator };
    }).filter((p) => !isEmpty(p.nodes));
    let out = [];
    if (collapse === 'citation-number') {
      const groups = [];
      for (const p of pieces) {
        const g = groups[groups.length - 1];
        const n = toInt(p.it['citation-number'], NaN);
        if (g && p.plainAffix && g.every((q) => q.plainAffix) && toInt(g[g.length - 1].it['citation-number'], NaN) === n - 1) g.push(p);
        else groups.push([p]);
      }
      groups.forEach((g, i) => {
        if (i) out.push(text(delim));
        if (g.length >= 3) out.push(...g[0].nodes, text('\u2013'), ...g[g.length - 1].nodes);
        else g.forEach((p, j) => { if (j) out.push(text(delim)); out.push(...p.nodes); });
      });
    } else if (collapse.startsWith('year') || cit['cite-group-delimiter']) {
      // cites by the same author sit together; later ones drop the author
      const groups = [];
      for (const p of pieces) {
        const key = authorKey(p.it, p.cite, p.d);
        const g = groups.find((x) => x.key === key && key);
        if (g) g.list.push(p); else groups.push({ key, list: [p] });
      }
      const groupDelim = cit['cite-group-delimiter'] ?? ', ';
      const afterCollapse = cit['after-collapse-delimiter'] ?? delim;
      const ysDelim = cit['year-suffix-delimiter'] ?? delim;
      groups.forEach((g, gi) => {
        if (gi) out.push(text(groups[gi - 1].list.length > 1 && collapse ? afterCollapse : delim));
        if (g.list.length === 1 || !collapse.startsWith('year') && !cit['cite-group-delimiter']) {
          g.list.forEach((p, j) => { if (j) out.push(text(delim)); out.push(...p.nodes); });
          return;
        }
        out.push(...g.list[0].nodes);
        let prevP = g.list[0];
        let run = [];
        const flushRun = () => {
          if (run.length >= 3 && collapse === 'year-suffix-ranged') {
            out.push(text(ysDelim), ...run[0].ys, text('\u2013'), ...run[run.length - 1].ys);
          } else run.forEach((r) => out.push(text(ysDelim), ...r.ys));
          run = [];
        };
        for (let j = 1; j < g.list.length; j++) {
          const p = g.list[j];
          const sameYear = yearOf(p.it) && yearOf(p.it) === yearOf(prevP.it) && p.d.yearSuffix && prevP.d.yearSuffix && p.plainAffix && prevP.plainAffix;
          if ((collapse === 'year-suffix' || collapse === 'year-suffix-ranged') && sameYear) {
            run.push({ ys: [text(p.d.yearSuffix)] });
            prevP = p;
            continue;
          }
          flushRun();
          const short = renderCite(p.it, { ...p.cite, 'suppress-author': true }, p.d);
          const nodes = [...(p.cite.prefix ? richText(p.cite.prefix) : []), ...short, ...(p.cite.suffix ? richText(p.cite.suffix) : [])];
          out.push(text(groupDelim), ...nodes);
          prevP = p;
        }
        if (run.length && collapse === 'year-suffix-ranged' && run.length >= 2) {
          // "2000a-c": a range needs the first suffix as well, which is already printed with the year
          const first = text(''); void first;
        }
        flushRun();
      });
    } else {
      pieces.forEach((p, i) => { if (i) out.push(text(delim)); out.push(...p.nodes); });
    }
    const ctx = newCtx({}, 'citation');
    out = wrap({ attrs: { ...layout.attrs, delimiter: undefined } }, out, ctx);
    return serialize(flatten(out, { quotes, punctuationInQuote: loc.options.punctuationInQuote }), fmt);
  }

  const yearOf = (it) => it.issued?.['date-parts']?.[0]?.[0] ?? '';

  function authorKey(it, cite, d) {
    const layout = child(style.citation, 'layout');
    const ctx = newCtx(it, 'citation', { cite: { ...cite, locator: '', prefix: '', suffix: '' }, disamb: d, captureNames: true });
    const all = renderChildren(layout, ctx, '');
    const m = findMarker(all);
    return m ? plain(m.kids) : '';
  }

  /* ----- disambiguation ----- */

  function citeKeyText(it, d) {
    const nodes = renderCite(it, { id: it.id, position: 'first' }, d);
    return plain(nodes).replace(/\s+/g, ' ').trim();
  }

  function disambiguate(cited, state, bibOrder) {
    if (!cited.length) return;
    const addNames = cit['disambiguate-add-names'] === 'true';
    const addGiven = cit['disambiguate-add-givenname'] === 'true';
    const addYear = cit['disambiguate-add-year-suffix'] === 'true';
    const rule = cit['givenname-disambiguation-rule'] || 'by-cite';
    const usesFlag = JSON.stringify(style.citation).includes('"disambiguate":"true"') || [...style.macros.values()].some((m) => JSON.stringify(m).includes('"disambiguate":"true"'));

    // global name disambiguation (all-names and primary-name rules): the same family name for different people
    if (addGiven && rule !== 'by-cite') {
      const people = new Map();
      for (const it of cited) {
        const list = firstNameList(it);
        list.forEach((n, i) => {
          if (n.literal || !n.family) return;
          if ((rule === 'primary-name' || rule === 'primary-name-with-initials') && i > 0) return;
          const fam = `${n['non-dropping-particle'] || ''} ${n.family}`.trim().toLowerCase();
          if (!people.has(fam)) people.set(fam, new Map());
          people.get(fam).set(nameKey(n), n);
        });
      }
      for (const [, set] of people) {
        if (set.size < 2) continue;
        const list = [...set.values()];
        const inits = new Set(list.map((n) => initialsOf(n.given)));
        const withInitialsOnly = rule.endsWith('with-initials');
        const level = inits.size === list.length || withInitialsOnly ? 1 : 2;
        for (const it of cited) {
          const d = state.get(it.id);
          d.given = d.given || new Map();
          firstNameList(it).forEach((n, i) => {
            if ((rule === 'primary-name' || rule === 'primary-name-with-initials') && i > 0) return;
            if (set.has(nameKey(n))) d.given.set(`*|${nameKey(n)}`, level);
          });
        }
      }
    }

    const groupsOf = () => {
      const m = new Map();
      for (const it of cited) {
        const k = citeKeyText(it, state.get(it.id));
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(it);
      }
      return [...m.values()].filter((g) => g.length > 1);
    };
    let ambiguous = groupsOf();
    if (!ambiguous.length) return;

    if (addNames) {
      for (const g of ambiguous) {
        const max = Math.max(...g.map((it) => firstNameList(it).length));
        for (let n = 1; n <= max; n++) {
          const keys = new Map();
          for (const it of g) {
            const d = state.get(it.id);
            const before = d.useFirst;
            d.useFirst = Math.max(before || 0, n);
            keys.set(it.id, citeKeyText(it, d));
          }
          const vals = [...keys.values()];
          if (new Set(vals).size === vals.length) break;
          // keep the extra names only for items that still collide
          if (n === max) {
            for (const it of g) {
              const k = keys.get(it.id);
              if (vals.filter((v) => v === k).length > 1) delete state.get(it.id).useFirst;
            }
          }
        }
      }
      ambiguous = groupsOf();
    }

    if (addGiven && ambiguous.length) {
      for (const g of ambiguous) {
        for (const level of [1, 2]) {
          if (rule.endsWith('with-initials') && level === 2) break;
          for (const it of g) {
            const d = state.get(it.id);
            d.given = d.given || new Map();
            firstNameList(it).forEach((n, i) => {
              if (rule.startsWith('primary-name') && i > 0) return;
              d.given.set(`${i}|${nameKey(n)}`, level);
            });
          }
          const keys = g.map((it) => citeKeyText(it, state.get(it.id)));
          if (new Set(keys).size === keys.length) break;
        }
        // names that did not help go back
        const keys = g.map((it) => citeKeyText(it, state.get(it.id)));
        if (new Set(keys).size === 1) for (const it of g) { const d = state.get(it.id); if (d.given) for (const k of [...d.given.keys()]) if (!k.startsWith('*|')) d.given.delete(k); }
      }
      ambiguous = groupsOf();
    }

    if (usesFlag && ambiguous.length) {
      for (const g of ambiguous) for (const it of g) state.get(it.id).flag = true;
      ambiguous = groupsOf();
    }

    if (addYear && ambiguous.length) {
      const pos = new Map(bibOrder.map((it, i) => [it.id, i]));
      for (const g of ambiguous) {
        const sorted = g.slice().sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
        sorted.forEach((it, i) => { state.get(it.id).yearSuffix = suffixLetter(i); });
      }
    }
  }

  function firstNameList(it) {
    for (const v of ['author', 'editor', 'translator', 'composer', 'director', 'container-author', 'interviewer', 'recipient']) if (it[v]?.length) return it[v];
    return [];
  }

  const suffixLetter = (i) => (i < 26 ? String.fromCharCode(97 + i) : suffixLetter(Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26)));

  /* ----- bibliography ----- */

  function renderBibliography(list, state, fmt) {
    const layout = child(style.bibliography, 'layout');
    const sas = bib['subsequent-author-substitute'];
    const sasRule = bib['subsequent-author-substitute-rule'] || 'complete-all';
    const second = bib['second-field-align'];
    let prevNames = null;
    const entries = list.map((it) => {
      const ctx = newCtx(it, 'bibliography', { disamb: state.get(it.id), captureNames: sas != null, implicitYearSuffix: !usesYearSuffixVar });
      let nodes;
      if (second) {
        // the first rendering element goes to the margin, the rest inline
        const parts = [];
        for (const c of elements(layout)) {
          const r = renderEl(c, ctx);
          if (r.length && !isEmpty(r)) parts.push(r);
        }
        const [first, ...rest] = parts;
        const restNodes = wrap({ attrs: { suffix: layout.attrs.suffix } }, joinParts(rest, '', ctx), ctx);
        nodes = first ? [span({ display: 'left-margin' }, wrap({ attrs: { prefix: layout.attrs.prefix } }, first, ctx)), span({ display: 'right-inline' }, restNodes)] : [];
        for (const k of ['font-style', 'font-weight', 'font-variant']) if (layout.attrs[k]) nodes = [span({ [k.replace(/-(\w)/g, (m, c) => c.toUpperCase())]: layout.attrs[k] }, nodes)];
      } else nodes = renderLayout(layout, ctx);
      if (sas != null) {
        const m = findMarker(nodes);
        if (m) {
          const p = plain(m.kids);
          const prev = prevNames;
          prevNames = p;
          if (prev === p && p) {
            m.kids = sas ? [text(sas)] : [];
            void sasRule;
          }
        } else prevNames = null;
      }
      const runs = flatten(nodes, { quotes, punctuationInQuote: loc.options.punctuationInQuote });
      return { id: it.id, content: serialize(runs, fmt), text: serialize(runs, 'text') };
    });
    const params = {
      hangingIndent: bib['hanging-indent'] === 'true',
      secondFieldAlign: second || false,
      lineSpacing: toInt(bib['line-spacing'], 1),
      entrySpacing: toInt(bib['entry-spacing'], 1)
    };
    let body;
    if (fmt === 'html') body = `<div class="csl-bib-body">\n${entries.map((e) => `  <div class="csl-entry">${e.content}</div>`).join('\n')}\n</div>`;
    else if (fmt === 'runs') body = entries.map((e) => e.content);
    else if (fmt === 'rtf') body = entries.map((e) => e.content).join('\\par\n');
    else body = entries.map((e) => e.content).join('\n');
    return { entries, params, body };
  }

  return {
    style,
    lang,
    locale: loc,
    process,
    /**
     * The bibliography of items (all of them, in the style's order).
     * @param {object[]} items
     * @param {{ format?: string }} [o2]
     */
    bibliography(items, o2 = {}) {
      return process({ items, clusters: [], bibliography: 'all', format: o2.format }).bibliography;
    },
    /**
     * One citation cluster for cites of items (positions as if it were the only citation).
     * @param {object[]} items
     * @param {Cite[]} cites
     * @param {{ format?: string }} [o2]
     */
    citation(items, cites, o2 = {}) {
      return process({ items, clusters: [{ cites }], bibliography: false, format: o2.format }).citations[0];
    }
  };
}

const initialsOf = (g) => String(g || '').split(/[\s-]+/).filter(Boolean).map((w) => w[0]).join('');
const nameKey = (n) => (n.literal ? n.literal : `${n['non-dropping-particle'] || ''}|${n.family || ''}|${n.given || ''}`);

/**
 * The locale of a style for a language: the style's own <locale> elements for the language, its base
 * language and without a language, then the locale files of the chain.
 */
function buildLocale(style, lang, files) {
  const base = lang.split('-')[0];
  const styleLocales = style.locales.map(readLocaleNode);
  const exact = styleLocales.filter((l) => l.lang === lang);
  const baseOnly = styleLocales.filter((l) => l.lang === base);
  const none = styleLocales.filter((l) => !l.lang);
  const fileLayers = [];
  for (const tag of localeChain(lang)) {
    const f = files[tag];
    if (!f) continue;
    fileLayers.push(typeof f === 'string' ? parseLocale(f) : f.terms ? f : readLocaleNode(f));
  }
  const layers = [...exact, ...baseOnly, ...none, ...fileLayers];
  const loc = createLocale(layers);
  return { ...loc, lang };
}
