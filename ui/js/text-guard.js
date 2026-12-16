// The last line of defense against missing values on screen: a MutationObserver that removes the words
// "undefined", "null", "NaN" and "[object Object]" from new text and from placeholder, title and aria-label
// attributes. The real fixes live where the text is made (dom.js safeText, i18n format); this only catches
// what slips through. Cheap: one regex test per changed node, the work is batched per animation frame.
// Never touches code, preformatted text, form values, editable areas, model answers or the person's own
// messages (those may say "null" on purpose).
import { BAD_TEXT, scrubText } from './dom.js';

const SKIP = 'pre, code, kbd, samp, textarea, input, script, style, [contenteditable], [contenteditable=""], [contenteditable=true], [translate=no], .md, .cx-body, .cx-bubble, .cx-blk, .monaco-editor, .cm-editor, .xterm, [data-raw-text]';
const ATTRS = ['placeholder', 'title', 'aria-label'];
// labels are always made by the app, so form fields get their placeholder fixed too; only answers keep theirs
const SKIP_ATTRS = 'pre, code, .md, .cx-body, .cx-bubble, [data-raw-text]';
const BAD_ATTR_SEL = ATTRS.flatMap((a) => ['undefined', 'null', 'NaN', 'object Object'].map((w) => `[${a}*="${w}"]`)).join(', ');

const skipped = (el) => !el || !!el.closest?.(SKIP);

function fixText(node) {
  const v = node.nodeValue;
  if (!v || !BAD_TEXT.test(v) || skipped(node.parentElement)) return;
  const next = scrubText(v);
  if (next !== v) node.nodeValue = next;
}

function fixAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v && BAD_TEXT.test(v) && !el.closest(SKIP_ATTRS)) el.setAttribute(a, scrubText(v));
  }
}

function fixTree(root) {
  if (root.nodeType === 3) { fixText(root); return; }
  if (root.nodeType !== 1) return;
  // quick exit: nothing bad in the whole subtree's text or attributes
  const inAttrs = root.matches(BAD_ATTR_SEL) || !!root.querySelector(BAD_ATTR_SEL);
  if (!inAttrs && !BAD_TEXT.test(root.textContent || '')) return;
  if (inAttrs) { fixAttrs(root); for (const el of root.querySelectorAll(BAD_ATTR_SEL)) fixAttrs(el); }
  if (skipped(root)) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (BAD_TEXT.test(n.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const hits = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) hits.push(n);
  for (const n of hits) fixText(n);
}

let pending = new Set();
let queued = false;
const later = typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);

function flush() {
  queued = false;
  const list = pending;
  pending = new Set();
  for (const n of list) if (n.isConnected) fixTree(n);
}

function queue(n) {
  pending.add(n);
  if (!queued) { queued = true; later(flush); }
}

let observer = null;

/** Starts the guard on a root (the whole document by default). Safe to call twice. */
export function installTextGuard(root = typeof document !== 'undefined' ? document.documentElement : null) {
  if (observer || !root || typeof MutationObserver !== 'function') return observer;
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') { if (BAD_TEXT.test(r.target.nodeValue || '')) queue(r.target); }
      else if (r.type === 'attributes') { if (BAD_TEXT.test(r.target.getAttribute(r.attributeName) || '')) queue(r.target); }
      else for (const n of r.addedNodes) if (n.nodeType === 3 ? BAD_TEXT.test(n.nodeValue || '') : n.nodeType === 1) queue(n);
    }
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  fixTree(root);
  return observer;
}

/** Runs the guard once over a root right away (tests, and views drawn before the guard started). */
export const scrubNow = (root) => fixTree(root);

export function stopTextGuard() { observer?.disconnect(); observer = null; }
