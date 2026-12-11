// Simple SVG plots for the statistics screen and exported reports: histogram, scatter with the fitted line,
// bar chart and box plot. Plain strings, no DOM, no node: imports. Colors default to CSS variables with
// fallbacks, so the plot follows the light or dark theme on screen and still prints when saved alone.
import { numbers, regression, quantile } from './stats.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n2 = (v) => String(Math.round(v * 100) / 100);

const DEFAULTS = {
  width: 480, height: 300,
  ink: 'var(--text, #222)', muted: 'var(--muted-t, #777)', grid: 'var(--line-2, #ddd)',
  fill: 'var(--accent, #3c6e9f)', line: 'var(--bad, #c0392b)'
};

/** "Nice" tick values covering [lo, hi]. */
export function ticks(lo, hi, count = 5) {
  if (!(hi > lo)) { const v = Number.isFinite(lo) ? lo : 0; return [v - 1, v, v + 1]; }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  if (out[out.length - 1] < hi) out.push(Number((out[out.length - 1] + step).toFixed(10)));
  return out;
}

const fmt = (v) => (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(1) : String(Number(v.toFixed(4))));

/** The frame (axes, grid, labels) and scale functions of a plot. */
function frame(o, xr, yr, { xCats } = {}) {
  const c = { ...DEFAULTS, ...o };
  const pad = { l: 48, r: 14, t: o.title ? 28 : 12, b: o.xLabel ? 44 : 30 };
  const W = c.width - pad.l - pad.r;
  const H = c.height - pad.t - pad.b;
  const yt = ticks(yr[0], yr[1]);
  const y0 = yt[0];
  const y1 = yt[yt.length - 1];
  const sy = (v) => pad.t + H - ((v - y0) / (y1 - y0)) * H;
  let sx;
  let xt = [];
  if (xCats) {
    const bw = W / xCats.length;
    sx = (i) => pad.l + bw * (i + 0.5);
  } else {
    xt = ticks(xr[0], xr[1]);
    const x0 = xt[0];
    const x1 = xt[xt.length - 1];
    sx = (v) => pad.l + ((v - x0) / (x1 - x0)) * W;
  }
  const parts = [];
  for (const v of yt) parts.push(`<line x1="${pad.l}" x2="${pad.l + W}" y1="${n2(sy(v))}" y2="${n2(sy(v))}" stroke="${c.grid}" stroke-width="1"/><text x="${pad.l - 6}" y="${n2(sy(v) + 4)}" text-anchor="end" font-size="11" fill="${c.muted}">${esc(fmt(v))}</text>`);
  for (const v of xt) parts.push(`<text x="${n2(sx(v))}" y="${pad.t + H + 16}" text-anchor="middle" font-size="11" fill="${c.muted}">${esc(fmt(v))}</text>`);
  if (xCats) xCats.forEach((name, i) => parts.push(`<text x="${n2(sx(i))}" y="${pad.t + H + 16}" text-anchor="middle" font-size="11" fill="${c.muted}">${esc(String(name).slice(0, 14))}</text>`));
  parts.push(`<line x1="${pad.l}" x2="${pad.l + W}" y1="${pad.t + H}" y2="${pad.t + H}" stroke="${c.ink}" stroke-width="1"/><line x1="${pad.l}" x2="${pad.l}" y1="${pad.t}" y2="${pad.t + H}" stroke="${c.ink}" stroke-width="1"/>`);
  if (o.title) parts.push(`<text x="${c.width / 2}" y="18" text-anchor="middle" font-size="13" font-weight="600" fill="${c.ink}">${esc(o.title)}</text>`);
  if (o.xLabel) parts.push(`<text x="${pad.l + W / 2}" y="${c.height - 8}" text-anchor="middle" font-size="12" fill="${c.ink}">${esc(o.xLabel)}</text>`);
  if (o.yLabel) parts.push(`<text x="12" y="${pad.t + H / 2}" text-anchor="middle" font-size="12" fill="${c.ink}" transform="rotate(-90 12 ${pad.t + H / 2})">${esc(o.yLabel)}</text>`);
  return { c, pad, W, H, sx, sy, xt, yt, parts };
}

function svg(c, body, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${c.width} ${c.height}" width="100%" role="img" aria-label="${esc(label || '')}" font-family="system-ui, sans-serif">${body.join('')}</svg>`;
}

/**
 * Histogram with Sturges classes (or `bins`).
 * @param {number[]|string} values
 * @param {{ bins?: number, title?: string, xLabel?: string, yLabel?: string, width?: number, height?: number }} [o]
 */
export function histogram(values, o = {}) {
  const a = numbers(values);
  if (!a.length) return '';
  const k = o.bins || Math.max(1, Math.ceil(1 + Math.log2(a.length)));
  let lo = Math.min(...a);
  let hi = Math.max(...a);
  if (hi === lo) { lo -= 0.5; hi += 0.5; }
  const w = (hi - lo) / k;
  const counts = new Array(k).fill(0);
  for (const v of a) counts[Math.min(k - 1, Math.floor((v - lo) / w))]++;
  const f = frame(o, [lo, hi], [0, Math.max(...counts)]);
  counts.forEach((n, i) => {
    const x = f.sx(lo + i * w);
    const x2 = f.sx(lo + (i + 1) * w);
    const y = f.sy(n);
    f.parts.push(`<rect x="${n2(x + 0.5)}" y="${n2(y)}" width="${n2(Math.max(0, x2 - x - 1))}" height="${n2(f.sy(0) - y)}" fill="${f.c.fill}" fill-opacity="0.85"><title>${esc(`${fmt(lo + i * w)} - ${fmt(lo + (i + 1) * w)}: ${n}`)}</title></rect>`);
  });
  return svg(f.c, f.parts, o.title || 'histogram');
}

/**
 * Scatter plot, with the least squares line unless `fit` is false.
 * @param {number[]|string} x
 * @param {number[]|string} y
 * @param {{ fit?: boolean, title?: string, xLabel?: string, yLabel?: string, width?: number, height?: number }} [o]
 */
export function scatter(x, y, o = {}) {
  const a = numbers(x);
  const b = numbers(y);
  const n = Math.min(a.length, b.length);
  if (!n) return '';
  const f = frame(o, [Math.min(...a), Math.max(...a)], [Math.min(...b), Math.max(...b)]);
  for (let i = 0; i < n; i++) f.parts.push(`<circle cx="${n2(f.sx(a[i]))}" cy="${n2(f.sy(b[i]))}" r="3.2" fill="${f.c.fill}" fill-opacity="0.8"/>`);
  if (o.fit !== false && n > 2) {
    try {
      const r = regression(a.slice(0, n), b.slice(0, n));
      const x0 = f.xt[0];
      const x1 = f.xt[f.xt.length - 1];
      const clampY = (v) => Math.max(f.yt[0], Math.min(f.yt[f.yt.length - 1], v));
      f.parts.push(`<line x1="${n2(f.sx(x0))}" y1="${n2(f.sy(clampY(r.intercept + r.slope * x0)))}" x2="${n2(f.sx(x1))}" y2="${n2(f.sy(clampY(r.intercept + r.slope * x1)))}" stroke="${f.c.line}" stroke-width="2"><title>${esc(`y = ${fmt(r.intercept)} + ${fmt(r.slope)}x, R2 = ${fmt(r.r2)}`)}</title></line>`);
    } catch { /* no line when the fit is impossible */ }
  }
  return svg(f.c, f.parts, o.title || 'scatter');
}

/**
 * Bar chart of labeled values.
 * @param {Array<{ label: string, value: number }>} items
 * @param {{ title?: string, xLabel?: string, yLabel?: string, width?: number, height?: number }} [o]
 */
export function bars(items, o = {}) {
  if (!items.length) return '';
  const vals = items.map((i) => Number(i.value) || 0);
  const f = frame(o, [0, 1], [Math.min(0, ...vals), Math.max(0, ...vals)], { xCats: items.map((i) => i.label) });
  const bw = (f.W / items.length) * 0.66;
  items.forEach((it, i) => {
    const v = vals[i];
    const y = f.sy(Math.max(0, v));
    const h = Math.abs(f.sy(v) - f.sy(0));
    f.parts.push(`<rect x="${n2(f.sx(i) - bw / 2)}" y="${n2(y)}" width="${n2(bw)}" height="${n2(h)}" fill="${f.c.fill}" fill-opacity="0.85"><title>${esc(`${it.label}: ${fmt(v)}`)}</title></rect>`);
  });
  return svg(f.c, f.parts, o.title || 'bars');
}

/**
 * Box plots of groups (median, quartiles, whiskers at 1.5 IQR, outliers as dots).
 * @param {Array<number[]|string>} groups
 * @param {string[]} [names]
 */
export function boxplot(groups, names = [], o = {}) {
  const gs = groups.map(numbers).filter((g) => g.length);
  if (!gs.length) return '';
  const all = gs.flat();
  const f = frame(o, [0, 1], [Math.min(...all), Math.max(...all)], { xCats: gs.map((_, i) => names[i] || String(i + 1)) });
  const bw = (f.W / gs.length) * 0.4;
  gs.forEach((g, i) => {
    const q1 = quantile(g, 0.25);
    const q3 = quantile(g, 0.75);
    const md = quantile(g, 0.5);
    const iqr = q3 - q1;
    const inside = g.filter((v) => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr);
    const lo = Math.min(...inside);
    const hi = Math.max(...inside);
    const x = f.sx(i);
    f.parts.push(`<line x1="${n2(x)}" x2="${n2(x)}" y1="${n2(f.sy(lo))}" y2="${n2(f.sy(hi))}" stroke="${f.c.ink}"/>`);
    f.parts.push(`<rect x="${n2(x - bw / 2)}" y="${n2(f.sy(q3))}" width="${n2(bw)}" height="${n2(Math.max(1, f.sy(q1) - f.sy(q3)))}" fill="${f.c.fill}" fill-opacity="0.35" stroke="${f.c.ink}"/>`);
    f.parts.push(`<line x1="${n2(x - bw / 2)}" x2="${n2(x + bw / 2)}" y1="${n2(f.sy(md))}" y2="${n2(f.sy(md))}" stroke="${f.c.ink}" stroke-width="2"/>`);
    for (const v of g) if (v < lo || v > hi) f.parts.push(`<circle cx="${n2(x)}" cy="${n2(f.sy(v))}" r="2.5" fill="${f.c.line}"/>`);
  });
  return svg(f.c, f.parts, o.title || 'boxplot');
}
