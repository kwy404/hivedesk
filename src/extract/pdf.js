// A best effort PDF text extractor with no dependencies (node:zlib inflates, node:crypto decrypts).
// Reads xref tables and xref streams (with /Prev chains, hybrid files and object streams), rebuilds the
// object index by scanning when the xref is missing or wrong, walks the page tree in order with
// inherited resources, runs the text operators of content streams and form XObjects, maps glyphs to
// Unicode through ToUnicode CMaps or encodings, and lays the text out in lines and paragraphs.
// It never throws on malformed input: it returns what it found plus warnings.
import { Lexer, Cmd, Name, Ref, Dict, Stream, PdfString, EOF, nameOf } from './pdf-lexer.js';
import { filtersOf, decodeFilters, FilterError } from './pdf-filters.js';
import { createDecryptor } from './pdf-crypt.js';
import { PdfFont, pdfTextString } from './pdf-fonts.js';

export const PDF_LIMITS = { maxBytes: 60 * 1024 * 1024, maxPages: 2000, timeBudgetMs: 25000, maxOpsPerPage: 2000000 };

const ID = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]
];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const matrixOf = (a) => (Array.isArray(a) && a.length === 6 && a.every(isNum) ? a : null);

class PdfError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** The object layer: xref, object cache, streams, encryption. */
export class PdfDocument {
  constructor(buf, warn = () => {}) {
    this.buf = buf;
    this.warn = warn;
    this.xref = new Map();
    this.cache = new Map();
    this.busy = new Set();
    this.objStms = new Map();
    this.trailer = null;
    this.crypt = null;
    this.cryptNum = -1;
    this.scanned = null;
    this.reconstructed = false;
    this.headerPos = Math.max(0, buf.indexOf('%PDF', 0, 'latin1'));
  }

  load() {
    let ok = false;
    try {
      const sx = this.startXref();
      if (sx >= 0) { this.readXref(sx, new Set()); ok = this.rootOk(); }
    } catch { ok = false; }
    if (!ok) {
      this.warn('rebuilt_index');
      this.reconstruct();
    }
    const enc = this.trailer && this.resolve(this.trailer.get('Encrypt'));
    if (enc instanceof Dict) {
      const encRef = this.trailer.get('Encrypt');
      if (encRef instanceof Ref) this.cryptNum = encRef.num;
      const ids = this.resolve(this.trailer.get('ID'));
      const id0 = Array.isArray(ids) && ids[0] instanceof PdfString ? ids[0].bytes : null;
      this.crypt = createDecryptor(enc, id0, (v) => this.resolve(v));
      // Objects read before the decryptor existed were not decrypted: read them again.
      this.cache.clear();
      this.objStms.clear();
    }
  }

  rootOk() {
    if (!(this.trailer instanceof Dict)) return false;
    const root = this.resolve(this.trailer.get('Root'));
    return root instanceof Dict && this.resolve(root.get('Pages')) instanceof Dict;
  }

  startXref() {
    const buf = this.buf;
    const tailStart = Math.max(0, buf.length - 4096);
    let p = buf.lastIndexOf('startxref', buf.length, 'latin1');
    if (p < 0) return -1;
    if (p < tailStart) this.warn('late_startxref');
    const lx = new Lexer(buf, p + 9);
    const v = lx.token();
    return Number.isInteger(v) && v >= 0 && v < buf.length ? v : -1;
  }

  readXref(offset, seen) {
    if (seen.has(offset) || seen.size > 64) return;
    seen.add(offset);
    let lx = new Lexer(this.buf, offset);
    let t = lx.token();
    if (!(t instanceof Cmd && t.c === 'xref') && !Number.isInteger(t) && this.headerPos) {
      lx = new Lexer(this.buf, offset + this.headerPos);
      t = lx.token();
    }
    let trailer;
    if (t instanceof Cmd && t.c === 'xref') trailer = this.readXrefTable(lx);
    else if (Number.isInteger(t)) trailer = this.readXrefStream(lx.pos - String(t).length);
    else throw new PdfError('corrupt', 'no xref');
    if (!(trailer instanceof Dict)) throw new PdfError('corrupt', 'no trailer');
    if (!this.trailer) this.trailer = trailer;
    else for (const k of trailer.keys()) if (!this.trailer.has(k)) this.trailer.set(k, trailer.get(k));
    const stm = trailer.get('XRefStm');
    if (Number.isInteger(stm)) { try { this.readXref(stm, seen); } catch { this.warn('bad_xref_stream'); } }
    const prev = trailer.get('Prev');
    if (Number.isInteger(prev)) { try { this.readXref(prev, seen); } catch { this.warn('bad_prev_xref'); } }
  }

  readXrefTable(lx) {
    for (;;) {
      const t = lx.token();
      if (t instanceof Cmd && t.c === 'trailer') break;
      if (!Number.isInteger(t)) throw new PdfError('corrupt', 'bad xref table');
      const count = lx.token();
      if (!Number.isInteger(count) || count < 0 || count > 10000000) throw new PdfError('corrupt', 'bad xref table');
      let first = t;
      for (let i = 0; i < count; i++) {
        const off = lx.token();
        const gen = lx.token();
        const kind = lx.token();
        if (!Number.isInteger(off) || !Number.isInteger(gen) || !(kind instanceof Cmd)) throw new PdfError('corrupt', 'bad xref entry');
        // A common writer bug: the subsection starts at 1 but holds the free head of object 0.
        if (i === 0 && first === 1 && kind.c === 'f' && off === 0 && gen === 65535) first = 0;
        const num = first + i;
        if (this.xref.has(num)) continue;
        if (kind.c === 'n' && off > 0) this.xref.set(num, { type: 1, offset: off, gen });
        else this.xref.set(num, { type: 0 });
      }
    }
    return lx.value(true);
  }

  readXrefStream(offset) {
    const obj = this.parseAt(offset);
    if (!obj || !(obj.value instanceof Stream)) throw new PdfError('corrupt', 'bad xref stream');
    const s = obj.value;
    const d = s.dict;
    const w = d.get('W');
    if (!Array.isArray(w) || w.length < 3 || !w.every(Number.isInteger)) throw new PdfError('corrupt', 'bad xref stream');
    const size = d.get('Size');
    let index = d.get('Index');
    if (!Array.isArray(index) || index.length < 2) index = [0, Number.isInteger(size) ? size : 0];
    const data = decodeFilters(s.raw, filtersOf(d), this.warn) || Buffer.alloc(0);
    const rowLen = w[0] + w[1] + w[2];
    if (!rowLen) throw new PdfError('corrupt', 'bad xref stream');
    const field = (p, n, def) => { if (!n) return def; let v = 0; for (let k = 0; k < n; k++) v = v * 256 + data[p + k]; return v; };
    let p = 0;
    for (let k = 0; k + 1 < index.length; k += 2) {
      const start = index[k];
      const count = index[k + 1];
      for (let i = 0; i < count && p + rowLen <= data.length; i++, p += rowLen) {
        const type = field(p, w[0], 1);
        const f2 = field(p + w[0], w[1], 0);
        const f3 = field(p + w[0] + w[1], w[2], 0);
        const num = start + i;
        if (this.xref.has(num)) continue;
        if (type === 1) this.xref.set(num, { type: 1, offset: f2, gen: f3 });
        else if (type === 2) this.xref.set(num, { type: 2, stm: f2, idx: f3 });
        else this.xref.set(num, { type: 0 });
      }
    }
    return d;
  }

  /** Parses "num gen obj value [stream]" at an offset; undefined when the bytes there are not an object. */
  parseAt(offset, expect) {
    if (!(offset >= 0 && offset < this.buf.length)) return undefined;
    const lx = new Lexer(this.buf, offset);
    const num = lx.token();
    const gen = lx.token();
    const kw = lx.token();
    if (!Number.isInteger(num) || !Number.isInteger(gen) || !(kw instanceof Cmd && kw.c === 'obj')) return undefined;
    if (expect !== undefined && num !== expect) return undefined;
    let value = lx.value(true);
    if (Number.isInteger(value)) value = lx.maybeRef(value);
    if (value instanceof Cmd) value = null;
    if (value instanceof Dict) {
      const save = lx.pos;
      const t = lx.token();
      if (t instanceof Cmd && t.c === 'stream') value = this.readStream(value, lx.pos);
      else lx.pos = save;
    }
    return { value, num, gen };
  }

  readStream(dict, pos) {
    const buf = this.buf;
    if (buf[pos] === 13 && buf[pos + 1] === 10) pos += 2;
    else if (buf[pos] === 10 || buf[pos] === 13) pos++;
    let len = dict.get('Length');
    if (len instanceof Ref) len = this.get(len.num);
    let end = -1;
    if (Number.isInteger(len) && len >= 0 && pos + len <= buf.length) {
      let q = pos + len;
      while (q < buf.length && (buf[q] === 10 || buf[q] === 13 || buf[q] === 32 || buf[q] === 9)) q++;
      if (buf.toString('latin1', q, q + 9) === 'endstream') end = pos + len;
    }
    if (end < 0) {
      let e = buf.indexOf('endstream', pos, 'latin1');
      if (e < 0) { e = buf.indexOf('endobj', pos, 'latin1'); if (e < 0) e = buf.length; }
      if (buf[e - 1] === 10) e--;
      if (buf[e - 1] === 13) e--;
      end = e;
    }
    return new Stream(dict, buf.subarray(pos, Math.max(pos, end)));
  }

  /** The value of object num (null when missing). */
  get(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    if (this.busy.has(num) || this.busy.size > 200) return null;
    this.busy.add(num);
    let value = null;
    try {
      const e = this.xref.get(num);
      if (e && e.type === 1) {
        let r = this.parseAt(e.offset, num);
        if (!r && this.headerPos) r = this.parseAt(e.offset + this.headerPos, num);
        if (!r) {
          const s = this.scan().get(num);
          if (s && s.type === 1) r = this.parseAt(s.offset, num);
        }
        if (r) {
          value = r.value;
          if (this.crypt && num !== this.cryptNum) value = this.decryptValue(value, num, r.gen);
          if (value instanceof Stream) { value.num = num; value.gen = r.gen; }
        }
      } else if (e && e.type === 2) value = this.fromObjStm(e.stm, e.idx, num);
      else if (!e && !this.reconstructed && this.xref.size) {
        const s = this.scan().get(num);
        if (s && s.type === 1) { const r = this.parseAt(s.offset, num); if (r) value = r.value; }
      }
    } catch (err) {
      if (err instanceof FilterError) throw err;
      value = null;
    } finally {
      this.busy.delete(num);
    }
    this.cache.set(num, value);
    return value;
  }

  decryptValue(v, num, gen, depth = 0) {
    if (depth > 32) return v;
    if (v instanceof PdfString) return new PdfString(this.crypt.string(v.bytes, num, gen), v.hex);
    if (Array.isArray(v)) return v.map((x) => this.decryptValue(x, num, gen, depth + 1));
    if (v instanceof Dict) { for (const k of v.keys()) v.set(k, this.decryptValue(v.get(k), num, gen, depth + 1)); return v; }
    if (v instanceof Stream) { this.decryptValue(v.dict, num, gen, depth + 1); v.encrypted = true; return v; }
    return v;
  }

  objStm(stmNum) {
    if (this.objStms.has(stmNum)) return this.objStms.get(stmNum);
    this.objStms.set(stmNum, null);
    const s = this.get(stmNum);
    let out = null;
    if (s instanceof Stream) {
      const data = this.streamData(s);
      const n = this.resolve(s.dict.get('N'));
      const first = this.resolve(s.dict.get('First'));
      if (data && Number.isInteger(n) && Number.isInteger(first)) {
        const lx = new Lexer(data, 0, Math.min(first, data.length));
        const items = [];
        for (let i = 0; i < n; i++) {
          const a = lx.token();
          const b = lx.token();
          if (!Number.isInteger(a) || !Number.isInteger(b)) break;
          items.push({ num: a, off: first + b });
        }
        out = { data, items };
      }
    }
    this.objStms.set(stmNum, out);
    return out;
  }

  fromObjStm(stmNum, idx, num) {
    const os = this.objStm(stmNum);
    if (!os) return null;
    let it = os.items[idx];
    if (!it || it.num !== num) it = os.items.find((x) => x.num === num);
    if (!it) return null;
    const lx = new Lexer(os.data, it.off);
    let v = lx.value(true);
    if (Number.isInteger(v)) v = lx.maybeRef(v);
    return v instanceof Cmd ? null : v;
  }

  resolve(v, depth = 0) {
    while (v instanceof Ref && depth++ < 16) v = this.get(v.num);
    return v instanceof Ref ? null : v;
  }

  /** Decoded bytes of a stream (decrypted, filters applied); null for images or unknown filters. */
  streamData(s) {
    if (!(s instanceof Stream)) return null;
    let raw = s.raw;
    if (this.crypt && s.encrypted && s.num !== undefined) raw = this.crypt.stream(raw, s.num, s.gen, s.dict);
    return decodeFilters(raw, filtersOf(s.dict, (v) => this.resolve(v)), this.warn);
  }

  // Finds every "num gen obj" in the file (the last definition wins, as in incremental updates).
  scan() {
    if (this.scanned) return this.scanned;
    const idx = new Map();
    const buf = this.buf;
    let p = 0;
    const isWs = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
    const isDigit = (c) => c >= 48 && c <= 57;
    while ((p = buf.indexOf('obj', p, 'latin1')) >= 0) {
      const after = buf[p + 3];
      let j = p - 1;
      if (after !== undefined && !(isWs(after) || after === 60 || after === 91 || after === 47 || after === 40 || after === 37)) { p += 3; continue; }
      if (!isWs(buf[j])) { p += 3; continue; }
      while (j >= 0 && isWs(buf[j])) j--;
      let ge = j;
      while (j >= 0 && isDigit(buf[j])) j--;
      if (j === ge) { p += 3; continue; }
      const gen = Number(buf.toString('latin1', j + 1, ge + 1));
      if (!isWs(buf[j])) { p += 3; continue; }
      while (j >= 0 && isWs(buf[j])) j--;
      ge = j;
      while (j >= 0 && isDigit(buf[j])) j--;
      if (j === ge || ge - j > 10) { p += 3; continue; }
      const num = Number(buf.toString('latin1', j + 1, ge + 1));
      idx.set(num, { type: 1, offset: j + 1, gen });
      p += 3;
    }
    this.scanned = idx;
    return idx;
  }

  reconstruct() {
    this.reconstructed = true;
    const idx = this.scan();
    this.xref = new Map(idx);
    this.cache.clear();
    this.objStms.clear();
    // Members of object streams, unless a plain object with the same number exists.
    for (const [num] of idx) {
      const v = this.get(num);
      if (v instanceof Stream && nameOf(v.dict.get('Type')) === 'ObjStm') {
        const os = this.objStm(num);
        if (os) os.items.forEach((it, i) => { if (!this.xref.has(it.num)) this.xref.set(it.num, { type: 2, stm: num, idx: i }); });
      }
    }
    this.cache.clear();
    // The trailer: the last "trailer" dictionary or xref stream whose Root works, else a Catalog object.
    const candidates = [];
    let p = this.buf.length;
    while ((p = this.buf.lastIndexOf('trailer', p - 1, 'latin1')) >= 0) {
      const lx = new Lexer(this.buf, p + 7);
      const d = lx.value(true);
      if (d instanceof Dict) candidates.push(d);
      if (candidates.length > 16 || p === 0) break;
    }
    for (const [num] of idx) {
      const v = this.get(num);
      if (v instanceof Stream && nameOf(v.dict.get('Type')) === 'XRef') candidates.push(v.dict);
    }
    this.trailer = null;
    for (const d of candidates) {
      this.trailer = d;
      if (this.rootOk()) return;
    }
    for (const [num] of this.xref) {
      const v = this.get(num);
      if (v instanceof Dict && nameOf(v.get('Type')) === 'Catalog' && this.resolve(v.get('Pages')) instanceof Dict) {
        const t = candidates[0] || new Dict();
        t.set('Root', new Ref(num, 0));
        this.trailer = t;
        return;
      }
    }
    this.trailer = candidates[0] || new Dict();
  }

  /** Pages in reading order with their inherited resources. */
  pages(maxPages) {
    const out = [];
    const root = this.resolve(this.trailer?.get('Root'));
    const top = root instanceof Dict ? this.resolve(root.get('Pages')) : null;
    const seen = new Set();
    const walk = (node, res, depth) => {
      if (!(node instanceof Dict) || depth > 64 || out.length >= maxPages || seen.has(node)) return;
      seen.add(node);
      const r = this.resolve(node.get('Resources'));
      const resources = r instanceof Dict ? r : res;
      const kids = this.resolve(node.get('Kids'));
      const type = nameOf(this.resolve(node.get('Type')));
      if (Array.isArray(kids) && type !== 'Page') {
        for (const k of kids) walk(this.resolve(k), resources, depth + 1);
      } else if (type === 'Page' || node.has('Contents')) out.push({ dict: node, resources });
    };
    walk(top, null, 0);
    if (!out.length) {
      // A broken page tree: every Page object in object number order.
      if (!this.reconstructed) this.warn('broken_page_tree');
      const nums = [...(this.reconstructed ? this.xref : this.scan()).keys()].sort((a, b) => a - b);
      for (const num of nums) {
        if (out.length >= maxPages) break;
        const v = this.get(num);
        if (v instanceof Dict && nameOf(v.get('Type')) === 'Page') {
          const r = this.resolve(v.get('Resources'));
          out.push({ dict: v, resources: r instanceof Dict ? r : null });
        }
      }
    }
    return out;
  }

  info() {
    const info = this.resolve(this.trailer?.get('Info'));
    const title = info instanceof Dict ? this.resolve(info.get('Title')) : null;
    return { title: title instanceof PdfString ? pdfTextString(title.bytes).replace(/\s+/g, ' ').trim() : '' };
  }
}

// Collects text chunks of one page into lines, using positions in device space.
class PageText {
  constructor() { this.lines = []; this.cur = null; this.glyphs = 0; this.missing = 0; this.images = 0; }

  add(text, x, y, x1, size, space) {
    if (!text) return;
    size = Math.abs(size) || 1;
    const cur = this.cur;
    if (!text.trim()) {
      if (cur && !/\s$/.test(cur.text)) cur.text += ' ';
      if (cur) cur.x1 = Math.max(cur.x1, x1);
      return;
    }
    const tol = Math.max(size, cur ? cur.size : 0) * 0.5;
    if (!cur || Math.abs(y - cur.y) > tol || x < cur.x1 - Math.max(size, cur.size) * 2.5) {
      this.cur = { y, x0: x, x1, size, text };
      this.lines.push(this.cur);
      return;
    }
    const gap = x - cur.x1;
    if (space === true || (space !== false && gap > size * 0.16)) {
      if (gap > size * 3) cur.text = cur.text.replace(/\s+$/, '') + '\t';
      else if (!/\s$/.test(cur.text) && !/^\s/.test(text)) cur.text += ' ';
    }
    cur.text += text;
    cur.x1 = Math.max(cur.x1, x1);
    cur.size = Math.max(cur.size, size);
  }
}

const LIST_MARK = /^\s*([•▪●◦\u2013\u2014*·-]\s|\(?\d{1,3}[.)]\s|\(?[a-z][.)]\s)/;

/** Lines of a page to paragraphs: gaps, size changes and upward jumps split; wrapped lines join. */
export function layoutLines(lines) {
  lines = lines.map((l) => ({ ...l, text: l.text.replace(/[ ]+/g, ' ').trim() })).filter((l) => l.text);
  if (!lines.length) return '';
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const d = (lines[i - 1].y - lines[i].y) / lines[i].size;
    if (d > 0.6 && d < 3) gaps.push(d);
  }
  gaps.sort((a, b) => a - b);
  const lineGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1.2;
  const paras = [];
  let para = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const prev = lines[i - 1];
    let split = !prev;
    if (prev) {
      const d = (prev.y - l.y) / l.size;
      const ratio = Math.max(prev.size, l.size) / Math.min(prev.size, l.size);
      if (d > lineGap * 1.4 + 0.1 || d < -0.3 || ratio > 1.15 || Math.abs(l.x0 - prev.x0) > l.size * 12) split = true;
    }
    if (split) { para = []; paras.push(para); }
    para.push(l);
  }
  return paras.map((p) => {
    const maxW = Math.max(...p.map((l) => l.x1 - l.x0));
    let s = p[0].text;
    for (let i = 1; i < p.length; i++) {
      const prev = p[i - 1];
      const t = p[i].text;
      const short = prev.x1 - prev.x0 < maxW * 0.6;
      if (LIST_MARK.test(t) || short || /\t/.test(t) || /\t/.test(prev.text)) { s += '\n' + t; continue; }
      if (/\p{L}[-­]$/u.test(s) && /^\p{Ll}/u.test(t)) s = s.slice(0, -1) + t;
      else s += (/[­]$/.test(s) ? '' : ' ') + t;
    }
    return s.replace(/­/g, '');
  }).join('\n\n');
}

/** Runs the content stream operators of a page that matter for text. */
class Interpreter {
  constructor(doc, page, deadline) {
    this.doc = doc;
    this.page = page;
    this.deadline = deadline;
    this.fonts = new Map();
    this.ops = 0;
    this.forms = new Set();
    this.timedOut = false;
  }

  font(resources, name) {
    const fd = resources instanceof Dict ? this.doc.resolve(resources.get('Font')) : null;
    const ref = fd instanceof Dict ? fd.get(name) : null;
    const key = ref instanceof Ref ? ref.key : ref;
    if (key && this.doc.fontCache.has(key)) return this.doc.fontCache.get(key);
    const dict = this.doc.resolve(ref);
    let font = null;
    if (dict instanceof Dict) {
      try { font = new PdfFont(dict, (v) => this.doc.resolve(v), (s) => { try { return this.doc.streamData(s); } catch { return null; } }, this.doc.warn); } catch { font = null; }
    }
    if (key) this.doc.fontCache.set(key, font);
    return font;
  }

  run(data, resources, ctm, depth = 0) {
    if (!data || depth > 12) return;
    const page = this.page;
    const lx = new Lexer(data);
    const stack = [];
    let gs = { ctm, font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 };
    let tm = ID;
    let tlm = ID;
    const show = (str, spaceBefore) => {
      if (!(str instanceof PdfString) || !gs.font) {
        if (str instanceof PdfString && !gs.font && str.bytes.length) page.missing += str.bytes.length;
        return;
      }
      const f = gs.font;
      const glyphs = f.decode(str.bytes);
      const fs = gs.size;
      const trm = mul([fs * gs.th, 0, 0, fs, 0, gs.rise], mul(tm, gs.ctm));
      const size = Math.hypot(trm[2], trm[3]) || Math.abs(fs) || 1;
      let tx = 0;
      let text = '';
      for (const g of glyphs) {
        tx += ((g.width / 1000) * fs + gs.tc + (g.space ? gs.tw : 0)) * gs.th;
        text += g.text;
      }
      page.glyphs += glyphs.length;
      if (f.unicodeless) { page.missing += glyphs.length; text = ''; }
      const end = mul([1, 0, 0, 1, tx, 0], tm);
      const trmEnd = mul([fs * gs.th, 0, 0, fs, 0, gs.rise], mul(end, gs.ctm));
      page.add(text, trm[4], trm[5], trmEnd[4], size, spaceBefore);
      tm = end;
    };
    const nextLine = (tx, ty) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };
    for (;;) {
      const t = lx.value(false);
      if (t === EOF) break;
      if (!(t instanceof Cmd)) { if (stack.length < 4096) stack.push(t); continue; }
      if ((++this.ops & 8191) === 0 && Date.now() > this.deadline) { this.timedOut = true; return; }
      if (this.ops > PDF_LIMITS.maxOpsPerPage) { this.timedOut = true; return; }
      const op = t.c;
      const a = stack;
      const n = a.length;
      try {
        switch (op) {
          case 'q': this.gsStack.push(gs); gs = { ...gs }; if (this.gsStack.length > 256) this.gsStack.shift(); break;
          case 'Q': if (this.gsStack.length > this.gsBase) gs = this.gsStack.pop(); break;
          case 'cm': { const m = matrixOf(a.slice(-6)); if (m) gs.ctm = mul(m, gs.ctm); break; }
          case 'BT': tm = ID; tlm = ID; break;
          case 'Tf': if (n >= 2) { gs.font = this.font(resources, nameOf(a[n - 2])); gs.size = isNum(a[n - 1]) ? a[n - 1] : 0; } break;
          case 'Tc': if (isNum(a[n - 1])) gs.tc = a[n - 1]; break;
          case 'Tw': if (isNum(a[n - 1])) gs.tw = a[n - 1]; break;
          case 'Tz': if (isNum(a[n - 1])) gs.th = a[n - 1] / 100; break;
          case 'TL': if (isNum(a[n - 1])) gs.tl = a[n - 1]; break;
          case 'Ts': if (isNum(a[n - 1])) gs.rise = a[n - 1]; break;
          case 'Td': if (isNum(a[n - 2]) && isNum(a[n - 1])) nextLine(a[n - 2], a[n - 1]); break;
          case 'TD': if (isNum(a[n - 2]) && isNum(a[n - 1])) { gs.tl = -a[n - 1]; nextLine(a[n - 2], a[n - 1]); } break;
          case 'Tm': { const m = matrixOf(a.slice(-6)); if (m) { tm = m; tlm = m; } break; }
          case 'T*': nextLine(0, -gs.tl); break;
          case 'Tj': show(a[n - 1]); break;
          case "'": nextLine(0, -gs.tl); show(a[n - 1]); break;
          case '"': if (isNum(a[n - 3])) gs.tw = a[n - 3]; if (isNum(a[n - 2])) gs.tc = a[n - 2]; nextLine(0, -gs.tl); show(a[n - 1]); break;
          case 'TJ': {
            const arr = Array.isArray(a[n - 1]) ? a[n - 1] : [];
            let space;
            for (const el of arr) {
              if (el instanceof PdfString) { show(el, space); space = false; } else if (isNum(el)) {
                tm = mul([1, 0, 0, 1, (-el / 1000) * gs.size * gs.th, 0], tm);
                // A large negative adjustment is a word gap; small ones are kerning.
                if (el <= -180) space = true;
                else if (space !== true) space = false;
              }
            }
            break;
          }
          case 'Do': this.xobject(resources, nameOf(a[n - 1]), gs.ctm, depth); break;
          case 'BI': page.images++; this.skipInlineImage(lx); break;
          default: break;
        }
      } catch (err) {
        if (err instanceof FilterError) throw err;
      }
      stack.length = 0;
    }
  }

  skipInlineImage(lx) {
    const buf = lx.buf;
    // The image dictionary runs to ID, then binary data to "EI" between whitespace.
    for (;;) {
      const t = lx.token();
      if (t === EOF) return;
      if (t instanceof Cmd && t.c === 'ID') break;
    }
    let p = lx.pos + 1;
    for (;;) {
      const e = buf.indexOf('EI', p, 'latin1');
      if (e < 0 || e >= lx.end) { lx.pos = lx.end; return; }
      const before = buf[e - 1];
      const after = buf[e + 2];
      const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === undefined;
      if (ws(before) && (ws(after) || e + 2 >= lx.end)) { lx.pos = e + 2; return; }
      p = e + 1;
    }
  }

  xobject(resources, name, ctm, depth) {
    const xd = resources instanceof Dict ? this.doc.resolve(resources.get('XObject')) : null;
    if (!(xd instanceof Dict) || !name) return;
    const ref = xd.get(name);
    const xo = this.doc.resolve(ref);
    if (!(xo instanceof Stream)) return;
    const sub = nameOf(this.doc.resolve(xo.dict.get('Subtype')));
    if (sub === 'Image') { this.page.images++; return; }
    if (sub !== 'Form') return;
    const key = ref instanceof Ref ? ref.key : xo;
    if (this.forms.has(key)) return;
    this.forms.add(key);
    try {
      const m = matrixOf(this.doc.resolve(xo.dict.get('Matrix'))) || ID;
      const r = this.doc.resolve(xo.dict.get('Resources'));
      const base = this.gsBase;
      this.gsBase = this.gsStack.length;
      this.run(this.doc.streamData(xo), r instanceof Dict ? r : resources, mul(m, ctm), depth + 1);
      this.gsStack.length = this.gsBase;
      this.gsBase = base;
    } finally {
      this.forms.delete(key);
    }
  }

  runPage(pageDict, resources) {
    this.gsStack = [];
    this.gsBase = 0;
    const contents = this.doc.resolve(pageDict.get('Contents'));
    const list = Array.isArray(contents) ? contents.map((c) => this.doc.resolve(c)) : [contents];
    const parts = [];
    for (const s of list) {
      if (!(s instanceof Stream)) continue;
      const d = this.doc.streamData(s);
      if (d) parts.push(d);
    }
    if (!parts.length) return;
    // Operators may be split across the parts of an array, so they run as one stream.
    const data = parts.length === 1 ? parts[0] : Buffer.concat(parts.flatMap((p) => [p, Buffer.from('\n')]));
    this.run(data, resources, ID);
  }
}

const tick = () => new Promise((r) => setImmediate(r));

/**
 * Extracts the text of a PDF.
 * @param {Buffer} bytes
 * @param {{ maxPages?: number, timeBudgetMs?: number, pageMarkers?: boolean, maxChars?: number, now?: () => number }} [opts]
 * @returns {Promise<{ text: string, pages: number, pagesRead: number, title: string, warnings: string[], truncated: boolean, error?: { code: string, message: string } }>}
 */
export async function extractPdf(bytes, opts = {}) {
  const warnings = [];
  const warn = (w) => { if (!warnings.includes(w)) warnings.push(w); };
  const now = opts.now || Date.now;
  const started = now();
  const deadline = started + (opts.timeBudgetMs ?? PDF_LIMITS.timeBudgetMs);
  const maxPages = Math.min(opts.maxPages ?? PDF_LIMITS.maxPages, PDF_LIMITS.maxPages);
  const maxChars = opts.maxChars ?? Infinity;
  const result = (text, extra = {}) => ({ text, pages: 0, pagesRead: 0, title: '', warnings, truncated: false, ...extra });
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (buf.length > PDF_LIMITS.maxBytes) return result('', { error: { code: 'too_large', message: 'This PDF is larger than 60 MB.' } });
  if (buf.indexOf('%PDF', 0, 'latin1') < 0 && buf.indexOf(' obj', 0, 'latin1') < 0) return result('', { error: { code: 'corrupt', message: 'This file does not look like a PDF.' } });
  const doc = new PdfDocument(buf, warn);
  doc.fontCache = new Map();
  try {
    doc.load();
  } catch (err) {
    if (err.code === 'encrypted') return result('', { error: { code: 'encrypted', message: 'This PDF is protected with a password. Open it, save or print it as a new PDF without a password, and attach that one.' } });
    warn('load_failed');
    return result('', { error: { code: 'corrupt', message: 'This PDF is damaged and could not be read.' } });
  }
  if (doc.crypt) warn('decrypted');
  let pages = [];
  try { pages = doc.pages(maxPages + 1); } catch { warn('broken_page_tree'); }
  if (pages.length > maxPages) { pages = pages.slice(0, maxPages); warn('page_limit'); }
  const { title } = (() => { try { return doc.info(); } catch { return { title: '' }; } })();
  const out = [];
  let chars = 0;
  let images = 0;
  let missing = 0;
  let glyphs = 0;
  let pagesRead = 0;
  let truncated = false;
  const scannedPages = [];
  const marker = opts.pageMarkers ?? pages.length > 1;
  for (let i = 0; i < pages.length; i++) {
    if (now() > deadline) { warn('time_budget'); truncated = true; break; }
    if (chars > maxChars) { truncated = true; break; }
    const pt = new PageText();
    const it = new Interpreter(doc, pt, deadline);
    try { it.runPage(pages[i].dict, pages[i].resources); } catch (err) {
      warn(err instanceof FilterError && err.code === 'too_large' ? 'stream_too_large' : 'page_error');
    }
    if (it.timedOut) { warn('time_budget'); truncated = true; }
    pagesRead++;
    images += pt.images;
    missing += pt.missing;
    glyphs += pt.glyphs;
    let text = '';
    try { text = layoutLines(pt.lines); } catch { warn('layout_error'); }
    if (text.replace(/\s/g, '').length < 3 && pt.images) scannedPages.push(i + 1);
    chars += text.length;
    out.push(marker ? `[page ${i + 1}]\n${text}` : text);
    if (i % 4 === 3) await tick();
    if (it.timedOut) break;
  }
  if (missing && missing >= glyphs * 0.2) warn('missing_unicode');
  const textAll = out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  const bare = textAll.replace(/\[page \d+\]/g, '').replace(/\s/g, '');
  const base = { pages: pages.length, pagesRead, title, truncated };
  if (bare.length < Math.max(3, pagesRead * 2)) {
    if (!pages.length) return result('', { ...base, error: { code: 'corrupt', message: 'This PDF is damaged and no pages could be read.' } });
    if (images || scannedPages.length) {
      return result(textAll, { ...base, error: { code: 'no_text', message: 'This PDF has no text layer: it looks like scanned pages or photos. Attach the pages as images to ask about them.' } });
    }
    if (missing) return result(textAll, { ...base, error: { code: 'no_text', message: 'The text of this PDF uses fonts that cannot be turned back into letters. Attach the pages as images to ask about them.' } });
    return result(textAll, { ...base, error: { code: 'no_text', message: 'No text was found in this PDF. If it has scanned pages, attach them as images to ask about them.' } });
  }
  if (scannedPages.length) warn('scanned_pages');
  return result(textAll, { ...base, scannedPages });
}
