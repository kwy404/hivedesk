// The spreadsheet editor: a grid of cells with the formula engine of src/docs/formula.js (the same file the
// engine and the XLSX writer use, so what you see is what the file computes), a formula bar, keyboard moves like
// a spreadsheet program, bold, italic, underline, alignment, text and fill colors, number formats, column and
// row resizing by dragging the header edges, inserting and deleting rows and columns (formulas follow), sheets,
// copy and paste (formulas shift like in Excel), AutoSum, undo and redo, charts drawn from a selected range,
// sort, a column filter, merged cells, the fill handle at the corner of the selection, function name hints,
// frozen rows and columns (they stay in view while the rest scrolls) and conditional formatting (cells that meet a
// rule get a color, plus color scales and data bars; kept in the XLSX file).
import { h, clear } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { tb, choice, colorWell, sep, clamp, popMenu } from './common.js';
import { place } from '../js/position.js';
import { sortRange, fillRange, mergeRange, unmergeRange, mergeBoxes, columnValues, hiddenRows, functionHints, condStyles, COND_RULES, COND_LOOKS } from './sheet-ops.js';

const HEAD_H = 22;
const HEAD_W = 44;
const FORMATS = ['General', '0', '0.00', '#,##0.00', '0%', '0.00%', 'R$ #,##0.00', '$#,##0.00', 'dd/mm/yyyy', 'yyyy-mm-dd'];
const CHARTS = ['col', 'bar', 'line', 'area', 'pie'];

/** The decimal and group marks of the app language (1.234,5 in Portuguese, 1,234.5 in English). */
function numberMarks() {
  try {
    const parts = new Intl.NumberFormat(locale()).formatToParts(1234.5);
    return { decimal: parts.find((p) => p.type === 'decimal')?.value || '.', group: parts.find((p) => p.type === 'group')?.value ?? ',' };
  } catch { return { decimal: '.', group: ',' }; }
}

/** An SVG chart of chart series ({ categories: { values }, series: [{ name, values }] }). */
export function chartSvg(type, data, colors, w, hgt, ink = 'currentColor') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(hgt));
  svg.setAttribute('role', 'img');
  const el = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); if (text != null) e.textContent = text; svg.append(e); return e; };
  const cats = data.categories.values;
  const series = data.series;
  const color = (i) => colors[i % colors.length];
  if (!series.length || !cats.length) return svg;
  if (type === 'pie') {
    const vals = series[0].values.map((v) => Math.max(0, v));
    const sum = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = Math.min(w * 0.38, hgt / 2);
    const cy = hgt / 2;
    const r = Math.min(cx, cy) - 8;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / sum) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
      el('path', { d: vals.length === 1 ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0` : `M ${cx} ${cy} L ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)} Z`, fill: color(i), stroke: '#ffffff', 'stroke-width': 1 });
      a0 = a1;
    });
    cats.slice(0, 10).forEach((c, i) => {
      el('rect', { x: cx * 2 + 8, y: 12 + i * 18, width: 10, height: 10, fill: color(i) });
      el('text', { x: cx * 2 + 24, y: 21 + i * 18, 'font-size': 11, fill: ink }, String(c).slice(0, 18));
    });
    return svg;
  }
  const all = series.flatMap((s) => s.values);
  const hi = Math.max(0, ...all);
  const lo = Math.min(0, ...all);
  const span = hi - lo || 1;
  const L = 36;
  const R = 8;
  const T = 8;
  const B = 34;
  const pw = w - L - R;
  const ph = hgt - T - B;
  const horiz = type === 'bar';
  const y = (v) => T + ph - ((v - lo) / span) * ph;
  const x = (v) => L + ((v - lo) / span) * pw;
  // grid lines and value labels
  for (let k = 0; k <= 4; k++) {
    const v = lo + (span * k) / 4;
    const label = Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v * 100) / 100);
    if (horiz) { el('line', { x1: x(v), x2: x(v), y1: T, y2: T + ph, stroke: ink, 'stroke-opacity': 0.15 }); el('text', { x: x(v), y: hgt - 20, 'font-size': 10, 'text-anchor': 'middle', fill: ink }, label); } else { el('line', { x1: L, x2: L + pw, y1: y(v), y2: y(v), stroke: ink, 'stroke-opacity': 0.15 }); el('text', { x: L - 4, y: y(v) + 3, 'font-size': 10, 'text-anchor': 'end', fill: ink }, label); }
  }
  const n = cats.length;
  const band = (horiz ? ph : pw) / n;
  if (type === 'line' || type === 'area') {
    series.forEach((s, i) => {
      const pts = s.values.map((v, j) => `${(L + band * (j + 0.5)).toFixed(1)},${y(v).toFixed(1)}`);
      if (type === 'area') el('polygon', { points: `${L + band * 0.5},${y(lo)} ${pts.join(' ')} ${L + band * (n - 0.5)},${y(lo)}`, fill: color(i), 'fill-opacity': 0.35 });
      el('polyline', { points: pts.join(' '), fill: 'none', stroke: color(i), 'stroke-width': 2 });
    });
  } else {
    const bw = (band * 0.75) / series.length;
    series.forEach((s, i) => s.values.forEach((v, j) => {
      const a = band * j + band * 0.125 + bw * i;
      if (horiz) el('rect', { x: x(Math.min(0, v)), y: T + a, width: Math.abs(x(v) - x(0)), height: bw, fill: color(i) });
      else el('rect', { x: L + a, y: y(Math.max(0, v)), width: bw, height: Math.abs(y(v) - y(0)), fill: color(i) });
    }));
  }
  cats.forEach((c, j) => {
    const s = String(c).slice(0, 10);
    if (horiz) el('text', { x: L - 4, y: T + band * (j + 0.5) + 3, 'font-size': 10, 'text-anchor': 'end', fill: ink }, s);
    else if (n <= 16 || j % Math.ceil(n / 16) === 0) el('text', { x: L + band * (j + 0.5), y: hgt - 20, 'font-size': 10, 'text-anchor': 'middle', fill: ink }, s);
  });
  series.slice(0, 6).forEach((s, i) => {
    el('rect', { x: L + i * 90, y: hgt - 11, width: 9, height: 9, fill: color(i) });
    el('text', { x: L + i * 90 + 13, y: hgt - 3, 'font-size': 10, fill: ink }, String(s.name).slice(0, 12));
  });
  return svg;
}

/**
 * Mounts the spreadsheet editor.
 * @param {HTMLElement} host
 * @param {{ model: object, lib: object, onChange: () => void }} o
 */
export function mountSheet(host, o) {
  const { lib } = o;
  const F = lib.formula;
  const B = structuredClone(o.model);
  let si = 0;
  let calc = F.createCalc(B);
  const S = { c: 0, r: 0, c2: 0, r2: 0, editing: null, dragging: false, filling: null, filter: null };
  const loc = numberMarks();
  const undo = [];
  const redo = [];
  let clip = null;

  const sheet = () => B.sheets[si];
  const IX = { tr: [], td: [], rh: [], ch: [] };
  const tdAt = (c, r) => IX.td[r]?.[c] || null;
  const colW = (c) => { const v = sheet().cols[c]; return v ? Math.round(v * 7 + 5) : 72; };
  const rowH = (r) => { const v = sheet().rows[r]; return v ? Math.round((v * 4) / 3) : 22; };
  const size = () => {
    const u = usedOf(sheet());
    return { rows: Math.max(40, u.rows + 15, S.r2 + 5), cols: Math.max(12, u.cols + 3, S.c2 + 2) };
  };
  function usedOf(sh) {
    let rows = 0;
    let cols = 0;
    for (const k of Object.keys(sh.cells)) { const p = F.parseAddr(k); if (p) { rows = Math.max(rows, p.r + 1); cols = Math.max(cols, p.c + 1); } }
    for (const ch of sh.charts || []) { rows = Math.max(rows, ch.at.r + 12); cols = Math.max(cols, ch.at.c + 6); }
    return { rows, cols };
  }

  /* layout */
  const addrBox = h('input', { class: 'ds-addr', ta: 'docs.sheet.cell', on: { change: () => { const p = F.parseAddr(addrBox.value.trim().toUpperCase()); if (p) select(p.c, p.r); } } });
  const hints = h('div', { class: 'ds-hints', role: 'listbox', ta: 'docs.sheet.hints' });
  const fx = h('input', { class: 'ds-fx', ta: 'docs.sheet.formula', spellcheck: false, on: {
    input: () => showHints(fx),
    blur: () => setTimeout(() => clear(hints), 150),
    keydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(fx.value); move(0, 1); grid.focus(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); paintFx(); grid.focus(); }
    }
  } });
  const bar = h('div', { class: 'dc-bar', role: 'toolbar', ta: 'docs.sheet.toolbar' });
  const fxRow = h('div', { class: 'ds-fxrow' }, addrBox, h('span', { class: 'ds-fxl', text: 'fx' }), fx, hints);
  const fillHandle = h('div', { class: 'ds-fh', ta: 'docs.sheet.fillHandle', title: t('docs.sheet.fillHandle'), on: { pointerdown: (e) => fillStart(e) } });
  const filterNote = h('button', { type: 'button', class: 'ds-filter-note', hidden: true, on: { click: () => { S.filter = null; paintCells(); } } });
  const table = h('table', { class: 'ds-table', role: 'grid' });
  const layer = h('div', { class: 'ds-charts' });
  const grid = h('div', { class: 'ds-grid', tabindex: '0', ta: 'docs.sheet.grid' }, table, layer, fillHandle);
  const tabs = h('div', { class: 'ds-tabs', role: 'tablist' });
  host.append(bar, fxRow, filterNote, grid, tabs);

  /** Function names matching what is typed after "=", shown under the formula bar; a click completes it. */
  function showHints(input) {
    clear(hints);
    const names = functionHints(F, input.value.slice(0, input.selectionStart ?? input.value.length));
    for (const n of names) {
      hints.append(h('button', { type: 'button', class: 'ds-hint', role: 'option', text: n, on: {
        mousedown: (e) => e.preventDefault(),
        click: () => {
          const end = input.selectionStart ?? input.value.length;
          const head = input.value.slice(0, end).replace(/[A-Za-z][A-Za-z0-9.]*$/, `${n}(`);
          input.value = head + input.value.slice(end);
          input.setSelectionRange?.(head.length, head.length);
          if (input !== fx) fx.value = input.value;
          clear(hints);
          input.focus();
        }
      } }));
    }
  }

  /* undo */
  const snap = () => JSON.stringify({ sheets: B.sheets, si });
  function before() { undo.push(snap()); if (undo.length > 100) undo.shift(); redo.length = 0; }
  function back(from, to) {
    if (!from.length) return;
    to.push(snap());
    const s = JSON.parse(from.pop());
    B.sheets = s.sheets;
    si = Math.min(s.si, B.sheets.length - 1);
    changed(true);
  }

  function changed(structure = false) {
    calc = F.createCalc(B);
    if (structure) render(); else paintCells();
    o.onChange();
  }

  /* cells */
  function cellText(c, r) {
    const cell = sheet().cells[F.addr(c, r)];
    if (!cell) return { text: '', num: false };
    const v = cell.f ? calc.value(sheet(), F.addr(c, r)) : cell.v;
    return { text: F.displayValue(v, cell.s?.fmt, loc), num: typeof v === 'number', err: F.isErr(v) };
  }

  function paintCell(td, c, r) {
    const cell = sheet().cells[F.addr(c, r)];
    const { text, num, err } = cellText(c, r);
    td.textContent = text;
    const s = cell?.s || {};
    td.style.fontWeight = s.b ? '600' : '';
    td.style.fontStyle = s.i ? 'italic' : '';
    td.style.textDecoration = s.u ? 'underline' : '';
    td.style.color = s.color || '';
    td.style.backgroundColor = s.fill || '';
    td.style.textAlign = s.align || (num ? 'right' : '');
    td.style.whiteSpace = s.wrap ? 'normal' : '';
    td.classList.toggle('err', !!err);
    // conditional formatting goes over the cell's own look
    const cf = S.cond?.get(F.addr(c, r));
    td.style.backgroundImage = '';
    if (cf) {
      if (cf.fill) td.style.backgroundColor = cf.fill;
      if (cf.color) td.style.color = cf.color;
      if (cf.bold) td.style.fontWeight = '600';
      if (cf.bar != null) { const pct = Math.round(cf.bar * 100); td.style.backgroundImage = `linear-gradient(90deg, ${cf.barColor}99 ${pct}%, transparent ${pct}%)`; }
    }
  }

  function render() {
    const { rows, cols } = size();
    clear(table);
    const cg = h('colgroup', {}, h('col', { style: `width:${HEAD_W}px` }));
    for (let c = 0; c < cols; c++) cg.append(h('col', { style: `width:${colW(c)}px` }));
    const head = h('tr', {}, h('th', { class: 'ds-corner', on: { click: () => { S.c = 0; S.r = 0; S.c2 = cols - 1; S.r2 = rows - 1; paintSel(); } } }));
    for (let c = 0; c < cols; c++) {
      head.append(h('th', { class: 'ds-ch', dataset: { c }, on: { pointerdown: (e) => { if (e.target.classList.contains('ds-rz')) return; S.c = c; S.c2 = c; S.r = 0; S.r2 = rows - 1; paintSel(); } } },
        F.colName(c), h('span', { class: 'ds-rz', on: { pointerdown: (e) => resizeStart(e, 'col', c) } })));
    }
    const body = h('tbody');
    IX.tr = [];
    IX.td = [];
    IX.rh = [];
    IX.ch = [...head.children].slice(1);
    for (let r = 0; r < rows; r++) {
      const tr = h('tr', { style: `height:${rowH(r)}px` }, h('th', { class: 'ds-rh', dataset: { r }, on: { pointerdown: (e) => { if (e.target.classList.contains('ds-rz')) return; S.r = r; S.r2 = r; S.c = 0; S.c2 = cols - 1; paintSel(); } } },
        String(r + 1), h('span', { class: 'ds-rz ds-rzr', on: { pointerdown: (e) => resizeStart(e, 'row', r) } })));
      const tds = [];
      for (let c = 0; c < cols; c++) { const td = h('td', { dataset: { c, r } }); tds.push(td); tr.append(td); }
      IX.tr.push(tr);
      IX.td.push(tds);
      IX.rh.push(tr.firstChild);
      body.append(tr);
    }
    table.style.width = `${HEAD_W + [...Array(cols).keys()].reduce((a, c) => a + colW(c), 0)}px`;
    table.append(cg, h('thead', {}, head), body);
    paintCells();
    paintTabs();
    paintCharts();
  }

  function paintCells() {
    try { S.cond = sheet().cond?.length ? condStyles(sheet(), F, calc) : null; } catch { S.cond = null; }
    IX.td.forEach((row, r) => row.forEach((td, c) => { paintCell(td, c, r); td.colSpan = 1; td.rowSpan = 1; td.hidden = false; }));
    // Merged areas: the top left cell spans the area, the others are hidden.
    for (const m of mergeBoxes(sheet(), F)) {
      const top = tdAt(m.c1, m.r1);
      if (!top) continue;
      top.colSpan = m.c2 - m.c1 + 1;
      top.rowSpan = m.r2 - m.r1 + 1;
      for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (c !== m.c1 || r !== m.r1) { const td = tdAt(c, r); if (td) td.hidden = true; }
    }
    // The column filter only hides rows on screen; the file keeps every row.
    const hide = S.filter && S.filter.sheet === si ? hiddenRows(sheet(), F, calc, S.filter, loc) : new Set();
    IX.tr.forEach((tr, r) => { tr.style.display = hide.has(r) ? 'none' : ''; });
    filterNote.hidden = !hide.size;
    if (hide.size) filterNote.textContent = t('docs.sheet.filterOn', { n: hide.size });
    paintFreeze();
    paintSel();
    paintCharts();
  }

  /** Frozen rows and columns stay where they are while the rest of the grid scrolls (sticky cells). */
  function paintFreeze() {
    const fz = sheet().freeze || { rows: 0, cols: 0 };
    const fr = Math.min(fz.rows || 0, IX.tr.length);
    const fc = Math.min(fz.cols || 0, IX.ch.length);
    const lefts = [];
    let x = HEAD_W;
    for (let c = 0; c < fc; c++) { lefts.push(x); x += colW(c); }
    let y = table.tHead?.offsetHeight || HEAD_H;
    IX.tr.forEach((tr, r) => {
      const top = r < fr ? y : null;
      if (r < fr) y += tr.offsetHeight || rowH(r);
      const rh = IX.rh[r];
      if (rh) { rh.style.top = top != null ? `${top}px` : ''; rh.style.zIndex = top != null ? '3' : ''; }
      IX.td[r].forEach((td, c) => {
        const left = c < fc ? lefts[c] : null;
        const stick = top != null || left != null;
        td.style.position = stick ? 'sticky' : '';
        td.style.top = top != null ? `${top}px` : '';
        td.style.left = left != null ? `${left}px` : '';
        td.style.zIndex = top != null && left != null ? '2' : stick ? '1' : '';
        td.classList.toggle('ds-fz-b', r === fr - 1);
        td.classList.toggle('ds-fz-r', c === fc - 1);
      });
    });
    IX.ch.forEach((th, c) => { th.style.left = c < fc ? `${lefts[c]}px` : ''; th.style.zIndex = c < fc ? '4' : ''; });
  }

  function freezeMenu(anchor) {
    const set = (rows, cols) => { before(); if (rows || cols) sheet().freeze = { rows, cols }; else delete sheet().freeze; changed(true); };
    popMenu(anchor, [
      { label: t('docs.sheet.fz.row'), glyph: 'lock', run: () => set(1, 0) },
      { label: t('docs.sheet.fz.col'), glyph: 'lock', run: () => set(0, 1) },
      { label: t('docs.sheet.fz.here', { cell: F.addr(S.c, S.r) }), glyph: 'lock', run: () => set(S.r, S.c) },
      { label: t('docs.sheet.fz.off'), glyph: 'x', run: () => set(0, 0) }
    ]);
  }

  /** Conditional formatting: the rules of this sheet and a form to add one for the selected range. */
  function condMenu(anchor) {
    document.querySelector('.ds-cf')?.remove();
    const box = h('div', { class: 'dc-menu ds-filter ds-cf', role: 'dialog', ta: 'docs.sheet.cf.title' });
    const close = () => { box.remove(); document.removeEventListener('pointerdown', away, true); };
    const away = (e) => { if (!box.contains(e.target)) close(); };
    const stop = (e) => e.stopPropagation();
    const ruleText = (c) => `${c.range} · ${t(`docs.sheet.cf.r.${c.rule}`)}${c.a != null ? ` ${c.a}` : ''}${c.rule === 'between' && c.b != null ? ` / ${c.b}` : ''}`;
    const list = h('div', { class: 'ds-filter-list' });
    const paintList = () => {
      clear(list);
      const rules = sheet().cond || [];
      if (!rules.length) list.append(h('div', { class: 'ds-filter-row wp-muted', text: t('docs.sheet.cf.none') }));
      rules.forEach((c, i) => list.append(h('div', { class: 'ds-filter-row' },
        h('span', { class: 'ds-cf-sw', style: `background:${c.rule === 'scale' ? `linear-gradient(90deg, ${c.from || '#F8696B'}, ${c.to || '#63BE7B'})` : c.fill || 'transparent'};color:${c.color || 'inherit'}`, text: c.bold ? 'B' : '' }),
        h('span', { class: 'wp-grow', text: ruleText(c) }),
        h('button', { type: 'button', class: 'dc-tb', ta: 'docs.remove', title: t('docs.remove'), on: { click: () => { before(); sheet().cond.splice(i, 1); if (!sheet().cond.length) delete sheet().cond; changed(); paintList(); } } }, h('span', { 'aria-hidden': 'true', text: '×' })))));
    };
    paintList();
    const rangeIn = h('input', { class: 'dc-in ds-cf-in', value: rangeText(), ta: 'docs.sheet.cf.range', on: { keydown: stop } });
    const ruleSel = choice('docs.sheet.cf.rule', COND_RULES.map((k) => [k, t(`docs.sheet.cf.r.${k}`)]), 'gt', () => sync());
    const a = h('input', { class: 'dc-in ds-cf-in', ta: 'docs.sheet.cf.value', placeholder: t('docs.sheet.cf.value'), on: { keydown: stop } });
    const b = h('input', { class: 'dc-in ds-cf-in', ta: 'docs.sheet.cf.value2', placeholder: t('docs.sheet.cf.value2'), on: { keydown: stop } });
    const look = choice('docs.sheet.cf.look', Object.keys(COND_LOOKS).map((k) => [k, t(`docs.sheet.cf.l.${k}`)]), 'red', () => {});
    const sync = () => {
      const r = ruleSel.value;
      a.hidden = !['gt', 'lt', 'between', 'eq', 'ne', 'contains'].includes(r);
      b.hidden = r !== 'between';
      look.hidden = r === 'scale' || r === 'bar';
    };
    sync();
    const add = () => {
      const range = rangeIn.value.trim().toUpperCase().replace(/\$/g, '');
      const [p, q] = range.split(':');
      if (!F.parseAddr(p || '') || (q && !F.parseAddr(q))) { rangeIn.focus(); return; }
      const val = (i) => { const v = i.value.trim(); const n = Number(v.replace(loc.decimal, '.')); return v !== '' && Number.isFinite(n) ? n : v; };
      const rule = { range, rule: ruleSel.value };
      if (!a.hidden) { if (a.value.trim() === '') { a.focus(); return; } rule.a = val(a); }
      if (!b.hidden) { if (b.value.trim() === '') { b.focus(); return; } rule.b = val(b); }
      if (!look.hidden) Object.assign(rule, COND_LOOKS[look.value]);
      before();
      (sheet().cond ||= []).push(rule);
      changed();
      paintList();
    };
    box.append(h('div', { class: 'ds-filter-head', text: t('docs.sheet.cf.title') }), list,
      h('div', { class: 'ds-cf-form' }, rangeIn, ruleSel, a, b, look),
      h('div', { class: 'ds-filter-acts' }, h('button', { type: 'button', class: 'dc-btn dc-btn-p', text: t('docs.sheet.cf.add'), on: { click: add } })));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); grid.focus(); } });
    document.body.append(box);
    place(box, anchor, { placement: 'bottom-start', offset: 4 });
    setTimeout(() => document.addEventListener('pointerdown', away, true));
    rangeIn.focus();
  }

  const range = () => ({ c1: Math.min(S.c, S.c2), r1: Math.min(S.r, S.r2), c2: Math.max(S.c, S.c2), r2: Math.max(S.r, S.r2) });
  const rangeText = () => { const g = range(); const a = F.addr(g.c1, g.r1); const b = F.addr(g.c2, g.r2); return a === b ? a : `${a}:${b}`; };

  function paintSel() {
    const g = range();
    for (const td of table.querySelectorAll('td.sel, td.act')) td.classList.remove('sel', 'act');
    for (const th of table.querySelectorAll('th.on')) th.classList.remove('on');
    for (let r = g.r1; r <= g.r2 && r < IX.tr.length; r++) {
      IX.rh[r]?.classList.add('on');
      for (let c = g.c1; c <= g.c2; c++) IX.td[r][c]?.classList.add('sel');
    }
    for (let c = g.c1; c <= g.c2; c++) IX.ch[c]?.classList.add('on');
    tdAt(S.c, S.r)?.classList.add('act');
    placeHandle();
    addrBox.value = rangeText();
    paintFx();
    syncBar();
  }

  function paintFx() {
    const cell = sheet().cells[F.addr(S.c, S.r)];
    fx.value = !cell ? '' : cell.f ? `=${cell.f}` : cell.v == null ? '' : typeof cell.v === 'number' ? String(cell.v).replace('.', loc.decimal) : String(cell.v);
  }

  function select(c, r, extend = false) {
    const { rows, cols } = size();
    c = clamp(c, 0, cols + 50);
    r = clamp(r, 0, rows + 200);
    if (extend) { S.c2 = c; S.r2 = r; } else { S.c = c; S.r = r; S.c2 = c; S.r2 = r; }
    if (c >= cols - 1 || r >= rows - 1) render(); else paintSel();
    const td = extend ? tdAt(S.c2, S.r2) : tdAt(S.c, S.r);
    td?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  const move = (dc, dr, extend = false) => select((extend ? S.c2 : S.c) + dc, (extend ? S.r2 : S.r) + dr, extend);

  /* the fill handle: a small square at the bottom right corner of the selection, dragged down or across */
  function placeHandle() {
    const g = S.filling?.dst || range();
    const td = tdAt(g.c2, g.r2);
    if (!td || td.hidden || td.offsetParent === null) { fillHandle.hidden = true; return; }
    fillHandle.hidden = false;
    fillHandle.style.left = `${td.offsetLeft + td.offsetWidth - 4}px`;
    fillHandle.style.top = `${td.offsetTop + td.offsetHeight - 4}px`;
  }

  function fillStart(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (S.editing) endEdit(true);
    const src = range();
    S.filling = { src, dst: src };
    const onOver = (ev) => {
      const td = ev.target.closest?.('td');
      if (!td) return;
      const c = +td.dataset.c;
      const r = +td.dataset.r;
      const dr = r > src.r2 ? r - src.r2 : r < src.r1 ? r - src.r1 : 0;
      const dc = c > src.c2 ? c - src.c2 : c < src.c1 ? c - src.c1 : 0;
      const dst = { ...src };
      if (Math.abs(dr) >= Math.abs(dc)) { if (dr > 0) dst.r2 = r; else if (dr < 0) dst.r1 = r; } else if (dc > 0) dst.c2 = c; else dst.c1 = c;
      S.filling.dst = dst;
      for (const x of table.querySelectorAll('td.fill')) x.classList.remove('fill');
      for (let rr = dst.r1; rr <= dst.r2; rr++) for (let cc = dst.c1; cc <= dst.c2; cc++) tdAt(cc, rr)?.classList.add('fill');
      placeHandle();
    };
    const onUp = () => {
      grid.removeEventListener('pointerover', onOver);
      window.removeEventListener('pointerup', onUp);
      for (const x of table.querySelectorAll('td.fill')) x.classList.remove('fill');
      const { dst } = S.filling;
      S.filling = null;
      before();
      if (fillRange(sheet(), F, src, dst)) { S.c = dst.c1; S.r = dst.r1; S.c2 = dst.c2; S.r2 = dst.r2; changed(); } else { undo.pop(); paintSel(); }
    };
    grid.addEventListener('pointerover', onOver);
    window.addEventListener('pointerup', onUp);
  }

  /** The block of data around the selection: the selection itself, or the used area when one cell is chosen. */
  function dataBlock() {
    const g = range();
    if (g.c1 !== g.c2 || g.r1 !== g.r2) return g;
    const u = usedOf(sheet());
    return { c1: 0, r1: 0, c2: Math.max(0, u.cols - 1), r2: Math.max(0, u.rows - 1) };
  }

  /** A first row of text in bold, or over a block with numbers below it, is a header and stays on top. */
  function hasHeader(g, col) {
    let text = 0;
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = sheet().cells[F.addr(c, g.r1)];
      if (!cell) continue;
      if (cell.f || typeof cell.v !== 'string') return false;
      text++;
    }
    if (!text) return false;
    if (sheet().cells[F.addr(col, g.r1)]?.s?.b) return true;
    for (let c = g.c1; c <= g.c2; c++) for (let r = g.r1 + 1; r <= g.r2; r++) if (typeof calc.value(sheet(), F.addr(c, r)) === 'number') return true;
    return false;
  }

  function sortBy(desc) {
    const g = dataBlock();
    const col = clamp(S.c, g.c1, g.c2);
    before();
    if (sortRange(sheet(), F, calc, g, col, { desc, header: hasHeader(g, col) })) changed(); else undo.pop();
  }

  function filterMenu(anchor) {
    const g = dataBlock();
    const col = clamp(S.c, g.c1, g.c2);
    const from = hasHeader(g, col) ? g.r1 + 1 : g.r1;
    const values = columnValues(sheet(), F, calc, col, from, g.r2, loc);
    const current = S.filter && S.filter.sheet === si && S.filter.col === col ? S.filter.keep : new Set(values);
    const keep = new Set(current);
    document.querySelector('.ds-filter')?.remove();
    const box = h('div', { class: 'dc-menu ds-filter', role: 'dialog', ta: 'docs.sheet.filter' });
    const close = () => { box.remove(); document.removeEventListener('pointerdown', away, true); };
    const away = (e) => { if (!box.contains(e.target)) close(); };
    const list = h('div', { class: 'ds-filter-list' }, values.map((v) => {
      const cb = h('input', { type: 'checkbox', checked: keep.has(v), on: { change: () => { if (cb.checked) keep.add(v); else keep.delete(v); } } });
      return h('label', { class: 'ds-filter-row' }, cb, h('span', { text: v === '' ? t('docs.sheet.filterEmpty') : v }));
    }));
    const apply = () => { S.filter = keep.size === values.length ? null : { sheet: si, col, from, to: g.r2, keep }; close(); paintCells(); };
    box.append(h('div', { class: 'ds-filter-head', text: t('docs.sheet.filterCol', { col: F.colName(col) }) }), list,
      h('div', { class: 'ds-filter-acts' },
        h('button', { type: 'button', class: 'dc-btn', text: t('docs.sheet.filterAll'), on: { click: () => { S.filter = null; close(); paintCells(); } } }),
        h('button', { type: 'button', class: 'dc-btn dc-btn-p', text: t('docs.sheet.filterApply'), on: { click: apply } })));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); grid.focus(); } });
    document.body.append(box);
    place(box, anchor, { placement: 'bottom-start', offset: 4 });
    setTimeout(() => document.addEventListener('pointerdown', away, true));
    box.querySelector('input')?.focus();
  }

  function toggleMerge() {
    const g = range();
    before();
    if (unmergeRange(sheet(), F, g)) { changed(true); return; }
    const res = mergeRange(sheet(), F, g);
    if (!res.merged) { undo.pop(); o.notify?.(t('docs.sheet.mergeHelp')); return; }
    if (res.dropped) o.notify?.(t('docs.sheet.mergeKept'));
    S.c2 = S.c;
    S.r2 = S.r;
    changed(true);
  }

  /** Writes what the person typed into the active cell. */
  function commit(text, c = S.c, r = S.r, record = true) {
    const key = F.addr(c, r);
    const cells = sheet().cells;
    const old = cells[key];
    const raw = String(text ?? '');
    const isNum = raw.trim() && typeof F.parseInput(raw).v === 'number';
    const inp = F.parseInput(isNum ? raw.trim() : raw);
    const same = old ? (old.f ? `=${old.f}` === raw : String(old.v ?? '') === raw) : raw === '';
    if (same) return;
    if (record) before();
    const s = { ...(old?.s || {}) };
    if (inp.fmt && !s.fmt) s.fmt = inp.fmt;
    if (inp.f != null) cells[key] = { f: inp.f, ...(Object.keys(s).length ? { s } : {}) };
    else if (inp.v == null) { if (Object.keys(s).length) cells[key] = { s }; else delete cells[key]; } else cells[key] = { v: inp.v, ...(Object.keys(s).length ? { s } : {}) };
    if (record) changed();
  }

  /* in-cell editing */
  function startEdit(initial) {
    endEdit(false);
    const td = tdAt(S.c, S.r);
    if (!td) return;
    const cell = sheet().cells[F.addr(S.c, S.r)];
    const input = h('input', { class: 'ds-edit', spellcheck: false, value: initial ?? (cell ? (cell.f ? `=${cell.f}` : cell.v == null ? '' : typeof cell.v === 'number' ? String(cell.v).replace('.', loc.decimal) : String(cell.v)) : '') });
    Object.assign(input.style, { left: `${td.offsetLeft}px`, top: `${td.offsetTop}px`, width: `${Math.max(td.offsetWidth, 80)}px`, height: `${td.offsetHeight}px` });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); endEdit(true); move(0, e.shiftKey ? -1 : 1); grid.focus(); } else if (e.key === 'Tab') { e.preventDefault(); endEdit(true); move(e.shiftKey ? -1 : 1, 0); grid.focus(); } else if (e.key === 'Escape') { e.preventDefault(); endEdit(false); grid.focus(); }
    });
    input.addEventListener('input', () => { fx.value = input.value; showHints(input); });
    input.addEventListener('blur', () => { if (S.editing === input) endEdit(true); });
    grid.append(input);
    S.editing = input;
    input.focus();
    if (initial != null) input.setSelectionRange?.(input.value.length, input.value.length);
  }

  function endEdit(save) {
    const input = S.editing;
    if (!input) return;
    S.editing = null;
    if (save) commit(input.value);
    input.remove();
    clear(hints);
    paintSel();
  }

  /* formatting */
  function styleRange(patch) {
    before();
    const g = range();
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const k = F.addr(c, r);
      const cell = sheet().cells[k] || {};
      const s = { ...(cell.s || {}) };
      for (const [a, v] of Object.entries(typeof patch === 'function' ? patch(s) : patch)) { if (v == null || v === false || v === '') delete s[a]; else s[a] = v; }
      const next = { ...cell };
      if (Object.keys(s).length) next.s = s; else delete next.s;
      if (Object.keys(next).length) sheet().cells[k] = next; else delete sheet().cells[k];
    }
    changed();
  }
  const activeStyle = () => sheet().cells[F.addr(S.c, S.r)]?.s || {};
  const toggle = (k) => { const on = !activeStyle()[k]; styleRange({ [k]: on }); };

  function clearRange() {
    before();
    const g = range();
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const k = F.addr(c, r);
      const cell = sheet().cells[k];
      if (!cell) continue;
      if (cell.s) sheet().cells[k] = { s: cell.s }; else delete sheet().cells[k];
    }
    changed();
  }

  function lines(axis, del) {
    before();
    const g = range();
    const at = axis === 'row' ? g.r1 : g.c1;
    const n = axis === 'row' ? g.r2 - g.r1 + 1 : g.c2 - g.c1 + 1;
    F.insertLines(B, sheet().name, axis, at, del ? -n : n);
    // Sizes and charts move with their lines.
    const key = axis === 'row' ? 'rows' : 'cols';
    const sizes = {};
    for (const [k, v] of Object.entries(sheet()[key])) {
      const i = +k;
      if (i < at) sizes[i] = v; else if (!del) sizes[i + n] = v; else if (i >= at + n) sizes[i - n] = v;
    }
    sheet()[key] = sizes;
    for (const ch of sheet().charts || []) {
      const p = axis === 'row' ? 'r' : 'c';
      if (ch.at[p] >= at) ch.at[p] = Math.max(0, ch.at[p] + (del ? -n : n));
      ch.range = ch.range.split(':').map((a) => { const q = F.parseAddr(a); if (!q) return a; const v = axis === 'row' ? q.r : q.c; const nv = v >= at ? Math.max(at, v + (del ? -n : n)) : v; return axis === 'row' ? F.addr(q.c, nv) : F.addr(nv, q.r); }).join(':');
    }
    changed(true);
  }

  function autoSum() {
    const g = range();
    let c = S.c;
    let r = S.r;
    let src;
    if (g.r2 > g.r1 || g.c2 > g.c1) { r = g.r2 + 1; c = g.c1; src = `${F.addr(g.c1, g.r1)}:${F.addr(g.c1, g.r2)}`; if (g.c2 > g.c1 && g.r2 === g.r1) { c = g.c2 + 1; r = g.r1; src = `${F.addr(g.c1, g.r1)}:${F.addr(g.c2, g.r1)}`; } } else {
      let top = r - 1;
      while (top >= 0 && typeof calc.value(sheet(), F.addr(c, top)) === 'number') top--;
      if (top === r - 1) return;
      src = `${F.addr(c, top + 1)}:${F.addr(c, r - 1)}`;
    }
    commit(`=SUM(${src})`, c, r);
    select(c, r);
  }

  /* copy and paste */
  function copyRange(cut) {
    const g = range();
    const rows = [];
    const cells = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const line = [];
      for (let c = g.c1; c <= g.c2; c++) { line.push(cellText(c, r).text); cells.push({ dc: c - g.c1, dr: r - g.r1, cell: structuredClone(sheet().cells[F.addr(c, r)] || null) }); }
      rows.push(line.join('\t'));
    }
    const text = rows.join('\n');
    clip = { text, cells, from: { c: g.c1, r: g.r1 } };
    if (cut) clearRange();
    return text;
  }

  function paste(text) {
    before();
    if (clip && text === clip.text) {
      for (const x of clip.cells) {
        const c = S.c + x.dc;
        const r = S.r + x.dr;
        const k = F.addr(c, r);
        if (!x.cell) { delete sheet().cells[k]; continue; }
        const cell = structuredClone(x.cell);
        if (cell.f) cell.f = F.shiftFormula(cell.f, r - (clip.from.r + x.dr), c - (clip.from.c + x.dc));
        sheet().cells[k] = cell;
      }
    } else {
      text.replace(/\r/g, '').replace(/\n$/, '').split('\n').forEach((line, dr) => line.split('\t').forEach((v, dc) => commit(v, S.c + dc, S.r + dr, false)));
    }
    changed(true);
  }

  /* resize */
  function resizeStart(e, axis, i) {
    e.preventDefault();
    e.stopPropagation();
    const start = axis === 'col' ? e.clientX : e.clientY;
    const base = axis === 'col' ? colW(i) : rowH(i);
    let moved = false;
    const onMove = (ev) => {
      const px = Math.max(axis === 'col' ? 24 : 16, base + ((axis === 'col' ? ev.clientX : ev.clientY) - start));
      if (!moved) { before(); moved = true; }
      if (axis === 'col') { sheet().cols[i] = Math.round(((px - 5) / 7) * 10) / 10; table.querySelectorAll('col')[i + 1].style.width = `${px}px`; } else { sheet().rows[i] = Math.round(px * 0.75 * 10) / 10; if (IX.tr[i]) IX.tr[i].style.height = `${px}px`; }
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); if (moved) changed(true); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* charts */
  function addChart() {
    const g = range();
    if (g.c1 === g.c2 && g.r1 === g.r2) { o.notify?.(t('docs.sheet.chartHelp')); return; }
    before();
    (sheet().charts ||= []).push({ id: lib.model.uid('c'), type: 'col', title: '', range: rangeText(), at: { c: g.c2 + 2, r: g.r1, w: 420, h: 260 } });
    changed(true);
  }

  function paintCharts() {
    clear(layer);
    const theme = lib.themes.themeById(B.theme);
    const colors = theme.chart || [theme.colors.primary, theme.colors.accent];
    for (const ch of sheet().charts || []) {
      let data;
      try { data = lib.xlsx.chartSeries(ch, sheet(), B, calc); } catch { data = { categories: { values: [] }, series: [] }; }
      const y = HEAD_H + [...Array(ch.at.r).keys()].reduce((a, r) => a + rowH(r), 0);
      const xs = HEAD_W + [...Array(ch.at.c).keys()].reduce((a, c) => a + colW(c), 0);
      const title = h('input', { class: 'ds-ch-title', value: ch.title || '', tp: 'docs.sheet.chartTitle', on: { change: () => { before(); ch.title = title.value; o.onChange(); }, keydown: (e) => e.stopPropagation() } });
      const type = choice('docs.sheet.chartType', CHARTS.map((k) => [k, t(`docs.chart.${k}`)]), ch.type, (v) => { before(); ch.type = v; changed(); });
      const card = h('div', { class: 'ds-chart', style: `left:${xs}px;top:${y}px;width:${ch.at.w}px` },
        h('div', { class: 'ds-ch-head', on: { pointerdown: (e) => dragChart(e, ch, card) } }, title, type,
          h('button', { type: 'button', class: 'dc-tb', ta: 'docs.remove', title: t('docs.remove'), on: { click: () => { before(); sheet().charts = sheet().charts.filter((z) => z !== ch); changed(); } } }, h('span', { 'aria-hidden': 'true', text: '×' }))),
        h('div', { class: 'ds-ch-range', text: ch.range }),
        chartSvg(ch.type, data, colors, ch.at.w - 2, ch.at.h - 54));
      layer.append(card);
    }
  }

  function dragChart(e, ch, card) {
    if (e.target.closest('input,select,button')) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = card.offsetLeft;
    const oy = card.offsetTop;
    let moved = false;
    const onMove = (ev) => { if (!moved) { before(); moved = true; } card.style.left = `${Math.max(HEAD_W, ox + ev.clientX - sx)}px`; card.style.top = `${Math.max(HEAD_H, oy + ev.clientY - sy)}px`; };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) return;
      // Snap to the cell under the top left corner, like the file keeps it.
      let x = card.offsetLeft - HEAD_W;
      let c = 0;
      while (x > colW(c) / 2 && c < 200) { x -= colW(c); c++; }
      let y = card.offsetTop - HEAD_H;
      let r = 0;
      while (y > rowH(r) / 2 && r < 5000) { y -= rowH(r); r++; }
      ch.at.c = c;
      ch.at.r = r;
      changed(true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* sheets */
  function paintTabs() {
    clear(tabs);
    B.sheets.forEach((sh, i) => {
      const b = h('button', { type: 'button', role: 'tab', class: 'ds-tab', 'aria-selected': String(i === si), text: sh.name, on: {
        click: () => { if (si !== i) { endEdit(true); si = i; S.c = S.r = S.c2 = S.r2 = 0; calc = F.createCalc(B); render(); } },
        dblclick: () => rename(i, b)
      } });
      tabs.append(b);
    });
    tabs.append(h('button', { type: 'button', class: 'dc-tb', ta: 'docs.sheet.addSheet', title: t('docs.sheet.addSheet'), on: { click: () => {
      before();
      let n = B.sheets.length + 1;
      const names = new Set(B.sheets.map((s) => s.name.toLowerCase()));
      while (names.has(`${t('docs.sheet.sheetName')} ${n}`.toLowerCase())) n++;
      B.sheets.push({ name: `${t('docs.sheet.sheetName')} ${n}`, cells: {}, cols: {}, rows: {}, merges: [], charts: [] });
      si = B.sheets.length - 1;
      changed(true);
    } } }, h('span', { 'aria-hidden': 'true', text: '+' })));
    if (B.sheets.length > 1) tabs.append(h('button', { type: 'button', class: 'dc-tb', ta: 'docs.sheet.removeSheet', title: t('docs.sheet.removeSheet'), on: { click: () => { before(); B.sheets.splice(si, 1); si = Math.max(0, si - 1); changed(true); } } }, h('span', { 'aria-hidden': 'true', text: '−' })));
  }

  function rename(i, btn) {
    const input = h('input', { class: 'ds-tab-in', value: B.sheets[i].name });
    const done = (save) => {
      const name = input.value.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31);
      if (save && name && !B.sheets.some((s, k) => k !== i && s.name.toLowerCase() === name.toLowerCase())) {
        before();
        const old = B.sheets[i].name;
        B.sheets[i].name = name;
        // Formulas that point at the old name follow it.
        const re = new RegExp(`(^|[^A-Za-z0-9_'])'?${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'?!`, 'g');
        const q = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
        for (const s of B.sheets) for (const cell of Object.values(s.cells)) if (cell.f) cell.f = cell.f.replace(re, `$1${q}!`);
        changed(true);
      } else paintTabs();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.preventDefault(); done(false); } });
    input.addEventListener('blur', () => done(true), { once: true });
    btn.replaceWith(input);
    input.focus();
    input.select();
  }

  /* toolbar */
  const marks = {
    b: tb('bold', 'docs.doc.bold', () => toggle('b'), { toggle: true }),
    i: tb('italic', 'docs.doc.italic', () => toggle('i'), { toggle: true }),
    u: tb('underline', 'docs.doc.underline', () => toggle('u'), { toggle: true })
  };
  const fmtSel = choice('docs.sheet.format', FORMATS.map((f) => [f, f === 'General' ? t('docs.sheet.general') : f]), 'General', (v) => styleRange({ fmt: v === 'General' ? null : v }));
  bar.append(
    tb('undo', 'docs.undo', () => back(undo, redo)), tb('redo', 'docs.redo', () => back(redo, undo)), sep(),
    marks.b, marks.i, marks.u,
    colorWell('docs.doc.color', '#000000', (c) => styleRange({ color: c })),
    colorWell('docs.sheet.fill', '#ffffff', (c) => styleRange({ fill: c === '#ffffff' ? null : c })), sep(),
    tb('align-left', 'docs.align.left', () => styleRange({ align: 'left' })), tb('align-center', 'docs.align.center', () => styleRange({ align: 'center' })), tb('align-right', 'docs.align.right', () => styleRange({ align: 'right' })), sep(),
    fmtSel, sep(),
    h('button', { type: 'button', class: 'dc-btn', title: t('docs.sheet.sum'), ta: 'docs.sheet.sum', on: { click: autoSum } }, h('span', { 'aria-hidden': 'true', text: 'Σ' })),
    tb('plus', 'docs.sheet.lines', (e) => popMenu(e.currentTarget, [
      { label: t('docs.sheet.rowAbove'), glyph: 'plus', run: () => lines('row', false) },
      { label: t('docs.sheet.colLeft'), glyph: 'plus', run: () => lines('col', false) },
      { label: t('docs.sheet.delRow'), glyph: 'trash', run: () => lines('row', true) },
      { label: t('docs.sheet.delCol'), glyph: 'trash', run: () => lines('col', true) }
    ])),
    tb('chart', 'docs.sheet.chart', addChart), sep(),
    tb('listnum', 'docs.sheet.sort', (e) => popMenu(e.currentTarget, [
      { label: t('docs.sheet.sortAsc'), glyph: 'arrow', run: () => sortBy(false) },
      { label: t('docs.sheet.sortDesc'), glyph: 'arrow', run: () => sortBy(true) }
    ])),
    tb('eye', 'docs.sheet.filter', (e) => filterMenu(e.currentTarget)),
    tb('table', 'docs.sheet.merge', toggleMerge),
    tb('lock', 'docs.sheet.fz.title', (e) => freezeMenu(e.currentTarget)),
    tb('layers', 'docs.sheet.cf.title', (e) => condMenu(e.currentTarget)));

  function syncBar() {
    const s = activeStyle();
    for (const k of ['b', 'i', 'u']) marks[k].setAttribute('aria-pressed', String(!!s[k]));
    fmtSel.value = s.fmt && FORMATS.includes(s.fmt) ? s.fmt : 'General';
  }

  /* events */
  grid.addEventListener('pointerdown', (e) => {
    const td = e.target.closest?.('td');
    if (!td || e.target.closest('.ds-chart') || e.button !== 0) return;
    if (S.editing) endEdit(true);
    const c = +td.dataset.c;
    const r = +td.dataset.r;
    if (e.shiftKey) select(c, r, true); else select(c, r);
    S.dragging = true;
    grid.focus();
  });
  grid.addEventListener('pointerover', (e) => {
    if (!S.dragging || !(e.buttons & 1)) { S.dragging = false; return; }
    const td = e.target.closest?.('td');
    if (td) select(+td.dataset.c, +td.dataset.r, true);
  });
  const stopDrag = () => { S.dragging = false; };
  window.addEventListener('pointerup', stopDrag);
  grid.addEventListener('dblclick', (e) => { if (e.target.closest?.('td')) startEdit(); });
  grid.addEventListener('keydown', (e) => {
    if (S.editing || e.target !== grid) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (arrows[k]) { e.preventDefault(); move(...arrows[k], e.shiftKey); return; }
    if (k === 'Enter') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'Tab') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearRange(); return; }
    if (k === 'F2') { e.preventDefault(); startEdit(); return; }
    if (k === 'Escape') return;
    if (mod && !e.altKey) {
      const l = k.toLowerCase();
      if (l === 'z' && !e.shiftKey) { e.preventDefault(); back(undo, redo); return; }
      if (l === 'y' || (l === 'z' && e.shiftKey)) { e.preventDefault(); back(redo, undo); return; }
      if (l === 'b' || l === 'i' || l === 'u') { e.preventDefault(); toggle(l); return; }
      if (l === 'd' || l === 'r') {
        // Ctrl+D fills down and Ctrl+R fills right from the first row or column of the selection.
        e.preventDefault();
        const g = range();
        const src = l === 'd' ? { ...g, r2: g.r1 } : { ...g, c2: g.c1 };
        before();
        if (fillRange(sheet(), F, src, g)) changed(); else undo.pop();
        return;
      }
      return;
    }
    if (k.length === 1 && !e.altKey) { e.preventDefault(); startEdit(k); }
  });
  grid.addEventListener('copy', (e) => { if (S.editing) return; e.preventDefault(); e.clipboardData?.setData('text/plain', copyRange(false)); });
  grid.addEventListener('cut', (e) => { if (S.editing) return; e.preventDefault(); e.clipboardData?.setData('text/plain', copyRange(true)); });
  grid.addEventListener('paste', (e) => { if (S.editing) return; e.preventDefault(); const text = e.clipboardData?.getData('text/plain'); if (text) paste(text); });

  render();

  return {
    model() { endEdit(true); return lib.model.normBook(B); },
    focus() { grid.focus(); },
    dispose() { endEdit(false); window.removeEventListener('pointerup', stopDrag); }
  };
}
