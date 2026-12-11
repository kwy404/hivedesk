// Charts drawn as vector graphics on a src/files/pdf.js Layout with a design's tokens (src/files/design.js):
// bar (grouped columns), line, pie and donut, with a title, value axis with round ticks, category labels
// and a legend. The same drawing shows in the SVG previews (src/files/svg.js reads the page commands).
// No node: imports.
import { CM } from './pdf.js';
import { box, label, labelWidth, poly, wedge, circle, mix } from './design.js';

/** Round tick values from 0 (or the minimum, when negative) to the maximum: { min, max, step }. */
export function niceScale(lo, hi, ticks = 5) {
  let min = Math.min(0, lo);
  let max = Math.max(0, hi);
  if (max === min) max = min + 1;
  const raw = (max - min) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) || 10 * mag;
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  return { min, max, step };
}

/** A short label for a number (12 500 becomes 12.5k). */
export function shortNumber(v) {
  const a = Math.abs(v);
  const r = (x) => String(Math.round(x * 10) / 10);
  if (a >= 1e9) return `${r(v / 1e9)}B`;
  if (a >= 1e6) return `${r(v / 1e6)}M`;
  if (a >= 1e4) return `${r(v / 1e3)}k`;
  return String(Math.round(v * 100) / 100);
}

/** The chart data cleaned: labels and series of finite numbers (missing values become 0). */
export function chartData(b) {
  const series = (Array.isArray(b.series) ? b.series : b.values ? [{ name: b.name, values: b.values }] : [])
    .map((s, i) => ({ name: String(s.name ?? `${i + 1}`), values: (s.values || []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) }))
    .filter((s) => s.values.length);
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const labels = Array.from({ length: n }, (_, i) => String((b.labels || [])[i] ?? i + 1));
  return { labels, series };
}

/**
 * Draws a chart block: { type: 'chart', kind: 'bar'|'line'|'pie'|'donut', title?, labels, series: [{ name, values }], height? (cm) }.
 * @param {import('./pdf.js').Layout} L
 * @param {object} T resolved tokens (design.js resolveTokens)
 * @param {object} b
 * @param {{ indent?: number }} [ctx]
 */
export function drawChart(L, T, b, ctx = {}) {
  const { labels, series } = chartData(b);
  if (!series.length) return;
  const kind = ['bar', 'line', 'pie', 'donut'].includes(b.kind) ? b.kind : 'bar';
  const x0 = L.m.left + (ctx.indent || 0);
  const w = L.contentWidth - (ctx.indent || 0);
  const h = Math.max(3, Math.min(14, Number(b.height) || 6.5)) * CM;
  const titleH = b.title ? T.sizes.h4 * 1.6 : 0;
  const small = Math.max(6.5, T.sizes.small);
  if (!L.fresh) L.space(T.unit * 2);
  L.ensure(h + titleH);
  const top = L.y;
  if (b.title) label(L, b.title, x0, top - T.sizes.h4, { size: T.sizes.h4 * 0.9, bold: true, family: T.fonts.heading, color: T.colors.heading });
  const colors = T.colors.chart;
  const area = { x: x0, y: top - titleH - h, w, h };
  if (kind === 'pie' || kind === 'donut') drawPie(L, T, area, labels, series[0], kind === 'donut', colors, small);
  else drawAxes(L, T, area, labels, series, kind, colors, small);
  L.y = area.y - T.unit * 3;
  L.fresh = false;
}

function legend(L, T, items, x, y, w, small) {
  let cx = x;
  let cy = y;
  for (const it of items) {
    const lw = labelWidth(L, it.name, { size: small }) + 18;
    if (cx + lw > x + w && cx > x) { cx = x; cy -= small * 1.6; }
    box(L, cx, cy - 1, 8, 8, { fill: it.color, radius: 1.5 });
    label(L, it.name, cx + 12, cy, { size: small, color: T.colors.muted });
    cx += lw;
  }
  return y - cy + small * 1.6;
}

function drawAxes(L, T, area, labels, series, kind, colors, small) {
  const all = series.flatMap((s) => s.values);
  const sc = niceScale(Math.min(...all), Math.max(...all));
  const legendH = series.length > 1 ? small * 2.2 : 0;
  const axisW = Math.max(...[sc.min, sc.max, sc.min + sc.step].map((v) => labelWidth(L, shortNumber(v), { size: small }))) + 6;
  const px = area.x + axisW;
  const py = area.y + small * 2.4 + legendH;
  const pw = area.w - axisW;
  const ph = area.h - (py - area.y) - small;
  const yOf = (v) => py + ((v - sc.min) / (sc.max - sc.min)) * ph;
  for (let v = sc.min; v <= sc.max + sc.step / 2; v += sc.step) {
    const y = yOf(v);
    L.rule(px, y, px + pw, y, v === 0 ? 0.8 : 0.4, v === 0 ? T.colors.muted : T.colors.line);
    label(L, shortNumber(v), area.x, y - small * 0.35, { size: small, color: T.colors.muted, align: 'right', width: axisW - 5 });
  }
  const n = labels.length;
  const slot = pw / n;
  const every = Math.max(1, Math.ceil((Math.max(...labels.map((s) => labelWidth(L, s, { size: small }))) + 4) / slot));
  labels.forEach((lab, i) => {
    if (i % every) return;
    let s = lab;
    while (s.length > 3 && labelWidth(L, s, { size: small }) > slot * every - 2) s = s.slice(0, -2);
    if (s !== lab) s = `${s.slice(0, -1)}.`;
    label(L, s, px + i * slot, py - small * 1.4, { size: small, color: T.colors.muted, align: 'center', width: slot });
  });
  if (kind === 'bar') {
    const groupW = slot * 0.72;
    const bw = groupW / series.length;
    series.forEach((s, k) => {
      s.values.forEach((v, i) => {
        const x = px + i * slot + (slot - groupW) / 2 + k * bw;
        const y0 = yOf(Math.max(0, Math.min(v, 0)));
        const y1 = yOf(Math.max(v, 0));
        box(L, x + bw * 0.06, Math.min(y0, yOf(v)), bw * 0.88, Math.abs(y1 - yOf(Math.min(v, 0))) || 0.01, { fill: colors[k % colors.length], radius: Math.min(T.radius, 2) });
      });
    });
  } else {
    series.forEach((s, k) => {
      const pts = s.values.map((v, i) => [px + i * slot + slot / 2, yOf(v)]);
      const color = colors[k % colors.length];
      if (series.length === 1 && pts.length > 1) poly(L, [[pts[0][0], yOf(Math.max(sc.min, 0))], ...pts, [pts[pts.length - 1][0], yOf(Math.max(sc.min, 0))]], { fill: mix(color, '#ffffff', 0.85), close: true });
      poly(L, pts, { stroke: color, width: 1.6 });
      for (const [x, y] of pts) circle(L, x, y, 1.8, { fill: '#ffffff', stroke: color, width: 1.2 });
    });
  }
  if (legendH) legend(L, T, series.map((s, k) => ({ name: s.name, color: colors[k % colors.length] })), px, area.y + small * 0.2, pw, small);
}

function drawPie(L, T, area, labels, s, donut, colors, small) {
  const vals = s.values.map((v) => Math.max(0, v));
  const total = vals.reduce((a, v) => a + v, 0) || 1;
  const r = Math.min(area.h / 2 - 4, area.w / 4);
  const cx = area.x + r + 6;
  const cy = area.y + area.h / 2;
  let a = Math.PI / 2;
  vals.forEach((v, i) => {
    const da = (v / total) * Math.PI * 2;
    if (da > 0.0001) wedge(L, cx, cy, r, a, a - da, { fill: colors[i % colors.length], stroke: '#ffffff', width: 1 });
    a -= da;
  });
  if (donut) circle(L, cx, cy, r * 0.58, { fill: '#ffffff' });
  if (donut) label(L, shortNumber(total), cx - r, cy - T.sizes.h3 * 0.35, { size: T.sizes.h3, bold: true, family: T.fonts.heading, color: T.colors.heading, align: 'center', width: 2 * r });
  const lx = cx + r + 24;
  const rows = Math.min(vals.length, Math.floor(area.h / (small * 1.9)));
  let ly = cy + (rows * small * 1.9) / 2 - small;
  for (let i = 0; i < rows; i++) {
    box(L, lx, ly - 1, 8, 8, { fill: colors[i % colors.length], radius: 1.5 });
    const pct = `${Math.round((vals[i] / total) * 1000) / 10}%`;
    label(L, labels[i], lx + 13, ly, { size: small, color: T.colors.text });
    label(L, pct, lx + 13, ly, { size: small, bold: true, color: T.colors.muted, align: 'right', width: Math.min(area.w - (lx - area.x) - 13, 200) });
    ly -= small * 1.9;
  }
}
