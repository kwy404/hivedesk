// A small SVG optimizer in plain JavaScript (the window loads it at /api/svg/lib/optimize.js): style attributes to
// presentation attributes, default values dropped, numbers and path data rounded and shortened, colors shortened,
// empty groups and unused ids and definitions removed. Works on the tree of sanitize.js.
import { parseXml, cleanTree, fixRoot, writeXml } from './sanitize.js';
import { parsePath, serializePath } from './path.js';

const DEFAULTS = {
  'fill-opacity': '1', 'stroke-opacity': '1', opacity: '1', 'stroke-width': '1', 'fill-rule': 'nonzero', 'clip-rule': 'nonzero', 'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'stroke-dashoffset': '0', display: 'inline', visibility: 'visible', 'stop-opacity': '1', 'font-style': 'normal'
};
const ZERO_DEFAULT = { rect: ['x', 'y', 'rx', 'ry'], circle: ['cx', 'cy'], ellipse: ['cx', 'cy'], line: ['x1', 'y1', 'x2', 'y2'], use: ['x', 'y'], image: ['x', 'y'] };
const NUMERIC = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'offset', 'stop-opacity', 'font-size', 'stroke-miterlimit', 'stroke-dashoffset', 'stdDeviation']);
const PRESENTATION = new Set(['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor',
  'stop-color', 'stop-opacity', 'clip-rule', 'paint-order', 'letter-spacing', 'dominant-baseline']);

const round = (v, prec) => { const k = 10 ** prec; const r = Math.round(Number(v) * k) / k; return String(Object.is(r, -0) ? 0 : r); };
const roundList = (s, prec) => String(s).replace(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g, (m) => round(m, prec));

/** #aabbcc to #abc, rgb() to hex, lower case. */
export function shortColor(v) {
  let s = String(v).trim().toLowerCase();
  const m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(s);
  if (m) s = `#${[m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0')).join('')}`;
  const h = /^#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3$/.exec(s);
  if (h) s = `#${h[1]}${h[2]}${h[3]}`;
  return s;
}

/**
 * Optimizes SVG text.
 * @param {string} text
 * @param {{ precision?: number, keepIds?: boolean, keepTitle?: boolean }} [o]
 * @returns {{ svg: string, before: number, after: number }}
 */
export function optimizeSvg(text, o = {}) {
  const prec = o.precision ?? 2;
  const tree = parseXml(text);
  tree.tag = tree.tag.replace(/^svg:/, '');
  cleanTree(tree);
  fixRoot(tree);
  const all = JSON.stringify(tree);
  // ids referenced anywhere (url(#id), href="#id", begin="id.end")
  const used = new Set([...all.matchAll(/url\(\s*['"]?#([\w:.-]+)/g), ...all.matchAll(/"(?:xlink:)?href":"#([\w:.-]+)"/g), ...all.matchAll(/"begin":"([\w-]+)\./g)].map((m) => m[1]));
  const walk = (n, parent) => {
    const a = n.attrs;
    if (a.style) {
      const rest = [];
      for (const decl of a.style.split(';')) {
        const [k, ...v] = decl.split(':');
        const key = (k || '').trim(), val = v.join(':').trim();
        if (!key || !val) continue;
        if (PRESENTATION.has(key) && !/!important/.test(val) && a[key] == null) a[key] = val; else rest.push(`${key}:${val}`);
      }
      if (rest.length) a.style = rest.join(';'); else delete a.style;
    }
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (DEFAULTS[k] === String(v).trim() && !(k === 'stroke-width' && parent)) { delete a[k]; continue; }
      if (ZERO_DEFAULT[n.tag]?.includes(k) && Number(v) === 0 && /^\s*-?0*\.?0*\s*$/.test(v)) { delete a[k]; continue; }
      if (k === 'id' && !o.keepIds && !used.has(v) && !/^(layer|artboard)/i.test(v) && a['data-layer'] == null) { delete a[k]; continue; }
      if (k === 'd') { a.d = serializePath(parsePath(v), prec); continue; }
      if (k === 'points' || k === 'viewBox' || k === 'stroke-dasharray' || k === 'transform' || k === 'gradientTransform' || k === 'patternTransform') { a[k] = roundList(v, k === 'transform' || /Transform$/.test(k) ? Math.max(prec, 3) : prec).replace(/\s+/g, ' ').trim(); continue; }
      if (NUMERIC.has(k) && /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i.test(v)) { a[k] = round(v, k === 'offset' || /opacity/.test(k) ? 3 : prec); continue; }
      if ((k === 'fill' || k === 'stroke' || k === 'stop-color' || k === 'color' || k === 'flood-color') && /^(#|rgb\()/i.test(v)) a[k] = shortColor(v);
    }
    if (n.tag === 'svg') { delete a.version; if (!/xlink:href/.test(all)) delete a['xmlns:xlink']; }
    const kids = [];
    for (const c of n.children) {
      if (c.text != null) { if (n.tag === 'text' || n.tag === 'tspan' || n.tag === 'textPath' || n.tag === 'style' || n.tag === 'title' || n.tag === 'desc') kids.push(c); continue; }
      if (c.tag === 'title' && !o.keepTitle && n.tag !== 'svg') continue;
      if (c.tag === 'desc' && !o.keepTitle) continue;
      walk(c, n);
      // a group with nothing left, or with no attributes at all, gives way to its children
      if (c.tag === 'g' && !c.children.length) continue;
      if (c.tag === 'g' && !Object.keys(c.attrs).length) { kids.push(...c.children); continue; }
      if (c.tag === 'defs' && !c.children.length) continue;
      if (['path', 'polyline', 'polygon'].includes(c.tag) && !(c.attrs.d || c.attrs.points)) continue;
      kids.push(c);
    }
    n.children = kids;
  };
  walk(tree, null);
  // definitions nobody uses
  for (const d of tree.children.filter((c) => c.tag === 'defs')) d.children = d.children.filter((c) => c.tag === 'style' || (c.attrs.id && used.has(c.attrs.id)));
  tree.children = tree.children.filter((c) => !(c.tag === 'defs' && !c.children.length));
  const svg = writeXml(tree);
  return { svg, before: String(text).length, after: svg.length };
}
