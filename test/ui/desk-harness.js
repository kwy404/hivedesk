// Shared parts of the desktop view tests (desktop-views.test.js, desktop-widget.test.js): a copy of ui/ the test
// runner can import (root imports made relative), the stylesheets of a page with their @import chain inlined, and
// the measures on a serialized page laid out by test/android/layout-model.js in a fresh happy-dom window:
//   wider      the deepest elements whose narrowest width is larger than a limit (the window or the screen),
//   clipped    text on one line that cannot wrap, cut by a box that hides its overflow without an ellipsis,
//   dialogs    a dialog, sheet or modal taller than the screen with no way to scroll, or wider than the screen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { minWidth } from '../android/layout-model.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const UI = path.join(ROOT, 'ui');

/** The common laptop and monitor sizes, and 1280x720 at 125 % and 150 % display scaling (fewer CSS px). */
export const DESK_SIZES = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1280x720 at 125%', width: 1024, height: 576 },
  { name: '1280x720 at 150%', width: 853, height: 480 },
  // a tablet upright and a phone, in the browser or the remote page (the Dev bar needed 839 px at 768 and the
  // Chat bar 420 px at 320 before ui/css/polish.css gave them their own rows)
  { name: '768x1024', width: 768, height: 1024 },
  { name: '320x640', width: 320, height: 640 },
];

// Every folder of ui/ (new panels included) plus i18n: a module path in a string ('/study/index.js') points there.
const UI_DIRS = [...fs.readdirSync(UI, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name), 'i18n'];
const STRING_PATH = new RegExp(`(['"])\\/((?:${UI_DIRS.map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\/[\\w./-]+\\.js)\\1`, 'g');

/** A copy of ui/ (and the i18n loaders) where '/js/x.js' imports become relative, so Node can load the modules. */
export function copyUi(extra = []) {
  const cache = path.join(ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const www = fs.mkdtempSync(path.join(cache, 'hd-views-'));
  const skip = new Set(['vendor', 'screenshots', 'vs']);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (skip.has(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const files = [...walk(UI).filter((f) => f.endsWith('.js')).map((f) => [f, path.join(www, path.relative(UI, f))]),
    ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((f) => f.endsWith('.js')).map((f) => [path.join(ROOT, 'i18n', f), path.join(www, 'i18n', f)]),
    ...extra];
  for (const [from, to] of files) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    let src = fs.readFileSync(from, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(to), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    });
    // Module paths held in strings ('/imagine/index.js' passed to a loader) become relative too.
    src = src.replace(STRING_PATH, (m, q, rest) => {
      let rel = path.relative(path.dirname(to), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${q}${rel}${q}`;
    });
    // The window types, so the test can open every registered window (only in this copy).
    if (from === path.join(UI, 'js', 'wm.js')) src += '\nexport const __types = () => [...types.keys()];\n';
    fs.writeFileSync(to, src);
  }
  return www;
}

/** A stylesheet with its @import chain inlined (the measuring windows load no files). */
export function css(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return '';
  seen.add(file);
  return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(\s*["']([^"']+)["']\s*\)\s*;/g, (_, p) => css(p.startsWith('/') ? path.join(UI, p) : path.resolve(path.dirname(file), p), seen));
}

/**
 * Every stylesheet linked by the page, inlined. The vendored Monsoon build (1.3 MB of utility classes) is left
 * out: happy-dom cannot cascade it in the memory a test has, and the app is laid out by its own sheets.
 */
export function pageCss(html) {
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)) {
    const href = /href="([^"]+)"/.exec(m[0])?.[1];
    if (!href || /\/vendor\//.test(href) || /^https?:/.test(href)) continue;
    // A module that links its sheet by import.meta.url points into the test copy: the same file under ui/.
    const p = href.split('?')[0].replace(/^file:\/\/.*?\/hd-views-[^/]+\//, '/');
    out.push(css(p.startsWith('/assets/') ? path.join(ROOT, p) : path.join(UI, p.replace(/^\//, '')), seen));
  }
  return out.join('\n');
}

const label = (el) => {
  const cls = typeof el.className === 'string' ? el.className : el.getAttribute?.('class') || '';
  return `${el.tagName.toLowerCase()}${cls ? `.${cls.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
};
export const pathOf = (el, depth = 6) => {
  const out = [];
  for (let n = el; n && n.nodeType === 1 && out.length < depth; n = n.parentElement) out.unshift(label(n));
  return out.join(' > ');
};

/** The deepest elements under `root` whose narrowest width is larger than `limit` px (the cause, not every parent). */
export function wider(root, win, limit) {
  const bad = [];
  const visit = (el) => {
    const w = minWidth(el, win, []);
    if (w <= limit + 0.5) return false;
    let deeper = false;
    for (const k of el.children) {
      const kcs = win.getComputedStyle(k);
      if (kcs.position === 'fixed' || kcs.position === 'absolute') continue;
      if (visit(k)) deeper = true;
    }
    if (!deeper) bad.push({ path: pathOf(el), width: Math.round(w), limit: Math.round(limit) });
    return true;
  };
  visit(root);
  return bad;
}

const px = (v) => { const m = /^(-?\d*\.?\d+)px$/.exec(String(v || '').trim()); return m ? Number(m[1]) : null; };
const glyph = (cs) => (px(cs.fontSize) || 16) * (/mono|consol|menlo|courier/i.test(cs.fontFamily || '') ? 0.6 : 0.55);
const visible = (el, win) => { for (let n = el; n && n.nodeType === 1; n = n.parentElement) { if (n.hidden || win.getComputedStyle(n).display === 'none') return false; } return true; };

/**
 * Text cut without a sign: one line that cannot wrap (white-space nowrap or pre), in a box that hides its
 * overflow with a fixed width or max-width, without text-overflow: ellipsis, and longer than the box.
 */
export function clipped(doc, win, root = doc.body) {
  const out = [];
  for (const el of root.querySelectorAll('*')) {
    const cs = win.getComputedStyle(el);
    if (!/nowrap|pre/.test(cs.whiteSpace || '') || /pre-wrap|pre-line/.test(cs.whiteSpace)) continue;
    if (!/hidden|clip/.test(cs.overflowX || cs.overflow || '')) continue;
    if (cs.textOverflow === 'ellipsis') continue;
    const box = px(cs.width) ?? px(cs.maxWidth);
    if (box == null) continue;
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    if (!text || !visible(el, win)) continue;
    const need = text.length * glyph(cs);
    if (need > box + 1) out.push({ path: pathOf(el), text: text.slice(0, 40), need: Math.round(need), box });
  }
  return out;
}

const DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog, .modal, .dlg, .sheet';
const SCROLLS = new Set(['auto', 'scroll']);

/**
 * A length in px against the viewport (px, vh/dvh/svh, vw, %, em at 16 px, and calc(), min(), max(), clamp() of
 * those; env() counts as 0). Null when it cannot be read or is none/auto.
 */
export function lengthPx(v, vh, vw = vh) {
  const s = String(v || '').trim();
  if (!s || s === 'none' || s === 'auto' || /^(fit|max|min)-content/.test(s)) return null;
  let e = s.replace(/env\([^()]*(?:\([^()]*\))?[^()]*\)/g, '0px')
    .replace(/(-?\d*\.?\d+)(px|r?em|vh|dvh|svh|lvh|vw|dvw|svw|%)/g, (_, n, u) => {
      const x = Number(n);
      if (u === 'px') return `${x}`;
      if (u === 'em' || u === 'rem') return `${x * 16}`;
      if (/^.?vw$/.test(u)) return `${(x / 100) * vw}`;
      return `${(x / 100) * vh}`;
    })
    .replace(/\bcalc\(/g, '(').replace(/\bmin\(/g, 'Math.min(').replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bclamp\(/g, '((a,b,c)=>Math.max(a,Math.min(b,c)))(');
  if (/[^\d.+\-*/(), Mathminax=>bc]/.test(e)) return null;
  try { const n = Function(`"use strict"; return (${e});`)(); return Number.isFinite(n) ? n : null; } catch { return null; }
}

/**
 * Dialogs, sheets and modals on screen: wider than the screen (min-content), a fixed height taller than the
 * screen, or a height that can grow past the screen (no max-height within it) with nothing inside that scrolls.
 */
export function dialogs(doc, win, vw, vh) {
  const out = [];
  const scrolls = (n) => { const c = win.getComputedStyle(n); return SCROLLS.has(c.overflowY) || SCROLLS.has(c.overflow); };
  for (const el of doc.querySelectorAll(DIALOG)) {
    if (!visible(el, win)) continue;
    const cs = win.getComputedStyle(el);
    const full = (cs.position === 'fixed' || cs.position === 'absolute') && (/^0(px)?$/.test(String(cs.inset || '').trim()) || (/^0(px)?$/.test(cs.top) && /^0(px)?$/.test(cs.bottom)));
    if (full && scrolls(el)) {
      // A full screen layer that scrolls: fine, unless it centers its box without "safe", which cuts off the
      // top of a box taller than the screen where no scrolling reaches it.
      const center = `${cs.alignItems || ''} ${cs.placeItems || ''} ${cs.alignContent || ''}`;
      if (/(^|\s)center/.test(center) && !/safe/.test(center) && /grid|flex/.test(cs.display)) out.push({ path: pathOf(el), problem: `centers its content without "safe" (${center.trim()}): the top of a tall box is cut off` });
      const w = Math.max(0, ...[...el.children].map((k) => minWidth(k, win, [])));
      if (w > vw + 0.5) out.push({ path: pathOf(el), problem: `min width ${Math.round(w)} > ${vw}` });
      continue;
    }
    // A full screen view (an editor laid out in the screen, inset 0) is as tall as the screen by construction:
    // only its width is checked. A full screen scrim around one box is measured through that box.
    if (full && el.children.length !== 1) {
      const w = minWidth(el, win, []);
      if (w > vw + 0.5) out.push({ path: pathOf(el), problem: `min width ${Math.round(w)} > ${vw}` });
      continue;
    }
    const box = full ? el.children[0] : el;
    const bcs = win.getComputedStyle(box);
    const w = minWidth(box, win, []);
    if (w > vw + 0.5) out.push({ path: pathOf(box), problem: `min width ${Math.round(w)} > ${vw}` });
    const hgt = lengthPx(bcs.height, vh, vw) ?? 0;
    const minH = lengthPx(bcs.minHeight, vh, vw) ?? 0;
    if (Math.max(hgt, minH) > vh + 0.5) out.push({ path: pathOf(box), problem: `height ${Math.round(Math.max(hgt, minH))} > ${vh}` });
    const maxH = lengthPx(bcs.maxHeight, vh, vw);
    const capped = (maxH != null && maxH <= vh + 0.5) || (hgt > 0 && hgt <= vh + 0.5 && !/%/.test(bcs.height));
    const scroller = scrolls(box) || [...box.querySelectorAll('*')].some((n) => scrolls(n));
    if (!capped) out.push({ path: pathOf(box), problem: `no max-height within the screen (max-height: ${bcs.maxHeight}, height: ${bcs.height})` });
    else if (!scroller) out.push({ path: pathOf(box), problem: 'capped but nothing inside scrolls' });
  }
  return out;
}

const PROPS = ['display', 'position', 'width', 'minWidth', 'maxWidth', 'height', 'minHeight', 'maxHeight', 'paddingLeft', 'paddingRight',
  'borderLeftWidth', 'borderRightWidth', 'whiteSpace', 'overflowWrap', 'wordWrap', 'wordBreak', 'fontSize', 'fontFamily', 'columnGap', 'gap',
  'flexDirection', 'flexWrap', 'gridTemplateColumns', 'gridColumn', 'overflow', 'overflowX', 'overflowY', 'boxSizing', 'textOverflow', 'top', 'bottom',
  'inset', 'alignItems', 'placeItems', 'alignContent', 'gridTemplateRows', 'gridRow'];

/**
 * The window with getComputedStyle read once per element into a plain object: the layout model asks the same
 * element for its style many times, and each happy-dom read walks the whole cascade again.
 */
export function cached(win) {
  const memo = new WeakMap();
  return {
    document: win.document,
    happyDOM: win.happyDOM,
    getComputedStyle(el) {
      let o = memo.get(el);
      if (!o) {
        const cs = win.getComputedStyle(el);
        o = {};
        for (const k of PROPS) o[k] = cs[k];
        memo.set(el, o);
      }
      return o;
    },
  };
}

/**
 * The rules of `text` that can match something in `html`: a selector whose class names or ids are not all on
 * the page is dropped, and so are @keyframes and @font-face. happy-dom keeps a copy of every matching rule
 * text per element, so the sheets of every view at once (260 KB) on a 1500 element page outgrow the memory of
 * a test; the pruned sheets give the same cascade for this page.
 */
export function pruneCss(text, html) {
  const classes = new Set();
  for (const m of html.matchAll(/\bclass="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) classes.add(c);
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const can = (sel) => {
    const bare = sel.replace(/:(?:not|has|where|is)\((?:[^()]|\([^()]*\))*\)/g, '').replace(/\[[^\]]*\]/g, '');
    for (const m of bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) if (!classes.has(m[1])) return false;
    for (const m of bare.matchAll(/#(-?[_a-zA-Z][\w-]*)/g)) if (!ids.has(m[1])) return false;
    return true;
  };
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let i = 0;
  const block = (from) => { let d = 0; for (let k = from; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return k; } return src.length - 1; };
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const semi = src.indexOf(';', i);
    if (semi >= 0 && semi < open && /^\s*@/.test(src.slice(i, semi))) { i = semi + 1; continue; } // @import, @charset: already inlined
    const head = src.slice(i, open).trim();
    const close = block(open);
    if (head.startsWith('@')) {
      if (/^@(media|supports|layer|container)/.test(head)) { const inner = pruneCss(src.slice(open + 1, close), html); if (inner.trim()) out += `${head}{${inner}}`; }
    } else if (head.split(',').some((sel) => can(sel.trim()))) {
      out += `${head}{${src.slice(open + 1, close)}}`;
    }
    i = close + 1;
  }
  return out;
}

/**
 * Grids that push an item to a row they were not made for: a container with one row (or none) and N column
 * tracks that has more than N visible items placed automatically. The extra item starts a second row under
 * the first, below a bar of fixed height (the top bar), where it is cut off or covers what is under it.
 */
export function gridWraps(doc, win, root = doc.body) {
  const out = [];
  for (const el of root.querySelectorAll('*')) {
    const cs = win.getComputedStyle(el);
    if (!/grid/.test(cs.display || '') || !cs.gridTemplateColumns || cs.gridTemplateColumns === 'none') continue;
    const tracks = String(cs.gridTemplateColumns).match(/minmax\([^)]*\)|repeat\([^)]*\)|fit-content\([^)]*\)|\S+/g) || [];
    if (tracks.some((tk) => /^repeat/.test(tk))) continue;
    const rows = String(cs.gridTemplateRows || 'none').match(/minmax\([^)]*\)|\S+/g) || [];
    if (rows.length > 1 || !visible(el, win)) continue;
    // Only a bar of fixed height has no room for a second row (a list of rows in a grid is fine).
    const parent = el.parentElement;
    const pcs = parent && win.getComputedStyle(parent);
    const prow = pcs && /grid/.test(pcs.display || '') ? (String(pcs.gridTemplateRows || '').match(/minmax\([^)]*\)|\S+/g) || [])[[...parent.children].filter((k) => win.getComputedStyle(k).display !== 'none').indexOf(el)] : null;
    const fixedHeight = px(cs.height) != null || (rows.length === 1 && px(rows[0]) != null) || (prow != null && px(prow) != null);
    const items = [...el.children].filter((k) => { const c = win.getComputedStyle(k); return !k.hidden && c.display !== 'none' && c.position !== 'absolute' && c.position !== 'fixed'; });
    const auto = items.filter((k) => { const c = win.getComputedStyle(k); return (!c.gridColumn || /^auto/.test(c.gridColumn)) && (!c.gridRow || /^auto/.test(c.gridRow)); });
    if (auto.length !== items.length) continue;
    if (fixedHeight && items.length > tracks.length) {
      out.push({ path: pathOf(el), problem: `${items.length} items in ${tracks.length} columns (${cs.gridTemplateColumns}): ${items.slice(tracks.length).map((k) => pathOf(k, 1)).join(', ')} go to a second row` });
    }
    // An item that lands in a column of width 0 (made for an item that is hidden at this size) spills over its neighbors.
    items.forEach((k, i) => {
      if (/^0(px)?$/.test(tracks[i] || '') && minWidth(k, win, []) > 0.5) out.push({ path: pathOf(el), problem: `${pathOf(k, 1)} lands in a 0 px column (${cs.gridTemplateColumns})` });
    });
  }
  return out;
}

/** A fresh window at a size with the page and its stylesheets (plus `extraCss`), for the measures above. */
export function layoutWindow(html, { width, height }, extraCss = '') {
  const win = new Window({ width, height, url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const page = html.replace('</head>', `<style>${pruneCss(pageCss(html), html)}\n${extraCss}</style></head>`);
  win.document.write(`<!doctype html>${page.replace(/^<!doctype html>/i, '')}`);
  return cached(win);
}
