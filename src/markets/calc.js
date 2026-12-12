// Finance calculators, pure and checked against known values (test/markets/calc.test.js).
//   compound({ principal, monthly, ratePct, per: 'month'|'year', months })        compound interest with monthly deposits
//   irRate(days) / iofRate(days)                                                    Brazilian income tax and IOF tables for fixed income
//   fixedIncome({ amount, days, cdi, selic, cdbPct, lciPct, tesouroSpread, tr })   CDB vs Tesouro Selic vs LCI/LCA vs poupanca, after tax
//   position({ qty, buy, now, fees, kind })                                         profit of a stock or crypto position
//   fxCost({ amount, rate, iofPct, spreadPct })                                     buying foreign currency with IOF and bank spread
// Rules are the ones in force in Brazil in 2025 and 2026 and are simplified (no B3 custody fee except Tesouro,
// business days as 252/365 of calendar days). Results are information, not investment advice.

const money = (n) => Math.round(n * 100) / 100;

/**
 * Compound interest with an optional deposit at the end of each month.
 * @param {{ principal?: number, monthly?: number, ratePct: number, per?: 'month'|'year', months: number }} a
 * @returns {{ final: number, invested: number, interest: number, monthlyRatePct: number, rows: Array<{ month: number, invested: number, balance: number }> }}
 */
export function compound(a) {
  const P = Number(a.principal) || 0, M = Number(a.monthly) || 0, n = Math.max(0, Math.round(Number(a.months) || 0));
  const rate = Number(a.ratePct) / 100;
  const i = a.per === 'year' ? (1 + rate) ** (1 / 12) - 1 : rate;
  let bal = P;
  const rows = [];
  for (let m = 1; m <= n; m++) {
    bal = bal * (1 + i) + M;
    if (m % 12 === 0 || m === n) rows.push({ month: m, invested: money(P + M * m), balance: money(bal) });
  }
  const invested = P + M * n;
  return { final: money(bal), invested: money(invested), interest: money(bal - invested), monthlyRatePct: Math.round(i * 1e8) / 1e6, rows };
}

/** Income tax on fixed income gains by holding time (tabela regressiva). */
export function irRate(days) {
  const d = Number(days);
  if (d <= 180) return 0.225;
  if (d <= 360) return 0.2;
  if (d <= 720) return 0.175;
  return 0.15;
}

/** IOF on fixed income gains redeemed before 30 days (96% on day 1 down to 0 on day 30). */
export const IOF_TABLE = Object.freeze([96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50, 46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3, 0]);
export function iofRate(days) {
  const d = Math.floor(Number(days));
  if (d < 1) return 1;
  if (d >= 30) return 0;
  return IOF_TABLE[d - 1] / 100;
}

/** Business days in a span of calendar days (the 252 per year convention). */
export const businessDays = (days) => Math.round((Number(days) * 252) / 365);

/**
 * CDB (a % of CDI), Tesouro Selic, LCI/LCA (tax free, a % of CDI) and poupanca for the same amount and time.
 * @param {{ amount: number, days: number, cdi: number, selic: number, cdbPct?: number, lciPct?: number, tesouroSpread?: number, tr?: number, custodyPct?: number }} a
 *   cdi, selic: % per year; cdbPct: % of CDI (100 = 100% do CDI); tr: monthly TR in %; custodyPct: B3 fee on Tesouro per year (0.2)
 */
export function fixedIncome(a) {
  const amount = Number(a.amount), days = Number(a.days);
  const bd = businessDays(days);
  const cdi = Number(a.cdi) / 100, selic = Number(a.selic) / 100;
  const daily = (yearly) => (1 + yearly) ** (1 / 252) - 1;
  const taxed = (gross, extraCost = 0) => {
    const gain = gross - amount;
    const iof = gain > 0 ? gain * iofRate(days) : 0;
    const ir = gain > 0 ? (gain - iof) * irRate(days) : 0;
    const net = gross - iof - ir - extraCost;
    return { gross: money(gross), iof: money(iof), ir: money(ir), fees: money(extraCost), net: money(net), gain: money(net - amount), yieldPct: Math.round(((net - amount) / amount) * 1e6) / 1e4 };
  };
  const cdbPct = (a.cdbPct ?? 100) / 100;
  const cdb = taxed(amount * (1 + daily(cdi) * cdbPct) ** bd);
  // Tesouro Selic follows the Selic over (Selic minus about 0.10, like CDI) plus a small spread; custody 0.20% a year above R$ 10 000.
  const tsYear = selic - 0.001 + (Number(a.tesouroSpread) || 0) / 100;
  const tsGross = amount * (1 + tsYear) ** (bd / 252);
  const custody = (a.custodyPct ?? 0.2) / 100 * Math.max(0, amount - 10000) * (days / 365);
  const tesouro = taxed(tsGross, custody);
  const lciGross = amount * (1 + daily(cdi) * ((a.lciPct ?? 90) / 100)) ** bd;
  const lci = { gross: money(lciGross), iof: 0, ir: 0, fees: 0, net: money(lciGross), gain: money(lciGross - amount), yieldPct: Math.round(((lciGross - amount) / amount) * 1e6) / 1e4 };
  // Poupanca: 0.5% a month plus TR while the Selic is above 8.5% a year, else 70% of the Selic; pays only on full months.
  const months = Math.floor(days / 30);
  const tr = (Number(a.tr) || 0) / 100;
  const pm = selic > 0.085 ? 0.005 + tr : (1 + selic * 0.7) ** (1 / 12) - 1 + tr;
  const pGross = amount * (1 + pm) ** months;
  const poupanca = { gross: money(pGross), iof: 0, ir: 0, fees: 0, net: money(pGross), gain: money(pGross - amount), yieldPct: Math.round(((pGross - amount) / amount) * 1e6) / 1e4 };
  const list = { cdb, tesouro, lci, poupanca };
  const best = Object.entries(list).sort((x, y) => y[1].net - x[1].net)[0][0];
  return { amount, days, businessDays: bd, irPct: irRate(days) * 100, iofPct: iofRate(days) * 100, ...list, best };
}

/**
 * Profit of a position. Tax hints follow the Brazilian rules for individuals: stocks (swing trade) are exempt when
 * the month's sales are up to R$ 20 000, crypto up to R$ 35 000; otherwise 15% on the gain.
 * @param {{ qty: number, buy: number, now: number, fees?: number, kind?: 'stock'|'crypto'|'fii', monthSales?: number }} a
 */
export function position(a) {
  const qty = Number(a.qty), buy = Number(a.buy), cur = Number(a.now), fees = Number(a.fees) || 0;
  const cost = qty * buy + fees;
  const value = qty * cur;
  const profit = value - cost;
  const kind = a.kind || 'stock';
  const sales = Number(a.monthSales ?? value);
  const exemptUpTo = kind === 'crypto' ? 35000 : kind === 'fii' ? 0 : 20000;
  const taxPct = kind === 'fii' ? 20 : 15;
  const exempt = profit <= 0 || sales <= exemptUpTo;
  return { cost: money(cost), value: money(value), profit: money(profit), profitPct: cost ? Math.round((profit / cost) * 1e6) / 1e4 : 0, taxPct: exempt ? 0 : taxPct, tax: exempt ? 0 : money(profit * taxPct / 100), exemptUpTo };
}

/** IOF on buying foreign currency in Brazil (since May 2025): cards, cash and most transfers 3.5%; investment abroad 1.1%. */
export const FX_IOF = Object.freeze({ card: 3.5, cash: 3.5, transfer: 3.5, invest: 1.1, none: 0 });

/**
 * What buying `amount` of a foreign currency costs in reais.
 * @param {{ amount: number, rate: number, iofPct?: number, kind?: keyof FX_IOF, spreadPct?: number }} a
 */
export function fxCost(a) {
  const amount = Number(a.amount), rate = Number(a.rate);
  const spread = (Number(a.spreadPct) || 0) / 100;
  const iofPct = a.iofPct ?? FX_IOF[a.kind || 'card'] ?? 0;
  const base = amount * rate * (1 + spread);
  const iof = base * (iofPct / 100);
  return { base: money(base), iof: money(iof), iofPct, spreadPct: spread * 100, total: money(base + iof), effectiveRate: Math.round(((base + iof) / amount) * 1e4) / 1e4 };
}
