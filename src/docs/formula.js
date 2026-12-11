// The spreadsheet formula engine: tokenizer, parser, evaluator with about 110 functions, cross sheet
// references, ranges, cycle detection, relative copy and row or column insertion. Import free, so the
// editor in the browser loads the same file the engine tests (served at /api/docs/lib/formula.js).
//
// A workbook for the engine: { sheets: [{ name, cells: { A1: { v, f? } } }] } where f is the formula text
// without the leading "=". Values: number, string, boolean, null (empty) or an error { err: '#DIV/0!' }.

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

/** { c, r } (0 based) of an A1 address, or null. */
export function parseAddr(a) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(String(a).trim());
  return m ? { c: colIndex(m[1]), r: parseInt(m[2], 10) - 1 } : null;
}

/** The A1 address of a 0 based column and row. */
export const addr = (c, r) => `${colName(c)}${r + 1}`;

/** { c1, r1, c2, r2 } of "A1:B5" or "A1". */
export function parseRange(s) {
  const [a, b] = String(s).split(':');
  const p = parseAddr(a);
  const q = b ? parseAddr(b) : p;
  if (!p || !q) return null;
  return { c1: Math.min(p.c, q.c), r1: Math.min(p.r, q.r), c2: Math.max(p.c, q.c), r2: Math.max(p.r, q.r) };
}

export const ERR = {
  DIV0: '#DIV/0!', VALUE: '#VALUE!', REF: '#REF!', NAME: '#NAME?', NUM: '#NUM!', NA: '#N/A', CIRC: '#CIRC!', NULL: '#NULL!'
};
const ERRORS = new Set(Object.values(ERR));
const err = (e) => ({ err: e });
export const isErr = (v) => v != null && typeof v === 'object' && typeof v.err === 'string';

// Function names people type in Portuguese and Spanish spreadsheets, mapped to the English ones.
const ALIASES = {
  SOMA: 'SUM', MEDIA: 'AVERAGE', 'MÉDIA': 'AVERAGE', SE: 'IF', 'CONT.SE': 'COUNTIF', 'CONT.SES': 'COUNTIFS', PROCV: 'VLOOKUP', PROCH: 'HLOOKUP',
  PROCX: 'XLOOKUP', SOMASE: 'SUMIF', SOMASES: 'SUMIFS', 'MÉDIASE': 'AVERAGEIF', MEDIASE: 'AVERAGEIF', MAXIMO: 'MAX', 'MÁXIMO': 'MAX', MINIMO: 'MIN', 'MÍNIMO': 'MIN',
  ARRED: 'ROUND', ARREDONDAR: 'ROUND', 'ARREDONDAR.PARA.CIMA': 'ROUNDUP', 'ARREDONDAR.PARA.BAIXO': 'ROUNDDOWN', CONCATENAR: 'CONCATENATE', HOJE: 'TODAY', AGORA: 'NOW',
  E: 'AND', OU: 'OR', 'NÃO': 'NOT', NAO: 'NOT', SEERRO: 'IFERROR', 'CONT.VALORES': 'COUNTA', 'CONT.NÚM': 'COUNT', 'CONT.NUM': 'COUNT', 'ÍNDICE': 'INDEX', INDICE: 'INDEX',
  CORRESP: 'MATCH', RAIZ: 'SQRT', 'POTÊNCIA': 'POWER', POTENCIA: 'POWER', ABS: 'ABS', INT: 'INT', ANO: 'YEAR', 'MÊS': 'MONTH', MES: 'MONTH', DIA: 'DAY', DATA: 'DATE',
  'MAIÚSCULA': 'UPPER', MAIUSCULA: 'UPPER', 'MINÚSCULA': 'LOWER', MINUSCULA: 'LOWER', ESQUERDA: 'LEFT', DIREITA: 'RIGHT', 'EXT.TEXTO': 'MID', NUM_CARACT: 'LEN',
  ARRUMAR: 'TRIM', SUBSTITUIR: 'SUBSTITUTE', TEXTO: 'TEXT', VALOR: 'VALUE', MED: 'MEDIAN', 'DESVPAD': 'STDEV', 'MAIOR': 'LARGE', 'MENOR': 'SMALL', 'SOMARPRODUTO': 'SUMPRODUCT',
  SUMA: 'SUM', PROMEDIO: 'AVERAGE', SI: 'IF', 'CONTAR.SI': 'COUNTIF', BUSCARV: 'VLOOKUP', 'SUMAR.SI': 'SUMIF', REDONDEAR: 'ROUND', HOY: 'TODAY', Y: 'AND', O: 'OR', 'SI.ERROR': 'IFERROR'
};

/* ---------------- tokenizer ---------------- */

const SHEET = "(?:'(?:[^']|'')+'|[A-Za-z_\\u00C0-\\uFFFF][\\w.\\u00C0-\\uFFFF]*)!";
const CELL = '\\$?[A-Za-z]{1,3}\\$?\\d{1,7}';
const TOKEN = new RegExp([
  '(\\s+)',
  `((?:${SHEET})?${CELL}(?::${CELL})?)(?![\\w(])`,
  `((?:${SHEET})?\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3})(?![\\w(])`,
  '(\\d+(?:\\.\\d*)?(?:[eE][+-]?\\d+)?|\\.\\d+(?:[eE][+-]?\\d+)?)',
  '("(?:[^"]|"")*")',
  '(#(?:DIV\\/0!|VALUE!|REF!|NAME\\?|NUM!|N\\/A|NULL!|CIRC!))',
  '([A-Za-z_\\u00C0-\\uFFFF][\\w.\\u00C0-\\uFFFF]*)(?=\\s*\\()',
  '(TRUE|FALSE|VERDADEIRO|FALSO)(?![\\w(])',
  '(<=|>=|<>|[-+*/^&=<>%(),;:{}])'
].join('|'), 'yi');

/**
 * Tokens of a formula (without the "=").
 * @returns {Array<{ t: 'ref'|'col'|'num'|'str'|'err'|'fn'|'bool'|'op'|'name', v: string, at: number }>}
 */
export function tokenize(src) {
  const out = [];
  const s = String(src);
  let i = 0;
  while (i < s.length) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(s);
    if (!m) {
      const w = /^[A-Za-z_\u00C0-\uFFFF][\w.\u00C0-\uFFFF]*/.exec(s.slice(i));
      if (w) { out.push({ t: 'name', v: w[0], at: i }); i += w[0].length; continue; }
      throw Object.assign(new Error(`bad formula near "${s.slice(i, i + 8)}"`), { code: ERR.NAME });
    }
    const [all, ws, ref, col, numb, str, e, fn, bool, op] = m;
    if (ws === undefined) {
      if (ref !== undefined) out.push({ t: 'ref', v: ref, at: i });
      else if (col !== undefined) out.push({ t: 'col', v: col, at: i });
      else if (numb !== undefined) out.push({ t: 'num', v: numb, at: i });
      else if (str !== undefined) out.push({ t: 'str', v: str.slice(1, -1).replace(/""/g, '"'), at: i });
      else if (e !== undefined) out.push({ t: 'err', v: e.toUpperCase(), at: i });
      else if (fn !== undefined) out.push({ t: 'fn', v: fn, at: i });
      else if (bool !== undefined) out.push({ t: 'bool', v: /^(TRUE|VERDADEIRO)$/i.test(bool) ? 'TRUE' : 'FALSE', at: i });
      else out.push({ t: 'op', v: op === ';' ? ',' : op, at: i });
    }
    i += all.length;
  }
  return out;
}

/* ---------------- parser ---------------- */

function splitSheet(ref) {
  const bang = ref.lastIndexOf('!');
  if (bang < 0) return { sheet: null, body: ref };
  let sheet = ref.slice(0, bang);
  if (sheet.startsWith("'")) sheet = sheet.slice(1, -1).replace(/''/g, "'");
  return { sheet, body: ref.slice(bang + 1) };
}

/** Parses a formula into an AST. Throws on a syntax error. */
export function parse(src) {
  const toks = tokenize(String(src).replace(/^=/, ''));
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  const expect = (v) => { if (!isOp(v)) throw Object.assign(new Error(`expected ${v}`), { code: ERR.VALUE }); p++; };
  const bin = (next, ops) => () => {
    let left = next();
    while (peek()?.t === 'op' && ops.includes(peek().v)) { const op = toks[p++].v; left = { k: 'bin', op, a: left, b: next() }; }
    return left;
  };
  const primary = () => {
    const tk = toks[p++];
    if (!tk) throw Object.assign(new Error('formula ends too early'), { code: ERR.VALUE });
    switch (tk.t) {
      case 'num': return { k: 'num', v: Number(tk.v) };
      case 'str': return { k: 'str', v: tk.v };
      case 'bool': return { k: 'bool', v: tk.v === 'TRUE' };
      case 'err': return { k: 'err', v: tk.v };
      case 'ref': {
        const { sheet, body } = splitSheet(tk.v);
        const r = parseRange(body.replace(/\$/g, ''));
        return body.includes(':') ? { k: 'range', sheet, ...r } : { k: 'ref', sheet, c: r.c1, r: r.r1 };
      }
      case 'col': {
        const { sheet, body } = splitSheet(tk.v);
        const [a, b] = body.replace(/\$/g, '').split(':');
        return { k: 'range', sheet, c1: Math.min(colIndex(a), colIndex(b)), r1: 0, c2: Math.max(colIndex(a), colIndex(b)), r2: 1048575 };
      }
      case 'fn': {
        const name = tk.v.toUpperCase();
        expect('(');
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            if (isOp(',') || isOp(')')) args.push({ k: 'empty' }); else args.push(cmp());
            if (isOp(',')) { p++; continue; }
            break;
          }
        }
        expect(')');
        return { k: 'fn', name: ALIASES[name] || name, args };
      }
      case 'name': return { k: 'name', v: tk.v };
      case 'op':
        if (tk.v === '(') { const e = cmp(); expect(')'); return e; }
        if (tk.v === '{') {
          const rows = [[]];
          while (!isOp('}')) {
            if (isOp(',')) { p++; continue; }
            rows[rows.length - 1].push(cmp());
          }
          p++;
          return { k: 'array', rows };
        }
        break;
      default: break;
    }
    throw Object.assign(new Error(`unexpected "${tk.v}"`), { code: ERR.VALUE });
  };
  const postfix = () => {
    let e = primary();
    while (isOp('%')) { p++; e = { k: 'pct', a: e }; }
    return e;
  };
  const unary = () => {
    if (isOp('-') || isOp('+')) { const sign = toks[p++].v; return { k: 'neg', sign, a: unary() }; }
    return postfix();
  };
  const power = () => {
    let left = unary();
    while (isOp('^')) { p++; left = { k: 'bin', op: '^', a: left, b: unary() }; }
    return left;
  };
  const mul = bin(power, ['*', '/']);
  const add = bin(mul, ['+', '-']);
  const cat = bin(add, ['&']);
  const cmp = bin(cat, ['=', '<>', '<', '>', '<=', '>=']);
  const ast = cmp();
  if (p < toks.length) throw Object.assign(new Error(`unexpected "${toks[p].v}"`), { code: ERR.VALUE });
  return ast;
}

/* ---------------- values ---------------- */

const EPOCH = Date.UTC(1899, 11, 30);
/** Excel serial number of a UTC date. */
export const serialOf = (y, m, d) => (Date.UTC(y, m - 1, d) - EPOCH) / 86400000;
/** { y, m, d } of an Excel serial number. */
export function dateOf(serial) {
  const t = new Date(EPOCH + Math.floor(serial) * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
}

function toNum(v) {
  if (isErr(v)) return v;
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  const n = parseLocaleNumber(s);
  return n == null ? err(ERR.VALUE) : n;
}

/** A number from text ("1,234.5", "1.234,5", "12%", "R$ 10,00"), or null. */
export function parseLocaleNumber(s) {
  let t = String(s).trim();
  if (!t) return null;
  let pct = false;
  if (t.endsWith('%')) { pct = true; t = t.slice(0, -1).trim(); }
  t = t.replace(/^[^\d\-+.,]+/, '').replace(/[^\d.,]+$/, '').replace(/\s/g, '');
  if (!/^[-+]?[\d.,]+(e[-+]?\d+)?$/i.test(t)) return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma && lastComma >= 0) t = t.replace(/,/g, '');
  else if (lastComma >= 0 && lastDot < 0) t = /,\d{3}$/.test(t) && t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return pct ? n / 100 : n;
}

function toStr(v) {
  if (isErr(v)) return v;
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return numText(v);
  return String(v);
}

function numText(n) {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(15)));
}

function toBool(v) {
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v == null || v === '') return false;
  const s = String(v).toUpperCase();
  if (s === 'TRUE' || s === 'VERDADEIRO') return true;
  if (s === 'FALSE' || s === 'FALSO') return false;
  return err(ERR.VALUE);
}

/** A range value: a 2D array of values with the address it came from. */
class Grid {
  constructor(rows) { this.rows = rows; }
  get h() { return this.rows.length; }
  get w() { return this.rows[0]?.length || 0; }
  flat() { return this.rows.flat(); }
}

const flatArgs = (args) => {
  const out = [];
  for (const a of args) {
    if (a instanceof Grid) for (const v of a.flat()) out.push({ v, ref: true });
    else out.push({ v: a, ref: false });
  }
  return out;
};

/** Numbers of arguments like SUM reads them: numbers in ranges, numbers and numeric text typed directly. */
function numbers(args) {
  const out = [];
  for (const { v, ref } of flatArgs(args)) {
    if (isErr(v)) throw v;
    if (typeof v === 'number') out.push(v);
    else if (!ref && (typeof v === 'boolean' || typeof v === 'string')) {
      const n = toNum(v);
      if (isErr(n)) throw n;
      out.push(n);
    }
  }
  return out;
}

/** A criteria test for COUNTIF and SUMIF ("<5", ">=10", "<>x", "ab*", 7). */
export function criteria(c) {
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => v === c || (typeof v === 'string' && toNum(v) === c);
  const s = String(c ?? '');
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(s);
  const op = m[1] || '=';
  const rhs = m[2];
  const n = parseLocaleNumber(rhs);
  if (n != null && rhs.trim() !== '') {
    return (v) => {
      const x = typeof v === 'number' ? v : typeof v === 'string' ? parseLocaleNumber(v) : null;
      if (x == null) return op === '<>';
      return { '=': x === n, '<>': x !== n, '<': x < n, '>': x > n, '<=': x <= n, '>=': x >= n }[op];
    };
  }
  const re = new RegExp('^' + rhs.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'is');
  if (op === '=') return (v) => (rhs === '' ? v == null || v === '' : re.test(toStr(v ?? '')));
  if (op === '<>') return (v) => (rhs === '' ? !(v == null || v === '') : !re.test(toStr(v ?? '')));
  return (v) => {
    const a = toStr(v ?? '').toLowerCase();
    const b = rhs.toLowerCase();
    return { '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b }[op];
  };
}

const gridOf = (a) => (a instanceof Grid ? a : new Grid([[a]]));
const one = (a) => (a instanceof Grid ? (a.h === 1 && a.w === 1 ? a.rows[0][0] : err(ERR.VALUE)) : a);

function num1(a) { const n = toNum(one(a)); if (isErr(n)) throw n; return n; }
function str1(a) { const s = toStr(one(a)); if (isErr(s)) throw s; return s; }
function bool1(a) { const b = toBool(one(a)); if (isErr(b)) throw b; return b; }

function roundTo(x, d, mode) {
  const f = 10 ** d;
  const y = x * f;
  const r = mode === 'up' ? Math.sign(y) * Math.ceil(Math.abs(y) - 1e-9) : mode === 'down' ? Math.trunc(y) : Math.sign(y) * Math.round(Math.abs(y) + 1e-9);
  return r / f;
}

function variance(xs, sample) {
  if (xs.length < (sample ? 2 : 1)) throw err(ERR.DIV0);
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - (sample ? 1 : 0));
}

function ifsPairs(args, valueIndex) {
  const pairs = [];
  for (let i = valueIndex == null ? 0 : 1; i + 1 < args.length; i += 2) pairs.push([gridOf(args[i]).flat(), criteria(one(args[i + 1]))]);
  return pairs;
}

function lookupMatch(list, key, mode = 0) {
  if (mode === 0) {
    const test = typeof key === 'string' ? criteria(key) : (v) => v === key || (typeof v === 'string' && typeof key === 'number' && parseLocaleNumber(v) === key);
    return list.findIndex((v) => test(v));
  }
  // Sorted ascending: the largest value <= key (mode 1), or the smallest >= key for descending (-1).
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v == null) continue;
    if (mode === 1 ? cmpVals(v, key) <= 0 : cmpVals(v, key) >= 0) best = i; else break;
  }
  return best;
}

function cmpVals(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return toStr(a).toLowerCase().localeCompare(toStr(b).toLowerCase());
}

/** Formats a number with a spreadsheet number format code (the common ones). */
export function formatNumber(v, fmt = 'General', loc = {}) {
  if (isErr(v)) return v.err;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v !== 'number') return v == null ? '' : String(v);
  const dec = loc.decimal || '.';
  const grp = loc.group ?? ',';
  const f = String(fmt || 'General');
  if (/^general$/i.test(f) || f === '@') return numText(v).replace('.', dec);
  if (/[dmy]/i.test(f.replace(/"[^"]*"/g, '')) && !/0/.test(f)) {
    const { y, m, d } = dateOf(v);
    const frac = v - Math.floor(v);
    const hh = Math.floor(frac * 24 + 1e-9);
    const mi = Math.floor((frac * 24 - hh) * 60 + 1e-6);
    return f.replace(/yyyy/i, String(y)).replace(/yy/i, String(y).slice(2)).replace(/hh/i, String(hh).padStart(2, '0')).replace(/(h+:)mm/i, `$1${String(mi).padStart(2, '0')}`)
      .replace(/:mm/i, `:${String(mi).padStart(2, '0')}`).replace(/mm/i, String(m).padStart(2, '0')).replace(/(^|[^a-z])m(?![a-z])/i, `$1${m}`).replace(/dd/i, String(d).padStart(2, '0')).replace(/(^|[^a-z])d(?![a-z])/i, `$1${d}`);
  }
  const section = f.split(';')[v < 0 && f.includes(';') ? 1 : 0];
  const pct = section.includes('%');
  let x = pct ? v * 100 : v;
  if (v < 0 && f.includes(';')) x = Math.abs(x);
  const masked = section.replace(/"[^"]*"/g, (q) => ' '.repeat(q.length));
  const m = /[#0][#0,]*(\.([0#]+))?/.exec(masked);
  const decimals = m && m[2] ? m[2].length : 0;
  const group = /#,##|0,0/.test(section);
  const fixed = Math.abs(x).toFixed(decimals);
  let [ip, fp] = fixed.split('.');
  if (group) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, grp);
  let body = fp ? `${ip}${dec}${fp}` : ip;
  if (x < 0 && !(v < 0 && f.includes(';'))) body = `-${body}`;
  const lit = (t) => t.replace(/"([^"]*)"/g, '$1').replace(/[\\%]|\[[^\]]*\]/g, '').replace(/_./g, ' ');
  const prefix = m ? lit(section.slice(0, m.index)) : '';
  const suffix = m ? lit(section.slice(m.index + m[0].length)) : '';
  return `${prefix}${body}${pct ? '%' : ''}${suffix}`;
}

const DAY = 86400000;
const now = () => Date.now();

/** The function table. Each gets the evaluated arguments (Grid for ranges) and the context. */
export const FUNCTIONS = {
  SUM: (a) => numbers(a).reduce((x, y) => x + y, 0),
  AVERAGE: (a) => { const n = numbers(a); if (!n.length) throw err(ERR.DIV0); return n.reduce((x, y) => x + y, 0) / n.length; },
  AVERAGEA: (a) => { const n = flatArgs(a).filter((x) => x.v != null && x.v !== '').map((x) => (typeof x.v === 'number' ? x.v : typeof x.v === 'boolean' ? +x.v : 0)); if (!n.length) throw err(ERR.DIV0); return n.reduce((x, y) => x + y, 0) / n.length; },
  MIN: (a) => { const n = numbers(a); return n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = numbers(a); return n.length ? Math.max(...n) : 0; },
  COUNT: (a) => flatArgs(a).filter((x) => typeof x.v === 'number' || (!x.ref && parseLocaleNumber(x.v) != null && typeof x.v !== 'boolean')).length,
  COUNTA: (a) => flatArgs(a).filter((x) => x.v != null && x.v !== '').length,
  COUNTBLANK: (a) => flatArgs(a).filter((x) => x.v == null || x.v === '').length,
  PRODUCT: (a) => numbers(a).reduce((x, y) => x * y, 1),
  MEDIAN: (a) => { const n = numbers(a).sort((x, y) => x - y); if (!n.length) throw err(ERR.NUM); const h = n.length >> 1; return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2; },
  MODE: (a) => { const c = new Map(); let best = null; let bc = 1; for (const x of numbers(a)) { const k = (c.get(x) || 0) + 1; c.set(x, k); if (k > bc) { bc = k; best = x; } } if (best == null) throw err(ERR.NA); return best; },
  STDEV: (a) => Math.sqrt(variance(numbers(a), true)),
  'STDEV.S': (a) => Math.sqrt(variance(numbers(a), true)),
  'STDEV.P': (a) => Math.sqrt(variance(numbers(a), false)),
  STDEVP: (a) => Math.sqrt(variance(numbers(a), false)),
  VAR: (a) => variance(numbers(a), true),
  'VAR.S': (a) => variance(numbers(a), true),
  'VAR.P': (a) => variance(numbers(a), false),
  LARGE: ([r, k]) => { const n = numbers([r]).sort((x, y) => y - x); const i = num1(k) - 1; if (i < 0 || i >= n.length) throw err(ERR.NUM); return n[i]; },
  SMALL: ([r, k]) => { const n = numbers([r]).sort((x, y) => x - y); const i = num1(k) - 1; if (i < 0 || i >= n.length) throw err(ERR.NUM); return n[i]; },
  RANK: ([v, r, o]) => { const x = num1(v); const n = numbers([r]); const asc = o != null && num1(o) !== 0; if (!n.includes(x)) throw err(ERR.NA); return 1 + n.filter((y) => (asc ? y < x : y > x)).length; },
  SUMPRODUCT: (a) => { const gs = a.map(gridOf); const len = gs[0].flat().length; if (gs.some((g) => g.flat().length !== len)) throw err(ERR.VALUE); let s = 0; for (let i = 0; i < len; i++) s += gs.reduce((p, g) => { const v = g.flat()[i]; return p * (typeof v === 'number' ? v : 0); }, 1); return s; },
  COUNTIF: ([r, c]) => { const t = criteria(one(c)); return gridOf(r).flat().filter((v) => t(v)).length; },
  COUNTIFS: (a) => { const pairs = ifsPairs(a); const len = pairs[0]?.[0].length || 0; let n = 0; for (let i = 0; i < len; i++) if (pairs.every(([l, t]) => t(l[i]))) n++; return n; },
  SUMIF: ([r, c, s]) => { const t = criteria(one(c)); const src = gridOf(r).flat(); const vals = gridOf(s ?? r).flat(); let sum = 0; src.forEach((v, i) => { if (t(v) && typeof vals[i] === 'number') sum += vals[i]; }); return sum; },
  SUMIFS: ([s, ...rest]) => { const vals = gridOf(s).flat(); const pairs = ifsPairs(rest); let sum = 0; vals.forEach((v, i) => { if (typeof v === 'number' && pairs.every(([l, t]) => t(l[i]))) sum += v; }); return sum; },
  AVERAGEIF: ([r, c, s]) => { const t = criteria(one(c)); const src = gridOf(r).flat(); const vals = gridOf(s ?? r).flat(); const hit = []; src.forEach((v, i) => { if (t(v) && typeof vals[i] === 'number') hit.push(vals[i]); }); if (!hit.length) throw err(ERR.DIV0); return hit.reduce((x, y) => x + y, 0) / hit.length; },
  AVERAGEIFS: ([s, ...rest]) => { const vals = gridOf(s).flat(); const pairs = ifsPairs(rest); const hit = vals.filter((v, i) => typeof v === 'number' && pairs.every(([l, t]) => t(l[i]))); if (!hit.length) throw err(ERR.DIV0); return hit.reduce((x, y) => x + y, 0) / hit.length; },
  MAXIFS: ([s, ...rest]) => { const vals = gridOf(s).flat(); const pairs = ifsPairs(rest); const hit = vals.filter((v, i) => typeof v === 'number' && pairs.every(([l, t]) => t(l[i]))); return hit.length ? Math.max(...hit) : 0; },
  MINIFS: ([s, ...rest]) => { const vals = gridOf(s).flat(); const pairs = ifsPairs(rest); const hit = vals.filter((v, i) => typeof v === 'number' && pairs.every(([l, t]) => t(l[i]))); return hit.length ? Math.min(...hit) : 0; },
  ABS: ([x]) => Math.abs(num1(x)),
  SIGN: ([x]) => Math.sign(num1(x)),
  INT: ([x]) => Math.floor(num1(x)),
  TRUNC: ([x, d]) => roundTo(num1(x), d == null ? 0 : num1(d), 'down'),
  ROUND: ([x, d]) => roundTo(num1(x), d == null ? 0 : num1(d)),
  ROUNDUP: ([x, d]) => roundTo(num1(x), d == null ? 0 : num1(d), 'up'),
  ROUNDDOWN: ([x, d]) => roundTo(num1(x), d == null ? 0 : num1(d), 'down'),
  CEILING: ([x, s]) => { const st = s == null ? 1 : num1(s); return st === 0 ? 0 : Math.ceil(num1(x) / st - 1e-12) * st; },
  FLOOR: ([x, s]) => { const st = s == null ? 1 : num1(s); if (st === 0) throw err(ERR.DIV0); return Math.floor(num1(x) / st + 1e-12) * st; },
  MOD: ([x, y]) => { const d = num1(y); if (d === 0) throw err(ERR.DIV0); const n = num1(x); return n - d * Math.floor(n / d); },
  SQRT: ([x]) => { const n = num1(x); if (n < 0) throw err(ERR.NUM); return Math.sqrt(n); },
  POWER: ([x, y]) => num1(x) ** num1(y),
  EXP: ([x]) => Math.exp(num1(x)),
  LN: ([x]) => { const n = num1(x); if (n <= 0) throw err(ERR.NUM); return Math.log(n); },
  LOG: ([x, b]) => { const n = num1(x); if (n <= 0) throw err(ERR.NUM); return Math.log(n) / Math.log(b == null ? 10 : num1(b)); },
  LOG10: ([x]) => { const n = num1(x); if (n <= 0) throw err(ERR.NUM); return Math.log10(n); },
  PI: () => Math.PI,
  SIN: ([x]) => Math.sin(num1(x)), COS: ([x]) => Math.cos(num1(x)), TAN: ([x]) => Math.tan(num1(x)),
  RADIANS: ([x]) => (num1(x) * Math.PI) / 180, DEGREES: ([x]) => (num1(x) * 180) / Math.PI,
  RAND: () => Math.random(),
  RANDBETWEEN: ([a, b]) => { const lo = Math.ceil(num1(a)); const hi = Math.floor(num1(b)); return lo + Math.floor(Math.random() * (hi - lo + 1)); },
  IF: ([c, a, b]) => (bool1(c) ? (a === undefined ? true : a) : (b === undefined ? false : b)),
  IFS: (a) => { for (let i = 0; i + 1 < a.length; i += 2) if (bool1(a[i])) return a[i + 1]; throw err(ERR.NA); },
  AND: (a) => flatArgs(a).filter((x) => x.v != null && x.v !== '').every((x) => { const b = toBool(x.v); if (isErr(b)) throw b; return b; }),
  OR: (a) => flatArgs(a).filter((x) => x.v != null && x.v !== '').some((x) => { const b = toBool(x.v); if (isErr(b)) throw b; return b; }),
  XOR: (a) => flatArgs(a).filter((x) => x.v != null && x.v !== '').reduce((p, x) => p !== !!toBool(x.v), false),
  NOT: ([x]) => !bool1(x),
  TRUE: () => true, FALSE: () => false,
  CHOOSE: ([i, ...opts]) => { const k = Math.floor(num1(i)); if (k < 1 || k > opts.length) throw err(ERR.VALUE); return opts[k - 1]; },
  SWITCH: ([v, ...rest]) => { const x = one(v); for (let i = 0; i + 1 < rest.length; i += 2) if (cmpVals(one(rest[i]), x) === 0) return rest[i + 1]; if (rest.length % 2) return rest[rest.length - 1]; throw err(ERR.NA); },
  ISBLANK: ([x]) => { const v = one(x); return v == null || v === ''; },
  ISNUMBER: ([x]) => typeof one(x) === 'number',
  ISTEXT: ([x]) => typeof one(x) === 'string' && one(x) !== '',
  ISLOGICAL: ([x]) => typeof one(x) === 'boolean',
  ISEVEN: ([x]) => Math.floor(Math.abs(num1(x))) % 2 === 0,
  ISODD: ([x]) => Math.floor(Math.abs(num1(x))) % 2 === 1,
  NA: () => { throw err(ERR.NA); },
  CONCAT: (a) => flatArgs(a).map((x) => str1(x.v)).join(''),
  CONCATENATE: (a) => a.map(str1).join(''),
  TEXTJOIN: ([d, skip, ...rest]) => { const sep = str1(d); const sk = bool1(skip); return flatArgs(rest).map((x) => str1(x.v)).filter((s) => !(sk && s === '')).join(sep); },
  LEN: ([s]) => str1(s).length,
  LEFT: ([s, n]) => str1(s).slice(0, n == null ? 1 : num1(n)),
  RIGHT: ([s, n]) => { const t = str1(s); const k = n == null ? 1 : num1(n); return k <= 0 ? '' : t.slice(-k); },
  MID: ([s, i, n]) => { const st = num1(i); if (st < 1) throw err(ERR.VALUE); return str1(s).substr(st - 1, num1(n)); },
  UPPER: ([s]) => str1(s).toUpperCase(),
  LOWER: ([s]) => str1(s).toLowerCase(),
  PROPER: ([s]) => str1(s).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
  TRIM: ([s]) => str1(s).trim().replace(/ {2,}/g, ' '),
  CLEAN: ([s]) => str1(s).replace(/[\u0000-\u001f]/g, ''),
  REPT: ([s, n]) => str1(s).repeat(Math.max(0, Math.floor(num1(n)))),
  EXACT: ([a, b]) => str1(a) === str1(b),
  SUBSTITUTE: ([s, o, n, k]) => {
    const t = str1(s); const old = str1(o); const rep = str1(n);
    if (!old) return t;
    if (k == null) return t.split(old).join(rep);
    let idx = -1; for (let i = 0; i < num1(k); i++) { idx = t.indexOf(old, idx + 1); if (idx < 0) return t; }
    return t.slice(0, idx) + rep + t.slice(idx + old.length);
  },
  REPLACE: ([s, i, n, r]) => { const t = str1(s); const st = num1(i) - 1; return t.slice(0, st) + str1(r) + t.slice(st + num1(n)); },
  FIND: ([f, s, i]) => { const k = str1(s).indexOf(str1(f), (i == null ? 1 : num1(i)) - 1); if (k < 0) throw err(ERR.VALUE); return k + 1; },
  SEARCH: ([f, s, i]) => { const k = str1(s).toLowerCase().indexOf(str1(f).toLowerCase(), (i == null ? 1 : num1(i)) - 1); if (k < 0) throw err(ERR.VALUE); return k + 1; },
  VALUE: ([s]) => { const v = one(s); if (typeof v === 'number') return v; const n = parseLocaleNumber(str1(v)); if (n == null) throw err(ERR.VALUE); return n; },
  TEXT: ([v, f]) => formatNumber(typeof one(v) === 'number' ? one(v) : toNum(one(v)), str1(f)),
  CHAR: ([n]) => String.fromCharCode(num1(n)),
  CODE: ([s]) => { const t = str1(s); if (!t) throw err(ERR.VALUE); return t.charCodeAt(0); },
  ROWS: ([r]) => gridOf(r).h,
  COLUMNS: ([r]) => gridOf(r).w,
  ROW: ([r], ctx, nodes) => (nodes[0]?.k === 'ref' ? nodes[0].r + 1 : nodes[0]?.k === 'range' ? nodes[0].r1 + 1 : ctx.r + 1),
  COLUMN: ([r], ctx, nodes) => (nodes[0]?.k === 'ref' ? nodes[0].c + 1 : nodes[0]?.k === 'range' ? nodes[0].c1 + 1 : ctx.c + 1),
  VLOOKUP: ([k, t, ci, approx]) => {
    const g = gridOf(t); const key = one(k); const col = Math.floor(num1(ci)) - 1;
    if (col < 0 || col >= g.w) throw err(ERR.REF);
    const exact = approx !== undefined && !bool1(approx);
    const i = lookupMatch(g.rows.map((r) => r[0]), key, exact ? 0 : 1);
    if (i < 0 || (exact && i < 0)) throw err(ERR.NA);
    return g.rows[i][col] ?? null;
  },
  HLOOKUP: ([k, t, ri, approx]) => {
    const g = gridOf(t); const key = one(k); const row = Math.floor(num1(ri)) - 1;
    if (row < 0 || row >= g.h) throw err(ERR.REF);
    const exact = approx !== undefined && !bool1(approx);
    const i = lookupMatch(g.rows[0], key, exact ? 0 : 1);
    if (i < 0) throw err(ERR.NA);
    return g.rows[row][i] ?? null;
  },
  XLOOKUP: ([k, l, r, nf]) => {
    const key = one(k); const list = gridOf(l).flat(); const res = gridOf(r);
    const i = lookupMatch(list, key, 0);
    if (i < 0) { if (nf !== undefined) return nf; throw err(ERR.NA); }
    return res.h === 1 ? res.rows[0][i] : res.w === 1 ? res.rows[i][0] : new Grid([res.rows[i]]);
  },
  MATCH: ([k, l, mode]) => { const i = lookupMatch(gridOf(l).flat(), one(k), mode == null ? 1 : Math.sign(num1(mode))); if (i < 0) throw err(ERR.NA); return i + 1; },
  INDEX: ([t, r, c]) => {
    const g = gridOf(t); let ri = r == null ? 1 : Math.floor(num1(r)); let ci = c == null ? 1 : Math.floor(num1(c));
    if (g.h === 1 && c == null) { ci = ri; ri = 1; }
    if (ri < 1 || ci < 1 || ri > g.h || ci > g.w) throw err(ERR.REF);
    return g.rows[ri - 1][ci - 1] ?? null;
  },
  TODAY: () => Math.floor((now() - EPOCH - new Date().getTimezoneOffset() * 60000) / DAY),
  NOW: () => (now() - EPOCH - new Date().getTimezoneOffset() * 60000) / DAY,
  DATE: ([y, m, d]) => (Date.UTC(num1(y), num1(m) - 1, num1(d)) - EPOCH) / DAY,
  YEAR: ([s]) => dateOf(num1(s)).y,
  MONTH: ([s]) => dateOf(num1(s)).m,
  DAY: ([s]) => dateOf(num1(s)).d,
  WEEKDAY: ([s, t]) => { const wd = dateOf(num1(s)).wd; const type = t == null ? 1 : num1(t); return type === 2 ? ((wd + 6) % 7) + 1 : type === 3 ? (wd + 6) % 7 : wd + 1; },
  EDATE: ([s, m]) => { const { y, m: mo, d } = dateOf(num1(s)); return (Date.UTC(y, mo - 1 + num1(m), d) - EPOCH) / DAY; },
  EOMONTH: ([s, m]) => { const { y, m: mo } = dateOf(num1(s)); return (Date.UTC(y, mo + num1(m), 0) - EPOCH) / DAY; },
  DAYS: ([e, s]) => Math.floor(num1(e)) - Math.floor(num1(s)),
  DATEDIF: ([s, e, u]) => {
    const a = dateOf(num1(s)); const b = dateOf(num1(e)); const unit = str1(u).toUpperCase();
    if (num1(e) < num1(s)) throw err(ERR.NUM);
    const months = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0);
    if (unit === 'Y') return Math.floor(months / 12);
    if (unit === 'M') return months;
    if (unit === 'D') return Math.floor(num1(e)) - Math.floor(num1(s));
    throw err(ERR.NUM);
  },
  PMT: ([r, n, pv, fv, t]) => { const rate = num1(r); const np = num1(n); const p = num1(pv); const f = fv == null ? 0 : num1(fv); const ty = t == null ? 0 : num1(t); if (rate === 0) return -(p + f) / np; const q = (1 + rate) ** np; return -(rate * (p * q + f)) / ((1 + rate * ty) * (q - 1)); },
  FV: ([r, n, pmt, pv, t]) => { const rate = num1(r); const np = num1(n); const pm = num1(pmt); const p = pv == null ? 0 : num1(pv); const ty = t == null ? 0 : num1(t); if (rate === 0) return -(p + pm * np); const q = (1 + rate) ** np; return -(p * q + (pm * (1 + rate * ty) * (q - 1)) / rate); },
  PV: ([r, n, pmt, fv, t]) => { const rate = num1(r); const np = num1(n); const pm = num1(pmt); const f = fv == null ? 0 : num1(fv); const ty = t == null ? 0 : num1(t); if (rate === 0) return -(f + pm * np); const q = (1 + rate) ** np; return -(f + (pm * (1 + rate * ty) * (q - 1)) / rate) / q; },
  NPV: ([r, ...vals]) => { const rate = num1(r); return numbers(vals).reduce((s, v, i) => s + v / (1 + rate) ** (i + 1), 0); },
  IFERROR: () => 0, // evaluated lazily in evalNode
  IFNA: () => 0,
  ISERROR: () => false,
  ISERR: () => false,
  ISNA: () => false
};

const LAZY = new Set(['IFERROR', 'IFNA', 'ISERROR', 'ISERR', 'ISNA', 'IF', 'IFS']);

/* ---------------- evaluation ---------------- */

/**
 * A calculator over a workbook. Values of formula cells are computed on demand and cached until reset().
 * @param {{ sheets: Array<{ name: string, cells: Record<string, { v?: any, f?: string }> }> }} book
 */
export function createCalc(book) {
  const cache = new Map();
  const busy = new Set();
  const asts = new Map();
  const sheetByName = (name) => book.sheets.find((s) => s.name.toLowerCase() === String(name).toLowerCase());

  function astOf(f) {
    if (!asts.has(f)) {
      try { asts.set(f, parse(f)); } catch (e) { asts.set(f, { k: 'err', v: e.code && ERRORS.has(e.code) ? e.code : ERR.NAME }); }
    }
    return asts.get(f);
  }

  /** The value of a cell (computing its formula when needed). */
  function value(sheet, c, r) {
    const cell = sheet.cells[addr(c, r)];
    if (!cell) return null;
    if (cell.f == null || cell.f === '') return cell.v ?? null;
    const key = `${sheet.name}!${c},${r}`;
    if (cache.has(key)) return cache.get(key);
    if (busy.has(key)) return err(ERR.CIRC);
    busy.add(key);
    let v;
    try {
      v = evalNode(astOf(cell.f), { sheet, c, r });
      if (v instanceof Grid) v = v.rows[0]?.[0] ?? null;
      if (v == null) v = 0;
      if (typeof v === 'number' && !Number.isFinite(v)) v = err(ERR.NUM);
    } catch (e) {
      v = isErr(e) ? e : err(ERR.VALUE);
    } finally {
      busy.delete(key);
    }
    cache.set(key, v);
    return v;
  }

  function rangeGrid(sheet, c1, r1, c2, r2) {
    // Whole columns stop at the last used row.
    if (r2 >= 1048575) {
      let maxR = 0;
      for (const k of Object.keys(sheet.cells)) { const p = parseAddr(k); if (p && p.r > maxR) maxR = p.r; }
      r2 = Math.min(r2, maxR);
    }
    const rows = [];
    for (let r = r1; r <= r2; r++) {
      const row = [];
      for (let c = c1; c <= c2; c++) row.push(value(sheet, c, r));
      rows.push(row);
    }
    return new Grid(rows);
  }

  function evalNode(n, ctx) {
    switch (n.k) {
      case 'num': case 'str': case 'bool': return n.v;
      case 'err': throw err(n.v);
      case 'empty': return null;
      case 'name': throw err(ERR.NAME);
      case 'array': return new Grid(n.rows.map((row) => row.map((x) => one(evalNode(x, ctx)))));
      case 'ref': {
        const sh = n.sheet ? sheetByName(n.sheet) : ctx.sheet;
        if (!sh) throw err(ERR.REF);
        const v = value(sh, n.c, n.r);
        return v;
      }
      case 'range': {
        const sh = n.sheet ? sheetByName(n.sheet) : ctx.sheet;
        if (!sh) throw err(ERR.REF);
        return rangeGrid(sh, n.c1, n.r1, n.c2, n.r2);
      }
      case 'neg': {
        const v = toNum(one(evalNode(n.a, ctx)));
        if (isErr(v)) throw v;
        return n.sign === '-' ? -v : v;
      }
      case 'pct': { const v = toNum(one(evalNode(n.a, ctx))); if (isErr(v)) throw v; return v / 100; }
      case 'bin': return binary(n.op, one(evalNode(n.a, ctx)), one(evalNode(n.b, ctx)));
      case 'fn': return call(n, ctx);
      default: throw err(ERR.VALUE);
    }
  }

  function call(n, ctx) {
    const fn = FUNCTIONS[n.name];
    if (!fn) throw err(ERR.NAME);
    if (LAZY.has(n.name)) {
      const ev = (i) => (n.args[i] ? evalNode(n.args[i], ctx) : undefined);
      const tryEv = (i) => { try { const v = ev(i); return isErr(v) ? v : one(v); } catch (e) { if (isErr(e)) return e; throw e; } };
      switch (n.name) {
        case 'IF': {
          const c = toBool(one(ev(0)));
          if (isErr(c)) throw c;
          if (c) return n.args.length > 1 ? (n.args[1].k === 'empty' ? 0 : ev(1)) : true;
          return n.args.length > 2 ? (n.args[2].k === 'empty' ? 0 : ev(2)) : false;
        }
        case 'IFS':
          for (let i = 0; i + 1 < n.args.length; i += 2) { const c = toBool(one(ev(i))); if (isErr(c)) throw c; if (c) return ev(i + 1); }
          throw err(ERR.NA);
        case 'IFERROR': { const v = tryEv(0); return isErr(v) ? ev(1) : v; }
        case 'IFNA': { const v = tryEv(0); return isErr(v) && v.err === ERR.NA ? ev(1) : v; }
        case 'ISERROR': return isErr(tryEv(0));
        case 'ISERR': { const v = tryEv(0); return isErr(v) && v.err !== ERR.NA; }
        case 'ISNA': { const v = tryEv(0); return isErr(v) && v.err === ERR.NA; }
        default: break;
      }
    }
    const args = n.args.map((a) => {
      const v = evalNode(a, ctx);
      if (isErr(v) && !(v instanceof Grid)) throw v;
      return a.k === 'empty' ? undefined : v;
    });
    return fn(args, ctx, n.args);
  }

  function binary(op, a, b) {
    if (isErr(a)) throw a;
    if (isErr(b)) throw b;
    if (op === '&') return toStr(a) + toStr(b);
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
      const x = a ?? (typeof b === 'number' ? 0 : '');
      const y = b ?? (typeof a === 'number' ? 0 : '');
      const c = typeof x === 'string' && typeof y === 'string' ? x.toLowerCase().localeCompare(y.toLowerCase()) : cmpVals(x, y);
      return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op];
    }
    const x = toNum(a);
    const y = toNum(b);
    if (isErr(x)) throw x;
    if (isErr(y)) throw y;
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': if (y === 0) throw err(ERR.DIV0); return x / y;
      case '^': return x ** y;
      default: throw err(ERR.VALUE);
    }
  }

  return {
    value(sheetName, a1) {
      const sh = typeof sheetName === 'string' ? sheetByName(sheetName) : sheetName;
      const p = parseAddr(a1);
      return sh && p ? value(sh, p.c, p.r) : null;
    },
    /** Evaluates a formula text in the context of a sheet and cell (for the formula bar preview). */
    evaluate(f, sheetName, a1 = 'A1') {
      const sh = sheetByName(sheetName) || book.sheets[0];
      const p = parseAddr(a1) || { c: 0, r: 0 };
      try { const v = evalNode(parse(f), { sheet: sh, ...p }); return v instanceof Grid ? v.rows : v; } catch (e) { return isErr(e) ? e : err(ERR.VALUE); }
    },
    reset() { cache.clear(); },
    /** Recomputes every formula cell and stores the result in cell.v. Returns the number of formulas. */
    recalc() {
      cache.clear();
      let n = 0;
      for (const sh of book.sheets) {
        for (const [a, cell] of Object.entries(sh.cells)) {
          if (cell.f == null || cell.f === '') continue;
          const p = parseAddr(a);
          if (!p) continue;
          cell.v = value(sh, p.c, p.r);
          n++;
        }
      }
      return n;
    }
  };
}

/** Recalculates a workbook in place (every formula cell gets its value in v). */
export function recalc(book) { return createCalc(book).recalc(); }

/* ---------------- reference rewriting ---------------- */

function rewriteRefs(f, map) {
  let toks;
  try { toks = tokenize(f); } catch { return f; }
  let out = '';
  let at = 0;
  for (const tk of toks) {
    if (tk.t !== 'ref') continue;
    out += f.slice(at, tk.at);
    const { sheet, body } = splitSheet(tk.v);
    const prefix = tk.v.slice(0, tk.v.length - body.length);
    const parts = body.split(':').map((p) => {
      const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(p);
      const r = map({ absC: !!m[1], c: colIndex(m[2]), absR: !!m[3], r: parseInt(m[4], 10) - 1, sheet });
      if (!r) return null;
      return `${m[1]}${colName(r.c)}${m[3]}${r.r + 1}`;
    });
    out += parts.includes(null) ? '#REF!' : prefix + parts.join(':');
    at = tk.at + tk.v.length;
  }
  return out + f.slice(at);
}

/** A formula copied by (dr, dc): relative references move, $ absolute ones stay. */
export function shiftFormula(f, dr, dc) {
  return rewriteRefs(f, (x) => {
    const c = x.absC ? x.c : x.c + dc;
    const r = x.absR ? x.r : x.r + dr;
    return c < 0 || r < 0 ? null : { c, r };
  });
}

/**
 * A formula after rows or columns were inserted (count > 0) or deleted (count < 0) at an index.
 * @param {string} f
 * @param {{ axis: 'row'|'col', at: number, count: number, sheet?: string, here?: string }} o
 *   sheet: the sheet that changed; here: the sheet the formula lives on
 */
export function adjustFormula(f, o) {
  return rewriteRefs(f, (x) => {
    const target = x.sheet ?? o.here;
    if (o.sheet && target && target.toLowerCase() !== o.sheet.toLowerCase()) return { c: x.c, r: x.r };
    const k = o.axis === 'row' ? x.r : x.c;
    let n = k;
    if (o.count > 0 && k >= o.at) n = k + o.count;
    if (o.count < 0) {
      if (k >= o.at && k < o.at - o.count) return null;
      if (k >= o.at - o.count) n = k + o.count;
    }
    return o.axis === 'row' ? { c: x.c, r: n } : { c: n, r: x.r };
  });
}

/** Inserts (count > 0) or deletes (count < 0) rows or columns of a sheet, fixing formulas everywhere. */
export function insertLines(book, sheetName, axis, at, count) {
  const sh = book.sheets.find((s) => s.name === sheetName);
  if (!sh) return;
  const next = {};
  for (const [a, cell] of Object.entries(sh.cells)) {
    const p = parseAddr(a);
    const k = axis === 'row' ? p.r : p.c;
    let n = k;
    if (count > 0 && k >= at) n = k + count;
    if (count < 0) { if (k >= at && k < at - count) continue; if (k >= at - count) n = k + count; }
    next[axis === 'row' ? addr(p.c, n) : addr(n, p.r)] = cell;
  }
  sh.cells = next;
  for (const s of book.sheets) {
    for (const cell of Object.values(s.cells)) {
      if (cell.f) cell.f = adjustFormula(cell.f, { axis, at, count, sheet: sheetName, here: s.name });
    }
  }
}

/** The cells a formula reads (for highlighting the references while editing). */
export function referencesOf(f) {
  try {
    return tokenize(f).filter((t) => t.t === 'ref').map((t) => { const { sheet, body } = splitSheet(t.v); return { sheet, ...parseRange(body.replace(/\$/g, '')) }; });
  } catch { return []; }
}

/** A cell input the way a user types it: "=..." is a formula, numbers become numbers, TRUE/FALSE booleans. */
export function parseInput(text) {
  const s = String(text ?? '');
  if (s.startsWith('=') && s.length > 1) return { f: s.slice(1) };
  if (s === '') return { v: null };
  if (/^(true|verdadeiro)$/i.test(s)) return { v: true };
  if (/^(false|falso)$/i.test(s)) return { v: false };
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (m) return { v: serialOf(+m[3], +m[2], +m[1]), fmt: 'dd/mm/yyyy' };
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (iso) return { v: serialOf(+iso[1], +iso[2], +iso[3]), fmt: 'yyyy-mm-dd' };
  if (/^[-+]?(\d[\d.,]*|\.\d+)%?$/.test(s.trim()) || /^[-+]?[^\d\s]{1,3}\s?\d[\d.,]*$/.test(s.trim())) {
    const n = parseLocaleNumber(s);
    if (n != null) return { v: n, ...(s.trim().endsWith('%') ? { fmt: '0%' } : {}) };
  }
  return { v: s };
}

/** The text of a cell value for display or CSV (errors as their code). */
export function displayValue(v, fmt, loc) {
  if (isErr(v)) return v.err;
  if (typeof v === 'number') return formatNumber(v, fmt || 'General', loc);
  return toStr(v);
}
