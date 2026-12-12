// Statistics on a small table the person pastes or uploads (CSV, TSV or semicolon separated, decimal commas
// allowed): the numeric columns get descriptive statistics, and the tests asked for run on named columns
// (t test or ANOVA of a column by a group column, correlation, simple regression, chi-square of two category
// columns). Everything is computed here with stats.js, no model involved. Isomorphic (no node: imports).
import { describe, tTestIndependent, anova, pearson, spearman, regression, chiSquare, markdownTable, interpret, round } from './stats.js';

const bad = (msg) => Object.assign(new Error(msg), { code: 'bad_request' });

/** The delimiter with the same non zero count on the first lines (comma, semicolon, tab, pipe). */
function delimiterOf(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',';
  let score = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => { let n = 0; let q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; });
    if (!counts[0]) continue;
    const s = counts.filter((c) => c === counts[0]).length * 10 + counts[0];
    if (s > score) { score = s; best = d; }
  }
  return best;
}

/** Rows of cells of CSV text (RFC 4180 quotes, any of the usual delimiters). */
export function parseTable(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const d = delimiterOf(src);
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === d) { row.push(cell.trim()); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return { delimiter: d, rows: rows.filter((r) => r.some((x) => x !== '')) };
}

/** A cell as a number ("1.234,5", "1,234.5", "12,5", "3e2") or null. */
export function cellNumber(s, decimalComma) {
  let t = String(s ?? '').trim().replace(/\s/g, '');
  if (!t) return null;
  if (decimalComma) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,(?=\d{3}(\D|$))/g, '');
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? Number(t) : null;
}

/**
 * The table as columns: { name, values (strings), numbers (number|null per row), numeric }.
 * A column is numeric when at least 80% of its non empty cells are numbers.
 */
export function tableColumns(text) {
  const { rows, delimiter } = parseTable(text);
  if (rows.length < 2) throw bad('the table needs a header row and at least one row of data');
  const header = rows[0].map((h, i) => h || `col${i + 1}`);
  const body = rows.slice(1);
  // a semicolon file with "12,5" cells uses the decimal comma
  const decimalComma = delimiter !== ',' && body.some((r) => r.some((c) => /^\s*-?\d+,\d+\s*$/.test(c)));
  const columns = header.map((name, i) => {
    const values = body.map((r) => r[i] ?? '');
    const numbers = values.map((v) => cellNumber(v, decimalComma));
    const filled = values.filter((v) => v !== '').length;
    const numeric = filled > 0 && numbers.filter((v) => v !== null).length >= 0.8 * filled;
    return { name, values, numbers, numeric };
  });
  return { columns, rows: body.length, delimiter, decimalComma };
}

const find = (cols, name, what) => {
  const c = cols.find((x) => x.name === name) || cols.find((x) => x.name.toLowerCase() === String(name || '').toLowerCase());
  if (!c) throw bad(`no column called "${name}" for ${what} (columns: ${cols.map((x) => x.name).join(', ')})`);
  return c;
};
const nums = (c) => c.numbers.filter((v) => v !== null);
const pairsOf = (a, b) => {
  const x = [];
  const y = [];
  a.numbers.forEach((v, i) => { if (v !== null && b.numbers[i] !== null) { x.push(v); y.push(b.numbers[i]); } });
  return [x, y];
};
const groupsOf = (col, by) => {
  const g = new Map();
  col.numbers.forEach((v, i) => { const k = by.values[i]; if (v === null || !k) return; if (!g.has(k)) g.set(k, []); g.get(k).push(v); });
  return g;
};

/**
 * Statistics of a table.
 * @param {string} text CSV, TSV or semicolon separated text with a header row
 * @param {{ tests?: Array<{ test: 'ttest'|'anova'|'pearson'|'spearman'|'regression'|'chisq', column?: string, by?: string, x?: string, y?: string }>, lang?: string }} [o]
 * @returns {{ rows: number, columns: Array<{ name: string, numeric: boolean }>, describe: object[], tests: object[], markdown: string }}
 */
export function tableStats(text, o = {}) {
  const lang = o.lang || 'pt-BR';
  const pt = /^pt/.test(lang);
  const t = tableColumns(text);
  const described = t.columns.filter((c) => c.numeric && nums(c).length).map((c) => {
    const r = describe(nums(c));
    return { column: c.name, result: r, markdown: markdownTable(r, lang), text: interpret(r, lang) };
  });
  const tests = [];
  for (const spec of (o.tests || []).slice(0, 12)) {
    const kind = String(spec.test || '');
    let r;
    let title;
    if (kind === 'ttest' || kind === 'anova') {
      const col = find(t.columns, spec.column, kind);
      const by = find(t.columns, spec.by, kind);
      const g = groupsOf(col, by);
      const names = [...g.keys()];
      if (kind === 'ttest') {
        if (names.length !== 2) throw bad(`a t test needs exactly 2 groups in "${by.name}", there are ${names.length}`);
        r = tTestIndependent(g.get(names[0]), g.get(names[1]));
        r.groups = names;
      } else r = anova(names.map((k) => g.get(k)), names);
      title = `${col.name} ~ ${by.name}`;
    } else if (kind === 'pearson' || kind === 'spearman' || kind === 'regression') {
      const x = find(t.columns, spec.x, kind);
      const y = find(t.columns, spec.y, kind);
      const [a, b] = pairsOf(x, y);
      r = kind === 'pearson' ? pearson(a, b) : kind === 'spearman' ? spearman(a, b) : regression(a, b, { names: [x.name] });
      title = kind === 'regression' ? `${y.name} ~ ${x.name}` : `${x.name} x ${y.name}`;
    } else if (kind === 'chisq') {
      const x = find(t.columns, spec.x, kind);
      const y = find(t.columns, spec.y, kind);
      const xs = [...new Set(x.values.filter(Boolean))];
      const ys = [...new Set(y.values.filter(Boolean))];
      const table = xs.map((a) => ys.map((b) => x.values.filter((v, i) => v === a && y.values[i] === b).length));
      r = chiSquare(table);
      title = `${x.name} x ${y.name}`;
    } else throw bad(`unknown test: ${kind}`);
    tests.push({ test: kind, title, result: r, markdown: markdownTable(r, lang), text: interpret(r, lang) });
  }
  const md = [
    `${pt ? 'Tabela' : 'Table'}: ${t.rows} ${pt ? 'linhas' : 'rows'}, ${t.columns.length} ${pt ? 'colunas' : 'columns'}.`,
    ...described.map((d) => `### ${d.column}\n\n${d.markdown}\n\n${d.text}`),
    ...tests.map((x) => `### ${x.title}\n\n${x.markdown}\n\n${x.text}`)
  ].join('\n\n');
  return {
    rows: t.rows, decimalComma: t.decimalComma,
    columns: t.columns.map((c) => ({ name: c.name, numeric: c.numeric })),
    describe: described.map((d) => ({ column: d.column, n: d.result.n, mean: Number(round(d.result.mean)), sd: Number(round(d.result.sd)), median: Number(round(d.result.median)), min: d.result.min, max: d.result.max, markdown: d.markdown, text: d.text })),
    tests: tests.map((x) => ({ test: x.test, title: x.title, p: x.result.p, result: x.result, markdown: x.markdown, text: x.text })),
    markdown: md
  };
}
