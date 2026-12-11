// PDF fonts for text extraction: ToUnicode CMaps (bfchar, bfrange with the array form, codespace ranges
// of 1 to 4 bytes), Identity-H/V and UCS-2 CID fonts, simple fonts with WinAnsi, MacRoman, Standard
// encodings and Differences (glyph names), and, as a last resort for CID fonts without a ToUnicode map,
// the cmap table of an embedded TrueType font read backwards (glyph id to Unicode).
import { Lexer, Cmd, Name, PdfString, Dict, Stream, EOF, nameOf } from './pdf-lexer.js';
import { CP1252_HIGH } from './xml.js';

// Glyph names to Unicode: ASCII, Latin 1, Windows 1252 extras, Latin Extended A, Greek and a few more.
const ASCII_NAMES = ('space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash ' +
  'zero one two three four five six seven eight nine colon semicolon less equal greater question at ' +
  'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave ' +
  'a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde').split(' ');
const LATIN1_NAMES = ('nbspace exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot sfthyphen registered macron ' +
  'degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown ' +
  'Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis ' +
  'Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls ' +
  'agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis ' +
  'eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis').split(' ');
const CP1252_NAMES = ('Euro . quotesinglbase florin quotedblbase ellipsis dagger daggerdbl circumflex perthousand Scaron guilsinglleft OE . Zcaron . ' +
  '. quoteleft quoteright quotedblleft quotedblright bullet endash emdash tilde trademark scaron guilsinglright oe . zcaron Ydieresis').split(' ');
const LATIN_EXT_A = ('Amacron amacron Abreve abreve Aogonek aogonek Cacute cacute Ccircumflex ccircumflex Cdotaccent cdotaccent Ccaron ccaron Dcaron dcaron ' +
  'Dcroat dcroat Emacron emacron Ebreve ebreve Edotaccent edotaccent Eogonek eogonek Ecaron ecaron Gcircumflex gcircumflex Gbreve gbreve Gdotaccent gdotaccent ' +
  'Gcommaaccent gcommaaccent Hcircumflex hcircumflex Hbar hbar Itilde itilde Imacron imacron Ibreve ibreve Iogonek iogonek Idotaccent dotlessi ' +
  'IJ ij Jcircumflex jcircumflex Kcommaaccent kcommaaccent kgreenlandic Lacute lacute Lcommaaccent lcommaaccent Lcaron lcaron Ldot ldot Lslash lslash ' +
  'Nacute nacute Ncommaaccent ncommaaccent Ncaron ncaron napostrophe Eng eng Omacron omacron Obreve obreve Ohungarumlaut ohungarumlaut OE oe ' +
  'Racute racute Rcommaaccent rcommaaccent Rcaron rcaron Sacute sacute Scircumflex scircumflex Scedilla scedilla Scaron scaron Tcommaaccent tcommaaccent ' +
  'Tcaron tcaron Tbar tbar Utilde utilde Umacron umacron Ubreve ubreve Uring uring Uhungarumlaut uhungarumlaut Uogonek uogonek ' +
  'Wcircumflex wcircumflex Ycircumflex ycircumflex Ydieresis Zacute zacute Zdotaccent zdotaccent Zcaron zcaron longs').split(' ');
const GREEK_UPPER = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho . Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ');
const GREEK_LOWER = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma1 sigma tau upsilon phi chi psi omega'.split(' ');
const EXTRA = {
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', caron: 'ˇ', breve: '˘', dotaccent: '˙', ring: '˚', ogonek: '˛',
  hungarumlaut: '˝', fraction: '⁄', minus: '−', notequal: '≠', lessequal: '≤', greaterequal: '≥', approxequal: '≈',
  infinity: '∞', partialdiff: '∂', summation: '∑', product: '∏', radical: '√', integral: '∫', lozenge: '◊',
  apple: '', Omega: 'Ω', Delta: '∆', arrowleft: '←', arrowup: '↑', arrowright: '→', arrowdown: '↓', arrowboth: '↔',
  arrowdblright: '⇒', arrowdblleft: '⇐', arrowdblboth: '⇔', element: '∈', notelement: '∉', universal: '∀', existential: '∃',
  emptyset: '∅', nabla: '∇', intersection: '∩', union: '∪', propersubset: '⊂', propersuperset: '⊃', reflexsubset: '⊆',
  logicaland: '∧', logicalor: '∨', equivalence: '≡', similar: '∼', proportional: '∝', therefore: '∴', angle: '∠',
  perpendicular: '⊥', dotmath: '⋅', circlemultiply: '⊗', circleplus: '⊕', degree: '°', prime: '′', second: '″',
  periodcentered: '·', middot: '·', bullet: '•', openbullet: '◦', filledbox: '■', H22073: '□', square: '□', triagup: '▲',
  checkmark: '✓', club: '♣', diamond: '♦', heart: '♥', spade: '♠', dotlessj: 'ȷ', nbspace: ' ', sfthyphen: '-', hyphen: '-',
  quotesingle: "'", quoteleft: '‘', quoteright: '’', quotereversed: '‛', figuredash: '‒', horizontalbar: '―', underscoredbl: '‗',
  onethird: '⅓', twothirds: '⅔', oneeighth: '⅛', threeeighths: '⅜', fiveeighths: '⅝', seveneighths: '⅞',
  zerosuperior: '⁰', foursuperior: '⁴', fivesuperior: '⁵', sixsuperior: '⁶', sevensuperior: '⁷', eightsuperior: '⁸', ninesuperior: '⁹',
  zeroinferior: '₀', oneinferior: '₁', twoinferior: '₂', threeinferior: '₃', fourinferior: '₄',
  commaaccent: '̦', tonos: '΄', dieresistonos: '΅', mu1: 'µ', Ohm: 'Ω', afii61352: '№', numero: '№', estimated: '℮',
  ellipsis: '…', endash: '\u2013', emdash: '\u2014', Euro: '€', trademark: '™', ampersand: '&', at: '@'
};

/** Glyph name to Unicode text (null when unknown). */
export const GLYPHS = new Map();
ASCII_NAMES.forEach((n, i) => GLYPHS.set(n, String.fromCharCode(0x20 + i)));
LATIN1_NAMES.forEach((n, i) => { if (!GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(0xa0 + i)); });
CP1252_NAMES.forEach((n, i) => { if (n !== '.' && !GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(CP1252_HIGH[i])); });
LATIN_EXT_A.forEach((n, i) => { if (!GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(0x100 + i)); });
GREEK_UPPER.forEach((n, i) => { if (n !== '.' && !GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(0x391 + i)); });
GREEK_LOWER.forEach((n, i) => { if (!GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(0x3b1 + i)); });
for (const [k, v] of Object.entries(EXTRA)) if (!GLYPHS.has(k)) GLYPHS.set(k, v);
for (const [k, v] of [['hyphen', '-'], ['space', ' ']]) GLYPHS.set(k, v);

/** Unicode for a glyph name: the table, uniXXXX, uXXXX[XX], suffixes (".sc", ".alt") and ligature parts ("f_i"). */
export function glyphToUnicode(name) {
  if (!name) return null;
  const hit = GLYPHS.get(name);
  if (hit !== undefined) return hit;
  let m = /^uni((?:[0-9A-Fa-f]{4})+)$/.exec(name);
  if (m) {
    let s = '';
    for (let i = 0; i < m[1].length; i += 4) s += String.fromCharCode(parseInt(m[1].slice(i, i + 4), 16));
    return s;
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) { const cp = parseInt(m[1], 16); return cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : null; }
  const dot = name.indexOf('.');
  if (dot > 0) return glyphToUnicode(name.slice(0, dot));
  if (name.includes('_')) {
    const parts = name.split('_').map(glyphToUnicode);
    return parts.every((p) => p !== null) ? parts.join('') : null;
  }
  // Small caps and old style figures named like "Asmall" or "oneoldstyle".
  m = /^(.+?)(small|oldstyle)$/.exec(name);
  if (m) { const b = glyphToUnicode(m[1]); return b === null ? null : m[2] === 'small' ? b.toLowerCase() : b; }
  return null;
}

// Base encodings as 256 entry arrays of Unicode text (null where undefined).
const asciiBase = () => { const a = new Array(256).fill(null); for (let c = 0x20; c < 0x7f; c++) a[c] = String.fromCharCode(c); return a; };

const WIN_ANSI = (() => {
  const a = asciiBase();
  for (let c = 0x80; c <= 0x9f; c++) a[c] = CP1252_HIGH[c - 0x80] ? String.fromCharCode(CP1252_HIGH[c - 0x80]) : '•';
  for (let c = 0xa0; c <= 0xff; c++) a[c] = String.fromCharCode(c);
  a[0xa0] = ' ';
  a[0xad] = '-';
  return a;
})();

const MAC_ROMAN_HIGH = ('Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis atilde aring ccedilla eacute egrave ' +
  'ecircumflex edieresis iacute igrave icircumflex idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis ' +
  'dagger degree cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE Oslash ' +
  'infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ordmasculine Omega ae oslash ' +
  'questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis space Agrave Atilde Otilde OE oe ' +
  'endash emdash quotedblleft quotedblright quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl ' +
  'daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex ' +
  'apple Ograve Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron').split(' ');
const MAC_ROMAN = (() => { const a = asciiBase(); MAC_ROMAN_HIGH.forEach((n, i) => { a[0x80 + i] = glyphToUnicode(n); }); return a; })();

const STANDARD_HIGH = {
  0xa1: 'exclamdown', 0xa2: 'cent', 0xa3: 'sterling', 0xa4: 'fraction', 0xa5: 'yen', 0xa6: 'florin', 0xa7: 'section', 0xa8: 'currency', 0xa9: 'quotesingle',
  0xaa: 'quotedblleft', 0xab: 'guillemotleft', 0xac: 'guilsinglleft', 0xad: 'guilsinglright', 0xae: 'fi', 0xaf: 'fl', 0xb1: 'endash', 0xb2: 'dagger',
  0xb3: 'daggerdbl', 0xb4: 'periodcentered', 0xb6: 'paragraph', 0xb7: 'bullet', 0xb8: 'quotesinglbase', 0xb9: 'quotedblbase', 0xba: 'quotedblright',
  0xbb: 'guillemotright', 0xbc: 'ellipsis', 0xbd: 'perthousand', 0xbf: 'questiondown', 0xc1: 'grave', 0xc2: 'acute', 0xc3: 'circumflex', 0xc4: 'tilde',
  0xc5: 'macron', 0xc6: 'breve', 0xc7: 'dotaccent', 0xc8: 'dieresis', 0xca: 'ring', 0xcb: 'cedilla', 0xcd: 'hungarumlaut', 0xce: 'ogonek', 0xcf: 'caron',
  0xd0: 'emdash', 0xe1: 'AE', 0xe3: 'ordfeminine', 0xe8: 'Lslash', 0xe9: 'Oslash', 0xea: 'OE', 0xeb: 'ordmasculine', 0xf1: 'ae', 0xf5: 'dotlessi',
  0xf8: 'lslash', 0xf9: 'oslash', 0xfa: 'oe', 0xfb: 'germandbls'
};
const STANDARD = (() => {
  const a = asciiBase();
  a[0x27] = '’';
  a[0x60] = '‘';
  for (const [c, n] of Object.entries(STANDARD_HIGH)) a[Number(c)] = glyphToUnicode(n);
  return a;
})();

export const ENCODINGS = { WinAnsiEncoding: WIN_ANSI, MacRomanEncoding: MAC_ROMAN, StandardEncoding: STANDARD, PDFDocEncoding: WIN_ANSI };

// Text strings outside content streams (Info, outlines): UTF-16BE with a BOM, UTF-8 with a BOM, else PDFDocEncoding.
export function pdfTextString(bytes) {
  if (!bytes || !bytes.length) return '';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) { const c = Buffer.from(bytes.subarray(2, 2 + ((bytes.length - 2) & ~1))); c.swap16(); return c.toString('utf16le'); }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8');
  let s = '';
  for (const b of bytes) s += b < 0x20 ? (b === 9 || b === 10 || b === 13 ? String.fromCharCode(b) : '') : WIN_ANSI[b] ?? String.fromCharCode(b);
  return s;
}

const utf16be = (bytes) => {
  if (bytes.length === 1) return String.fromCharCode(bytes[0]);
  let s = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  return s;
};
const toInt = (bytes) => { let v = 0; for (const b of bytes) v = v * 256 + b; return v; };

/**
 * Parses a CMap (ToUnicode or an embedded encoding CMap).
 * @returns {{ ranges: Array<{ len: number, lo: number[], hi: number[] }>, uni: Map<string, string>, cid: Map<string, number>, cidRanges: Array<[number, number, number, number]> }}
 * Keys of the maps are `${byteLength}:${code}` so 1 and 2 byte codes do not collide.
 */
export function parseCMap(data) {
  const out = { ranges: [], uni: new Map(), cid: new Map(), cidRanges: [] };
  if (!data) return out;
  const lx = new Lexer(data);
  const stack = [];
  let entries = 0;
  for (;;) {
    const t = lx.value(false);
    if (t === EOF) break;
    if (!(t instanceof Cmd)) { stack.push(t); if (stack.length > 64) stack.shift(); continue; }
    const op = t.c;
    stack.length = 0;
    const until = (end, n, fn) => {
      const items = [];
      for (;;) {
        const v = lx.value(false);
        if (v === EOF) return;
        if (v instanceof Cmd) { if (v.c === end) break; continue; }
        items.push(v);
        if (items.length === n) { if (entries++ < 400000) fn(items); items.length = 0; }
      }
    };
    if (op === 'begincodespacerange') {
      until('endcodespacerange', 2, ([lo, hi]) => {
        if (lo instanceof PdfString && hi instanceof PdfString && lo.bytes.length === hi.bytes.length && lo.bytes.length >= 1 && lo.bytes.length <= 4) {
          out.ranges.push({ len: lo.bytes.length, lo: [...lo.bytes], hi: [...hi.bytes] });
        }
      });
    } else if (op === 'beginbfchar') {
      until('endbfchar', 2, ([src, dst]) => {
        if (!(src instanceof PdfString)) return;
        const key = `${src.bytes.length}:${toInt(src.bytes)}`;
        if (dst instanceof PdfString) out.uni.set(key, utf16be(dst.bytes));
        else if (dst instanceof Name) { const u = glyphToUnicode(dst.n); if (u !== null) out.uni.set(key, u); }
      });
    } else if (op === 'beginbfrange') {
      until('endbfrange', 3, ([lo, hi, dst]) => {
        if (!(lo instanceof PdfString) || !(hi instanceof PdfString)) return;
        const len = lo.bytes.length;
        const a = toInt(lo.bytes);
        const b = Math.min(toInt(hi.bytes), a + 65535);
        if (Array.isArray(dst)) {
          for (let c = a; c <= b && c - a < dst.length; c++) if (dst[c - a] instanceof PdfString) out.uni.set(`${len}:${c}`, utf16be(dst[c - a].bytes));
        } else if (dst instanceof PdfString) {
          const base = utf16be(dst.bytes);
          if (!base.length) return;
          const head = base.slice(0, -1);
          const last = base.charCodeAt(base.length - 1);
          for (let c = a; c <= b; c++) {
            const v = last + (c - a);
            // Past the end of a code unit the range continues as a code point (writers rely on it rarely).
            out.uni.set(`${len}:${c}`, head + (v <= 0xffff ? String.fromCharCode(v) : String.fromCodePoint(Math.min(v, 0x10ffff))));
          }
        }
      });
    } else if (op === 'begincidchar') {
      until('endcidchar', 2, ([src, cid]) => { if (src instanceof PdfString && typeof cid === 'number') out.cid.set(`${src.bytes.length}:${toInt(src.bytes)}`, cid); });
    } else if (op === 'begincidrange') {
      until('endcidrange', 3, ([lo, hi, cid]) => {
        if (lo instanceof PdfString && hi instanceof PdfString && typeof cid === 'number') out.cidRanges.push([lo.bytes.length, toInt(lo.bytes), toInt(hi.bytes), cid]);
      });
    }
  }
  return out;
}

// Reads the 'cmap' table of a TrueType or OpenType font and inverts it: glyph id to Unicode text.
export function trueTypeGlyphMap(font) {
  const map = new Map();
  try {
    if (!font || font.length < 12) return map;
    const numTables = font.readUInt16BE(4);
    let cmapOff = -1;
    for (let i = 0; i < numTables; i++) {
      const p = 12 + i * 16;
      if (p + 16 > font.length) break;
      if (font.toString('latin1', p, p + 4) === 'cmap') cmapOff = font.readUInt32BE(p + 8);
    }
    if (cmapOff < 0 || cmapOff + 4 > font.length) return map;
    const n = font.readUInt16BE(cmapOff + 2);
    const subs = [];
    for (let i = 0; i < n; i++) {
      const p = cmapOff + 4 + i * 8;
      if (p + 8 > font.length) break;
      subs.push({ pid: font.readUInt16BE(p), eid: font.readUInt16BE(p + 2), off: cmapOff + font.readUInt32BE(p + 4) });
    }
    const rank = (s) => (s.pid === 3 && s.eid === 10 ? 0 : s.pid === 0 ? 1 : s.pid === 3 && s.eid === 1 ? 2 : 9);
    subs.sort((a, b) => rank(a) - rank(b));
    const add = (gid, cp) => { if (gid && !map.has(gid) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) && (cp < 0xe000 || cp > 0xf8ff)) map.set(gid, String.fromCodePoint(cp)); };
    for (const s of subs) {
      if (rank(s) === 9 || s.off + 4 > font.length) continue;
      const format = font.readUInt16BE(s.off);
      if (format === 4) {
        const segX2 = font.readUInt16BE(s.off + 6);
        const ends = s.off + 14;
        const starts = ends + segX2 + 2;
        const deltas = starts + segX2;
        const offsets = deltas + segX2;
        for (let i = 0; i < segX2 / 2; i++) {
          const end = font.readUInt16BE(ends + i * 2);
          const start = font.readUInt16BE(starts + i * 2);
          const delta = font.readInt16BE(deltas + i * 2);
          const ro = font.readUInt16BE(offsets + i * 2);
          for (let c = start; c <= end && c !== 0xffff; c++) {
            let gid;
            if (ro === 0) gid = (c + delta) & 0xffff;
            else {
              const gp = offsets + i * 2 + ro + (c - start) * 2;
              if (gp + 2 > font.length) continue;
              gid = font.readUInt16BE(gp);
              if (gid) gid = (gid + delta) & 0xffff;
            }
            add(gid, c);
          }
        }
      } else if (format === 12) {
        const groups = font.readUInt32BE(s.off + 12);
        for (let i = 0; i < Math.min(groups, 100000); i++) {
          const p = s.off + 16 + i * 12;
          if (p + 12 > font.length) break;
          const a = font.readUInt32BE(p);
          const b = Math.min(font.readUInt32BE(p + 4), a + 65535);
          const g = font.readUInt32BE(p + 8);
          for (let c = a; c <= b; c++) add(g + (c - a), c);
        }
      }
      if (map.size) break;
    }
  } catch { /* a damaged font table gives what it had */ }
  return map;
}

// Widths (1/1000 em) of Helvetica for codes 32..126: an estimate for the standard fonts that PDFs may
// use without a /Widths array, so word gaps between separate show operators are measured sensibly.
const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 222, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 278, 278, 278, 469, 556, 222, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556,
  500, 722, 500, 500, 500, 334, 260, 334, 584];

/**
 * A font as needed for text: decode(bytes) splits a string into codes and gives their Unicode text and
 * widths (in 1/1000 of the font size).
 */
export class PdfFont {
  /** @param {Dict} dict @param {(v: any) => any} resolve @param {(s: Stream) => Buffer|null} decode */
  constructor(dict, resolve, decode, warn) {
    this.warn = warn || (() => {});
    const g = (d, k) => (d instanceof Dict ? resolve(d.get(k)) : undefined);
    this.subtype = nameOf(g(dict, 'Subtype')) || 'Type1';
    this.composite = this.subtype === 'Type0';
    this.widths = new Map();
    this.defaultWidth = 0;
    this.hasWidths = false;
    this.vertical = false;
    this.unicodeless = false;
    const tu = g(dict, 'ToUnicode');
    this.toUnicode = tu instanceof Stream ? parseCMap(decode(tu)) : null;
    if (this.toUnicode && !this.toUnicode.uni.size) this.toUnicode = null;
    if (this.composite) {
      const enc = g(dict, 'Encoding');
      const encName = nameOf(enc) || '';
      this.vertical = /-V$/.test(encName);
      this.ucs2 = /^Uni.*-(UCS2|UTF16)-[HV]$/.test(encName);
      this.encCMap = enc instanceof Stream ? parseCMap(decode(enc)) : null;
      let desc = g(dict, 'DescendantFonts');
      if (Array.isArray(desc)) desc = resolve(desc[0]);
      if (desc instanceof Dict) {
        this.defaultWidth = typeof g(desc, 'DW') === 'number' ? g(desc, 'DW') : 1000;
        const w = g(desc, 'W');
        if (Array.isArray(w)) this.readCidWidths(w.map(resolve), resolve);
        const fd = g(desc, 'FontDescriptor');
        // No ToUnicode map: the embedded TrueType font's own cmap is the last way to Unicode.
        if (!this.toUnicode && !this.ucs2) {
          const ff = g(fd, 'FontFile2') || g(fd, 'FontFile3');
          if (ff instanceof Stream) {
            const gm = trueTypeGlyphMap(decode(ff));
            if (gm.size) {
              const c2g = g(desc, 'CIDToGIDMap');
              const table = c2g instanceof Stream ? decode(c2g) : null;
              this.gidMap = gm;
              this.cidToGid = table;
            }
          }
        }
      } else this.defaultWidth = 1000;
      this.ranges = this.toUnicode?.ranges.length ? this.toUnicode.ranges : this.encCMap?.ranges.length ? this.encCMap.ranges : [{ len: 2, lo: [0, 0], hi: [255, 255] }];
      // Without a ToUnicode map, a UCS-2 CMap or an embedded TrueType cmap there is no honest way from
      // glyph codes to letters (predefined CJK CMaps need large tables this reader does not carry).
      if (!this.toUnicode && !this.ucs2 && !this.gidMap) this.unicodeless = true;
    } else {
      const first = g(dict, 'FirstChar');
      const w = g(dict, 'Widths');
      if (Array.isArray(w)) {
        const f = typeof first === 'number' ? first : 0;
        w.forEach((x, i) => { const v = resolve(x); if (typeof v === 'number') this.widths.set(f + i, v); });
        this.hasWidths = this.widths.size > 0;
      }
      const fd = g(dict, 'FontDescriptor');
      const mw = g(fd, 'MissingWidth');
      this.defaultWidth = typeof mw === 'number' && mw > 0 ? mw : 500;
      const flags = g(fd, 'Flags') | 0;
      const symbolic = (flags & 4) !== 0 && (flags & 32) === 0;
      const base = (nameOf(g(dict, 'BaseFont')) || '').replace(/^[A-Z]{6}\+/, '');
      if (!this.hasWidths) {
        if (/courier|mono/i.test(base)) { this.defaultWidth = 600; this.hasWidths = true; } else if (!/symbol|dingbat/i.test(base)) {
          HELVETICA.forEach((v, i) => this.widths.set(32 + i, v));
          this.defaultWidth = 556;
        }
      }
      this.encoding = this.simpleEncoding(g(dict, 'Encoding'), symbolic, base, resolve);
      this.ranges = this.toUnicode?.ranges.length ? this.toUnicode.ranges : [{ len: 1, lo: [0], hi: [255] }];
      if (this.subtype === 'Type3') {
        const m = g(dict, 'FontMatrix');
        this.type3Scale = Array.isArray(m) && typeof resolve(m[0]) === 'number' ? resolve(m[0]) * 1000 : 1;
      }
    }
  }

  simpleEncoding(enc, symbolic, base, resolve) {
    let table;
    let diffs = null;
    const pick = (n) => ENCODINGS[n] || null;
    if (enc instanceof Name) table = pick(enc.n);
    else if (enc instanceof Dict) {
      table = pick(nameOf(resolve(enc.get('BaseEncoding'))));
      diffs = resolve(enc.get('Differences'));
    }
    if (!table) {
      if (/^(Symbol|ZapfDingbats)/i.test(base)) table = null;
      else if (symbolic && !diffs) table = null;
      else table = this.subtype === 'TrueType' ? WIN_ANSI : STANDARD;
    }
    // Symbolic fonts without an encoding: the codes are usually plain Latin 1.
    const out = table ? [...table] : Array.from({ length: 256 }, (_, i) => (i >= 32 ? WIN_ANSI[i] : null));
    if (Array.isArray(diffs)) {
      let code = 0;
      for (const d of diffs) {
        const v = resolve(d);
        if (typeof v === 'number') code = v | 0;
        else if (v instanceof Name) {
          if (code >= 0 && code < 256) {
            const u = glyphToUnicode(v.n);
            if (u !== null) out[code] = u;
            // Unknown names like "g31" or "cid12" leave the base entry; that is the best guess.
          }
          code++;
        }
      }
    }
    return out;
  }

  readCidWidths(w, resolve) {
    for (let i = 0; i < w.length;) {
      const a = w[i];
      const b = w[i + 1];
      if (typeof a !== 'number') { i++; continue; }
      if (Array.isArray(b)) {
        b.forEach((x, k) => { const v = resolve(x); if (typeof v === 'number') this.widths.set(a + k, v); });
        i += 2;
      } else if (typeof b === 'number' && typeof w[i + 2] === 'number') {
        for (let c = a; c <= b && c - a < 65536; c++) this.widths.set(c, w[i + 2]);
        i += 3;
      } else i++;
      if (this.widths.size > 200000) break;
    }
    this.hasWidths = this.widths.size > 0;
  }

  codeLength(bytes, i) {
    for (let len = 1; len <= 4; len++) {
      if (i + len > bytes.length) break;
      for (const r of this.ranges) {
        if (r.len !== len) continue;
        let ok = true;
        for (let k = 0; k < len; k++) { const b = bytes[i + k]; if (b < r.lo[k] || b > r.hi[k]) { ok = false; break; } }
        if (ok) return len;
      }
    }
    // No range matched: the shortest range length (the PDF rules say the same).
    let min = 4;
    for (const r of this.ranges) min = Math.min(min, r.len);
    return Math.min(min, bytes.length - i);
  }

  cidOf(len, code) {
    if (!this.encCMap) return code;
    const hit = this.encCMap.cid.get(`${len}:${code}`);
    if (hit !== undefined) return hit;
    for (const [l, a, b, c] of this.encCMap.cidRanges) if (l === len && code >= a && code <= b) return c + (code - a);
    return code;
  }

  /**
   * Splits a shown string into glyphs.
   * @returns {Array<{ text: string, width: number, space: boolean }>}
   */
  decode(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length;) {
      const len = this.composite ? this.codeLength(bytes, i) : 1;
      let code = 0;
      for (let k = 0; k < len; k++) code = code * 256 + bytes[i + k];
      i += len;
      let text = this.toUnicode ? this.toUnicode.uni.get(`${len}:${code}`) ?? (len === 1 ? this.toUnicode.uni.get(`2:${code}`) : undefined) : undefined;
      let wkey = code;
      if (this.composite) {
        const cid = this.cidOf(len, code);
        wkey = cid;
        if (text === undefined) {
          if (this.ucs2) text = String.fromCharCode(code);
          else if (this.gidMap) {
            const gid = this.cidToGid && this.cidToGid.length >= cid * 2 + 2 ? this.cidToGid.readUInt16BE(cid * 2) : cid;
            text = this.gidMap.get(gid);
          }
        }
        if (text === undefined) text = '';
      } else if (text === undefined) {
        text = this.encoding[code] ?? '';
      }
      const w = this.widths.get(wkey);
      out.push({ text, width: (w === undefined ? this.defaultWidth : w) * (this.type3Scale || 1), space: len === 1 && code === 32 });
    }
    return out;
  }
}
