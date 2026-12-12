// PDF for the three editor models, through the PDF writer of the files area (src/files/pdf.js): documents
// keep headings, title and subtitle, lists with levels, tables, images, quotes, code, rules, page breaks, the
// table of contents, page size, orientation, margins and the theme font; workbooks print one table per sheet
// with the computed values (wide sheets on a landscape page); decks print one 16:9 (or 4:3) page per slide
// with backgrounds, shapes, text boxes, pictures, tables and charts as tables. Isomorphic (no node: imports).
import { documentPdf, Layout, mergeTheme, CM, PAGE_SIZES } from '../files/pdf.js';
import { blockImage } from '../files/util.js';
import { normDoc, normBook, normDeck, runsToMarkdown, runsText, parasText } from './model.js';
import { themeById, pdfFamily } from './themes.js';
import { createCalc, displayValue, parseAddr, addr } from './formula.js';
import { usedSize } from './csv.js';

const HEAD = { title: 1, subtitle: 2, h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };

/** The files area's document blocks for a document model (lists nested by level). */
export function docBlocks(d) {
  const out = [];
  let list = null; // { stack: [{ block, level }] }
  const endList = () => { list = null; };
  for (const b of d.blocks) {
    if (b.t === 'p' && b.list) {
      const level = Math.max(0, Math.min(8, b.list.level || 0));
      const ordered = b.list.type === 'number';
      const item = { text: runsToMarkdown(b.runs) || ' ' };
      if (!list) { const block = { type: 'list', ordered, items: [] }; out.push(block); list = { stack: [{ block, level: 0 }] }; }
      while (list.stack.length > 1 && list.stack[list.stack.length - 1].level > level) list.stack.pop();
      let top = list.stack[list.stack.length - 1];
      if (level > top.level && top.block.items.length) {
        const parent = top.block.items[top.block.items.length - 1];
        const child = { type: 'list', ordered, items: [] };
        (parent.children ||= []).push(child);
        top = { block: child, level };
        list.stack.push(top);
      }
      top.block.items.push(item);
      continue;
    }
    endList();
    if (b.t === 'p') {
      const text = runsToMarkdown(b.runs);
      if (HEAD[b.style]) out.push({ type: 'heading', level: HEAD[b.style], text: text || ' ', ...(b.style === 'title' || b.style === 'subtitle' ? { toc: false } : {}) });
      else if (b.style === 'quote') out.push({ type: 'quote', blocks: [{ type: 'paragraph', text }] });
      else if (b.style === 'code') out.push({ type: 'code', text: runsText(b.runs) });
      else out.push({ type: 'paragraph', text: text || ' ', ...(b.align ? { align: b.align === 'both' ? 'justify' : b.align } : {}), ...(b.line > 0 ? { lineSpacing: b.line } : {}), ...(b.indent > 0 ? { indentFirst: b.indent } : {}) });
    } else if (b.t === 'table') {
      const rows = b.rows.map((r) => r.map((c) => runsToMarkdown(c.runs)));
      out.push(b.header && rows.length > 1 ? { type: 'table', header: rows[0], rows: rows.slice(1) } : { type: 'table', rows });
    } else if (b.t === 'image') out.push({ type: 'image', src: b.src, alt: b.alt || '', ...(b.w ? { width: b.w / CM } : {}) });
    else if (b.t === 'pagebreak') out.push({ type: 'pagebreak' });
    else if (b.t === 'hr') out.push({ type: 'hr' });
    else if (b.t === 'toc') out.push({ type: 'toc' });
  }
  return out;
}

const pageOf = (size, landscape) => {
  const [w, h] = PAGE_SIZES[size] || PAGE_SIZES.A4;
  return landscape ? [h, w] : [w, h];
};

/**
 * A PDF of a document model.
 * @returns {{ bytes: Uint8Array, pages: number, notes: string[] }}
 */
export function docPdf(model, o = {}) {
  const d = normDoc(model);
  const theme = themeById(o.theme || d.theme);
  const m = d.page.margins;
  const justify = d.blocks.filter((b) => b.t === 'p' && !b.style).every((b) => b.align === 'justify' || b.align === 'both') && d.blocks.some((b) => b.t === 'p' && !b.style);
  const t = mergeTheme({
    font: pdfFamily(theme.fonts.body), page: pageOf(d.page.size, d.page.landscape),
    margins: { top: m.t, right: m.r, bottom: m.b, left: m.l },
    ...(justify ? { paragraph: { align: 'justify' } } : {}),
    ...(d.page.numbers === 'top-right' ? { pageNumbers: { position: 'top-right', size: 10 } } : {})
  });
  return documentPdf({ title: d.title, blocks: docBlocks(d) }, { theme: t, tocTitle: o.tocTitle });
}

/** The shown text of every used cell of a sheet as rows (formulas computed, number formats applied). */
export function sheetRows(book, sheet, calc = createCalc(book)) {
  const { rows, cols } = usedSize(sheet);
  const out = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const cell = sheet.cells[addr(c, r)];
      if (!cell) { row.push(''); continue; }
      const v = cell.f ? calc.value(sheet, addr(c, r)) : cell.v;
      row.push(String(displayValue(v, cell.s?.fmt) ?? ''));
    }
    out.push(row);
  }
  return out;
}

/** A PDF of a workbook model: one table per sheet. */
export function bookPdf(model) {
  const b = normBook(model);
  const calc = createCalc(b);
  const blocks = [];
  let wide = false;
  b.sheets.forEach((sh, i) => {
    const rows = sheetRows(b, sh, calc);
    if ((rows[0]?.length || 0) > 6) wide = true;
    if (i) blocks.push({ type: 'pagebreak' });
    blocks.push({ type: 'heading', level: 2, text: sh.name.replace(/([\\`*_[\]])/g, '\\$1') });
    const esc = (s) => s.replace(/([\\`*_[\]|])/g, '\\$1');
    if (rows.length) blocks.push(rows.length > 1 ? { type: 'table', header: rows[0].map(esc), rows: rows.slice(1).map((r) => r.map(esc)) } : { type: 'table', rows: rows.map((r) => r.map(esc)) });
  });
  const t = mergeTheme({ page: pageOf('A4', wide), margins: { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 }, size: 9 });
  return documentPdf({ title: b.title, blocks }, { theme: t });
}

const rgb = (hex, d = 0) => (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : d);

/** A PDF of a deck model: one page per slide, the slide drawn at 0.75 pt per deck pixel. */
export function deckPdf(model) {
  const d = normDeck(model);
  const theme = themeById(d.theme);
  const k = 0.75;
  const W = d.size.w * k;
  const H = d.size.h * k;
  const L = new Layout({ page: [W, H], margins: { top: 0, right: 0, bottom: 0, left: 0 }, font: pdfFamily(theme.fonts.body), pageNumbers: null });
  const box = (e) => ({ x: e.x * k, y: H - (e.y + e.h) * k, w: e.w * k, h: e.h * k });
  const text = (e, paras, defSize) => {
    // Lay the paragraphs out inside the box by moving the layout's margins over it for a moment.
    const b = box(e);
    const pad = 6;
    const saved = { ...L.m };
    L.m = { left: b.x + pad, right: W - (b.x + b.w) + pad, top: H - (b.y + b.h) + pad, bottom: Math.max(0, b.y) };
    const heights = paras.map((p) => L.measure(runsOf(p), { size: p.size || e.size || defSize }));
    const total = heights.reduce((a, x) => a + x, 0);
    const inner = b.h - 2 * pad;
    L.y = b.y + b.h - pad - (e.valign === 'middle' ? Math.max(0, (inner - total) / 2) : e.valign === 'bottom' ? Math.max(0, inner - total) : 0);
    L.fresh = true;
    paras.forEach((p, n) => {
      const size = p.size || e.size || defSize;
      const marker = p.bullet === 'number' ? `${n + 1}.` : p.bullet ? '•' : null;
      const indent = (p.level || 0) * 18 + (marker ? 16 : 0);
      const color = rgb(p.runs.find((r) => r.color)?.color, rgb(e.role === 'title' ? theme.colors.primary : theme.colors.text));
      L.paragraph(runsOf(p), { size, align: p.align || 'left', indentLeft: indent, color, ...(marker ? { marker, markerWidth: 14 } : {}), minLines: 1, after: size * 0.3 });
      L.fresh = true; // never break the page inside a slide
    });
    L.m = saved;
  };
  const runsOf = (p) => (p.runs.length ? p.runs.map((r) => ({ text: r.text, b: r.b, i: r.i })) : [{ text: ' ' }]);
  d.slides.forEach((s, i) => {
    if (i) L.newPage();
    const bg = typeof s.bg === 'string' && s.bg.startsWith('#') ? s.bg : theme.colors.background;
    L.rect(0, 0, W, H, { fill: bg });
    for (const e of s.elements) {
      const b = box(e);
      if (e.type === 'shape') {
        if (e.shape === 'line') L.rule(b.x, b.y + b.h, b.x + b.w, b.y, (e.line?.width || 2) * k, rgb(e.line?.color, theme.colors.primary));
        else L.rect(b.x, b.y, b.w, b.h, { fill: rgb(e.fill, theme.colors.primary), ...(e.line?.color ? { stroke: rgb(e.line.color), width: (e.line.width || 1) * k } : {}) });
        if (e.paras?.some((p) => runsText(p.runs).trim())) text(e, e.paras, 18);
      } else if (e.type === 'text') {
        if (e.fill) L.rect(b.x, b.y, b.w, b.h, { fill: rgb(e.fill, 0.95) });
        text(e, e.paras, e.role === 'title' ? 32 : 18);
      } else if (e.type === 'image') {
        const img = blockImage({ src: e.src });
        const xo = img && L.imageObject(img.data, img.info);
        if (xo) L.op(`q ${b.w.toFixed(2)} 0 0 ${b.h.toFixed(2)} ${b.x.toFixed(2)} ${b.y.toFixed(2)} cm /${xo.key} Do Q`);
        else L.rect(b.x, b.y, b.w, b.h, { stroke: 0.6 });
      } else if (e.type === 'table' || e.type === 'chart') {
        const rows = e.type === 'table'
          ? e.rows.map((r) => r.map((c) => runsText(c.runs)))
          : [['', ...e.series.map((x) => x.name)], ...e.categories.map((c, j) => [c, ...e.series.map((x) => String(x.values[j] ?? ''))])];
        const saved = { ...L.m };
        L.m = { left: b.x, right: W - (b.x + b.w), top: H - (b.y + b.h), bottom: 0 };
        L.y = b.y + b.h;
        L.fresh = true;
        if (e.type === 'chart' && e.title) L.paragraph([{ text: e.title, b: true }], { size: 12, minLines: 1, after: 4 });
        L.table(rows.map((r) => r.map((c) => [{ text: c }])), { header: e.type === 'chart' || !!e.header, size: 10 });
        L.m = saved;
        L.fresh = true;
      }
    }
  });
  return { bytes: L.toPdf({ title: d.title }), pages: L.pages.length, notes: [] };
}

/** A PDF of any model. */
export function modelPdf(model, o = {}) {
  if (model?.kind === 'sheet') return bookPdf(model);
  if (model?.kind === 'deck') return deckPdf(model);
  return docPdf(model, o);
}

export { parseAddr, parasText };
