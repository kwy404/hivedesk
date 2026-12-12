// A small layout model for the phone screens, used by screens.test.js. happy-dom resolves the CSS cascade
// (media queries, custom properties, inheritance) but does not lay boxes out, so this file estimates the
// narrowest width each element can take (its min-content width) from the computed styles: fixed widths
// and min-widths, rows that cannot wrap, text that cannot break, SVGs and images without a size, and
// boxes that clip or scroll their own overflow (they never push the page wider). An element whose
// narrowest width is larger than the viewport is what makes a phone scroll sideways.
//
// It also resolves the paint of every icon (stroke and fill, currentColor, the SVG default black fill)
// and its contrast with the background under it.

const BOX = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'];
const CLIPS = new Set(['hidden', 'auto', 'scroll', 'clip']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK', 'OPTION']);

const px = (v) => {
  const m = /^(-?\d*\.?\d+)px$/.exec(String(v || '').trim());
  return m ? Number(m[1]) : null;
};

/** Average glyph width for a font size (sans text about 0.55 em, monospace 0.6 em). */
const glyph = (cs) => (px(cs.fontSize) || 16) * (/mono|consol|menlo|courier/i.test(cs.fontFamily || '') ? 0.6 : 0.55);

function textMin(text, cs) {
  const ws = cs.whiteSpace || 'normal';
  const g = glyph(cs);
  const breaksAnywhere = /anywhere|break-word/.test(cs.overflowWrap || '') || /break-word/.test(cs.wordWrap || '') || /break-all/.test(cs.wordBreak || '');
  if (ws === 'nowrap' || ws === 'pre') {
    return Math.max(0, ...String(text).split('\n').map((l) => l.length * g));
  }
  if (breaksAnywhere) return String(text).trim() ? g : 0;
  return Math.max(0, ...String(text).split(/\s+/).map((w) => w.length * g));
}

function intrinsic(el, cs) {
  const tag = el.tagName;
  const w = px(cs.width);
  if (tag === 'svg' || tag === 'SVG') {
    // An SVG with no width attribute and no CSS width is 300 px wide (the replaced element default); a width in %
    // follows its parent.
    if (w != null) return w;
    if (/%/.test(cs.width || '')) return 0;
    const a = px(`${el.getAttribute('width')}px`);
    return a != null ? a : 300;
  }
  if (tag === 'IMG' || tag === 'VIDEO' || tag === 'CANVAS') {
    if (/%/.test(cs.maxWidth || '') || /%/.test(cs.width || '')) return 0;
    if (w != null) return w;
    return Number(el.getAttribute('width')) || 0;
  }
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (/%/.test(cs.width || '') || /%/.test(cs.maxWidth || '') || cs.width === 'auto' && cs.display === 'block') return 0;
    if (w != null) return w;
    if (tag === 'SELECT') return Math.max(0, ...[...el.options].map((o) => o.textContent.length * glyph(cs))) + 32;
    return 0; // stretched by its parent in every phone layout here
  }
  return null;
}

/** True when an ancestor of `el` (below body) clips its overflow. */
function clippedAbove(el, win) {
  for (let n = el; n && n.nodeType === 1 && n.tagName !== 'BODY' && n.tagName !== 'HTML'; n = n.parentElement) {
    const c = win.getComputedStyle(n);
    if (CLIPS.has(c.overflowX || c.overflow)) return true;
  }
  return false;
}

/**
 * The narrowest width the element can take, in CSS px. Absolutely positioned and fixed descendants do not
 * count for their parent; they are collected in `floats` and measured against the viewport on their own.
 */
export function minWidth(el, win, floats = []) {
  if (SKIP_TAGS.has(el.tagName) || el.hidden) return 0;
  const cs = win.getComputedStyle(el);
  if (cs.display === 'none') return 0;
  const own = intrinsic(el, cs);
  const pad = BOX.reduce((s, k) => s + (px(cs[k]) || 0), 0);
  const fixedW = px(cs.width);
  const minW = px(cs.minWidth) || 0;
  if (own != null) return Math.max(own, minW);

  const kids = [];
  let words = 0;
  for (const n of el.childNodes) {
    if (n.nodeType === 3) { words = Math.max(words, textMin(n.textContent, cs)); continue; }
    if (n.nodeType !== 1) continue;
    const kcs = win.getComputedStyle(n);
    if (kcs.display === 'none' || n.hidden) continue;
    if (kcs.position === 'fixed') { floats.push(n); continue; }
    // An absolute box inside a box that clips its overflow is cut by it: it never makes the page wider.
    if (kcs.position === 'absolute') { if (!CLIPS.has(cs.overflowX || cs.overflow) && !clippedAbove(el, win)) floats.push(n); continue; }
    kids.push({ w: minWidth(n, win, floats), cs: kcs, el: n });
  }

  const gap = px(cs.columnGap) ?? px(String(cs.gap || '').split(' ').pop()) ?? 0;
  let content;
  const flexRow = /flex/.test(cs.display) && !/column/.test(cs.flexDirection || '');
  if (flexRow && cs.flexWrap !== 'wrap' && cs.flexWrap !== 'wrap-reverse') {
    // Text directly inside a flex container becomes an anonymous item.
    content = kids.reduce((s, k) => s + k.w, 0) + gap * Math.max(0, kids.length - 1) + words;
  } else if (/grid/.test(cs.display) && cs.gridTemplateColumns && cs.gridTemplateColumns !== 'none') {
    const tracks = String(cs.gridTemplateColumns).match(/minmax\([^)]*\)|repeat\([^)]*\)|fit-content\([^)]*\)|\S+/g) || [];
    const fixed = tracks.reduce((s, tk) => s + (px(tk) || 0), 0);
    // Auto placed children fill the columns in order; a column sized by its content (auto, min-content, fr,
    // fit-content, minmax(auto, ...)) is as wide as its widest child, so the columns add up. Spanning children
    // and repeat() grids fall back to the widest child.
    let cols = 0;
    // A child placed in one column by number (grid-column: 3) goes there; the others fill the columns in order.
    const colOf = (k) => { const m = /^(\d+)(?:\s*\/\s*(?:auto|span 1))?$/.exec(String(k.cs.gridColumn || '').trim()); return m ? Number(m[1]) - 1 : null; };
    if (tracks.length > 1 && !tracks.some((tk) => /^repeat/.test(tk)) && kids.every((k) => !k.cs.gridColumn || /^auto/.test(k.cs.gridColumn) || colOf(k) != null)) {
      const widths = tracks.map(() => 0);
      let next = 0;
      kids.forEach((k) => { const n = colOf(k); const c = (n != null ? n : next++) % tracks.length; widths[c] = Math.max(widths[c], k.w); });
      cols = tracks.reduce((s, tk, c) => {
        if (px(tk) != null) return s + px(tk);
        const mm = /^minmax\(\s*([^,]+),/.exec(tk);
        if (mm) return s + (px(mm[1]) ?? (/auto|content/.test(mm[1]) ? widths[c] : 0));
        return s + widths[c];
      }, 0) + gap * (tracks.length - 1);
    }
    content = Math.max(fixed + gap * Math.max(0, tracks.length - 1), cols, ...kids.map((k) => k.w), words);
  } else if ((cs.whiteSpace === 'nowrap' || cs.whiteSpace === 'pre') && !/flex|grid/.test(cs.display)) {
    // Inline content on one line: the pieces add up.
    content = kids.filter((k) => /inline/.test(k.cs.display)).reduce((s, k) => s + k.w, 0) + words;
    content = Math.max(content, ...kids.filter((k) => !/inline/.test(k.cs.display)).map((k) => k.w));
  } else {
    content = Math.max(0, words, ...kids.map((k) => k.w));
  }

  // A box that clips or scrolls its overflow never grows from its content.
  const ox = cs.overflowX || cs.overflow;
  const clipped = CLIPS.has(ox);
  const sized = fixedW != null ? fixedW + (cs.boxSizing === 'border-box' ? 0 : pad) : 0;
  return Math.max(sized, minW, clipped ? 0 : content + pad);
}

const label = (el) => {
  const cls = typeof el.className === 'string' ? el.className : el.getAttribute?.('class') || '';
  return `${el.tagName.toLowerCase()}${cls ? `.${cls.trim().split(/\s+/).join('.')}` : ''}`;
};
const pathOf = (el) => {
  const out = [];
  for (let n = el; n && n.nodeType === 1 && out.length < 5; n = n.parentElement) out.unshift(label(n));
  return out.join(' > ');
};

/**
 * Elements narrower than they need to be: returns the deepest elements whose min-content width is larger
 * than the viewport (the cause, not every ancestor), as [{ path, width }].
 */
export function overflowing(doc, win, vw) {
  const floats = [];
  const roots = [doc.body];
  const bad = [];
  const seen = new Set();
  const visit = (el) => {
    const w = minWidth(el, win, []);
    if (w <= vw + 0.5) return false;
    let deeper = false;
    for (const k of el.children) {
      const kcs = win.getComputedStyle(k);
      if (kcs.position === 'fixed' || kcs.position === 'absolute') continue;
      if (visit(k)) deeper = true;
    }
    if (!deeper && !seen.has(el)) { seen.add(el); bad.push({ path: pathOf(el), width: Math.round(w) }); }
    return true;
  };
  for (const r of roots) { minWidth(r, win, floats); visit(r); }
  // Fixed and absolute boxes (sheets, menus, toasts, the side list): each must fit the viewport by itself.
  for (let i = 0; i < floats.length; i++) {
    const f = floats[i];
    const more = [];
    minWidth(f, win, more);
    floats.push(...more.filter((m) => !floats.includes(m)));
    visit(f);
  }
  return bad;
}

// ---------------------------------------------------------------- colors

const NAMED = { black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0] };

/** [r, g, b, a] of a CSS color string, or null when it cannot be read. */
export function parseColor(v) {
  const s = String(v || '').trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const parts = m[1].replace(/\//g, ' ').replace(/,/g, ' ').split(/\s+/).filter(Boolean);
    const num = (p, max) => (p.endsWith('%') ? (parseFloat(p) / 100) * max : parseFloat(p));
    const a = parts[3] != null ? num(parts[3], 1) : 1;
    return [num(parts[0], 255), num(parts[1], 255), num(parts[2], 255), a];
  }
  return null;
}

const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);

/** The solid color behind an element: the first ancestor background that is not transparent. */
export function backgroundOf(el, win, page) {
  const layers = [];
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const c = parseColor(win.getComputedStyle(n).backgroundColor);
    if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
  }
  let bg = page;
  for (const c of layers.reverse()) bg = over(c, bg);
  return bg;
}

/**
 * The paint of every icon: [{ path, paint, color, contrast, problem }]. Problem is set when the icon would
 * draw black by default (no stroke and no fill rule), when its color cannot be read, or when its contrast
 * with the background under it is below `minContrast`.
 */
export function iconPaints(doc, win, page, minContrast = 3) {
  const out = [];
  for (const svg of doc.querySelectorAll('svg')) {
    if (svg.closest('[hidden]')) continue;
    if (svg.querySelector('linearGradient, radialGradient')) continue; // artwork with its own paint (the orb)
    const cs = win.getComputedStyle(svg);
    if (cs.display === 'none') continue;
    const stroke = svg.getAttribute('stroke') || cs.stroke || '';
    const fill = cs.fill || svg.getAttribute('fill') || '';
    const color = parseColor(cs.color);
    let paint;
    if (stroke && stroke !== 'none') paint = stroke === 'currentColor' || stroke === 'currentcolor' ? color : parseColor(stroke);
    else if (fill && fill !== 'none') paint = fill === 'currentColor' || fill === 'currentcolor' ? color : parseColor(fill);
    else paint = NAMED.black; // no stroke, no fill rule: SVG paints shapes black
    const filledBlack = !(fill && fill !== '') && (!stroke || stroke === 'none');
    let problem = null;
    if (filledBlack) problem = 'no stroke and no fill: draws black';
    else if (!paint) problem = `color not readable (${stroke || fill} / ${cs.color})`;
    const bg = backgroundOf(svg, win, page);
    const c = paint ? contrast(over(paint, bg), bg) : 0;
    if (!problem && c < minContrast) problem = `contrast ${c.toFixed(2)} under ${minContrast}`;
    out.push({ path: pathOf(svg), paint, contrast: c, problem });
  }
  return out;
}
