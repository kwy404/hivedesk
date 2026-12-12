// Science calculators of the knowledge kits: molar mass from a chemical formula (parentheses, brackets and
// hydrates like CuSO4·5H2O), dilution (C1V1 = C2V2) and the statistics tools on top of the shared study
// engine (src/study/stats.js): descriptive statistics, the t test of two groups and Pearson correlation.
// Isomorphic.
import { describe as describeStats, tTestIndependent, pearson } from '../../study/stats.js';

/** Standard atomic weights (IUPAC abridged values; mass number of the longest lived isotope for Tc, Pm, Po to Ac, Np, Pu). */
export const ATOMIC = {
  H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Ne: 20.18,
  Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.95, K: 39.098, Ca: 40.078,
  Sc: 44.956, Ti: 47.867, V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693, Cu: 63.546, Zn: 65.38,
  Ga: 69.723, Ge: 72.63, As: 74.922, Se: 78.971, Br: 79.904, Kr: 83.798, Rb: 85.468, Sr: 87.62, Y: 88.906, Zr: 91.224,
  Nb: 92.906, Mo: 95.95, Tc: 98, Ru: 101.07, Rh: 102.91, Pd: 106.42, Ag: 107.87, Cd: 112.41, In: 114.82, Sn: 118.71,
  Sb: 121.76, Te: 127.6, I: 126.9, Xe: 131.29, Cs: 132.91, Ba: 137.33, La: 138.91, Ce: 140.12, Pr: 140.91, Nd: 144.24,
  Pm: 145, Sm: 150.36, Eu: 151.96, Gd: 157.25, Tb: 158.93, Dy: 162.5, Ho: 164.93, Er: 167.26, Tm: 168.93, Yb: 173.05,
  Lu: 174.97, Hf: 178.49, Ta: 180.95, W: 183.84, Re: 186.21, Os: 190.23, Ir: 192.22, Pt: 195.08, Au: 196.97, Hg: 200.59,
  Tl: 204.38, Pb: 207.2, Bi: 208.98, Po: 209, At: 210, Rn: 222, Fr: 223, Ra: 226, Ac: 227, Th: 232.04, Pa: 231.04,
  U: 238.03, Np: 237, Pu: 244
};

const bad = (msg) => Object.assign(new Error(msg), { code: 'bad_input', field: 'formula', reason: 'formula' });

/**
 * Element counts of a formula.
 * @param {string} formula  e.g. 'Ca(OH)2', 'K4[Fe(CN)6]', 'CuSO4·5H2O' (also '.' or '*' for the hydrate dot)
 * @returns {Record<string, number>}
 */
export function parseFormula(formula) {
  const s = String(formula || '').replace(/\s+/g, '');
  if (!s) throw bad('empty formula');
  const total = {};
  for (const part of s.split(/[·.*]/)) {
    if (!part) throw bad('empty part');
    const m = /^(\d+)(.*)$/.exec(part);
    const k = m ? Number(m[1]) : 1;
    const counts = parseGroup(m ? m[2] : part);
    for (const [el, n] of Object.entries(counts)) total[el] = (total[el] || 0) + n * k;
  }
  return total;
}

function parseGroup(s) {
  const stack = [{}];
  let i = 0;
  const num = () => { const m = /^\d+/.exec(s.slice(i)); if (!m) return 1; i += m[0].length; return Number(m[0]); };
  while (i < s.length) {
    const c = s[i];
    if (c === '(' || c === '[') { stack.push({}); i++; continue; }
    if (c === ')' || c === ']') {
      if (stack.length < 2) throw bad('unbalanced');
      i++;
      const n = num();
      const top = stack.pop();
      const into = stack[stack.length - 1];
      for (const [el, v] of Object.entries(top)) into[el] = (into[el] || 0) + v * n;
      continue;
    }
    const m = /^[A-Z][a-z]?/.exec(s.slice(i));
    if (!m || !(m[0] in ATOMIC)) throw bad(`unknown element at ${s.slice(i, i + 2)}`);
    i += m[0].length;
    const n = num();
    const into = stack[stack.length - 1];
    into[m[0]] = (into[m[0]] || 0) + n;
  }
  if (stack.length !== 1) throw bad('unbalanced');
  return stack[0];
}

/** Molar mass in g/mol. */
export function molarMass(formula) {
  return Object.entries(parseFormula(formula)).reduce((s, [el, n]) => s + ATOMIC[el] * n, 0);
}

export const molar = {
  id: 'molar',
  group: 'science',
  fields: [{ id: 'formula', type: 'text' }, { id: 'mass', unit: 'g', min: 0, max: 1e12, optional: true }],
  run({ formula, mass }) {
    const M = molarMass(formula);
    const values = [{ id: 'molar', value: Math.round(M * 1000) / 1000, unit: 'g/mol' }];
    if (mass != null) values.push({ id: 'moles', value: Number((mass / M).toPrecision(6)), unit: 'mol' });
    return { values };
  }
};

export const dilution = {
  id: 'dilution',
  group: 'science',
  fields: [
    { id: 'c1', unit: 'C', optional: true, min: 0, max: 1e12 },
    { id: 'v1', unit: 'V', optional: true, min: 0, max: 1e12 },
    { id: 'c2', unit: 'C', optional: true, min: 0, max: 1e12 },
    { id: 'v2', unit: 'V', optional: true, min: 0, max: 1e12 }
  ],
  run(i) {
    const keys = ['c1', 'v1', 'c2', 'v2'];
    const missing = keys.filter((k) => i[k] == null);
    if (missing.length !== 1) throw Object.assign(new Error('leave exactly one value empty'), { code: 'bad_input', field: 'c1', reason: 'one_empty' });
    const { c1, v1, c2, v2 } = i;
    const solve = { c1: () => (c2 * v2) / v1, v1: () => (c2 * v2) / c1, c2: () => (c1 * v1) / v2, v2: () => (c1 * v1) / c2 }[missing[0]];
    const v = solve();
    if (!Number.isFinite(v)) throw Object.assign(new Error('division by zero'), { code: 'bad_input', field: missing[0] });
    return { values: [{ id: missing[0], value: Number(v.toPrecision(6)) }] };
  }
};

const p4 = (v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : v);
const pval = (p) => (p < 0.0001 ? 0.0001 : p4(p));

export const describe = {
  id: 'describe',
  group: 'stats',
  fields: [{ id: 'data', type: 'text' }],
  run({ data }) {
    const d = describeStats(data);
    return { values: ['n', 'mean', 'median', 'sd', 'min', 'max', 'q1', 'q3', 'cv'].map((k) => ({ id: k, value: p4(d[k]), ...(k === 'n' ? { digits: 0 } : {}) })) };
  }
};

export const ttest = {
  id: 'ttest',
  group: 'stats',
  fields: [{ id: 'groupA', type: 'text' }, { id: 'groupB', type: 'text' }],
  run({ groupA, groupB }) {
    const t = tTestIndependent(groupA, groupB);
    return { values: [{ id: 't', value: p4(t.t) }, { id: 'df', value: p4(t.df) }, { id: 'p', value: pval(t.p) }, { id: 'd', value: p4(t.d) }], category: t.p < 0.05 ? 'significant' : 'not_significant', notes: ['ttest_welch'] };
  }
};

export const correlation = {
  id: 'correlation',
  group: 'stats',
  fields: [{ id: 'x', type: 'text' }, { id: 'y', type: 'text' }],
  run({ x, y }) {
    const c = pearson(x, y);
    return { values: [{ id: 'r', value: p4(c.r) }, { id: 'r2', value: p4(c.r2) }, { id: 'p', value: pval(c.p) }, { id: 'n', value: c.n, digits: 0 }], category: c.p < 0.05 ? 'significant' : 'not_significant' };
  }
};

export const SCIENCE = [molar, dilution, describe, ttest, correlation];
