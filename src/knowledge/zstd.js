// A Zstandard decoder in plain JavaScript, written for HiveDesk from RFC 8878 (Zstandard compression and the
// application/zstd media type). It reads the clusters of current Kiwix ZIM files. Dictionaries are not supported
// (ZIM files do not use them); the optional content checksum is skipped (the ZIM file has its own MD5).
// When the running Node has zlib.zstdDecompressSync (22.15 and later) the plug-in uses that instead; this file
// keeps Node 20 and every other runtime working.
//
//   zstdDecompress(bytes: Uint8Array): Uint8Array

export class ZstdError extends Error {
  constructor(message) { super(`zstd: ${message}`); this.code = 'corrupt'; }
}

const MAGIC = 0xfd2fb528;

/* ---------- fixed tables (RFC 8878, 3.1.1.3.2) ---------- */

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [];
const ML_BITS = [];
for (let i = 0; i < 32; i++) { ML_BASE.push(i + 3); ML_BITS.push(0); }
ML_BASE.push(35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539);
ML_BITS.push(1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
const LL_DEFAULT = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1];
const ML_DEFAULT = [1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1];
const OF_DEFAULT = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];

const highBit = (n) => 31 - Math.clz32(n);

/* ---------- bit readers ---------- */

/** Little-endian forward bits (FSE table descriptions). */
class ForwardBits {
  constructor(src, start, end) { this.src = src; this.bit = start * 8; this.end = end; }
  peek(n) {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const b = this.bit + k;
      const byte = (b >> 3) < this.end ? this.src[b >> 3] : 0;
      v |= ((byte >> (b & 7)) & 1) << k;
    }
    return v >>> 0;
  }
  skip(n) { this.bit += n; }
  read(n) { const v = this.peek(n); this.bit += n; return v; }
  bytePos() { return (this.bit + 7) >> 3; }
}

/** Backward bits (Huffman streams and sequences): read from the end, after the final 1 bit of padding. */
class BackwardBits {
  constructor(src, start, end) {
    if (end <= start) throw new ZstdError('empty bit stream');
    const last = src[end - 1];
    if (!last) throw new ZstdError('bad bit stream end');
    this.src = src;
    this.start = start;
    this.pos = (end - start - 1) * 8 + highBit(last); // bits left
  }
  /** n <= 25 bits; bits before the start read as zeros (pos may go negative, which marks an overflow). */
  read(n) {
    if (n === 0) return 0;
    const v = this.peek(n);
    this.pos -= n;
    return v;
  }
  peek(n) {
    if (n === 0) return 0;
    let lo = this.pos - n;
    let shift = 0;
    if (lo < 0) { shift = -lo; lo = 0; }
    const byte = lo >> 3;
    const src = this.src;
    const s = this.start + byte;
    const word = (src[s] | (src[s + 1] << 8) | (src[s + 2] << 16) | (src[s + 3] << 24)) >>> 0;
    const avail = n - shift;
    if (avail <= 0) return 0;
    const v = (word >>> (lo & 7)) & ((1 << avail) - 1);
    return (v << shift) >>> 0;
  }
  readLong(n) { return n > 24 ? this.read(n - 24) * 16777216 + this.read(24) : this.read(n); }
}

/* ---------- FSE ---------- */

/** Reads a normalized distribution; returns { probs, log, end }. */
function readFseTable(src, start, end, maxLog, maxSym) {
  const br = new ForwardBits(src, start, end);
  const log = br.read(4) + 5;
  if (log > maxLog) throw new ZstdError('FSE accuracy too high');
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let nbBits = log + 1;
  const probs = [];
  let sym = 0;
  let prev0 = false;
  while (remaining > 1 && sym <= maxSym) {
    if (prev0) {
      let n0 = sym;
      while (br.peek(16) === 0xffff) { n0 += 24; br.skip(16); }
      while (br.peek(2) === 3) { n0 += 3; br.skip(2); }
      n0 += br.read(2);
      while (sym < n0) probs[sym++] = 0;
      if (sym > maxSym) break;
    }
    const max = (2 * threshold - 1) - remaining;
    let count;
    const low = br.peek(nbBits - 1);
    if (low < max) { count = low; br.skip(nbBits - 1); } else {
      count = br.peek(nbBits);
      if (count >= threshold) count -= max;
      br.skip(nbBits);
    }
    count--;
    remaining -= count < 0 ? -count : count;
    probs[sym++] = count;
    prev0 = count === 0;
    while (remaining < threshold) { nbBits--; threshold >>= 1; }
  }
  if (remaining !== 1) throw new ZstdError('bad FSE distribution');
  while (sym <= maxSym) probs[sym++] = 0;
  return { probs, log, end: br.bytePos() };
}

/** The decoding table of a distribution: per state { sym, nb, base }. */
function buildFse(probs, log) {
  const size = 1 << log;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  const base = new Uint16Array(size);
  let high = size - 1;
  const next = new Uint16Array(probs.length);
  for (let s = 0; s < probs.length; s++) {
    if (probs[s] === -1) { sym[high--] = s; next[s] = 1; } else next[s] = probs[s];
  }
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let p = 0;
  for (let s = 0; s < probs.length; s++) {
    for (let i = 0; i < probs[s]; i++) {
      sym[p] = s;
      do p = (p + step) & mask; while (p > high);
    }
  }
  if (p !== 0) throw new ZstdError('bad FSE table');
  for (let u = 0; u < size; u++) {
    const s = sym[u];
    const n = next[s]++;
    nb[u] = log - highBit(n);
    base[u] = (n << nb[u]) - size;
  }
  return { sym, nb, base, log };
}

const rleTable = (s) => ({ sym: Uint8Array.of(s), nb: Uint8Array.of(0), base: Uint16Array.of(0), log: 0 });
const LL_PRE = buildFse(LL_DEFAULT, 6);
const ML_PRE = buildFse(ML_DEFAULT, 6);
const OF_PRE = buildFse(OF_DEFAULT, 5);

/* ---------- Huffman ---------- */

function readHuffman(src, i, end) {
  const header = src[i++];
  const weights = [];
  if (header >= 128) {
    const n = header - 127;
    for (let k = 0; k < n; k++) weights.push(k & 1 ? src[i + (k >> 1)] & 15 : src[i + (k >> 1)] >> 4);
    i += (n + 1) >> 1;
  } else {
    const cEnd = i + header;
    if (cEnd > end) throw new ZstdError('truncated Huffman weights');
    const t = readFseTable(src, i, cEnd, 6, 255);
    const dt = buildFse(t.probs, t.log);
    const br = new BackwardBits(src, t.end, cEnd);
    let s1 = br.read(dt.log);
    let s2 = br.read(dt.log);
    for (;;) {
      weights.push(dt.sym[s1]);
      s1 = dt.base[s1] + br.read(dt.nb[s1]);
      if (br.pos < 0) { weights.push(dt.sym[s2]); break; }
      weights.push(dt.sym[s2]);
      s2 = dt.base[s2] + br.read(dt.nb[s2]);
      if (br.pos < 0) { weights.push(dt.sym[s1]); break; }
      if (weights.length > 255) throw new ZstdError('too many Huffman weights');
    }
    i = cEnd;
  }
  let total = 0;
  for (const w of weights) if (w) total += 1 << (w - 1);
  if (!total) throw new ZstdError('empty Huffman tree');
  const maxBits = highBit(total) + 1;
  const rest = (1 << maxBits) - total;
  if (rest & (rest - 1)) throw new ZstdError('bad Huffman tree');
  weights.push(highBit(rest) + 1);
  if (maxBits > 11) throw new ZstdError('Huffman tree too deep');
  // the table: lower weights (longer codes) first, each symbol in order
  const size = 1 << maxBits;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  const rank = new Array(maxBits + 2).fill(0);
  for (const w of weights) if (w) rank[w]++;
  let start = 0;
  const startOf = [];
  for (let w = 1; w <= maxBits; w++) { startOf[w] = start; start += rank[w] << (w - 1); }
  weights.forEach((w, s) => {
    if (!w) return;
    const len = 1 << (w - 1);
    const at = startOf[w];
    sym.fill(s, at, at + len);
    nb.fill(maxBits + 1 - w, at, at + len);
    startOf[w] += len;
  });
  return { table: { sym, nb, maxBits }, end: i };
}

function huffStream(src, start, end, table, out, o, n) {
  const br = new BackwardBits(src, start, end);
  const { sym, nb, maxBits } = table;
  for (let k = 0; k < n; k++) {
    const v = br.peek(maxBits);
    out[o + k] = sym[v];
    br.pos -= nb[v];
  }
  if (br.pos !== 0) throw new ZstdError('Huffman stream size mismatch');
}

/* ---------- frames and blocks ---------- */

class Out {
  constructor(size) { this.buf = new Uint8Array(Math.max(size, 1024)); this.pos = 0; }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.pos));
    this.buf = b;
  }
}

/** @param {Uint8Array} src */
export function zstdDecompress(src) {
  if (!(src instanceof Uint8Array)) src = new Uint8Array(src);
  const out = new Out(src.length * 4);
  let i = 0;
  while (i + 4 <= src.length) {
    const magic = (src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)) >>> 0;
    if ((magic & 0xfffffff0) === 0x184d2a50) { // skippable frame
      const len = (src[i + 4] | (src[i + 5] << 8) | (src[i + 6] << 16) | (src[i + 7] << 24)) >>> 0;
      i += 8 + len;
      continue;
    }
    if (magic !== MAGIC) throw new ZstdError('not a zstd frame');
    i = frame(src, i + 4, out);
  }
  return out.buf.slice(0, out.pos);
}

function frame(src, i, out) {
  const fhd = src[i++];
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  const checksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  if (fhd & 8) throw new ZstdError('reserved bit set');
  if (!single) i++; // window descriptor: the whole output is the window here
  const dictSize = [0, 1, 2, 4][dictFlag];
  let dictId = 0;
  for (let k = 0; k < dictSize; k++) dictId += src[i + k] * 2 ** (8 * k);
  if (dictId) throw new ZstdError('dictionaries are not supported');
  i += dictSize;
  const fcsSize = fcsFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
  let fcs = 0;
  for (let k = 0; k < fcsSize; k++) fcs += src[i + k] * 2 ** (8 * k);
  if (fcsSize === 2) fcs += 256;
  i += fcsSize;
  if (fcs && fcs < 2 ** 31) out.ensure(fcs);
  const st = { rep: [1, 4, 8], huff: null, ll: null, ml: null, of: null, frameStart: out.pos };
  for (;;) {
    if (i + 3 > src.length) throw new ZstdError('truncated block header');
    const bh = src[i] | (src[i + 1] << 8) | (src[i + 2] << 16);
    i += 3;
    const last = bh & 1;
    const type = (bh >> 1) & 3;
    const size = bh >>> 3;
    if (type === 0) {
      if (i + size > src.length) throw new ZstdError('truncated raw block');
      out.ensure(size);
      out.buf.set(src.subarray(i, i + size), out.pos);
      out.pos += size;
      i += size;
    } else if (type === 1) {
      out.ensure(size);
      out.buf.fill(src[i], out.pos, out.pos + size);
      out.pos += size;
      i += 1;
    } else if (type === 2) {
      if (i + size > src.length) throw new ZstdError('truncated block');
      block(src, i, i + size, out, st);
      i += size;
    } else throw new ZstdError('reserved block type');
    if (last) break;
  }
  if (checksum) i += 4;
  return i;
}

function block(src, i, end, out, st) {
  /* literals */
  const b0 = src[i];
  const ltype = b0 & 3;
  const sf = (b0 >> 2) & 3;
  let regen;
  let lits;
  if (ltype === 0 || ltype === 1) {
    if (sf === 0 || sf === 2) { regen = b0 >> 3; i += 1; } else if (sf === 1) { regen = (b0 >> 4) + (src[i + 1] << 4); i += 2; } else { regen = (b0 >> 4) + (src[i + 1] << 4) + (src[i + 2] << 12); i += 3; }
    if (ltype === 0) { lits = src.subarray(i, i + regen); i += regen; } else { lits = new Uint8Array(regen).fill(src[i]); i += 1; }
  } else {
    let csize;
    let streams = 4;
    if (sf === 0 || sf === 1) {
      const h = b0 | (src[i + 1] << 8) | (src[i + 2] << 16);
      regen = (h >>> 4) & 0x3ff; csize = (h >>> 14) & 0x3ff; i += 3;
      if (sf === 0) streams = 1;
    } else if (sf === 2) {
      const h = (b0 | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)) >>> 0;
      regen = (h >>> 4) & 0x3fff; csize = (h >>> 18) & 0x3fff; i += 4;
    } else {
      const h = (b0 | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)) >>> 0;
      regen = (h >>> 4) & 0x3ffff; csize = (h >>> 22) + (src[i + 4] << 10); i += 5;
    }
    const lend = i + csize;
    if (lend > end) throw new ZstdError('truncated literals');
    if (ltype === 2) { const r = readHuffman(src, i, lend); st.huff = r.table; i = r.end; } else if (!st.huff) throw new ZstdError('no Huffman table to repeat');
    lits = new Uint8Array(regen);
    if (streams === 1) huffStream(src, i, lend, st.huff, lits, 0, regen);
    else {
      const s1 = src[i] | (src[i + 1] << 8);
      const s2 = src[i + 2] | (src[i + 3] << 8);
      const s3 = src[i + 4] | (src[i + 5] << 8);
      const q = (regen + 3) >> 2;
      let p = i + 6;
      huffStream(src, p, p + s1, st.huff, lits, 0, q); p += s1;
      huffStream(src, p, p + s2, st.huff, lits, q, q); p += s2;
      huffStream(src, p, p + s3, st.huff, lits, 2 * q, q); p += s3;
      huffStream(src, p, lend, st.huff, lits, 3 * q, regen - 3 * q);
    }
    i = lend;
  }

  /* sequences */
  let nseq = src[i++];
  if (nseq >= 128) {
    if (nseq < 255) nseq = ((nseq - 128) << 8) + src[i++];
    else { nseq = src[i] + (src[i + 1] << 8) + 0x7f00; i += 2; }
  }
  out.ensure(regen + 1024);
  if (!nseq) {
    out.buf.set(lits, out.pos);
    out.pos += lits.length;
    return;
  }
  const modes = src[i++];
  const pick = (mode, pre, maxLog, maxSym, key) => {
    if (mode === 0) st[key] = pre;
    else if (mode === 1) st[key] = rleTable(src[i++]);
    else if (mode === 2) { const t = readFseTable(src, i, end, maxLog, maxSym); st[key] = buildFse(t.probs, t.log); i = t.end; } else if (!st[key]) throw new ZstdError('no table to repeat');
    return st[key];
  };
  const llT = pick(modes >> 6, LL_PRE, 9, 35, 'll');
  const ofT = pick((modes >> 4) & 3, OF_PRE, 8, 31, 'of');
  const mlT = pick((modes >> 2) & 3, ML_PRE, 9, 52, 'ml');
  const br = new BackwardBits(src, i, end);
  let ll = br.read(llT.log);
  let of = br.read(ofT.log);
  let ml = br.read(mlT.log);
  const rep = st.rep;
  let lp = 0;
  for (let n = 0; n < nseq; n++) {
    const ofCode = ofT.sym[of];
    const llCode = llT.sym[ll];
    const mlCode = mlT.sym[ml];
    if (ofCode > 31 || llCode > 35 || mlCode > 52) throw new ZstdError('bad sequence code');
    let offset = 2 ** ofCode + br.readLong(ofCode);
    const mlen = ML_BASE[mlCode] + br.read(ML_BITS[mlCode]);
    const llen = LL_BASE[llCode] + br.read(LL_BITS[llCode]);
    // repeat offsets
    if (offset > 3) { rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = offset -= 3; } else {
      const idx = offset - 1 + (llen === 0 ? 1 : 0);
      if (idx === 0) offset = rep[0];
      else {
        offset = idx === 3 ? rep[0] - 1 : rep[idx];
        if (idx > 1) rep[2] = rep[1];
        rep[1] = rep[0];
        rep[0] = offset;
      }
    }
    if (n !== nseq - 1) {
      ll = llT.base[ll] + br.read(llT.nb[ll]);
      ml = mlT.base[ml] + br.read(mlT.nb[ml]);
      of = ofT.base[of] + br.read(ofT.nb[of]);
    }
    // execute
    if (lp + llen > lits.length) throw new ZstdError('literals overrun');
    out.ensure(llen + mlen);
    const buf = out.buf;
    let pos = out.pos;
    buf.set(lits.subarray(lp, lp + llen), pos);
    pos += llen;
    lp += llen;
    if (offset > pos - st.frameStart || offset <= 0) throw new ZstdError('offset before the start');
    let from = pos - offset;
    for (let k = 0; k < mlen; k++) buf[pos++] = buf[from++];
    out.pos = pos;
  }
  if (br.pos !== 0) throw new ZstdError('sequence stream size mismatch');
  const rest = lits.length - lp;
  out.ensure(rest);
  out.buf.set(lits.subarray(lp), out.pos);
  out.pos += rest;
}
