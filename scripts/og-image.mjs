// Draws docs/og.png, the social image of the site (1200x630): the wordmark, the version and a chat window
// with the assistant orb, in the dark colors of the app. Pure Node: shapes are signed distance fields with
// one pixel of anti-aliasing, the PNG is written with zlib. Run: node scripts/og-image.mjs [version]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = 1200;
const H = 630;
const VERSION = process.argv[2] || '1.5.0';

const px = new Float32Array(W * H * 3);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = hex('#0b0c0e');
const SURFACE = hex('#141519');
const SURFACE2 = hex('#1b1c22');
const TEXT = hex('#ecedef');
const TEXT2 = hex('#8f939b');
const ACCENT = hex('#7c8cff');
const ACCENT_INK = hex('#0a0c1a');

for (let i = 0; i < W * H; i++) { px[i * 3] = BG[0]; px[i * 3 + 1] = BG[1]; px[i * 3 + 2] = BG[2]; }

/** Paints color over the box [x0,x1)x[y0,y1) where sdf(x, y) < 0, with alpha and a soft one pixel edge. */
function paint(x0, y0, x1, y1, sdf, color, alpha = 1) {
  const xa = Math.max(0, Math.floor(x0) - 2), xb = Math.min(W, Math.ceil(x1) + 2);
  const ya = Math.max(0, Math.floor(y0) - 2), yb = Math.min(H, Math.ceil(y1) + 2);
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      const c = Math.min(1, Math.max(0, 0.5 - d)) * (typeof alpha === 'function' ? alpha(x + 0.5, y + 0.5) : alpha);
      if (c <= 0) continue;
      const k = (y * W + x) * 3;
      for (let j = 0; j < 3; j++) px[k + j] += (color[j] - px[k + j]) * c;
    }
  }
}

const rrect = (x, y, w, h, r, color, alpha) => paint(x, y, x + w, y + h, (px_, py) => {
  const qx = Math.abs(px_ - (x + w / 2)) - (w / 2 - r), qy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}, color, alpha);
const ring = (x, y, w, h, r, t, color, alpha) => paint(x, y, x + w, y + h, (px_, py) => {
  const qx = Math.abs(px_ - (x + w / 2)) - (w / 2 - r), qy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
  return Math.abs(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r) - t / 2;
}, color, alpha);
const circle = (cx, cy, r, color, alpha) => paint(cx - r, cy - r, cx + r, cy + r, (x, y) => Math.hypot(x - cx, y - cy) - r, color, alpha);
const circleLine = (cx, cy, r, t, color, alpha) => paint(cx - r - t, cy - r - t, cx + r + t, cy + r + t, (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - t / 2, color, alpha);
const bar = (x, y, w, h, color, alpha) => rrect(x, y, w, h, h / 2, color, alpha);

function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
/** Strokes polylines (lists of points) with round caps, as one shape so overlaps do not darken. */
function stroke(lines, width, color, alpha) {
  const all = lines.flat();
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const segs = [];
  for (const l of lines) for (let i = 0; i < l.length - 1; i++) segs.push([l[i], l[i + 1]]);
  if (!segs.length) for (const l of lines) segs.push([l[0], l[0]]);
  paint(Math.min(...xs) - width, Math.min(...ys) - width, Math.max(...xs) + width, Math.max(...ys) + width, (x, y) => {
    let d = Infinity;
    for (const [a, b] of segs) d = Math.min(d, segDist(x, y, a, b));
    return d - width / 2;
  }, color, alpha);
}
/** Points on an ellipse arc, t in radians, y up (so t = PI/2 is the top). */
function arc(cx, cy, rx, ry, t0, t1, n = 40) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    out.push([cx + rx * Math.cos(t), cy - ry * Math.sin(t)]);
  }
  return out;
}

// A small stroke font, in units of the x-height, baseline at y = 0, y down.
const PI = Math.PI;
const GLYPHS = {
  h: { w: 0.6, lines: [[[0, -1.45], [0, 0]], [[0, -0.62], ...arc(0.3, -0.7, 0.3, 0.3, PI, 0), [0.6, 0]]] },
  i: { w: 0, lines: [[[0, -1], [0, 0]]], dots: [[0, -1.38]] },
  v: { w: 0.62, lines: [[[0, -1], [0.31, 0], [0.62, -1]]] },
  e: { w: 0.64, lines: [[[0, -0.5], [0.64, -0.5], ...arc(0.32, -0.5, 0.32, 0.5, 0, 2 * PI - 0.75)]] },
  d: { w: 0.64, lines: [arc(0.32, -0.5, 0.32, 0.5, 0, 2 * PI, 60), [[0.64, -1.45], [0.64, 0]]] },
  s: { w: 0.58, lines: [[...arc(0.29, -0.75, 0.27, 0.25, 0.35, 1.5 * PI), ...arc(0.29, -0.25, 0.29, 0.25, PI / 2, -PI + 0.35)]] },
  k: { w: 0.58, lines: [[[0, -1.45], [0, 0]], [[0.56, -1], [0, -0.42]], [[0.2, -0.6], [0.6, 0]]] },
  '1': { w: 0.3, lines: [[[0.05, -1.2], [0.3, -1.45], [0.3, 0]]] },
  '5': { w: 0.6, lines: [[[0.58, -1.45], [0.08, -1.45], [0.04, -0.82], ...arc(0.3, -0.45, 0.31, 0.45, 2.35, -2.55)]] },
  '0': { w: 0.62, lines: [arc(0.31, -0.72, 0.31, 0.72, 0, 2 * PI, 60)] },
  '.': { w: 0, lines: [], dots: [[0, 0]] },
};

/** Draws text with the stroke font; returns its width in pixels. */
function text(str, x, baseline, size, width, color, gap = 0.3, draw = true) {
  let cx = x;
  for (const ch of str) {
    const g = GLYPHS[ch];
    if (!g) throw new Error(`no glyph for ${ch}`);
    const tf = (p) => [cx + p[0] * size, baseline + p[1] * size];
    if (draw) {
      if (g.lines.length) stroke(g.lines.map((l) => l.map(tf)), width, color);
      for (const d of g.dots || []) circle(...tf(d), width * 0.62, color);
    }
    cx += (g.w + gap) * size;
  }
  return cx - x - gap * size;
}

// Background: a soft accent glow behind the window.
paint(500, 0, W, H, () => -1, ACCENT, (x, y) => 0.13 * Math.max(0, 1 - Math.hypot(x - 900, y - 320) / 520) ** 2);

// Left: mark, wordmark, version, a few quiet lines.
circleLine(112, 132, 26, 4, ACCENT, 0.5);
circle(112, 132, 15, ACCENT);
const size = 74;
text('hivedesk', 84, 300, size, 13, TEXT);
const vw = text(VERSION, 0, 0, 30, 5, TEXT, 0.34, false);
rrect(84, 352, vw + 44, 48, 24, ACCENT, 0.16);
text(VERSION, 106, 390, 26, 5, ACCENT, 0.34);
bar(84, 440, 430, 14, TEXT2, 0.55);
bar(84, 468, 360, 14, TEXT2, 0.4);
for (const [i, w] of [[0, 92], [1, 120], [2, 104]]) {
  const x = 84 + [0, 112, 252][i];
  rrect(x, 520, w, 34, 17, TEXT2, 0.12);
  circle(x + 18, 537, 5, ACCENT, 0.9);
  bar(x + 30, 533, w - 44, 8, TEXT2, 0.55);
}

// Right: a chat window.
const wx = 620, wy = 80, ww = 520, wh = 470;
rrect(wx + 4, wy + 14, ww, wh, 16, [0, 0, 0], 0.35);
rrect(wx, wy, ww, wh, 16, SURFACE);
ring(wx, wy, ww, wh, 16, 1.5, TEXT, 0.14);
rrect(wx + 260, wy + 36, 230, 50, 14, ACCENT);
bar(wx + 280, wy + 52, 150, 8, ACCENT_INK, 0.75);
bar(wx + 280, wy + 67, 96, 7, ACCENT_INK, 0.5);
circle(wx + 44, wy + 126, 17, ACCENT, 0.22);
circle(wx + 44, wy + 126, 9, ACCENT);
bar(wx + 76, wy + 116, 330, 10, TEXT, 0.55);
bar(wx + 76, wy + 136, 290, 10, TEXT, 0.55);
bar(wx + 76, wy + 156, 312, 10, TEXT, 0.55);
rrect(wx + 76, wy + 184, 410, 112, 10, SURFACE2);
rrect(wx + 94, wy + 204, 5, 72, 2.5, ACCENT, 0.7);
bar(wx + 114, wy + 206, 280, 9, TEXT2, 0.6);
bar(wx + 114, wy + 228, 236, 9, TEXT2, 0.6);
bar(wx + 114, wy + 250, 300, 9, TEXT2, 0.6);
bar(wx + 114, wy + 270, 150, 9, TEXT2, 0.6);
bar(wx + 76, wy + 318, 270, 10, TEXT, 0.55);
for (const [i, a] of [[0, 1], [1, 0.7], [2, 0.4]]) circle(wx + 82 + i * 16, wy + 350, 4, ACCENT, a);
rrect(wx + 24, wy + 392, ww - 48, 56, 14, SURFACE2);
ring(wx + 24, wy + 392, ww - 48, 56, 14, 1.5, TEXT, 0.1);
bar(wx + 46, wy + 416, 170, 9, TEXT2, 0.5);
rrect(wx + 340, wy + 406, 92, 28, 14, ACCENT, 0.16);
circle(wx + 358, wy + 420, 5, ACCENT);
bar(wx + 370, wy + 416, 48, 8, ACCENT, 0.7);
circle(wx + 466, wy + 420, 18, ACCENT);
stroke([[[wx + 466, wy + 429], [wx + 466, wy + 412]], [[wx + 459, wy + 418], [wx + 466, wy + 411], [wx + 473, wy + 418]]], 3, ACCENT_INK);

// PNG (RGB, no interlace).
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 3 + 1)] = 0;
  for (let x = 0; x < W * 3; x++) raw[y * (W * 3 + 1) + 1 + x] = Math.round(Math.min(255, Math.max(0, px[y * W * 3 + x])));
}
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
const out = path.join(ROOT, 'docs', 'og.png');
fs.writeFileSync(out, png);
console.log(`og.png: ${W}x${H}, ${png.length} bytes`);
