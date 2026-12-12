// SVG text made safe and well formed, import free (the window loads it at /api/svg/lib/sanitize.js): a small XML
// parser, a list of the elements and attributes SVG drawings use, everything else dropped (scripts, event
// attributes, foreignObject, links and references outside the file, CSS that loads things), a viewBox always
// there, and the tree written back. Used on every SVG a model writes and on every file opened.

const VOID_NS = 'http://www.w3.org/2000/svg';

/** A tiny XML parser: { tag, attrs, children: [node | { text }] } for the root element, or throws. */
export function parseXml(src) {
  const s = String(src || '');
  let i = 0;
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const decode = (t) => t.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return '\'';
    const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { const tx = s.slice(i); if (tx.trim()) stack[stack.length - 1].children.push({ text: decode(tx) }); break; }
    if (lt > i) { const tx = s.slice(i, lt); if (tx.trim() || stack.length > 1) stack[stack.length - 1].children.push({ text: decode(tx) }); }
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt); stack[stack.length - 1].children.push({ text: s.slice(lt + 9, e < 0 ? s.length : e) }); i = e < 0 ? s.length : e + 3; continue; }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') {
      // declarations and doctypes (an internal subset in brackets is skipped whole: no entities are read from it)
      let e = lt + 2, depth = 0;
      while (e < s.length && !(s[e] === '>' && depth === 0)) { if (s[e] === '[') depth++; else if (s[e] === ']') depth--; e++; }
      i = e + 1; continue;
    }
    if (s[lt + 1] === '/') {
      const e = s.indexOf('>', lt);
      const name = s.slice(lt + 2, e < 0 ? s.length : e).trim();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === name) { stack.length = k; break; }
      i = e < 0 ? s.length : e + 1; continue;
    }
    const m = /^<([A-Za-z_][\w:.-]*)/.exec(s.slice(lt, lt + 200));
    if (!m) { stack[stack.length - 1].children.push({ text: '<' }); i = lt + 1; continue; }
    const node = { tag: m[1], attrs: {}, children: [] };
    let j = lt + m[0].length;
    const attrRe = /\s*([A-Za-z_:][\w:.-]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>/=`]+)))?/y;
    for (;;) {
      attrRe.lastIndex = j;
      const a = attrRe.exec(s);
      if (!a || a[0] === '') break;
      if (a[2] === undefined && !/^\s/.test(a[0]) && j !== lt + m[0].length) break;
      node.attrs[a[1]] = decode(a[3] ?? a[4] ?? a[5] ?? '');
      j = attrRe.lastIndex;
    }
    while (j < s.length && /\s/.test(s[j])) j++;
    const self = s[j] === '/';
    const e = s.indexOf('>', j);
    i = e < 0 ? s.length : e + 1;
    stack[stack.length - 1].children.push(node);
    if (!self) stack.push(node);
  }
  const top = root.children.find((c) => c.tag);
  if (!top) throw Object.assign(new Error('no SVG element in this text'), { code: 'bad_svg' });
  return top;
}

// What drawings use. Anything else goes (with its children for unknown containers).
const ELEMENTS = new Set(['svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feComposite',
  'feFlood', 'feMerge', 'feMergeNode', 'feMorphology', 'feDropShadow', 'feTurbulence', 'feDisplacementMap', 'image', 'title', 'desc', 'style', 'marker',
  'animate', 'animateTransform', 'animateMotion', 'set', 'mpath', 'switch']);
const TEXTY = new Set(['text', 'tspan', 'textPath', 'title', 'desc', 'style']);
const ATTRS = new Set(['id', 'class', 'style', 'transform', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'points',
  'viewBox', 'preserveAspectRatio', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'clip-path', 'clip-rule', 'mask', 'filter',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'letter-spacing', 'word-spacing',
  'text-decoration', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform',
  'spreadMethod', 'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'filterUnits',
  'primitiveUnits', 'in', 'in2', 'result', 'stdDeviation', 'mode', 'values', 'type', 'operator', 'k1', 'k2', 'k3', 'k4', 'flood-color', 'flood-opacity',
  'radius', 'baseFrequency', 'numOctaves', 'seed', 'scale', 'xChannelSelector', 'yChannelSelector', 'href', 'xlink:href', 'markerWidth', 'markerHeight',
  'refX', 'refY', 'orient', 'markerUnits', 'marker-start', 'marker-mid', 'marker-end', 'paint-order', 'vector-effect', 'shape-rendering', 'mix-blend-mode',
  'isolation', 'attributeName', 'attributeType', 'from', 'to', 'by', 'dur', 'begin', 'end', 'repeatCount', 'repeatDur', 'keyTimes', 'keySplines',
  'calcMode', 'additive', 'accumulate', 'restart', 'path', 'keyPoints', 'xmlns', 'xmlns:xlink', 'version', 'data-name', 'data-layer', 'data-artboard',
  'data-locked', 'data-hidden', 'aria-label', 'role', 'focusable', 'xml:space', 'startOffset', 'method', 'spacing', 'pathLength']);
const URLISH = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

/** True for a reference that stays inside the file: #id, or a picture embedded as data. */
const safeRef = (v) => /^#[\w:.-]+$/.test(v) || /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(v);

function cleanCss(css, warn) {
  let out = String(css || '');
  if (/@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(out)) { warn('css_removed'); out = out.replace(/@import[^;]*;?|expression\s*\([^)]*\)|javascript:[^;"']*|behavior\s*:[^;]*|-moz-binding\s*:[^;]*/gi, ''); }
  out = out.replace(URLISH, (m, q, ref) => (safeRef(ref.trim()) ? m : (warn('external_ref'), 'none')));
  return out;
}

/**
 * Cleans a parsed tree in place: unknown elements and attributes go, event handlers and outside references go.
 * @returns {string[]} warnings (script, event, external_ref, foreign, css_removed, unknown)
 */
export function cleanTree(node, warnings = []) {
  const warn = (w) => { if (!warnings.includes(w)) warnings.push(w); };
  const walk = (n) => {
    for (const k of Object.keys(n.attrs)) {
      const v = n.attrs[k];
      const lk = k.toLowerCase();
      if (lk.startsWith('on')) { warn('event'); delete n.attrs[k]; continue; }
      if (!ATTRS.has(k) && !/^(aria-|data-)/.test(lk)) { delete n.attrs[k]; continue; }
      if ((lk === 'href' || lk === 'xlink:href') && !safeRef(String(v).trim())) { warn('external_ref'); delete n.attrs[k]; continue; }
      if (/javascript:|vbscript:|data:text\/html/i.test(v)) { warn('script'); delete n.attrs[k]; continue; }
      if (lk === 'style') n.attrs[k] = cleanCss(v, warn);
      else if (/url\(/i.test(v)) n.attrs[k] = v.replace(URLISH, (m, q, ref) => (safeRef(ref.trim()) ? m : (warn('external_ref'), 'none')));
    }
    // animation that targets an attribute event or a link is a way in: drop it
    if (['animate', 'set', 'animateTransform', 'animateMotion'].includes(n.tag)) {
      const target = String(n.attrs.attributeName || '').toLowerCase();
      if (/^on|href$/.test(target) || /javascript:/i.test(`${n.attrs.values || ''}${n.attrs.to || ''}${n.attrs.from || ''}`)) { warn('script'); n.drop = true; return; }
    }
    const kids = [];
    for (const c of n.children) {
      if (c.text != null) { if (TEXTY.has(n.tag)) kids.push(n.tag === 'style' ? { text: cleanCss(c.text, warn) } : c); continue; }
      const tag = c.tag.replace(/^svg:/, '');
      c.tag = tag;
      if (tag === 'script') { warn('script'); continue; }
      if (tag === 'foreignObject' || tag === 'iframe' || tag === 'embed' || tag === 'object') { warn('foreign'); continue; }
      if (tag === 'a') { warn('external_ref'); walk(c); kids.push(...c.children.filter((x) => !x.drop)); continue; }
      if (!ELEMENTS.has(tag)) { if (!/^(metadata|sodipodi:|inkscape:|rdf:|cc:|dc:)/.test(tag)) warn('unknown'); continue; }
      walk(c);
      if (!c.drop) kids.push(c);
    }
    n.children = kids;
  };
  walk(node);
  return warnings;
}

const NUMS = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const len = (v) => { const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(px)?\s*$/.exec(String(v ?? '')); return m ? Number(m[1]) : null; };

/**
 * Makes sure the root has a viewBox (from width and height, or the given content box) and the SVG namespace.
 * @param {{ x: number, y: number, w: number, h: number }|null} contentBox the drawing's extent when nothing says it
 */
export function fixRoot(svg, contentBox = null) {
  if (svg.tag !== 'svg') throw Object.assign(new Error('the root element is not <svg>'), { code: 'bad_svg' });
  svg.attrs.xmlns = VOID_NS;
  if (Object.values(svg.attrs).some((v) => /xlink:/.test(v)) || JSON.stringify(svg).includes('"xlink:href"')) svg.attrs['xmlns:xlink'] = 'http://www.w3.org/1999/xlink';
  const vb = (String(svg.attrs.viewBox || '').match(NUMS) || []).map(Number);
  if (vb.length !== 4 || vb[2] <= 0 || vb[3] <= 0) {
    const w = len(svg.attrs.width), h = len(svg.attrs.height);
    if (w > 0 && h > 0) svg.attrs.viewBox = `0 0 ${w} ${h}`;
    else if (contentBox && contentBox.w > 0 && contentBox.h > 0) {
      const pad = Math.max(contentBox.w, contentBox.h) * 0.02;
      svg.attrs.viewBox = [contentBox.x - pad, contentBox.y - pad, contentBox.w + 2 * pad, contentBox.h + 2 * pad].map((v) => Math.round(v * 100) / 100).join(' ');
    } else svg.attrs.viewBox = '0 0 24 24';
  }
  // percent or missing sizes make the drawing take any size; a plain viewBox sizes it where it is placed
  for (const k of ['width', 'height']) if (svg.attrs[k] != null && len(svg.attrs[k]) == null) delete svg.attrs[k];
  return svg;
}

const esc = (s, attr) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(attr ? /"/g : /$^/, '&quot;');

/** A tree written back as SVG text (pretty: one element per line, indented). */
export function writeXml(node, { pretty = false, indent = '' } = {}) {
  if (node.text != null) return esc(node.text);
  const attrs = Object.entries(node.attrs).filter(([, v]) => v != null && v !== '').map(([k, v]) => ` ${k}="${esc(v, true)}"`).join('');
  if (!node.children.length) return `${indent}<${node.tag}${attrs}/>`;
  const texty = node.children.some((c) => c.text != null);
  if (!pretty || texty) return `${indent}<${node.tag}${attrs}>${node.children.map((c) => (c.text != null ? (node.tag === 'style' ? String(c.text).replace(/<\//g, '<\\/') : esc(c.text)) : writeXml(c, { pretty: false }))).join('')}</${node.tag}>`;
  return `${indent}<${node.tag}${attrs}>\n${node.children.map((c) => writeXml(c, { pretty, indent: `${indent}  ` })).join('\n')}\n${indent}</${node.tag}>`;
}

/** The first <svg>...</svg> in a model's answer (code fences and words around it dropped). */
export function extractSvg(text) {
  const s = String(text || '');
  const a = s.search(/<svg[\s>]/i);
  if (a < 0) return null;
  const b = s.toLowerCase().lastIndexOf('</svg>');
  return b > a ? s.slice(a, b + 6) : `${s.slice(a)}</svg>`;
}

/**
 * Any SVG text to a safe, well formed SVG.
 * @param {string} text
 * @param {{ bbox?: (tree) => ({ x, y, w, h }|null), pretty?: boolean }} [o] bbox measures the drawing when the root has no size
 * @returns {{ svg: string, tree: object, warnings: string[], viewBox: number[] }}
 */
export function sanitizeSvg(text, o = {}) {
  const src = extractSvg(text);
  if (!src) throw Object.assign(new Error('no SVG in this text'), { code: 'bad_svg' });
  const tree = parseXml(src);
  tree.tag = tree.tag.replace(/^svg:/, '');
  const warnings = cleanTree(tree);
  fixRoot(tree, o.bbox ? (() => { try { return o.bbox(tree); } catch { return null; } })() : null);
  const viewBox = (tree.attrs.viewBox.match(NUMS) || []).map(Number);
  const svg = writeXml(tree, { pretty: !!o.pretty });
  return { svg, tree, warnings, viewBox };
}
