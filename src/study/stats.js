// Statistics that run on the user's machine in plain JavaScript (no node: imports, so the Android app runs
// them too): descriptive measures, t tests (one sample, paired, independent with Welch or pooled variance),
// one way ANOVA, chi-square (independence and goodness of fit), Pearson and Spearman correlation and linear
// regression (simple and multiple), with p-values from the regularized incomplete beta and gamma functions.
// Results are plain objects; tableOf() turns any of them into rows for a document or the screen.

/* ---------- special functions ---------- */

const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

/** Natural log of the gamma function (Lanczos, g = 7), for x > 0. */
export function lnGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

const EPS = 1e-15;
const TINY = 1e-300;

function betaCf(a, b, x) {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function incBeta(x, a, b) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betaCf(a, b, x)) / a;
  return 1 - (bt * betaCf(b, a, 1 - x)) / b;
}

/** Regularized lower incomplete gamma function P(a, x). */
export function incGamma(a, x) {
  if (!(x > 0)) return 0;
  const gln = lnGamma(a);
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 1000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPS) break;
    }
    return Math.min(1, sum * Math.exp(-x + a * Math.log(x) - gln));
  }
  return 1 - incGammaUpper(a, x, gln);
}

function incGammaUpper(a, x, gln = lnGamma(a)) {
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}

/** Upper regularized incomplete gamma Q(a, x) = 1 - P(a, x), accurate for small tails. */
export function incGammaQ(a, x) {
  if (!(x > 0)) return 1;
  if (x < a + 1) return 1 - incGamma(a, x);
  return incGammaUpper(a, x);
}

/* ---------- distributions ---------- */

/** The error function. */
export function erf(x) {
  const v = incGamma(0.5, x * x);
  return x < 0 ? -v : v;
}

/** Standard normal cumulative probability. */
export function normalCdf(z) {
  if (z < 0) return 0.5 * incGammaQ(0.5, (z * z) / 2);
  return 1 - 0.5 * incGammaQ(0.5, (z * z) / 2);
}

/** The z for a cumulative probability p (Acklam's rational approximation, one Newton step). */
export function normalInv(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  let x;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - lo) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const e = normalCdf(x) - p;
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return x - u / (1 + (x * u) / 2);
}

/** Student t cumulative probability P(T <= t). */
export function tCdf(t, df) {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  const tail = 0.5 * incBeta(df / (df + t * t), df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}

/** Two sided p-value of a t statistic. */
export const tTwoSided = (t, df) => incBeta(df / (df + t * t), df / 2, 0.5);

/** The t value with P(T <= t) = p. */
export function tInv(p, df) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  let x = normalInv(p);
  for (let i = 0; i < 100; i++) {
    const f = tCdf(x, df) - p;
    const dens = Math.exp(lnGamma((df + 1) / 2) - lnGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log(1 + (x * x) / df));
    const step = f / dens;
    x -= step;
    if (Math.abs(step) < 1e-12 * Math.max(1, Math.abs(x))) break;
  }
  return x;
}

/** Upper tail of the F distribution P(F >= f). */
export function fUpper(f, d1, d2) {
  if (!(f > 0)) return 1;
  return incBeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2);
}

/** Chi-square cumulative probability P(X <= x). */
export const chi2Cdf = (x, k) => incGamma(k / 2, x / 2);
/** Upper tail of the chi-square distribution P(X >= x). */
export const chi2Upper = (x, k) => incGammaQ(k / 2, x / 2);

/* ---------- helpers ---------- */

/** Numbers of an array or of text ("1, 2; 3\n4" or "1,5 2,5" with decimal commas when no dots appear). */
export function numbers(input) {
  if (Array.isArray(input)) return input.map(Number).filter((v) => Number.isFinite(v));
  const s = String(input ?? '');
  const comma = !/\d\.\d/.test(s) && /\d,\d/.test(s) && /[;\s\t\n]/.test(s.trim());
  const parts = comma ? s.replace(/(\d),(\d)/g, '$1.$2').split(/[;\s\t\n]+/) : s.split(/[,;\s\t\n]+/);
  return parts.filter(Boolean).map(Number).filter((v) => Number.isFinite(v));
}

const sum = (a) => a.reduce((s, v) => s + v, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : NaN);

/** Sample variance (n - 1). */
export function variance(a) {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return sum(a.map((v) => (v - m) ** 2)) / (a.length - 1);
}

export const sd = (a) => Math.sqrt(variance(a));

/** Quantile with linear interpolation (the default method of most statistics packages, "type 7"). */
export function quantile(a, q) {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return NaN;
  const h = (s.length - 1) * q;
  const lo = Math.floor(h);
  return s[lo] + (h - lo) * ((s[lo + 1] ?? s[lo]) - s[lo]);
}

/** Ranks from 1, ties get the average rank. */
export function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
    i = j + 1;
  }
  return r;
}

function need(cond, msg) {
  if (!cond) throw Object.assign(new Error(msg), { code: 'bad_data' });
}

/* ---------- descriptive ---------- */

/**
 * Descriptive statistics of one sample.
 * @param {number[]|string} input
 */
export function describe(input) {
  const a = numbers(input);
  need(a.length >= 1, 'no numbers');
  const n = a.length;
  const m = mean(a);
  const v = variance(a);
  const s = Math.sqrt(v);
  const counts = new Map();
  for (const x of a) counts.set(x, (counts.get(x) || 0) + 1);
  const top = Math.max(...counts.values());
  const mode = top > 1 ? [...counts].filter(([, c]) => c === top).map(([x]) => x).sort((x, y) => x - y) : [];
  const m2 = sum(a.map((x) => (x - m) ** 2)) / n;
  const m3 = sum(a.map((x) => (x - m) ** 3)) / n;
  const m4 = sum(a.map((x) => (x - m) ** 4)) / n;
  const g1 = m3 / m2 ** 1.5;
  const g2 = m4 / m2 ** 2 - 3;
  const skewness = n > 2 ? (Math.sqrt(n * (n - 1)) / (n - 2)) * g1 : NaN;
  const kurtosis = n > 3 ? ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * g2 + 6) : NaN;
  const se = s / Math.sqrt(n);
  const tc = n > 1 ? tInv(0.975, n - 1) : NaN;
  return {
    test: 'describe', n, mean: m, median: quantile(a, 0.5), mode, variance: v, sd: s, se,
    min: Math.min(...a), max: Math.max(...a), range: Math.max(...a) - Math.min(...a),
    q1: quantile(a, 0.25), q3: quantile(a, 0.75), iqr: quantile(a, 0.75) - quantile(a, 0.25),
    cv: m !== 0 ? s / Math.abs(m) : NaN, skewness, kurtosis, sum: sum(a),
    ci95: [m - tc * se, m + tc * se]
  };
}

/** Frequency table of values or of classes (Sturges classes when `bins` is 'auto' and values are many). */
export function frequencies(input, bins) {
  const a = numbers(input);
  need(a.length, 'no numbers');
  const n = a.length;
  const k = bins === 'auto' ? Math.ceil(1 + Math.log2(n)) : Number(bins) || 0;
  let rows;
  if (!k) {
    const c = new Map();
    for (const x of a) c.set(x, (c.get(x) || 0) + 1);
    rows = [...c].sort((x, y) => x[0] - y[0]).map(([value, count]) => ({ label: String(value), from: value, to: value, count }));
  } else {
    const lo = Math.min(...a);
    const hi = Math.max(...a);
    const w = (hi - lo) / k || 1;
    rows = Array.from({ length: k }, (_, i) => ({ from: lo + i * w, to: lo + (i + 1) * w, count: 0 }));
    for (const x of a) rows[Math.min(k - 1, Math.floor((x - lo) / w))].count++;
    rows.forEach((r) => { r.label = `${round(r.from, 3)} - ${round(r.to, 3)}`; });
  }
  let cum = 0;
  for (const r of rows) { cum += r.count; r.relative = r.count / n; r.cumulative = cum; }
  return { test: 'frequencies', n, rows };
}

/* ---------- t tests ---------- */

const ALTS = ['two-sided', 'less', 'greater'];
function pOf(t, df, alternative = 'two-sided') {
  if (alternative === 'less') return tCdf(t, df);
  if (alternative === 'greater') return 1 - tCdf(t, df);
  return tTwoSided(t, df);
}

function ciOf(est, se, df, level, alternative) {
  const alpha = 1 - level;
  if (alternative === 'less') return [-Infinity, est + tInv(1 - alpha, df) * se];
  if (alternative === 'greater') return [est - tInv(1 - alpha, df) * se, Infinity];
  const q = tInv(1 - alpha / 2, df);
  return [est - q * se, est + q * se];
}

/**
 * One sample t test.
 * @param {number[]|string} x
 * @param {{ mu?: number, alternative?: 'two-sided'|'less'|'greater', level?: number }} [o]
 */
export function tTestOne(x, o = {}) {
  const a = numbers(x);
  need(a.length >= 2, 'at least 2 values are needed');
  const mu = Number(o.mu) || 0;
  const alternative = ALTS.includes(o.alternative) ? o.alternative : 'two-sided';
  const level = o.level || 0.95;
  const n = a.length;
  const m = mean(a);
  const s = sd(a);
  const se = s / Math.sqrt(n);
  const t = (m - mu) / se;
  const df = n - 1;
  return { test: 'ttest-one', n, mean: m, sd: s, mu, t, df, p: pOf(t, df, alternative), alternative, level, ci: ciOf(m, se, df, level, alternative), d: (m - mu) / s };
}

/** Paired t test: the one sample test on the differences x - y. */
export function tTestPaired(x, y, o = {}) {
  const a = numbers(x);
  const b = numbers(y);
  need(a.length === b.length, 'paired samples must have the same size');
  const diff = a.map((v, i) => v - b[i]);
  const r = tTestOne(diff, { ...o, mu: o.mu || 0 });
  return { ...r, test: 'ttest-paired', meanDiff: r.mean, meanX: mean(a), meanY: mean(b) };
}

/**
 * Independent samples t test, Welch (unequal variances, the default) or pooled (equal: true).
 * @param {number[]|string} x
 * @param {number[]|string} y
 * @param {{ equal?: boolean, alternative?: string, level?: number }} [o]
 */
export function tTestIndependent(x, y, o = {}) {
  const a = numbers(x);
  const b = numbers(y);
  need(a.length >= 2 && b.length >= 2, 'each group needs at least 2 values');
  const alternative = ALTS.includes(o.alternative) ? o.alternative : 'two-sided';
  const level = o.level || 0.95;
  const n1 = a.length;
  const n2 = b.length;
  const m1 = mean(a);
  const m2 = mean(b);
  const v1 = variance(a);
  const v2 = variance(b);
  let se;
  let df;
  if (o.equal) {
    const sp = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);
    se = Math.sqrt(sp * (1 / n1 + 1 / n2));
    df = n1 + n2 - 2;
  } else {
    const q1 = v1 / n1;
    const q2 = v2 / n2;
    se = Math.sqrt(q1 + q2);
    df = (q1 + q2) ** 2 / (q1 ** 2 / (n1 - 1) + q2 ** 2 / (n2 - 1));
  }
  const t = (m1 - m2) / se;
  const pooled = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  return {
    test: o.equal ? 'ttest-pooled' : 'ttest-welch', n1, n2, mean1: m1, mean2: m2, sd1: Math.sqrt(v1), sd2: Math.sqrt(v2),
    meanDiff: m1 - m2, t, df, p: pOf(t, df, alternative), alternative, level, ci: ciOf(m1 - m2, se, df, level, alternative), d: (m1 - m2) / pooled
  };
}

/* ---------- ANOVA ---------- */

/**
 * One way ANOVA.
 * @param {Array<number[]|string>} groups
 * @param {string[]} [names]
 */
export function anova(groups, names = []) {
  const gs = groups.map(numbers).filter((g) => g.length);
  need(gs.length >= 2, 'at least 2 groups are needed');
  const all = gs.flat();
  const N = all.length;
  const k = gs.length;
  need(N > k, 'not enough values');
  const grand = mean(all);
  const ssb = sum(gs.map((g) => g.length * (mean(g) - grand) ** 2));
  const ssw = sum(gs.map((g) => { const m = mean(g); return sum(g.map((v) => (v - m) ** 2)); }));
  const dfb = k - 1;
  const dfw = N - k;
  const msb = ssb / dfb;
  const msw = ssw / dfw;
  const F = msb / msw;
  return {
    test: 'anova', k, N, ssb, ssw, sst: ssb + ssw, dfb, dfw, msb, msw, F, p: fUpper(F, dfb, dfw), eta2: ssb / (ssb + ssw),
    groups: gs.map((g, i) => ({ name: names[i] || `${i + 1}`, n: g.length, mean: mean(g), sd: g.length > 1 ? sd(g) : NaN }))
  };
}

/* ---------- chi-square ---------- */

/**
 * Chi-square test of independence on a contingency table (rows of counts). Yates correction for 2x2 when
 * `correct` is true (off by default, so the statistic is the plain Pearson one).
 * @param {number[][]} table
 * @param {{ correct?: boolean }} [o]
 */
export function chiSquare(table, o = {}) {
  const t = table.map((r) => r.map(Number));
  const R = t.length;
  const C = Math.max(...t.map((r) => r.length));
  need(R >= 2 && C >= 2, 'the table needs at least 2 rows and 2 columns');
  const rowSum = t.map((r) => sum(r));
  const colSum = Array.from({ length: C }, (_, j) => sum(t.map((r) => r[j] || 0)));
  const N = sum(rowSum);
  need(N > 0, 'empty table');
  const expected = t.map((r, i) => colSum.map((c) => (rowSum[i] * c) / N));
  const yates = !!o.correct && R === 2 && C === 2;
  let chi2 = 0;
  t.forEach((r, i) => colSum.forEach((_, j) => {
    const e = expected[i][j];
    const d = Math.abs((r[j] || 0) - e) - (yates ? Math.min(0.5, Math.abs((r[j] || 0) - e)) : 0);
    chi2 += (d * d) / e;
  }));
  const df = (R - 1) * (C - 1);
  const lowExpected = expected.flat().filter((e) => e < 5).length;
  return { test: 'chisq', chi2, df, p: chi2Upper(chi2, df), N, expected, rowSum, colSum, cramerV: Math.sqrt(chi2 / (N * (Math.min(R, C) - 1))), yates, lowExpected };
}

/**
 * Chi-square goodness of fit. Expected proportions default to equal.
 * @param {number[]} observed
 * @param {number[]} [probs]
 */
export function chiSquareFit(observed, probs) {
  const o = numbers(observed);
  need(o.length >= 2, 'at least 2 categories are needed');
  const N = sum(o);
  let p = probs ? numbers(probs) : o.map(() => 1 / o.length);
  const ps = sum(p);
  p = p.map((v) => v / ps);
  const expected = p.map((v) => v * N);
  const chi2 = sum(o.map((v, i) => (v - expected[i]) ** 2 / expected[i]));
  const df = o.length - 1;
  return { test: 'chisq-fit', chi2, df, p: chi2Upper(chi2, df), N, expected };
}

/* ---------- correlation ---------- */

function pearsonOf(a, b) {
  const ma = mean(a);
  const mb = mean(b);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < a.length; i++) {
    sxy += (a[i] - ma) * (b[i] - mb);
    sxx += (a[i] - ma) ** 2;
    syy += (b[i] - mb) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

function pairs(x, y) {
  const a = numbers(x);
  const b = numbers(y);
  need(a.length === b.length, 'x and y must have the same number of values');
  need(a.length >= 3, 'at least 3 pairs are needed');
  return [a, b];
}

/** Pearson correlation with its t test and a 95% confidence interval (Fisher z). */
export function pearson(x, y) {
  const [a, b] = pairs(x, y);
  const n = a.length;
  const r = Math.max(-1, Math.min(1, pearsonOf(a, b)));
  const df = n - 2;
  const t = Math.abs(r) === 1 ? Infinity * Math.sign(r) : r * Math.sqrt(df / (1 - r * r));
  const p = Math.abs(r) === 1 ? 0 : tTwoSided(t, df);
  let ci = [NaN, NaN];
  if (n > 3 && Math.abs(r) < 1) {
    const z = Math.atanh(r);
    const h = normalInv(0.975) / Math.sqrt(n - 3);
    ci = [Math.tanh(z - h), Math.tanh(z + h)];
  }
  return { test: 'pearson', n, r, r2: r * r, t, df, p, ci };
}

/** Spearman rank correlation (ties get average ranks; p-value from the t approximation). */
export function spearman(x, y) {
  const [a, b] = pairs(x, y);
  const n = a.length;
  const rho = Math.max(-1, Math.min(1, pearsonOf(ranks(a), ranks(b))));
  const df = n - 2;
  const t = Math.abs(rho) === 1 ? Infinity * Math.sign(rho) : rho * Math.sqrt(df / (1 - rho * rho));
  return { test: 'spearman', n, rho, t, df, p: Math.abs(rho) === 1 ? 0 : tTwoSided(t, df) };
}

/* ---------- regression ---------- */

/** Inverse of a square matrix (Gauss-Jordan with partial pivoting), or null when singular. */
export function invert(M) {
  const n = M.length;
  const A = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c];
    for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (f) for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((r) => r.slice(n));
}

/**
 * Linear regression by least squares. `x` is one predictor (array) or several (array of arrays, one per
 * predictor). Returns coefficients with standard errors, t and p, R squared, adjusted R squared and the F test.
 * @param {number[]|number[][]|string} x
 * @param {number[]|string} y
 * @param {{ names?: string[] }} [o]
 */
export function regression(x, y, o = {}) {
  const Y = numbers(y);
  const preds = Array.isArray(x) && Array.isArray(x[0]) ? x.map(numbers) : [numbers(x)];
  const n = Y.length;
  for (const p of preds) need(p.length === n, 'every predictor needs one value per observation');
  const k = preds.length;
  need(n > k + 1, 'not enough observations');
  const X = Y.map((_, i) => [1, ...preds.map((p) => p[i])]);
  const q = k + 1;
  const XtX = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (_, b) => sum(X.map((r) => r[a] * r[b]))));
  const XtY = Array.from({ length: q }, (_, a) => sum(X.map((r, i) => r[a] * Y[i])));
  const inv = invert(XtX);
  need(inv, 'the predictors are collinear');
  const beta = inv.map((r) => sum(r.map((v, j) => v * XtY[j])));
  const fitted = X.map((r) => sum(r.map((v, j) => v * beta[j])));
  const residuals = Y.map((v, i) => v - fitted[i]);
  const sse = sum(residuals.map((e) => e * e));
  const my = mean(Y);
  const sst = sum(Y.map((v) => (v - my) ** 2));
  const ssr = sst - sse;
  const dfe = n - q;
  const mse = sse / dfe;
  const r2 = sst ? ssr / sst : NaN;
  const names = ['(intercept)', ...preds.map((_, i) => (o.names || [])[i] || (k === 1 ? 'x' : `x${i + 1}`))];
  const coef = beta.map((b, j) => {
    const se = Math.sqrt(mse * inv[j][j]);
    const t = b / se;
    return { name: names[j], b, se, t, p: tTwoSided(t, dfe) };
  });
  const F = (ssr / k) / mse;
  return {
    test: 'regression', n, k, coef, intercept: beta[0], slope: k === 1 ? beta[1] : undefined,
    r2, adjR2: 1 - (1 - r2) * (n - 1) / dfe, F, dfm: k, dfe, p: fUpper(F, k, dfe), sigma: Math.sqrt(mse), residuals, fitted
  };
}

/* ---------- presentation ---------- */

/** A number rounded for display. */
export function round(v, digits = 4) {
  if (v === undefined || v === null || Number.isNaN(v)) return '';
  if (!Number.isFinite(v)) return v > 0 ? 'Inf' : '-Inf';
  if (v !== 0 && Math.abs(v) < 10 ** -digits) return v.toExponential(2);
  return String(Number(v.toFixed(digits)));
}

/** A p-value for display ("< 0.001" below a thousandth). */
export const pText = (p) => (p < 0.001 ? '< 0.001' : round(p, 3));

const LABELS = {
  en: { n: 'n', mean: 'Mean', median: 'Median', mode: 'Mode', sd: 'Standard deviation', variance: 'Variance', se: 'Standard error', min: 'Minimum', max: 'Maximum', range: 'Range', q1: 'Q1', q3: 'Q3', iqr: 'IQR', cv: 'Coefficient of variation', skewness: 'Skewness', kurtosis: 'Kurtosis (excess)', ci95: '95% CI of the mean', stat: 'Statistic', value: 'Value', p: 'p-value', df: 'df', ci: 'Confidence interval', d: "Cohen's d", source: 'Source', ss: 'SS', ms: 'MS', between: 'Between groups', within: 'Within groups', total: 'Total', group: 'Group', coef: 'Coefficient', estimate: 'Estimate', r2: 'R squared', adjR2: 'Adjusted R squared', meanDiff: 'Mean difference', eta2: 'Eta squared', cramerV: "Cramer's V" },
  'pt-BR': { n: 'n', mean: 'Media', median: 'Mediana', mode: 'Moda', sd: 'Desvio padrao', variance: 'Variancia', se: 'Erro padrao', min: 'Minimo', max: 'Maximo', range: 'Amplitude', q1: 'Q1', q3: 'Q3', iqr: 'Intervalo interquartil', cv: 'Coeficiente de variacao', skewness: 'Assimetria', kurtosis: 'Curtose (excesso)', ci95: 'IC 95% da media', stat: 'Estatistica', value: 'Valor', p: 'valor-p', df: 'gl', ci: 'Intervalo de confianca', d: 'd de Cohen', source: 'Fonte', ss: 'SQ', ms: 'QM', between: 'Entre grupos', within: 'Dentro dos grupos', total: 'Total', group: 'Grupo', coef: 'Coeficiente', estimate: 'Estimativa', r2: 'R quadrado', adjR2: 'R quadrado ajustado', meanDiff: 'Diferenca de medias', eta2: 'Eta quadrado', cramerV: 'V de Cramer' }
};

/**
 * A result as a table { header, rows } (strings), labels in English or Portuguese (other languages use English).
 * @param {object} r a result of this module
 * @param {string} [lang]
 */
export function tableOf(r, lang = 'en') {
  const L = LABELS[lang] || LABELS[String(lang).startsWith('pt') ? 'pt-BR' : 'en'];
  const ci = (c) => `[${round(c[0], 3)}; ${round(c[1], 3)}]`;
  const kv = (pairs) => ({ header: [L.stat, L.value], rows: pairs.map(([k, v]) => [L[k] || k, typeof v === 'string' ? v : round(v)]) });
  switch (r.test) {
    case 'describe':
      return kv([['n', r.n], ['mean', r.mean], ['median', r.median], ['mode', r.mode.length ? r.mode.map((v) => round(v)).join(', ') : '-'], ['sd', r.sd], ['variance', r.variance], ['se', r.se], ['min', r.min], ['max', r.max], ['range', r.range], ['q1', r.q1], ['q3', r.q3], ['iqr', r.iqr], ['cv', r.cv], ['skewness', r.skewness], ['kurtosis', r.kurtosis], ['ci95', ci(r.ci95)]]);
    case 'ttest-one':
    case 'ttest-paired':
      return kv([['n', r.n], [r.test === 'ttest-paired' ? 'meanDiff' : 'mean', r.mean], ['sd', r.sd], ['t', r.t], ['df', r.df], ['p', pText(r.p)], ['ci', ci(r.ci)], ['d', r.d]]);
    case 'ttest-welch':
    case 'ttest-pooled':
      return kv([['n', `${r.n1} / ${r.n2}`], ['mean', `${round(r.mean1)} / ${round(r.mean2)}`], ['sd', `${round(r.sd1)} / ${round(r.sd2)}`], ['meanDiff', r.meanDiff], ['t', r.t], ['df', r.df], ['p', pText(r.p)], ['ci', ci(r.ci)], ['d', r.d]]);
    case 'anova':
      return {
        header: [L.source, L.ss, L.df, L.ms, 'F', L.p],
        rows: [[L.between, round(r.ssb), String(r.dfb), round(r.msb), round(r.F), pText(r.p)], [L.within, round(r.ssw), String(r.dfw), round(r.msw), '', ''], [L.total, round(r.sst), String(r.dfb + r.dfw), '', '', '']]
      };
    case 'chisq':
      return kv([['chi2', r.chi2], ['df', r.df], ['p', pText(r.p)], ['n', r.N], ['cramerV', r.cramerV]]);
    case 'chisq-fit':
      return kv([['chi2', r.chi2], ['df', r.df], ['p', pText(r.p)], ['n', r.N]]);
    case 'pearson':
      return kv([['n', r.n], ['r', r.r], ['r2', r.r2], ['t', r.t], ['df', r.df], ['p', pText(r.p)], ['ci', ci(r.ci)]]);
    case 'spearman':
      return kv([['n', r.n], ['rho', r.rho], ['t', r.t], ['df', r.df], ['p', pText(r.p)]]);
    case 'regression':
      return {
        header: [L.coef, L.estimate, L.se, 't', L.p],
        rows: [...r.coef.map((c) => [c.name, round(c.b), round(c.se), round(c.t), pText(c.p)]), [L.r2, round(r.r2), '', '', ''], [L.adjR2, round(r.adjR2), '', '', ''], [`F (${r.dfm}, ${r.dfe})`, round(r.F), '', '', pText(r.p)]]
      };
    case 'frequencies':
      return { header: [L.value, 'f', 'fr', 'F'], rows: r.rows.map((x) => [x.label, String(x.count), round(x.relative, 4), String(x.cumulative)]) };
    default:
      return { header: [L.stat, L.value], rows: Object.entries(r).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, round(v)]) };
  }
}

/** A Markdown table of a result. */
export function markdownTable(r, lang) {
  const { header, rows } = tableOf(r, lang);
  const line = (cells) => `| ${cells.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/**
 * One plain sentence that reads the result (alpha 0.05 by default), for students.
 * @param {object} r
 * @param {string} [lang]
 */
export function interpret(r, lang = 'en', alpha = 0.05) {
  const pt = String(lang).startsWith('pt');
  const sig = r.p < alpha;
  const p = pText(r.p);
  if (r.test === 'describe') return pt ? `Media ${round(r.mean, 3)}, desvio padrao ${round(r.sd, 3)} (n = ${r.n}).` : `Mean ${round(r.mean, 3)}, standard deviation ${round(r.sd, 3)} (n = ${r.n}).`;
  if (r.test === 'pearson' || r.test === 'spearman') {
    const v = r.test === 'pearson' ? r.r : r.rho;
    const a = Math.abs(v);
    const strength = pt ? (a >= 0.7 ? 'forte' : a >= 0.4 ? 'moderada' : a >= 0.2 ? 'fraca' : 'muito fraca') : (a >= 0.7 ? 'strong' : a >= 0.4 ? 'moderate' : a >= 0.2 ? 'weak' : 'very weak');
    const dir = pt ? (v >= 0 ? 'positiva' : 'negativa') : (v >= 0 ? 'positive' : 'negative');
    return pt ? `Correlacao ${dir} ${strength} (${round(v, 3)}), ${sig ? 'estatisticamente significativa' : 'nao significativa'} (p = ${p}).` : `A ${strength} ${dir} correlation (${round(v, 3)}), ${sig ? 'statistically significant' : 'not significant'} (p = ${p}).`;
  }
  if (r.test === 'regression') return pt ? `O modelo explica ${round(r.r2 * 100, 1)}% da variacao (R2 = ${round(r.r2, 3)}); F(${r.dfm}, ${r.dfe}) = ${round(r.F, 2)}, p = ${p}.` : `The model explains ${round(r.r2 * 100, 1)}% of the variation (R2 = ${round(r.r2, 3)}); F(${r.dfm}, ${r.dfe}) = ${round(r.F, 2)}, p = ${p}.`;
  if (r.p === undefined) return '';
  return pt ? (sig ? `Ha diferenca/associacao estatisticamente significativa ao nivel de ${alpha} (p = ${p}): rejeita-se a hipotese nula.` : `Nao ha evidencia suficiente ao nivel de ${alpha} (p = ${p}): nao se rejeita a hipotese nula.`)
    : (sig ? `Statistically significant at the ${alpha} level (p = ${p}): the null hypothesis is rejected.` : `Not enough evidence at the ${alpha} level (p = ${p}): the null hypothesis is not rejected.`);
}
