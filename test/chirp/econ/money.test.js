import { describe, it, expect } from 'vitest';
import { inss, irrf, payslip, decimoTerceiro, ferias, rescisao, seguroDesemprego, pjInvoice, avisoDays } from '../../../src/chirp/econ/clt.js';
import { monthTax, dividendWithholding, regressiveRate } from '../../../src/chirp/econ/taxes.js';
import { pricePayment, priceTable, makeRng } from '../../../src/chirp/econ/util.js';
import { sma, ema, rsi, macd, bollinger, supportResistance, analyze } from '../../../src/chirp/econ/indicators.js';

describe('CLT 2026', () => {
  it('INSS is progressive by bracket and capped', () => {
    expect(inss(1621)).toBe(121.58);
    expect(inss(3000)).toBe(248.6);
    expect(inss(6000)).toBe(641.51);
    expect(inss(8475.55)).toBe(988.09);
    expect(inss(20000)).toBe(988.09);
  });
  it('IRRF uses the better deduction and the 2026 reduction', () => {
    expect(irrf(3000).tax).toBe(0);
    const five = irrf(5000);
    expect(five.simplified).toBe(true);
    expect(five.table).toBe(312.89);
    expect(five.tax).toBe(0);
    const six = irrf(6000);
    expect(six.simplified).toBe(false);
    expect(six.base).toBe(5358.49);
    expect(six.table).toBe(564.85);
    expect(six.reduction).toBe(179.75);
    expect(six.tax).toBe(385.1);
    expect(irrf(10000).reduction).toBe(0);
  });
  it('a payslip of F$ 6.000 with vale-transporte', () => {
    const p = payslip({ salary: 6000, vtCost: 260 });
    expect(p.gross).toBe(6000);
    expect(p.deductions.find((d) => d.code === 'vt').amount).toBe(260);
    expect(p.net).toBe(round(6000 - 641.51 - 385.1 - 260));
    expect(p.fgts).toBe(480);
  });
  it('13o, ferias, aviso and seguro-desemprego', () => {
    const d = decimoTerceiro(3000, 12);
    expect(d.gross).toBe(3000);
    expect(d.first).toBe(1500);
    expect(d.second).toBe(round(1500 - 248.6));
    expect(decimoTerceiro(3000, 6).gross).toBe(1500);
    const f = ferias(3000);
    expect(f.gross).toBe(4000);
    expect(f.inss).toBe(inss(4000));
    expect(avisoDays(0)).toBe(30);
    expect(avisoDays(5)).toBe(45);
    expect(avisoDays(40)).toBe(90);
    expect(seguroDesemprego(2000, 12)).toMatchObject({ parcels: 4, value: 1621 });
    expect(seguroDesemprego(3000, 30).value).toBe(2166.66); // 1777.74 + half of the excess over 2222.17
    expect(seguroDesemprego(9000, 30).value).toBe(2518.65);
    expect(seguroDesemprego(3000, 6).parcels).toBe(0);
  });
  it('rescisao without cause pays aviso, the 40% FGTS fine and the seguro', () => {
    const r = rescisao({ salary: 3000, monthsWorked: 26, daysInMonth: 10, kind: 'sem_justa_causa' });
    expect(r.avisoDays).toBe(36);
    expect(r.items.find((i) => i.code === 'aviso').amount).toBe(3600);
    expect(r.fgtsBalance).toBe(6240);
    expect(r.fgtsFine).toBe(2496);
    expect(r.seguro.parcels).toBe(5);
    const p = rescisao({ salary: 3000, monthsWorked: 26, kind: 'pedido', avisoWorked: true });
    expect(p.fgtsFine).toBe(0);
    expect(p.items.some((i) => i.code === 'aviso')).toBe(false);
    expect(rescisao({ salary: 3000, monthsWorked: 26, kind: 'justa_causa' }).items.some((i) => i.code === 'decimo')).toBe(false);
  });
  it('PJ invoice with Simples Nacional', () => {
    expect(pjInvoice(10000)).toMatchObject({ das: 600, net: 9400, anexo: 'III' });
    expect(pjInvoice(10000, { fatorR: false }).das).toBe(1550);
  });
});

describe('interest and investment taxes', () => {
  it('Price table payments add up', () => {
    const pmt = pricePayment(10000, 0.02, 12);
    expect(pmt).toBe(945.6);
    const t = priceTable(10000, 0.02, 12);
    expect(t).toHaveLength(12);
    expect(t[11].balance).toBe(0);
    expect(round(t.reduce((s, r) => s + r.amortization, 0))).toBe(10000);
    expect(t[0].interest).toBe(200);
  });
  it('stock sales up to 20k a month are exempt; day trade and FIIs are not', () => {
    expect(monthTax([{ cls: 'stock', sale: 15000, gain: 3000 }]).due).toBe(0);
    expect(monthTax([{ cls: 'stock', sale: 25000, gain: 3000 }]).due).toBe(450);
    expect(monthTax([{ cls: 'fii', sale: 1000, gain: 100 }]).due).toBe(20);
    expect(monthTax([{ cls: 'stock', sale: 1000, gain: 100, daytrade: true }]).due).toBe(20);
    expect(monthTax([{ cls: 'crypto', sale: 30000, gain: 5000 }]).due).toBe(0);
    expect(monthTax([{ cls: 'crypto', sale: 40000, gain: 5000 }]).due).toBe(750);
  });
  it('losses carry to later gains of the same kind', () => {
    const a = monthTax([{ cls: 'stock', sale: 30000, gain: -1000 }]);
    expect(a.carried.stock).toBe(1000);
    const b = monthTax([{ cls: 'stock', sale: 30000, gain: 3000 }], a.carried);
    expect(b.due).toBe(300);
    expect(b.carried.stock).toBe(0);
  });
  it('dividends withhold 10% above 50k a month and fixed income follows the regressive table', () => {
    expect(dividendWithholding(40000)).toBe(0);
    expect(dividendWithholding(20000, 40000)).toBe(6000);
    expect(dividendWithholding(1000, 60000)).toBe(100);
    expect([regressiveRate(10), regressiveRate(200), regressiveRate(400), regressiveRate(800)]).toEqual([0.225, 0.2, 0.175, 0.15]);
  });
});

describe('indicators', () => {
  const up = Array.from({ length: 60 }, (_, i) => 100 + i);
  it('moving averages', () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    const e = ema(up, 10);
    expect(e[8]).toBe(null);
    expect(e[9]).toBe(104.5);
    expect(e[59]).toBeGreaterThan(150);
  });
  it('RSI is 100 on a steady rise and MACD positive', () => {
    expect(rsi(up)[59]).toBe(100);
    expect(macd(up).macd[59]).toBeGreaterThan(0);
    const b = bollinger(up, 20);
    expect(b.upper[59]).toBeGreaterThan(b.mid[59]);
  });
  it('support and resistance around the last price, and plain readings', () => {
    const rng = makeRng(3);
    const zig = Array.from({ length: 80 }, (_, i) => 100 + 10 * Math.sin(i / 4) + rng());
    const sr = supportResistance(zig);
    expect(sr.support).toBeLessThanOrEqual(zig[79]);
    expect(sr.resistance).toBeGreaterThanOrEqual(zig[79]);
    expect(analyze(up).reading.rsiZone).toBe('overbought');
  });
});

function round(x) { return Math.round(x * 100) / 100; }
