// References for academic work: one plain record shape, formatted in ABNT (NBR 6023:2018 references and
// NBR 10520:2023 citations), APA 7 and MLA 9, with BibTeX and RIS import and export (the formats Zotero,
// Mendeley, JabRef and EndNote read and write) and a small reference library per project. Isomorphic.
//
// Record: { id, type: 'book'|'article'|'chapter'|'thesis'|'conference'|'report'|'web'|'law'|'misc',
//   authors: [{ family, given } | { literal }], editors: [...], title, subtitle, container (journal, book or
//   proceedings title), edition, publisher, place, year, month, volume, issue, pages, doi, url, accessed
//   (YYYY-MM-DD), isbn, issn, institution, degree ('mestrado'|'doutorado'|'graduacao'|'especializacao'|text),
//   program, note, abstract, keywords: string[], key (citation key) }
// Formatted output is Markdown: **bold** and *italic* map to the bold or italic the style asks for.

export const TYPES = ['book', 'article', 'chapter', 'thesis', 'conference', 'report', 'web', 'law', 'misc'];
export const STYLES = ['abnt', 'apa', 'mla'];

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const stripEnd = (s) => clean(s).replace(/[.\s]+$/, '');
const upper = (s) => String(s).toLocaleUpperCase('pt-BR');

/** Splits "Family, Given" or "Given Family" or "{Org Name}" into a name object. */
export function parseName(s) {
  const t = clean(s);
  if (!t) return null;
  if (/^\{.*\}$/.test(t)) return { literal: t.slice(1, -1).trim() };
  if (t.includes(',')) {
    const [family, ...rest] = t.split(',');
    return { family: clean(family), given: clean(rest.join(' ')) };
  }
  const parts = t.split(' ');
  if (parts.length === 1) return { family: parts[0], given: '' };
  // Particles stay with the family name: "Ludwig van Beethoven", "Maria da Silva".
  let i = parts.length - 1;
  while (i > 1 && /^(da|de|do|das|dos|van|von|der|den|di|del|la|le)$/i.test(parts[i - 1])) i--;
  return { family: parts.slice(i).join(' '), given: parts.slice(0, i).join(' ') };
}

/** Names from a string ("A; B", "A and B", "A e B") or an array of strings or name objects. */
export function parseNames(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? parseName(x) : x)).filter(Boolean);
  return String(v).split(/\s*;\s*|\s+and\s+|\s+e\s+(?=[A-Z])/).map(parseName).filter(Boolean);
}

/** A normalized record with defaults and an id. */
export function normalize(r = {}) {
  const out = { ...r };
  out.type = TYPES.includes(r.type) ? r.type : 'misc';
  out.authors = parseNames(r.authors);
  out.editors = parseNames(r.editors);
  for (const k of ['title', 'subtitle', 'container', 'publisher', 'place', 'volume', 'issue', 'pages', 'doi', 'url', 'edition', 'institution', 'program', 'isbn', 'issn', 'note']) {
    if (out[k] !== undefined && out[k] !== null) out[k] = clean(out[k]); else delete out[k];
  }
  if (out.doi) out.doi = out.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  if (out.pages) out.pages = out.pages.replace(/\s*[-–—]+\s*/g, '-');
  out.year = r.year ? String(r.year).match(/\d{4}/)?.[0] || clean(r.year) : '';
  if (!Array.isArray(out.keywords)) out.keywords = r.keywords ? String(r.keywords).split(/[;,]/).map(clean).filter(Boolean) : [];
  if (!out.key) out.key = citeKey(out);
  if (!out.id) out.id = out.key;
  return out;
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** A citation key like silva2020titulo. */
export function citeKey(r) {
  const a = r.authors?.[0];
  const who = fold(a ? (a.family || a.literal || '') : 'anon').replace(/[^a-z]/g, '').slice(0, 16) || 'anon';
  const word = fold(r.title).split(/[^a-z0-9]+/).find((w) => w.length > 3 && !/^(the|uma|para|from|with|como|sobre|between|entre)$/.test(w)) || '';
  return `${who}${r.year || ''}${word.slice(0, 12)}`;
}

/* ---------- names per style ---------- */

const PARTICLE = /^(da|de|do|das|dos|van|von|der|den|di|del|la|le)$/i;
const initials = (given, dots = true) => clean(given).split(' ').filter((g) => g && !PARTICLE.test(g)).map((g) => g.split('-').map((p) => `${p[0].toUpperCase()}${dots ? '.' : ''}`).join('-')).join(' ');

function abntName(n) {
  if (n.literal) return upper(n.literal);
  return n.given ? `${upper(n.family)}, ${n.given}` : upper(n.family);
}

function abntAuthors(list) {
  if (!list.length) return '';
  if (list.length > 3) return `${abntName(list[0])} et al.`;
  return list.map(abntName).join('; ');
}

function apaName(n) {
  if (n.literal) return n.literal;
  return n.given ? `${n.family}, ${initials(n.given)}` : n.family;
}

function apaAuthors(list) {
  const names = list.map(apaName);
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  if (names.length > 20) return `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`;
  return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
}

function mlaAuthors(list) {
  if (!list.length) return '';
  const first = list[0].literal || (list[0].given ? `${list[0].family}, ${list[0].given}` : list[0].family);
  if (list.length === 1) return first;
  if (list.length === 2) {
    const b = list[1];
    return `${first}, and ${b.literal || clean(`${b.given || ''} ${b.family}`)}`;
  }
  return `${first}, et al.`;
}

/* ---------- pieces ---------- */

const MESES = ['jan.', 'fev.', 'mar.', 'abr.', 'maio', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
const MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];

function dateParts(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || ''));
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}

const doiUrl = (doi) => `https://doi.org/${doi}`;
const titleOf = (r) => (r.subtitle ? `${stripEnd(r.title)}: ${stripEnd(r.subtitle)}` : stripEnd(r.title));

const DEGREE_PT = { mestrado: 'Dissertação (Mestrado', doutorado: 'Tese (Doutorado', graduacao: 'Trabalho de Conclusão de Curso (Graduação', especializacao: 'Monografia (Especialização' };

function abntEdition(e) {
  if (!e) return '';
  const n = String(e).match(/\d+/);
  return n ? `${n[0]}. ed.` : stripEnd(e);
}

/* ---------- ABNT NBR 6023 ---------- */

function abnt(r) {
  const out = [];
  const who = abntAuthors(r.authors);
  const place = r.place || '[S. l.]';
  const pub = r.publisher || '[s. n.]';
  const year = r.year || '[s. d.]';
  const main = r.subtitle ? `**${stripEnd(r.title)}**: ${stripEnd(r.subtitle)}` : `**${stripEnd(r.title)}**`;
  const plainTitle = titleOf(r);
  const link = () => {
    const parts = [];
    if (r.doi) parts.push(`DOI: ${r.doi}.`);
    if (r.url) {
      parts.push(`Disponível em: ${r.url}.`);
      const d = dateParts(r.accessed);
      if (d) parts.push(`Acesso em: ${d.d} ${MESES[d.m - 1]} ${d.y}.`);
    }
    return parts.join(' ');
  };
  if (who) out.push(`${stripEnd(who)}.`);
  switch (r.type) {
    case 'article': {
      out.push(`${plainTitle}.`);
      const bits = [`**${stripEnd(r.container || '[periódico]')}**`];
      if (r.place) bits.push(r.place);
      if (r.volume) bits.push(`v. ${r.volume}`);
      if (r.issue) bits.push(`n. ${r.issue}`);
      if (r.pages) bits.push(`p. ${r.pages}`);
      bits.push(year);
      out.push(`${bits.join(', ')}.`);
      break;
    }
    case 'chapter': {
      out.push(`${plainTitle}.`);
      const eds = r.editors.length ? `${abntAuthors(r.editors)} (org.). ` : '';
      out.push(`In: ${eds}**${stripEnd(r.container || '[livro]')}**.`);
      if (r.edition) out.push(`${abntEdition(r.edition)}`);
      out.push(`${place}: ${pub}, ${year}.`);
      if (r.pages) out.push(`p. ${r.pages}.`);
      break;
    }
    case 'thesis': {
      out.push(`${main}.`);
      out.push(`${year}.`);
      const deg = DEGREE_PT[String(r.degree || '').toLowerCase()];
      const kind = deg ? `${deg}${r.program ? ` em ${r.program}` : ''})` : stripEnd(r.degree || 'Trabalho acadêmico');
      out.push(`${kind} - ${r.institution || pub}, ${place}, ${year}.`);
      break;
    }
    case 'conference': {
      out.push(`${plainTitle}.`);
      out.push(`In: ${upper(stripEnd(r.container || 'EVENTO'))}.`);
      out.push(`**Anais** [...]. ${place}: ${pub}, ${year}.`);
      if (r.pages) out.push(`p. ${r.pages}.`);
      break;
    }
    case 'web':
      out.push(`${main}.`);
      if (r.container) out.push(`${stripEnd(r.container)},`);
      out.push(`${r.place ? `${r.place}, ` : ''}${year}.`);
      break;
    case 'law':
      if (!who && r.institution) out.push(`${upper(stripEnd(r.institution))}.`);
      out.push(`${main}.`);
      if (r.container) out.push(`${stripEnd(r.container)},`);
      out.push(`${r.place ? `${r.place}, ` : ''}${year}.`);
      break;
    case 'report':
      out.push(`${main}.`);
      out.push(`${place}: ${r.institution || pub}, ${year}.`);
      break;
    default:
      out.push(`${main}.`);
      if (r.edition) out.push(abntEdition(r.edition));
      out.push(`${place}: ${pub}, ${year}.`);
  }
  if (r.isbn && r.type === 'book') out.push(`ISBN ${r.isbn}.`);
  const l = link();
  if (l) out.push(l);
  return out.join(' ').replace(/\.\./g, '.').replace(/\s+/g, ' ').trim();
}

/* ---------- APA 7 ---------- */

function apaEdition(e) {
  const n = String(e || '').match(/\d+/);
  if (!n) return e ? `(${stripEnd(e)})` : '';
  const k = +n[0];
  const suf = k % 10 === 1 && k % 100 !== 11 ? 'st' : k % 10 === 2 && k % 100 !== 12 ? 'nd' : k % 10 === 3 && k % 100 !== 13 ? 'rd' : 'th';
  return `(${k}${suf} ed.)`;
}

function apa(r) {
  const who = apaAuthors(r.authors);
  const year = `(${r.year || 'n.d.'})`;
  const head = who ? `${who} ${year}.` : '';
  const t = titleOf(r);
  const link = r.doi ? doiUrl(r.doi) : r.url || '';
  const parts = [];
  switch (r.type) {
    case 'article': {
      parts.push(head || `${t}. ${year}.`);
      if (head) parts.push(`${t}.`);
      let src = `*${stripEnd(r.container || '')}*`;
      if (r.volume) src += `, *${r.volume}*`;
      if (r.issue) src += `(${r.issue})`;
      if (r.pages) src += `, ${r.pages}`;
      parts.push(`${src}.`);
      break;
    }
    case 'chapter': {
      parts.push(head || `${t}. ${year}.`);
      if (head) parts.push(`${t}.`);
      const eds = r.editors.map((e) => (e.literal || clean(`${initials(e.given || '')} ${e.family}`)));
      const edsText = eds.length ? `${eds.length > 1 ? `${eds.slice(0, -1).join(', ')} & ${eds[eds.length - 1]}` : eds[0]} (${eds.length > 1 ? 'Eds.' : 'Ed.'}), ` : '';
      const pg = r.pages ? ` (pp. ${r.pages})` : '';
      parts.push(`In ${edsText}*${stripEnd(r.container || '')}*${r.edition ? ` ${apaEdition(r.edition)}` : ''}${pg}.`);
      if (r.publisher) parts.push(`${stripEnd(r.publisher)}.`);
      break;
    }
    case 'thesis': {
      parts.push(head || `${year}.`);
      const deg = /douto|phd|doctor/i.test(r.degree || '') ? 'Doctoral dissertation' : /mestr|master/i.test(r.degree || '') ? "Master's thesis" : 'Thesis';
      parts.push(`*${t}* [${deg}, ${stripEnd(r.institution || r.publisher || '')}].`);
      if (r.publisher && r.institution) parts.push(`${stripEnd(r.publisher)}.`);
      break;
    }
    case 'web':
      parts.push(head || `${year}.`);
      parts.push(`*${t}*.`);
      if (r.container) parts.push(`${stripEnd(r.container)}.`);
      break;
    case 'conference':
      parts.push(head || `${year}.`);
      parts.push(`${t}.`);
      if (r.container) parts.push(`In *${stripEnd(r.container)}*${r.pages ? ` (pp. ${r.pages})` : ''}.`);
      if (r.publisher) parts.push(`${stripEnd(r.publisher)}.`);
      break;
    default:
      parts.push(head || `${year}.`);
      parts.push(`*${t}*${r.edition ? ` ${apaEdition(r.edition)}` : ''}.`);
      if (r.publisher || r.institution) parts.push(`${stripEnd(r.publisher || r.institution)}.`);
  }
  if (link) parts.push(link);
  return parts.join(' ').replace(/\.\./g, '.').replace(/\s+/g, ' ').trim();
}

/* ---------- MLA 9 ---------- */

function mla(r) {
  const parts = [];
  const who = mlaAuthors(r.authors);
  if (who) parts.push(`${stripEnd(who)}.`);
  const t = titleOf(r);
  const link = r.doi ? doiUrl(r.doi) : r.url ? r.url.replace(/^https?:\/\//, '') : '';
  const tail = [];
  switch (r.type) {
    case 'article':
    case 'chapter':
    case 'conference':
      parts.push(`"${t}."`);
      tail.push(`*${stripEnd(r.container || '')}*`);
      if (r.type === 'chapter' && r.editors.length) tail.push(`edited by ${r.editors.map((e) => e.literal || clean(`${e.given || ''} ${e.family}`)).join(' and ')}`);
      if (r.volume) tail.push(`vol. ${r.volume}`);
      if (r.issue) tail.push(`no. ${r.issue}`);
      if (r.publisher) tail.push(stripEnd(r.publisher));
      if (r.year) tail.push(r.year);
      if (r.pages) tail.push(`${/-/.test(r.pages) ? 'pp.' : 'p.'} ${r.pages}`);
      break;
    case 'web':
      parts.push(`"${t}."`);
      if (r.container) tail.push(`*${stripEnd(r.container)}*`);
      if (r.year) tail.push(r.year);
      break;
    case 'thesis':
      parts.push(`*${t}*.`);
      if (r.year) tail.push(r.year);
      tail.push(stripEnd(r.institution || r.publisher || ''));
      tail.push(/douto|phd|doctor/i.test(r.degree || '') ? 'PhD dissertation' : /mestr|master/i.test(r.degree || '') ? "MA thesis" : 'Thesis');
      break;
    default:
      parts.push(`*${t}*.`);
      if (r.edition) tail.push(`${String(r.edition).match(/\d+/)?.[0] ? apaEdition(r.edition).slice(1, -1) : stripEnd(r.edition)}`);
      if (r.publisher) tail.push(stripEnd(r.publisher));
      if (r.year) tail.push(r.year);
  }
  if (link) tail.push(link);
  const t2 = tail.filter(Boolean).join(', ');
  if (t2) parts.push(`${t2}.`);
  const d = dateParts(r.accessed);
  if (d && r.url && !r.doi) parts.push(`Accessed ${d.d} ${MONTHS[d.m - 1]} ${d.y}.`);
  return parts.join(' ').replace(/\.\./g, '.').replace(/\s+/g, ' ').trim();
}

/**
 * One reference in a style (Markdown with bold or italic marks).
 * @param {object} r
 * @param {'abnt'|'apa'|'mla'} [style]
 */
export function formatReference(r, style = 'abnt') {
  const n = normalize(r);
  return style === 'apa' ? apa(n) : style === 'mla' ? mla(n) : abnt(n);
}

const sortName = (r) => fold(r.authors?.[0] ? (r.authors[0].family || r.authors[0].literal) : r.title);

/** The reference list in a style: sorted by first author (then year, then title), Markdown lines. */
export function formatList(list, style = 'abnt') {
  return list.map(normalize)
    .sort((a, b) => sortName(a).localeCompare(sortName(b)) || String(a.year).localeCompare(String(b.year)) || fold(a.title).localeCompare(fold(b.title)))
    .map((r) => formatReference(r, style));
}

/** Plain text of a formatted reference (marks removed). */
export const plainRef = (s) => String(s).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');

/**
 * An in text citation.
 * @param {object} r
 * @param {{ style?: 'abnt'|'apa'|'mla', page?: string|number, narrative?: boolean }} [o]
 */
export function cite(r, o = {}) {
  const n = normalize(r);
  const style = o.style || 'abnt';
  const fam = n.authors.map((a) => a.family || a.literal);
  let who;
  if (!fam.length) who = stripEnd(n.title).split(' ').slice(0, 3).join(' ');
  else if (style === 'mla') who = fam.length === 1 ? fam[0] : fam.length === 2 ? `${fam[0]} and ${fam[1]}` : `${fam[0]} et al.`;
  else if (fam.length >= 3) who = `${fam[0]} et al.`;
  else who = style === 'apa' ? fam.join(o.narrative ? ' and ' : ' & ') : fam.join(o.narrative ? ' e ' : '; ');
  const page = o.page ? String(o.page) : '';
  if (style === 'mla') return o.narrative ? `${who}${page ? ` (${page})` : ''}` : `(${who}${page ? ` ${page}` : ''})`;
  const year = n.year || (style === 'apa' ? 'n.d.' : 's. d.');
  const pg = page ? `, p. ${page}` : '';
  if (o.narrative) return `${who} (${year}${pg})`;
  return `(${who}, ${year}${pg})`;
}

/* ---------- BibTeX ---------- */

const TEX_ACCENTS = { "'": '́', '`': '̀', '^': '̂', '~': '̃', '"': '̈', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨' };
const TEX_SYMBOLS = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', '&': '&', '%': '%', $: '$', _: '_', '#': '#' };

/** LaTeX text to Unicode (accents, a few symbols, braces dropped). */
export function texToUnicode(s) {
  let t = String(s ?? '');
  t = t.replace(/\\([`'^~"=.])\s*\{?\\?([A-Za-z])\}?/g, (_, a, ch) => (ch + TEX_ACCENTS[a]).normalize('NFC'));
  t = t.replace(/\\([uvHck])\s*\{\\?([A-Za-z])\}/g, (_, a, ch) => (ch + TEX_ACCENTS[a]).normalize('NFC'));
  t = t.replace(/\\([uvHck]) ([A-Za-z])/g, (_, a, ch) => (ch + TEX_ACCENTS[a]).normalize('NFC'));
  t = t.replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i)(?![A-Za-z])\s?/g, (_, k) => TEX_SYMBOLS[k]);
  t = t.replace(/\\([&%$_#])/g, '$1');
  t = t.replace(/--/g, '-').replace(/~/g, ' ');
  return t.replace(/[{}]/g, '');
}

const UNI_TEX = new Map([['ç', '\\c{c}'], ['Ç', '\\c{C}'], ['ß', '{\\ss}'], ['ø', '{\\o}'], ['å', '{\\aa}'], ['æ', '{\\ae}'], ['œ', '{\\oe}'], ['ł', '{\\l}']]);
const ACCENT_TEX = { '́': "'", '̀': '`', '̂': '^', '̃': '~', '̈': '"', '̄': '=', '̧': 'c' };

/** Unicode to LaTeX-safe ASCII for .bib files (accents as commands, specials escaped). */
export function unicodeToTex(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    if (UNI_TEX.has(ch)) { out += UNI_TEX.get(ch); continue; }
    if (/[&%$#_]/.test(ch)) { out += `\\${ch}`; continue; }
    const d = ch.normalize('NFD');
    if (d.length === 2 && ACCENT_TEX[d[1]]) { out += ACCENT_TEX[d[1]] === 'c' ? `\\c{${d[0]}}` : `{\\${ACCENT_TEX[d[1]]}${d[0]}}`; continue; }
    out += ch;
  }
  return out;
}

const BIB_TYPES = { article: 'article', book: 'book', inbook: 'chapter', incollection: 'chapter', phdthesis: 'thesis', mastersthesis: 'thesis', thesis: 'thesis', inproceedings: 'conference', conference: 'conference', proceedings: 'conference', techreport: 'report', report: 'report', online: 'web', electronic: 'web', www: 'web', misc: 'misc', legislation: 'law', unpublished: 'misc', manual: 'book', booklet: 'book' };

/**
 * Parses a .bib file into normalized records.
 * @param {string} text
 * @returns {object[]}
 */
export function parseBibtex(text) {
  const src = String(text ?? '');
  const macros = { jan: '1', feb: '2', mar: '3', apr: '4', may: '5', jun: '6', jul: '7', aug: '8', sep: '9', oct: '10', nov: '11', dec: '12' };
  const out = [];
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const readBraced = () => {
    let depth = 0;
    const start = i;
    for (; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) { i++; return src.slice(start + 1, i - 1); } }
    }
    return src.slice(start + 1);
  };
  const readQuoted = () => {
    let depth = 0;
    const start = ++i;
    for (; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      else if (src[i] === '"' && depth === 0) { i++; return src.slice(start, i - 1); }
    }
    return src.slice(start);
  };
  const readValue = () => {
    const parts = [];
    for (;;) {
      ws();
      if (src[i] === '{') parts.push(readBraced());
      else if (src[i] === '"') parts.push(readQuoted());
      else {
        const m = /^[^\s,#}\)]+/.exec(src.slice(i));
        if (!m) break;
        i += m[0].length;
        parts.push(/^\d+$/.test(m[0]) ? m[0] : macros[m[0].toLowerCase()] ?? m[0]);
      }
      ws();
      if (src[i] === '#') { i++; continue; }
      break;
    }
    return parts.join('');
  };
  while (i < src.length) {
    const at = src.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const tm = /^([A-Za-z]+)\s*[{(]/.exec(src.slice(i));
    if (!tm) continue;
    const kind = tm[1].toLowerCase();
    i += tm[0].length;
    const close = src[i - 1] === '(' ? ')' : '}';
    if (kind === 'comment' || kind === 'preamble') {
      i--; if (close === '}') readBraced(); else i = src.indexOf(')', i) + 1 || src.length;
      continue;
    }
    if (kind === 'string') {
      ws();
      const nm = /^[A-Za-z][\w-]*/.exec(src.slice(i));
      if (nm) { i += nm[0].length; ws(); if (src[i] === '=') { i++; macros[nm[0].toLowerCase()] = readValue(); } }
      while (i < src.length && src[i] !== close) i++;
      i++;
      continue;
    }
    ws();
    const km = /^[^,\s]*/.exec(src.slice(i));
    const key = km[0];
    i += key.length;
    ws();
    if (src[i] === ',') i++;
    const fields = {};
    for (;;) {
      ws();
      if (i >= src.length || src[i] === close) { i++; break; }
      const fm = /^([A-Za-z][\w:-]*)\s*=/.exec(src.slice(i));
      if (!fm) { const nx = src.indexOf(',', i); if (nx < 0) break; i = nx + 1; continue; }
      i += fm[0].length;
      fields[fm[1].toLowerCase()] = readValue();
      ws();
      if (src[i] === ',') i++;
    }
    out.push(fromBibFields(kind, key, fields));
  }
  return out;
}

function fromBibFields(kind, key, f) {
  const u = (k) => (f[k] !== undefined ? clean(texToUnicode(f[k])) : undefined);
  const names = (k) => (f[k] ? f[k].split(/\s+and\s+/i).map((n) => {
    const t = clean(n);
    if (/^\{[^{}]*\}$/.test(t)) return { literal: texToUnicode(t) };
    return parseName(texToUnicode(t));
  }).filter(Boolean) : []);
  const type = BIB_TYPES[kind] || 'misc';
  let title = u('title') || u('booktitle') || '';
  let subtitle = u('subtitle');
  if (!subtitle && /: /.test(title) && type !== 'article') { const k = title.indexOf(': '); subtitle = title.slice(k + 2); title = title.slice(0, k); }
  const r = {
    type, key, id: key, authors: names('author'), editors: names('editor'), title, subtitle,
    container: type === 'article' ? u('journal') || u('journaltitle') : type === 'chapter' || type === 'conference' ? u('booktitle') : u('series'),
    edition: u('edition'), publisher: u('publisher') || (type === 'conference' ? u('organization') : undefined), place: u('address') || u('location'),
    year: u('year') || (u('date') || '').slice(0, 4), month: u('month'), volume: u('volume'), issue: u('number') || u('issue'), pages: u('pages'),
    doi: u('doi'), url: u('url'), accessed: u('urldate'), isbn: u('isbn'), issn: u('issn'),
    institution: u('school') || u('institution'), note: u('note'), abstract: u('abstract'), keywords: u('keywords')
  };
  if (kind === 'phdthesis') r.degree = 'doutorado';
  if (kind === 'mastersthesis') r.degree = 'mestrado';
  if (type === 'book' && kind === 'inbook' && u('chapter')) r.container = title;
  for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === '') delete r[k];
  if (!r.authors) r.authors = [];
  return normalize(r);
}

const TO_BIB = { book: 'book', article: 'article', chapter: 'incollection', conference: 'inproceedings', report: 'techreport', web: 'online', law: 'misc', misc: 'misc' };

function bibName(n) {
  if (n.literal) return `{${unicodeToTex(n.literal)}}`;
  return n.given ? `${unicodeToTex(n.family)}, ${unicodeToTex(n.given)}` : unicodeToTex(n.family);
}

/** A .bib file of records (BibLaTeX friendly BibTeX: Zotero, Mendeley, JabRef and abnTeX2 read it). */
export function toBibtex(list) {
  const seen = new Set();
  return list.map(normalize).map((r) => {
    let key = r.key || citeKey(r);
    while (seen.has(key)) key += 'a';
    seen.add(key);
    const kind = r.type === 'thesis' ? (r.degree === 'mestrado' ? 'mastersthesis' : 'phdthesis') : TO_BIB[r.type] || 'misc';
    const f = [];
    const put = (k, v) => { if (v) f.push(`  ${k} = {${v}}`); };
    put('author', r.authors.map(bibName).join(' and '));
    put('editor', r.editors.map(bibName).join(' and '));
    put('title', unicodeToTex(r.title));
    put('subtitle', unicodeToTex(r.subtitle));
    if (r.type === 'article') put('journal', unicodeToTex(r.container));
    else if (r.type === 'chapter' || r.type === 'conference') put('booktitle', unicodeToTex(r.container));
    else if (r.container) put(r.type === 'web' ? 'organization' : 'series', unicodeToTex(r.container));
    put('edition', unicodeToTex(r.edition));
    put('publisher', unicodeToTex(r.publisher));
    put('address', unicodeToTex(r.place));
    put(r.type === 'thesis' ? 'school' : 'institution', unicodeToTex(r.institution));
    put('year', r.year);
    put('volume', r.volume);
    put('number', r.issue);
    put('pages', r.pages ? r.pages.replace(/-/g, '--') : '');
    put('doi', r.doi);
    put('url', r.url);
    put('urldate', r.accessed);
    put('isbn', r.isbn);
    put('issn', r.issn);
    put('note', unicodeToTex(r.note));
    put('keywords', unicodeToTex((r.keywords || []).join(', ')));
    return `@${kind}{${key},\n${f.join(',\n')}\n}`;
  }).join('\n\n') + (list.length ? '\n' : '');
}

/* ---------- RIS ---------- */

const RIS_TYPES = { JOUR: 'article', JFULL: 'article', MGZN: 'article', NEWS: 'article', EJOUR: 'article', BOOK: 'book', EBOOK: 'book', EDBOOK: 'book', CHAP: 'chapter', ECHAP: 'chapter', THES: 'thesis', CONF: 'conference', CPAPER: 'conference', RPRT: 'report', ELEC: 'web', WEB: 'web', BLOG: 'web', STAT: 'law', BILL: 'law', LEGAL: 'law', GEN: 'misc' };
const TO_RIS = { article: 'JOUR', book: 'BOOK', chapter: 'CHAP', thesis: 'THES', conference: 'CPAPER', report: 'RPRT', web: 'ELEC', law: 'STAT', misc: 'GEN' };

/** Parses RIS text into normalized records. */
export function parseRis(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text ?? '').replace(/^﻿/, '').split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9])  -\s?(.*)$/.exec(raw);
    if (!m) { if (cur && cur.last && raw.trim()) cur.f[cur.last][cur.f[cur.last].length - 1] += ` ${raw.trim()}`; continue; }
    const [, tag, value] = m;
    if (tag === 'TY') { cur = { f: {}, type: RIS_TYPES[value.trim()] || 'misc' }; continue; }
    if (!cur) continue;
    if (tag === 'ER') { out.push(fromRis(cur)); cur = null; continue; }
    (cur.f[tag] ||= []).push(value.trim());
    cur.last = tag;
  }
  if (cur) out.push(fromRis(cur));
  return out;
}

function fromRis({ f, type }) {
  const one = (...tags) => { for (const t of tags) if (f[t]?.[0]) return f[t][0]; return undefined; };
  const year = (one('PY', 'Y1', 'DA') || '').match(/\d{4}/)?.[0];
  const sp = one('SP');
  const ep = one('EP');
  const r = {
    type, authors: [...(f.AU || []), ...(f.A1 || [])].map(parseName).filter(Boolean),
    editors: [...(f.ED || []), ...(f.A2 && type === 'chapter' ? f.A2 : [])].map(parseName).filter(Boolean),
    title: one('TI', 'T1', 'CT'), container: one('T2', 'JO', 'JF', 'JA', 'BT', 'T3'),
    publisher: one('PB'), place: one('CY', 'PP'), year, volume: one('VL'), issue: one('IS', 'CP'),
    pages: sp && ep ? `${sp}-${ep}` : sp, doi: one('DO'), url: one('UR', 'L2'), isbn: type === 'book' || type === 'chapter' ? one('SN') : undefined,
    issn: type === 'article' ? one('SN') : undefined, edition: one('ET'), abstract: one('AB', 'N2'), note: one('N1'), keywords: f.KW || [],
    accessed: (one('Y2') || '').replace(/\//g, '-').replace(/-+$/, '') || undefined, key: one('ID')
  };
  if (type === 'thesis') { r.institution = r.publisher; r.degree = /mestr|master/i.test(one('M3') || '') ? 'mestrado' : /douto|phd|doctor/i.test(one('M3') || '') ? 'doutorado' : one('M3'); }
  for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === '') delete r[k];
  return normalize(r);
}

/** RIS text of records. */
export function toRis(list) {
  return list.map(normalize).map((r) => {
    const L = [`TY  - ${TO_RIS[r.type] || 'GEN'}`];
    const put = (t, v) => { if (v) L.push(`${t}  - ${v}`); };
    for (const a of r.authors) put('AU', a.literal || (a.given ? `${a.family}, ${a.given}` : a.family));
    for (const e of r.editors) put('ED', e.literal || (e.given ? `${e.family}, ${e.given}` : e.family));
    put('TI', r.subtitle ? `${r.title}: ${r.subtitle}` : r.title);
    put(r.type === 'article' ? 'JO' : 'T2', r.container);
    put('PY', r.year);
    put('VL', r.volume);
    put('IS', r.issue);
    if (r.pages) { const [sp, ep] = r.pages.split('-'); put('SP', sp); put('EP', ep); }
    put('ET', r.edition);
    put('PB', r.type === 'thesis' ? r.institution || r.publisher : r.publisher);
    put('CY', r.place);
    if (r.type === 'thesis') put('M3', r.degree === 'mestrado' ? "Master's thesis" : r.degree === 'doutorado' ? 'Doctoral thesis' : r.degree);
    put('SN', r.isbn || r.issn);
    put('DO', r.doi);
    put('UR', r.url);
    put('Y2', r.accessed);
    put('AB', r.abstract);
    put('N1', r.note);
    for (const k of r.keywords || []) put('KW', k);
    put('ID', r.key);
    L.push('ER  - ');
    return L.join('\r\n');
  }).join('\r\n\r\n') + (list.length ? '\r\n' : '');
}

/** Records from a .bib or .ris file's text (detected by content). */
export function importReferences(text) {
  const s = String(text ?? '');
  if (/^\s*TY  - /m.test(s)) return parseRis(s);
  if (/@\w+\s*[{(]/.test(s)) return parseBibtex(s);
  return [];
}

/* ---------- library per project ---------- */

const sameRef = (a, b) => (a.doi && b.doi && a.doi.toLowerCase() === b.doi.toLowerCase())
  || (fold(a.title).replace(/[^a-z0-9]/g, '') === fold(b.title).replace(/[^a-z0-9]/g, '') && String(a.year || '') === String(b.year || '') && !!a.title);

/**
 * A reference library over a plain array (stored by the caller in the project).
 * @param {object[]} [items]
 */
export function createLibrary(items = []) {
  let list = items.map(normalize);
  const api = {
    get items() { return list; },
    /** Adds records, merging duplicates (same DOI, or same title and year). Returns { added, merged }. */
    add(recs) {
      let added = 0;
      let merged = 0;
      for (const raw of [].concat(recs)) {
        const r = normalize(raw);
        const dup = list.find((x) => sameRef(x, r));
        if (dup) { Object.assign(dup, Object.fromEntries(Object.entries(r).filter(([k, v]) => v && (!dup[k] || (Array.isArray(dup[k]) && !dup[k].length)) && k !== 'id' && k !== 'key'))); merged++; continue; }
        let key = r.key;
        while (list.some((x) => x.key === key)) key += 'a';
        list.push({ ...r, key, id: key });
        added++;
      }
      return { added, merged };
    },
    update(id, patch) {
      const i = list.findIndex((x) => x.id === id);
      if (i < 0) return null;
      list[i] = normalize({ ...list[i], ...patch, id, key: list[i].key });
      return list[i];
    },
    remove(id) { const n = list.length; list = list.filter((x) => x.id !== id); return list.length < n; },
    get(id) { return list.find((x) => x.id === id || x.key === id) || null; },
    search(q) {
      const f = fold(q);
      if (!f) return list;
      return list.filter((r) => fold([r.title, r.subtitle, r.container, r.year, ...(r.authors || []).map((a) => a.family || a.literal), ...(r.keywords || [])].join(' ')).includes(f));
    },
    format(style = 'abnt') { return formatList(list, style); },
    cite(id, o) { const r = api.get(id); return r ? cite(r, o) : ''; },
    toBibtex() { return toBibtex(list); },
    toRis() { return toRis(list); },
    import(text) { return api.add(importReferences(text)); },
    toJSON() { return list; }
  };
  return api;
}

/** The model prompt that turns a pasted reference or description into a record (JSON). */
export function extractPrompt(text) {
  return [
    'Read the bibliographic data below and answer ONLY with one JSON object with these fields (omit unknown ones, never invent data):',
    'type (book, article, chapter, thesis, conference, report, web, law or misc), authors (array of "Family, Given"), editors, title, subtitle, container (journal or book title), edition, publisher, place, year, volume, issue, pages, doi, url, accessed (YYYY-MM-DD), institution, degree (mestrado, doutorado, graduacao or especializacao).',
    '',
    String(text || '').slice(0, 4000)
  ].join('\n');
}
