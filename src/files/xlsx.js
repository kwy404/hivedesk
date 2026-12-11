// XLSX (SpreadsheetML, ECMA-376) writer in plain JavaScript: several sheets, real formulas (with cached
// values for SUM, AVERAGE, MIN, MAX, COUNT and arithmetic, and a full recalculation when the file opens),
// number, integer, percent, date and currency formats, a bold header row, column widths, a frozen header,
// an autofilter and an optional bar or line chart. No node: imports.
//
// Spec: { sheets: [{ name, columns, rows, formulas?, totals?, chart?, freeze?, filter? }] }
//   columns: ['Name', ...] or [{ header, type?: 'text'|'number'|'integer'|'decimal'|'currency'|'percent'|'date'|'boolean', width?, currency? }]
//   rows:    [[value, ...]] or [{ <header or key>: value }]; a string starting with "=" is a formula
//   formulas: [{ cell: 'B12', formula: '=SUM(B2:B11)', bold?: true }]
//   totals:  { label?: 'Total', columns?: ['B', 'C'] } adds a SUM row under numeric columns
//   chart:   { type: 'bar'|'line', title?, categories?: 'A2:A10', series?: [{ name?, values: 'B2:B10' }] }
import { zip } from './zip.js';
import { escXml } from './util.js';
import { coreXml } from './docx.js';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** Column letters of a 0 based index (0 = A). */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 0 based index of column letters. */
export function colIndex(name) {
  let n = 0;
  for (const c of String(name).toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** { col, row } (0 based) of an A1 reference. */
export function parseRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(String(ref).trim());
  return m ? { col: colIndex(m[1]), row: parseInt(m[2], 10) - 1 } : null;
}

const CURRENCY = {
  BRL: '"R$" #,##0.00', USD: '"$"#,##0.00', EUR: '#,##0.00 "€"', GBP: '"£"#,##0.00', JPY: '"¥"#,##0', CNY: '"¥"#,##0.00',
  KRW: '"₩"#,##0', RUB: '#,##0.00 "₽"', MXN: '"$"#,##0.00', ARS: '"$"#,##0.00', CAD: '"$"#,##0.00', AUD: '"$"#,##0.00',
  CHF: '"CHF" #,##0.00', INR: '"₹"#,##0.00', COP: '"$"#,##0', CLP: '"$"#,##0'
};

/** Excel serial date of YYYY-MM-DD (or a Date), or null. */
export function dateSerial(v) {
  let d = null;
  if (v instanceof Date) d = Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  else {
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) d = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) d = Date.UTC(+m[3], +m[2] - 1, +m[1]);
  }
  if (d == null || Number.isNaN(d)) return null;
  return Math.round((d - Date.UTC(1899, 11, 30)) / 86400000);
}

/** A number from text like "1,234.56", "1.234,56", "R$ 12,50", "45%" (percent stays 45), or null. */
export function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/^[A-Za-z]{0,3}\s?[$€£¥₩₹₽]\s?/, '').replace(/\s?[$€£¥₽]$/, '').replace(/%$/, '').replace(/[\s ]/g, '');
  if (!/^[-+]?(\d|[.,]\d)[\d.,]*$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = /,\d{3}$/.test(s) && lastDot < 0 && (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const NUMERIC = new Set(['number', 'integer', 'decimal', 'currency', 'percent']);

function normColumns(columns, rows) {
  let cols = (columns || []).map((c) => (typeof c === 'string' ? { header: c } : { ...c, header: c.header ?? c.name ?? c.key ?? '' }));
  if (!cols.length && rows.length) {
    const first = rows[0];
    cols = Array.isArray(first) ? first.map((_, i) => ({ header: colName(i) })) : Object.keys(first).map((k) => ({ header: k, key: k }));
  }
  return cols.map((c) => ({ ...c, type: String(c.type || '').toLowerCase() || null }));
}

/** Guesses a column type from its values when the spec gave none. */
function guessType(values) {
  const vals = values.filter((v) => v !== null && v !== undefined && v !== '' && !(typeof v === 'string' && v.startsWith('=')));
  if (!vals.length) return 'text';
  if (vals.every((v) => typeof v === 'boolean')) return 'boolean';
  if (vals.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) return 'date';
  if (vals.every((v) => typeof v === 'string' && /%\s*$/.test(v) && parseNumber(v) !== null)) return 'percent';
  if (vals.every((v) => typeof v === 'string' && /[$€£¥]/.test(v) && parseNumber(v) !== null)) return 'currency';
  if (vals.every((v) => typeof v === 'number' || (typeof v === 'string' && parseNumber(v) !== null))) {
    const nums = vals.map(parseNumber);
    return nums.every((n) => Number.isInteger(n)) ? 'integer' : 'number';
  }
  return 'text';
}

// ---- a tiny formula evaluator for cached values ----

function evaluate(formula, grid) {
  const src = String(formula).replace(/^=/, '');
  let i = 0;
  const peek = () => src.slice(i).match(/^\s*/)[0].length + i;
  const eat = (re) => {
    const at = peek();
    const m = re.exec(src.slice(at));
    if (!m || m.index !== 0) return null;
    i = at + m[0].length;
    return m;
  };
  const range = (a, b) => {
    const p = parseRef(a);
    const q = parseRef(b);
    const out = [];
    for (let r = Math.min(p.row, q.row); r <= Math.max(p.row, q.row); r++) for (let c = Math.min(p.col, q.col); c <= Math.max(p.col, q.col); c++) out.push(grid.get(`${c},${r}`));
    return out;
  };
  const value = (v) => (typeof v === 'number' ? v : v == null || v === '' ? 0 : NaN);
  const FN = {
    SUM: (xs) => xs.filter((x) => typeof x === 'number').reduce((a, b) => a + b, 0),
    AVERAGE: (xs) => { const n = xs.filter((x) => typeof x === 'number'); if (!n.length) throw new Error('div0'); return n.reduce((a, b) => a + b, 0) / n.length; },
    MIN: (xs) => { const n = xs.filter((x) => typeof x === 'number'); return n.length ? Math.min(...n) : 0; },
    MAX: (xs) => { const n = xs.filter((x) => typeof x === 'number'); return n.length ? Math.max(...n) : 0; },
    COUNT: (xs) => xs.filter((x) => typeof x === 'number').length,
    COUNTA: (xs) => xs.filter((x) => x !== undefined && x !== null && x !== '').length,
    ROUND: (xs) => { const f = 10 ** (xs[1] || 0); return Math.round(xs[0] * f) / f; },
    ABS: (xs) => Math.abs(xs[0])
  };
  const args = () => {
    const out = [];
    if (eat(/^\)/)) return out;
    do {
      const r = eat(/^\$?[A-Za-z]{1,3}\$?\d+\s*:\s*\$?[A-Za-z]{1,3}\$?\d+/);
      if (r) { const [a, b] = r[0].split(':'); out.push(...range(a, b)); } else out.push(expr());
    } while (eat(/^[,;]/));
    if (!eat(/^\)/)) throw new Error('syntax');
    return out;
  };
  const factor = () => {
    let m;
    if (eat(/^-/)) return -factor();
    if (eat(/^\+/)) return factor();
    if ((m = eat(/^\d+(\.\d+)?([eE][-+]?\d+)?/))) return Number(m[0]);
    if ((m = eat(/^([A-Za-z]+)\s*\(/))) {
      const f = FN[m[1].toUpperCase()];
      if (!f) throw new Error('fn');
      return f(args());
    }
    if ((m = eat(/^\$?[A-Za-z]{1,3}\$?\d+/))) return value(grid.get(`${parseRef(m[0]).col},${parseRef(m[0]).row}`));
    if (eat(/^\(/)) { const v = expr(); if (!eat(/^\)/)) throw new Error('syntax'); return v; }
    throw new Error('syntax');
  };
  const pow = () => { let v = factor(); while (eat(/^\^/)) v **= factor(); return v; };
  const term = () => {
    let v = pow();
    for (let m; (m = eat(/^[*/]/));) { const r = pow(); if (m[0] === '/' && r === 0) throw new Error('div0'); v = m[0] === '*' ? v * r : v / r; }
    return v;
  };
  const expr = () => {
    let v = term();
    for (let m; (m = eat(/^[-+]/));) v = m[0] === '+' ? v + term() : v - term();
    return v;
  };
  try {
    const v = expr();
    if (peek() < src.length) return undefined;
    return Number.isFinite(v) ? v : undefined;
  } catch { return undefined; }
}

/** A clean, unique sheet name (31 chars, none of []:*?/\). */
function sheetName(name, used, n) {
  let s = String(name || `Sheet${n}`).replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${n}`;
  if (s.toLowerCase() === 'history') s = 'History 1';
  let k = 2;
  const base = s;
  while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)} ${k++}`;
  used.add(s.toLowerCase());
  return s;
}

const quoteSheet = (name) => `'${name.replace(/'/g, "''")}'`;

/**
 * The XLSX file of a workbook spec.
 * @param {{ sheets: object[], title?: string, currency?: string }} spec
 * @returns {{ bytes: Uint8Array, notes: string[] }}
 */
export function workbookXlsx(spec, opts = {}) {
  const sheetsIn = Array.isArray(spec?.sheets) && spec.sheets.length ? spec.sheets : [{ name: 'Sheet1', columns: [], rows: [] }];
  const strings = [];
  const stringIndex = new Map();
  const str = (s) => {
    s = String(s);
    if (!stringIndex.has(s)) { stringIndex.set(s, strings.length); strings.push(s); }
    return stringIndex.get(s);
  };
  const numFmts = [];
  const fmtId = (code) => {
    const found = numFmts.find((f) => f.code === code);
    if (found) return found.id;
    const id = 164 + numFmts.length;
    numFmts.push({ id, code });
    return id;
  };
  const xfs = [{ numFmt: 0, bold: false, header: false }];
  const xf = (numFmt = 0, bold = false, header = false) => {
    let i = xfs.findIndex((x) => x.numFmt === numFmt && x.bold === bold && x.header === header);
    if (i < 0) { xfs.push({ numFmt, bold, header }); i = xfs.length - 1; }
    return i;
  };
  const fmtFor = (col) => {
    switch (col.type) {
      case 'integer': return 3;
      case 'number': case 'decimal': return 4;
      case 'percent': return col.decimals === 0 ? 9 : 10;
      case 'date': return 14;
      case 'currency': return fmtId(CURRENCY[String(col.currency || spec.currency || opts.currency || 'USD').toUpperCase()] || CURRENCY.USD);
      default: return 0;
    }
  };

  const used = new Set();
  const out = [];
  const notes = [];
  const charts = [];
  sheetsIn.forEach((sh, si) => {
    const name = sheetName(sh.name, used, si + 1);
    const rowsIn = Array.isArray(sh.rows) ? sh.rows : [];
    const cols = normColumns(sh.columns, rowsIn);
    const matrix = rowsIn.map((r) => (Array.isArray(r) ? r : cols.map((c) => r?.[c.key ?? c.header] ?? r?.[c.header])));
    cols.forEach((c, i) => { if (!c.type) c.type = guessType(matrix.map((r) => r[i])); });
    const grid = new Map();
    const cells = new Map();
    const put = (col, row, cell) => { cells.set(`${col},${row}`, { col, row, ...cell }); };
    const hasHeader = cols.some((c) => c.header !== '' && c.header != null);
    const headerRows = hasHeader ? 1 : 0;
    if (hasHeader) cols.forEach((c, i) => { put(i, 0, { t: 's', v: str(c.header), s: xf(0, true, true) }); grid.set(`${i},0`, String(c.header)); });
    const formulas = [];
    matrix.forEach((r, ri) => {
      const row = ri + headerRows;
      r.forEach((v, ci) => {
        const col = cols[ci] || { type: 'text' };
        if (v === null || v === undefined || v === '') return;
        if (typeof v === 'string' && /^=\s*\S/.test(v)) { formulas.push({ col: ci, row, f: v.trim().slice(1), s: xf(fmtFor(col)) }); return; }
        if (col.type === 'date') {
          const d = dateSerial(v);
          if (d !== null) { put(ci, row, { v: d, s: xf(14) }); grid.set(`${ci},${row}`, d); return; }
        }
        if (col.type === 'boolean' && typeof v === 'boolean') { put(ci, row, { t: 'b', v: v ? 1 : 0 }); return; }
        if (NUMERIC.has(col.type) || typeof v === 'number') {
          let n = parseNumber(v);
          if (n !== null && col.type === 'percent' && (typeof v === 'string' ? /%\s*$/.test(v) : Math.abs(n) > 1)) n /= 100;
          if (n !== null) { put(ci, row, { v: n, s: xf(fmtFor(col)) }); grid.set(`${ci},${row}`, n); return; }
        }
        put(ci, row, { t: 's', v: str(v) });
        grid.set(`${ci},${row}`, String(v));
      });
    });
    let lastRow = matrix.length + headerRows - 1;
    if (sh.totals) {
      const tot = sh.totals === true ? {} : sh.totals;
      const row = lastRow + 1;
      const which = tot.columns ? tot.columns.map(colIndex) : cols.map((c, i) => (NUMERIC.has(c.type) && i > 0 ? i : -1)).filter((i) => i >= 0);
      put(0, row, { t: 's', v: str(tot.label || 'Total'), s: xf(0, true) });
      for (const ci of which) formulas.push({ col: ci, row, f: `SUM(${colName(ci)}${headerRows + 1}:${colName(ci)}${lastRow + 1})`, s: xf(fmtFor(cols[ci] || {}), true) });
      lastRow = row;
    }
    for (const f of sh.formulas || []) {
      const p = parseRef(f.cell);
      if (!p || !f.formula) continue;
      const col = cols[p.col] || {};
      formulas.push({ col: p.col, row: p.row, f: String(f.formula).trim().replace(/^=/, ''), s: xf(f.format ? fmtFor({ type: f.format, currency: f.currency }) : fmtFor(col), !!f.bold) });
      lastRow = Math.max(lastRow, p.row);
    }
    for (const f of formulas) {
      const v = evaluate(f.f, grid);
      if (v !== undefined) grid.set(`${f.col},${f.row}`, v);
      put(f.col, f.row, { f: f.f, v, s: f.s });
    }
    const maxCol = Math.max(cols.length, ...[...cells.values()].map((c) => c.col + 1), 1);
    const widths = Array.from({ length: maxCol }, (_, i) => {
      if (cols[i]?.width) return Math.min(100, Math.max(4, Number(cols[i].width)));
      let w = String(cols[i]?.header ?? '').length + 2;
      for (const r of matrix) {
        const v = r[i];
        if (v != null) w = Math.max(w, Math.min(60, String(v).length + (cols[i]?.type === 'currency' ? 5 : 2)));
      }
      if (cols[i]?.type === 'date') w = Math.max(w, 12);
      return Math.max(8, w);
    });
    const byRow = new Map();
    for (const c of cells.values()) { if (!byRow.has(c.row)) byRow.set(c.row, []); byRow.get(c.row).push(c); }
    const rowsXml = [...byRow.keys()].sort((a, b) => a - b).map((r) => {
      const cs = byRow.get(r).sort((a, b) => a.col - b.col).map((c) => {
        const ref = `${colName(c.col)}${r + 1}`;
        const s = c.s ? ` s="${c.s}"` : '';
        if (c.f !== undefined) return `<c r="${ref}"${s}><f>${escXml(c.f)}</f>${c.v !== undefined ? `<v>${c.v}</v>` : ''}</c>`;
        if (c.t === 's') return `<c r="${ref}"${s} t="s"><v>${c.v}</v></c>`;
        if (c.t === 'b') return `<c r="${ref}"${s} t="b"><v>${c.v}</v></c>`;
        return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
      }).join('');
      return `<row r="${r + 1}">${cs}</row>`;
    }).join('');
    const lastCell = `${colName(maxCol - 1)}${Math.max(lastRow, 0) + 1}`;
    const freeze = hasHeader && sh.freeze !== false;
    const filterRef = `A1:${colName(Math.max(cols.length, 1) - 1)}${matrix.length + headerRows}`;
    const filter = hasHeader && sh.filter !== false && matrix.length > 0;
    const view = freeze
      ? `<sheetViews><sheetView ${si === 0 ? 'tabSelected="1" ' : ''}workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView ${si === 0 ? 'tabSelected="1" ' : ''}workbookViewId="0"/></sheetViews>`;
    let drawing = '';
    if (sh.chart) {
      const ch = chartSpec(sh.chart, cols, matrix, headerRows, name, grid);
      if (ch) {
        charts.push({ sheet: si, xml: ch, anchorCol: maxCol + 1 });
        drawing = '<drawing r:id="rId1"/>';
      } else notes.push('xlsx_chart_skipped');
    }
    const xml = `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><dimension ref="A1:${lastCell}"/>${view}<sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rowsXml}</sheetData>${filter ? `<autoFilter ref="${filterRef}"/>` : ''}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${drawing}</worksheet>`;
    out.push({ name, xml, filter: filter ? filterRef : null });
  });

  const files = [];
  const ct = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ];
  out.forEach((s, i) => {
    files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml });
    ct.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });
  charts.forEach((c, n) => {
    const k = n + 1;
    files.push({ name: `xl/worksheets/_rels/sheet${c.sheet + 1}.xml.rels`, data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>` });
    files.push({ name: `xl/drawings/drawing${k}.xml`, data: drawingXml(c.anchorCol) });
    files.push({ name: `xl/drawings/_rels/drawing${k}.xml.rels`, data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/chart" Target="../charts/chart${k}.xml"/></Relationships>` });
    files.push({ name: `xl/charts/chart${k}.xml`, data: c.xml });
    ct.push(`<Override PartName="/xl/drawings/drawing${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    ct.push(`<Override PartName="/xl/charts/chart${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
  });
  const defined = out.map((s, i) => (s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${escXml(quoteSheet(s.name))}!${s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('');
  const workbook = `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16000" windowHeight="9000" activeTab="0"/></bookViews><sheets>${out.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const wbRels = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${out.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${out.length + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${out.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  const sst = `${XML}<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t xml:space="preserve">${escXml(s)}</t></si>`).join('')}</sst>`;
  const styles = `${XML}<styleSheet xmlns="${MAIN}">${numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${escXml(f.code)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF7F7F7F"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.map((x) => `<xf numFmtId="${x.numFmt}" fontId="${x.bold ? 1 : 0}" fillId="${x.header ? 2 : 0}" borderId="${x.header ? 1 : 0}" xfId="0"${x.numFmt ? ' applyNumberFormat="1"' : ''}${x.bold ? ' applyFont="1"' : ''}${x.header ? ' applyFill="1" applyBorder="1"' : ''}/>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  files.unshift(
    { name: '[Content_Types].xml', data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ct.join('')}</Types>` },
    { name: '_rels/.rels', data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: coreXml({ title: spec.title }) },
    { name: 'docProps/app.xml', data: `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>hivedesk</Application></Properties>` },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/sharedStrings.xml', data: sst }
  );
  return { bytes: zip(files), notes };
}

function drawingXml(col) {
  return `${XML}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${col + 8}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>19</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
}

const PALETTE = ['2F5597', 'C55A11', '548235', '7F6000', '7030A0', '1F7A7A'];

function chartSpec(chart, cols, matrix, headerRows, sheet, grid) {
  const n = matrix.length;
  if (!n) return null;
  const first = headerRows + 1;
  const last = headerRows + n;
  const catRange = chart.categories || `A${first}:A${last}`;
  let series = Array.isArray(chart.series) && chart.series.length ? chart.series : null;
  if (!series) {
    series = cols.map((c, i) => (i > 0 && NUMERIC.has(c.type) ? { name: c.header, values: `${colName(i)}${first}:${colName(i)}${last}` } : null)).filter(Boolean);
  }
  if (!series.length) return null;
  const sq = quoteSheet(sheet);
  const abs = (r) => r.replace(/\$/g, '').replace(/([A-Z]+)(\d+)/gi, '$$$1$$$2');
  const cellsOf = (r) => {
    const [a, b] = r.replace(/\$/g, '').split(':');
    const p = parseRef(a);
    const q = parseRef(b || a);
    if (!p || !q) return [];
    const out = [];
    for (let row = p.row; row <= q.row; row++) for (let col = p.col; col <= q.col; col++) out.push(grid.get(`${col},${row}`));
    return out;
  };
  const cats = cellsOf(catRange);
  const strCache = (vals) => `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${escXml(v ?? '')}</c:v></c:pt>`).join('')}</c:strCache>`;
  const numCache = (vals) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => (typeof v === 'number' ? `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>` : '')).join('')}</c:numCache>`;
  const line = chart.type === 'line';
  const sers = series.map((s, i) => {
    const color = PALETTE[i % PALETTE.length];
    const spPr = line ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>` : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${escXml(s.name || `Series ${i + 1}`)}</c:v></c:tx>${spPr}<c:cat><c:strRef><c:f>${escXml(sq)}!${abs(catRange)}</c:f>${strCache(cats.map((v) => (v == null ? '' : String(v))))}</c:strRef></c:cat><c:val><c:numRef><c:f>${escXml(sq)}!${abs(s.values)}</c:f>${numCache(cellsOf(s.values))}</c:numRef></c:val>${line ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const body = line
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${sers}<c:marker val="1"/><c:axId val="50010"/><c:axId val="50020"/></c:lineChart>`
    : `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${sers}<c:gapWidth val="150"/><c:axId val="50010"/><c:axId val="50020"/></c:barChart>`;
  const title = chart.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>${escXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${body}<c:catAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:tickLblPos val="nextTo"/><c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

/** A workbook spec from markdown tables (each table one sheet), or null when the text has none. */
export function specFromTables(tables, title) {
  if (!tables.length) return null;
  return {
    title,
    sheets: tables.map((t, i) => ({ name: t.name || (tables.length > 1 ? `Table ${i + 1}` : title || 'Sheet1'), columns: t.header, rows: t.rows }))
  };
}
