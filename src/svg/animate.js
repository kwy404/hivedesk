// Moving SVG (the window loads it at /api/svg/lib/animate.js): ready made motions written as CSS keyframes or as
// SMIL elements inside the file (both play in browsers with no script), and the same drawing and motion as Lottie
// JSON for apps and sites that play Lottie.
import { parseXml, cleanTree, fixRoot, writeXml } from './sanitize.js';
import { parsePath, toCubics, shapeToPath, parseTransform, multiply, IDENTITY, pathBBox, transformPath } from './path.js';

export const MOTIONS = ['spin', 'pulse', 'bounce', 'float', 'wiggle', 'fade', 'blink', 'pop', 'draw'];

const KEYFRAMES = {
  spin: 'from{transform:rotate(0deg)}to{transform:rotate(360deg)}',
  pulse: '0%,100%{transform:scale(1)}50%{transform:scale(1.12)}',
  bounce: '0%,100%{transform:translateY(0);animation-timing-function:cubic-bezier(.3,0,.7,1)}50%{transform:translateY(-14%);animation-timing-function:cubic-bezier(.3,0,.7,1)}',
  float: '0%,100%{transform:translateY(0)}50%{transform:translateY(-6%)}',
  wiggle: '0%,100%{transform:rotate(0deg)}25%{transform:rotate(-8deg)}75%{transform:rotate(8deg)}',
  fade: '0%,100%{opacity:1}50%{opacity:.25}',
  blink: '0%,45%,55%,100%{opacity:1}50%{opacity:0}',
  pop: '0%{transform:scale(0);opacity:0}60%{transform:scale(1.1);opacity:1}100%{transform:scale(1)}',
  draw: 'from{stroke-dashoffset:var(--len)}to{stroke-dashoffset:0}'
};
const DRAWABLE = new Set(['path', 'line', 'polyline', 'polygon', 'circle', 'ellipse', 'rect']);

function load(text) {
  const tree = parseXml(text);
  tree.tag = tree.tag.replace(/^svg:/, '');
  cleanTree(tree);
  fixRoot(tree);
  // earlier motions made here are replaced, not stacked
  const strip = (n) => { n.children = n.children.filter((c) => !(c.attrs && (c.attrs['data-motion'] != null))); for (const c of n.children) if (c.tag) strip(c); };
  strip(tree);
  return tree;
}
const findId = (n, id) => { if (n.attrs?.id === id) return n; for (const c of n.children || []) { if (!c.tag) continue; const r = findId(c, id); if (r) return r; } return null; };

/** Length of a shape's outline (for the drawing motion). */
function outlineLength(n) {
  const d = shapeToPath(n.tag, n.attrs);
  if (!d) return 0;
  let len = 0;
  const pts = (/* flatten */ (cmds) => { const out = []; let x = 0, y = 0; for (const s of toCubics(cmds)) { if (s.c === 'M') { [x, y] = s.p; out.push(null, [x, y]); } else if (s.c === 'L') { out.push(s.p.slice(0, 2)); [x, y] = s.p; } else if (s.c === 'C') { for (let k = 1; k <= 8; k++) { const t = k / 8, u = 1 - t; out.push([u ** 3 * x + 3 * u * u * t * s.p[0] + 3 * u * t * t * s.p[2] + t ** 3 * s.p[4], u ** 3 * y + 3 * u * u * t * s.p[1] + 3 * u * t * t * s.p[3] + t ** 3 * s.p[5]]); } x = s.p[4]; y = s.p[5]; } } return out; })(parsePath(d));
  for (let i = 1; i < pts.length; i++) if (pts[i] && pts[i - 1]) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return Math.ceil(len) + 1;
}

/**
 * Adds a motion.
 * @param {string} text SVG
 * @param {{ motion: string, target?: string, seconds?: number, loop?: boolean, mode?: 'css'|'smil', delay?: number }} o target: an element id (else the whole drawing)
 * @returns {string} SVG text
 */
export function animateSvg(text, o = {}) {
  const motion = MOTIONS.includes(o.motion) ? o.motion : 'pulse';
  const secs = Math.max(0.2, Math.min(60, Number(o.seconds) || (motion === 'spin' ? 2 : 1.6)));
  const loop = o.loop !== false && motion !== 'pop';
  const tree = load(text);
  let target = o.target ? findId(tree, o.target) : null;
  if (!target) {
    // the whole drawing: its children moved into one group
    const kids = tree.children.filter((c) => !c.tag || !['defs', 'style', 'title', 'desc'].includes(c.tag));
    const keep = tree.children.filter((c) => c.tag && ['defs', 'style', 'title', 'desc'].includes(c.tag));
    target = { tag: 'g', attrs: { id: 'motion-all' }, children: kids };
    tree.children = [...keep, target];
  }
  const tid = target.attrs.id || (target.attrs.id = `m${Math.random().toString(36).slice(2, 8)}`);
  if (o.mode === 'smil') {
    const vb = tree.attrs.viewBox.split(/[\s,]+/).map(Number);
    const box = (() => { const d = []; const walk = (n, m) => { const mm = n.attrs?.transform ? multiply(m, parseTransform(n.attrs.transform)) : m; const p = n.tag && shapeToPath(n.tag, n.attrs || {}); if (p) d.push(transformPath(parsePath(p), mm)); for (const c of n.children || []) if (c.tag) walk(c, mm); }; walk(target, IDENTITY); return pathBBox(d.flat()); })() || { x: vb[0], y: vb[1], w: vb[2], h: vb[3] };
    const cx = Math.round((box.x + box.w / 2) * 100) / 100, cy = Math.round((box.y + box.h / 2) * 100) / 100;
    const rep = loop ? 'indefinite' : '1';
    const base = { 'data-motion': '1', dur: `${secs}s`, repeatCount: rep, begin: `${o.delay || 0}s`, fill: 'freeze' };
    const kids = [];
    const at = (k, tagName = 'animateTransform') => ({ tag: tagName, attrs: { ...base, ...k }, children: [] });
    const vbh = vb[3];
    if (motion === 'spin') kids.push(at({ attributeName: 'transform', type: 'rotate', from: `0 ${cx} ${cy}`, to: `360 ${cx} ${cy}` }));
    else if (motion === 'wiggle') kids.push(at({ attributeName: 'transform', type: 'rotate', values: `0 ${cx} ${cy};-8 ${cx} ${cy};8 ${cx} ${cy};0 ${cx} ${cy}`, keyTimes: '0;.25;.75;1' }));
    else if (motion === 'bounce' || motion === 'float') { const dy = Math.round(vbh * (motion === 'bounce' ? 0.14 : 0.06) * 100) / 100; kids.push(at({ attributeName: 'transform', type: 'translate', values: `0 0;0 ${-dy};0 0`, keyTimes: '0;.5;1', calcMode: 'spline', keySplines: '.3 0 .7 1;.3 0 .7 1' })); }
    else if (motion === 'pulse' || motion === 'pop') {
      const vals = motion === 'pulse' ? [1, 1.12, 1] : [0, 1.1, 1];
      // scale around the center: translate to the center, scale, translate back (additive transforms)
      kids.push(at({ attributeName: 'transform', type: 'translate', values: vals.map((s) => `${Math.round(cx * (1 - s) * 100) / 100} ${Math.round(cy * (1 - s) * 100) / 100}`).join(';'), keyTimes: motion === 'pulse' ? '0;.5;1' : '0;.6;1' }));
      kids.push(at({ attributeName: 'transform', type: 'scale', values: vals.join(';'), keyTimes: motion === 'pulse' ? '0;.5;1' : '0;.6;1', additive: 'sum' }));
    } else if (motion === 'fade' || motion === 'blink') kids.push(at({ attributeName: 'opacity', values: motion === 'fade' ? '1;.25;1' : '1;1;0;1;1', keyTimes: motion === 'fade' ? '0;.5;1' : '0;.45;.5;.55;1' }, 'animate'));
    else if (motion === 'draw') {
      const each = (n) => { if (DRAWABLE.has(n.tag)) { const L = outlineLength(n); n.attrs['stroke-dasharray'] = String(L); n.attrs['stroke-dashoffset'] = '0'; n.children.push({ tag: 'animate', attrs: { ...base, attributeName: 'stroke-dashoffset', from: String(L), to: '0' }, children: [] }); } for (const c of n.children) if (c.tag && c.tag !== 'animate') each(c); };
      each(target);
    }
    target.children.push(...kids);
    return writeXml(tree);
  }
  // CSS: one style element, the motion on the target, scaled and turned around its own center
  const sel = `#${tid}`;
  let css = `@keyframes hd-${motion}{${KEYFRAMES[motion]}}`;
  const anim = `hd-${motion} ${secs}s ${motion === 'spin' ? 'linear' : 'ease-in-out'} ${o.delay || 0}s ${loop ? 'infinite' : '1'} both`;
  if (motion === 'draw') {
    const each = (n) => { if (DRAWABLE.has(n.tag)) { const L = outlineLength(n); n.attrs.style = `${n.attrs.style ? `${n.attrs.style};` : ''}--len:${L};stroke-dasharray:${L}`; } for (const c of n.children) if (c.tag) each(c); };
    each(target);
    css += `${sel},${sel} *{animation:${anim}}`;
  } else css += `${sel}{transform-box:fill-box;transform-origin:center;animation:${anim}}`;
  css += `@media (prefers-reduced-motion:reduce){${sel},${sel} *{animation:none}}`;
  tree.children.unshift({ tag: 'style', attrs: { 'data-motion': '1' }, children: [{ text: css }] });
  return writeXml(tree);
}

/* ---------- Lottie ---------- */
const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', none: null, transparent: null };
/** A CSS color as Lottie [r, g, b, 1] (0..1), null for none. */
export function lottieColor(v, gradients = {}) {
  let s = String(v ?? '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return null;
  const ref = /^url\(\s*#([\w:.-]+)\s*\)/.exec(s);
  if (ref) s = gradients[ref[1]] || '#888888';
  if (s === 'currentcolor') s = '#000000';
  if (NAMED[s] !== undefined) s = NAMED[s];
  if (!s) return null;
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) s = `#${m[1].split('').map((c) => c + c).join('')}`;
  m = /^#([0-9a-f]{6})/.exec(s);
  if (m) return [0, 2, 4].map((i) => Math.round((parseInt(m[1].slice(i, i + 2), 16) / 255) * 1000) / 1000).concat(1);
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
  if (m) return [m[1], m[2], m[3]].map((x) => Math.round((Number(x) / 255) * 1000) / 1000).concat(1);
  return [0, 0, 0, 1];
}

/** Lottie shape vertices of path commands (only M, L, C, Z): one shape per subpath. */
export function lottieShapes(cmds) {
  const out = [];
  let cur = null;
  const close = (c) => { if (c && c.v.length > 1) out.push(c); };
  for (const s of toCubics(cmds)) {
    if (s.c === 'M') { close(cur); cur = { v: [[s.p[0], s.p[1]]], i: [[0, 0]], o: [[0, 0]], c: false }; continue; }
    if (!cur) continue;
    const last = cur.v.length - 1;
    if (s.c === 'L') { cur.v.push([s.p[0], s.p[1]]); cur.i.push([0, 0]); cur.o.push([0, 0]); } else if (s.c === 'C') {
      const [x1, y1, x2, y2, x, y] = s.p;
      cur.o[last] = [x1 - cur.v[last][0], y1 - cur.v[last][1]];
      cur.v.push([x, y]); cur.i.push([x2 - x, y2 - y]); cur.o.push([0, 0]);
    } else if (s.c === 'Z') {
      // a last point on the first one becomes the first point's in-tangent
      const f = cur.v[0], l = cur.v[cur.v.length - 1];
      if (cur.v.length > 1 && Math.abs(f[0] - l[0]) < 1e-6 && Math.abs(f[1] - l[1]) < 1e-6) { cur.i[0] = cur.i.pop(); cur.v.pop(); cur.o.pop(); }
      cur.c = true; close(cur); cur = null;
    }
  }
  close(cur);
  const r = (a) => a.map((p) => p.map((x) => Math.round(x * 1000) / 1000));
  return out.map((c) => ({ v: r(c.v), i: r(c.i), o: r(c.o), c: c.c }));
}

const kf = (frames, values, ease = true) => ({ a: 1, k: frames.map((t, i) => ({ t, s: Array.isArray(values[i]) ? values[i] : [values[i]], ...(i < frames.length - 1 ? { i: { x: [ease ? 0.4 : 1], y: [ease ? 1 : 1] }, o: { x: [ease ? 0.6 : 0], y: [ease ? 0 : 0] } } : {}) })) });

/**
 * The drawing (and a motion) as Lottie JSON.
 * @param {string} text SVG
 * @param {{ motion?: string, seconds?: number, fps?: number, name?: string }} o
 */
export function toLottie(text, o = {}) {
  const tree = load(text);
  const vb = tree.attrs.viewBox.split(/[\s,]+/).map(Number);
  const fps = Math.max(10, Math.min(60, o.fps || 30));
  const op = Math.round(Math.max(0.2, Math.min(60, o.seconds || 2)) * fps);
  // gradients become their first stop's color
  const grads = {};
  const findGrads = (n) => { if (/Gradient$/.test(n.tag) && n.attrs.id) { const stop = n.children.find((c) => c.tag === 'stop'); grads[n.attrs.id] = stop?.attrs['stop-color'] || /stop-color:\s*([^;]+)/.exec(stop?.attrs.style || '')?.[1] || '#888888'; } for (const c of n.children || []) if (c.tag) findGrads(c); };
  findGrads(tree);
  const items = [];
  const styleOf = (n) => { const st = {}; for (const decl of String(n.attrs.style || '').split(';')) { const [k, v] = decl.split(':'); if (k && v) st[k.trim()] = v.trim(); } return { ...n.attrs, ...st }; };
  const walk = (n, m, inh) => {
    if (['defs', 'clipPath', 'mask', 'pattern', 'symbol', 'marker', 'title', 'desc', 'style', 'linearGradient', 'radialGradient', 'filter'].includes(n.tag)) return;
    const a = styleOf(n);
    if (a.display === 'none' || a.visibility === 'hidden') return;
    const mm = a.transform ? multiply(m, parseTransform(a.transform)) : m;
    const st = { fill: a.fill ?? inh.fill, stroke: a.stroke ?? inh.stroke, sw: a['stroke-width'] ?? inh.sw, op: (inh.op ?? 1) * Number(a.opacity ?? 1), fo: Number(a['fill-opacity'] ?? inh.fo ?? 1), so: Number(a['stroke-opacity'] ?? inh.so ?? 1), rule: a['fill-rule'] ?? inh.rule };
    const d = shapeToPath(n.tag, n.attrs);
    if (d) {
      const shapes = lottieShapes(transformPath(parsePath(d), mm));
      if (shapes.length) {
        const fill = lottieColor(st.fill === undefined ? '#000' : st.fill, grads);
        const stroke = lottieColor(st.stroke, grads);
        const k = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1;
        const it = shapes.map((ks, i) => ({ ty: 'sh', nm: `p${i}`, ks: { a: 0, k: ks } }));
        if (fill && !['line', 'polyline'].includes(n.tag)) it.push({ ty: 'fl', nm: 'fill', c: { a: 0, k: fill }, o: { a: 0, k: Math.round(st.op * st.fo * 100) }, r: st.rule === 'evenodd' ? 2 : 1 });
        if (stroke) it.push({ ty: 'st', nm: 'stroke', c: { a: 0, k: stroke }, o: { a: 0, k: Math.round(st.op * st.so * 100) }, w: { a: 0, k: Math.round(Number(st.sw ?? 1) * k * 100) / 100 }, lc: a['stroke-linecap'] === 'round' ? 2 : a['stroke-linecap'] === 'square' ? 3 : 1, lj: a['stroke-linejoin'] === 'round' ? 2 : a['stroke-linejoin'] === 'bevel' ? 3 : 1 });
        if (o.motion === 'draw') it.push({ ty: 'tm', nm: 'draw', s: { a: 0, k: 0 }, e: kf([0, op], [0, 100], false), o: { a: 0, k: 0 }, m: 1 });
        it.push({ ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } });
        items.push({ ty: 'gr', nm: n.attrs.id || n.tag, it });
      }
    }
    for (const c of n.children) if (c.tag) walk(c, mm, st);
  };
  // the viewBox origin moves to 0 0
  walk(tree, [1, 0, 0, 1, -vb[0], -vb[1]], {});
  const cx = vb[2] / 2, cy = vb[3] / 2;
  const ks = { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [cx, cy, 0] }, a: { a: 0, k: [cx, cy, 0] }, s: { a: 0, k: [100, 100, 100] } };
  const mid = Math.round(op / 2);
  switch (o.motion) {
    case 'spin': ks.r = kf([0, op], [0, 360], false); break;
    case 'pulse': ks.s = kf([0, mid, op], [[100, 100, 100], [112, 112, 100], [100, 100, 100]]); break;
    case 'pop': ks.s = kf([0, Math.round(op * 0.6), op], [[0, 0, 100], [110, 110, 100], [100, 100, 100]]); break;
    case 'bounce': ks.p = kf([0, mid, op], [[cx, cy, 0], [cx, cy - vb[3] * 0.14, 0], [cx, cy, 0]]); break;
    case 'float': ks.p = kf([0, mid, op], [[cx, cy, 0], [cx, cy - vb[3] * 0.06, 0], [cx, cy, 0]]); break;
    case 'wiggle': ks.r = kf([0, Math.round(op / 4), Math.round((op * 3) / 4), op], [0, -8, 8, 0]); break;
    case 'fade': ks.o = kf([0, mid, op], [100, 25, 100]); break;
    case 'blink': ks.o = kf([0, Math.round(op * 0.45), mid, Math.round(op * 0.55), op], [100, 100, 0, 100, 100], false); break;
    default: break;
  }
  return {
    v: '5.7.4', fr: fps, ip: 0, op, w: Math.round(vb[2]), h: Math.round(vb[3]), nm: o.name || 'HiveDesk', ddd: 0, assets: [],
    layers: [{ ddd: 0, ind: 1, ty: 4, nm: 'drawing', sr: 1, ks, ao: 0, shapes: items.slice().reverse(), ip: 0, op, st: 0, bm: 0 }]
  };
}
