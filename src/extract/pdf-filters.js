// PDF stream filters: FlateDecode (with PNG and TIFF predictors), LZWDecode, ASCIIHexDecode,
// ASCII85Decode and RunLengthDecode. Image only filters (DCT, JPX, CCITT, JBIG2) are not decoded.
import zlib from 'node:zlib';
import { Dict, nameOf } from './pdf-lexer.js';

export const MAX_STREAM_BYTES = 96 * 1024 * 1024;

const ABBREV = { Fl: 'FlateDecode', LZW: 'LZWDecode', AHx: 'ASCIIHexDecode', A85: 'ASCII85Decode', RL: 'RunLengthDecode', DCT: 'DCTDecode', CCF: 'CCITTFaxDecode' };
export const IMAGE_FILTERS = new Set(['DCTDecode', 'JPXDecode', 'CCITTFaxDecode', 'JBIG2Decode']);

export class FilterError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function inflate(data, warn) {
  if (!data.length) return data;
  const opts = { maxOutputLength: MAX_STREAM_BYTES };
  try { return zlib.inflateSync(data, opts); } catch (err) {
    if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new FilterError('too_large', 'a stream is too large');
  }
  // Damaged or truncated data: keep what inflates, try raw deflate (no zlib header) too.
  for (const fn of [zlib.inflateSync, zlib.inflateRawSync]) {
    try {
      const out = fn(data, { ...opts, finishFlush: zlib.constants.Z_SYNC_FLUSH });
      if (out.length) { warn?.('damaged_stream'); return out; }
    } catch { /* next */ }
  }
  // Skip a broken two byte header.
  try { const out = zlib.inflateRawSync(data.subarray(2), { ...opts, finishFlush: zlib.constants.Z_SYNC_FLUSH }); warn?.('damaged_stream'); return out; } catch { /* nothing */ }
  warn?.('damaged_stream');
  return Buffer.alloc(0);
}

function asciiHex(data) {
  const out = [];
  let hi = -1;
  for (const c of data) {
    if (c === 62) break;
    let v = -1;
    if (c >= 48 && c <= 57) v = c - 48;
    else if (c >= 65 && c <= 70) v = c - 55;
    else if (c >= 97 && c <= 102) v = c - 87;
    if (v < 0) continue;
    if (hi < 0) hi = v; else { out.push((hi << 4) | v); hi = -1; }
  }
  if (hi >= 0) out.push(hi << 4);
  return Buffer.from(out);
}

function ascii85(data) {
  const out = [];
  let tuple = 0;
  let count = 0;
  let i = 0;
  if (data[0] === 60 && data[1] === 126) i = 2; // optional "<~"
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 126) break; // "~>"
    if (c <= 32) continue;
    if (c === 122 && count === 0) { out.push(0, 0, 0, 0); continue; }
    if (c < 33 || c > 117) continue;
    tuple = tuple * 85 + (c - 33);
    if (++count === 5) {
      out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255);
      tuple = 0;
      count = 0;
    }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
    const bytes = [(tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255];
    out.push(...bytes.slice(0, count - 1));
  }
  return Buffer.from(out);
}

function runLength(data) {
  const out = [];
  for (let i = 0; i < data.length;) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) { for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]); } else { const v = data[i++]; for (let k = 0; k < 257 - n; k++) out.push(v); }
  }
  return Buffer.from(out);
}

function lzw(data, early = 1) {
  const out = [];
  const dict = [];
  const reset = () => { dict.length = 0; for (let k = 0; k < 256; k++) dict.push([k]); dict.push(null, null); };
  reset();
  let bits = 9;
  let buf = 0;
  let nbits = 0;
  let prev = null;
  for (let i = 0; i < data.length; i++) {
    buf = (buf << 8) | data[i];
    nbits += 8;
    while (nbits >= bits) {
      const code = (buf >>> (nbits - bits)) & ((1 << bits) - 1);
      nbits -= bits;
      buf &= (1 << nbits) - 1;
      if (code === 256) { reset(); bits = 9; prev = null; continue; }
      if (code === 257) return Buffer.from(out);
      let entry;
      if (code < dict.length && dict[code]) entry = dict[code];
      else if (prev) entry = prev.concat(prev[0]);
      else return Buffer.from(out);
      for (const v of entry) out.push(v);
      if (out.length > MAX_STREAM_BYTES) throw new FilterError('too_large', 'a stream is too large');
      if (prev && dict.length < 4096) dict.push(prev.concat(entry[0]));
      prev = entry;
      const next = dict.length + early;
      if (next >= 4096) bits = 12; else if (next >= 2048) bits = 12; else if (next >= 1024) bits = 11; else if (next >= 512) bits = 10;
    }
  }
  return Buffer.from(out);
}

/** Undoes a PNG (10..15) or TIFF (2) predictor. */
export function unpredict(data, parms) {
  const get = (k, d) => { const v = parms instanceof Dict ? parms.get(k) : undefined; return typeof v === 'number' ? v : d; };
  const predictor = get('Predictor', 1);
  if (predictor <= 1) return data;
  const colors = Math.max(1, get('Colors', 1));
  const bpc = Math.max(1, get('BitsPerComponent', 8));
  const columns = Math.max(1, get('Columns', 1));
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((columns * colors * bpc) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return data;
    const out = Buffer.from(data);
    for (let r = 0; r + rowLen <= out.length; r += rowLen) for (let i = bpp; i < rowLen; i++) out[r + i] = (out[r + i] + out[r + i - bpp]) & 255;
    return out;
  }
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = Buffer.alloc(rows * rowLen);
  let prev = Buffer.alloc(rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)];
    const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const cur = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let i = 0; i < rowLen; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      switch (type) {
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: break;
      }
      cur[i] = v & 255;
    }
    prev = cur;
  }
  return out;
}

/** The filter names and their parameters of a stream dictionary, abbreviations expanded. */
export function filtersOf(dict, resolve = (v) => v) {
  let f = resolve(dict.get('Filter') ?? dict.get('F'));
  let p = resolve(dict.get('DecodeParms') ?? dict.get('DP'));
  if (!Array.isArray(f)) f = f ? [f] : [];
  if (!Array.isArray(p)) p = [p];
  return f.map((x, i) => { const n = nameOf(resolve(x)) || ''; return { name: ABBREV[n] || n, parms: resolve(p[i]) }; });
}

/**
 * Applies the filters of a stream to its raw bytes. Stops before an image filter (returns null),
 * an unknown filter warns and returns null.
 */
export function decodeFilters(raw, filters, warn) {
  let data = raw;
  for (const { name, parms } of filters) {
    if (IMAGE_FILTERS.has(name)) return null;
    if (name === 'FlateDecode') data = unpredict(inflate(data, warn), parms);
    else if (name === 'LZWDecode') {
      const early = parms instanceof Dict && parms.get('EarlyChange') === 0 ? 0 : 1;
      data = unpredict(lzw(data, early), parms);
    } else if (name === 'ASCIIHexDecode') data = asciiHex(data);
    else if (name === 'ASCII85Decode') data = ascii85(data);
    else if (name === 'RunLengthDecode') data = runLength(data);
    else if (name === 'Crypt' || name === '') continue;
    else { warn?.('unknown_filter'); return null; }
  }
  return data;
}
