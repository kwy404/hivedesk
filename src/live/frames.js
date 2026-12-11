// Cheap change detection for live mode. A screen capture (PNG) becomes a small grid of gray cells; two
// grids are compared cell by cell, for the whole screen or only the area around the step the user is
// asked to do. The model is asked only when this says the screen changed meaningfully (or the user spoke),
// so a still screen costs one PNG decode per frame and nothing more.
//
// The PNG decoder is minimal on purpose: 8 bit gray, gray+alpha, RGB and RGBA, not interlaced (what every
// capture path of src/control/screen.js writes). Anything else falls back to comparing the bytes.
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

export const GRID = Object.freeze({ w: 48, h: 27 });

/**
 * Decodes an 8 bit, non interlaced PNG into raw pixels.
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, channels: number, data: Buffer } | null}
 */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(SIG)) return null;
  let off = 8;
  let ihdr = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
  }
  if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0 || !CHANNELS[ihdr.color]) return null;
  if (ihdr.width < 1 || ihdr.height < 1 || ihdr.width * ihdr.height > 80e6) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return null; }
  const ch = CHANNELS[ihdr.color];
  const stride = ihdr.width * ch;
  if (raw.length < (stride + 1) * ihdr.height) return null;
  const out = Buffer.alloc(stride * ihdr.height);
  for (let y = 0; y < ihdr.height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i];
      const a = i >= ch ? out[dst + i - ch] : 0;
      const b = y > 0 ? out[dst - stride + i] : 0;
      const c = y > 0 && i >= ch ? out[dst - stride + i - ch] : 0;
      let v;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
        default: return null;
      }
      out[dst + i] = v & 255;
    }
  }
  return { width: ihdr.width, height: ihdr.height, channels: ch, data: out };
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A small RGB or RGBA PNG (filter 0), used by tests and by the in app fallback when it needs a blank. */
export function encodePng({ width, height, channels = 3, data }) {
  const color = channels === 4 ? 6 : channels === 1 ? 0 : 2;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) data.copy ? data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride) : raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb));
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = color;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * The gray grid of a frame: each cell is the mean luminance of up to 4 by 4 sample points inside it.
 * @param {Buffer | { width: number, height: number, channels: number, data: Buffer }} frame a PNG or decoded pixels
 * @returns {{ w: number, h: number, cells: Uint8Array, hash?: string }}
 */
export function thumbnail(frame, grid = GRID) {
  const img = Buffer.isBuffer(frame) ? decodePng(frame) : frame;
  if (!img || !img.data) {
    // not decodable: only "same bytes or not" is known
    return { w: 0, h: 0, cells: new Uint8Array(0), hash: createHash('sha1').update(Buffer.isBuffer(frame) ? frame : Buffer.alloc(0)).digest('hex') };
  }
  const { width, height, channels: ch, data } = img;
  const cells = new Uint8Array(grid.w * grid.h);
  for (let gy = 0; gy < grid.h; gy++) {
    const y0 = Math.floor((gy * height) / grid.h);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / grid.h));
    for (let gx = 0; gx < grid.w; gx++) {
      const x0 = Math.floor((gx * width) / grid.w);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / grid.w));
      let sum = 0;
      let n = 0;
      for (let sy = 0; sy < 4; sy++) {
        const y = Math.min(height - 1, y0 + Math.floor(((y1 - y0) * (sy + 0.5)) / 4));
        for (let sx = 0; sx < 4; sx++) {
          const x = Math.min(width - 1, x0 + Math.floor(((x1 - x0) * (sx + 0.5)) / 4));
          const i = (y * width + x) * ch;
          sum += ch >= 3 ? (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 : data[i];
          n++;
        }
      }
      cells[gy * grid.w + gx] = Math.round(sum / n);
    }
  }
  return { w: grid.w, h: grid.h, cells };
}

/**
 * The share of cells (0..1) that changed by more than `cellDelta` gray levels between two grids,
 * in the whole grid or in a region given in 0..1 fractions of the image ({ x, y, w, h }).
 */
export function diff(a, b, { region = null, cellDelta = 14 } = {}) {
  if (!a || !b) return 1;
  if (a.hash || b.hash || a.w !== b.w || a.h !== b.h) return a.hash && b.hash && a.hash === b.hash ? 0 : 1;
  let gx0 = 0; let gy0 = 0; let gx1 = a.w; let gy1 = a.h;
  if (region) {
    gx0 = Math.max(0, Math.floor(region.x * a.w));
    gy0 = Math.max(0, Math.floor(region.y * a.h));
    gx1 = Math.min(a.w, Math.max(gx0 + 1, Math.ceil((region.x + region.w) * a.w)));
    gy1 = Math.min(a.h, Math.max(gy0 + 1, Math.ceil((region.y + region.h) * a.h)));
  }
  let changed = 0;
  let total = 0;
  for (let y = gy0; y < gy1; y++) {
    for (let x = gx0; x < gx1; x++) {
      total++;
      if (Math.abs(a.cells[y * a.w + x] - b.cells[y * a.w + x]) > cellDelta) changed++;
    }
  }
  return total ? changed / total : 0;
}

/**
 * The area around a step target where a change means "the user did it": the box the model gave, or a
 * square around the point, grown by a margin. Normalized 0..1000 in, 0..1 fractions out.
 */
export function targetRegion(step, margin = 60) {
  const b = step?.box && [step.box.x, step.box.y, step.box.w, step.box.h].every(Number.isFinite)
    ? step.box
    : { x: (step?.x ?? 500) - 40, y: (step?.y ?? 500) - 40, w: 80, h: 80 };
  const x0 = Math.max(0, b.x - margin);
  const y0 = Math.max(0, b.y - margin);
  const x1 = Math.min(1000, b.x + b.w + margin);
  const y1 = Math.min(1000, b.y + b.h + margin);
  return { x: x0 / 1000, y: y0 / 1000, w: Math.max(0.001, (x1 - x0) / 1000), h: Math.max(0.001, (y1 - y0) / 1000) };
}

/**
 * Keeps the last grid and answers whether a new frame is a meaningful change.
 * global: share of the screen that must change; local: share of the target area.
 */
export function createChangeDetector({ global = 0.02, local = 0.08, cellDelta = 14, grid = GRID } = {}) {
  let base = null;
  return {
    /** Sets the reference frame (after drawing, after an answer). */
    reset(frame) { base = frame ? thumbnail(frame, grid) : null; return base; },
    get base() { return base; },
    /**
     * @returns {{ changed: boolean, global: number, local: number | null, thumb: object }}
     */
    check(frame, { region = null } = {}) {
      const thumb = thumbnail(frame, grid);
      if (!base) { base = thumb; return { changed: false, global: 0, local: null, thumb }; }
      const g = diff(base, thumb, { cellDelta });
      const l = region ? diff(base, thumb, { region, cellDelta }) : null;
      const changed = region ? (l >= local || g >= global * 4) : g >= global;
      return { changed, global: g, local: l, thumb };
    },
    /** Accepts the new frame as the reference. */
    accept(thumb) { base = thumb; },
  };
}
