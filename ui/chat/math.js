// TeX math to MathML (MathML Core renders natively in the desktop window and the Android WebView).
// A practical subset for school and university answers: fractions, roots, powers and indices, big operators
// with limits, Greek letters, relations and arrows, functions, accents, \text, matrices, cases, aligned.
// Pure string in, string out, no DOM: tested in node. Unknown commands show as their name, never break.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ',
  varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};

const OPS = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '∙',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', sim: '∼', simeq: '≃', cong: '≅', equiv: '≡', propto: '∝',
  ll: '≪', gg: '≫', in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩',
  setminus: '∖', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', wedge: '∧',
  lor: '∨', vee: '∨', oplus: '⊕', otimes: '⊗', perp: '⊥', parallel: '∥', mid: '∣', angle: '∠', triangle: '△', degree: '°',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐',
  Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', rightleftharpoons: '⇌',
  infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', prime: '′',
  ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', therefore: '∴', because: '∵', colon: ':',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', Vert: '‖', backslash: '\\',
  quad: ' ', qquad: '  ', ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' ',
  '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', _: '_'
};

const BIG = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂', lim: 'lim', max: 'max', min: 'min', sup: 'sup', inf: 'inf', limsup: 'lim sup', liminf: 'lim inf' };
const LIMITS = new Set(['sum', 'prod', 'coprod', 'bigcup', 'bigcap', 'lim', 'max', 'min', 'sup', 'inf', 'limsup', 'liminf']);
const FUNCS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'det', 'dim', 'ker', 'gcd', 'deg', 'arg', 'Pr', 'mod', 'sen', 'tg']);
const ACCENT = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', overrightarrow: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~' };
const FONTS = { mathbb: 'double-struck', mathcal: 'script', mathfrak: 'fraktur', mathbf: 'bold', boldsymbol: 'bold-italic', mathit: 'italic', mathrm: 'normal', mathsf: 'sans-serif', mathtt: 'monospace', operatorname: 'normal' };
const ENVS = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], aligned: ['', ''], align: ['', ''], 'align*': ['', ''], array: ['', ''], gathered: ['', ''], split: ['', ''] };

/** Tokenizer: commands, single chars, groups. */
function lex(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const m = /^\\([A-Za-z]+\*?|.)/.exec(src.slice(i));
      if (!m) { i++; continue; }
      out.push({ t: 'cmd', v: m[1] });
      i += m[0].length;
    } else if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^[0-9]+(?:[.,][0-9]+)?|^\./.exec(src.slice(i));
      out.push({ t: 'num', v: m[0] });
      i += m[0].length;
    } else {
      out.push({ t: 'ch', v: c });
      i++;
    }
  }
  return out;
}

function parser(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const next = () => tokens[p++];

  function group() {
    // after "{": until the matching "}"
    const items = [];
    while (p < tokens.length && !(peek().t === 'ch' && peek().v === '}')) items.push(...atomWithScripts());
    if (p < tokens.length) p++;
    return row(items);
  }

  /** One required argument: a {group} or a single token. */
  function arg() {
    const tk = peek();
    if (!tk) return '<mrow></mrow>';
    if (tk.t === 'ch' && tk.v === '{') { p++; return group(); }
    return atom() || '<mrow></mrow>';
  }

  /** Raw text of a {group} (for \text, \begin{...}). */
  function rawArg() {
    if (!(peek()?.t === 'ch' && peek().v === '{')) return '';
    p++;
    let depth = 1;
    let s = '';
    while (p < tokens.length) {
      const tk = next();
      if (tk.t === 'ch' && tk.v === '{') depth++;
      if (tk.t === 'ch' && tk.v === '}' && --depth === 0) break;
      s += tk.t === 'cmd' ? (tk.v === ' ' ? ' ' : `\\${tk.v}`) : tk.v;
    }
    return s;
  }

  function optArg() {
    if (!(peek()?.t === 'ch' && peek().v === '[')) return null;
    p++;
    const items = [];
    while (p < tokens.length && !(peek().t === 'ch' && peek().v === ']')) items.push(...atomWithScripts());
    if (p < tokens.length) p++;
    return row(items);
  }

  function env(name) {
    const [open, close] = ENVS[name] || ['', ''];
    if (name === 'array') rawArg();
    const rows = [[[]]];
    while (p < tokens.length) {
      const tk = peek();
      if (tk.t === 'cmd' && tk.v === 'end') { p++; rawArg(); break; }
      if (tk.t === 'cmd' && tk.v === '\\') { p++; rows.push([[]]); continue; }
      if (tk.t === 'ch' && tk.v === '&') { p++; rows[rows.length - 1].push([]); continue; }
      const cur = rows[rows.length - 1];
      cur[cur.length - 1].push(...atomWithScripts());
    }
    while (rows.length > 1 && rows[rows.length - 1].every((c) => !c.length)) rows.pop();
    const left = name === 'aligned' || name === 'align' || name === 'align*' || name === 'split';
    const table = `<mtable${left ? ' columnalign="right left"' : name === 'cases' ? ' columnalign="left left"' : ''}>${rows.map((r) => `<mtr>${r.map((c) => `<mtd>${row(c)}</mtd>`).join('')}</mtr>`).join('')}</mtable>`;
    if (!open && !close) return table;
    return `<mrow>${open ? `<mo>${esc(open)}</mo>` : ''}${table}${close ? `<mo>${esc(close)}</mo>` : ''}</mrow>`;
  }

  function delim() {
    const tk = next();
    if (!tk) return '';
    if (tk.t === 'ch') return tk.v === '.' ? '' : tk.v;
    if (tk.t === 'cmd') return OPS[tk.v] ?? (tk.v === '{' ? '{' : tk.v === '}' ? '}' : tk.v === '|' ? '‖' : '');
    return '';
  }

  function atom() {
    const tk = next();
    if (!tk) return null;
    if (tk.t === 'num') return `<mn>${esc(tk.v)}</mn>`;
    if (tk.t === 'ch') {
      if (tk.v === '{') return group();
      if (tk.v === '}') return '';
      if (/[A-Za-z]/.test(tk.v)) return `<mi>${tk.v}</mi>`;
      if (tk.v === "'") return '<mo>′</mo>';
      if (tk.v === '~') return '<mspace width="0.3em"></mspace>';
      if (tk.v === '&') return '';
      return `<mo>${esc(tk.v)}</mo>`;
    }
    const c = tk.v;
    if (GREEK[c]) return /^[A-Z]/.test(c) ? `<mi mathvariant="normal">${GREEK[c]}</mi>` : `<mi>${GREEK[c]}</mi>`;
    if (c === 'frac' || c === 'dfrac' || c === 'tfrac' || c === 'cfrac') { const a = arg(); const b = arg(); return `<mfrac>${a}${b}</mfrac>`; }
    if (c === 'binom' || c === 'dbinom') { const a = arg(); const b = arg(); return `<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>`; }
    if (c === 'sqrt') { const n = optArg(); const a = arg(); return n ? `<mroot>${a}${n}</mroot>` : `<msqrt>${a}</msqrt>`; }
    if (c === 'text' || c === 'textrm' || c === 'textbf' || c === 'textit' || c === 'mbox' || c === 'textsf') {
      const v = rawArg().replace(/\\([{}%$&#_ ])/g, '$1');
      return `<mtext${c === 'textbf' ? ' mathvariant="bold"' : c === 'textit' ? ' mathvariant="italic"' : ''}>${esc(v)}</mtext>`;
    }
    if (FONTS[c]) {
      const v = rawArg();
      if (c === 'operatorname') return `<mo>${esc(v)}</mo>`;
      const inner = parser(lex(v)).all();
      return `<mrow><mstyle mathvariant="${FONTS[c]}">${inner.replace(/<mi>/g, `<mi mathvariant="${FONTS[c]}">`)}</mstyle></mrow>`;
    }
    if (ACCENT[c]) { const a = arg(); return `<mover accent="true">${a}<mo>${ACCENT[c]}</mo></mover>`; }
    if (c === 'underline') { const a = arg(); return `<munder>${a}<mo>_</mo></munder>`; }
    if (c === 'overbrace' || c === 'underbrace') { const a = arg(); return c === 'overbrace' ? `<mover>${a}<mo>⏞</mo></mover>` : `<munder>${a}<mo>⏟</mo></munder>`; }
    if (c === 'boxed' || c === 'fbox') { const a = arg(); return `<menclose notation="box">${a}</menclose>`; }
    if (c === 'cancel') { const a = arg(); return `<menclose notation="updiagonalstrike">${a}</menclose>`; }
    if (c === 'left' || c === 'bigl' || c === 'Bigl' || c === 'big' || c === 'Big' || c === 'bigg' || c === 'Bigg') {
      const open = delim();
      if (c !== 'left') return open ? `<mo>${esc(open)}</mo>` : '';
      const items = [];
      while (p < tokens.length && !(peek().t === 'cmd' && peek().v === 'right')) items.push(...atomWithScripts());
      p++;
      const close = delim();
      return `<mrow>${open ? `<mo fence="true">${esc(open)}</mo>` : ''}${row(items)}${close ? `<mo fence="true">${esc(close)}</mo>` : ''}</mrow>`;
    }
    if (c === 'right' || c === 'bigr' || c === 'Bigr') { const d = delim(); return d ? `<mo>${esc(d)}</mo>` : ''; }
    if (c === 'begin') { const name = rawArg(); return env(name); }
    if (c === 'end') { rawArg(); return ''; }
    if (c === '\\') return '<mspace linebreak="newline"></mspace>';
    if (c === 'displaystyle' || c === 'textstyle' || c === 'limits' || c === 'nolimits' || c === 'notag' || c === 'nonumber') return '';
    if (BIG[c]) return `<mo${LIMITS.has(c) ? ' movablelimits="false"' : ''} data-big="${LIMITS.has(c) ? 'limits' : 'big'}">${BIG[c]}</mo>`;
    if (FUNCS.has(c)) return `<mi>${c}</mi>`;
    if (c in OPS) {
      const v = OPS[c];
      if (/^[ -​ ]*$/.test(v)) return v ? `<mspace width="${v.length * 0.25}em"></mspace>` : '';
      return `<mo>${esc(v)}</mo>`;
    }
    return `<mi mathvariant="normal">${esc(c)}</mi>`;
  }

  /** An atom with ^ and _ attached. */
  function atomWithScripts() {
    const tk = peek();
    if (!tk) return [];
    if (tk.t === 'ch' && (tk.v === '^' || tk.v === '_')) {
      // a script with nothing before it: attach to an empty base
      return [scripts('<mrow></mrow>', false)];
    }
    const isLimits = tk.t === 'cmd' && LIMITS.has(tk.v);
    const base = atom();
    if (base == null) return [];
    return [scripts(base, isLimits)];
  }

  function scripts(base, limits) {
    let sub = null;
    let sup = null;
    for (let k = 0; k < 2; k++) {
      const tk = peek();
      if (tk?.t === 'ch' && tk.v === '_' && sub == null) { p++; sub = arg(); continue; }
      if (tk?.t === 'ch' && tk.v === '^' && sup == null) { p++; sup = arg(); continue; }
      break;
    }
    if (sub == null && sup == null) return base;
    if (limits) {
      if (sub != null && sup != null) return `<munderover>${base}${sub}${sup}</munderover>`;
      return sub != null ? `<munder>${base}${sub}</munder>` : `<mover>${base}${sup}</mover>`;
    }
    if (sub != null && sup != null) return `<msubsup>${base}${sub}${sup}</msubsup>`;
    return sub != null ? `<msub>${base}${sub}</msub>` : `<msup>${base}${sup}</msup>`;
  }

  return {
    all() {
      const items = [];
      while (p < tokens.length) items.push(...atomWithScripts());
      return row(items);
    }
  };
}

function row(items) {
  const list = items.filter((x) => x);
  return list.length === 1 ? list[0] : `<mrow>${list.join('')}</mrow>`;
}

/**
 * @param {string} tex
 * @param {{ display?: boolean }} [o]
 * @returns {string} a <math> element as HTML text (safe: every text node is escaped)
 */
export function texToMathml(tex, o = {}) {
  const src = String(tex || '').slice(0, 8000);
  let body;
  try { body = parser(lex(src)).all(); } catch { body = `<mtext>${esc(src)}</mtext>`; }
  const ann = `<annotation encoding="application/x-tex">${esc(src)}</annotation>`;
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"${o.display ? ' display="block"' : ''}><semantics>${body}${ann}</semantics></math>`;
}
