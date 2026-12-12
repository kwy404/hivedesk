// A small PNG reader and writer for screenshots (gray, RGB, RGBA and palette at any depth, not interlaced), with crop,
// downscale and a cheap "did the screen change" comparison. Pure JS on node:zlib, no dependency.
import zlib from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Width and height from the IHDR chunk, without decoding. Null when it is not a PNG. */
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || !buf.subarray(0, 8).equals(SIG)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * Decodes a PNG into raw pixels: gray, gray with alpha, RGB, RGBA and palette images at any bit depth
 * (screenshot tools differ: some write 16 bit or palette files). Interlaced files are refused.
 * @returns {{ width: number, height: number, channels: number, data: Buffer }} 3 or 4 channels of 8 bits
 */
export function decodePng(buf) {
  if (!pngSize(buf)) throw Object.assign(new Error('not a PNG image'), { code: 'bad_png' });
  let pos = 8;
  let ihdr = null;
  let plte = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'PLTE') plte = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const ch = ihdr && (ihdr.color === 3 ? 1 : CHANNELS[ihdr.color]);
  const okDepth = ihdr && (ihdr.color === 3 ? [1, 2, 4, 8].includes(ihdr.depth) : ihdr.color === 0 ? [1, 2, 4, 8, 16].includes(ihdr.depth) : [8, 16].includes(ihdr.depth));
  if (!ihdr || !ch || !okDepth || ihdr.interlace || (ihdr.color === 3 && !plte)) throw Object.assign(new Error('unsupported PNG format'), { code: 'bad_png' });
  const { width, height, depth } = ihdr;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  // unfilter the scanlines in bytes; bpp is the byte distance to the pixel on the left (at least 1)
  const stride = Math.ceil((width * ch * depth) / 8);
  const bpp = Math.max(1, (ch * depth) / 8);
  const lines = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = lines.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    prev = cur;
  }
  // one sample (channel value) of one pixel, read at its bit depth
  const sample = (y, i) => {
    const row = y * stride;
    if (depth === 8) return lines[row + i];
    if (depth === 16) return lines[row + i * 2];
    const bit = i * depth;
    return (lines[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const alpha = ihdr.color === 4 || ihdr.color === 6 || (ihdr.color === 3 && !!trns);
  const n = alpha ? 4 : 3;
  const data = Buffer.alloc(width * height * n);
  const scale = depth < 8 && ihdr.color === 0 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0, j = 0; y < height; y++) {
    for (let x = 0; x < width; x++, j += n) {
      if (ihdr.color === 3) {
        const k = sample(y, x);
        data[j] = plte[k * 3] ?? 0; data[j + 1] = plte[k * 3 + 1] ?? 0; data[j + 2] = plte[k * 3 + 2] ?? 0;
        if (alpha) data[j + 3] = k < trns.length ? trns[k] : 255;
      } else if (ch <= 2) {
        data[j] = data[j + 1] = data[j + 2] = Math.round(sample(y, x * ch) * scale);
        if (alpha) data[j + 3] = sample(y, x * ch + 1);
      } else {
        for (let c = 0; c < n; c++) data[j + c] = sample(y, x * ch + c);
      }
    }
  }
  return { width, height, channels: n, data };
}

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(tb));
  return Buffer.concat([len, tb, crc]);
}

/** Encodes raw RGB or RGBA pixels as a PNG. */
export function encodePng({ width, height, channels, data }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A rectangle of an image (clamped to it). */
export function cropImage(img, { x, y, w, h }) {
  const x0 = Math.max(0, Math.min(img.width, Math.round(x)));
  const y0 = Math.max(0, Math.min(img.height, Math.round(y)));
  const x1 = Math.max(x0, Math.min(img.width, Math.round(x + w)));
  const y1 = Math.max(y0, Math.min(img.height, Math.round(y + h)));
  const cw = x1 - x0, chh = y1 - y0, c = img.channels;
  const data = Buffer.alloc(cw * chh * c);
  for (let r = 0; r < chh; r++) img.data.copy(data, r * cw * c, ((y0 + r) * img.width + x0) * c, ((y0 + r) * img.width + x1) * c);
  return { width: cw, height: chh, channels: c, data };
}

/** Box filter downscale so the width is at most maxWidth (the height follows). */
export function scaleDown(img, maxWidth) {
  if (!maxWidth || img.width <= maxWidth) return img;
  const f = img.width / maxWidth;
  const w = Math.max(1, Math.round(img.width / f));
  const h = Math.max(1, Math.round(img.height / f));
  return resample(img, w, h);
}

function resample(img, w, h) {
  const c = img.channels;
  const data = Buffer.alloc(w * h * c);
  const sx = img.width / w, sy = img.height / h;
  const sum = new Float64Array(c);
  for (let y = 0; y < h; y++) {
    const ya = Math.floor(y * sy), yb = Math.max(ya + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const xa = Math.floor(x * sx), xb = Math.max(xa + 1, Math.floor((x + 1) * sx));
      sum.fill(0);
      let n = 0;
      // Sample at most 4x4 source pixels per target pixel: enough for a thumbnail, cheap on one CPU.
      const stepY = Math.max(1, Math.floor((yb - ya) / 4)), stepX = Math.max(1, Math.floor((xb - xa) / 4));
      for (let yy = ya; yy < yb && yy < img.height; yy += stepY) {
        for (let xx = xa; xx < xb && xx < img.width; xx += stepX) {
          const i = (yy * img.width + xx) * c;
          for (let k = 0; k < c; k++) sum[k] += img.data[i + k];
          n++;
        }
      }
      const o = (y * w + x) * c;
      for (let k = 0; k < c; k++) data[o + k] = n ? Math.round(sum[k] / n) : 0;
    }
  }
  return { width: w, height: h, channels: c, data };
}

/** A small grayscale thumbnail, for comparing two screens. */
export function thumbnail(img, w = 64, h = 40) {
  const small = resample(img, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const j = i * small.channels;
    out[i] = (small.data[j] * 3 + small.data[j + 1] * 6 + small.data[j + 2]) / 10;
  }
  return out;
}

/**
 * How much two screenshots differ, 0 (same) to 255. Images that cannot be decoded are compared byte by byte (0 or 255).
 */
export function screenDifference(a, b) {
  if (!a || !b) return 255;
  try {
    const ta = thumbnail(decodePng(a));
    const tb = thumbnail(decodePng(b));
    let total = 0;
    let most = 0;
    for (let i = 0; i < ta.length; i++) {
      const d = Math.abs(ta[i] - tb[i]);
      total += d;
      if (d > most) most = d;
    }
    // A small local change (a menu, a typed word) matters as much as a faint global one.
    return Math.max(total / ta.length, most > 40 ? 2 : 0);
  } catch {
    return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b) ? 0 : 255;
  }
}
