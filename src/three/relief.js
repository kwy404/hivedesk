// A picture to a 3D model, on any processor, with no model download. This is not a true image-to-3D reconstruction:
// it finds the object against its background (the border color), puffs its outline up into a rounded solid
// (thickness from the distance to the outline, both sides, so it can be turned around), adds the picture's light and
// dark as fine relief on the front, and paints the picture's colors on it. A picture without a clear background
// becomes a relief plate. Works best with one object on a plain background, which is what the window asks the
// picture engine for. Pure functions, no node: imports.
import { computeNormals, standOnFloor } from './mesh.js';

/** Nearest-neighbour downscale of RGBA pixels so the longest side is at most `max`. */
export function shrink({ width, height, data }, max = 112) {
  const s = Math.min(1, max / Math.max(width, height));
  const w = Math.max(2, Math.round(width * s)); const h = Math.max(2, Math.round(height * s));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // average a small box for smoother colors
      let r = 0; let g = 0; let b = 0; let a = 0; let n = 0;
      const x0 = Math.floor(x / s); const y0 = Math.floor(y / s); const x1 = Math.min(width, Math.floor((x + 1) / s)); const y1 = Math.min(height, Math.floor((y + 1) / s));
      for (let yy = y0; yy < Math.max(y0 + 1, y1); yy++) for (let xx = x0; xx < Math.max(x0 + 1, x1); xx++) { const i = (yy * width + xx) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3] ?? 255; n++; }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}

/** Which pixels belong to the object: far from the border's median color (or opaque, when the picture has alpha). */
export function foreground(img) {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 200) { hasAlpha = true; break; }
  if (hasAlpha) { for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] >= 128 ? 1 : 0; return { mask, share: mask.reduce((a, b) => a + b, 0) / (w * h), how: 'alpha' }; }
  const border = [];
  for (let x = 0; x < w; x++) border.push((0 * w + x) * 4, ((h - 1) * w + x) * 4);
  for (let y = 0; y < h; y++) border.push((y * w) * 4, (y * w + w - 1) * 4);
  const med = [0, 1, 2].map((k) => { const v = border.map((i) => data[i + k]).sort((a, b) => a - b); return v[v.length >> 1]; });
  // how much the border itself varies sets the threshold
  const spread = border.reduce((s, i) => s + Math.hypot(data[i] - med[0], data[i + 1] - med[1], data[i + 2] - med[2]), 0) / border.length;
  const th = Math.max(28, spread * 2.5);
  for (let i = 0; i < w * h; i++) mask[i] = Math.hypot(data[i * 4] - med[0], data[i * 4 + 1] - med[1], data[i * 4 + 2] - med[2]) > th ? 1 : 0;
  // fill holes: background is only what the border reaches
  const reach = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (reach[i] || mask[i]) continue;
    reach[i] = 1;
    const x = i % w; const y = (i - x) / w;
    if (x > 0) stack.push(i - 1); if (x < w - 1) stack.push(i + 1); if (y > 0) stack.push(i - w); if (y < h - 1) stack.push(i + w);
  }
  let n = 0;
  for (let i = 0; i < w * h; i++) { mask[i] = reach[i] ? 0 : 1; n += mask[i]; }
  return { mask, share: n / (w * h), how: 'border', spread };
}

/** Distance (in pixels) of each object pixel to the outline, by two chamfer passes. */
export function distance(mask, w, h) {
  const d = new Float32Array(w * h);
  const INF = 1e9;
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!d[i]) continue; d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!d[i]) continue; d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
  return d;
}

/**
 * RGBA pixels to a closed, colored mesh about `height` meters tall (front and back surfaces of the object).
 * @param {{ width: number, height: number, data: Uint8Array }} img
 * @returns {{ positions: Float32Array, normals: Float32Array, colors: Float32Array, indices: Uint32Array, vertices: number, triangles: number,
 *   parts: number, kind: 'inflated'|'plate', share: number }}
 */
export function reliefFromPixels(img, { max = 112, height = 1 } = {}) {
  const im = shrink(img, max);
  const { width: w, height: h, data } = im;
  const fg = foreground(im);
  const plate = fg.share < 0.03 || fg.share > 0.97;
  const mask = plate ? new Uint8Array(w * h).fill(1) : fg.mask;
  const dist = distance(mask, w, h);
  let dmax = 0;
  for (const v of dist) dmax = Math.max(dmax, v);
  const lum = (i) => (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  // vertices on pixel corners: a corner is used when any of its four pixels is the object
  const VW = w + 1; const VH = h + 1;
  const used = (x, y) => [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]].some(([a, b]) => a >= 0 && b >= 0 && a < w && b < h && mask[b * w + a]);
  const cornerVal = (x, y, fn) => { let s = 0; let n = 0; for (const [a, b] of [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]]) if (a >= 0 && b >= 0 && a < w && b < h && mask[b * w + a]) { s += fn(b * w + a); n++; } return n ? s / n : 0; };
  const edge = (x, y) => [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]].some(([a, b]) => a < 0 || b < 0 || a >= w || b >= h || !mask[b * w + a]);
  const scale = 1 / Math.max(w, h);
  const thick = plate ? 0 : 0.42; // half thickness at the deepest point, relative to the longest side
  const pos = []; const col = []; const front = new Int32Array(VW * VH).fill(-1); const back = new Int32Array(VW * VH).fill(-1);
  for (let y = 0; y < VH; y++) {
    for (let x = 0; x < VW; x++) {
      if (!used(x, y)) continue;
      const k = y * VW + x;
      const onEdge = edge(x, y);
      const dn = onEdge ? 0 : cornerVal(x, y, (i) => dist[i]) / (dmax || 1);
      const l = cornerVal(x, y, lum);
      const rgb = [0, 1, 2].map((c) => cornerVal(x, y, (i) => data[i * 4 + c] / 255));
      const px = (x - VW / 2) * scale; const py = (VH / 2 - y) * scale;
      let zf; let zb;
      if (plate) { zf = 0.04 + l * 0.08; zb = 0; }
      else {
        const puff = Math.sqrt(Math.max(0, dn * (2 - dn))) * thick * (dmax * scale);
        zf = puff + (onEdge ? 0 : (l - 0.5) * 0.02);
        zb = -puff;
      }
      front[k] = pos.length / 3; pos.push(px, py, zf); col.push(...rgb);
      if (onEdge && !plate) back[k] = front[k];
      else { back[k] = pos.length / 3; pos.push(px, py, zb); col.push(...(plate ? [0.55, 0.55, 0.55] : rgb.map((c) => c * 0.9))); }
    }
  }
  const idx = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const a = y * VW + x; const b = a + 1; const c = a + VW; const d = c + 1;
      idx.push(front[a], front[c], front[b], front[b], front[c], front[d]);
      idx.push(back[a], back[b], back[c], back[b], back[d], back[c]);
    }
  }
  if (plate) {
    // walls around the plate
    const ring = [];
    for (let x = 0; x < w; x++) ring.push([x, 0, x + 1, 0]);
    for (let y = 0; y < h; y++) ring.push([w, y, w, y + 1]);
    for (let x = w; x > 0; x--) ring.push([x, h, x - 1, h]);
    for (let y = h; y > 0; y--) ring.push([0, y, 0, y - 1]);
    for (const [x0, y0, x1, y1] of ring) { const p = y0 * VW + x0; const q = y1 * VW + x1; idx.push(front[p], back[p], front[q], front[q], back[p], back[q]); }
  }
  const positions = Float32Array.from(pos);
  const indices = Uint32Array.from(idx);
  const m = { positions: Array.from(positions), normals: [], colors: col, indices: idx, parts: 1 };
  standOnFloor(m, height);
  const P2 = Float32Array.from(m.positions);
  return { positions: P2, normals: computeNormals(P2, indices), colors: Float32Array.from(col), indices, vertices: P2.length / 3, triangles: indices.length / 3, parts: 1, kind: plate ? 'plate' : 'inflated', share: fg.share };
}
