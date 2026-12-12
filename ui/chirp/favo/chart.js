// Small SVG charts for Favo: price history with moving averages, Bollinger bands and support / resistance,
// RSI and MACD panels, and the net worth area. Colors come from CSS classes (favo.css), so light and dark work.
import { h } from '../../js/dom.js';

const W = 640;
const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');

/** Scales for a list of series (nulls skipped). */
function scale(series, height, pad = 6) {
  let lo = Infinity; let hi = -Infinity;
  for (const s of series) for (const v of s) if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (hi === lo) { hi += 1; lo -= 1; }
  const n = Math.max(1, (series[0]?.length || 1) - 1);
  return { x: (i) => (i / n) * W, y: (v) => pad + (1 - (v - lo) / (hi - lo)) * (height - pad * 2), lo, hi };
}
const line = (values, sc, cls) => {
  const pts = [];
  const parts = [];
  values.forEach((v, i) => { if (v == null) { if (pts.length) parts.push(pts.splice(0)); } else pts.push([sc.x(i), sc.y(v)]); });
  if (pts.length) parts.push(pts);
  return parts.map((p) => h('svg:path', { attrs: { d: path(p), class: cls, fill: 'none', 'vector-effect': 'non-scaling-stroke' } }));
};
const svg = (height, label, ...children) => h('svg', { class: 'fv-chart', attrs: { viewBox: `0 0 ${W} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': label } }, ...children);

/**
 * Price chart with overlays.
 * @param {{ closes: number[], sma20?: any[], sma50?: any[], ema20?: any[], bollinger?: { upper: any[], lower: any[], mid: any[] }, levels?: { support: number|null, resistance: number|null }, show: Set<string>, label: string }} o
 */
export function priceChart(o, height = 200) {
  const series = [o.closes];
  if (o.show.has('bb') && o.bollinger) series.push(o.bollinger.upper, o.bollinger.lower);
  const sc = scale(series, height);
  const nodes = [];
  if (o.show.has('bb') && o.bollinger) {
    const up = []; const low = [];
    o.bollinger.upper.forEach((v, i) => { if (v != null && o.bollinger.lower[i] != null) { up.push([sc.x(i), sc.y(v)]); low.push([sc.x(i), sc.y(o.bollinger.lower[i])]); } });
    if (up.length) nodes.push(h('svg:path', { attrs: { d: `${path(up)}L${path(low.reverse()).slice(1)}Z`, class: 'fv-ch-band' } }));
  }
  if (o.show.has('sr') && o.levels) {
    for (const [k, v] of [['sup', o.levels.support], ['res', o.levels.resistance]]) {
      if (v != null && v >= sc.lo && v <= sc.hi) nodes.push(h('svg:line', { attrs: { x1: 0, x2: W, y1: sc.y(v), y2: sc.y(v), class: `fv-ch-${k}`, 'vector-effect': 'non-scaling-stroke' } }));
    }
  }
  nodes.push(...line(o.closes, sc, 'fv-ch-price'));
  if (o.show.has('sma') && o.sma20) nodes.push(...line(o.sma20, sc, 'fv-ch-sma'));
  if (o.show.has('sma') && o.sma50) nodes.push(...line(o.sma50, sc, 'fv-ch-sma2'));
  if (o.show.has('ema') && o.ema20) nodes.push(...line(o.ema20, sc, 'fv-ch-ema'));
  return svg(height, o.label, ...nodes);
}

/** RSI 0..100 with the 30 and 70 lines. */
export function rsiChart(values, label, height = 70) {
  const sc = { x: (i) => (i / Math.max(1, values.length - 1)) * W, y: (v) => 4 + (1 - v / 100) * (height - 8), lo: 0, hi: 100 };
  return svg(height, label,
    h('svg:rect', { attrs: { x: 0, y: sc.y(70), width: W, height: sc.y(30) - sc.y(70), class: 'fv-ch-zone' } }),
    ...[30, 70].map((v) => h('svg:line', { attrs: { x1: 0, x2: W, y1: sc.y(v), y2: sc.y(v), class: 'fv-ch-grid', 'vector-effect': 'non-scaling-stroke' } })),
    ...line(values, sc, 'fv-ch-rsi'));
}

/** MACD line, signal and histogram. */
export function macdChart(m, label, height = 70) {
  const sc = scale([m.macd, m.signal, m.hist, [0]], height);
  const bw = Math.max(1, W / Math.max(1, m.hist.length) - 1);
  const bars = m.hist.map((v, i) => (v == null ? null : h('svg:rect', { attrs: { x: sc.x(i) - bw / 2, y: Math.min(sc.y(v), sc.y(0)), width: bw, height: Math.abs(sc.y(v) - sc.y(0)) || 0.5, class: v >= 0 ? 'fv-ch-up' : 'fv-ch-down' } }))).filter(Boolean);
  return svg(height, label, ...bars, ...line(m.macd, sc, 'fv-ch-macd'), ...line(m.signal, sc, 'fv-ch-signal'));
}

/** Net worth (or any series) as a soft area with its line. */
export function areaChart(values, label, height = 140) {
  if (values.length < 2) values = [values[0] || 0, values[0] || 0];
  const sc = scale([values, [0]], height);
  const pts = values.map((v, i) => [sc.x(i), sc.y(v)]);
  return svg(height, label,
    h('svg:line', { attrs: { x1: 0, x2: W, y1: sc.y(0), y2: sc.y(0), class: 'fv-ch-grid', 'vector-effect': 'non-scaling-stroke' } }),
    h('svg:path', { attrs: { d: `${path(pts)}L${W},${sc.y(Math.max(sc.lo, 0))}L0,${sc.y(Math.max(sc.lo, 0))}Z`, class: 'fv-ch-area' } }),
    h('svg:path', { attrs: { d: path(pts), class: 'fv-ch-price', fill: 'none', 'vector-effect': 'non-scaling-stroke' } }));
}

/** A tiny sparkline. */
export function spark(values, up = true) {
  const sc = scale([values], 28, 2);
  return h('svg', { class: 'fv-spark', attrs: { viewBox: `0 0 ${W} 28`, preserveAspectRatio: 'none', 'aria-hidden': 'true' } }, ...line(values, sc, up ? 'fv-ch-upline' : 'fv-ch-downline'));
}
