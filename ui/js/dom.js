// Small DOM helpers shared by every module. No framework: Voodoo.js handles reactivity
// (see store.js) and these helpers only build nodes.

import { t, fmtBytes as iBytes, fmtTime as iTime, fmtDuration as iDuration, fmtAgo } from './i18n.js';
import { mdToHtml } from './md.js';
import { glyph } from './icons.js';

// Words that only reach the screen when a value was missing: "undefined", "null", "NaN", "[object Object]".
export const BAD_TEXT = /\[object Object\]|\b(?:undefined|null|NaN)\b/;
const BAD_TEXT_G = /\s*(?:\[object Object\]|\b(?:undefined|null|NaN)\b)/g;
const RAW_TAGS = new Set(['PRE', 'CODE', 'TEXTAREA', 'KBD', 'SAMP', 'SCRIPT', 'STYLE']);

/** Removes the missing-value words from a string; the rest of the text stays as it is. */
export function scrubText(s) {
  if (typeof s !== 'string' || !BAD_TEXT.test(s)) return s;
  const out = s.replace(BAD_TEXT_G, '');
  return /^\s/.test(s) ? out : out.replace(/^\s+/, '');
}

/**
 * Text safe to show: null, undefined, NaN and objects become '' (or the fallback), numbers and strings
 * stay, strings lose the missing-value words ("@undefined" becomes "@").
 * @param {any} v
 * @param {string} [fallback]
 */
export function safeText(v, fallback = '') {
  if (v == null || v === false) return fallback;
  if (typeof v === 'number') return Number.isNaN(v) ? fallback : String(v);
  if (typeof v === 'string') { const s = scrubText(v); return s === '' && v !== '' ? fallback : s; }
  if (typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? fallback : v.toLocaleString();
  return fallback;
}

/**
 * Creates an element. `props` keys: class, text, html (trusted strings only), style,
 * dataset, attrs, on (event map), and any other key is set as a property.
 * Translated props (they follow a live language switch, see i18n.js):
 *   tx: key     text content          ta: key   aria-label
 *   tp: key     placeholder           txArgs: { ... } parameters for those keys
 *   tt: key     title (plain tooltip)
 *   tip: key    rich tooltip, reads <key>.title and <key>.help (tooltip.js)
 *   kb: 'Ctrl K'  shortcut shown in the tooltip
 * @param {string} tag
 * @param {object} [props]
 * @param {...(Node|string|null|false|Array)} children
 */
export function h(tag, props, ...children) {
  const el = tag === 'svg' || tag.startsWith('svg:')
    ? document.createElementNS('http://www.w3.org/2000/svg', tag.replace('svg:', ''))
    : document.createElement(tag);
  if (props) {
    const a = props.txArgs;
    if (a) el.setAttribute('data-tx-args', JSON.stringify(a));
    for (const [k, v] of Object.entries(props)) {
      // translate: false marks a name, path or code that stays as it is (translate="no"); it must not be skipped
      // as an absent false value, or the language checks and page translators treat it as app text
      if (k === 'translate' && v != null) { el.setAttribute('translate', v === false || v === 'no' ? 'no' : 'yes'); continue; }
      if (v == null || v === false) continue;
      if (k === 'txArgs') continue;
      if (k === 'tx') { el.dataset.tx = v; el.textContent = t(v, a); continue; }
      if (k === 'ta') { el.dataset.ta = v; el.setAttribute('aria-label', t(v, a)); continue; }
      if (k === 'tp') { el.dataset.tp = v; el.setAttribute('placeholder', t(v, a)); continue; }
      if (k === 'tt') { el.dataset.tt = v; el.setAttribute('title', t(v, a)); continue; }
      if (k === 'tip') { el.dataset.tip = v; continue; }
      if (k === 'kb') { el.dataset.kb = v; continue; }
      if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : v);
      else if (k === 'text') el.textContent = RAW_TAGS.has(el.tagName) ? (typeof v === 'string' || typeof v === 'number' ? String(v) : safeText(v)) : safeText(v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'style') el.setAttribute('style', v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'attrs') for (const [a, av] of Object.entries(v)) { if (av != null && av !== false) el.setAttribute(a, av === true ? '' : av); }
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role' || k === 'for' || k === 'tabindex') el.setAttribute(k, v === true ? '' : v);
      else el[k] = v;
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  const raw = RAW_TAGS.has(el.tagName);
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.append(c);
    else {
      const s = raw && typeof c === 'string' ? c : safeText(c);
      if (s !== '') el.append(document.createTextNode(s));
    }
  }
  return el;
}

/** A line icon drawn inline in the text color (ui/js/icons.js); no sprite request, never an empty box. */
export function icon(name, cls = '') {
  return glyph(name, cls);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

export const fmtBytes = (n) => iBytes(n);

export const fmtTime = (ts) => iTime(ts);

export const fmtDuration = (ms) => iDuration(ms);

export const ago = (ts) => fmtAgo(ts);

export const reducedMotion = () => ['reduce', 'minimal'].includes(document.documentElement.dataset.motion)
  || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Keeps a container's children in sync with `items` by key, creating, updating and removing nodes. */
export function syncList(container, items, key, create, update) {
  const existing = new Map();
  for (const child of [...container.children]) if (child.dataset.key != null) existing.set(child.dataset.key, child);
  let prev = null;
  const seen = new Set();
  for (const item of items) {
    const k = String(key(item));
    seen.add(k);
    let node = existing.get(k);
    if (!node) { node = create(item); node.dataset.key = k; }
    else if (update) update(node, item);
    const want = prev ? prev.nextSibling : container.firstChild;
    if (want !== node) container.insertBefore(node, want);
    prev = node;
  }
  for (const [k, node] of existing) if (!seen.has(k)) node.remove();
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
  document.body.append(ta); ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
  return Promise.resolve();
}

export function uid(p = 'u') { return `${p}${Math.random().toString(36).slice(2, 9)}`; }

/** Safe markdown (ui/js/md.js) as a fragment: model text in chats, briefs, reports, tasks and Activity. */
export function richText(text) {
  const box = mdNode(text);
  const frag = document.createDocumentFragment();
  frag.append(...box.childNodes);
  return frag;
}

/** Safe markdown in a <div class="md">: escaped first, no raw HTML, no images, http and https links only. */
export function mdNode(text, cls = '') {
  return h('div', { class: `md${cls ? ` ${cls}` : ''}`, html: mdToHtml(text, { copyLabel: t('md.copy') }) });
}

// The copy button of a markdown code block, anywhere in the page.
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const b = e.target?.closest?.('[data-md-copy]');
    if (!b) return;
    const code = b.parentElement?.querySelector('pre code');
    if (!code) return;
    copyText(code.textContent).then(() => {
      b.textContent = t('md.copied');
      setTimeout(() => { b.textContent = t('md.copy'); }, 1500);
    }, () => {});
  });
}
