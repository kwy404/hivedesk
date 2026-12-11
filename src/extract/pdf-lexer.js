// PDF object syntax: a byte level lexer and parser for objects, content streams and CMaps.
// Forgiving by design: unknown bytes are skipped, unbalanced structures end where the data ends.

export class Name { constructor(n) { this.n = n; } }
export class Ref { constructor(num, gen) { this.num = num; this.gen = gen; } get key() { return `${this.num}R${this.gen}`; } }
export class Cmd { constructor(c) { this.c = c; } }
export class PdfString { constructor(bytes, hex = false) { this.bytes = bytes; this.hex = hex; } }
export class Dict {
  constructor() { this.map = new Map(); }
  get(k) { return this.map.get(k); }
  has(k) { return this.map.has(k); }
  set(k, v) { this.map.set(k, v); }
  keys() { return [...this.map.keys()]; }
}
export class Stream {
  constructor(dict, raw) { this.dict = dict; this.raw = raw; }
}

// Character classes: 1 whitespace, 2 delimiter.
const CLASS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) CLASS[c] = 1;
for (const c of '()<>[]{}/%') CLASS[c.charCodeAt(0)] = 2;

export const isName = (v, n) => v instanceof Name && (n === undefined || v.n === n);
export const nameOf = (v) => (v instanceof Name ? v.n : null);

const EOF = Symbol('eof');
export { EOF };

const OPEN_ARRAY = new Cmd('[');
const CLOSE_ARRAY = new Cmd(']');
const OPEN_DICT = new Cmd('<<');
const CLOSE_DICT = new Cmd('>>');
const CMDS = new Map();
const cmd = (c) => { let v = CMDS.get(c); if (!v) { v = new Cmd(c); if (CMDS.size < 512) CMDS.set(c, v); } return v; };

export class Lexer {
  /** @param {Buffer} buf */
  constructor(buf, pos = 0, end = buf.length) { this.buf = buf; this.pos = pos; this.end = end; }

  skipWs() {
    const b = this.buf;
    while (this.pos < this.end) {
      const c = b[this.pos];
      if (CLASS[c] === 1) { this.pos++; continue; }
      if (c === 37) { // % comment to the end of the line
        while (this.pos < this.end && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
        continue;
      }
      break;
    }
  }

  /** The next token: a number, Name, PdfString, Cmd, true/false/null, or EOF. */
  token() {
    this.skipWs();
    const b = this.buf;
    if (this.pos >= this.end) return EOF;
    const c = b[this.pos];
    if (c === 40) return this.literal();
    if (c === 47) return this.name();
    if (c === 60) {
      if (b[this.pos + 1] === 60) { this.pos += 2; return OPEN_DICT; }
      return this.hex();
    }
    if (c === 62) { this.pos += b[this.pos + 1] === 62 ? 2 : 1; return CLOSE_DICT; }
    if (c === 91) { this.pos++; return OPEN_ARRAY; }
    if (c === 93) { this.pos++; return CLOSE_ARRAY; }
    if (c === 123 || c === 125) { this.pos++; return cmd(String.fromCharCode(c)); }
    if (c === 41) { this.pos++; return this.token(); } // stray ")"
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const n = this.number();
      if (n !== null) return n;
    }
    const start = this.pos;
    while (this.pos < this.end && CLASS[b[this.pos]] === 0) this.pos++;
    if (this.pos === start) { this.pos++; return this.token(); }
    const word = b.latin1Slice ? b.latin1Slice(start, this.pos) : b.toString('latin1', start, this.pos);
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    return cmd(word);
  }

  number() {
    const b = this.buf;
    let p = this.pos;
    let sign = 1;
    if (b[p] === 43 || b[p] === 45) { if (b[p] === 45) sign = -1; p++; }
    // Some writers emit "--5" or "-+5".
    while (b[p] === 45 || b[p] === 43) p++;
    let v = 0;
    let digits = 0;
    while (p < this.end && b[p] >= 48 && b[p] <= 57) { v = v * 10 + (b[p] - 48); p++; digits++; }
    if (b[p] === 46) {
      p++;
      let scale = 0.1;
      while (p < this.end && b[p] >= 48 && b[p] <= 57) { v += (b[p] - 48) * scale; scale /= 10; p++; digits++; }
    }
    if (!digits) {
      if (p < this.end && CLASS[b[p]] === 0) return null;
      this.pos = p;
      return 0;
    }
    // Trailing junk glued to the number (like "12.5.3") is dropped.
    while (p < this.end && CLASS[b[p]] === 0 && ((b[p] >= 48 && b[p] <= 57) || b[p] === 46)) p++;
    this.pos = p;
    return sign * v;
  }

  name() {
    const b = this.buf;
    let p = this.pos + 1;
    const bytes = [];
    while (p < this.end && CLASS[b[p]] === 0) {
      if (b[p] === 35 && p + 2 < this.end) { // #xx
        const h = parseInt(String.fromCharCode(b[p + 1], b[p + 2]), 16);
        if (Number.isFinite(h)) { bytes.push(h); p += 3; continue; }
      }
      bytes.push(b[p]);
      p++;
    }
    this.pos = p;
    const raw = Buffer.from(bytes);
    let s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { s = raw.toString('latin1'); }
    return new Name(s);
  }

  literal() {
    const b = this.buf;
    let p = this.pos + 1;
    let depth = 1;
    const out = [];
    while (p < this.end) {
      const c = b[p++];
      if (c === 40) { depth++; out.push(c); continue; }
      if (c === 41) { if (--depth === 0) break; out.push(c); continue; }
      if (c === 92) {
        const e = b[p++];
        switch (e) {
          case 110: out.push(10); break; // n
          case 114: out.push(13); break; // r
          case 116: out.push(9); break; // t
          case 98: out.push(8); break; // b
          case 102: out.push(12); break; // f
          case 40: case 41: case 92: out.push(e); break;
          case 13: if (b[p] === 10) p++; break; // line continuation
          case 10: break;
          default:
            if (e >= 48 && e <= 55) {
              let v = e - 48;
              for (let k = 0; k < 2 && b[p] >= 48 && b[p] <= 55; k++) v = v * 8 + (b[p++] - 48);
              out.push(v & 0xff);
            } else if (e !== undefined) out.push(e);
        }
        continue;
      }
      out.push(c);
    }
    this.pos = p;
    return new PdfString(Buffer.from(out));
  }

  hex() {
    const b = this.buf;
    let p = this.pos + 1;
    const out = [];
    let hi = -1;
    while (p < this.end && b[p] !== 62) {
      const c = b[p++];
      let v = -1;
      if (c >= 48 && c <= 57) v = c - 48;
      else if (c >= 65 && c <= 70) v = c - 55;
      else if (c >= 97 && c <= 102) v = c - 87;
      if (v < 0) continue;
      if (hi < 0) hi = v; else { out.push((hi << 4) | v); hi = -1; }
    }
    if (hi >= 0) out.push(hi << 4);
    this.pos = p + 1;
    return new PdfString(Buffer.from(out), true);
  }

  /**
   * A complete value: arrays and dictionaries are built, "n g R" becomes a Ref when refs is true.
   * Returns EOF at the end, or the Cmd for a keyword (the caller decides).
   */
  value(refs = true, depth = 0) {
    const t = this.token();
    return this.build(t, refs, depth);
  }

  build(t, refs, depth) {
    if (t === OPEN_ARRAY) {
      const arr = [];
      for (;;) {
        const s = this.pos;
        const v = this.token();
        if (v === EOF || v === CLOSE_ARRAY) break;
        if (v === CLOSE_DICT || (v instanceof Cmd && (v.c === 'endobj' || v.c === 'stream' || v.c === 'obj'))) { this.pos = s; break; }
        if (depth > 64) continue;
        arr.push(this.build(v, refs, depth + 1));
        if (refs) this.foldRef(arr);
      }
      return arr;
    }
    if (t === OPEN_DICT) {
      const d = new Dict();
      let key = null;
      for (;;) {
        const s = this.pos;
        const v = this.token();
        if (v === EOF || v === CLOSE_DICT) break;
        if (v === CLOSE_ARRAY) continue;
        if (v instanceof Cmd && (v.c === 'endobj' || v.c === 'stream' || v.c === 'obj')) { this.pos = s; break; }
        if (key === null) {
          if (v instanceof Name) key = v.n;
          continue;
        }
        if (depth > 64) { key = null; continue; }
        let val = this.build(v, refs, depth + 1);
        if (refs && typeof val === 'number' && Number.isInteger(val)) val = this.maybeRef(val);
        d.set(key, val);
        key = null;
      }
      return d;
    }
    return t;
  }

  // In an array "1 0 R" arrives as three tokens; fold them into one Ref.
  foldRef(arr) {
    const n = arr.length;
    if (n >= 3 && arr[n - 1] instanceof Cmd && arr[n - 1].c === 'R' && Number.isInteger(arr[n - 2]) && Number.isInteger(arr[n - 3])) {
      const r = new Ref(arr[n - 3], arr[n - 2]);
      arr.length = n - 3;
      arr.push(r);
    }
  }

  // After an integer dictionary value: look ahead for "gen R".
  maybeRef(num) {
    const save = this.pos;
    const g = this.token();
    if (Number.isInteger(g)) {
      const r = this.token();
      if (r instanceof Cmd && r.c === 'R') return new Ref(num, g);
    }
    this.pos = save;
    return num;
  }
}

/** Index of an ASCII keyword in a buffer from a position (or -1). */
export function indexOf(buf, word, from = 0) { return buf.indexOf(word, from, 'latin1'); }
