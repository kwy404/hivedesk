// A safe calculator for the chat tools: a small recursive descent parser over numbers, operators, a fixed set
// of functions and constants. It never evaluates code: anything outside the grammar is an error.
// Isomorphic, no imports.

const FUNCS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log2: Math.log2, log10: Math.log10,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, sign: Math.sign,
  pow: Math.pow, hypot: Math.hypot,
  log: (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b)),
  round: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; },
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
  sum: (...a) => a.reduce((s, v) => s + v, 0),
  mean: (...a) => a.reduce((s, v) => s + v, 0) / a.length,
  avg: (...a) => a.reduce((s, v) => s + v, 0) / a.length,
  median: (...a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  fact: (n) => factorial(n),
  comb: (n, k) => factorial(n) / (factorial(k) * factorial(n - k)),
  perm: (n, k) => factorial(n) / factorial(n - k),
  gcd: (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; },
  lcm: (a, b) => Math.abs(a * b) / FUNCS.gcd(a, b),
  deg: (r) => r * 180 / Math.PI, rad: (d) => d * Math.PI / 180
};
FUNCS.ncr = FUNCS.comb;
FUNCS.npr = FUNCS.perm;
FUNCS.raiz = FUNCS.sqrt;
FUNCS.sen = FUNCS.sin;
FUNCS.media = FUNCS.mean;

const CONSTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, phi: (1 + Math.sqrt(5)) / 2 };

export const CALC_LIMITS = Object.freeze({ chars: 2000, depth: 60, factorial: 170 });

function factorial(n) {
  if (!Number.isInteger(n) || n < 0) throw calcError('factorial needs a whole number of 0 or more');
  if (n > CALC_LIMITS.factorial) return Infinity;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

const calcError = (message) => Object.assign(new Error(message), { code: 'calc_error' });

/** Splits an expression into tokens. */
export function tokenize(src) {
  const s = String(src ?? '')
    .replace(/[×⋅]/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/√/g, 'sqrt').replace(/π/g, 'pi')
    .replace(/\*\*/g, '^');
  if (s.length > CALC_LIMITS.chars) throw calcError('the expression is too long');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(?:\d+(?:_\d+)*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0].replace(/_/g, '')) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ t: 'id', v: id[0].toLowerCase() }); i += id[0].length; continue; }
    if ('+-*/^%!(),;'.includes(c)) { out.push({ t: c === ';' ? ',' : c }); i++; continue; }
    throw calcError(`unexpected character "${c}"`);
  }
  return out;
}

/**
 * Evaluates an arithmetic expression. Supports + - * / ^ (power, right associative), % (modulo between two
 * values, percent after a value: 15% = 0.15), ! (factorial), parentheses, the functions in FUNCS and the
 * constants pi, e, tau, phi. Variables from `vars` (plain numbers) are allowed too.
 * @param {string} src
 * @param {Record<string, number>} [vars]
 * @returns {number}
 */
export function evaluate(src, vars = {}) {
  const tk = tokenize(src);
  if (!tk.length) throw calcError('the expression is empty');
  let p = 0;
  let depth = 0;
  const peek = () => tk[p];
  const take = (t) => { const x = tk[p]; if (!x || (t && x.t !== t)) throw calcError(t ? `expected "${t}"` : 'unexpected end'); p++; return x; };
  const startsOperand = (x) => x && (x.t === 'num' || x.t === 'id' || x.t === '(');

  function expr() {
    if (++depth > CALC_LIMITS.depth) throw calcError('the expression is nested too deeply');
    let v = term();
    while (peek() && (peek().t === '+' || peek().t === '-')) { const op = take().t; const r = term(); v = op === '+' ? v + r : v - r; }
    depth--;
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      const x = peek();
      if (!x) break;
      if (x.t === '*' || x.t === '/') { take(); const r = unary(); v = x.t === '*' ? v * r : v / r; continue; }
      if (x.t === '%' && startsOperand(tk[p + 1])) { take(); const r = unary(); v = v % r; continue; }
      // Implicit multiplication: 2pi, 3(4+1), (1+2)(3+4).
      if (x.t === '(' || (x.t === 'id' && !(x.v in FUNCS && tk[p + 1]?.t !== '('))) { v *= unary(); continue; }
      break;
    }
    return v;
  }
  function unary() {
    const x = peek();
    if (x && (x.t === '-' || x.t === '+')) { take(); const v = unary(); return x.t === '-' ? -v : v; }
    return power();
  }
  function power() {
    const base = postfix();
    if (peek()?.t === '^') { take(); return base ** unary(); }
    return base;
  }
  function postfix() {
    let v = primary();
    for (;;) {
      const x = peek();
      if (x?.t === '!') { take(); v = factorial(v); continue; }
      if (x?.t === '%' && !startsOperand(tk[p + 1])) { take(); v = v / 100; continue; }
      break;
    }
    return v;
  }
  function primary() {
    const x = take();
    if (x.t === 'num') return x.v;
    if (x.t === '(') { const v = expr(); take(')'); return v; }
    if (x.t === 'id') {
      if (peek()?.t === '(' && Object.hasOwn(FUNCS, x.v)) {
        take('(');
        const args = [];
        if (peek()?.t !== ')') { args.push(expr()); while (peek()?.t === ',') { take(); args.push(expr()); } }
        take(')');
        return FUNCS[x.v](...args);
      }
      if (Object.hasOwn(vars, x.v) && typeof vars[x.v] === 'number') return vars[x.v];
      if (Object.hasOwn(CONSTS, x.v)) return CONSTS[x.v];
      throw calcError(`unknown name "${x.v}"`);
    }
    throw calcError(`unexpected "${x.t}"`);
  }

  const v = expr();
  if (p < tk.length) throw calcError(`unexpected "${tk[p].v ?? tk[p].t}"`);
  if (typeof v !== 'number' || Number.isNaN(v)) throw calcError('the result is not a number');
  return v;
}

/** A number as people read it: up to 12 significant digits, no float noise (0.1 + 0.2 = 0.3). */
export function formatNumber(v) {
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : 'NaN';
  if (Number.isInteger(v) && Math.abs(v) < 1e21) return String(v);
  const s = Number(v.toPrecision(12));
  return String(s);
}
