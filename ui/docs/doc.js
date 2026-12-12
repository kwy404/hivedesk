// The document editor: a page view (size and margins in real centimeters, the document theme's fonts and
// colors) that you type on, with paragraph styles (title, subtitle, headings, quote, code), bold, italic,
// underline, strike, text color, alignment, bullet and numbered lists with levels, tables (add and remove rows
// and columns), pictures, rules, page breaks, a table of contents, undo and redo, page size and margins (ABNT in
// one click), font and size of the selected text, line spacing and first line indent of paragraphs, header,
// footer and page numbers, and a word count. The page and the document model (src/docs/model.js) convert both
// ways here.
import { h, clear } from '../js/dom.js';
import { t, fmtNumber } from '../js/i18n.js';
import { openDialog } from '../js/dialog.js';
import { tb, choice, colorWell, sep, pickFile, fileDataUrl, popMenu } from './common.js';

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'TABLE', 'HR', 'IMG', 'FIGURE']);
const STYLES = ['normal', 'title', 'subtitle', 'h1', 'h2', 'h3', 'quote', 'code'];
const LINES = ['1', '1.15', '1.5', '2'];
const FONTS = ['Arial', 'Calibri', 'Georgia', 'Times New Roman', 'Helvetica', 'Verdana', 'Garamond', 'Courier New'];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

/* ---------------- model to page ---------------- */

/** Elements of runs (bold, italic, underline, strike, links, colors, sizes, super and subscript). */
export function runsNodes(runs) {
  const out = [];
  for (const r of runs || []) {
    if (!r.text) continue;
    const parts = r.text.split('\n');
    let node = document.createDocumentFragment();
    parts.forEach((p, i) => { if (i) node.append(document.createElement('br')); if (p) node.append(document.createTextNode(p)); });
    const wrap = (tag, attrs = {}) => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(node); node = el; };
    const css = [];
    if (r.color) css.push(`color:${r.color}`);
    if (r.hl) css.push(`background-color:${r.hl}`);
    if (r.size) css.push(`font-size:${r.size}pt`);
    if (r.font) css.push(`font-family:${JSON.stringify(r.font).slice(1, -1)}`);
    if (css.length) wrap('span', { style: css.join(';') });
    if (r.sup) wrap('sup');
    if (r.sub) wrap('sub');
    if (r.s) wrap('s');
    if (r.u) wrap('u');
    if (r.i) wrap('i');
    if (r.b) wrap('b');
    if (r.link && /^(https?:|mailto:|#)/i.test(r.link)) wrap('a', { href: r.link });
    out.push(node);
  }
  return out;
}

function paraEl(b) {
  const tag = /^h[1-6]$/.test(b.style || '') ? b.style : b.style === 'quote' ? 'blockquote' : b.style === 'code' ? 'pre' : 'p';
  const el = document.createElement(tag);
  if (b.style === 'title' || b.style === 'subtitle') el.dataset.style = b.style;
  if (b.align && b.align !== 'left') el.style.textAlign = b.align === 'both' ? 'justify' : b.align;
  if (b.line > 0) el.style.lineHeight = String(b.line);
  if (b.indent > 0) el.style.textIndent = `${b.indent}cm`;
  if (b.style === 'code') el.textContent = (b.runs || []).map((r) => r.text).join('');
  else el.append(...runsNodes(b.runs));
  if (!el.firstChild) el.append(document.createElement('br'));
  return el;
}

/** The page content for a document model's blocks. */
export function blocksToDom(blocks, tocLabel = 'Table of contents') {
  const frag = document.createDocumentFragment();
  let lists = []; // open lists by level: [{ el, type }]
  const closeLists = () => { lists = []; };
  for (const b of blocks) {
    if (b.t === 'p' && b.list) {
      const level = Math.max(0, Math.min(8, b.list.level || 0));
      const type = b.list.type === 'number' ? 'OL' : 'UL';
      if (lists.length > level + 1) lists.length = level + 1;
      if (lists[level] && lists[level].type !== type) lists.length = level;
      while (lists.length <= level) {
        const el = document.createElement(type);
        const parent = lists[lists.length - 1];
        if (parent) { const li = parent.el.lastElementChild || parent.el.appendChild(document.createElement('li')); li.append(el); } else frag.append(el);
        lists.push({ el, type: lists.length === level ? type : type });
      }
      const li = document.createElement('li');
      if (b.align && b.align !== 'left') li.style.textAlign = b.align;
      li.append(...runsNodes(b.runs));
      if (!li.firstChild) li.append(document.createElement('br'));
      lists[level].el.append(li);
      continue;
    }
    closeLists();
    if (b.t === 'p') frag.append(paraEl(b));
    else if (b.t === 'table') {
      const table = document.createElement('table');
      table.className = 'dd-table';
      const body = document.createElement('tbody');
      b.rows.forEach((row, ri) => {
        const tr = document.createElement('tr');
        for (const c of row) {
          const td = document.createElement(b.header && ri === 0 ? 'th' : 'td');
          if (c.colspan > 1) td.colSpan = c.colspan;
          if (c.rowspan > 1) td.rowSpan = c.rowspan;
          if (c.fill) td.style.backgroundColor = c.fill;
          if (c.align) td.style.textAlign = c.align;
          td.append(...runsNodes(c.runs));
          if (!td.firstChild) td.append(document.createElement('br'));
          tr.append(td);
        }
        body.append(tr);
      });
      table.append(body);
      frag.append(table);
    } else if (b.t === 'image') {
      const p = document.createElement('p');
      p.className = 'dd-imgp';
      if (b.align) p.style.textAlign = b.align;
      const img = document.createElement('img');
      img.src = b.src;
      img.alt = b.alt || '';
      if (b.w) img.style.width = `${Math.round(b.w / 0.75)}px`;
      p.append(img);
      frag.append(p);
    } else if (b.t === 'pagebreak') {
      const hr = document.createElement('hr');
      hr.className = 'dd-pb';
      hr.dataset.pb = '1';
      frag.append(hr);
    } else if (b.t === 'hr') frag.append(document.createElement('hr'));
    else if (b.t === 'toc') {
      const d = document.createElement('div');
      d.className = 'dd-toc';
      d.contentEditable = 'false';
      d.dataset.toc = '1';
      d.textContent = tocLabel;
      frag.append(d);
    }
  }
  return frag;
}

/* ---------------- page to model ---------------- */

const hexOf = (c) => {
  const s = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s.slice(1).replace(/./g, (x) => x + x)}`.toLowerCase();
  const m = /^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+))?\)$/.exec(s);
  if (!m || (m[4] != null && Number(m[4]) === 0)) return undefined;
  return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
};

/** Runs of the inline content of an element (lists inside it left out). */
export function runsOf(el, base = {}) {
  const out = [];
  const walk = (n, st) => {
    if (n.nodeType === 3) { if (n.nodeValue) out.push({ text: n.nodeValue.replace(/ /g, ' '), ...st }); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === 'BR') { out.push({ text: '\n', ...st }); return; }
    if (tag === 'UL' || tag === 'OL' || tag === 'IMG' || tag === 'TABLE') return;
    const s = { ...st };
    if (tag === 'B' || tag === 'STRONG') s.b = true;
    if (tag === 'I' || tag === 'EM') s.i = true;
    if (tag === 'U' || tag === 'INS') s.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') s.s = true;
    if (tag === 'SUP') s.sup = true;
    if (tag === 'SUB') s.sub = true;
    if (tag === 'A' && n.getAttribute('href')) s.link = n.getAttribute('href');
    if (tag === 'FONT') {
      if (n.getAttribute('color')) s.color = hexOf(n.getAttribute('color'));
      if (n.getAttribute('face')) s.font = n.getAttribute('face');
    }
    const css = n.style;
    if (css) {
      const fw = css.fontWeight;
      if (fw === 'bold' || Number(fw) >= 600) s.b = true;
      else if (fw === 'normal' || (Number(fw) && Number(fw) < 600)) delete s.b;
      if (css.fontStyle === 'italic') s.i = true;
      const deco = `${css.textDecoration || ''} ${css.textDecorationLine || ''}`;
      if (/underline/.test(deco)) s.u = true;
      if (/line-through/.test(deco)) s.s = true;
      if (css.color) { const c = hexOf(css.color); if (c) s.color = c; }
      if (css.backgroundColor) { const c = hexOf(css.backgroundColor); if (c) s.hl = c; }
      const fs = /^([\d.]+)pt$/.exec(css.fontSize || '');
      if (fs) s.size = Number(fs[1]);
      if (css.fontFamily) s.font = css.fontFamily.replace(/["']/g, '').split(',')[0].trim();
    }
    for (const c of n.childNodes) walk(c, s);
  };
  for (const c of el.childNodes) walk(c, base);
  // A trailing line break is how an empty or ended paragraph shows; it is not text.
  while (out.length && out[out.length - 1].text === '\n') out.pop();
  const merged = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    const same = last && Object.keys({ ...last, ...r }).every((k) => k === 'text' || last[k] === r[k]);
    if (same) last.text += r.text; else merged.push({ ...r });
  }
  for (const r of merged) for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return merged;
}

const alignOf = (el) => {
  const a = el.style?.textAlign || el.getAttribute?.('align') || '';
  return ['center', 'right', 'justify'].includes(a) ? a : undefined;
};

function listBlocks(list, level, out) {
  const type = list.tagName === 'OL' ? 'number' : 'bullet';
  for (const li of list.children) {
    if (li.tagName === 'UL' || li.tagName === 'OL') { listBlocks(li, level + 1, out); continue; }
    if (li.tagName !== 'LI') continue;
    const align = alignOf(li);
    out.push({ t: 'p', list: { type, level }, ...(align ? { align } : {}), runs: runsOf(li) });
    for (const sub of li.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') listBlocks(sub, level + 1, out);
  }
}

/** The blocks of a page (the editor root). */
export function domToBlocks(root) {
  const out = [];
  const inline = [];
  const flush = () => {
    if (!inline.length) return;
    const holder = document.createElement('p');
    for (const n of inline) holder.append(n.cloneNode(true));
    inline.length = 0;
    const runs = runsOf(holder);
    if (runs.some((r) => r.text.trim())) out.push({ t: 'p', runs });
  };
  const visit = (el) => {
    const tag = el.tagName;
    if (tag === 'UL' || tag === 'OL') { listBlocks(el, 0, out); return; }
    if (tag === 'TABLE') {
      const rows = [];
      let header = false;
      for (const tr of el.querySelectorAll('tr')) {
        if (tr.closest('table') !== el) continue;
        const cells = [];
        for (const td of tr.children) {
          if (td.tagName !== 'TD' && td.tagName !== 'TH') continue;
          if (rows.length === 0 && td.tagName === 'TH') header = true;
          const fill = hexOf(td.style.backgroundColor);
          const align = alignOf(td);
          cells.push({ runs: runsOf(td), ...(td.colSpan > 1 ? { colspan: td.colSpan } : {}), ...(td.rowSpan > 1 ? { rowspan: td.rowSpan } : {}), ...(fill ? { fill } : {}), ...(align ? { align } : {}) });
        }
        rows.push(cells);
      }
      if (rows.length) out.push({ t: 'table', ...(header ? { header: true } : {}), rows });
      return;
    }
    if (tag === 'HR') { out.push({ t: el.dataset.pb ? 'pagebreak' : 'hr' }); return; }
    if (tag === 'IMG') { out.push(imageBlock(el)); return; }
    if (el.dataset?.toc) { out.push({ t: 'toc' }); return; }
    if (tag === 'DIV' && [...el.children].some((c) => BLOCK_TAGS.has(c.tagName))) { for (const c of el.childNodes) node(c); flush(); return; }
    // A paragraph with pictures in it: the pictures become their own blocks, in order.
    const imgs = [...el.querySelectorAll('img')];
    if (imgs.length && !['PRE'].includes(tag)) {
      const text = runsOf(el);
      for (const img of imgs) out.push(imageBlock(img, alignOf(el)));
      if (text.some((r) => r.text.trim())) out.push({ t: 'p', runs: text });
      return;
    }
    let style;
    if (/^H[1-6]$/.test(tag)) style = tag.toLowerCase();
    else if (tag === 'BLOCKQUOTE') style = 'quote';
    else if (tag === 'PRE') style = 'code';
    else if (el.dataset?.style === 'title' || el.dataset?.style === 'subtitle') style = el.dataset.style;
    const align = alignOf(el);
    const runs = style === 'code' ? [{ text: el.textContent.replace(/\n$/, '') }] : runsOf(el);
    const line = Number(el.style?.lineHeight);
    const indent = /^([\d.]+)cm$/.exec(el.style?.textIndent || '');
    out.push({ t: 'p', ...(style ? { style } : {}), ...(align ? { align } : {}), ...(line > 0 && line <= 5 ? { line } : {}), ...(indent && Number(indent[1]) > 0 ? { indent: Number(indent[1]) } : {}), runs });
  };
  const node = (n) => {
    if (n.nodeType === 3) { if (n.nodeValue.trim()) inline.push(n); return; }
    if (n.nodeType !== 1) return;
    if (!BLOCK_TAGS.has(n.tagName) && !n.dataset?.toc) { inline.push(n); return; }
    flush();
    visit(n);
  };
  for (const c of root.childNodes) node(c);
  flush();
  return out;
}

function imageBlock(img, align) {
  const px = parseFloat(img.style.width) || Number(img.getAttribute('width')) || 0;
  return { t: 'image', src: img.getAttribute('src') || '', ...(img.alt ? { alt: img.alt } : {}), ...(px ? { w: Math.round(px * 0.75) } : {}), ...(align ? { align } : {}) };
}

/* ---------------- caret and history ---------------- */

function caretOffset(root) {
  const sel = root.ownerDocument.getSelection?.();
  if (!sel || !sel.rangeCount || !root.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0).cloneRange();
  r.selectNodeContents(root);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return r.toString().length;
}

function setCaret(root, offset) {
  if (offset == null) return;
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  let left = offset;
  let n;
  while ((n = walker.nextNode())) {
    if (left <= n.nodeValue.length) {
      const sel = root.ownerDocument.getSelection();
      const r = root.ownerDocument.createRange();
      r.setStart(n, left);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    left -= n.nodeValue.length;
  }
}

/* ---------------- the editor ---------------- */

const MARGINS = { normal: { t: 2.5, r: 2.5, b: 2.5, l: 2.5 }, abnt: { t: 3, r: 2, b: 2, l: 3 }, narrow: { t: 1.27, r: 1.27, b: 1.27, l: 1.27 } };
const PAGE_CM = { A4: [21, 29.7], Letter: [21.59, 27.94] };
const marginName = (m) => Object.keys(MARGINS).find((k) => ['t', 'r', 'b', 'l'].every((s) => Math.abs(MARGINS[k][s] - m[s]) < 0.01)) || 'custom';

/**
 * Mounts the document editor.
 * @param {HTMLElement} host
 * @param {{ model: object, lib: object, onChange: () => void }} o
 */
export function mountDoc(host, o) {
  const { lib } = o;
  const M = structuredClone(o.model);
  const bar = h('div', { class: 'dc-bar', role: 'toolbar', ta: 'docs.doc.toolbar' });
  const page = h('div', { class: 'dd-page', contentEditable: 'true', spellcheck: true, role: 'textbox', 'aria-multiline': 'true', ta: 'docs.doc.page' });
  const scroll = h('div', { class: 'dd-scroll' });
  const status = h('div', { class: 'dc-status', role: 'status' });
  host.append(bar, scroll, status);

  const undo = [];
  const redo = [];
  let last = null;
  const snapshot = () => ({ html: page.innerHTML, caret: caretOffset(page) });
  const record = () => { const s = snapshot(); if (last && last.html === s.html) return; if (last) undo.push(last); if (undo.length > 200) undo.shift(); redo.length = 0; last = s; };
  const restore = (s) => { page.innerHTML = s.html; last = s; page.focus(); setCaret(page, s.caret); changed(false); };
  const doUndo = () => { record(); if (!undo.length) return; redo.push(last); restore(undo.pop()); };
  const doRedo = () => { if (!redo.length) return; undo.push(snapshot()); restore(redo.pop()); };
  let timer = 0;

  function changed(rec = true) {
    if (rec) { clearTimeout(timer); timer = setTimeout(record, 350); }
    paintStatus();
    o.onChange();
  }

  function applyPage() {
    const theme = lib.themes.themeById(M.theme);
    const [w, hgt] = PAGE_CM[M.page.size] || PAGE_CM.A4;
    const [pw, ph] = M.page.landscape ? [hgt, w] : [w, hgt];
    const m = M.page.margins;
    Object.assign(page.style, {
      width: `${pw}cm`, minHeight: `${ph}cm`, padding: `${m.t}cm ${m.r}cm ${m.b}cm ${m.l}cm`,
      fontFamily: lib.themes.cssFont(theme.fonts.body), color: theme.colors.text, background: theme.colors.background,
      lineHeight: theme.id === 'academic' ? '1.5' : '1.4'
    });
    page.style.setProperty('--dd-head', lib.themes.cssFont(theme.fonts.heading));
    page.style.setProperty('--dd-primary', theme.colors.primary);
    page.style.setProperty('--dd-line', theme.colors.line);
    page.style.setProperty('--dd-surface', theme.colors.surface);
    page.style.setProperty('--dd-page-h', `${ph}cm`);
  }

  function paintStatus() {
    const text = page.innerText ?? page.textContent ?? '';
    const words = (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
    status.textContent = t('docs.doc.words', { n: fmtNumber(words), c: fmtNumber(text.replace(/\s/g, '').length) });
  }

  const exec = (cmd, val = null) => { page.focus(); record(); try { document.execCommand(cmd, false, val); } catch { /* old engines */ } changed(); };

  /** The block (direct child of the page, or the list item) holding the caret. */
  function currentBlock() {
    const sel = document.getSelection?.();
    let n = sel?.anchorNode;
    if (!n || !page.contains(n)) return null;
    if (n.nodeType === 3) n = n.parentNode;
    while (n && n !== page && n.parentNode !== page && n.tagName !== 'LI' && n.tagName !== 'TD' && n.tagName !== 'TH') n = n.parentNode;
    return n === page ? null : n;
  }

  function setStyle(style) {
    page.focus();
    record();
    let b = currentBlock();
    if (!b || ['LI', 'TD', 'TH', 'TABLE', 'UL', 'OL', 'HR'].includes(b.tagName)) return;
    const tag = /^h[1-6]$/.test(style) ? style.toUpperCase() : style === 'quote' ? 'BLOCKQUOTE' : style === 'code' ? 'PRE' : 'P';
    const el = document.createElement(tag);
    if (style === 'title' || style === 'subtitle') el.dataset.style = style;
    if (b.style?.textAlign) el.style.textAlign = b.style.textAlign;
    while (b.firstChild) el.append(b.firstChild);
    if (!el.firstChild) el.append(document.createElement('br'));
    b.replaceWith(el);
    b = el;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(r);
    changed();
    syncBar();
  }

  /** The paragraphs the selection touches (direct children of the page that hold text). */
  function selectedParas() {
    const sel = document.getSelection?.();
    const out = [];
    const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
    for (const p of page.querySelectorAll(':scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > blockquote')) {
      if (r ? r.intersectsNode?.(p) ?? p.contains(r.startContainer) : false) out.push(p);
    }
    if (!out.length) { const b = currentBlock(); if (b && b.parentNode === page && b.tagName !== 'TABLE') out.push(b); }
    return out;
  }

  /** Line spacing (a multiple) for the selected paragraphs. */
  function setLine(v) {
    page.focus();
    record();
    for (const p of selectedParas()) p.style.lineHeight = v === '1.15' ? '' : v;
    changed();
  }

  /** The first line indent (1.25 cm, the ABNT size) on or off for the selected paragraphs. */
  function toggleIndent() {
    page.focus();
    record();
    const ps = selectedParas();
    const on = !ps.every((p) => p.style.textIndent);
    for (const p of ps) p.style.textIndent = on ? '1.25cm' : '';
    changed();
  }

  /** Wraps the selected text in a span with a style (font or size); a caret alone changes nothing. */
  function styleSelection(css) {
    page.focus();
    const sel = document.getSelection?.();
    if (!sel?.rangeCount || sel.isCollapsed) { o.notify?.(t('docs.doc.selectFirst')); return; }
    const r = sel.getRangeAt(0);
    if (!page.contains(r.commonAncestorContainer)) return;
    record();
    const span = document.createElement('span');
    Object.assign(span.style, css);
    span.append(r.extractContents());
    // Inner spans lose the same property so the new one wins.
    for (const inner of span.querySelectorAll('span, font')) for (const k of Object.keys(css)) inner.style[k] = '';
    r.insertNode(span);
    sel.removeAllRanges();
    const nr = document.createRange();
    nr.selectNodeContents(span);
    sel.addRange(nr);
    changed();
  }

  /** Header, footer and page numbers in a small dialog. */
  function headerFooter() {
    const text = (runs) => (runs || []).map((x) => x.text).join('');
    const head = h('input', { class: 'dd-hf-in', type: 'text', value: text(M.header), ta: 'docs.doc.header' });
    const foot = h('input', { class: 'dd-hf-in', type: 'text', value: text(M.footer), ta: 'docs.doc.footer' });
    const nums = choice('docs.doc.pageNumbers', [['', t('docs.doc.pgnum.none')], ['top-right', t('docs.doc.pgnum.topRight')], ['bottom-center', t('docs.doc.pgnum.bottomCenter')]], M.page.numbers || '', () => {});
    const save = h('button', { type: 'button', class: 'dc-btn dc-btn-p', tx: 'docs.doc.hfSave' });
    const row = (key, input) => h('label', { class: 'dd-hf-row' }, h('span', { tx: key }), input);
    const body = h('div', { class: 'dd-hf' }, row('docs.doc.header', head), row('docs.doc.footer', foot), row('docs.doc.pageNumbers', nums), h('div', { class: 'dd-hf-acts' }, save));
    for (const i of [head, foot]) i.addEventListener('keydown', (e) => e.stopPropagation());
    const dlg = openDialog({ titleKey: 'docs.doc.headerFooter', body });
    save.addEventListener('click', () => {
      record();
      const runs = (v) => (v.trim() ? [{ text: v.trim() }] : undefined);
      // Formatting of an imported header is kept while its text stays the same.
      if (head.value !== text(M.header)) { if (runs(head.value)) M.header = runs(head.value); else delete M.header; }
      if (foot.value !== text(M.footer)) { if (runs(foot.value)) M.footer = runs(foot.value); else delete M.footer; }
      if (nums.value) M.page.numbers = nums.value; else delete M.page.numbers;
      dlg.close();
      paintHf();
      changed();
    });
  }

  /** The header and footer shown at the top and bottom of the page (not editable in place). */
  const hfTop = h('div', { class: 'dd-hf-show dd-hf-top', 'aria-hidden': 'true' });
  const hfBottom = h('div', { class: 'dd-hf-show dd-hf-bottom', 'aria-hidden': 'true' });
  function paintHf() {
    const text = (runs) => (runs || []).map((x) => x.text).join('');
    hfTop.textContent = [text(M.header), M.page.numbers === 'top-right' ? '1' : ''].filter(Boolean).join('    ');
    hfBottom.textContent = [text(M.footer), M.page.numbers === 'bottom-center' ? '1' : ''].filter(Boolean).join('    ');
    hfTop.hidden = !hfTop.textContent;
    hfBottom.hidden = !hfBottom.textContent;
    hfTop.classList.toggle('right', M.page.numbers === 'top-right' && !text(M.header));
  }

  function insertNode(node) {
    page.focus();
    record();
    const b = currentBlock();
    const top = b ? (b.tagName === 'LI' || b.tagName === 'TD' || b.tagName === 'TH' ? b.closest('ul,ol,table') : b) : null;
    let anchor = top;
    while (anchor && anchor.parentNode !== page) anchor = anchor.parentNode;
    if (anchor) anchor.after(node); else page.append(node);
    const after = document.createElement('p');
    after.append(document.createElement('br'));
    if (!node.nextSibling) node.after(after);
    changed();
  }

  function insertTable(rows = 3, cols = 3) {
    insertNode(blocksToDom([{ t: 'table', header: true, rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ runs: [] }))) }]).firstChild);
  }

  function tableOp(op) {
    const cell = currentBlock();
    if (!cell || (cell.tagName !== 'TD' && cell.tagName !== 'TH')) return;
    record();
    const tr = cell.parentNode;
    const table = cell.closest('table');
    const idx = [...tr.children].indexOf(cell);
    const empty = (tag) => { const c = document.createElement(tag); c.append(document.createElement('br')); return c; };
    if (op === 'row') { const n = document.createElement('tr'); for (let i = 0; i < tr.children.length; i++) n.append(empty('td')); tr.after(n); }
    if (op === 'col') for (const r of table.querySelectorAll('tr')) { const ref = r.children[idx]; if (ref) ref.after(empty(ref.tagName)); }
    if (op === 'delrow') { if (table.querySelectorAll('tr').length > 1) tr.remove(); else table.remove(); }
    if (op === 'delcol') { if (tr.children.length > 1) for (const r of table.querySelectorAll('tr')) r.children[idx]?.remove(); else table.remove(); }
    changed();
  }

  async function insertImage() {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!f) return;
    const src = await fileDataUrl(f);
    const p = document.createElement('p');
    p.className = 'dd-imgp';
    p.style.textAlign = 'center';
    const img = document.createElement('img');
    img.src = src;
    img.alt = f.name.replace(/\.[^.]+$/, '');
    img.style.width = '320px';
    p.append(img);
    insertNode(p);
  }

  function setPage(patch) {
    record();
    Object.assign(M.page, patch);
    applyPage();
    changed();
    syncBar();
  }

  function abnt() {
    record();
    M.theme = 'academic';
    M.page = { ...M.page, size: 'A4', landscape: false, margins: { ...MARGINS.abnt } };
    // ABNT NBR 14724: body text justified, 1.5 line spacing, 1.25 cm first line indent, page numbers top right.
    for (const p of page.querySelectorAll(':scope > p:not([data-style]):not(.dd-imgp)')) { p.style.textAlign = 'justify'; p.style.lineHeight = '1.5'; p.style.textIndent = '1.25cm'; }
    M.page.numbers = 'top-right';
    paintHf();
    applyPage();
    changed();
    syncBar();
  }

  /* toolbar */
  const fontSel = choice('docs.doc.font', [['', t('docs.doc.fontPick')], ...FONTS.map((f) => [f, f])], '', (v) => { if (v) styleSelection({ fontFamily: v }); fontSel.value = ''; }, 'dc-sel-w');
  const fontSizeSel = choice('docs.doc.fontSize', [['', t('docs.doc.sizePick')], ...SIZES.map((n) => [String(n), String(n)])], '', (v) => { if (v) styleSelection({ fontSize: `${v}pt` }); fontSizeSel.value = ''; }, 'dc-sel-s');
  const lineSel = choice('docs.doc.line', LINES.map((v) => [v, t('docs.doc.lineN', { n: v })]), '1.15', (v) => setLine(v), 'dc-sel-s');
  const styleSel = choice('docs.doc.style', STYLES.map((s) => [s, t(`docs.doc.style.${s}`)]), 'normal', (v) => setStyle(v), 'dc-sel-w');
  const sizeSel = choice('docs.doc.pageSize', [['A4', 'A4'], ['Letter', t('docs.doc.letter')]], M.page.size, (v) => setPage({ size: v }));
  const orientSel = choice('docs.doc.orientation', [['0', t('docs.doc.portrait')], ['1', t('docs.doc.landscape')]], M.page.landscape ? '1' : '0', (v) => setPage({ landscape: v === '1' }));
  const marginSel = choice('docs.doc.margins', [['normal', t('docs.doc.m.normal')], ['abnt', t('docs.doc.m.abnt')], ['narrow', t('docs.doc.m.narrow')], ['custom', t('docs.doc.m.custom')]], marginName(M.page.margins), (v) => { if (MARGINS[v]) setPage({ margins: { ...MARGINS[v] } }); });
  const themeSel = choice('docs.theme', lib.themes.THEMES.map((x) => [x.id, x.name]), typeof M.theme === 'string' ? M.theme : M.theme?.id, (v) => { record(); M.theme = v; applyPage(); changed(); });
  const marks = {
    b: tb('bold', 'docs.doc.bold', () => exec('bold'), { toggle: true }),
    i: tb('italic', 'docs.doc.italic', () => exec('italic'), { toggle: true }),
    u: tb('underline', 'docs.doc.underline', () => exec('underline'), { toggle: true }),
    s: tb('strike', 'docs.doc.strike', () => exec('strikeThrough'), { toggle: true })
  };
  bar.append(
    tb('undo', 'docs.undo', doUndo), tb('redo', 'docs.redo', doRedo), sep(),
    styleSel, sep(),
    marks.b, marks.i, marks.u, marks.s,
    colorWell('docs.doc.color', '#000000', (c) => exec('foreColor', c)), sep(),
    tb('align-left', 'docs.align.left', () => exec('justifyLeft')), tb('align-center', 'docs.align.center', () => exec('justifyCenter')),
    tb('align-right', 'docs.align.right', () => exec('justifyRight')), tb('align-justify', 'docs.align.justify', () => exec('justifyFull')), sep(),
    tb('list', 'docs.doc.bullets', () => exec('insertUnorderedList')), tb('listnum', 'docs.doc.numbers', () => exec('insertOrderedList')), sep(),
    fontSel, fontSizeSel, lineSel,
    tb('arrow', 'docs.doc.indent', toggleIndent), sep(),
    tb('table', 'docs.doc.table', (e) => popMenu(e.currentTarget, [
      { label: t('docs.doc.table.insert'), glyph: 'table', run: () => insertTable() },
      { label: t('docs.doc.table.row'), glyph: 'plus', run: () => tableOp('row') },
      { label: t('docs.doc.table.col'), glyph: 'plus', run: () => tableOp('col') },
      { label: t('docs.doc.table.delrow'), glyph: 'trash', run: () => tableOp('delrow') },
      { label: t('docs.doc.table.delcol'), glyph: 'trash', run: () => tableOp('delcol') }
    ])),
    tb('image', 'docs.image', insertImage),
    tb('more', 'docs.doc.insert', (e) => popMenu(e.currentTarget, [
      { label: t('docs.doc.pagebreak'), run: () => insertNode(blocksToDom([{ t: 'pagebreak' }]).firstChild) },
      { label: t('docs.doc.hr'), run: () => insertNode(document.createElement('hr')) },
      { label: t('docs.doc.toc'), run: () => insertNode(blocksToDom([{ t: 'toc' }], t('docs.doc.tocLabel')).firstChild) }
    ])), sep(),
    sizeSel, orientSel, marginSel, themeSel,
    h('button', { type: 'button', class: 'dc-btn', tx: 'docs.doc.headerFooter', on: { click: headerFooter } }),
    h('button', { type: 'button', class: 'dc-btn', tx: 'docs.doc.abnt', title: t('docs.doc.abntHelp'), on: { click: abnt } }));

  function syncBar() {
    const b = currentBlock();
    if (b) {
      const tag = b.tagName;
      styleSel.value = /^H[1-3]$/.test(tag) ? tag.toLowerCase() : tag === 'BLOCKQUOTE' ? 'quote' : tag === 'PRE' ? 'code' : b.dataset?.style || 'normal';
      lineSel.value = LINES.includes(b.style?.lineHeight) ? b.style.lineHeight : '1.15';
    }
    for (const [k, cmd] of [['b', 'bold'], ['i', 'italic'], ['u', 'underline'], ['s', 'strikeThrough']]) {
      let on = false;
      try { on = document.queryCommandState?.(cmd) || false; } catch { /* not supported */ }
      marks[k].setAttribute('aria-pressed', String(!!on));
    }
    sizeSel.value = M.page.size;
    orientSel.value = M.page.landscape ? '1' : '0';
    marginSel.value = marginName(M.page.margins);
    themeSel.value = typeof M.theme === 'string' ? M.theme : M.theme?.id || '';
  }

  page.addEventListener('input', () => changed());
  page.addEventListener('keyup', syncBar);
  page.addEventListener('mouseup', syncBar);
  page.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); return; }
      if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(); return; }
      if (k === 'b' || k === 'i' || k === 'u') { e.preventDefault(); exec({ b: 'bold', i: 'italic', u: 'underline' }[k]); return; }
    }
    if (e.key === 'Tab') {
      const b = currentBlock();
      if (b?.tagName === 'LI') { e.preventDefault(); exec(e.shiftKey ? 'outdent' : 'indent'); }
      else if (b && (b.tagName === 'TD' || b.tagName === 'TH')) {
        e.preventDefault();
        const cells = [...b.closest('table').querySelectorAll('td,th')];
        const next = cells[cells.indexOf(b) + (e.shiftKey ? -1 : 1)];
        if (next) { const r = document.createRange(); r.selectNodeContents(next); r.collapse(false); document.getSelection().removeAllRanges(); document.getSelection().addRange(r); }
      }
    }
  });
  // Pasted text comes in plain (no foreign styles or scripts), keeping line breaks.
  page.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    exec('insertText', text);
  });

  try { document.execCommand('styleWithCSS', false, false); document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* fine */ }
  scroll.append(h('div', { class: 'dd-sheet' }, hfTop, page, hfBottom));
  paintHf();
  clear(page);
  page.append(blocksToDom(M.blocks, t('docs.doc.tocLabel')));
  if (!page.firstChild) page.append(h('p', {}, h('br')));
  applyPage();
  paintStatus();
  last = snapshot();
  syncBar();

  return {
    model() {
      const blocks = domToBlocks(page);
      return lib.model.normDoc({ ...M, blocks });
    },
    focus() { page.focus(); },
    dispose() { clearTimeout(timer); }
  };
}
