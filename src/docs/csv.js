// CSV and TSV for the workbook model: one sheet in, one sheet out. Detects the delimiter (comma, semicolon,
// tab, pipe), keeps quoted fields with line breaks, reads numbers in both 1,234.5 and 1.234,5 styles and keeps
// formulas ("=SUM(A1:A3)") as formulas. Isomorphic (no node: imports).
import { normBook } from './model.js';
import { addr, createCalc, parseAddr } from './formula.js';

const BOM = '﻿';

/** The most likely delimiter of CSV text (counted on the first lines outside quotes). */
export function detectDelimiter(text) {
  const sample = String(text || '').slice(0, 8000).split(/\r?\n/).slice(0, 20).filter((l) => l.trim());
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = sample.map((l) => { let n = 0; let q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; });
    if (!counts.length || !counts[0]) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const score = same * 10 + counts[0];
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** Rows of fields from CSV text (RFC 4180, forgiving). */
export function parseCsv(text, delimiter) {
  const src = String(text || '').replace(/^﻿/, '');
  const d = delimiter || detectDelimiter(src);
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
      continue;
    }
    if (c === '"' && !field) { q = true; quoted = true; continue; }
    if (c === d) { row.push(quoted ? { text: field } : field); field = ''; quoted = false; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(quoted ? { text: field } : field);
      rows.push(row);
      row = []; field = ''; quoted = false;
      continue;
    }
    field += c;
  }
  if (field || quoted || row.length) { row.push(quoted ? { text: field } : field); rows.push(row); }
  return rows.map((r) => r.map((f) => (typeof f === 'object' ? f.text : f))).filter((r, i, a) => !(i === a.length - 1 && r.length === 1 && r[0] === ''));
}

/** A number from a CSV field (1234.5, 1,234.5, 1.234,5, 12%), or null. */
export function csvNumber(s) {
  const t = String(s).trim();
  if (!t || !/^[-+]?[\d.,\s]+%?$/.test(t) || !/\d/.test(t)) return null;
  const pct = t.endsWith('%');
  let n = t.replace(/[%\s]/g, '');
  const lastDot = n.lastIndexOf('.');
  const lastComma = n.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    n = lastComma > lastDot ? n.replace(/\./g, '').replace(',', '.') : n.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // "1,234" with groups of three reads as thousands; "1,5" as a decimal comma.
    n = /^[-+]?\d{1,3}(,\d{3})+$/.test(n) ? n.replace(/,/g, '') : (n.split(',').length === 2 ? n.replace(',', '.') : null);
  } else if (/^[-+]?\d{1,3}(\.\d{3}){2,}$/.test(n)) n = n.replace(/\./g, '');
  if (n == null) return null;
  const v = Number(n);
  return Number.isFinite(v) ? (pct ? v / 100 : v) : null;
}

/**
 * Numbers per column with a reader that sees the whole column (the engine passes numberparrot's, see
 * src/libs/numbers.js): [column][row] -> number | null. A reader that fails or answers oddly gives way to csvNumber.
 */
function readColumns(rows, column) {
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const out = [];
  for (let c = 0; c < width; c++) {
    const vals = rows.map((r) => (/^=[A-Za-z(]/.test(r[c] ?? '') ? '' : r[c] ?? ''));
    let got = null;
    try { got = column(vals); } catch { got = null; }
    out.push(Array.isArray(got) && got.length === vals.length ? got.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : vals.map((v) => csvNumber(v)));
  }
  return out;
}

/**
 * A workbook from CSV text.
 * @param {string|Uint8Array} input
 * @param {{ name?: string, delimiter?: string, column?: (values: string[]) => Array<number | null> }} [o]
 */
export function readCsv(input, o = {}) {
  const text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const rows = parseCsv(text, o.delimiter);
  const byColumn = o.column ? readColumns(rows, o.column) : null;
  const cells = {};
  rows.forEach((r, ri) => r.forEach((f, ci) => {
    if (f === '') return;
    const k = addr(ci, ri);
    if (/^=[A-Za-z(]/.test(f)) { cells[k] = { f: f.slice(1) }; return; }
    const n = byColumn ? byColumn[ci][ri] : csvNumber(f);
    cells[k] = n != null ? { v: n, ...(f.trim().endsWith('%') ? { s: { fmt: '0%' } } : {}) } : { v: f };
  }));
  const name = String(o.name || 'Sheet1').replace(/\.(csv|tsv|txt)$/i, '');
  return normBook({ title: name, sheets: [{ name: name.slice(0, 31) || 'Sheet1', cells }] });
}

const quote = (s, d) => (/["\r\n]/.test(s) || s.includes(d) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The used range of a sheet: { rows, cols } counts. */
export function usedSize(sheet) {
  let rows = 0;
  let cols = 0;
  for (const k of Object.keys(sheet.cells || {})) {
    const p = parseAddr(k);
    if (!p) continue;
    rows = Math.max(rows, p.r + 1);
    cols = Math.max(cols, p.c + 1);
  }
  return { rows, cols };
}

/**
 * CSV text of one sheet of a workbook.
 * @param {object} book
 * @param {{ sheet?: number|string, delimiter?: string, values?: boolean, bom?: boolean }} [o] values writes computed
 *   values instead of formulas (the default, what other programs expect from CSV)
 */
export function writeCsv(book, o = {}) {
  const b = normBook(book);
  const sh = typeof o.sheet === 'string' ? b.sheets.find((s) => s.name === o.sheet) || b.sheets[0] : b.sheets[o.sheet || 0] || b.sheets[0];
  const d = o.delimiter || ',';
  const calc = o.values === false ? null : createCalc(b);
  const { rows, cols } = usedSize(sh);
  const lines = [];
  for (let r = 0; r < rows; r++) {
    const out = [];
    for (let c = 0; c < cols; c++) {
      const k = addr(c, r);
      const cell = sh.cells[k];
      let v = '';
      if (cell) {
        if (cell.f && !calc) v = `=${cell.f}`;
        else if (cell.f) { const x = calc.value(sh.name, k); v = x && typeof x === 'object' ? (x.err || '') : x ?? ''; } else v = cell.v ?? '';
      }
      if (typeof v === 'number') v = Number(v.toPrecision(15));
      if (typeof v === 'boolean') v = v ? 'TRUE' : 'FALSE';
      out.push(quote(String(v), d));
    }
    lines.push(out.join(d));
  }
  return (o.bom ? BOM : '') + lines.join('\r\n') + (lines.length ? '\r\n' : '');
}
