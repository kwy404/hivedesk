// An XZ (LZMA2) decoder in plain JavaScript, written for HiveDesk from the public format descriptions (the .xz
// file format 1.2.1 and the LZMA specification in the public domain LZMA SDK). It reads the clusters of older
// Kiwix ZIM files, which are compressed with xz. Only the LZMA2 filter is supported (ZIM writers use nothing
// else); integrity checks (CRC32, CRC64, SHA-256) are skipped, the ZIM file has its own MD5.
//
//   xzDecompress(bytes: Uint8Array): Uint8Array

const MAGIC = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
const CHECK_SIZE = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64];

export class XzError extends Error {
  constructor(message) { super(`xz: ${message}`); this.code = 'corrupt'; }
}

/** A growable output that is also the LZMA dictionary (a whole cluster is kept in memory anyway). */
class Out {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.pos = 0; }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.pos));
    this.buf = b;
  }
  result() { return this.buf.slice(0, this.pos); }
}

/** Reads an xz multibyte integer at p.i. */
function varint(src, p) {
  let n = 0;
  for (let i = 0; i < 9; i++) {
    if (p.i >= src.length) throw new XzError('truncated');
    const b = src[p.i++];
    n += (b & 0x7f) * 2 ** (7 * i);
    if (!(b & 0x80)) return n;
  }
  throw new XzError('bad integer');
}

/** @param {Uint8Array} src */
export function xzDecompress(src) {
  if (!(src instanceof Uint8Array)) src = new Uint8Array(src);
  const out = new Out(Math.max(1 << 16, src.length * 4));
  let i = 0;
  while (i < src.length) {
    // stream padding between streams: zero bytes in groups of four
    if (src[i] === 0) { i++; continue; }
    for (let k = 0; k < 6; k++) if (src[i + k] !== MAGIC[k]) throw new XzError('not an xz stream');
    const check = src[i + 7] & 0x0f;
    i += 12;
    // blocks until the index
    for (;;) {
      if (i >= src.length) throw new XzError('truncated');
      if (src[i] === 0) break; // the index indicator
      const hsize = (src[i] + 1) * 4;
      const flags = src[i + 1];
      const p = { i: i + 2 };
      if (flags & 0x40) varint(src, p); // compressed size
      if (flags & 0x80) varint(src, p); // uncompressed size
      const nFilters = (flags & 3) + 1;
      let dictProp = -1;
      for (let f = 0; f < nFilters; f++) {
        const id = varint(src, p);
        const psize = varint(src, p);
        if (id === 0x21) dictProp = src[p.i];
        else throw new XzError(`filter ${id} is not supported`);
        p.i += psize;
      }
      if (dictProp < 0 || dictProp > 40) throw new XzError('no LZMA2 filter');
      i += hsize;
      i = lzma2(src, i, out);
      while (i & 3) i++; // block padding (relative to the stream start, which is 4 aligned in a ZIM cluster too)
      i += CHECK_SIZE[check];
    }
    // the index: indicator, count, records, padding, CRC32; then the 12 byte footer
    const p = { i: i + 1 };
    const count = varint(src, p);
    for (let r = 0; r < count; r++) { varint(src, p); varint(src, p); }
    i = p.i;
    while (i & 3) i++;
    i += 4 + 12;
  }
  return out.result();
}

/* ---------- LZMA2 and LZMA ---------- */

const PROB_INIT = 1024;

function lzma2(src, i, out) {
  const d = new Lzma(out);
  let needProps = true;
  for (;;) {
    if (i >= src.length) throw new XzError('truncated LZMA2 data');
    const c = src[i++];
    if (c === 0) return i;
    if (c === 1 || c === 2) {
      const size = ((src[i] << 8) | src[i + 1]) + 1;
      i += 2;
      if (i + size > src.length) throw new XzError('truncated chunk');
      out.ensure(size);
      out.buf.set(src.subarray(i, i + size), out.pos);
      out.pos += size;
      i += size;
      continue;
    }
    if (c < 0x80) throw new XzError('bad LZMA2 control byte');
    const unpacked = ((c & 0x1f) << 16) + (src[i] << 8) + src[i + 1] + 1;
    const packed = ((src[i + 2] << 8) | src[i + 3]) + 1;
    i += 4;
    const mode = (c >> 5) & 3;
    if (mode >= 2) { d.props(src[i++]); needProps = false; }
    else if (needProps) throw new XzError('LZMA2 chunk without properties');
    if (mode >= 1) d.reset();
    if (i + packed > src.length) throw new XzError('truncated chunk');
    d.decode(src, i, i + packed, unpacked);
    i += packed;
  }
}

class Lzma {
  constructor(out) { this.out = out; this.lc = 3; this.lp = 0; this.pb = 2; this.probs = null; }

  props(b) {
    if (b >= 225) throw new XzError('bad LZMA properties');
    this.lc = b % 9;
    b = (b / 9) | 0;
    this.lp = b % 5;
    this.pb = (b / 5) | 0;
    if (this.lc + this.lp > 4) throw new XzError('bad LZMA2 properties');
    this.probs = null;
  }

  reset() {
    // probabilities: literals, then the fixed models
    const lit = 0x300 << (this.lc + this.lp);
    this.LIT = 0;
    this.IS_MATCH = lit;
    this.IS_REP = this.IS_MATCH + 192;
    this.IS_REP_G0 = this.IS_REP + 12;
    this.IS_REP_G1 = this.IS_REP_G0 + 12;
    this.IS_REP_G2 = this.IS_REP_G1 + 12;
    this.IS_REP0_LONG = this.IS_REP_G2 + 12;
    this.POS_SLOT = this.IS_REP0_LONG + 192;
    this.SPEC_POS = this.POS_SLOT + 256;
    this.ALIGN = this.SPEC_POS + 115;
    this.LEN = this.ALIGN + 16;
    this.REP_LEN = this.LEN + 514;
    const total = this.REP_LEN + 514;
    if (!this.probs || this.probs.length !== total) this.probs = new Uint16Array(total);
    this.probs.fill(PROB_INIT);
    this.state = 0;
    this.rep0 = this.rep1 = this.rep2 = this.rep3 = 0;
  }

  decode(src, start, end, unpacked) {
    // range decoder over src[start..end)
    let i = start;
    if (src[i] !== 0) throw new XzError('bad range coder start');
    let code = ((src[i + 1] << 24) | (src[i + 2] << 16) | (src[i + 3] << 8) | src[i + 4]) >>> 0;
    let range = 0xffffffff;
    i += 5;
    const probs = this.probs;
    const bit = (k) => {
      const p = probs[k];
      const bound = (range >>> 11) * p;
      let b;
      if (code < bound) { range = bound; probs[k] = p + ((2048 - p) >>> 5); b = 0; }
      else { range -= bound; code -= bound; probs[k] = p - (p >>> 5); b = 1; }
      if (range < 0x1000000) { range = (range * 256) >>> 0; code = ((code * 256) + (i < end ? src[i++] : 0)) >>> 0; }
      return b;
    };
    const tree = (base, bits) => {
      let m = 1;
      for (let k = 0; k < bits; k++) m = (m << 1) | bit(base + m);
      return m - (1 << bits);
    };
    const reverse = (base, bits) => {
      let m = 1;
      let sym = 0;
      for (let k = 0; k < bits; k++) { const b = bit(base + m); m = (m << 1) | b; sym |= b << k; }
      return sym;
    };
    const direct = (bits) => {
      let r = 0;
      for (let k = 0; k < bits; k++) {
        range >>>= 1;
        let b = 0;
        if (code >= range) { code -= range; b = 1; }
        r = ((r << 1) | b) >>> 0;
        if (range < 0x1000000) { range = (range * 256) >>> 0; code = ((code * 256) + (i < end ? src[i++] : 0)) >>> 0; }
      }
      return r;
    };
    const length = (base, posState) => {
      if (!bit(base)) return tree(base + 2 + (posState << 3), 3);
      if (!bit(base + 1)) return 8 + tree(base + 2 + 128 + (posState << 3), 3);
      return 16 + tree(base + 2 + 256, 8);
    };

    const out = this.out;
    out.ensure(unpacked);
    const buf = out.buf;
    let pos = out.pos;
    const limit = pos + unpacked;
    const { lc, lp } = this;
    const pbMask = (1 << this.pb) - 1;
    const lpMask = (1 << lp) - 1;
    let { state, rep0, rep1, rep2, rep3 } = this;

    while (pos < limit) {
      const posState = pos & pbMask;
      if (!bit(this.IS_MATCH + (state << 4) + posState)) {
        const prev = pos > 0 ? buf[pos - 1] : 0;
        const base = this.LIT + 0x300 * (((pos & lpMask) << lc) + (prev >> (8 - lc)));
        let sym = 1;
        if (state >= 7) {
          let match = buf[pos - rep0 - 1];
          do {
            const mb = (match >> 7) & 1;
            match <<= 1;
            const b = bit(base + ((1 + mb) << 8) + sym);
            sym = (sym << 1) | b;
            if (mb !== b) break;
          } while (sym < 0x100);
        }
        while (sym < 0x100) sym = (sym << 1) | bit(base + sym);
        buf[pos++] = sym & 0xff;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let len;
      if (bit(this.IS_REP + state)) {
        if (pos === 0) throw new XzError('repeat before any data');
        if (!bit(this.IS_REP_G0 + state)) {
          if (!bit(this.IS_REP0_LONG + (state << 4) + posState)) {
            state = state < 7 ? 9 : 11;
            buf[pos] = buf[pos - rep0 - 1];
            pos++;
            continue;
          }
        } else {
          let dist;
          if (!bit(this.IS_REP_G1 + state)) dist = rep1;
          else {
            if (!bit(this.IS_REP_G2 + state)) dist = rep2;
            else { dist = rep3; rep3 = rep2; }
            rep2 = rep1;
          }
          rep1 = rep0;
          rep0 = dist;
        }
        len = length(this.REP_LEN, posState);
        state = state < 7 ? 8 : 11;
      } else {
        rep3 = rep2; rep2 = rep1; rep1 = rep0;
        len = length(this.LEN, posState);
        state = state < 7 ? 7 : 10;
        const slot = tree(this.POS_SLOT + ((len < 3 ? len : 3) << 6), 6);
        if (slot < 4) rep0 = slot;
        else {
          const nb = (slot >> 1) - 1;
          let dist = ((2 | (slot & 1)) << nb) >>> 0;
          if (slot < 14) dist += reverse(this.SPEC_POS + dist - slot, nb);
          else dist += ((direct(nb - 4) << 4) >>> 0) + reverse(this.ALIGN, 4);
          rep0 = dist >>> 0;
          if (rep0 === 0xffffffff) break; // end marker
        }
        if (rep0 >= pos) throw new XzError('distance before the start');
      }
      len += 2;
      if (pos + len > limit) throw new XzError('match past the chunk');
      let from = pos - rep0 - 1;
      for (let k = 0; k < len; k++) buf[pos++] = buf[from++];
    }
    out.pos = pos;
    Object.assign(this, { state, rep0, rep1, rep2, rep3 });
  }
}
