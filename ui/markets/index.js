// Markets in the app: the "market" card in the chat (quotes, rates, line and candlestick charts from 1D to 5Y,
// comparisons, indicators with plain words, calculator results) and the Mercados screen (watchlist with price
// alerts, rates and Tesouro, the four calculators). Every value shows its source, time and delay and the line
// "information, not investment advice". Data comes from the engine (src/markets/plugin.js); nothing here calls
// the internet.
import { h, clear, icon } from '../js/dom.js';
import { t, locale, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { registerCardView } from '../chat/understand-view.js';

export const RANGES = ['1d', '5d', '1m', '3m', '6m', 'ytd', '1y', '5y'];
const SVG = 'http://www.w3.org/2000/svg';
const COLORS = ['var(--mk-c1)', 'var(--mk-c2)', 'var(--mk-c3)', 'var(--mk-c4)'];
const PREFS = 'hivedesk.markets';
const load = () => { try { return { type: 'line', sma20: true, sma50: false, bb: false, ...JSON.parse(localStorage.getItem(PREFS) || 'null') }; } catch { return { type: 'line', sma20: true, sma50: false, bb: false }; } };
const keep = (p) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* private mode */ } };
let prefs = load();

/* ---------- numbers ---------- */

const lang = () => locale() || 'en';
export const num = (v, d = 2) => (v != null && Number.isFinite(Number(v)) ? new Intl.NumberFormat(lang(), { maximumFractionDigits: d, minimumFractionDigits: Math.min(d, 2) }).format(Number(v)) : '?');
export function money(v, cur) {
  if (v == null || !Number.isFinite(Number(v))) return '?';
  const d = Math.abs(Number(v)) < 1 ? 6 : 2;
  if (!cur || !/^[A-Z]{3}$/.test(cur)) return `${num(v, d)}${cur ? ` ${cur}` : ''}`;
  try { return new Intl.NumberFormat(lang(), { style: 'currency', currency: cur, maximumFractionDigits: d }).format(Number(v)); } catch { return `${num(v, d)} ${cur}`; }
}
const pct = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : `${v > 0 ? '+' : ''}${num(v, 2)}%`);
const tone = (v) => (v == null ? '' : v < 0 ? 'und-down' : v > 0 ? 'und-up' : '');
const when = (iso) => { if (!iso) return ''; try { return new Intl.DateTimeFormat(lang(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)); } catch { return String(iso); } };
const dayOf = (ms, range) => { try { return new Intl.DateTimeFormat(lang(), range === '1d' ? { hour: '2-digit', minute: '2-digit' } : range === '5y' || range === '1y' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }).format(new Date(ms)); } catch { return ''; } };
const valueOf = (q) => (q?.unit === '%' || q?.kind === 'rate' ? `${num(q.price, 2)}%` : money(q?.price, q?.currency));

function ensureCss() {
  if (typeof document === 'undefined' || document.querySelector('link[data-mk-css]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: '/markets/markets.css', 'data-mk-css': '' }));
}

/** Source, time, delay, offline flag and the disclaimer under every value. */
export function sourceLine(c) {
  const src = c?.source?.name ? (c.source.url ? h('a', { href: c.source.url, target: '_blank', rel: 'noopener', text: c.source.name }) : h('span', { text: c.source.name })) : null;
  return h('div', { class: 'mk-foot' },
    h('p', { class: 'und-src' }, src ? h('span', { tx: 'mk.source' }) : null, src ? ' ' : null, src,
      c?.at ? h('span', { text: ` · ${when(c.at)}` }) : null,
      h('span', { text: ` · ${c?.delayMin ? t('mk.delay', { n: c.delayMin }) : t('mk.noDelay')}` }),
      c?.stale ? h('span', { class: 'mk-stale', text: ` · ${t('mk.stale')}` }) : null),
    h('p', { class: 'mk-disc', tx: 'mk.disclaimer' }));
}

/* ---------- charts ---------- */

const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
};
const pathOf = (vals, x, y) => {
  let d = '';
  let pen = false;
  vals.forEach((v, i) => { if (v == null || !Number.isFinite(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
  return d;
};

/**
 * A price chart as SVG: one series as a line or candlesticks with volume and optional overlays (SMA 20, SMA 50,
 * Bollinger bands), or several series compared in percent from the first point. Hover or touch shows the values.
 * @param {Array<{ symbol, name, currency, candles: number[][], lines? }>} series candles are [t, o, h, l, c, v]
 * @param {{ range: string, type?: 'line'|'candle', show?: { sma20?, sma50?, bb? } }} o
 */
export function chartSvg(series, o = {}) {
  const W = 600, H = 240, top = 8, priceH = series.length === 1 ? 168 : 214, volTop = 182, volH = 46, left = 4, right = 56;
  const compare = series.length > 1;
  const n = Math.max(...series.map((s) => s.candles.length), 1);
  const x = (i) => left + (n <= 1 ? 0 : (i / (n - 1)) * (W - left - right));
  const vals = series.map((s) => {
    const first = s.candles.find((c) => Number.isFinite(c[4]))?.[4];
    return compare ? s.candles.map((c) => (first ? ((c[4] - first) / first) * 100 : null)) : s.candles.map((c) => c[4]);
  });
  let lo = Infinity, hi = -Infinity;
  const take = (v) => { if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  if (!compare && o.type === 'candle') for (const c of series[0].candles) { take(c[2]); take(c[3]); } else vals.flat().forEach(take);
  const L = series[0]?.lines;
  if (!compare && L && o.show?.bb) { L.bbUpper?.forEach(take); L.bbLower?.forEach(take); }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.06;
  lo -= pad; hi += pad;
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (priceH - top);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mk-svg', role: 'img', preserveAspectRatio: 'none' });
  // grid with 4 price labels on the right
  for (let k = 0; k <= 3; k++) {
    const v = lo + ((hi - lo) * k) / 3;
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'mk-grid' }),
      svg('text', { x: W - right + 4, y: y(v) + 4, class: 'mk-ax' }, document.createTextNode(compare ? `${num(v, 1)}%` : num(v, v < 10 ? 3 : 2))));
  }
  if (compare) root.append(svg('line', { x1: left, x2: W - right, y1: y(0), y2: y(0), class: 'mk-zero' }));
  if (!compare) {
    const s = series[0];
    if (L && o.show?.bb && L.bbUpper) {
      const up = pathOf(L.bbUpper, x, y), down = pathOf(L.bbLower, x, y);
      root.append(svg('path', { d: up, class: 'mk-bb' }), svg('path', { d: down, class: 'mk-bb' }));
    }
    // volume bars
    const vmax = Math.max(...s.candles.map((c) => c[5] || 0));
    if (vmax > 0) {
      const bw = Math.max(1, (W - left - right) / n * 0.6);
      for (let i = 0; i < s.candles.length; i++) {
        const c = s.candles[i];
        const hgt = ((c[5] || 0) / vmax) * volH;
        if (hgt > 0) root.append(svg('rect', { x: x(i) - bw / 2, y: volTop + volH - hgt, width: bw, height: hgt, class: c[4] >= c[1] ? 'mk-vol mk-vol-up' : 'mk-vol mk-vol-down' }));
      }
    }
    if (o.type === 'candle') {
      const bw = Math.max(1.5, (W - left - right) / n * 0.62);
      s.candles.forEach((c, i) => {
        if (![c[1], c[2], c[3], c[4]].every(Number.isFinite)) return;
        const up = c[4] >= c[1];
        const cls = up ? 'mk-up' : 'mk-down';
        root.append(svg('line', { x1: x(i), x2: x(i), y1: y(c[2]), y2: y(c[3]), class: `mk-wick ${cls}` }),
          svg('rect', { x: x(i) - bw / 2, y: y(Math.max(c[1], c[4])), width: bw, height: Math.max(1, Math.abs(y(c[1]) - y(c[4]))), class: `mk-body ${cls}` }));
      });
    } else {
      const d = pathOf(vals[0], x, y);
      const firstI = vals[0].findIndex((v) => v != null);
      root.append(svg('path', { d: `${d}L${x(vals[0].length - 1).toFixed(1)},${priceH}L${x(Math.max(0, firstI)).toFixed(1)},${priceH}Z`, class: 'mk-area' }), svg('path', { d, class: 'mk-line', stroke: COLORS[0] }));
    }
    if (L && o.show?.sma20 && L.sma20) root.append(svg('path', { d: pathOf(L.sma20, x, y), class: 'mk-ma mk-ma20' }));
    if (L && o.show?.sma50 && L.sma50) root.append(svg('path', { d: pathOf(L.sma50, x, y), class: 'mk-ma mk-ma50' }));
  } else {
    vals.forEach((v, k) => root.append(svg('path', { d: pathOf(v, x, y), class: 'mk-line', stroke: COLORS[k % COLORS.length] })));
  }
  // time labels: first, middle, last
  const ts = series[0]?.candles || [];
  [0, Math.floor((ts.length - 1) / 2), ts.length - 1].filter((i, k, a) => i >= 0 && a.indexOf(i) === k).forEach((i) => {
    root.append(svg('text', { x: Math.min(W - right - 50, Math.max(left, x(i) - 20)), y: H - 2, class: 'mk-ax' }, document.createTextNode(dayOf(ts[i][0], o.range))));
  });
  // hover: a cursor line and the values of the point under it
  const cursor = svg('line', { y1: top, y2: priceH, class: 'mk-cursor', visibility: 'hidden' });
  root.append(cursor);
  const wrap = h('div', { class: 'mk-chart' });
  const tip = h('div', { class: 'mk-tip', hidden: true });
  const move = (ev) => {
    const r = root.getBoundingClientRect();
    if (!r.width) return;
    const vx = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((vx - left) / (W - left - right)) * (n - 1))));
    cursor.setAttribute('x1', x(i)); cursor.setAttribute('x2', x(i)); cursor.setAttribute('visibility', 'visible');
    const c = ts[i];
    if (!c) return;
    const lines = compare ? series.map((s, k) => `${s.symbol} ${pct(vals[k][i])}`) : o.type === 'candle'
      ? [`${t('mk.open')} ${num(c[1])} · ${t('mk.high')} ${num(c[2])}`, `${t('mk.low')} ${num(c[3])} · ${t('mk.close')} ${num(c[4])}`]
      : [money(c[4], series[0].currency)];
    clear(tip).append(h('b', { text: dayOf(c[0], o.range === '1d' ? '1d' : '1m') }), ...lines.map((l) => h('span', { text: l })));
    tip.hidden = false;
    tip.style.left = `${Math.min(r.width - 130, Math.max(0, ev.clientX - r.left + 10))}px`;
  };
  const leave = () => { cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerleave', leave);
  root.setAttribute('aria-label', compare ? t('mk.chartCompare', { list: series.map((s) => s.symbol).join(', ') }) : t('mk.chartOf', { name: series[0]?.name || series[0]?.symbol || '' }));
  wrap.append(root, tip);
  if (compare) wrap.append(h('div', { class: 'mk-legend' }, series.map((s, k) => h('span', {}, h('i', { style: `background:${COLORS[k % COLORS.length]}` }), h('span', { text: `${s.name || s.symbol} ${pct(vals[k].filter((v) => v != null).at(-1))}` })))));
  return wrap;
}

/** A small RSI chart with the 30 and 70 lines. */
function rsiSvg(vals) {
  const W = 600, H = 60;
  const n = Math.max(vals.length, 2);
  const x = (i) => (i / (n - 1)) * W;
  const y = (v) => H - (v / 100) * H;
  return h('div', { class: 'mk-rsi' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mk-svg mk-svg-s', preserveAspectRatio: 'none', role: 'img', 'aria-label': t('mk.ind.rsi') },
    svg('rect', { x: 0, y: y(70), width: W, height: y(30) - y(70), class: 'mk-band' }),
    svg('line', { x1: 0, x2: W, y1: y(70), y2: y(70), class: 'mk-grid' }), svg('line', { x1: 0, x2: W, y1: y(30), y2: y(30), class: 'mk-grid' }),
    svg('path', { d: pathOf(vals, x, y), class: 'mk-line', stroke: COLORS[1] })));
}

/* ---------- indicators in plain words ---------- */

const NOTE_KEYS = ['rsi_high', 'rsi_low', 'rsi_mid', 'macd_cross_up', 'macd_cross_down', 'macd_up', 'macd_down', 'trend_up', 'trend_down', 'bb_above', 'bb_below', 'volume_spike'];

/** The indicators of one series: the numbers, a sentence for each signal and a "what is this" per indicator. */
export function indicatorsView(s) {
  const sm = s.summary;
  if (!sm) return h('p', { class: 'und-m', tx: 'mk.ind.few' });
  const row = (key, value, explain) => h('details', { class: 'mk-ind' },
    h('summary', {}, h('b', { tx: key }), h('span', { class: 'mk-iv', text: value })),
    h('p', { class: 'und-m', tx: explain }));
  const lv = sm.levels || { support: [], resistance: [] };
  return h('div', { class: 'mk-inds' },
    h('ul', { class: 'mk-notes' }, (sm.notes || []).filter((c) => NOTE_KEYS.includes(c)).map((c) => h('li', { tx: `mk.note.${c}` }))),
    s.lines?.rsi ? rsiSvg(s.lines.rsi) : null,
    row('mk.ind.rsi', num(sm.rsi, 1), 'mk.ind.rsiHelp'),
    sm.macd ? row('mk.ind.macd', `${num(sm.macd.macd, 3)} / ${num(sm.macd.signal, 3)}`, 'mk.ind.macdHelp') : null,
    row('mk.ind.sma', `${num(sm.sma20)} / ${num(sm.sma50)}`, 'mk.ind.smaHelp'),
    sm.bollinger ? row('mk.ind.bb', `${num(sm.bollinger.lower)} .. ${num(sm.bollinger.upper)}`, 'mk.ind.bbHelp') : null,
    row('mk.ind.levels', [lv.support?.length ? `${t('mk.support')} ${lv.support.map((v) => num(v)).join(', ')}` : '', lv.resistance?.length ? `${t('mk.resistance')} ${lv.resistance.map((v) => num(v)).join(', ')}` : ''].filter(Boolean).join(' · ') || '?', 'mk.ind.levelsHelp'),
    sm.volumeRatio != null ? row('mk.ind.volume', `${num(sm.volumeRatio, 2)}x`, 'mk.ind.volumeHelp') : null);
}

/* ---------- the card ---------- */

function quoteRows(quotes) {
  return h('ul', { class: 'und-list mk-quotes' }, quotes.map((q) => h('li', { class: 'mk-q' },
    h('span', { class: 'mk-qn' }, h('b', { text: q.name || q.symbol }), h('span', { class: 'und-m', text: ` ${q.symbol}` })),
    h('span', { class: 'mk-qv' }, h('strong', { text: valueOf(q) }), q.changePct != null ? h('span', { class: tone(q.changePct), text: ` ${pct(q.changePct)}` }) : null,
      q.estimated ? h('span', { class: 'und-m', text: ` · ${t('mk.estimated')}` }) : null,
      q.rate != null && q.kind === 'tesouro' ? h('span', { class: 'und-m', text: ` · ${t('mk.tesouroRate', { rate: num(q.rate), date: q.maturity || '' })}` }) : null))));
}

function chartBlock(c, { onRange } = {}) {
  const compare = (c.series || []).length > 1;
  const box = h('div', { class: 'mk-block' });
  const paint = (card, busy = false) => {
    const series = (card.series || []).filter((s) => s.candles?.length);
    const s0 = card.series?.[0];
    const head = compare ? null : h('div', { class: 'und-big' }, h('strong', { text: s0?.quote ? valueOf(s0.quote) : money(s0?.candles?.at(-1)?.[4], s0?.currency) }),
      (() => { const a = s0?.candles?.[0]?.[4], b = s0?.candles?.at(-1)?.[4]; const p = a ? ((b - a) / a) * 100 : null; return h('span', { class: tone(p), text: `${pct(p)} ${t(`mk.range.${card.range}`)}` }); })());
    const ranges = h('div', { class: 'mk-ranges', role: 'group', ta: 'mk.rangeLabel' }, RANGES.map((r) => h('button', { type: 'button', class: 'mk-chip', 'aria-pressed': String(r === card.range), disabled: busy, tx: `mk.range.${r}`, on: { click: () => onRange?.(r) } })));
    const tools = compare ? null : h('div', { class: 'mk-ranges' },
      h('button', { type: 'button', class: 'mk-chip', 'aria-pressed': String(prefs.type === 'line'), tx: 'mk.line', on: { click: () => { prefs = { ...prefs, type: 'line' }; keep(prefs); paint(card); } } }),
      h('button', { type: 'button', class: 'mk-chip', 'aria-pressed': String(prefs.type === 'candle'), tx: 'mk.candle', on: { click: () => { prefs = { ...prefs, type: 'candle' }; keep(prefs); paint(card); } } }),
      ...['sma20', 'sma50', 'bb'].map((k) => h('button', { type: 'button', class: `mk-chip mk-chip-${k}`, 'aria-pressed': String(!!prefs[k]), tx: `mk.show.${k}`, on: { click: () => { prefs = { ...prefs, [k]: !prefs[k] }; keep(prefs); paint(card); } } })));
    clear(box).append(...[head, ranges, tools,
      series.length ? chartSvg(series, { range: card.range, type: prefs.type, show: prefs }) : h('p', { class: 'und-m', tx: 'mk.noData' }),
      !compare && s0 && card.indicators !== false ? indicatorsView(s0) : null].filter(Boolean));
  };
  paint(c);
  return { box, paint };
}

function calcView(c) {
  const r = c.result || {};
  const cur = 'BRL';
  const kv = (k, v, cls = '') => h('li', {}, h('span', { class: 'und-m', tx: k }), ' ', h('b', { class: cls, text: v }));
  let list = [];
  if (c.calc === 'compound') list = [kv('mk.calc.final', money(r.final, cur)), kv('mk.calc.invested', money(r.invested, cur)), kv('mk.calc.interest', money(r.interest, cur))];
  else if (c.calc === 'fixed_income') list = ['cdb', 'tesouro', 'lci', 'poupanca'].filter((k) => r[k]).map((k) => kv(`mk.fi.${k}`, `${money(r[k].net, cur)} (${pct(r[k].yieldPct)})${r.best === k ? ` · ${t('mk.fi.best')}` : ''}`, r.best === k ? 'und-up' : ''));
  else if (c.calc === 'position') list = [kv('mk.pos.profit', `${money(r.profit, cur)} (${pct(r.profitPct)})`, tone(r.profit)), kv('mk.pos.tax', money(r.tax, cur))];
  else if (c.calc === 'fx_cost') list = [kv('mk.fx.base', money(r.base, cur)), kv('mk.fx.iof', `${money(r.iof, cur)} (${num(r.iofPct, 2)}%)`), kv('mk.fx.total', money(r.total, cur))];
  return h('ul', { class: 'und-list' }, list);
}

/** The chat card for { kind: 'market', mode }. */
export function marketView(c) {
  ensureCss();
  const titleKey = { quote: 'mk.t.quote', rates: 'mk.t.rates', chart: 'mk.t.chart', compare: 'mk.t.compare', calc: 'mk.t.calc' }[c.mode] || 'mk.t.quote';
  const title = c.mode === 'chart' && c.series?.[0] ? h('span', { text: `${c.series[0].name || c.series[0].symbol} · ${c.series[0].symbol}` }) : h('span', { tx: titleKey });
  const sec = h('section', { class: `und-card mk-card mk-${c.mode}`, dataset: { kind: 'market' } }, h('h4', { class: 'und-ct' }, title));
  if (c.mode === 'quote' || c.mode === 'rates') sec.append(quoteRows(c.quotes || []), sourceLine({ ...c, delayMin: c.quotes?.[0]?.delayMin ?? c.delayMin, stale: c.stale || c.quotes?.some((q) => q.stale) }));
  else if (c.mode === 'calc') sec.append(calcView(c), h('p', { class: 'mk-disc', tx: 'mk.disclaimer' }));
  else {
    let card = c;
    const foot = h('div');
    const paintFoot = () => clear(foot).append(sourceLine({ ...card, delayMin: card.series?.[0]?.quote?.delayMin }));
    const blk = chartBlock(card, {
      onRange: async (range) => {
        blk.paint(card, true);
        const r = await call('markets.chart', { symbols: card.series.map((s) => s.symbol), range, indicators: card.mode === 'chart' }, { timeout: 45000 });
        if (r?.series) { card = { ...card, ...r, range: r.range || range, source: r.series[0]?.source ? { name: r.series[0].source } : card.source, stale: r.series.some((s) => s.stale) }; }
        blk.paint(card);
        paintFoot();
      }
    });
    paintFoot();
    sec.append(...[blk.box, foot,
      c.mode === 'chart' && c.series?.[0] ? h('div', { class: 'und-acts mk-acts' },
        h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', on: { click: () => watchAdd(c.series[0].symbol) } }, icon('star'), h('span', { tx: 'mk.watch.add' })),
        h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', on: { click: () => open({ tab: 'watch', alert: c.series[0].symbol }) } }, icon('bell'), h('span', { tx: 'mk.alert.make' }))) : null].filter((x) => x != null && x !== false));
  }
  return sec;
}

async function watchAdd(symbol) {
  const r = await call('markets.watch.add', { symbol });
  if (r) notify({ title: t('mk.watch.added', { symbol }), tone: 'ok' });
}

/* ---------- the Mercados screen ---------- */

function field(key, input) { return h('label', { class: 'mk-f' }, h('span', { tx: key }), input); }
const numIn = (value, step = 'any') => h('input', { class: 'wp-in', type: 'number', inputmode: 'decimal', step, value: String(value) });

function alertForm(symbol, done) {
  const above = numIn(''), below = numIn(''), drop = numIn(''), rsiA = numIn(''), rsiB = numIn('');
  const err = h('p', { class: 'wp-err', role: 'status' });
  return h('div', { class: 'wp-card mk-alert' },
    h('h3', { text: t('mk.alert.title', { symbol }) }),
    h('div', { class: 'mk-grid2' }, field('mk.alert.above', above), field('mk.alert.below', below), field('mk.alert.drop', drop), field('mk.alert.rsiAbove', rsiA), field('mk.alert.rsiBelow', rsiB)),
    h('p', { class: 'wp-muted', tx: 'mk.alert.how' }), err,
    h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'mk.alert.save', on: { click: async () => {
        const d = { symbol, above: above.value, below: below.value, dropPct: drop.value, rsiAbove: rsiA.value, rsiBelow: rsiB.value };
        if (!Object.entries(d).some(([k, v]) => k !== 'symbol' && v !== '')) { err.textContent = t('mk.alert.empty'); return; }
        const r = await call('markets.watch.alert', d);
        if (r) { notify({ title: t('mk.alert.saved', { symbol }), body: t('mk.alert.savedBody'), tone: 'ok' }); done?.(); }
      } } }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'mk.cancel', on: { click: () => done?.() } })));
}

function watchTab(host, opts) {
  const search = h('input', { class: 'wp-in', type: 'search', tp: 'mk.search.ph', 'aria-label': t('mk.search.label') });
  const results = h('div', { class: 'wp-list' });
  const list = h('div', { class: 'wp-list' });
  const detail = h('div');
  let timer = 0;
  const showChart = async (symbol, range = '3m') => {
    clear(detail).append(h('p', { class: 'wp-muted', tx: 'mk.loading' }));
    const r = await call('markets.chart', { symbols: [symbol], range, indicators: true }, { timeout: 45000 });
    clear(detail);
    if (r?.series?.length) detail.append(marketView({ kind: 'market', mode: 'chart', range: r.range, series: r.series, indicators: true, source: r.series[0].source ? { name: r.series[0].source } : null, at: r.series[0].quote?.at, stale: r.series.some((s) => s.stale) }));
  };
  const paint = async () => {
    const r = await call('markets.watch.list', {}, { timeout: 45000, quiet: true });
    const items = r?.items || [];
    clear(list).append(...(items.length ? items.map((w) => h('div', { class: 'wp-item mk-wi' },
      h('button', { type: 'button', class: 'mk-wl', on: { click: () => showChart(w.symbol) } },
        h('b', { text: w.quote?.name || w.symbol }), h('span', { class: 'wp-muted', text: w.symbol })),
      w.quote ? h('span', { class: 'mk-wv' }, h('b', { text: valueOf(w.quote) }), h('span', { class: tone(w.quote.changePct), text: pct(w.quote.changePct) }),
        h('span', { class: 'wp-muted', text: `${w.quote.source || ''}${w.quote.delayMin ? ` · ${t('mk.delay', { n: w.quote.delayMin })}` : ''}${w.quote.stale ? ` · ${t('mk.stale')}` : ''}` }))
        : h('span', { class: 'wp-muted', tx: 'mk.noData' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('mk.alert.make'), 'aria-label': t('mk.alert.make'), on: { click: () => { clear(detail).append(alertForm(w.symbol, () => clear(detail))); } } }, icon('bell')),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('mk.watch.remove'), 'aria-label': t('mk.watch.remove'), on: { click: async () => { await call('markets.watch.remove', { symbol: w.symbol }); paint(); } } }, icon('trash'))))
      : [h('p', { class: 'wp-empty', tx: 'mk.watch.empty' })]), h('p', { class: 'mk-disc', tx: 'mk.disclaimer' }));
  };
  search.addEventListener('input', () => {
    clearTimeout(timer);
    const q = search.value.trim();
    if (q.length < 2) { clear(results); return; }
    timer = setTimeout(async () => {
      const r = await call('markets.search', { q }, { quiet: true, timeout: 20000 });
      clear(results).append(...(r?.results || []).slice(0, 8).map((x) => h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { text: x.name || x.symbol }), h('span', { class: 'wp-muted', text: `${x.symbol}${x.exchange ? ` · ${x.exchange}` : ''}` })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'mk.view', on: { click: () => showChart(x.symbol) } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'mk.watch.add', on: { click: async () => { await call('markets.watch.add', { symbol: x.symbol }); clear(results); search.value = ''; paint(); } } }))));
    }, 350);
  });
  host.append(search, results, list, detail);
  paint();
  if (opts.alert) detail.append(alertForm(opts.alert, () => clear(detail)));
  else if (opts.symbol) showChart(opts.symbol, opts.range);
}

const ratesList = (r) => Object.values(r || {}).filter((q) => q && typeof q === 'object' && !q.error && q.price != null);

async function ratesTab(host) {
  host.append(h('p', { class: 'wp-muted', tx: 'mk.loading' }));
  const [r, ts] = await Promise.all([call('markets.rates', {}, { timeout: 45000, quiet: true }), call('markets.tesouro', {}, { timeout: 45000, quiet: true })]);
  clear(host);
  const rates = ratesList(r);
  const tes = (ts?.list || []).map((x) => ({ symbol: x.title, name: x.name, price: x.buyPrice ?? x.sellPrice, currency: 'BRL', rate: x.buyRate ?? x.sellRate, maturity: x.maturity, kind: 'tesouro' }));
  if (rates.length) host.append(h('section', { class: 'und-card mk-card' }, h('h4', { class: 'und-ct', tx: 'mk.t.rates' }), quoteRows(rates), sourceLine({ source: { name: rates[0].source, url: rates[0].sourceUrl }, at: rates[0].at, stale: rates.some((x) => x.stale) })));
  if (tes.length) host.append(h('section', { class: 'und-card mk-card' }, h('h4', { class: 'und-ct', tx: 'mk.t.tesouro' }), quoteRows(tes.slice(0, 24)), sourceLine({ source: { name: ts.source, url: ts.sourceUrl }, at: ts.at, stale: ts.stale })));
  if (!rates.length && !tes.length) host.append(h('p', { class: 'wp-empty', tx: 'mk.offline' }));
}

function calcTab(host) {
  const out = h('div');
  const show = (calc, args, result) => clear(out).append(marketView({ kind: 'market', mode: 'calc', calc, args, result }));
  const run = async (calc, args) => { const r = await call('markets.calc', { kind: calc, args }); if (r) show(calc, args, r); };
  const pick = h('select', { class: 'wp-sel', 'aria-label': t('mk.calc.pick') }, ['compound', 'fixed_income', 'position', 'fx_cost'].map((k) => h('option', { value: k, tx: `mk.calc.${k}` })));
  const form = h('div', { class: 'wp-card' });
  const paint = async () => {
    clear(out);
    const k = pick.value;
    if (k === 'compound') {
      const p = numIn(1000), m = numIn(200), rate = numIn(1), months = numIn(120, '1');
      const per = h('select', { class: 'wp-sel' }, h('option', { value: 'month', tx: 'mk.calc.perMonth' }), h('option', { value: 'year', tx: 'mk.calc.perYear' }));
      clear(form).append(h('div', { class: 'mk-grid2' }, field('mk.calc.principal', p), field('mk.calc.monthly', m), field('mk.calc.rate', rate), field('mk.calc.per', per), field('mk.calc.months', months)),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'mk.calc.go', on: { click: () => run('compound', { principal: +p.value, monthly: +m.value, ratePct: +rate.value, per: per.value, months: +months.value }) } }));
    } else if (k === 'fixed_income') {
      const amount = numIn(10000), days = numIn(365, '1'), cdi = numIn(''), selic = numIn(''), cdbPct = numIn(100), lciPct = numIn(90);
      clear(form).append(h('div', { class: 'mk-grid2' }, field('mk.fi.amount', amount), field('mk.fi.days', days), field('mk.fi.cdi', cdi), field('mk.fi.selic', selic), field('mk.fi.cdbPct', cdbPct), field('mk.fi.lciPct', lciPct)),
        h('p', { class: 'wp-muted', tx: 'mk.fi.how' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'mk.calc.go', on: { click: () => run('fixed_income', { amount: +amount.value, days: +days.value, cdi: +cdi.value, selic: +selic.value, cdbPct: +cdbPct.value, lciPct: +lciPct.value }) } }));
      // today's rates as defaults (offline: the last saved ones)
      const r = await call('markets.rates', {}, { quiet: true, timeout: 30000 });
      const get = (s) => ratesList(r).find((q) => q.symbol === s)?.price;
      if (get('CDI') != null && !cdi.value) cdi.value = String(get('CDI'));
      if (get('SELIC') != null && !selic.value) selic.value = String(get('SELIC'));
    } else if (k === 'position') {
      const qty = numIn(100), buy = numIn(30), now = numIn(35), fees = numIn(0), kind = h('select', { class: 'wp-sel' }, ['stock', 'fii', 'crypto'].map((x) => h('option', { value: x, tx: `mk.pos.${x}` })));
      clear(form).append(h('div', { class: 'mk-grid2' }, field('mk.pos.qty', qty), field('mk.pos.buy', buy), field('mk.pos.now', now), field('mk.pos.fees', fees), field('mk.pos.kind', kind)),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'mk.calc.go', on: { click: () => run('position', { qty: +qty.value, buy: +buy.value, now: +now.value, fees: +fees.value, kind: kind.value }) } }));
    } else {
      const amount = numIn(1000), cur = h('input', { class: 'wp-in', value: 'USD', maxlength: 3 }), rate = numIn(''), spread = numIn(4), kind = h('select', { class: 'wp-sel' }, ['card', 'cash', 'transfer', 'invest'].map((x) => h('option', { value: x, tx: `mk.fx.${x}` })));
      const fill = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'mk.fx.today', on: { click: async () => { const c = await call('markets.convert', { amount: 1, from: cur.value.toUpperCase(), to: 'BRL', ptax: true }); if (c) rate.value = String(c.rate ?? c.value); } } });
      clear(form).append(h('div', { class: 'mk-grid2' }, field('mk.fx.amount', amount), field('mk.fx.currency', cur), field('mk.fx.rate', rate), field('mk.fx.spread', spread), field('mk.fx.kind', kind)),
        h('div', { class: 'wp-row' }, fill, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'mk.calc.go', on: { click: async () => {
          if (!rate.value) { const c = await call('markets.convert', { amount: 1, from: cur.value.toUpperCase(), to: 'BRL', ptax: true }); if (c) rate.value = String(c.rate ?? c.value); }
          run('fx_cost', { amount: +amount.value, rate: +rate.value, kind: kind.value, spreadPct: +spread.value });
        } } })));
    }
  };
  pick.addEventListener('change', paint);
  host.append(h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'mk.calc.pick' }), pick), form, out);
  paint();
}

function build(host, ctx, opts = {}) {
  ensureCss();
  const root = h('div', { class: 'wp mk-panel' });
  const body = h('div', { class: 'wp-list' });
  const tabs = ['watch', 'rates', 'calc'];
  let tab = tabs.includes(opts.tab) ? opts.tab : 'watch';
  const bar = h('div', { class: 'wp-tabs', role: 'tablist' });
  const paint = () => {
    clear(bar).append(...tabs.map((k) => h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(k === tab), tx: `mk.tab.${k}`, on: { click: () => { tab = k; opts = {}; paint(); } } })));
    clear(body);
    if (tab === 'watch') watchTab(body, opts);
    else if (tab === 'rates') ratesTab(body);
    else calcTab(body);
  };
  root.append(bar, body);
  host.append(root);
  paint();
  const off = onLocale(paint);
  ctx?.onDispose?.(off);
}

export function open(opts = {}) { return openPanel('markets', opts); }

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  definePanel({ id: 'markets', titleKey: 'mk.title', icon: 'chart', size: [820, 620], css: '/markets/markets.css', build });
  registerCardView('market', marketView);
  ensureCss();
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('mk.title'), label: t('mk.tab.watch'), icon: 'chart', chat: true, run: () => open({ tab: 'watch' }) },
    { group: t('mk.title'), label: t('mk.tab.calc'), icon: 'chart', chat: true, run: () => open({ tab: 'calc' }) },
    { group: t('mk.title'), label: t('mk.tab.rates'), icon: 'chart', chat: true, run: () => open({ tab: 'rates' }) }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ markets: (o) => open(o) });
  globalThis.hivedeskMarkets = { open, chartSvg, marketView };
}
