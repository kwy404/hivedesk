// XLSX (SpreadsheetML) reader and writer for the workbook model (src/docs/model.js). Keeps sheets, values,
// formulas (shared formulas expanded) with their cached results, number formats, fonts, fills, borders,
// alignment and wrap, column widths, row heights, merged cells, frozen panes, conditional formatting (compare,
// text, duplicates, blanks, color scales, data bars) and charts (bar, column, line, pie, area, scatter). Google Sheets exports XLSX, so this reads those too. Isomorphic.
import { kids, kid, find, findAll, at, textOf } from './xml.js';
import { openPackage, writePackage, relsXml, contentTypesXml, coreXml, coreTitle, hexColor, ooColor, esc } from './pkg.js';
import { normBook } from './model.js';
import { themeById } from './themes.js';
import { addr, parseAddr, parseRange, colName, shiftFormula, isErr, createCalc } from './formula.js';

const SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const DML = 'application/vnd.openxmlformats-officedocument.drawingml';

/** Built-in number formats (ECMA-376 18.8.30) the reader maps to format codes. */
const BUILTIN = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd hh:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@' };
const BUILTIN_ID = Object.fromEntries(Object.entries(BUILTIN).map(([k, v]) => [v, Number(k)]));

const PX_COL = 64; // default column width in pixels (8.43 characters)
const PX_ROW = 20; // default row height in pixels (15 pt)

/* ---------------- reading ---------------- */

/**
 * Reads an XLSX file into a workbook model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readXlsx(bytes) {
  const pkg = await openPackage(bytes);
  const mainPart = Object.values(pkg.rels('')).find((r) => r.type === 'officeDocument')?.target || 'xl/workbook.xml';
  const wb = pkg.xml(mainPart);
  if (!wb || !find(wb, 'sheets')) throw Object.assign(new Error('this is not an Excel workbook (no xl/workbook.xml)'), { code: 'bad_file' });
  const rels = pkg.rels(mainPart);
  const relOf = (type) => Object.values(rels).find((r) => r.type === type)?.target;
  const strings = readShared(pkg.xml(relOf('sharedStrings') || 'xl/sharedStrings.xml'));
  const styles = readStyles(pkg.xml(relOf('styles') || 'xl/styles.xml'));
  const date1904 = at(find(wb, 'workbookPr'), 'date1904') === '1' || at(find(wb, 'workbookPr'), 'date1904') === 'true';
  const sheets = [];
  for (const s of kids(find(wb, 'sheets'), 'sheet')) {
    const part = rels[at(s, 'id')]?.target;
    const x = part && pkg.xml(part);
    if (!x) continue;
    sheets.push(readSheet(x, { name: at(s, 'name'), pkg, part, strings, styles, date1904 }));
  }
  return normBook({ title: coreTitle(pkg), sheets });
}

function richText(si) {
  const rs = kids(si, 'r');
  if (!rs.length) return textOf(kid(si, 't'));
  return rs.map((r) => textOf(kid(r, 't'))).join('');
}

function readShared(root) {
  return findAll(root, 'si').map(richText);
}

function readStyles(root) {
  const numFmts = {};
  for (const n of findAll(kid(find(root, 'styleSheet') || root, 'numFmts') || find(root, 'numFmts'), 'numFmt')) numFmts[at(n, 'numFmtId')] = at(n, 'formatCode');
  const color = (n) => (n ? hexColor(String(at(n, 'rgb') || '').slice(-6)) : undefined);
  const fonts = kids(find(root, 'fonts'), 'font').map((f) => {
    const s = {};
    if (kid(f, 'b') && at(kid(f, 'b'), 'val') !== '0') s.b = true;
    if (kid(f, 'i') && at(kid(f, 'i'), 'val') !== '0') s.i = true;
    if (kid(f, 'u') && at(kid(f, 'u'), 'val') !== 'none') s.u = true;
    if (kid(f, 'strike') && at(kid(f, 'strike'), 'val') !== '0') s.s = true;
    const c = color(kid(f, 'color'));
    if (c && c !== '#000000') s.color = c;
    const sz = Number(at(kid(f, 'sz'), 'val'));
    if (sz && sz !== 11) s.size = sz;
    const name = at(kid(f, 'name'), 'val');
    if (name && !/^calibri$/i.test(name)) s.font = name;
    return s;
  });
  const fills = kids(find(root, 'fills'), 'fill').map((f) => {
    const p = kid(f, 'patternFill');
    if (!p || at(p, 'patternType') !== 'solid') return null;
    return color(kid(p, 'fgColor')) || color(kid(p, 'bgColor')) || null;
  });
  const borders = kids(find(root, 'borders'), 'border').map((b) => ['left', 'right', 'top', 'bottom'].some((s) => { const n = kid(b, s); return n && at(n, 'style') && at(n, 'style') !== 'none'; }));
  const xfs = kids(find(root, 'cellXfs'), 'xf').map((xf) => {
    const s = { ...(fonts[Number(at(xf, 'fontId')) || 0] || {}) };
    const fill = fills[Number(at(xf, 'fillId')) || 0];
    if (fill) s.fill = fill;
    if (borders[Number(at(xf, 'borderId')) || 0]) s.border = true;
    const id = Number(at(xf, 'numFmtId')) || 0;
    const code = numFmts[id] ?? BUILTIN[id];
    if (code && code !== 'General') s.fmt = code;
    const al = kid(xf, 'alignment');
    const h = at(al, 'horizontal');
    if (['left', 'center', 'right'].includes(h)) s.align = h;
    if (at(al, 'wrapText') === '1' || at(al, 'wrapText') === 'true') s.wrap = true;
    const v = at(al, 'vertical');
    if (v === 'center' || v === 'top') s.valign = v === 'center' ? 'middle' : 'top';
    return s;
  });
  // the looks conditional formatting rules point at
  const dxfs = kids(find(root, 'dxfs'), 'dxf').map((d) => {
    const s = {};
    const f = kid(d, 'font');
    if (f && kid(f, 'b') && at(kid(f, 'b'), 'val') !== '0') s.bold = true;
    const c = f && color(kid(f, 'color'));
    if (c) s.color = c;
    const p = kid(kid(d, 'fill'), 'patternFill');
    const fill = p && (color(kid(p, 'bgColor')) || color(kid(p, 'fgColor')));
    if (fill) s.fill = fill;
    return s;
  });
  return { xfs, dxfs };
}

const CF_OPS = { greaterThan: 'gt', lessThan: 'lt', between: 'between', equal: 'eq', notEqual: 'ne' };
const CF_OPS_BACK = Object.fromEntries(Object.entries(CF_OPS).map(([k, v]) => [v, k]));
const cfValue = (f) => { const t = String(f ?? '').trim(); if (/^".*"$/.test(t)) return t.slice(1, -1).replace(/""/g, '"'); const n = Number(t); return t !== '' && Number.isFinite(n) ? n : t; };

/** The conditional formatting rules of a sheet (the kinds the editor shows; others are left out). */
function readCond(x, dxfs) {
  const out = [];
  for (const cf of findAll(x, 'conditionalFormatting')) {
    const range = String(at(cf, 'sqref') || '').split(/\s+/)[0];
    if (!/^[A-Z]+\d+(:[A-Z]+\d+)?$/.test(range)) continue;
    for (const r of kids(cf, 'cfRule')) {
      const type = at(r, 'type');
      const look = dxfs[Number(at(r, 'dxfId'))] || {};
      const fs = kids(r, 'formula').map(textOf);
      if (type === 'cellIs' && CF_OPS[at(r, 'operator')]) out.push({ range, rule: CF_OPS[at(r, 'operator')], a: cfValue(fs[0]), ...(fs[1] != null ? { b: cfValue(fs[1]) } : {}), ...look });
      else if (type === 'containsText') out.push({ range, rule: 'contains', a: at(r, 'text') || '', ...look });
      else if (type === 'duplicateValues') out.push({ range, rule: 'dup', ...look });
      else if (type === 'containsBlanks') out.push({ range, rule: 'empty', ...look });
      else if (type === 'notContainsBlanks') out.push({ range, rule: 'notEmpty', ...look });
      else if (type === 'colorScale') {
        const cs = kids(kid(r, 'colorScale'), 'color').map((c) => hexColor(String(at(c, 'rgb') || '').slice(-6)));
        out.push({ range, rule: 'scale', from: cs[0], to: cs[cs.length - 1] });
      } else if (type === 'dataBar') out.push({ range, rule: 'bar', fill: hexColor(String(at(kid(kid(r, 'dataBar'), 'color'), 'rgb') || '').slice(-6)) });
    }
  }
  return out;
}

/** The <conditionalFormatting> elements of a sheet; looks go into the style table's dxfs. */
function condXml(sh, st) {
  let prio = 0;
  const q = (v) => (typeof v === 'number' ? String(v) : `"${String(v ?? '').replace(/"/g, '""')}"`);
  return (sh.cond || []).map((c) => {
    const top = String(c.range).split(':')[0];
    const dxf = () => st.dxf({ fill: c.fill, color: c.color, bold: c.bold });
    const p = ++prio;
    let rule = '';
    if (CF_OPS_BACK[c.rule]) rule = `<cfRule type="cellIs" dxfId="${dxf()}" priority="${p}" operator="${CF_OPS_BACK[c.rule]}"><formula>${esc(q(c.a))}</formula>${c.rule === 'between' ? `<formula>${esc(q(c.b))}</formula>` : ''}</cfRule>`;
    else if (c.rule === 'contains') rule = `<cfRule type="containsText" dxfId="${dxf()}" priority="${p}" operator="containsText" text="${esc(c.a ?? '')}"><formula>${esc(`NOT(ISERROR(SEARCH(${q(String(c.a ?? ''))},${top})))`)}</formula></cfRule>`;
    else if (c.rule === 'dup') rule = `<cfRule type="duplicateValues" dxfId="${dxf()}" priority="${p}"/>`;
    else if (c.rule === 'empty') rule = `<cfRule type="containsBlanks" dxfId="${dxf()}" priority="${p}"><formula>LEN(TRIM(${top}))=0</formula></cfRule>`;
    else if (c.rule === 'notEmpty') rule = `<cfRule type="notContainsBlanks" dxfId="${dxf()}" priority="${p}"><formula>LEN(TRIM(${top}))&gt;0</formula></cfRule>`;
    else if (c.rule === 'scale') rule = `<cfRule type="colorScale" priority="${p}"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FF${ooColor(c.from || '#F8696B')}"/><color rgb="FF${ooColor(c.to || '#63BE7B')}"/></colorScale></cfRule>`;
    else if (c.rule === 'bar') rule = `<cfRule type="dataBar" priority="${p}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF${ooColor(c.fill || '#638EC6')}"/></dataBar></cfRule>`;
    return rule ? `<conditionalFormatting sqref="${esc(c.range)}">${rule}</conditionalFormatting>` : '';
  }).join('');
}

function readSheet(x, o) {
  const cells = {};
  const shared = {};
  for (const row of findAll(x, 'row')) {
    let next = (Number(at(row, 'r')) || 1) - 1;
    let col = 0;
    for (const c of kids(row, 'c')) {
      const ref = at(c, 'r');
      const p = ref ? parseAddr(ref) : { c: col, r: next };
      col = p.c + 1;
      const a = addr(p.c, p.r);
      const t = at(c, 't') || 'n';
      const vNode = kid(c, 'v');
      const raw = vNode ? textOf(vNode) : null;
      const fNode = kid(c, 'f');
      const cell = {};
      if (fNode) {
        let f = textOf(fNode).trim();
        const si = at(fNode, 'si');
        if (at(fNode, 't') === 'shared' && si != null) {
          if (f) shared[si] = { f, at: p };
          else if (shared[si]) f = shiftFormula(shared[si].f, p.r - shared[si].at.r, p.c - shared[si].at.c);
        }
        if (f) cell.f = f;
      }
      if (t === 's') cell.v = raw != null ? o.strings[Number(raw)] ?? '' : '';
      else if (t === 'inlineStr') cell.v = richText(kid(c, 'is'));
      else if (t === 'str') cell.v = raw ?? '';
      else if (t === 'b') cell.v = raw === '1';
      else if (t === 'e') cell.v = { err: raw || '#VALUE!' };
      else if (t === 'd') cell.v = raw ? (Date.parse(raw) - Date.UTC(1899, 11, 30)) / 86400000 : null;
      else if (raw != null && raw !== '') cell.v = Number(raw);
      const st = o.styles.xfs[Number(at(c, 's')) || 0];
      if (st && Object.keys(st).length) cell.s = { ...st };
      if (o.date1904 && typeof cell.v === 'number' && /[dmy]/i.test(cell.s?.fmt || '') && !/0/.test(cell.s?.fmt || '')) cell.v += 1462;
      if (cell.v !== undefined || cell.f || cell.s) cells[a] = cell;
    }
  }
  const cols = {};
  for (const c of findAll(kid(find(x, 'worksheet') || x, 'cols') || find(x, 'cols'), 'col')) {
    const w = Number(at(c, 'width'));
    if (!w || at(c, 'customWidth') === '0') continue;
    const min = Number(at(c, 'min')) || 1;
    const max = Math.min(Number(at(c, 'max')) || min, min + 255);
    for (let i = min; i <= max; i++) cols[i - 1] = Math.round(w * 100) / 100;
  }
  const rows = {};
  for (const r of findAll(x, 'row')) {
    const ht = Number(at(r, 'ht'));
    if (ht && at(r, 'customHeight') === '1') rows[(Number(at(r, 'r')) || 1) - 1] = ht;
  }
  const merges = findAll(x, 'mergeCell').map((m) => at(m, 'ref')).filter((m) => m && m.includes(':'));
  const pane = find(x, 'pane');
  const freeze = pane && /frozen/.test(at(pane, 'state') || '') ? { rows: Number(at(pane, 'ySplit')) || 0, cols: Number(at(pane, 'xSplit')) || 0 } : null;
  const charts = readCharts(x, o);
  const cond = readCond(x, o.styles.dxfs || []);
  return { name: o.name, cells, cols, rows, merges, ...(freeze ? { freeze } : {}), ...(cond.length ? { cond } : {}), charts };
}

/** Pixels from the top left of a sheet to the start of a column or row. */
function colPx(cols, c) { let x = 0; for (let i = 0; i < c; i++) x += cols[i] ? Math.round(cols[i] * 7 + 5) : PX_COL; return x; }
function rowPx(rows, r) { let y = 0; for (let i = 0; i < r; i++) y += rows[i] ? Math.round(rows[i] * 4 / 3) : PX_ROW; return y; }

function readCharts(x, o) {
  const drawing = find(x, 'drawing');
  if (!drawing) return [];
  const rels = o.pkg.rels(o.part);
  const dPart = rels[at(drawing, 'id')]?.target;
  const d = dPart && o.pkg.xml(dPart);
  if (!d) return [];
  const dRels = o.pkg.rels(dPart);
  const out = [];
  for (const anchor of [...findAll(d, 'twoCellAnchor'), ...findAll(d, 'oneCellAnchor')]) {
    const chartRef = find(anchor, 'chart');
    const cPart = chartRef && dRels[at(chartRef, 'id')]?.target;
    const cx = cPart && o.pkg.xml(cPart);
    if (!cx) continue;
    const pos = (n) => ({ c: Number(textOf(kid(n, 'col'))) || 0, r: Number(textOf(kid(n, 'row'))) || 0 });
    const from = pos(kid(anchor, 'from'));
    const toN = kid(anchor, 'to');
    const to = toN ? pos(toN) : { c: from.c + 8, r: from.r + 15 };
    const chart = chartOf(cx);
    if (!chart) continue;
    const own = `${o.name}!`;
    if (chart.range.startsWith(own) || chart.range.startsWith(`'${o.name.replace(/'/g, "''")}'!`)) chart.range = chart.range.slice(chart.range.indexOf('!') + 1);
    out.push({ ...chart, at: { c: from.c, r: from.r, w: Math.max(120, (to.c - from.c) * PX_COL), h: Math.max(90, (to.r - from.r) * PX_ROW) } });
  }
  return out;
}

const CHART_TAGS = { barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'pie', areaChart: 'area', area3DChart: 'area', scatterChart: 'scatter' };

/** A model chart of a DrawingML chart part (type, title, the range its series cover). */
export function chartOf(cx) {
  const plot = find(cx, 'plotArea');
  if (!plot) return null;
  const node = kids(plot).find((n) => CHART_TAGS[n.name.replace(/^.*:/, '')]);
  if (!node) return null;
  let type = CHART_TAGS[node.name.replace(/^.*:/, '')];
  if (type === 'bar' && at(kid(node, 'barDir'), 'val') !== 'bar') type = 'col';
  const titleNode = kid(find(cx, 'chart'), 'title');
  const title = titleNode ? findAll(titleNode, 't').map(textOf).join('') : '';
  const refs = [];
  for (const ser of kids(node, 'ser')) {
    for (const tag of ['tx', 'cat', 'val', 'xVal', 'yVal']) {
      const f = find(kid(ser, tag), 'f');
      if (f) refs.push(textOf(f).trim());
    }
  }
  const range = unionRange(refs);
  return range ? { type, title, range } : null;
}

/** The smallest A1 range covering references like "Sheet1!$A$2:$A$5" (the sheet of the first one). */
export function unionRange(refs) {
  let box = null;
  let sheet = null;
  for (const ref of refs) {
    const m = /^(?:'?((?:[^'!]|'')+)'?!)?(.+)$/.exec(ref);
    if (!m) continue;
    if (sheet == null && m[1]) sheet = m[1].replace(/''/g, "'");
    const r = parseRange(m[2].replace(/\$/g, ''));
    if (!r) continue;
    box = box ? { c1: Math.min(box.c1, r.c1), r1: Math.min(box.r1, r.r1), c2: Math.max(box.c2, r.c2), r2: Math.max(box.r2, r.r2) } : r;
  }
  if (!box) return null;
  const a = `${addr(box.c1, box.r1)}:${addr(box.c2, box.r2)}`;
  return sheet ? `${sheet}!${a}` : a;
}

/* ---------------- writing ---------------- */

/**
 * Writes a workbook model as XLSX (formulas keep their computed values for programs that do not recalc).
 * @param {object} model a workbook model
 * @param {{ theme?: object|string }} [opts]
 * @returns {Promise<Uint8Array>}
 */
export async function writeXlsx(model, opts = {}) {
  const book = normBook(model);
  const theme = themeById(opts.theme || book.theme);
  const calc = createCalc(book);
  calc.recalc();
  const st = styleTable();
  const strings = [];
  const strIndex = new Map();
  const str = (s) => { if (!strIndex.has(s)) { strIndex.set(s, strings.length); strings.push(s); } return strIndex.get(s); };
  const parts = [];
  const overrides = {
    'xl/workbook.xml': `${MAIN}.sheet.main+xml`,
    'xl/styles.xml': `${MAIN}.styles+xml`,
    'xl/sharedStrings.xml': `${MAIN}.sharedStrings+xml`,
    'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml'
  };
  let chartN = 0;
  book.sheets.forEach((sh, i) => {
    const n = i + 1;
    overrides[`xl/worksheets/sheet${n}.xml`] = `${MAIN}.worksheet+xml`;
    const sheetRels = [];
    let drawingXml = '';
    if (sh.charts.length) {
      overrides[`xl/drawings/drawing${n}.xml`] = `${DML}.drawing+xml`;
      sheetRels.push({ id: 'rId1', type: 'drawing', target: `../drawings/drawing${n}.xml` });
      drawingXml = '<drawing r:id="rId1"/>';
      const dRels = [];
      let anchors = '';
      sh.charts.forEach((c, k) => {
        const cn = ++chartN;
        overrides[`xl/charts/chart${cn}.xml`] = `${DML}.chart+xml`;
        dRels.push({ id: `rId${k + 1}`, type: 'chart', target: `../charts/chart${cn}.xml` });
        parts.push({ name: `xl/charts/chart${cn}.xml`, data: chartXml(c, sh, book, theme) });
        anchors += anchorXml(c, sh, k + 1);
      });
      parts.push({ name: `xl/drawings/drawing${n}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">${anchors}</xdr:wsDr>` });
      parts.push({ name: `xl/drawings/_rels/drawing${n}.xml.rels`, data: relsXml(dRels) });
    }
    parts.push({ name: `xl/worksheets/sheet${n}.xml`, data: sheetXml(sh, st, str, drawingXml) });
    if (sheetRels.length) parts.push({ name: `xl/worksheets/_rels/sheet${n}.xml.rels`, data: relsXml(sheetRels) });
  });
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${SS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${book.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const wbRels = book.sheets.map((s, i) => ({ id: `rId${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` }));
  wbRels.push({ id: `rId${book.sheets.length + 1}`, type: 'styles', target: 'styles.xml' }, { id: `rId${book.sheets.length + 2}`, type: 'sharedStrings', target: 'sharedStrings.xml' });
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${SS}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;
  return writePackage([
    { name: '[Content_Types].xml', data: contentTypesXml(overrides) },
    { name: '_rels/.rels', data: relsXml([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]) },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml(wbRels) },
    { name: 'xl/styles.xml', data: st.xml(theme) },
    { name: 'xl/sharedStrings.xml', data: sharedXml },
    { name: 'docProps/core.xml', data: coreXml(book.title) },
    ...parts
  ]);
}

function styleTable() {
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', '<border><left style="thin"><color rgb="FFBFC5CC"/></left><right style="thin"><color rgb="FFBFC5CC"/></right><top style="thin"><color rgb="FFBFC5CC"/></top><bottom style="thin"><color rgb="FFBFC5CC"/></bottom><diagonal/></border>'];
  const numFmts = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const xfIndex = new Map([['{}', 0]]);
  const dxfs = [];
  const idx = (list, x) => { let i = list.indexOf(x); if (i < 0) { i = list.length; list.push(x); } return i; };
  return {
    /** A differential look (conditional formatting): bold, text color, fill. */
    dxf(s) {
      const font = s.bold || s.color ? `<font>${s.bold ? '<b/>' : ''}${s.color ? `<color rgb="FF${ooColor(s.color)}"/>` : ''}</font>` : '';
      const fill = s.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${ooColor(s.fill)}"/><bgColor rgb="FF${ooColor(s.fill)}"/></patternFill></fill>` : '';
      return idx(dxfs, `<dxf>${font}${fill}</dxf>`);
    },
    of(s) {
      if (!s || !Object.keys(s).length) return 0;
      const key = JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]));
      if (xfIndex.has(key)) return xfIndex.get(key);
      const font = `<font>${s.b ? '<b/>' : ''}${s.i ? '<i/>' : ''}${s.s ? '<strike/>' : ''}${s.u ? '<u/>' : ''}<sz val="${Number(s.size) || 11}"/>${s.color ? `<color rgb="FF${ooColor(s.color)}"/>` : ''}<name val="${esc(s.font || 'Calibri')}"/></font>`;
      const fontId = idx(fonts, font);
      const fillId = s.fill ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${ooColor(s.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      const borderId = s.border ? 1 : 0;
      let numFmtId = 0;
      if (s.fmt && s.fmt !== 'General') {
        numFmtId = BUILTIN_ID[s.fmt] ?? 164 + idx(numFmts, s.fmt);
      }
      const align = s.align || s.wrap || s.valign ? `<alignment${s.align ? ` horizontal="${s.align}"` : ''}${s.valign ? ` vertical="${s.valign === 'middle' ? 'center' : s.valign}"` : ''}${s.wrap ? ' wrapText="1"' : ''}/>` : '';
      const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`;
      const i = xfs.length;
      xfs.push(xf);
      xfIndex.set(key, i);
      return i;
    },
    xml() {
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${SS}">`
        + (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : '')
        + `<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders>`
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
        + (dxfs.length ? `<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>` : '') + '</styleSheet>';
    }
  };
}

function sheetXml(sh, st, str, drawingXml) {
  const byRow = new Map();
  let maxC = 0;
  let maxR = 0;
  for (const [a, cell] of Object.entries(sh.cells)) {
    const p = parseAddr(a);
    if (!p) continue;
    if (!byRow.has(p.r)) byRow.set(p.r, []);
    byRow.get(p.r).push([p.c, a, cell]);
    maxC = Math.max(maxC, p.c);
    maxR = Math.max(maxR, p.r);
  }
  for (const r of Object.keys(sh.rows)) if (!byRow.has(Number(r))) byRow.set(Number(r), []);
  let rows = '';
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const ht = sh.rows[r];
    rows += `<row r="${r + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>`;
    for (const [, a, cell] of byRow.get(r).sort((x, y) => x[0] - y[0])) {
      const s = st.of(cell.s);
      const sAttr = s ? ` s="${s}"` : '';
      const v = cell.v;
      const f = cell.f ? `<f>${esc(cell.f)}</f>` : '';
      if (cell.f) {
        if (isErr(v)) rows += `<c r="${a}"${sAttr} t="e">${f}<v>${esc(v.err)}</v></c>`;
        else if (typeof v === 'string') rows += `<c r="${a}"${sAttr} t="str">${f}<v>${esc(v)}</v></c>`;
        else if (typeof v === 'boolean') rows += `<c r="${a}"${sAttr} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
        else rows += `<c r="${a}"${sAttr}>${f}${typeof v === 'number' ? `<v>${v}</v>` : ''}</c>`;
      } else if (typeof v === 'number') rows += `<c r="${a}"${sAttr}><v>${v}</v></c>`;
      else if (typeof v === 'boolean') rows += `<c r="${a}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`;
      else if (isErr(v)) rows += `<c r="${a}"${sAttr} t="e"><v>${esc(v.err)}</v></c>`;
      else if (v != null && v !== '') rows += `<c r="${a}"${sAttr} t="s"><v>${str(String(v))}</v></c>`;
      else if (s) rows += `<c r="${a}"${sAttr}/>`;
    }
    rows += '</row>';
  }
  const colKeys = Object.keys(sh.cols).map(Number).filter((n) => n >= 0).sort((a, b) => a - b);
  const cols = colKeys.length ? `<cols>${colKeys.map((c) => `<col min="${c + 1}" max="${c + 1}" width="${sh.cols[c]}" customWidth="1"/>`).join('')}</cols>` : '';
  const fz = sh.freeze;
  const pane = fz ? `<pane${fz.cols ? ` xSplit="${fz.cols}"` : ''}${fz.rows ? ` ySplit="${fz.rows}"` : ''} topLeftCell="${addr(fz.cols || 0, fz.rows || 0)}" activePane="${fz.rows && fz.cols ? 'bottomRight' : fz.rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
  const dim = `A1:${addr(maxC, maxR)}`;
  const merges = sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${SS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="${dim}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${merges}${condXml(sh, st)}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${drawingXml}</worksheet>`;
}

function anchorXml(c, sh, relN) {
  // Converts the pixel box to cells (default sizes, close enough for placement).
  let col = c.at.c;
  let row = c.at.r;
  let w = c.at.w;
  let h = c.at.h;
  let c2 = col;
  while (w > 0) { w -= sh.cols[c2] ? Math.round(sh.cols[c2] * 7 + 5) : PX_COL; c2++; }
  let r2 = row;
  while (h > 0) { h -= sh.rows[r2] ? Math.round(sh.rows[r2] * 4 / 3) : PX_ROW; r2++; }
  return `<xdr:twoCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${relN + 1}" name="Chart ${relN}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId${relN}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
}

/**
 * The series of a chart range: first column holds categories, first row holds series names (when it is text).
 * @returns {{ sheet: string, categories: { ref: string, values: string[] }, series: Array<{ name: string, nameRef?: string, ref: string, values: number[] }> }}
 */
export function chartSeries(c, sh, book, calc = createCalc(book)) {
  const m = /^(?:'?((?:[^'!]|'')+)'?!)?(.+)$/.exec(c.range);
  const sheetName = m[1] ? m[1].replace(/''/g, "'") : sh.name;
  const target = book.sheets.find((s) => s.name.toLowerCase() === sheetName.toLowerCase()) || sh;
  const r = parseRange(m[2].replace(/\$/g, '')) || { c1: 0, r1: 0, c2: 1, r2: 1 };
  const val = (cc, rr) => calc.value(target, addr(cc, rr));
  const headerRow = r.r2 > r.r1 && [...Array(r.c2 - r.c1 + 1).keys()].some((k) => typeof val(r.c1 + k, r.r1) === 'string') ? 1 : 0;
  const catCol = r.c2 > r.c1 && [...Array(r.r2 - r.r1 + 1 - headerRow).keys()].some((k) => typeof val(r.c1, r.r1 + headerRow + k) === 'string') ? 1 : 0;
  const q = `'${target.name.replace(/'/g, "''")}'!`;
  const abs = (c1, r1, c2, r2) => `${q}$${colName(c1)}$${r1 + 1}:$${colName(c2)}$${r2 + 1}`;
  const rows = [];
  for (let rr = r.r1 + headerRow; rr <= r.r2; rr++) rows.push(rr);
  const categories = catCol ? { ref: abs(r.c1, r.r1 + headerRow, r.c1, r.r2), values: rows.map((rr) => String(val(r.c1, rr) ?? '')) } : { ref: '', values: rows.map((rr, i) => String(i + 1)) };
  const series = [];
  for (let cc = r.c1 + catCol; cc <= r.c2; cc++) {
    const name = headerRow ? String(val(cc, r.r1) ?? '') : `Series ${cc - r.c1 - catCol + 1}`;
    series.push({ name, ...(headerRow ? { nameRef: `${q}$${colName(cc)}$${r.r1 + 1}` } : {}), ref: abs(cc, r.r1 + headerRow, cc, r.r2), values: rows.map((rr) => { const v = val(cc, rr); return typeof v === 'number' ? v : Number(v) || 0; }) });
  }
  return { sheet: target.name, categories, series };
}

function chartXml(c, sh, book, theme) {
  const data = chartSeries(c, sh, book);
  const colors = theme.chart || [theme.colors.primary, theme.colors.accent];
  const strCache = (vals) => `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
  const numCache = (vals) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>`;
  const type = c.type;
  const ser = data.series.map((s, i) => {
    const color = ooColor(colors[i % colors.length]);
    const sp = type === 'line' || type === 'scatter' ? `<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>` : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`;
    const tx = s.nameRef ? `<c:tx><c:strRef><c:f>${esc(s.nameRef)}</c:f>${strCache([s.name])}</c:strRef></c:tx>` : `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
    const pieColors = type === 'pie' ? data.categories.values.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${ooColor(colors[k % colors.length])}"/></a:solidFill></c:spPr></c:dPt>`).join('') : '';
    const cat = data.categories.ref ? `<c:strRef><c:f>${esc(data.categories.ref)}</c:f>${strCache(data.categories.values)}</c:strRef>` : `<c:strLit><c:ptCount val="${data.categories.values.length}"/>${data.categories.values.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join('')}</c:strLit>`;
    const val = `<c:numRef><c:f>${esc(s.ref)}</c:f>${numCache(s.values)}</c:numRef>`;
    if (type === 'scatter') return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp}<c:marker><c:symbol val="circle"/></c:marker><c:xVal>${data.categories.ref ? cat : `<c:numLit><c:ptCount val="${s.values.length}"/>${s.values.map((_, k) => `<c:pt idx="${k}"><c:v>${k + 1}</c:v></c:pt>`).join('')}</c:numLit>`}</c:xVal><c:yVal>${val}</c:yVal><c:smooth val="0"/></c:ser>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp}${pieColors}${type === 'line' ? '<c:marker><c:symbol val="none"/></c:marker>' : ''}<c:cat>${cat}</c:cat><c:val>${val}</c:val>${type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const axes = '<c:axId val="111"/><c:axId val="222"/>';
  let plot;
  if (type === 'pie') plot = `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (type === 'line') plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axes}</c:lineChart>`;
  else if (type === 'area') plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${axes}</c:areaChart>`;
  else if (type === 'scatter') plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${axes}</c:scatterChart>`;
  else plot = `<c:barChart><c:barDir val="${type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="80"/>${axes}</c:barChart>`;
  const axPos = type === 'bar' ? ['l', 'b'] : ['b', 'l'];
  const catAx = type === 'scatter' ? `<c:valAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="222"/><c:crosses val="autoZero"/></c:valAx>` : `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${axPos[0]}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>`;
  const valAx = `<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${axPos[1]}"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="D9DDE2"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const title = c.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}${type === 'pie' ? '' : catAx + valAx}</c:plotArea><c:legend><c:legendPos val="${type === 'pie' ? 'r' : 'b'}"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

export { colPx, rowPx };
