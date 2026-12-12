// The layers of a page, read from the real HTML the crew wrote: landmarks, sections, headings, media,
// controls and named blocks, each with a selector the canvas bridge can find in the rendered page
// ({ css, n }: the n-th match of css in document order). Pure, no imports, so the browser bridge and
// the tests agree with the engine on what a layer is.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'template', 'noscript']);
/** Elements that are always a layer. */
export const LAYER_TAGS = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'form', 'h1', 'h2', 'h3', 'img', 'picture', 'video', 'canvas', 'svg', 'button', 'ul', 'ol', 'table', 'figure', 'dialog', 'iframe', 'textarea', 'select']);
/** Section level layers: a new one draws a frame on the canvas. */
export const FRAME_TAGS = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'form']);
// Utility classes (Tailwind and friends) say nothing about what a block is, so they never name a layer.
const UTILITY = /^(?:[a-z0-9]+:)*-?(?:p[xytblr]?|m[xytblr]?|w|h|min-w|min-h|max-w|max-h|size|flex|grid|gap|gap-[xy]|text|bg|border|border-[xytblr]|rounded|shadow|ring|items|justify|content|self|place|space-[xy]|font|leading|tracking|col|cols|row|rows|inset|top|left|right|bottom|z|opacity|overflow|order|basis|grow|shrink|object|aspect|fill|stroke|from|via|to|transition|duration|ease|delay|animate|scale|rotate|translate-[xy]|skew-[xy]|origin|cursor|select|pointer-events|list|decoration|underline|uppercase|lowercase|capitalize|italic|truncate|whitespace|break|align|sr|outline|divide|backdrop|blur|drop-shadow|columns|float|clear|isolate|mix-blend|container|antialiased|static|relative|absolute|fixed|sticky|block|inline|inline-block|inline-flex|hidden|visible|invisible|table|contents|flow-root|line-clamp|tabular-nums|prose|sm|md|lg|xl|2xl|dark|group|peer)(?:-|$)/;

/** Classes that name a block (hero, card, pricing), at most two. */
export function semanticClasses(list) {
  const out = [];
  for (const c of list) {
    if (!c || UTILITY.test(c) || /[^\w-]/.test(c) || /^\d/.test(c)) continue;
    out.push(c);
    if (out.length === 2) break;
  }
  return out;
}

/** True for an element that is a layer: always for LAYER_TAGS, for a div or a link only with a name. */
export function isLayer(tag, attrs) {
  if (LAYER_TAGS.has(tag)) return true;
  if (tag !== 'div' && tag !== 'a' && tag !== 'li' && tag !== 'span') return false;
  if (attrs.id) return true;
  if (tag === 'div' && attrs.role) return true;
  return semanticClasses(splitClasses(attrs.class)).length > 0 && tag !== 'span';
}

export function splitClasses(cls) {
  return String(cls || '').split(/\s+/).filter(Boolean);
}

const IDENT = /^-?[A-Za-z_][\w-]*$/;

/** The css part of a layer's selector: #id, else tag.class.class, else the tag. */
export function cssFor(tag, attrs) {
  if (attrs.id) return IDENT.test(attrs.id) ? `#${attrs.id}` : `[id="${String(attrs.id).replace(/["\\]/g, '\\$&')}"]`;
  const cls = semanticClasses(splitClasses(attrs.class));
  return tag + cls.map((c) => `.${c}`).join('');
}

/** Whether an element with this tag and these attributes matches a css made by cssFor. */
function matchesCss(css, tag, attrs) {
  if (css.startsWith('#') || css.startsWith('[id=')) return cssFor(tag, attrs) === css;
  const [t, ...cls] = css.split('.');
  if (t !== tag) return false;
  const have = new Set(splitClasses(attrs.class));
  return cls.every((c) => have.has(c));
}

function parseAttrs(src) {
  const attrs = {};
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(src))) {
    const k = m[1].toLowerCase();
    if (!(k in attrs)) attrs[k] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function textOf(html) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

/** Small stable hash (FNV-1a) of a string, as 8 hex digits. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** A short name for a layer: its id, its first semantic class, the alt of a picture, or the tag. */
export function labelFor(tag, attrs, text = '') {
  if (attrs.id) return attrs.id;
  const cls = semanticClasses(splitClasses(attrs.class));
  if (cls.length) return cls[0];
  if (attrs['aria-label']) return String(attrs['aria-label']).slice(0, 40);
  if ((tag === 'img' || tag === 'picture') && attrs.alt) return String(attrs.alt).slice(0, 40);
  if (/^h[1-6]$/.test(tag) || tag === 'button' || tag === 'a') return text ? text.slice(0, 40) : tag;
  return tag;
}

/**
 * Every layer of a page in document order.
 * @param {string} html
 * @param {{ max?: number }} [opts]
 * @returns {Array<{ css: string, n: number, tag: string, label: string, text: string, depth: number, parent: number, frame: boolean, sig: string }>}
 */
export function outline(html, { max = 600 } = {}) {
  const src = String(html || '');
  /** every element so far, for the n of a css */
  const all = [];
  const layers = [];
  /** open elements: { tag, attrs, start, layer: index or -1 } */
  const stack = [];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
  const close = (entry, end) => {
    if (entry.layer < 0) return;
    const L = layers[entry.layer];
    const body = src.slice(entry.start, end);
    L.sig = hash(body.replace(/\s+/g, ' '));
    if (!L.text) L.text = textOf(body).slice(0, 80);
    if (!L.label || L.label === L.tag) L.label = labelFor(L.tag, entry.attrs, L.text);
  };
  let m;
  while ((m = re.exec(src))) {
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      // a closing tag: close up to the nearest open element of that name
      let i = stack.length - 1;
      while (i >= 0 && stack[i].tag !== tag) i--;
      if (i < 0) continue;
      while (stack.length > i) close(stack.pop(), re.lastIndex);
      continue;
    }
    const attrs = parseAttrs(m[3] || '');
    const start = m.index;
    all.push({ tag, attrs });
    let layer = -1;
    if (isLayer(tag, attrs) && layers.length < max) {
      const css = cssFor(tag, attrs);
      let n = 0;
      for (let k = 0; k < all.length - 1; k++) if (matchesCss(css, all[k].tag, all[k].attrs)) n++;
      let parent = -1;
      for (let k = stack.length - 1; k >= 0; k--) if (stack[k].layer >= 0) { parent = stack[k].layer; break; }
      const depth = parent >= 0 ? layers[parent].depth + 1 : 0;
      layer = layers.length;
      layers.push({ css, n, tag, label: tag, text: '', depth, parent, frame: FRAME_TAGS.has(tag) || (tag === 'div' && depth === 0 && !!attrs.id), sig: '' });
    }
    if (VOID.has(tag) || m[4]) {
      close({ tag, attrs, start, layer }, re.lastIndex);
      continue;
    }
    if (RAW.has(tag)) {
      const endTag = new RegExp(`</${tag}\\s*>`, 'ig');
      endTag.lastIndex = re.lastIndex;
      const e = endTag.exec(src);
      const end = e ? endTag.lastIndex : src.length;
      close({ tag, attrs, start, layer }, end);
      re.lastIndex = end;
      continue;
    }
    stack.push({ tag, attrs, start, layer });
  }
  while (stack.length) close(stack.pop(), src.length);
  return layers;
}

const keyOf = (l) => `${l.css}|${l.n}`;

/**
 * What changed between two versions of a page, by layer. A layer whose content is the same is matched
 * even when its position moved (a new card before it); a container counts as changed only when none of
 * its own layers explains the change.
 * @returns {{ added: object[], changed: object[], removed: object[] }}
 */
export function diffOutline(before, after) {
  const a = outline(before || '');
  const b = outline(after || '');
  const bySig = new Map();
  for (let i = 0; i < a.length; i++) {
    const k = `${a[i].css}|${a[i].sig}`;
    if (!bySig.has(k)) bySig.set(k, []);
    bySig.get(k).push(i);
  }
  const usedA = new Set();
  const status = new Array(b.length).fill('');
  for (let i = 0; i < b.length; i++) {
    const list = bySig.get(`${b[i].css}|${b[i].sig}`);
    const j = list?.find((x) => !usedA.has(x));
    if (j !== undefined) { usedA.add(j); status[i] = 'same'; }
  }
  const byKey = new Map(a.map((l, i) => [keyOf(l), i]));
  for (let i = 0; i < b.length; i++) {
    if (status[i]) continue;
    const j = byKey.get(keyOf(b[i]));
    if (j !== undefined && !usedA.has(j)) { usedA.add(j); status[i] = 'changed'; } else status[i] = 'added';
  }
  // A changed container with a changed or added layer inside: the inner one is the real change.
  const busyParent = new Set();
  for (let i = 0; i < b.length; i++) {
    if (status[i] === 'same') continue;
    for (let p = b[i].parent; p >= 0; p = b[p].parent) busyParent.add(p);
  }
  const pick = (l) => ({ css: l.css, n: l.n, tag: l.tag, label: l.label, text: l.text, frame: l.frame, depth: l.depth });
  const added = [];
  const changed = [];
  for (let i = 0; i < b.length; i++) {
    if (status[i] === 'added') {
      // only the outermost new layer pops in; its children come with it
      if (b[i].parent >= 0 && status[b[i].parent] === 'added') continue;
      added.push(pick(b[i]));
    } else if (status[i] === 'changed' && !busyParent.has(i)) changed.push(pick(b[i]));
  }
  const removed = a.filter((_, i) => !usedA.has(i)).filter((l, _i, arr) => !arr.some((o) => o !== l && a.indexOf(o) === l.parent)).map(pick);
  return { added, changed, removed };
}
