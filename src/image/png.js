// Minimal PNG reading and writing (8 bit gray, RGB, RGBA, palette; no interlace) with node:zlib, for the
// canvas work the engine does itself: outpainting (a bigger canvas and its mask) and image sizes.
import zlib from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export const isPng = (buf) => Buffer.isBuffer(buf) && buf.length > 24 && buf.subarray(0, 8).equals(SIG);
export const isJpeg = (buf) => Buffer.isBuffer(buf) && buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8;

/** Width and height of a PNG or JPEG without decoding it, or null. */
export function imageSize(buf) {
  if (isPng(buf)) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'png' };
  if (isJpeg(buf)) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), type: 'jpeg' };
      }
      i += 2 + len;
    }
  }
  return null;
}

/**
 * Decodes a PNG to RGBA.
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, data: Buffer }}
 */
export function decodePng(buf) {
  if (!isPng(buf)) throw Object.assign(new Error('not a PNG image'), { code: 'bad_request' });
  let p = 8;
  let width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; color = body[9]; interlace = body[12]; }
    else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || interlace) throw Object.assign(new Error('only 8 bit, non interlaced PNG images are supported'), { code: 'bad_request' });
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!ch) throw Object.assign(new Error('unsupported PNG color type'), { code: 'bad_request' });
  if (width * height > 64e6) throw Object.assign(new Error('the image is too large'), { code: 'bad_request' });
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const px = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[x - ch] : 0;
      const b = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c; const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[x] = v & 0xff;
    }
    prev = out;
  }
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * ch;
    let r, g, b, a = 255;
    if (color === 0) { r = g = b = px[s]; }
    else if (color === 4) { r = g = b = px[s]; a = px[s + 1]; }
    else if (color === 2) { r = px[s]; g = px[s + 1]; b = px[s + 2]; }
    else if (color === 6) { r = px[s]; g = px[s + 1]; b = px[s + 2]; a = px[s + 3]; }
    else { const k = px[s]; r = palette?.[k * 3] ?? 0; g = palette?.[k * 3 + 1] ?? 0; b = palette?.[k * 3 + 2] ?? 0; a = trns && k < trns.length ? trns[k] : 255; }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = a;
  }
  return { width, height, data };
}

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const tb = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(tb));
  return Buffer.concat([len, tb, crc]);
}

/** Encodes RGBA pixels (or RGB with channels 3) as a PNG. */
export function encodePng({ width, height, data, channels = 4 }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : channels === 3 ? 2 : 0;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Outpainting input: the picture on a bigger canvas (the new border filled by stretching the nearest edge
 * pixels, which gives the model colors to continue) and a mask that is white where new content goes.
 * Sizes are rounded up to multiples of 64, the extra pixels going to the grown sides.
 * @param {{ width: number, height: number, data: Buffer }} img decoded RGBA
 * @param {{ left?: number, right?: number, top?: number, bottom?: number }} grow pixels per side
 * @param {number} [feather] pixels of the old picture the mask also covers, so the seam blends
 * @returns {{ image: Buffer, mask: Buffer, width: number, height: number, offsetX: number, offsetY: number }}
 */
export function expandCanvas(img, grow, feather = 16) {
  let l = Math.max(0, Math.round(grow.left || 0)), r = Math.max(0, Math.round(grow.right || 0));
  let t = Math.max(0, Math.round(grow.top || 0)), b = Math.max(0, Math.round(grow.bottom || 0));
  const padTo64 = (n, a, z) => {
    const extra = (64 - (n % 64)) % 64;
    if (!extra) return [a, z];
    if (a && z) return [a + Math.floor(extra / 2), z + Math.ceil(extra / 2)];
    return z || !a ? [a, z + extra] : [a + extra, z];
  };
  [l, r] = padTo64(img.width + l + r, l, r);
  [t, b] = padTo64(img.height + t + b, t, b);
  const W = img.width + l + r;
  const H = img.height + t + b;
  const out = Buffer.alloc(W * H * 4);
  const mask = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, y - t));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, x - l));
      const si = (sy * img.width + sx) * 4;
      const di = (y * W + x) * 4;
      out[di] = img.data[si]; out[di + 1] = img.data[si + 1]; out[di + 2] = img.data[si + 2]; out[di + 3] = 255;
      const inside = x >= l && x < l + img.width && y >= t && y < t + img.height;
      let m = inside ? 0 : 255;
      if (inside && feather > 0) {
        const d = Math.min(l ? x - l : Infinity, r ? l + img.width - 1 - x : Infinity, t ? y - t : Infinity, b ? t + img.height - 1 - y : Infinity);
        if (d < feather) m = Math.round(255 * (1 - d / feather));
      }
      mask[y * W + x] = m;
    }
  }
  return { image: encodePng({ width: W, height: H, data: out }), mask: encodePng({ width: W, height: H, data: mask, channels: 1 }), width: W, height: H, offsetX: l, offsetY: t };
}

/** A rectangle of decoded RGBA pixels (clamped to the picture). */
export function cropRgba(img, { x, y, w, h }) {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const W = Math.max(1, Math.min(img.width - x0, Math.round(w)));
  const H = Math.max(1, Math.min(img.height - y0, Math.round(h)));
  const data = Buffer.alloc(W * H * 4);
  for (let r = 0; r < H; r++) img.data.copy(data, r * W * 4, ((y0 + r) * img.width + x0) * 4, ((y0 + r) * img.width + x0 + W) * 4);
  return { width: W, height: H, data, x: x0, y: y0 };
}

/** Bilinear resize of decoded RGBA pixels. */
export function resizeRgba(img, width, height) {
  const W = Math.max(1, Math.round(width)), H = Math.max(1, Math.round(height));
  const data = Buffer.alloc(W * H * 4);
  const sx = img.width / W, sy = img.height / H;
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(img.height - 1, Math.floor(fy)), y1 = Math.min(img.height - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(img.width - 1, Math.floor(fx)), x1 = Math.min(img.width - 1, x0 + 1), tx = fx - x0;
      for (let c = 0; c < 4; c++) {
        const a = img.data[(y0 * img.width + x0) * 4 + c], b = img.data[(y0 * img.width + x1) * 4 + c];
        const d = img.data[(y1 * img.width + x0) * 4 + c], e = img.data[(y1 * img.width + x1) * 4 + c];
        data[(y * W + x) * 4 + c] = Math.round((a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty);
      }
    }
  }
  return { width: W, height: H, data };
}

/**
 * Pastes a patch over a picture at (x, y), blended with a soft edge of feather pixels so the seam does not
 * show (the detail pass for faces and small areas). Returns a new picture.
 */
export function pasteFeathered(img, patch, x, y, feather = 12) {
  const out = { width: img.width, height: img.height, data: Buffer.from(img.data) };
  const f = Math.max(1, feather);
  for (let r = 0; r < patch.height; r++) {
    const ty = y + r;
    if (ty < 0 || ty >= img.height) continue;
    for (let c = 0; c < patch.width; c++) {
      const tx = x + c;
      if (tx < 0 || tx >= img.width) continue;
      const edge = Math.min(r, c, patch.height - 1 - r, patch.width - 1 - c);
      const k = Math.min(1, (edge + 1) / f);
      const si = (r * patch.width + c) * 4, di = (ty * img.width + tx) * 4;
      for (let ch = 0; ch < 3; ch++) out.data[di + ch] = Math.round(out.data[di + ch] * (1 - k) + patch.data[si + ch] * k);
    }
  }
  return out;
}
