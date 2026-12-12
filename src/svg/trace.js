// Pictures to vector shapes in plain JavaScript (the window loads it at /api/svg/lib/trace.js), in the spirit of
// potrace: the picture's colors reduced to a few, each color's area followed along the pixel edges into closed
// outlines, outlines simplified and smoothed into curves with the sharp corners kept. The same outline code gives
// boolean operations on shapes (union, subtract, intersect, exclude): both shapes are filled on a fine grid,
// combined, and traced back.
import { flatten, parsePath } from './path.js';

/** A few representative colors of RGBA pixels (k-means from spread seeds), transparent pixels left out. */
export function palette(px, k, { sample = 30000 } = {}) {
  const n = px.length / 4;
  const step = Math.max(1, Math.floor(n / sample));
  const pts = [];
  for (let i = 0; i < n; i += step) { const o = i * 4; if (px[o + 3] >= 128) pts.push([px[o], px[o + 1], px[o + 2]]); }
  if (!pts.length) return [[0, 0, 0]];
  // seeds: the first point, then each time the point farthest from the seeds so far
  const cs = [pts[0].slice()];
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  while (cs.length < k) {
    let best = -1, bd = -1;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 4000))) { const d = Math.min(...cs.map((c) => d2(c, pts[i]))); if (d > bd) { bd = d; best = i; } }
    if (bd <= 0) break;
    cs.push(pts[best].slice());
  }
  for (let it = 0; it < 8; it++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (const p of pts) { let bi = 0, bd = Infinity; cs.forEach((c, i) => { const d = d2(c, p); if (d < bd) { bd = d; bi = i; } }); const s = sum[bi]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
    cs.forEach((c, i) => { const s = sum[i]; if (s[3]) { c[0] = s[0] / s[3]; c[1] = s[1] / s[3]; c[2] = s[2] / s[3]; } });
  }
  return cs.map((c) => c.map((v) => Math.round(v)));
}

/**
 * Closed outlines of the cells where mask is set (1), following the pixel edges, inside on the right.
 * Diagonal touching cells stay separate shapes. @returns {Array<Array<[number, number]>>} integer corners
 */
export function outlines(mask, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  // directed edges keyed by their start corner
  const out = new Map();
  const add = (x1, y1, x2, y2) => { const k = y1 * (w + 1) + x1; const e = { x1, y1, x2, y2, used: false }; const l = out.get(k); if (l) l.push(e); else out.set(k, [e]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const list of out.values()) for (const start of list) {
    if (start.used) continue;
    const loop = [];
    let e = start;
    while (e && !e.used) {
      e.used = true;
      loop.push([e.x1, e.y1]);
      const next = (out.get(e.y2 * (w + 1) + e.x2) || []).filter((c) => !c.used);
      if (next.length <= 1) { e = next[0]; continue; }
      // a corner where two areas touch diagonally: turn right, so each area closes on itself
      const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
      e = next.find((c) => c.x2 - c.x1 === -dy && c.y2 - c.y1 === dx) || next[0];
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/** Drops corners that lie on a straight line, then simplifies within eps (Ramer-Douglas-Peucker, closed). */
export function simplify(loop, eps = 1) {
  const n = loop.length;
  let pts = loop.filter((p, i) => {
    const a = loop[(i - 1 + n) % n], b = loop[(i + 1) % n];
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
  });
  if (pts.length < 4 || eps <= 0) return pts;
  const dist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1; return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L; };
  const rdp = (list) => {
    if (list.length < 3) return list;
    let bi = 0, bd = 0;
    for (let i = 1; i < list.length - 1; i++) { const d = dist(list[i], list[0], list[list.length - 1]); if (d > bd) { bd = d; bi = i; } }
    if (bd <= eps) return [list[0], list[list.length - 1]];
    return [...rdp(list.slice(0, bi + 1)).slice(0, -1), ...rdp(list.slice(bi))];
  };
  // split the ring at its two farthest apart points and simplify both halves
  let far = 0, fd = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
  const a = rdp(pts.slice(0, far + 1)), b = rdp([...pts.slice(far), pts[0]]);
  pts = [...a.slice(0, -1), ...b.slice(0, -1)];
  return pts.length >= 3 ? pts : loop.slice(0, 3);
}

const r2 = (v) => Math.round(v * 100) / 100;
/**
 * Path data of a closed outline: smooth quadratic curves through the edge midpoints, straight lines into the
 * corners sharper than `corner` degrees.
 */
export function smoothPath(pts, { corner = 65, scale = 1, dx = 0, dy = 0 } = {}) {
  const n = pts.length;
  const P = (p) => `${r2(p[0] * scale + dx)} ${r2(p[1] * scale + dy)}`;
  if (n < 3) return '';
  const sharp = pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const v1 = [p[0] - a[0], p[1] - a[1]], v2 = [b[0] - p[0], b[1] - p[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1);
    return Math.acos(Math.max(-1, Math.min(1, cos))) * (180 / Math.PI) > corner;
  });
  const mid = (i) => { const a = pts[i % n], b = pts[(i + 1) % n]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  let d = `M${P(mid(n - 1))}`;
  for (let i = 0; i < n; i++) {
    if (sharp[i] || corner >= 180) d += `L${P(pts[i])}L${P(mid(i))}`;
    else d += `Q${P(pts[i])} ${P(mid(i))}`;
  }
  return `${d}Z`;
}

const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;

/**
 * Traces a picture.
 * @param {Uint8Array|Uint8ClampedArray} px RGBA
 * @param {{ colors?: number, mode?: 'color'|'bw', threshold?: number, eps?: number, corner?: number, minArea?: number, background?: boolean }} o
 *   colors 2..16; bw: dark parts only (threshold 0..255); minArea: specks smaller than this (pixels) dropped
 * @returns {{ svg: string, layers: Array<{ fill: string, d: string, area: number }> }}
 */
export function traceImage(px, w, h, o = {}) {
  const mode = o.mode || 'color';
  const minArea = o.minArea ?? Math.max(4, Math.round((w * h) / 20000));
  const eps = o.eps ?? 0.9, corner = o.corner ?? 65;
  const labels = new Int16Array(w * h).fill(-1);
  let cols;
  if (mode === 'bw') {
    const th = o.threshold ?? 128;
    cols = [[17, 17, 17]];
    for (let i = 0; i < w * h; i++) { const q = i * 4; const lum = 0.299 * px[q] + 0.587 * px[q + 1] + 0.114 * px[q + 2]; if (px[q + 3] >= 128 && lum < th) labels[i] = 0; }
  } else {
    cols = palette(px, Math.max(2, Math.min(16, o.colors || 6)));
    for (let i = 0; i < w * h; i++) {
      const q = i * 4;
      if (px[q + 3] < 128) continue;
      let bi = 0, bd = Infinity;
      for (let c = 0; c < cols.length; c++) { const d = (cols[c][0] - px[q]) ** 2 + (cols[c][1] - px[q + 1]) ** 2 + (cols[c][2] - px[q + 2]) ** 2; if (d < bd) { bd = d; bi = c; } }
      labels[i] = bi;
    }
  }
  const area = cols.map(() => 0);
  for (let i = 0; i < w * h; i++) if (labels[i] >= 0) area[labels[i]]++;
  const order = cols.map((_, i) => i).filter((i) => area[i] > 0).sort((a, b) => area[b] - area[a]);
  const layers = [];
  const bgIdx = mode === 'color' && o.background !== false && order.length > 1 && area[order[0]] > w * h * 0.25 ? order[0] : -1;
  for (const ci of order) {
    if (ci === bgIdx) continue;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (labels[i] === ci) mask[i] = 1;
    const parts = [];
    for (const loop of outlines(mask, w, h)) {
      const pts = simplify(loop, eps);
      let a = 0;
      for (let i = 0; i < loop.length; i++) { const p = loop[i], q = loop[(i + 1) % loop.length]; a += p[0] * q[1] - q[0] * p[1]; }
      if (Math.abs(a / 2) < minArea) continue;
      parts.push(smoothPath(pts, { corner }));
    }
    if (parts.length) layers.push({ fill: hex(cols[ci]), d: parts.join(''), area: area[ci] });
  }
  const bg = bgIdx >= 0 ? `<rect width="${w}" height="${h}" fill="${hex(cols[bgIdx])}"/>` : '';
  // a hairline of the same color closes the seams between neighbouring colors
  const body = layers.map((l) => `<path fill="${l.fill}" fill-rule="evenodd"${mode === 'color' ? ` stroke="${l.fill}" stroke-width=".6" stroke-linejoin="round"` : ''} d="${l.d}"/>`).join('');
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${bg}${body}</svg>`, layers, background: bgIdx >= 0 ? hex(cols[bgIdx]) : null };
}

/** Fills polygons on a w x h grid (cell centers), nonzero or evenodd. */
export function rasterize(polys, w, h, rule = 'nonzero') {
  const mask = new Uint8Array(w * h);
  const edges = [];
  for (const p of polys) for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a[0], a[1], b[0], b[1], 1] : [b[0], b[1], a[0], a[1], -1]);
  }
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    const xs = [];
    for (const [x1, y1, x2, y2, dir] of edges) if (cy >= y1 && cy < y2) xs.push([x1 + ((cy - y1) / (y2 - y1)) * (x2 - x1), dir]);
    xs.sort((a, b) => a[0] - b[0]);
    let wind = 0;
    for (let k = 0; k < xs.length - 1; k++) {
      wind += rule === 'evenodd' ? 1 : xs[k][1];
      const inside = rule === 'evenodd' ? wind % 2 === 1 : wind !== 0;
      if (!inside) continue;
      const from = Math.max(0, Math.ceil(xs[k][0] - 0.5)), to = Math.min(w - 1, Math.floor(xs[k + 1][0] - 0.5));
      for (let x = from; x <= to; x++) mask[y * w + x] = 1;
    }
  }
  return mask;
}

export const BOOLEAN_OPS = ['union', 'subtract', 'intersect', 'exclude'];

/**
 * A boolean operation of two paths (already in the same coordinates), traced back at `res` cells across.
 * @returns {string} path data ('' when nothing is left)
 */
export function booleanPath(dA, dB, op, { res = 600, rule = 'nonzero', corner = 50 } = {}) {
  const pa = flatten(parsePath(dA), 0.2), pb = flatten(parsePath(dB), 0.2);
  const all = [...pa, ...pb].flat();
  if (!all.length) return '';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of all) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const k = res / span, pad = 2;
  const W = Math.ceil((x1 - x0) * k) + pad * 2, H = Math.ceil((y1 - y0) * k) + pad * 2;
  const tf = (polys) => polys.map((p) => p.map(([x, y]) => [(x - x0) * k + pad, (y - y0) * k + pad]));
  const A = rasterize(tf(pa), W, H, rule), B = rasterize(tf(pb), W, H, rule);
  const M = new Uint8Array(W * H);
  for (let i = 0; i < M.length; i++) {
    M[i] = op === 'union' ? A[i] | B[i] : op === 'subtract' ? A[i] & (B[i] ^ 1) : op === 'intersect' ? A[i] & B[i] : A[i] ^ B[i];
  }
  return outlines(M, W, H).map((loop) => smoothPath(simplify(loop, 0.6), { corner, scale: 1 / k, dx: x0 - pad / k, dy: y0 - pad / k })).join('');
}
