// Design tokens and drawing for templated documents (src/files/templates/*.json). A template is data:
// a type scale, a color theme, spacing, page and margins, and a few layout choices (cover style, heading
// style, table style, callout style, header and footer). This module turns the tokens into numbers
// (resolveTokens), draws the shared pieces on a src/files/pdf.js Layout (colored text with letter spacing,
// rounded boxes, circles, wedges) and renders the document blocks with the design: headings, paragraphs,
// lists, tables, quotes, callouts, charts, key figures, two column flows, images and a table of contents.
// No node: imports, so the Android WebView runs it too.
import { Layout, CM, fontName, stringWidth, colorOp, pdfNum as num, pdfStr, toRgb, familyOf, renderBlocks } from './pdf.js';
import { parseInline, plainText } from './markdown.js';
import { drawChart } from './charts.js';

/** A color between two colors (t = 0 gives a, 1 gives b), as '#rrggbb'. */
export function mix(a, b, t) {
  const x = toRgb(a);
  const y = toRgb(b);
  return '#' + x.map((v, i) => Math.round((v + (y[i] - v) * t) * 255).toString(16).padStart(2, '0')).join('');
}

/** Relative luminance of a color (0 dark .. 1 light), for picking readable text on fills. */
export function luminance(c) {
  const [r, g, b] = toRgb(c).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colors. */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Black or white, whichever reads better on a fill. */
export const inkOn = (fill) => (contrast(fill, '#ffffff') >= contrast(fill, '#111111') ? '#ffffff' : '#111111');

const DEFAULT_COLORS = {
  primary: '#1f3a5f', secondary: '#3d5a80', accent: '#c8a04a', text: '#1d2127', muted: '#5f6873',
  surface: '#f2f4f7', line: '#d6dbe2', background: '#ffffff'
};

/**
 * Numbers for drawing from a template's tokens (sizes in points, margins in cm).
 * @param {object} tpl a template (see src/files/templates/schema.js)
 */
export function resolveTokens(tpl = {}) {
  const tk = tpl.tokens || {};
  const ly = tpl.layout || {};
  const colors = { ...DEFAULT_COLORS, ...(tk.colors || {}) };
  colors.heading = colors.heading || colors.primary;
  colors.onPrimary = colors.onPrimary || inkOn(colors.primary);
  colors.onAccent = colors.onAccent || inkOn(colors.accent);
  colors.chart = Array.isArray(colors.chart) && colors.chart.length ? colors.chart : [colors.primary, colors.accent, colors.secondary, mix(colors.primary, '#ffffff', 0.45), mix(colors.accent, '#000000', 0.25), colors.muted];
  const scale = tk.scale || {};
  const base = Number(scale.base) || 10.5;
  const ratio = Math.min(1.6, Math.max(1.05, Number(scale.ratio) || 1.25));
  const step = (n) => Math.round(base * ratio ** n * 10) / 10;
  const sizes = { small: Math.round(base * 0.85 * 10) / 10, body: base, h4: step(1), h3: step(2), h2: step(3), h1: step(4), display: Math.round(step(4) * 1.55), ...(scale.sizes || {}) };
  const unit = Number(tk.spacing?.unit) || 4;
  const landscape = tpl.orientation === 'landscape';
  const fonts = { heading: familyOf(tk.fonts?.heading || 'Helvetica'), body: familyOf(tk.fonts?.body || 'Helvetica') };
  const m = tk.spacing?.margins || [2.2, 2, 2.2, 2];
  return {
    page: tpl.page === 'Letter' ? 'Letter' : 'A4',
    landscape,
    fonts,
    sizes,
    colors,
    unit,
    space: { xs: unit, s: unit * 2, m: unit * 3, l: unit * 5, xl: unit * 8 },
    margins: { top: m[0], right: m[1], bottom: m[2], left: m[3] },
    lineSpacing: Number(tk.lineSpacing) || 1.3,
    radius: Math.max(0, Number(tk.radius ?? 2)),
    paragraphAfter: Number(tk.spacing?.paragraph ?? unit * 2),
    sectionBefore: Number(tk.spacing?.section ?? unit * 5),
    indentFirst: Number(tk.spacing?.indentFirst || 0),
    align: tk.align === 'justify' ? 'justify' : 'left',
    headingStyle: ly.headings || 'plain',
    headingCase: ly.headingCase || 'none',
    numbered: !!ly.numbered,
    tableStyle: ly.table || 'lines',
    calloutStyle: ly.callout || 'bar',
    cover: ly.cover || 'none',
    header: ly.header || null,
    footer: ly.footer === undefined ? { text: '{n}', align: 'center' } : ly.footer,
    columns: ly.columns === 2 ? 2 : 1,
    sidebar: ly.sidebar || null,
    accentBar: ly.accentBar || null,
    background: ly.background || null
  };
}

/** Uppercase that keeps WinAnsi letters (ß stays). */
const upper = (s) => String(s).replace(/[^ß]+/g, (x) => x.toUpperCase());

/**
 * Draws one line of text at a baseline, with color, alignment inside a width and letter spacing.
 * @returns {number} the width drawn, in points
 */
export function label(L, str, x, y, o = {}) {
  const size = o.size || 10;
  const font = fontName(o.family || 'Helvetica', !!o.bold, !!o.italic);
  const s = L.enc(o.upper ? upper(str) : String(str ?? ''));
  if (!s) return 0;
  const tr = o.tracking || 0;
  const w = stringWidth(s, font, size) + tr * Math.max(0, s.length - 1);
  const at = o.align === 'right' ? x + (o.width || 0) - w : o.align === 'center' ? x + ((o.width || 0) - w) / 2 : x;
  if (!tr) L.drawString(s, at, y, font, size, 0, o.color ?? 0);
  else L.op(`q BT ${colorOp(o.color ?? 0)} /${L.fontKey(font)} ${num(size)} Tf ${num(tr)} Tc 1 0 0 1 ${num(at)} ${num(y)} Tm ${pdfStr(s)} Tj ET Q`);
  return w;
}

/** Width of a label without drawing it. */
export function labelWidth(L, str, o = {}) {
  const font = fontName(o.family || 'Helvetica', !!o.bold, !!o.italic);
  const s = L.enc(o.upper ? upper(str) : String(str ?? ''));
  return stringWidth(s, font, o.size || 10) + (o.tracking || 0) * Math.max(0, s.length - 1);
}

const K = 0.5523;

/** A filled and/or stroked box with optional rounded corners (y is the bottom edge, PDF style). */
export function box(L, x, y, w, h, o = {}) {
  if (w <= 0 || h <= 0) return;
  const r = Math.min(o.radius || 0, w / 2, h / 2);
  const paint = o.fill != null && o.stroke != null ? 'B' : o.fill != null ? 'f' : 'S';
  const style = `${o.fill != null ? colorOp(o.fill) + ' ' : ''}${o.stroke != null ? `${colorOp(o.stroke, true)} ${num(o.width || 0.6)} w ` : ''}`;
  if (!r) { L.op(`q ${style}${num(x)} ${num(y)} ${num(w)} ${num(h)} re ${paint} Q`); return; }
  const k = r * K;
  const p = [
    `${num(x + r)} ${num(y)} m`, `${num(x + w - r)} ${num(y)} l`, `${num(x + w - r + k)} ${num(y)} ${num(x + w)} ${num(y + r - k)} ${num(x + w)} ${num(y + r)} c`,
    `${num(x + w)} ${num(y + h - r)} l`, `${num(x + w)} ${num(y + h - r + k)} ${num(x + w - r + k)} ${num(y + h)} ${num(x + w - r)} ${num(y + h)} c`,
    `${num(x + r)} ${num(y + h)} l`, `${num(x + r - k)} ${num(y + h)} ${num(x)} ${num(y + h - r + k)} ${num(x)} ${num(y + h - r)} c`,
    `${num(x)} ${num(y + r)} l`, `${num(x)} ${num(y + r - k)} ${num(x + r - k)} ${num(y)} ${num(x + r)} ${num(y)} c`, 'h'
  ];
  L.op(`q ${style}${p.join(' ')} ${paint} Q`);
}

/** A circle (filled and/or stroked). */
export function circle(L, cx, cy, r, o = {}) {
  const k = r * K;
  const paint = o.fill != null && o.stroke != null ? 'B' : o.fill != null ? 'f' : 'S';
  const style = `${o.fill != null ? colorOp(o.fill) + ' ' : ''}${o.stroke != null ? `${colorOp(o.stroke, true)} ${num(o.width || 0.6)} w ` : ''}`;
  L.op(`q ${style}${num(cx + r)} ${num(cy)} m ${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c ${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c ${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c ${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c h ${paint} Q`);
}

/** A polygon or polyline through points [[x, y], ...]. */
export function poly(L, pts, o = {}) {
  if (pts.length < 2) return;
  const d = pts.map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? 'l' : 'm'}`).join(' ');
  const style = `${o.fill != null ? colorOp(o.fill) + ' ' : ''}${o.stroke != null ? `${colorOp(o.stroke, true)} ${num(o.width || 0.8)} w 1 j 1 J ` : ''}${o.dash ? `[${o.dash.join(' ')}] 0 d ` : ''}`;
  L.op(`q ${style}${d}${o.close ? ' h' : ''} ${o.fill != null && o.stroke != null ? 'B' : o.fill != null ? 'f' : 'S'} Q`);
}

/** A pie wedge from angle a0 to a1 (radians, counterclockwise from 3 o'clock), with Bezier arcs. */
export function wedge(L, cx, cy, r, a0, a1, o = {}) {
  const parts = [`${num(cx)} ${num(cy)} m`, `${num(cx + r * Math.cos(a0))} ${num(cy + r * Math.sin(a0))} l`];
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2)));
  const step = (a1 - a0) / n;
  for (let i = 0; i < n; i++) {
    const s = a0 + i * step;
    const e = s + step;
    const k = (4 / 3) * Math.tan((e - s) / 4) * r;
    const p1 = [cx + r * Math.cos(s) - k * Math.sin(s), cy + r * Math.sin(s) + k * Math.cos(s)];
    const p2 = [cx + r * Math.cos(e) + k * Math.sin(e), cy + r * Math.sin(e) - k * Math.cos(e)];
    parts.push(`${num(p1[0])} ${num(p1[1])} ${num(p2[0])} ${num(p2[1])} ${num(cx + r * Math.cos(e))} ${num(cy + r * Math.sin(e))} c`);
  }
  parts.push('h');
  L.op(`q ${colorOp(o.fill ?? 0.5)} ${o.stroke != null ? `${colorOp(o.stroke, true)} ${num(o.width || 1)} w ` : ''}${parts.join(' ')} ${o.stroke != null ? 'B' : 'f'} Q`);
}

/**
 * Runs fn with the layout's text frame moved to [x, x + w] (points) and the cursor at y; restores the
 * margins after. Pages still break at the bottom margin (pass bottom to change it for the frame).
 */
export function frame(L, { x, w, y, bottom }, fn) {
  const saved = { ...L.m };
  L.m.left = x;
  L.m.right = L.pw - x - w;
  if (bottom != null) L.m.bottom = bottom;
  if (y != null) L.y = y;
  try { fn(); } finally {
    L.m.left = saved.left;
    L.m.right = saved.right;
    L.m.bottom = saved.bottom;
  }
  return L.y;
}

/** A new Layout for a template's tokens, with its page background and side panels drawn on every page. */
export function designLayout(T, o = {}) {
  const size = T.landscape ? (T.page === 'Letter' ? [792, 612] : [841.89, 595.28]) : T.page;
  return new Layout({
    page: size, margins: o.margins || T.margins, font: T.fonts.body, size: T.sizes.body, lineSpacing: T.lineSpacing,
    pageNumbers: null, onPage: o.onPage, decorate: o.decorate
  });
}

/** Text with the template's case for headings. */
const caseOf = (T, s, level) => (T.headingCase === 'upper' && level <= 2 ? upper(s) : s);

/**
 * Draws a heading with the template's heading style: plain, rule (line under), bar (accent bar at the
 * left), band (tinted band behind), caps (small tracked capitals, resume style) or underline-accent
 * (a short accent line under the heading).
 */
export function heading(L, T, text, level, ctx = {}) {
  const lv = Math.min(4, Math.max(1, level || 1));
  const style = ctx.style || T.headingStyle;
  let txt = String(text ?? '');
  if (T.numbered && ctx.counters && lv <= 3) {
    ctx.counters[lv - 1]++;
    for (let i = lv; i < 4; i++) ctx.counters[i] = 0;
    txt = `${ctx.counters.slice(0, lv).join('.')} ${txt}`;
  }
  const caps = style === 'caps';
  const size = caps ? Math.max(T.sizes.body, T.sizes.h4 * 0.85) : T.sizes[`h${lv}`];
  const color = lv <= 2 ? T.colors.heading : T.colors.text;
  const runs = parseInline(caps ? upper(txt) : caseOf(T, txt, lv));
  const before = lv === 1 ? T.sectionBefore * 1.2 : lv === 2 ? T.sectionBefore : T.sectionBefore * 0.6;
  const after = caps ? T.unit * 2.5 : lv <= 2 ? T.unit * 2.5 : T.unit * 1.5;
  const indent = ctx.indent || 0;
  const pad = style === 'bar' && lv <= 2 ? 10 : style === 'band' && lv <= 2 ? 8 : 0;
  const st = { size, bold: true, family: T.fonts.heading, color, lineSpacing: 1.05, indentLeft: indent + pad, indentRight: style === 'band' ? 8 : 0 };
  if (!L.fresh) L.space(before);
  const h = L.measure(runs, st);
  L.ensure(h + (style === 'band' ? 8 : 0) + 2 * T.sizes.body * 1.15 * T.lineSpacing);
  if (ctx.mark !== false) L.mark(txt, lv, ctx.toc === false);
  const top = L.y;
  const left = L.m.left + indent;
  const width = L.contentWidth - indent;
  if (style === 'band' && lv <= 2) {
    box(L, left, top - h - 8, width, h + 8, { fill: mix(T.colors.primary, '#ffffff', 0.9), radius: T.radius });
    L.y -= 4;
  }
  if (caps) {
    const tracked = labelWidth(L, txt, { size, bold: true, family: T.fonts.heading, upper: true, tracking: size * 0.12 });
    label(L, txt, left, top - size, { size, bold: true, family: T.fonts.heading, color, upper: true, tracking: size * 0.12 });
    L.y = top - size * 1.35;
    L.rule(left + Math.min(width, tracked) + 8, top - size * 0.65, left + width, top - size * 0.65, 0.6, T.colors.line);
    L.fresh = false;
  } else L.paragraph(runs, st);
  if (style === 'band' && lv <= 2) L.y -= 4;
  if (style === 'bar' && lv <= 2) box(L, left, L.y + 1, 3.2, top - L.y - 2, { fill: T.colors.accent });
  if (style === 'rule' && lv <= 2) { L.y -= T.unit; L.rule(left, L.y, left + width, L.y, lv === 1 ? 1.2 : 0.6, lv === 1 ? T.colors.primary : T.colors.line); }
  if (style === 'accent' && lv <= 2) { L.y -= T.unit; L.rule(left, L.y, left + Math.min(width, 42), L.y, 2.2, T.colors.accent); }
  L.y -= after;
}

/** Paragraph style of the body text. */
export function bodyStyle(T, ctx = {}, extra = {}) {
  return {
    size: ctx.size || T.sizes.body, family: T.fonts.body, color: ctx.color || T.colors.text, lineSpacing: T.lineSpacing,
    align: ctx.align || T.align, indentLeft: ctx.indent || 0, indentFirst: (ctx.indentFirst ?? T.indentFirst) * CM,
    after: ctx.after ?? T.paragraphAfter, italic: ctx.italic, ...extra
  };
}

/** A callout: a tinted box with an accent bar (or a border) holding a title and text. */
export function callout(L, T, b, ctx = {}) {
  const tones = { info: T.colors.primary, note: T.colors.secondary, tip: T.colors.accent, warn: '#b7791f', ok: '#2f855a', danger: '#c53030' };
  const tone = tones[b.tone] || T.colors.accent;
  const indent = ctx.indent || 0;
  const pad = T.unit * 2.5;
  const bar = T.calloutStyle === 'bar' ? 3.5 : 0;
  const x = L.m.left + indent;
  const w = L.contentWidth - indent;
  const inner = { x: x + bar + pad, w: w - bar - 2 * pad };
  const title = b.title ? parseInline(b.title) : null;
  const paras = String(b.text || '').split(/\n{2,}/).filter((p) => p.trim());
  let h = 0;
  frame(L, { x: inner.x, w: inner.w }, () => {
    if (title) h += L.measure(title, { size: T.sizes.body, bold: true, family: T.fonts.heading, lineSpacing: 1.1, after: T.unit });
    for (const p of paras) h += L.measure(parseInline(p), bodyStyle(T, {}, { after: T.unit, indentFirst: 0, indentLeft: 0 }));
  });
  h += 2 * pad - T.unit;
  if (!L.fresh) L.space(T.unit * 2);
  L.ensure(h);
  const top = L.y;
  const fill = mix(tone, '#ffffff', 0.9);
  if (T.calloutStyle === 'border') box(L, x, top - h, w, h, { fill, stroke: mix(tone, '#ffffff', 0.4), radius: T.radius + 2 });
  else {
    box(L, x, top - h, w, h, { fill, radius: T.radius });
    box(L, x, top - h, bar, h, { fill: tone });
  }
  frame(L, { x: inner.x, w: inner.w, y: top - pad }, () => {
    L.fresh = false;
    if (title) L.paragraph(title, { size: T.sizes.body, bold: true, family: T.fonts.heading, color: mix(tone, '#000000', 0.25), lineSpacing: 1.1, after: T.unit });
    for (const p of paras) L.paragraph(parseInline(p), bodyStyle(T, {}, { after: T.unit, indentFirst: 0, indentLeft: 0 }));
  });
  L.y = top - h - T.unit * 3;
  L.fresh = false;
}

/** A row of key figures (value over label) in tinted boxes. */
export function stats(L, T, b, ctx = {}) {
  const items = (b.items || []).slice(0, 6);
  if (!items.length) return;
  const gap = T.unit * 2;
  const x0 = L.m.left + (ctx.indent || 0);
  const w = (L.contentWidth - (ctx.indent || 0) - gap * (items.length - 1)) / items.length;
  const h = T.sizes.h1 * 1.2 + T.sizes.small * 1.4 + T.unit * 5;
  if (!L.fresh) L.space(T.unit * 2);
  L.ensure(h);
  const top = L.y;
  items.forEach((it, i) => {
    const x = x0 + i * (w + gap);
    box(L, x, top - h, w, h, { fill: T.colors.surface, radius: T.radius });
    box(L, x, top - 2.5, w, 2.5, { fill: i % 2 ? T.colors.accent : T.colors.primary });
    label(L, String(it.value ?? ''), x + T.unit * 2.5, top - T.unit * 2.5 - T.sizes.h1 * 0.85, { size: T.sizes.h1 * 0.92, bold: true, family: T.fonts.heading, color: T.colors.primary });
    label(L, String(it.label ?? ''), x + T.unit * 2.5, top - h + T.unit * 2.5, { size: T.sizes.small, family: T.fonts.body, color: T.colors.muted });
  });
  L.y = top - h - T.unit * 4;
  L.fresh = false;
}

/** Table colors for the template's table style. */
export function tableStyle(T) {
  const c = T.colors;
  switch (T.tableStyle) {
    case 'grid': return { headFill: mix(c.primary, '#ffffff', 0.86), headColor: c.text, stroke: c.line, color: c.text };
    case 'solid': return { headFill: c.primary, headColor: c.onPrimary, stroke: c.line, color: c.text, zebra: c.surface, rules: 'lines' };
    case 'zebra': return { headFill: c.surface, headColor: c.heading, stroke: c.line, color: c.text, zebra: mix(c.surface, '#ffffff', 0.4), rules: 'lines' };
    case 'minimal': return { headFill: '#ffffff', headColor: c.muted, stroke: c.line, color: c.text, rules: 'lines' };
    default: return { headFill: '#ffffff', headColor: c.heading, stroke: c.line, color: c.text, rules: 'lines' };
  }
}

/**
 * Two (or more) columns that flow over pages side by side; the cursor ends under the longest one.
 * @param {object[][]} cols blocks of each column
 */
export function columns(L, T, cols, ctx = {}, render = renderDesign) {
  const n = cols.length;
  if (!n) return;
  const gap = ctx.gap ?? T.unit * 6;
  const ws = ctx.widths || cols.map(() => 1);
  const sum = ws.reduce((a, b) => a + b, 0);
  const total = L.contentWidth - (ctx.indent || 0) - gap * (n - 1);
  const startPage = L.pageIndex;
  const startY = L.y;
  const startFresh = L.fresh;
  const savedAt = L.at;
  let end = { page: startPage, y: startY };
  let x = L.m.left + (ctx.indent || 0);
  cols.forEach((blocks, i) => {
    const w = (total * ws[i]) / sum;
    L.at = startPage;
    L.y = startY;
    L.fresh = startFresh;
    frame(L, { x, w }, () => render(L, T, blocks, { ...ctx, indent: 0 }));
    if (L.pageIndex > end.page || (L.pageIndex === end.page && L.y < end.y)) end = { page: L.pageIndex, y: L.y };
    x += w + gap;
  });
  L.at = end.page === L.pages.length - 1 ? savedAt : end.page;
  if (savedAt == null && end.page === L.pages.length - 1) L.at = null;
  L.y = end.y;
  L.fresh = false;
}

/**
 * Renders blocks with a design. Besides the document model of src/files/markdown.js it knows:
 *   { type: 'callout', tone?: 'info'|'note'|'tip'|'warn'|'ok'|'danger', title?, text }
 *   { type: 'chart', kind: 'bar'|'line'|'pie'|'donut', title?, labels: [], series: [{ name?, values: [] }], height?: cm }
 *   { type: 'stats', items: [{ value, label }] }
 *   { type: 'columns', columns: [blocks, blocks], widths?: [n, n] }
 *   { type: 'spacer', height: pt }
 * @param {import('./pdf.js').Layout} L
 * @param {ReturnType<typeof resolveTokens>} T
 * @param {object[]} blocks
 * @param {object} [ctx] { indent, level, toc, counters, size, color }
 */
export function renderDesign(L, T, blocks, ctx = {}) {
  ctx.counters = ctx.counters || [0, 0, 0, 0];
  const indent = ctx.indent || 0;
  for (const b of blocks || []) {
    switch (b.type) {
      case 'heading':
        heading(L, T, b.text, b.level || 1, { ...ctx, toc: b.toc, mark: b.mark });
        break;
      case 'paragraph':
        L.paragraph(parseInline(b.text), bodyStyle(T, ctx, b.align ? { align: b.align, indentFirst: b.align === 'center' || b.align === 'right' ? 0 : (ctx.indentFirst ?? T.indentFirst) * CM } : {}));
        break;
      case 'list': {
        const level = ctx.level || 0;
        const step = 0.6 * CM;
        const markers = ['•', '-', '·'];
        b.items.forEach((it, n) => {
          const marker = b.ordered ? `${(b.start || 1) + n}.` : markers[level % markers.length];
          const mw = b.ordered ? Math.max(step, stringWidth(L.enc(marker) + '  ', fontName(T.fonts.body, true, false), T.sizes.body)) : step * 0.75;
          L.paragraph(parseInline(it.text), bodyStyle(T, ctx, {
            indentLeft: indent + (b.ordered ? mw : step), indentFirst: 0, marker, markerWidth: mw, markerColor: T.colors.accent,
            after: it.children ? 2 : n === b.items.length - 1 ? T.paragraphAfter : T.unit * 0.75, align: 'left'
          }));
          if (it.children) renderDesign(L, T, it.children, { ...ctx, indent: indent + step, level: level + 1, indentFirst: 0 });
        });
        break;
      }
      case 'table': {
        const rows = [b.header, ...(b.rows || [])].filter(Boolean).map((r) => r.map((c) => parseInline(String(c ?? ''))));
        if (!L.fresh) L.space(T.unit);
        L.table(rows, { header: !!b.header, align: b.align, indentLeft: indent, size: Math.max(7.5, T.sizes.body - 1), lineSpacing: 1.1, style: tableStyle(T) });
        if (b.caption) L.paragraph([{ text: b.caption, i: true }], { size: T.sizes.small, color: T.colors.muted, before: T.unit, after: 0, indentLeft: indent });
        L.space(T.paragraphAfter + T.unit);
        break;
      }
      case 'quote': {
        const q0 = L.y;
        const p0 = L.pageIndex;
        renderDesign(L, T, b.blocks || [{ type: 'paragraph', text: b.text || '' }], { ...ctx, indent: indent + 14, italic: true, color: T.colors.muted, indentFirst: 0 });
        if (L.pageIndex === p0) box(L, L.m.left + indent, L.y + T.paragraphAfter, 2.5, q0 - L.y - T.paragraphAfter - 2, { fill: T.colors.accent });
        break;
      }
      case 'callout':
        callout(L, T, b, ctx);
        break;
      case 'stats':
        stats(L, T, b, ctx);
        break;
      case 'chart':
        drawChart(L, T, b, ctx);
        break;
      case 'columns':
        columns(L, T, b.columns || [], { ...ctx, widths: b.widths, gap: b.gap });
        break;
      case 'spacer':
        L.space(Number(b.height) || T.unit * 4);
        break;
      case 'hr':
        L.space(T.unit * 2);
        L.ensure(8);
        L.rule(L.m.left + indent, L.y, L.pw - L.m.right, L.y, 0.6, T.colors.line);
        L.y -= T.unit * 3;
        L.fresh = false;
        break;
      case 'toc': {
        const title = b.title ?? ctx.tocTitle ?? 'Contents';
        if (title) heading(L, T, title, 1, { ...ctx, mark: false, counters: null });
        for (const e of ctx.toc || []) {
          L.tocEntry(parseInline(e.text), String(e.page), { size: T.sizes.body, family: T.fonts.body, lineSpacing: T.lineSpacing, bold: e.level === 1, indentLeft: (e.level - 1) * 0.6 * CM, after: 2 });
        }
        L.space(T.unit * 3);
        break;
      }
      default:
        // code, image, pagebreak and anything else: the plain renderer, which knows them.
        renderBlocks(L, [b], { ...plainTheme(T) }, { indent });
    }
  }
}

/** The plain pdf.js theme matching a design (for blocks the design draws the standard way). */
export function plainTheme(T) {
  return {
    font: T.fonts.body, size: T.sizes.body, lineSpacing: T.lineSpacing, page: T.page,
    margins: T.margins, paragraph: { align: T.align, indentFirst: T.indentFirst, before: 0, after: T.paragraphAfter },
    headings: [null, ...[1, 2, 3, 4, 4, 4].map((l) => ({ size: T.sizes[`h${l}`], bold: true, before: T.sectionBefore, after: T.unit * 2 }))],
    quote: { indentLeft: 1, italic: true, after: T.paragraphAfter }, list: { indent: 0.6 }, table: {}, code: {}, pageNumbers: null
  };
}

/** Fills {title}, {n}, {total}, {date}, {author}, {org} in header and footer text. */
export function fillText(s, vars) {
  return String(s ?? '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

export { plainText, upper };
