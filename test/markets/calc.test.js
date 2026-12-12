import { describe, it, expect } from 'vitest';
import { compound, irRate, iofRate, businessDays, fixedIncome, position, fxCost } from '../../src/markets/calc.js';

describe('compound interest', () => {
  it('matches the textbook values', () => {
    expect(compound({ principal: 1000, ratePct: 1, months: 12 }).final).toBe(1126.83);
    expect(compound({ monthly: 100, ratePct: 1, months: 12 }).final).toBe(1268.25);
    const y = compound({ principal: 10000, ratePct: 10, per: 'year', months: 24 });
    expect(y.final).toBe(12100);
    expect(y.rows.map((r) => r.month)).toEqual([12, 24]);
    const both = compound({ principal: 1000, monthly: 100, ratePct: 1, months: 12 });
    expect(both).toMatchObject({ final: 2395.08, invested: 2200, interest: 195.08 });
  });
});

describe('Brazilian tax tables', () => {
  it('income tax by holding time', () => {
    expect([1, 180, 181, 360, 361, 720, 721].map(irRate)).toEqual([0.225, 0.225, 0.2, 0.2, 0.175, 0.175, 0.15]);
  });
  it('IOF before 30 days', () => {
    expect(iofRate(1)).toBe(0.96);
    expect(iofRate(15)).toBe(0.5);
    expect(iofRate(29)).toBe(0.03);
    expect(iofRate(30)).toBe(0);
    expect(businessDays(365)).toBe(252);
  });
});

describe('CDB vs Tesouro vs LCI vs poupanca', () => {
  const r = fixedIncome({ amount: 10000, days: 365, cdi: 13.65, selic: 13.75, cdbPct: 100, lciPct: 90 });
  it('CDB 100% of CDI for a year pays the CDI minus 17.5% tax on the gain', () => {
    expect(r.cdb.gross).toBeCloseTo(11365, 2);
    expect(r.cdb.ir).toBeCloseTo(238.88, 1);
    expect(r.cdb.net).toBeCloseTo(11126.13, 1);
    expect(r.irPct).toBe(17.5);
  });
  it('poupanca pays 0.5% a month while the Selic is above 8.5%, tax free', () => {
    expect(r.poupanca.net).toBeCloseTo(10616.78, 2);
    const low = fixedIncome({ amount: 1000, days: 365, cdi: 7, selic: 7 });
    expect(low.poupanca.gain).toBeGreaterThan(0);
    expect(low.poupanca.yieldPct).toBeCloseTo(4.9, 2);
  });
  it('LCI is tax free, Tesouro has no custody fee up to R$ 10 000, and a best pick is named', () => {
    expect(r.lci.ir).toBe(0);
    expect(r.lci.net).toBeCloseTo(10000 * (1 + ((1.1365 ** (1 / 252)) - 1) * 0.9) ** 252, 1);
    expect(r.tesouro.fees).toBe(0);
    expect(r.tesouro.gross).toBeCloseTo(11365, 0);
    expect(['cdb', 'tesouro', 'lci', 'poupanca']).toContain(r.best);
    expect(fixedIncome({ amount: 20000, days: 365, cdi: 13.65, selic: 13.75 }).tesouro.fees).toBe(20);
  });
  it('a redemption in 10 days pays IOF first', () => {
    const s = fixedIncome({ amount: 10000, days: 10, cdi: 13.65, selic: 13.75 });
    expect(s.iofPct).toBe(66);
    expect(s.cdb.iof).toBeGreaterThan(s.cdb.ir);
  });
});

describe('positions and currency', () => {
  it('stock profit, exempt under R$ 20 000 of monthly sales', () => {
    expect(position({ qty: 100, buy: 30, now: 39.79, fees: 10 })).toMatchObject({ cost: 3010, value: 3979, profit: 969, taxPct: 0, tax: 0 });
    expect(position({ qty: 1000, buy: 30, now: 40, kind: 'stock' })).toMatchObject({ profit: 10000, taxPct: 15, tax: 1500 });
  });
  it('crypto exemption goes to R$ 35 000', () => {
    expect(position({ qty: 0.1, buy: 300000, now: 330000, kind: 'crypto' }).tax).toBe(0);
    expect(position({ qty: 1, buy: 300000, now: 330000, kind: 'crypto' }).tax).toBe(4500);
  });
  it('buying dollars with IOF and spread', () => {
    expect(fxCost({ amount: 100, rate: 5, kind: 'card' })).toMatchObject({ base: 500, iof: 17.5, total: 517.5, effectiveRate: 5.175 });
    expect(fxCost({ amount: 100, rate: 5, kind: 'invest', spreadPct: 1 }).total).toBeCloseTo(510.56, 2);
  });
});
