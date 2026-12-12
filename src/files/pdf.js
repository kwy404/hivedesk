// PDF 1.4 writer and a small layout engine in plain JavaScript (no node: imports).
//
// Fonts: the standard 14 Type 1 fonts every PDF reader has (Times, Helvetica, Courier and their bold and
// italic faces) with WinAnsiEncoding, measured with the real AFM widths in src/files/afm.js. No font is
// embedded, so text outside code page 1252 falls back to plain ASCII (see src/files/winansi.js): Chinese,
// Japanese, Korean, Arabic and the like become "?" and Cyrillic and Greek are transliterated. The result
// carries a note when that happened so the caller can suggest DOCX or HTML instead.
//
// Layout: A4 or Letter pages, margins in cm, word wrap, left, centered, right or justified paragraphs,
// first line and hanging indents, line spacing, headings (kept with the next lines), bullet and numbered
// lists, tables with borders and a repeated header row, code blocks, quotes, rules, JPEG and PNG images
// (PNG without transparency or interlacing), page breaks, page numbers and running heads, bookmarks.
// Content streams are not compressed, so the text is searchable in the raw file and easy to test.
import { AFM } from './afm.js';
import { toWinAnsi } from './winansi.js';
import { parseInline, plainText } from './markdown.js';
import { latin1, concat, blockImage, utf8 } from './util.js';

export const CM = 72 / 2.54;
export const PAGE_SIZES = { A4: [595.28, 841.89], Letter: [612, 792] };

const FACES = {
  Times: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  Helvetica: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  Courier: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']
};

/** The family for a font name people use (Arial maps to Helvetica, which has the same widths). */
export function familyOf(name) {
  const n = String(name || '').toLowerCase();
  if (/times|serif(?!-)|georgia|garamond|cambria/.test(n) && !/sans/.test(n)) return 'Times';
  if (/courier|mono|consolas/.test(n)) return 'Courier';
  return 'Helvetica';
}

/** The standard font name for a family and style. */
export function fontName(family, bold, italic) {
  return (FACES[family] || FACES.Helvetica)[(bold ? 1 : 0) + (italic ? 2 : 0)];
}

function widthTable(font) {
  if (font.startsWith('Courier')) return null;
  if (font.startsWith('Helvetica')) return AFM[font.includes('Bold') ? 'Helvetica-Bold' : 'Helvetica'].w;
  return AFM[font].w;
}

/** Width in points of a WinAnsi binary string in a standard font. */
export function stringWidth(s, font, size) {
  const w = widthTable(font);
  if (!w) return s.length * 600 * size / 1000;
  let n = 0;
  for (let i = 0; i < s.length; i++) n += w[s.charCodeAt(i) - 32] || 0;
  return n * size / 1000;
}

/** Width in points of Unicode text in a family and style. */
export function measureText(text, family, size, bold = false, italic = false) {
  return stringWidth(toWinAnsi(text), fontName(family, bold, italic), size);
}

export const pdfStr = (s) => '(' + s.replace(/[\\()]/g, (c) => '\\' + c).replace(/\r/g, '\\r') + ')';
const num = (n) => (Math.round(n * 100) / 100).toString();
const cnum = (n) => (Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000).toString();

/** A number as PDF content stream text (two decimals). */
export const pdfNum = num;

/** [r, g, b] in 0..1 of a gray level (0 black, 1 white), '#RGB', '#RRGGBB' or an [r, g, b] array. */
export function toRgb(c) {
  if (typeof c === 'number') return [c, c, c];
  if (Array.isArray(c)) return c.slice(0, 3).map((v) => (v > 1 ? v / 255 : v));
  let h = String(c || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (x) => x + x);
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

/** The fill (or stroke) color operator of a color: a gray level, '#RRGGBB' or [r, g, b]. */
export function colorOp(c, stroke = false) {
  if (c == null) return '';
  if (typeof c === 'number') return `${cnum(c)} ${stroke ? 'G' : 'g'}`;
  return `${toRgb(c).map(cnum).join(' ')} ${stroke ? 'RG' : 'rg'}`;
}

/** A PDF text string: plain when ASCII, UTF-16BE with a byte order mark otherwise. */
function infoString(s) {
  s = String(s);
  if (/^[\x20-\x7e]*$/.test(s)) return pdfStr(s);
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/**
 * @typedef {{ text: string, b?: boolean, i?: boolean, code?: boolean, link?: string }} Run
 * @typedef {{
 *   size?: number, family?: string, lineSpacing?: number, align?: 'left'|'center'|'right'|'justify',
 *   indentLeft?: number, indentRight?: number, indentFirst?: number, before?: number, after?: number,
 *   bold?: boolean, italic?: boolean, marker?: string, markerWidth?: number, color?: any, fill?: any,
 *   lineHeight?: number, minLines?: number, markerColor?: any
 * }} ParaStyle   indents and spacing in points
 */

export class Layout {
  /**
   * @param {{
   *   page?: 'A4'|'Letter'|[number, number], margins?: { top?: number, right?: number, bottom?: number, left?: number },
   *   font?: string, size?: number, lineSpacing?: number,
   *   pageNumbers?: { position?: 'top-right'|'top-center'|'bottom-center'|'bottom-right', countFrom?: number, size?: number,
   *     offset?: number, prefix?: string, format?: (n: number) => string, runningHead?: string } | null,
   *   onPage?: (L: Layout, index: number) => void, decorate?: (L: Layout, index: number) => string[]
   * }} [o]  margins in cm; pageNumbers.offset is the distance from the page edge to the text, in cm.
   *   onPage draws the background of every new page (bands, sidebars); decorate returns extra drawing
   *   commands for a page when the file is written (headers and footers that need the page count).
   */
  constructor(o = {}) {
    const size = Array.isArray(o.page) ? o.page : PAGE_SIZES[o.page] || PAGE_SIZES.A4;
    this.pw = size[0];
    this.ph = size[1];
    const m = { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5, ...(o.margins || {}) };
    this.m = { top: m.top * CM, right: m.right * CM, bottom: m.bottom * CM, left: m.left * CM };
    this.family = familyOf(o.font || 'Helvetica');
    this.size = o.size || 11;
    this.lineSpacing = o.lineSpacing || 1.15;
    this.pageNumbers = o.pageNumbers === undefined ? { position: 'bottom-center' } : o.pageNumbers;
    this.showNumbers = true;
    this.pages = [];
    this.fontKeys = new Map();
    this.images = [];
    this.marks = [];
    this.stats = { lossy: 0, skippedImages: 0 };
    this.onPage = o.onPage || null;
    this.decorate = o.decorate || null;
    /** When set, the index of the page being written (columns flow back over pages already made). */
    this.at = null;
    this.newPage();
  }

  get contentWidth() { return this.pw - this.m.left - this.m.right; }
  get top() { return this.ph - this.m.top; }
  get bottom() { return this.m.bottom; }
  get page() { return this.pages[this.at ?? this.pages.length - 1]; }
  get pageIndex() { return this.at ?? this.pages.length - 1; }
  /** Space left on this page, in points. */
  get room() { return this.y - this.bottom; }

  /** Starts a new page; `show` decides if it shows its number (default: the current setting). */
  newPage(opts = {}) {
    this.y = this.top;
    this.fresh = true;
    if (this.at != null && this.at < this.pages.length - 1) { this.at++; return; }
    this.pages.push({ ops: [], show: opts.show ?? this.showNumbers });
    if (this.at != null) this.at = this.pages.length - 1;
    if (this.onPage) {
      this.onPage(this, this.pages.length - 1);
      this.fresh = true;
    }
  }

  /** A page break, unless the current page is still empty. */
  pageBreak() { if (!this.fresh) this.newPage(); }

  /** Moves to the next page when less than `h` points are left. */
  ensure(h) { if (!this.fresh && this.y - h < this.bottom - 0.01) this.newPage(); }

  /** The printed number of a page (counting from `countFrom`), or 0 before it. */
  numberOf(index) { return index - (this.pageNumbers?.countFrom || 0) + 1; }

  fontKey(name) {
    if (!this.fontKeys.has(name)) this.fontKeys.set(name, `F${this.fontKeys.size + 1}`);
    return this.fontKeys.get(name);
  }

  enc(text) { return toWinAnsi(text, this.stats); }

  op(s) { this.page.ops.push(s); this.fresh = false; }

  /** Draws a WinAnsi string at a baseline position. */
  drawString(s, x, y, font, size, tw = 0, color = 0) {
    if (!s) return;
    // Word spacing and the fill color are graphics state: they outlive ET, so set them on every change.
    const page = this.page;
    const fill = colorOp(color ?? 0);
    const state = `${(page.fill || '0 g') !== fill ? `${fill} ` : ''}${num(page.tw || 0) !== num(tw) ? `${num(tw)} Tw ` : ''}`;
    page.fill = fill;
    page.tw = tw;
    this.op(`BT ${state}/${this.fontKey(font)} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(y)} Tm ${pdfStr(s)} Tj ET`);
  }

  /** Draws Unicode text (one line, no wrap) with an alignment inside [x, x + w]. */
  text(str, x, y, { size = this.size, bold = false, italic = false, family = this.family, align = 'left', width = 0, color = 0 } = {}) {
    const font = fontName(family, bold, italic);
    const s = this.enc(str);
    const w = stringWidth(s, font, size);
    const at = align === 'right' ? x + width - w : align === 'center' ? x + (width - w) / 2 : x;
    this.drawString(s, at, y, font, size, 0, color);
    return w;
  }

  rule(x1, y1, x2, y2, width = 0.5, color = 0) {
    this.op(`q ${num(width)} w ${color ? `${colorOp(color, true)} ` : ''}${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S Q`);
  }

  rect(x, y, w, h, { fill = null, stroke = null, width = 0.5 } = {}) {
    const parts = ['q'];
    if (fill != null) parts.push(colorOp(fill));
    if (stroke != null) parts.push(`${colorOp(stroke, true)} ${num(width)} w`);
    parts.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re ${fill != null && stroke != null ? 'B' : fill != null ? 'f' : 'S'} Q`);
    this.op(parts.join(' '));
  }

  /** Splits runs into words and spaces measured in their fonts. */
  tokens(runs, st) {
    const size = st.size || this.size;
    const family = st.family || this.family;
    const items = [];
    let word = null;
    const endWord = () => { if (word) { items.push(word); word = null; } };
    for (const r of runs) {
      const code = !!r.code;
      const font = code ? fontName('Courier', !!(r.b || st.bold), false) : fontName(family, !!(r.b || st.bold), !!(r.i || st.italic));
      const fsize = code ? size * 0.92 : size;
      for (const piece of String(r.text).split(/( +|\n)/)) {
        if (!piece) continue;
        if (piece === '\n') { endWord(); items.push({ t: 'br' }); continue; }
        if (piece[0] === ' ') {
          endWord();
          if (items.length && items[items.length - 1].t === 'w') items.push({ t: 's', font, size: fsize, w: stringWidth(' ', font, fsize) });
          continue;
        }
        const s = this.enc(piece);
        if (!s) continue;
        if (!word) word = { t: 'w', parts: [], w: 0 };
        const last = word.parts[word.parts.length - 1];
        const w = stringWidth(s, font, fsize);
        if (last && last.font === font && last.size === fsize) { last.s += s; last.w += w; } else word.parts.push({ s, font, size: fsize, w });
        word.w += w;
      }
    }
    endWord();
    return items;
  }

  /** Greedy line breaking: lines of { words: [{ parts, w, space }], w, forced }. */
  breakLines(items, firstWidth, width) {
    const lines = [];
    let line = { words: [], w: 0 };
    let space = null;
    const avail = () => (lines.length ? width : firstWidth);
    const close = (forced) => { line.forced = forced; lines.push(line); line = { words: [], w: 0 }; space = null; };
    for (const it of items) {
      if (it.t === 'br') { close(true); continue; }
      if (it.t === 's') { space = it; continue; }
      const sw = line.words.length && space ? space.w : 0;
      if (line.words.length && line.w + sw + it.w > avail() + 0.01) close(false);
      if (!line.words.length && it.w > avail()) {
        // A word longer than the line: split it by characters.
        let rest = it.parts.map((p) => ({ ...p }));
        while (rest.length) {
          const chunk = { t: 'w', parts: [], w: 0 };
          const max = avail() - (line.words.length ? line.w : 0);
          while (rest.length) {
            const p = rest[0];
            let n = 0;
            let w = 0;
            while (n < p.s.length) {
              const cw = stringWidth(p.s[n], p.font, p.size);
              if (chunk.w + w + cw > max && (chunk.w + w > 0)) break;
              w += cw; n++;
            }
            if (n === p.s.length) { chunk.parts.push(p); chunk.w += p.w; rest.shift(); continue; }
            chunk.parts.push({ ...p, s: p.s.slice(0, n), w }); chunk.w += w;
            rest[0] = { ...p, s: p.s.slice(n), w: p.w - w };
            break;
          }
          line.words.push({ ...chunk, space: null });
          line.w += chunk.w;
          if (rest.length) close(false);
        }
        space = null;
        continue;
      }
      line.words.push({ ...it, space: line.words.length ? space : null });
      line.w += (line.words.length > 1 && space ? space.w : 0) + it.w;
      space = null;
    }
    if (line.words.length || !lines.length) close(true);
    return lines;
  }

  /** Draws one line; `extra` is added to every space (justification). */
  drawLine(line, x, base, extra, gray) {
    let cx = x;
    let seg = null;
    const flush = () => {
      if (!seg) return;
      const spaces = (seg.s.match(/ /g) || []).length;
      this.drawString(seg.s, seg.x, base, seg.font, seg.size, extra, gray);
      cx = seg.x + seg.w + extra * spaces;
      seg = null;
    };
    for (const word of line.words) {
      const parts = word.space ? [{ s: ' ', font: word.space.font, size: word.space.size, w: word.space.w }, ...word.parts] : word.parts;
      for (const p of parts) {
        if (seg && seg.font === p.font && seg.size === p.size) { seg.s += p.s; seg.w += p.w; continue; }
        flush();
        seg = { s: p.s, font: p.font, size: p.size, w: p.w, x: cx };
      }
    }
    flush();
  }

  lineHeightOf(st) {
    return st.lineHeight || (st.size || this.size) * 1.15 * (st.lineSpacing || this.lineSpacing);
  }

  /** The lines and line height a paragraph would take. */
  plan(runs, st = {}) {
    const avail = this.contentWidth - (st.indentLeft || 0) - (st.indentRight || 0);
    const first = st.indentFirst || 0;
    const lines = this.breakLines(this.tokens(runs, st), avail - first, avail);
    return { lines, lh: this.lineHeightOf(st), avail, first };
  }

  /** Height in points a paragraph takes (spacing included). */
  measure(runs, st = {}) {
    const p = this.plan(runs, st);
    return p.lines.length * p.lh + (st.before || 0) + (st.after || 0);
  }

  /**
   * Lays out a paragraph of runs (or plain text) at the cursor, breaking pages between lines.
   * @param {Run[]|string} runs
   * @param {ParaStyle} [st]
   */
  paragraph(runs, st = {}) {
    if (typeof runs === 'string') runs = [{ text: runs }];
    const { lines, lh, avail, first } = this.plan(runs, st);
    const size = st.size || this.size;
    if (!this.fresh) this.y -= st.before || 0;
    // Keep at least two lines (or the whole paragraph) together at the bottom of a page.
    this.ensure(Math.min(lines.length, st.minLines || 2) * lh);
    const left = this.m.left + (st.indentLeft || 0);
    lines.forEach((line, n) => {
      if (this.y - lh < this.bottom - 0.01 && !this.fresh) this.newPage();
      const base = this.y - lh + size * 0.26;
      const x0 = left + (n === 0 ? first : 0);
      const width = avail - (n === 0 ? first : 0);
      const last = line.forced || n === lines.length - 1;
      const spaces = line.words.filter((w) => w.space).length;
      const align = st.align || 'left';
      let x = x0;
      let extra = 0;
      if (align === 'center') x = x0 + (width - line.w) / 2;
      else if (align === 'right') x = x0 + width - line.w;
      else if (align === 'justify' && !last && spaces) extra = (width - line.w) / spaces;
      if (st.fill != null) this.rect(this.m.left + (st.indentLeft || 0) - 4, this.y - lh, avail + 8, lh, { fill: st.fill });
      if (n === 0 && st.marker) {
        const mfont = fontName(st.family || this.family, !!st.bold, false);
        const ms = this.enc(st.marker);
        this.drawString(ms, left - (st.markerWidth || 14), base, mfont, size, 0, st.markerColor ?? st.color ?? 0);
      }
      this.drawLine(line, x, base, extra, st.color || 0);
      this.y -= lh;
    });
    this.y -= st.after || 0;
    this.fresh = false;
  }

  /**
   * One table of contents line: the text, dot leaders and the page label at the right margin.
   * @param {Run[]} runs
   * @param {string} label
   * @param {ParaStyle} [st]
   */
  tocEntry(runs, label, st = {}) {
    const size = st.size || this.size;
    const font = fontName(st.family || this.family, !!st.bold, false);
    const lab = this.enc(label);
    const lw = stringWidth(lab, font, size);
    const dot = stringWidth('.', font, size);
    const avail = this.contentWidth - (st.indentLeft || 0);
    const lines = this.breakLines(this.tokens(runs, st), avail - lw - 4 * dot, avail - lw - 4 * dot);
    const lh = this.lineHeightOf(st);
    if (!this.fresh) this.y -= st.before || 0;
    this.ensure(Math.min(lines.length, 2) * lh);
    const left = this.m.left + (st.indentLeft || 0);
    lines.forEach((line, n) => {
      if (this.y - lh < this.bottom - 0.01 && !this.fresh) this.newPage();
      const base = this.y - lh + size * 0.26;
      this.drawLine(line, left, base, 0, 0);
      if (n === lines.length - 1) {
        const start = left + line.w + dot;
        const end = this.pw - this.m.right - lw - dot;
        const count = Math.max(0, Math.floor((end - start) / dot));
        if (count) this.drawString('.'.repeat(count), end - count * dot, base, font, size);
        this.drawString(lab, this.pw - this.m.right - lw, base, font, size);
      }
      this.y -= lh;
    });
    this.y -= st.after || 0;
    this.fresh = false;
  }

  /** Vertical space (ignored at the top of a page). */
  space(pt) { if (!this.fresh) this.y -= pt; }

  /** Moves the cursor to a distance from the top edge of the page (points). */
  moveTo(fromTop) { this.y = this.ph - fromTop; }

  /** Records a heading for the outline and the table of contents. */
  mark(text, level, skipToc = false) { this.marks.push({ text, level, page: this.pageIndex, y: this.y, skipToc }); }

  /**
   * A table of runs with borders; the header row repeats after a page break.
   * @param {Run[][][]} rows   rows of cells of runs
   * @param {{ header?: boolean, size?: number, align?: Array<string|null>, indentLeft?: number, lineSpacing?: number, widths?: number[],
   *   style?: { headFill?: any, headColor?: any, color?: any, stroke?: any, zebra?: any, rules?: 'grid'|'lines', boldFirst?: boolean } }} [o]
   *   style colors are gray levels or '#RRGGBB'; rules 'lines' draws only horizontal rules
   */
  table(rows, o = {}) {
    if (!rows.length) return;
    const size = o.size || Math.max(8, this.size - 1);
    const pad = 4;
    const cols = Math.max(...rows.map((r) => r.length));
    const avail = this.contentWidth - (o.indentLeft || 0);
    const st = { size, lineSpacing: o.lineSpacing || 1.0 };
    const nat = new Array(cols).fill(2 * pad + 12);
    const min = new Array(cols).fill(2 * pad + 12);
    rows.forEach((r, ri) => r.forEach((cell, c) => {
      const items = this.tokens(cell, { ...st, bold: o.header && ri === 0 });
      let total = 0;
      for (const it of items) {
        if (it.t === 'w') { min[c] = Math.max(min[c], Math.min(it.w, avail / 2) + 2 * pad); total += it.w; } else if (it.t === 's') total += it.w;
      }
      nat[c] = Math.max(nat[c], total + 2 * pad);
    }));
    let widths;
    if (o.widths) {
      const sum = o.widths.reduce((a, b) => a + b, 0);
      widths = o.widths.map((w) => (w / sum) * avail);
    } else {
      const sn = nat.reduce((a, b) => a + b, 0);
      if (sn <= avail) widths = nat.map((w) => w + ((avail - sn) * w) / sn);
      else {
        let sm = min.reduce((a, b) => a + b, 0);
        const base = sm > avail ? min.map((w) => (w * avail) / sm) : min.slice();
        sm = base.reduce((a, b) => a + b, 0);
        const extra = nat.map((w, c) => Math.max(0, w - base[c]));
        const se = extra.reduce((a, b) => a + b, 0) || 1;
        widths = base.map((w, c) => w + ((avail - sm) * extra[c]) / se);
      }
    }
    const lh = this.lineHeightOf(st);
    const planRow = (r, ri) => {
      const cells = widths.map((w, c) => {
        const bold = o.header && ri === 0;
        const lines = this.breakLines(this.tokens(r[c] || [], { ...st, bold }), w - 2 * pad, w - 2 * pad);
        return { lines, w };
      });
      return { cells, h: Math.max(...cells.map((c) => c.lines.length)) * lh + 2 * pad, header: o.header && ri === 0, ri };
    };
    const ts = o.style || {};
    const planned = rows.map(planRow);
    const x0 = this.m.left + (o.indentLeft || 0);
    const drawRow = (row) => {
      if (this.y - row.h < this.bottom - 0.01 && !this.fresh) {
        this.newPage();
        if (o.header && !row.header) drawRow(planned[0]);
      }
      let x = x0;
      const band = row.header ? ts.headFill ?? 0.92 : ts.zebra != null && (row.ri - (o.header ? 1 : 0)) % 2 === 1 ? ts.zebra : null;
      if (ts.rules === 'lines') {
        if (band != null) this.rect(x0, this.y - row.h, widths.reduce((a, b) => a + b, 0), row.h, { fill: band });
        this.rule(x0, this.y - row.h, x0 + widths.reduce((a, b) => a + b, 0), this.y - row.h, row.header ? 0.9 : 0.5, ts.stroke ?? 0.75);
      }
      row.cells.forEach((cell, c) => {
        if (ts.rules !== 'lines') this.rect(x, this.y - row.h, cell.w, row.h, { fill: band, stroke: ts.stroke ?? 0.35, width: 0.5 });
        const align = row.header ? 'left' : (o.align || [])[c] || 'left';
        cell.lines.forEach((line, n) => {
          const base = this.y - pad - (n + 1) * lh + size * 0.26;
          const inner = cell.w - 2 * pad;
          const lx = align === 'right' ? x + pad + inner - line.w : align === 'center' ? x + pad + (inner - line.w) / 2 : x + pad;
          this.drawLine(line, lx, base, 0, row.header ? ts.headColor ?? 0 : ts.color ?? 0);
        });
        x += cell.w;
      });
      this.y -= row.h;
    };
    this.ensure(planned[0].h + (planned[1]?.h || 0));
    planned.forEach(drawRow);
    this.fresh = false;
  }

  /**
   * Places a JPEG or PNG image scaled to fit; returns false when the image kind is not supported.
   * @param {Uint8Array} data
   * @param {{ type: string, width: number, height: number }} info
   * @param {{ width?: number, align?: 'left'|'center', indentLeft?: number }} [o] width in points
   */
  image(data, info, o = {}) {
    const xo = this.imageObject(data, info);
    if (!xo) { this.stats.skippedImages++; return false; }
    const maxW = this.contentWidth - (o.indentLeft || 0);
    let w = Math.min(o.width || info.width * 0.75, maxW);
    let h = (w * info.height) / info.width;
    const maxH = this.top - this.bottom;
    if (h > maxH) { h = maxH; w = (h * info.width) / info.height; }
    this.ensure(h);
    const x = o.align === 'left' ? this.m.left + (o.indentLeft || 0) : this.m.left + (o.indentLeft || 0) + (maxW - w) / 2;
    this.op(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.y - h)} cm /${xo.key} Do Q`);
    this.y -= h;
    return true;
  }

  imageObject(data, info) {
    const found = this.images.find((i) => i.data === data);
    if (found) return found;
    let obj = null;
    if (info.type === 'jpeg') {
      const cs = info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      obj = { dict: `/Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent ${info.bits || 8} /Filter /DCTDecode${info.components === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''}`, stream: data };
    } else if (info.type === 'png' && !info.interlace && info.bits === 8 && [0, 2, 3].includes(info.colorType)) {
      const idat = [];
      let palette = null;
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let p = 8; p + 8 <= data.length;) {
        const len = dv.getUint32(p);
        const type = String.fromCharCode(...data.subarray(p + 4, p + 8));
        const body = data.subarray(p + 8, p + 8 + len);
        if (type === 'IDAT') idat.push(body);
        if (type === 'PLTE') palette = body;
        if (type === 'IEND') break;
        p += 12 + len;
      }
      const colors = info.colorType === 2 ? 3 : 1;
      let cs = info.colorType === 2 ? '/DeviceRGB' : '/DeviceGray';
      if (info.colorType === 3) {
        if (!palette) return null;
        cs = `[/Indexed /DeviceRGB ${palette.length / 3 - 1} <${Array.from(palette, (b) => b.toString(16).padStart(2, '0')).join('')}>]`;
      }
      obj = { dict: `/Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${info.width} >>`, stream: concat(idat) };
    }
    if (!obj) return null;
    const img = { ...obj, data, key: `Im${this.images.length + 1}` };
    this.images.push(img);
    return img;
  }

  /** Page number and running head drawing commands for one page. */
  decorations(index) {
    const pn = this.pageNumbers;
    const page = this.pages[index];
    if (!pn || !page.show) return [];
    const n = this.numberOf(index);
    if (n < 1) return [];
    const size = pn.size || 10;
    const font = fontName(this.family, false, false);
    const label = this.enc(pn.format ? pn.format(n) : `${pn.prefix || ''}${n}`);
    const w = stringWidth(label, font, size);
    const pos = pn.position || 'bottom-center';
    const off = (pn.offset ?? 1.25) * CM;
    const y = pos.startsWith('top') ? this.ph - off - size * 0.75 : off;
    const x = pos.endsWith('right') ? this.pw - this.m.right - w : (this.pw - w) / 2;
    const out = [`0 g 0 Tw BT /${this.fontKey(font)} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(y)} Tm ${pdfStr(label)} Tj ET`];
    if (pn.runningHead) out.push(`BT /${this.fontKey(font)} ${num(size)} Tf 1 0 0 1 ${num(this.m.left)} ${num(y)} Tm ${pdfStr(this.enc(pn.runningHead))} Tj ET`);
    return out;
  }

  /**
   * The PDF file.
   * @param {{ title?: string, author?: string, subject?: string, keywords?: string, lang?: string, date?: Date }} [meta]
   * @returns {Uint8Array}
   */
  toPdf(meta = {}) {
    const decor = this.pages.map((_, i) => [...this.decorations(i), ...(this.decorate ? this.decorate(this, i) : [])]);
    const objs = [];
    const alloc = () => { objs.push(null); return objs.length; };
    const catalog = alloc();
    const pagesId = alloc();
    const info = alloc();
    const fontIds = new Map();
    for (const [name, key] of this.fontKeys) {
      const id = alloc();
      fontIds.set(key, id);
      objs[id - 1] = [`<< /Type /Font /Subtype /Type1 /BaseFont /${name}${name.startsWith('Symbol') ? '' : ' /Encoding /WinAnsiEncoding'} >>`];
    }
    const imgIds = new Map();
    for (const img of this.images) {
      const id = alloc();
      imgIds.set(img.key, id);
      objs[id - 1] = [`<< /Type /XObject /Subtype /Image ${img.dict} /Length ${img.stream.length} >>\nstream\n`, img.stream, '\nendstream'];
    }
    const fontRes = [...fontIds].map(([k, id]) => `/${k} ${id} 0 R`).join(' ');
    const imgRes = [...imgIds].map(([k, id]) => `/${k} ${id} 0 R`).join(' ');
    const pageIds = [];
    this.pages.forEach((p, i) => {
      const pid = alloc();
      const cid = alloc();
      pageIds.push(pid);
      const content = latin1([...p.ops, ...decor[i]].join('\n'));
      objs[cid - 1] = [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream'];
      objs[pid - 1] = [`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(this.pw)} ${num(this.ph)}] /Resources << /ProcSet [/PDF /Text${imgRes ? ' /ImageB /ImageC /ImageI' : ''}] /Font << ${fontRes} >>${imgRes ? ` /XObject << ${imgRes} >>` : ''} >> /Contents ${cid} 0 R >>`];
    });
    objs[pagesId - 1] = [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`];
    // Bookmarks from the headings.
    let outlines = '';
    if (this.marks.length) {
      const root = alloc();
      const nodes = this.marks.map((m) => ({ ...m, id: alloc(), kids: [] }));
      const stack = [{ level: 0, id: root, kids: [] }];
      for (const n of nodes) {
        while (stack.length > 1 && stack[stack.length - 1].level >= n.level) stack.pop();
        n.parent = stack[stack.length - 1];
        n.parent.kids.push(n);
        stack.push(n);
      }
      const count = (n) => n.kids.reduce((a, k) => a + 1 + count(k), 0);
      const write = (n) => {
        n.kids.forEach((k, i) => {
          const parts = [`/Title ${infoString(plainText(k.text))}`, `/Parent ${n.id} 0 R`, `/Dest [${pageIds[k.page]} 0 R /XYZ 0 ${num(k.y)} 0]`];
          if (i > 0) parts.push(`/Prev ${n.kids[i - 1].id} 0 R`);
          if (i < n.kids.length - 1) parts.push(`/Next ${n.kids[i + 1].id} 0 R`);
          if (k.kids.length) parts.push(`/First ${k.kids[0].id} 0 R /Last ${k.kids[k.kids.length - 1].id} 0 R /Count ${-count(k)}`);
          objs[k.id - 1] = [`<< ${parts.join(' ')} >>`];
          write(k);
        });
      };
      const top = stack[0];
      write(top);
      objs[root - 1] = [`<< /Type /Outlines /First ${top.kids[0].id} 0 R /Last ${top.kids[top.kids.length - 1].id} 0 R /Count ${count(top)} >>`];
      outlines = ` /Outlines ${root} 0 R`;
    }
    const lang = meta.lang ? ` /Lang ${infoString(meta.lang)}` : '';
    objs[catalog - 1] = [`<< /Type /Catalog /Pages ${pagesId} 0 R${outlines}${lang}${outlines ? ' /PageMode /UseNone' : ''} >>`];
    const d = meta.date || new Date();
    const pad = (v) => String(v).padStart(2, '0');
    const date = `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const infoParts = [`/Producer (hivedesk)`, `/Creator (hivedesk)`, `/CreationDate (${date})`];
    for (const k of ['title', 'author', 'subject', 'keywords']) if (meta[k]) infoParts.push(`/${k[0].toUpperCase() + k.slice(1)} ${infoString(meta[k])}`);
    objs[info - 1] = [`<< ${infoParts.join(' ')} >>`];

    const chunks = [latin1('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
    let offset = chunks[0].length;
    const offsets = [];
    objs.forEach((parts, i) => {
      offsets.push(offset);
      const body = concat([latin1(`${i + 1} 0 obj\n`), ...parts.map((p) => (typeof p === 'string' ? latin1(p) : p)), latin1('\nendobj\n')]);
      chunks.push(body);
      offset += body.length;
    });
    const idHex = Array.from(utf8(`${date}${meta.title || ''}${objs.length}${offset}`).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('').padEnd(32, '0');
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    chunks.push(latin1(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${offset}\n%%EOF\n`));
    return concat(chunks);
  }
}

/**
 * @typedef {{
 *   font?: string, size?: number, lineSpacing?: number, page?: 'A4'|'Letter',
 *   margins?: { top: number, right: number, bottom: number, left: number },
 *   paragraph?: { align?: string, indentFirst?: number, before?: number, after?: number },
 *   headings?: Array<{ size?: number, bold?: boolean, italic?: boolean, align?: string, before?: number, after?: number, pageBreak?: boolean, lineSpacing?: number } | null>,
 *   quote?: { indentLeft?: number, size?: number, lineSpacing?: number, italic?: boolean, align?: string, after?: number },
 *   list?: { indent?: number }, table?: { size?: number }, code?: { size?: number },
 *   pageNumbers?: object | null
 * }} Theme   indents in cm, spacing in points
 */

/** The theme for chat documents: clean, neutral, readable. */
export const DEFAULT_THEME = Object.freeze({
  font: 'Helvetica',
  size: 11,
  lineSpacing: 1.2,
  page: 'A4',
  margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 },
  paragraph: { align: 'left', indentFirst: 0, before: 0, after: 7 },
  headings: [null,
    { size: 20, bold: true, before: 0, after: 10 },
    { size: 15, bold: true, before: 14, after: 6 },
    { size: 12.5, bold: true, before: 12, after: 4 },
    { size: 11, bold: true, before: 10, after: 4 },
    { size: 11, bold: true, italic: true, before: 8, after: 3 },
    { size: 11, italic: true, before: 8, after: 3 }],
  quote: { indentLeft: 1, italic: true, after: 7 },
  list: { indent: 0.63 },
  table: {},
  code: {},
  pageNumbers: { position: 'bottom-center', size: 9 }
});

/** Merges a partial theme over the default one (one level deep, headings by index). */
export function mergeTheme(theme = {}) {
  const t = { ...DEFAULT_THEME, ...theme };
  for (const k of ['margins', 'paragraph', 'quote', 'list', 'table', 'code']) t[k] = { ...DEFAULT_THEME[k], ...(theme[k] || {}) };
  t.headings = DEFAULT_THEME.headings.map((h, i) => (h ? { ...h, ...((theme.headings || [])[i] || {}) } : null));
  return t;
}

const BULLETS = ['•', '-', '·'];

/**
 * Renders document blocks on a layout with a theme.
 * @param {Layout} L
 * @param {object[]} blocks
 * @param {Theme} theme
 * @param {{ indent?: number, size?: number, italic?: boolean, lineSpacing?: number, align?: string, level?: number, indentFirst?: number, after?: number }} [ctx]
 */
export function renderBlocks(L, blocks, theme, ctx = {}) {
  const t = theme;
  const indent = ctx.indent || 0;
  const para = (extra = {}) => ({
    size: ctx.size || t.size,
    lineSpacing: ctx.lineSpacing || t.lineSpacing,
    align: ctx.align || t.paragraph.align,
    indentLeft: indent,
    indentFirst: (ctx.indentFirst ?? t.paragraph.indentFirst ?? 0) * CM,
    before: t.paragraph.before || 0,
    after: ctx.after ?? t.paragraph.after ?? 0,
    italic: ctx.italic,
    ...extra
  });
  for (const b of blocks) {
    switch (b.type) {
      case 'heading': {
        const h = t.headings[Math.min(6, Math.max(1, b.level || 1))] || {};
        if (h.pageBreak) L.pageBreak();
        const st = { size: h.size || t.size, bold: h.bold, italic: h.italic, align: h.align || 'left', lineSpacing: h.lineSpacing || 1.0, before: h.before || 0, after: h.after || 0, indentLeft: indent };
        const runs = parseInline(b.text);
        const bodyLine = (t.size * 1.15 * t.lineSpacing);
        if (!L.fresh) L.space(st.before);
        L.ensure(L.measure(runs, { ...st, before: 0 }) + 2 * bodyLine);
        if (b.mark !== false) L.mark(b.text, b.level || 1, b.toc === false);
        L.paragraph(runs, { ...st, before: 0 });
        break;
      }
      case 'paragraph':
        L.paragraph(parseInline(b.text), para({
          ...(b.align ? { align: b.align, indentFirst: b.align === 'center' || b.align === 'right' ? 0 : para().indentFirst } : {}),
          // A paragraph's own line spacing (a multiple) and first line indent (cm), from the document editor.
          ...(b.lineSpacing > 0 ? { lineSpacing: b.lineSpacing } : {}),
          ...(b.indentFirst > 0 && b.align !== 'center' && b.align !== 'right' ? { indentFirst: b.indentFirst * CM } : {})
        }));
        break;
      case 'list': {
        const level = ctx.level || 0;
        const step = (t.list.indent || 0.63) * CM;
        b.items.forEach((it, n) => {
          const marker = b.ordered ? `${(b.start || 1) + n}.` : BULLETS[level % BULLETS.length];
          const markerWidth = b.ordered ? Math.max(step, stringWidth(L.enc(marker) + '  ', fontName(L.family, false, false), ctx.size || t.size)) : step * 0.7;
          L.paragraph(parseInline(it.text), para({ indentLeft: indent + (b.ordered ? markerWidth : step), indentFirst: 0, marker, markerWidth, after: it.children ? 2 : (n === b.items.length - 1 ? (ctx.after ?? t.paragraph.after ?? 0) : 2), align: (ctx.align || t.paragraph.align) === 'justify' ? 'justify' : 'left' }));
          if (it.children) renderBlocks(L, it.children, t, { ...ctx, indent: indent + step, level: level + 1, indentFirst: 0 });
        });
        break;
      }
      case 'table': {
        const rows = [b.header, ...(b.rows || [])].filter(Boolean).map((r) => r.map((c) => parseInline(String(c ?? ''))));
        if (!L.fresh) L.space(4);
        L.table(rows, { header: !!b.header, align: b.align, indentLeft: indent, size: t.table.size || Math.max(8, (ctx.size || t.size) - 1) });
        L.space(t.paragraph.after || 8);
        break;
      }
      case 'quote': {
        const q = t.quote || {};
        renderBlocks(L, b.blocks || [{ type: 'paragraph', text: b.text || '' }], t, {
          ...ctx, indent: indent + (q.indentLeft ?? 1) * CM, size: q.size || ctx.size, italic: q.italic, lineSpacing: q.lineSpacing || ctx.lineSpacing, align: q.align || ctx.align, indentFirst: 0, after: q.after
        });
        break;
      }
      case 'code': {
        const size = t.code.size || Math.max(7, (ctx.size || t.size) - 2);
        if (!L.fresh) L.space(2);
        const lines = String(b.text || '').split('\n');
        lines.forEach((line, n) => L.paragraph([{ text: line.replace(/ /g, ' ') || ' ', code: true }], { size: size / 0.92, lineSpacing: 1.0, lineHeight: size * 1.35, indentLeft: indent + 4, indentRight: 4, fill: 0.95, after: n === lines.length - 1 ? 8 : 0, minLines: 1 }));
        break;
      }
      case 'hr':
        L.space(6);
        L.ensure(8);
        L.rule(L.m.left + indent, L.y, L.pw - L.m.right, L.y, 0.5, 0.6);
        L.y -= 10;
        L.fresh = false;
        break;
      case 'pagebreak':
        L.pageBreak();
        break;
      case 'toc': {
        const title = b.title ?? ctx.tocTitle ?? 'Contents';
        const h = t.headings[1] || {};
        if (title) L.paragraph([{ text: title, b: true }], { size: h.size || t.size, align: t.tocTitleAlign || 'left', lineSpacing: 1.0, after: 12 });
        for (const e of ctx.toc || []) {
          L.tocEntry(parseInline(e.text), String(e.page), { size: ctx.size || t.size, lineSpacing: t.lineSpacing, bold: e.level === 1 && t.tocBoldTop !== false, indentLeft: t.tocIndent === false ? 0 : (e.level - 1) * 0.6 * CM, after: 2 });
        }
        L.space(8);
        break;
      }
      case 'image': {
        const img = blockImage(b);
        const ok = img && L.image(img.data, img.info, { width: b.width ? b.width * CM : undefined, indentLeft: indent });
        if (!ok) L.paragraph([{ text: `[${b.alt || 'image'}]`, i: true }], para({ align: 'center', indentFirst: 0 }));
        else L.space(6);
        break;
      }
      default:
        if (b.text) L.paragraph(parseInline(String(b.text)), para());
    }
  }
}

/**
 * A PDF from a document with a theme.
 * @param {{ title?: string, blocks: object[] }} doc
 * @param {{ theme?: Theme, meta?: object }} [opts]
 * @returns {{ bytes: Uint8Array, pages: number, notes: string[] }}
 */
export function documentPdf(doc, opts = {}) {
  const t = mergeTheme(opts.theme);
  const L = layoutWithToc(doc.blocks, (toc) => {
    const lay = new Layout({ page: t.page, margins: t.margins, font: t.font, size: t.size, lineSpacing: t.lineSpacing, pageNumbers: t.pageNumbers });
    renderBlocks(lay, doc.blocks, t, { toc, tocTitle: opts.tocTitle });
    return lay;
  });
  const bytes = L.toPdf({ title: doc.title, ...(opts.meta || {}) });
  return { bytes, pages: L.pages.length, notes: layoutNotes(L), toc: tocFromMarks(L) };
}

/** The headings of blocks (top level, up to a depth) as table of contents entries with a placeholder page. */
export function headingsOf(blocks, depth = 3) {
  return blocks.filter((b) => b.type === 'heading' && b.level <= depth && b.toc !== false).map((b) => ({ text: b.text, level: b.level, page: '00' }));
}

/** Table of contents entries from the headings a layout recorded (page labels counted like the page numbers). */
export function tocFromMarks(L, depth = 3) {
  return L.marks.filter((m) => m.level <= depth && !m.skipToc).map((m) => ({ text: m.text, level: m.level, page: String(L.numberOf(m.page)) }));
}

/**
 * Lays out until the table of contents page labels are stable (two passes, at most three).
 * @param {object[]} blocks
 * @param {(toc: Array<{ text: string, level: number, page: string }>|null) => Layout} build
 */
export function layoutWithToc(blocks, build, depth = 3) {
  if (!blocks.some((b) => b.type === 'toc')) return build(null);
  let toc = headingsOf(blocks, depth);
  let L = null;
  for (let pass = 0; pass < 3; pass++) {
    L = build(toc);
    const next = tocFromMarks(L, depth);
    if (JSON.stringify(next) === JSON.stringify(toc)) break;
    toc = next;
  }
  return L;
}

/** Honest notes about what the PDF could not keep. */
export function layoutNotes(L) {
  const notes = [];
  if (L.stats.lossy) notes.push('pdf_fallback_chars');
  if (L.stats.skippedImages) notes.push('pdf_skipped_images');
  return notes;
}
