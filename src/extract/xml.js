// Tiny XML and HTML helpers for the text extractor: a forgiving tokenizer, attributes and entities.
// No DOM: the office formats and EPUB pages are read as a flat stream of open, close and text tokens.

// Named entities of HTML that matter for reading text. Latin 1 letters are generated from their order.
const LATIN1_NAMES = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');

const ENTITIES = Object.assign(Object.create(null), {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '\u2013', mdash: '\u2014', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  hellip: '…', bull: '•', trade: '™', euro: '€', dagger: '†', Dagger: '‡', permil: '‰',
  lsaquo: '‹', rsaquo: '›', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ',
  fnof: 'ƒ', circ: 'ˆ', tilde: '˜', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', lrm: '', rlm: '',
  minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', sum: '∑', prod: '∏',
  radic: '√', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', rArr: '⇒', lArr: '⇐',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', lambda: 'λ', mu: 'μ', pi: 'π',
  sigma: 'σ', theta: 'θ', omega: 'ω', Delta: 'Δ', Omega: 'Ω', Sigma: 'Σ', Pi: 'Π', deg: '°'
});
LATIN1_NAMES.forEach((n, i) => { ENTITIES[n] = String.fromCharCode(0xa0 + i); });

const fromCode = (n) => {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '�';
  if (n === 0) return '';
  // Numeric references in the 0x80..0x9f range mean Windows 1252 in real pages.
  if (n >= 0x80 && n <= 0x9f) return CP1252_HIGH[n - 0x80] ? String.fromCharCode(CP1252_HIGH[n - 0x80]) : '';
  return String.fromCodePoint(n);
};

/** Windows 1252 code points for bytes 0x80..0x9f (0 where undefined). */
export const CP1252_HIGH = [0x20ac, 0, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0, 0x17d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0, 0x17e, 0x178];

/** Decodes character and entity references (XML ones always, HTML named ones too). */
export function decodeEntities(s) {
  if (!s || s.indexOf('&') < 0) return s || '';
  return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});?/g, (m, body) => {
    if (body[0] === '#') return fromCode(body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10));
    const v = ENTITIES[body];
    return v === undefined ? m : v;
  });
}

/** The local part of a qualified name ("w:p" -> "p"), lower cased when asked (HTML). */
export const localName = (name) => { const i = name.indexOf(':'); return i < 0 ? name : name.slice(i + 1); };

/** The value of one attribute in the raw attribute text of a tag, entities decoded; null when absent. */
export function attr(raw, name) {
  if (!raw) return null;
  const re = new RegExp(`(?:^|[\\s])(?:[\\w.-]+:)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = re.exec(raw);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

/**
 * Walks the tokens of an XML or HTML text. Comments, processing instructions and doctypes are skipped,
 * CDATA becomes text. Text is passed raw (call decodeEntities); names keep their prefix.
 * @param {string} xml
 * @param {{ open?: (name: string, attrs: string, selfClosing: boolean) => any, close?: (name: string) => any, text?: (raw: string) => any, rawText?: Set<string> }} h
 *   rawText: lower case names (script, style) whose content is skipped without parsing tags inside.
 */
export function walk(xml, h) {
  const n = xml.length;
  let i = 0;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { if (h.text) h.text(xml.slice(i)); break; }
    if (lt > i && h.text) h.text(xml.slice(i, lt));
    const c = xml.charCodeAt(lt + 1);
    if (c === 33) { // <!
      if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
      if (xml.startsWith('<![CDATA[', lt)) {
        const e = xml.indexOf(']]>', lt + 9);
        const body = xml.slice(lt + 9, e < 0 ? n : e);
        if (h.text) h.text(body.replace(/&/g, '&amp;'));
        i = e < 0 ? n : e + 3;
        continue;
      }
      const e = xml.indexOf('>', lt); i = e < 0 ? n : e + 1; continue;
    }
    if (c === 63) { const e = xml.indexOf('?>', lt); i = e < 0 ? n : e + 2; continue; } // <?
    const closing = c === 47;
    const start = closing ? lt + 2 : lt + 1;
    // A tag name must start with a letter, an underscore or a colon; otherwise the "<" is text.
    const first = xml.charCodeAt(start);
    if (!((first >= 65 && first <= 90) || (first >= 97 && first <= 122) || first === 95 || first === 58)) {
      if (h.text) h.text('&lt;');
      i = lt + 1;
      continue;
    }
    // Find the end of the tag, skipping ">" inside quoted attribute values.
    let j = start;
    let q = 0;
    for (; j < n; j++) {
      const ch = xml.charCodeAt(j);
      if (q) { if (ch === q) q = 0; } else if (ch === 34 || ch === 39) q = ch; else if (ch === 62) break;
    }
    const body = xml.slice(start, j);
    i = j + 1;
    let k = 0;
    while (k < body.length && !/[\s/>]/.test(body[k])) k++;
    const name = body.slice(0, k);
    if (closing) { if (h.close) h.close(name); continue; }
    const self = body.endsWith('/');
    const attrs = body.slice(k, self ? -1 : undefined);
    if (h.open) h.open(name, attrs, self);
    if (self && h.close) h.close(name);
    if (!self && h.rawText && h.rawText.has(name.toLowerCase())) {
      const re = new RegExp(`</${name}\\s*>`, 'ig');
      re.lastIndex = i;
      const m = re.exec(xml);
      i = m ? m.index + m[0].length : n;
      if (h.close) h.close(name);
    }
  }
}

/** All the text inside an XML fragment, entities decoded, tags dropped. */
export function innerText(xml) {
  let out = '';
  walk(xml, { text: (t) => { out += decodeEntities(t); } });
  return out;
}
