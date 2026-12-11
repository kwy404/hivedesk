import { describe as group, it, expect } from 'vitest';
import * as S from '../../src/study/stats.js';

// Reference values from standard statistics packages on classic public datasets (sleep, PlantGrowth, cars).
const sleep1 = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0.0, 2.0];
const sleep2 = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4];
const ctrl = [4.17, 5.58, 5.18, 6.11, 4.50, 4.61, 5.17, 4.53, 5.33, 5.14];
const trt1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69];
const trt2 = [6.31, 5.12, 5.54, 5.50, 5.37, 5.29, 4.92, 6.15, 5.80, 5.26];
const speed = [4, 4, 7, 7, 8, 9, 10, 10, 10, 11, 11, 12, 12, 12, 12, 13, 13, 13, 13, 14, 14, 14, 14, 15, 15, 15, 16, 16, 17, 17, 17, 18, 18, 18, 18, 19, 19, 19, 20, 20, 20, 20, 20, 22, 23, 24, 24, 24, 24, 25];
const dist = [2, 10, 4, 22, 16, 10, 18, 26, 34, 17, 28, 14, 20, 24, 28, 26, 34, 34, 46, 26, 36, 60, 80, 20, 26, 54, 32, 40, 32, 40, 50, 42, 56, 76, 84, 36, 46, 68, 32, 48, 52, 56, 64, 66, 54, 70, 92, 93, 120, 85];

group('special functions and distributions', () => {
  it('matches known values', () => {
    expect(S.lnGamma(10)).toBeCloseTo(Math.log(362880), 10);
    expect(S.lnGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 10);
    expect(S.normalCdf(1.959963985)).toBeCloseTo(0.975, 8);
    expect(S.normalInv(0.975)).toBeCloseTo(1.959963985, 7);
    expect(S.normalInv(0.001)).toBeCloseTo(-3.090232306, 6);
    expect(S.erf(1)).toBeCloseTo(0.8427007929, 9);
    expect(S.tInv(0.975, 10)).toBeCloseTo(2.228138852, 6);
    expect(S.tCdf(2.228138852, 10)).toBeCloseTo(0.975, 8);
    expect(S.tInv(0.995, 3)).toBeCloseTo(5.840909309, 5);
    expect(S.chi2Cdf(3.841458821, 1)).toBeCloseTo(0.95, 8);
    expect(S.chi2Upper(18.30703805, 10)).toBeCloseTo(0.05, 8);
    expect(S.fUpper(4.964602744, 1, 10)).toBeCloseTo(0.05, 8);
    expect(S.incBeta(0.5, 2, 3)).toBeCloseTo(0.6875, 10);
    expect(S.incGamma(1, 2)).toBeCloseTo(1 - Math.exp(-2), 12);
  });
});

group('descriptive', () => {
  it('describes a sample', () => {
    const d = S.describe([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(d.mean).toBe(5);
    expect(d.median).toBe(4.5);
    expect(d.mode).toEqual([4]);
    expect(d.variance).toBeCloseTo(32 / 7, 10);
    expect(d.q1).toBe(4);
    expect(d.q3).toBe(5.5);
    expect(d.min).toBe(2);
    expect(d.max).toBe(9);
  });
  it('reads numbers from text with decimal commas', () => {
    expect(S.numbers('1,5 2,5\n3')).toEqual([1.5, 2.5, 3]);
    expect(S.numbers('1, 2, 3.5')).toEqual([1, 2, 3.5]);
  });
  it('builds a frequency table', () => {
    const f = S.frequencies([1, 1, 2, 3, 3, 3]);
    expect(f.rows.map((r) => r.count)).toEqual([2, 1, 3]);
    expect(f.rows[2].cumulative).toBe(6);
    expect(S.frequencies(speed, 'auto').rows.reduce((a, r) => a + r.count, 0)).toBe(50);
  });
});

group('t tests', () => {
  it('one sample (sleep group 1, mu 0)', () => {
    const r = S.tTestOne(sleep1);
    expect(r.t).toBeCloseTo(1.3257, 4);
    expect(r.df).toBe(9);
    expect(r.p).toBeCloseTo(0.2176, 4);
  });
  it('paired (sleep)', () => {
    const r = S.tTestPaired(sleep1, sleep2);
    expect(r.t).toBeCloseTo(-4.0621, 4);
    expect(r.p).toBeCloseTo(0.002833, 6);
    expect(r.ci[0]).toBeCloseTo(-2.4598858, 5);
    expect(r.ci[1]).toBeCloseTo(-0.7001142, 5);
  });
  it('independent Welch (sleep)', () => {
    const r = S.tTestIndependent(sleep1, sleep2);
    expect(r.t).toBeCloseTo(-1.8608, 4);
    expect(r.df).toBeCloseTo(17.776, 3);
    expect(r.p).toBeCloseTo(0.07939, 5);
    expect(r.ci[0]).toBeCloseTo(-3.3654832, 5);
  });
  it('independent pooled (sleep)', () => {
    const r = S.tTestIndependent(sleep1, sleep2, { equal: true });
    expect(r.df).toBe(18);
    expect(r.p).toBeCloseTo(0.07919, 5);
  });
  it('one sided', () => {
    const r = S.tTestOne(sleep1, { alternative: 'greater' });
    expect(r.p).toBeCloseTo(0.2176 / 2, 4);
  });
});

group('ANOVA, chi-square, correlation, regression', () => {
  it('one way ANOVA (PlantGrowth)', () => {
    const r = S.anova([ctrl, trt1, trt2], ['ctrl', 'trt1', 'trt2']);
    expect(r.F).toBeCloseTo(4.846, 3);
    expect(r.dfb).toBe(2);
    expect(r.dfw).toBe(27);
    expect(r.p).toBeCloseTo(0.01591, 5);
    expect(r.ssb).toBeCloseTo(3.76634, 4);
  });
  it('chi-square of independence', () => {
    const r = S.chiSquare([[762, 327, 468], [484, 239, 477]]);
    expect(r.chi2).toBeCloseTo(30.07, 2);
    expect(r.df).toBe(2);
    expect(r.p).toBeCloseTo(2.954e-7, 9);
  });
  it('chi-square with Yates for 2x2 and goodness of fit', () => {
    const r = S.chiSquare([[12, 5], [7, 9]], { correct: true });
    expect(r.yates).toBe(true);
    const plain = S.chiSquare([[12, 5], [7, 9]]);
    expect(r.chi2).toBeLessThan(plain.chi2);
    const g = S.chiSquareFit([25, 25, 25, 25]);
    expect(g.chi2).toBe(0);
    expect(g.p).toBeCloseTo(1, 10);
  });
  it('Pearson and Spearman (cars)', () => {
    const r = S.pearson(speed, dist);
    expect(r.r).toBeCloseTo(0.8068949, 6);
    expect(r.t).toBeCloseTo(9.464, 3);
    expect(r.p).toBeCloseTo(1.49e-12, 13);
    expect(r.ci[0]).toBeCloseTo(0.6816422, 5);
    expect(S.spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5]).rho).toBeCloseTo(0.8, 10);
    expect(S.spearman(speed, dist).rho).toBeCloseTo(0.8303568, 6);
  });
  it('simple linear regression (cars)', () => {
    const r = S.regression(speed, dist);
    expect(r.intercept).toBeCloseTo(-17.5791, 4);
    expect(r.slope).toBeCloseTo(3.9324, 4);
    expect(r.coef[1].se).toBeCloseTo(0.4155, 4);
    expect(r.r2).toBeCloseTo(0.6511, 4);
    expect(r.adjR2).toBeCloseTo(0.6438, 4);
    expect(r.F).toBeCloseTo(89.57, 2);
    expect(r.sigma).toBeCloseTo(15.38, 2);
  });
  it('multiple regression recovers an exact plane', () => {
    const x1 = [1, 2, 3, 4, 5, 6, 7];
    const x2 = [2, 1, 4, 3, 6, 5, 8];
    const y = x1.map((v, i) => 1 + 2 * v - 3 * x2[i] + (i % 2 ? 0.01 : -0.01));
    const r = S.regression([x1, x2], y, { names: ['a', 'b'] });
    expect(r.coef[1].b).toBeCloseTo(2, 1);
    expect(r.coef[2].b).toBeCloseTo(-3, 1);
    expect(r.coef[2].name).toBe('b');
  });
  it('rejects bad data with a code', () => {
    expect(() => S.tTestPaired([1, 2], [1])).toThrow(expect.objectContaining({ code: 'bad_data' }));
    expect(() => S.regression([1, 1, 1, 1], [1, 2, 3, 4])).toThrow();
  });
});

group('tables and reading', () => {
  it('makes tables and sentences', () => {
    const a = S.anova([ctrl, trt1, trt2]);
    const t = S.tableOf(a, 'pt-BR');
    expect(t.header[0]).toBe('Fonte');
    expect(t.rows).toHaveLength(3);
    expect(S.markdownTable(S.describe([1, 2, 3]), 'en')).toMatch(/^\| Statistic \| Value \|/);
    expect(S.interpret(a, 'pt-BR')).toMatch(/rejeita-se/);
    expect(S.interpret(S.pearson(speed, dist), 'en')).toMatch(/strong positive/);
    expect(S.pText(0.0001)).toBe('< 0.001');
  });
});
