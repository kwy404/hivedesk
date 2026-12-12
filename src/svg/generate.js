// Drawings made from words and numbers, import free except its siblings (the window loads it at
// /api/svg/lib/generate.js): the instructions the local model gets to write an icon, a set of icons in one style,
// a logo or an illustration; the icon style applied to whatever the model wrote (one grid, one line, one color);
// seamless patterns; bar, line, area, pie and donut charts; flow diagrams from "a -> b" lines.
import { parseXml, cleanTree, fixRoot, writeXml, extractSvg } from './sanitize.js';

export const ICON_STYLES = {
  line: { label: 'line', fill: 'none', stroke: 'currentColor', width: 1.5, cap: 'round', join: 'round' },
  bold: { label: 'bold', fill: 'none', stroke: 'currentColor', width: 2.25, cap: 'round', join: 'round' },
  solid: { label: 'solid', fill: 'currentColor', stroke: 'none', width: 0, cap: 'round', join: 'round' },
  duo: { label: 'duotone', fill: 'none', stroke: 'currentColor', width: 1.5, cap: 'round', join: 'round', duo: true }
};

const SVG_RULES = 'Answer with one SVG document only, no words before or after. Use only path, circle, rect, ellipse, line, polyline, polygon and g. No text, no images, no scripts, no links, no CSS classes.';

/** The model instructions for a kind of drawing ('icon', 'icons', 'logo', 'art', 'edit'). */
export function promptFor(kind, { subject, style = 'line', size = 24, palette = [], svg = '' } = {}) {
  const s = ICON_STYLES[style] || ICON_STYLES.line;
  if (kind === 'icon') {
    return {
      system: `You draw clean, simple icons as SVG. ${SVG_RULES} viewBox="0 0 ${size} ${size}", keep a 2 unit margin, centered, few shapes, ${s.fill === 'none' ? `outlines only: fill="none" stroke="currentColor" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"` : 'filled shapes in currentColor, no strokes'}. Coordinates rounded to one decimal.`,
      user: `Icon: ${subject}`
    };
  }
  if (kind === 'logo') {
    return {
      system: `You design simple flat logo marks as SVG. ${SVG_RULES} viewBox="0 0 200 200", centered, 2 to 4 flat colors${palette.length ? ` from ${palette.join(', ')}` : ''}, bold geometric shapes, no gradients.`,
      user: `Logo mark for: ${subject}`
    };
  }
  if (kind === 'edit') {
    return {
      system: `You edit SVG drawings. ${SVG_RULES} Keep the viewBox, the ids and everything the request does not mention; change only what is asked. Answer with the whole edited SVG.`,
      user: `Request: ${subject}\n\nSVG:\n${String(svg).slice(0, 12000)}`
    };
  }
  return {
    system: `You make flat vector illustrations as SVG. ${SVG_RULES} viewBox="0 0 400 300", a simple composition of flat shapes, a calm palette of 4 to 6 colors${palette.length ? ` (${palette.join(', ')})` : ''}, no gradients, at most 40 elements.`,
    user: `Illustration: ${subject}`
  };
}

/** The subjects of an icon set (the model lists them; this reads its answer). */
export function parseList(text, max = 12) {
  return String(text || '').split(/\n|,|;/).map((x) => x.replace(/^\s*(?:[-*\d.)]+\s*)/, '').replace(/["']/g, '').trim()).filter((x) => x && x.length < 40).slice(0, max);
}

const SHAPES = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']);
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

/**
 * Applies one icon style to an SVG a model wrote: a size x size viewBox (the drawing scaled into it), every shape
 * in the style's line or fill, colors replaced by currentColor (duotone keeps a faded fill).
 * @returns {string} SVG text
 */
export function styleIcon(text, { style = 'line', size = 24 } = {}) {
  const s = ICON_STYLES[style] || ICON_STYLES.line;
  const src = extractSvg(text);
  if (!src) throw Object.assign(new Error('no SVG in this text'), { code: 'bad_svg' });
  const tree = parseXml(src);
  tree.tag = tree.tag.replace(/^svg:/, '');
  cleanTree(tree);
  fixRoot(tree);
  const vb = String(tree.attrs.viewBox).split(/[\s,]+/).map(Number);
  const k = size / Math.max(vb[2], vb[3]);
  const ox = (size - vb[2] * k) / 2 - vb[0] * k, oy = (size - vb[3] * k) / 2 - vb[1] * k;
  const strip = (n) => {
    for (const key of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style', 'class', 'opacity', 'fill-opacity', 'stroke-opacity', 'color']) delete n.attrs[key];
    n.children = n.children.filter((c) => c.text == null && !['text', 'image', 'style', 'linearGradient', 'radialGradient', 'filter', 'mask', 'pattern'].includes(c.tag));
    for (const c of n.children) {
      strip(c);
      if (SHAPES.has(c.tag) && s.duo && c.tag !== 'line' && c.tag !== 'polyline') { c.attrs.fill = 'currentColor'; c.attrs['fill-opacity'] = '.2'; }
    }
  };
  strip(tree);
  const inner = { tag: 'g', attrs: Math.abs(k - 1) > 1e-6 || ox || oy ? { transform: `translate(${Math.round(ox * 1000) / 1000} ${Math.round(oy * 1000) / 1000}) scale(${Math.round(k * 10000) / 10000})` } : {}, children: tree.children };
  // the line keeps its width at the new scale
  if (inner.attrs.transform && s.width) inner.attrs['stroke-width'] = String(Math.round((s.width / k) * 1000) / 1000);
  const root = { tag: 'svg', attrs: { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${size} ${size}`, width: String(size), height: String(size), fill: s.fill, stroke: s.stroke }, children: [inner.attrs.transform ? inner : null, ...(inner.attrs.transform ? [] : inner.children)].filter(Boolean) };
  if (s.width) Object.assign(root.attrs, { 'stroke-width': String(s.width), 'stroke-linecap': s.cap, 'stroke-linejoin': s.join });
  return writeXml(root);
}

/* ---------- patterns ---------- */
export const PATTERNS = ['dots', 'grid', 'stripes', 'diagonal', 'checks', 'waves', 'chevrons', 'triangles', 'hexagons', 'circles', 'plus', 'zigzag', 'leaves', 'stars'];

/**
 * A seamless pattern tile and a preview filling w x h.
 * @param {{ kind: string, fg?: string, bg?: string, size?: number, stroke?: number, w?: number, h?: number }} o
 */
export function patternSvg(o = {}) {
  const kind = PATTERNS.includes(o.kind) ? o.kind : 'dots';
  const fg = o.fg || '#2b3a55', bg = o.bg || '#f4efe6';
  const t = Math.max(6, Math.min(200, o.size || 24));
  const sw = o.stroke || Math.max(1, t / 12);
  const half = t / 2, q = t / 4;
  const L = (d) => `<path d="${d}" fill="none" stroke="${fg}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const F = (d) => `<path d="${d}" fill="${fg}"/>`;
  let tw = t, th = t, body;
  switch (kind) {
    case 'dots': body = `<circle cx="${half}" cy="${half}" r="${t / 8}" fill="${fg}"/>`; break;
    case 'grid': body = L(`M0 0H${t}M0 0V${t}`); break;
    case 'stripes': body = `<rect width="${t}" height="${half}" fill="${fg}"/>`; break;
    case 'diagonal': body = L(`M${-q} ${q}L${q} ${-q}M0 ${t}L${t} 0M${t - q} ${t + q}L${t + q} ${t - q}`); break;
    case 'checks': body = `<rect width="${half}" height="${half}" fill="${fg}"/><rect x="${half}" y="${half}" width="${half}" height="${half}" fill="${fg}"/>`; break;
    case 'waves': th = half; body = L(`M0 ${q}Q${q} 0 ${half} ${q}T${t} ${q}`); break;
    case 'chevrons': body = L(`M0 ${q * 3}L${half} ${q}L${t} ${q * 3}`); break;
    case 'triangles': body = F(`M0 ${t}L${half} 0L${t} ${t}Z`); break;
    case 'hexagons': {
      const r = t / 2, hw = Math.sqrt(3) * r;
      tw = Math.round(hw * 100) / 100; th = 3 * r;
      const hex = (cx, cy) => `M${[0, 1, 2, 3, 4, 5].map((i) => { const a = (Math.PI / 3) * i + Math.PI / 6; return `${Math.round((cx + r * Math.cos(a)) * 100) / 100} ${Math.round((cy + r * Math.sin(a)) * 100) / 100}`; }).join('L')}Z`;
      body = L(`${hex(hw / 2, r)}${hex(0, 2.5 * r)}${hex(hw, 2.5 * r)}`);
      break;
    }
    case 'circles': body = `<circle cx="${half}" cy="${half}" r="${half - sw}" fill="none" stroke="${fg}" stroke-width="${sw}"/>`; break;
    case 'plus': body = L(`M${half} ${q}V${q * 3}M${q} ${half}H${q * 3}`); break;
    case 'zigzag': th = half; body = L(`M0 ${q * 1.5}L${q} ${q * 0.5}L${half} ${q * 1.5}L${q * 3} ${q * 0.5}L${t} ${q * 1.5}`); break;
    case 'leaves': body = F(`M${q} ${q * 3}C${q} ${q} ${q * 3} ${q} ${q * 3} ${q}C${q * 3} ${q * 3} ${q} ${q * 3} ${q} ${q * 3}Z`) + L(`M${q} ${q * 3}L${half} ${half}`); break;
    case 'stars': {
      const pts = [];
      for (let i = 0; i < 10; i++) { const r = i % 2 ? t / 9 : t / 4; const a = (Math.PI / 5) * i - Math.PI / 2; pts.push(`${Math.round((half + r * Math.cos(a)) * 100) / 100} ${Math.round((half + r * Math.sin(a)) * 100) / 100}`); }
      body = F(`M${pts.join('L')}Z`);
      break;
    }
    default: body = '';
  }
  const W = o.w || 400, H = o.h || 300;
  const tile = `<pattern id="p" width="${tw}" height="${th}" patternUnits="userSpaceOnUse"><rect width="${tw}" height="${th}" fill="${bg}"/>${body}</pattern>`;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><defs>${tile}</defs><rect width="${W}" height="${H}" fill="url(#p)"/></svg>`,
    tile: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tw} ${th}" width="${tw}" height="${th}"><rect width="${tw}" height="${th}" fill="${bg}"/>${body}</svg>`,
    kind, size: t
  };
}

/** A pattern from words: the kind and colors the words name (the model may refine; this always answers). */
export function patternFromWords(text) {
  const f = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const kinds = { dots: /bolin|pont|dot|polka|punto|pois|punkt|pallin|точк|горош/, grid: /grade|grid|rejilla|grille|gitter|griglia|сетк/, stripes: /list|stripe|raya|rayure|streif|righe|полос/, diagonal: /diagon/, checks: /xadrez|quadricul|check|cuadro|damier|karo|scacchi|клетк/, waves: /onda|wave|vague|welle|волн/, chevrons: /chevron|zigue|zig.?zag|espiga|зигзаг/, triangles: /triang|dreieck|треуг/, hexagons: /hexag|colmeia|honeycomb|panal|nid|waben|alveare|соты|шестиуг/, circles: /circul|circle|cercle|kreis|cerchi|круг/, plus: /cruz|plus|kreuz|croce|крест/, leaves: /folha|leaf|leaves|hoja|feuille|blatt|foglie|лист/, stars: /estrela|star|estrella|etoile|stern|stell|звезд/ };
  let kind = 'dots';
  for (const [k, re] of Object.entries(kinds)) if (re.test(f)) { kind = k; break; }
  if (kind === 'chevrons' && /zig/.test(f)) kind = 'zigzag';
  const COLORS = { azul: '#2f5d8a', blue: '#2f5d8a', bleu: '#2f5d8a', blau: '#2f5d8a', blu: '#2f5d8a', синий: '#2f5d8a', verde: '#3f7a52', green: '#3f7a52', vert: '#3f7a52', grun: '#3f7a52', зелен: '#3f7a52', vermelh: '#a8443a', red: '#a8443a', rojo: '#a8443a', rouge: '#a8443a', rot: '#a8443a', rosso: '#a8443a', красн: '#a8443a', amarel: '#d4a72c', yellow: '#d4a72c', amarill: '#d4a72c', jaune: '#d4a72c', gelb: '#d4a72c', giall: '#d4a72c', желт: '#d4a72c', rosa: '#c97a8a', pink: '#c97a8a', rose: '#c97a8a', preto: '#1d1d1f', black: '#1d1d1f', negro: '#1d1d1f', noir: '#1d1d1f', schwarz: '#1d1d1f', nero: '#1d1d1f', черн: '#1d1d1f', roxo: '#6b4f8a', purple: '#6b4f8a', morado: '#6b4f8a', violet: '#6b4f8a', lila: '#6b4f8a', viola: '#6b4f8a', фиолет: '#6b4f8a', laranj: '#c8742f', orange: '#c8742f', naranj: '#c8742f', arancio: '#c8742f', оранж: '#c8742f', marrom: '#7a5a3a', brown: '#7a5a3a', marron: '#7a5a3a', braun: '#7a5a3a', коричн: '#7a5a3a' };
  const found = [];
  for (const [w, c] of Object.entries(COLORS)) { const at = f.indexOf(w); if (at >= 0 && !found.some((x) => x.c === c)) found.push({ at, c }); }
  found.sort((a, b) => a.at - b.at);
  return { kind, fg: found[0]?.c || '#2b3a55', bg: found[1]?.c || '#f4efe6' };
}

/* ---------- charts ---------- */
const CHART_COLORS = ['#3b6ea8', '#d08b3c', '#4f8f6b', '#b9575b', '#7b6aa6', '#5a9bb0', '#a88a4a', '#8a8a8a'];
const escX = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A rounded axis step (1, 2, 2.5 or 5 times a power of ten) for a range. */
export function niceStep(range, ticks = 5) {
  const raw = Math.max(1e-9, range / ticks);
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * A chart as SVG.
 * @param {{ type: 'bar'|'line'|'area'|'pie'|'donut', title?: string, labels: string[], series: Array<{ name?: string, values: number[] }>, w?: number, h?: number }} o
 */
export function chartSvg(o) {
  const W = o.w || 640, H = o.h || 400;
  const type = ['bar', 'line', 'area', 'pie', 'donut'].includes(o.type) ? o.type : 'bar';
  const labels = (o.labels || []).map(String).slice(0, 40);
  const series = (o.series || []).filter((s) => Array.isArray(s.values)).slice(0, 8).map((s) => ({ name: s.name || '', values: labels.map((_, i) => Number(s.values[i]) || 0) }));
  const font = 'font-family="system-ui, sans-serif"';
  const title = o.title ? `<text x="${W / 2}" y="28" text-anchor="middle" font-size="18" font-weight="600" fill="#222" ${font}>${escX(o.title)}</text>` : '';
  const top = o.title ? 48 : 20;
  if (type === 'pie' || type === 'donut') {
    const vals = series[0]?.values || [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const r = Math.min(W * 0.32, (H - top - 20) / 2), cx = W * 0.38, cy = top + (H - top) / 2;
    let a0 = -Math.PI / 2;
    const parts = vals.map((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a) => `${Math.round((cx + r * Math.cos(a)) * 100) / 100} ${Math.round((cy + r * Math.sin(a)) * 100) / 100}`;
      const d = vals.filter((x) => x > 0).length === 1 && v > 0 ? `M${cx - r} ${cy}A${r} ${r} 0 1 1 ${cx + r} ${cy}A${r} ${r} 0 1 1 ${cx - r} ${cy}Z` : `M${cx} ${cy}L${p(a0)}A${r} ${r} 0 ${large} 1 ${p(a1)}Z`;
      a0 = a1;
      return `<path d="${d}" fill="${CHART_COLORS[i % CHART_COLORS.length]}" stroke="#fff" stroke-width="2"/>`;
    }).join('');
    const hole = type === 'donut' ? `<circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#fff"/>` : '';
    const legend = labels.map((l, i) => `<rect x="${W * 0.74}" y="${top + 10 + i * 24}" width="14" height="14" rx="3" fill="${CHART_COLORS[i % CHART_COLORS.length]}"/><text x="${W * 0.74 + 22}" y="${top + 22 + i * 24}" font-size="13" fill="#333" ${font}>${escX(l)} (${Math.round((Math.max(0, vals[i]) / total) * 100)}%)</text>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${title}${parts}${hole}${legend}</svg>`;
  }
  const all = series.flatMap((s) => s.values);
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all, 1);
  const step = niceStep(hi - lo);
  const y0v = Math.floor(lo / step) * step, y1v = Math.ceil(hi / step) * step;
  const L = 56, R = 16, B = 44 + (series.length > 1 ? 24 : 0);
  const pw = W - L - R, ph = H - top - B;
  const yOf = (v) => top + ph - ((v - y0v) / (y1v - y0v || 1)) * ph;
  let grid = '';
  for (let v = y0v; v <= y1v + step / 2; v += step) {
    const y = Math.round(yOf(v) * 100) / 100;
    grid += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#e5e5e5"/><text x="${L - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#666" ${font}>${Math.round(v * 100) / 100}</text>`;
  }
  const n = Math.max(1, labels.length);
  const band = pw / n;
  const xl = labels.map((l, i) => `<text x="${Math.round((L + band * (i + 0.5)) * 100) / 100}" y="${top + ph + 18}" text-anchor="middle" font-size="11" fill="#444" ${font}>${escX(l.length > 12 ? `${l.slice(0, 11)}.` : l)}</text>`).join('');
  let marks = '';
  if (type === 'bar') {
    const bw = (band * 0.7) / Math.max(1, series.length);
    series.forEach((s, si) => s.values.forEach((v, i) => {
      const x = L + band * i + band * 0.15 + bw * si, y = yOf(Math.max(0, v)), y2 = yOf(Math.min(0, v));
      marks += `<rect x="${Math.round(x * 100) / 100}" y="${Math.round(y * 100) / 100}" width="${Math.round(bw * 100) / 100}" height="${Math.max(0.5, Math.round((y2 - y) * 100) / 100)}" rx="2" fill="${CHART_COLORS[si % CHART_COLORS.length]}"/>`;
    }));
  } else {
    series.forEach((s, si) => {
      const pts = s.values.map((v, i) => `${Math.round((L + band * (i + 0.5)) * 100) / 100} ${Math.round(yOf(v) * 100) / 100}`);
      const c = CHART_COLORS[si % CHART_COLORS.length];
      if (type === 'area') marks += `<path d="M${L + band * 0.5} ${yOf(Math.max(y0v, 0))}L${pts.join('L')}L${Math.round((L + band * (n - 0.5)) * 100) / 100} ${yOf(Math.max(y0v, 0))}Z" fill="${c}" fill-opacity=".25"/>`;
      marks += `<path d="M${pts.join('L')}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
      marks += s.values.map((v, i) => `<circle cx="${Math.round((L + band * (i + 0.5)) * 100) / 100}" cy="${Math.round(yOf(v) * 100) / 100}" r="3.5" fill="${c}"/>`).join('');
    });
  }
  const legend = series.length > 1 ? series.map((s, i) => `<rect x="${L + i * 130}" y="${H - 22}" width="12" height="12" rx="3" fill="${CHART_COLORS[i % CHART_COLORS.length]}"/><text x="${L + i * 130 + 18}" y="${H - 12}" font-size="12" fill="#333" ${font}>${escX(s.name || `${i + 1}`)}</text>`).join('') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${title}${grid}<line x1="${L}" x2="${W - R}" y1="${yOf(0)}" y2="${yOf(0)}" stroke="#999"/>${marks}${xl}${legend}</svg>`;
}

/**
 * Chart data from plain text: "Jan 10, Feb 20, Mar 15" or lines "label: value" (several series: "label: 1, 2").
 * @returns {{ labels: string[], series: Array<{ values: number[] }> }|null}
 */
export function chartFromText(text) {
  const items = [];
  for (const part of String(text || '').split(/\n|;|,(?=\s*[^\d\s.,-])/)) {
    const m = /^\s*(.+?)\s*[:=]?\s+(-?\d+(?:[.,]\d+)?(?:\s*[, ]\s*-?\d+(?:[.,]\d+)?)*)\s*%?\s*$/.exec(part);
    if (m) items.push({ label: m[1].replace(/[:=]$/, '').trim(), values: m[2].split(/\s*[, ]\s*/).map((v) => Number(v.replace(',', '.'))) });
  }
  if (items.length < 2) return null;
  // "sales: jan 10, feb 20": the words before the colon name the chart
  let title = '';
  const head = /^(.+?)\s*:\s*(\S.*)$/.exec(items[0].label);
  if (head) { title = head[1]; items[0].label = head[2]; }
  const k = Math.max(...items.map((i) => i.values.length));
  return { title, labels: items.map((i) => i.label), series: Array.from({ length: k }, (_, s) => ({ name: k === 1 ? title : '', values: items.map((i) => i.values[s] ?? 0) })) };
}

/* ---------- diagrams ---------- */
/** Edges from "a -> b" lines (also "a => b", "a > b" and "a, b, c" chains with arrows). */
export function parseFlow(text) {
  const edges = [], nodes = [];
  const add = (n) => { const k = n.trim(); if (k && !nodes.includes(k)) nodes.push(k); return k; };
  for (const line of String(text || '').split(/\n|;/)) {
    const parts = line.split(/\s*(?:-+>|=+>|→|>)\s*/).map((x) => x.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);
    if (parts.length === 1) add(parts[0]);
    for (let i = 0; i + 1 < parts.length; i++) edges.push([add(parts[i]), add(parts[i + 1])]);
  }
  return { nodes, edges };
}

/**
 * A flow diagram as SVG: nodes in layers along the longest path, ordered to cross less, boxes joined by arrows.
 * @param {{ nodes: string[], edges: Array<[string, string]>, dir?: 'down'|'right' }} g
 */
export function flowSvg(g) {
  const nodes = (g.nodes || []).slice(0, 40);
  const edges = (g.edges || []).filter(([a, b]) => nodes.includes(a) && nodes.includes(b) && a !== b);
  const layer = Object.fromEntries(nodes.map((n) => [n, 0]));
  for (let it = 0; it < nodes.length; it++) for (const [a, b] of edges) if (layer[b] < layer[a] + 1 && layer[a] + 1 < nodes.length) layer[b] = layer[a] + 1;
  const layers = [];
  for (const n of nodes) (layers[layer[n]] ||= []).push(n);
  // order each layer by the mean position of its parents
  for (let li = 1; li < layers.length; li++) {
    const prev = layers[li - 1] || [];
    const pos = (n) => { const ps = edges.filter(([, b]) => b === n).map(([a]) => prev.indexOf(a)).filter((i) => i >= 0); return ps.length ? ps.reduce((x, y) => x + y, 0) / ps.length : 0; };
    layers[li] = (layers[li] || []).sort((a, b) => pos(a) - pos(b));
  }
  const right = g.dir === 'right';
  const bw = 150, bh = 48, gx = 40, gy = 56;
  const widest = Math.max(1, ...layers.map((l) => (l || []).length));
  const span = widest * bw + (widest - 1) * gx;
  const at = {};
  layers.forEach((l, li) => (l || []).forEach((n, i) => {
    const w = l.length * bw + (l.length - 1) * gx;
    const along = 20 + li * (bh + gy), across = 20 + (span - w) / 2 + i * (bw + gx);
    at[n] = right ? { x: 20 + li * (bw + gx + 30), y: 20 + (span - w) / 2 * (bh / bw) + i * (bh + 24) } : { x: across, y: along };
  }));
  const W = Math.max(...Object.values(at).map((p) => p.x + bw), 200) + 20, H = Math.max(...Object.values(at).map((p) => p.y + bh), 100) + 20;
  const font = 'font-family="system-ui, sans-serif"';
  const wrap = (s) => { const words = String(s).split(/\s+/); const lines = ['']; for (const w of words) { if ((lines[lines.length - 1] + w).length > 18 && lines[lines.length - 1]) lines.push(w); else lines[lines.length - 1] = `${lines[lines.length - 1]} ${w}`.trim(); } return lines.slice(0, 2); };
  const arrows = edges.map(([a, b]) => {
    const p = at[a], q = at[b];
    const [x1, y1, x2, y2] = right ? [p.x + bw, p.y + bh / 2, q.x, q.y + bh / 2] : [p.x + bw / 2, p.y + bh, q.x + bw / 2, q.y];
    const d = right ? `M${x1} ${y1}C${x1 + 30} ${y1} ${x2 - 30} ${y2} ${x2 - 4} ${y2}` : `M${x1} ${y1}C${x1} ${y1 + 28} ${x2} ${y2 - 28} ${x2} ${y2 - 4}`;
    return `<path d="${d}" fill="none" stroke="#6b7280" stroke-width="1.5" marker-end="url(#ar)"/>`;
  }).join('');
  const boxes = nodes.map((n) => {
    const p = at[n];
    const lines = wrap(n);
    const ty = p.y + bh / 2 + (lines.length === 1 ? 5 : -3);
    return `<rect x="${p.x}" y="${p.y}" width="${bw}" height="${bh}" rx="10" fill="#f5f2ec" stroke="#3b4a63" stroke-width="1.5"/>${lines.map((l, i) => `<text x="${p.x + bw / 2}" y="${ty + i * 16}" text-anchor="middle" font-size="13" fill="#1f2937" ${font}>${escX(l)}</text>`).join('')}`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(W)} ${Math.round(H)}"><defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#6b7280"/></marker></defs><rect width="${Math.round(W)}" height="${Math.round(H)}" fill="#fff"/>${arrows}${boxes}</svg>`;
}
