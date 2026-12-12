// Simplified Brazilian income tax on investments for the simulated brokerage (game rules, not tax advice).
// Rules modeled (individuals, values in F$ like R$):
//   stocks (B3): swing trade 15% on the month's net gain, exempt when the month's stock sales are up to 20.000;
//                day trade 20%, never exempt.
//   FIIs: 20% on gains, no exemption; their monthly income is exempt for individuals.
//   BR ETFs: 15%, no exemption. Foreign stocks and currencies: 15% (simplified; the real rule for foreign assets
//                is yearly under Lei 14.754/2023).
//   crypto: 15% on gains when the month's crypto sales go above 35.000.
//   Tesouro and savings: regressive table on the yield (22.5% up to 180 days, 20% to 360, 17.5% to 720, then 15%).
//   in-world assets: treated like stocks.
//   Dividends: exempt; since 2026 (Lei 15.270/2025) 10% is withheld on dividends above 50.000 a month from
//   one company. Losses of a month offset future gains of the same kind.
import { round2 } from './util.js';

export const NOTE = 'Regras simplificadas do IR sobre investimentos (jogo, nao e orientacao fiscal): acoes 15% com isencao para vendas ate F$ 20.000 no mes, day trade 20%, FIIs 20%, cripto 15% acima de F$ 35.000 de vendas no mes, renda fixa pela tabela regressiva, dividendos isentos (10% retido acima de F$ 50.000 por mes de uma empresa).';

export const RULES = {
  stock: { rate: 0.15, exemptSales: 20000 },
  world: { rate: 0.15, exemptSales: 20000 },
  fii: { rate: 0.2, exemptSales: 0 },
  etf: { rate: 0.15, exemptSales: 0 },
  us: { rate: 0.15, exemptSales: 0 },
  fx: { rate: 0.15, exemptSales: 0 },
  crypto: { rate: 0.15, exemptSales: 35000 },
  index: { rate: 0.15, exemptSales: 0 }
};
export const DAYTRADE_RATE = 0.2;
export const DIVIDEND_LIMIT = 50000;
export const DIVIDEND_WITHHOLD = 0.1;

/** Regressive IR rate for fixed income by days held. */
export const regressiveRate = (days) => (days <= 180 ? 0.225 : days <= 360 ? 0.2 : days <= 720 ? 0.175 : 0.15);

/** Tax group of an asset class for loss offsetting. */
const groupOf = (cls) => (RULES[cls] ? cls : 'stock');

/**
 * Closes a month of trades.
 * @param {Array<{ cls: string, sale: number, gain: number, daytrade?: boolean }>} sales the month's sales
 * @param {Record<string, number>} carried losses carried from earlier months (positive numbers), by group and 'daytrade'
 * @returns {{ due: number, lines: Array<object>, carried: Record<string, number> }}
 */
export function monthTax(sales, carried = {}) {
  const left = { ...carried };
  const byGroup = new Map();
  let dtGain = 0;
  for (const s of sales) {
    if (s.daytrade) { dtGain += s.gain; continue; }
    const g = groupOf(s.cls);
    const x = byGroup.get(g) || { sales: 0, gain: 0 };
    x.sales += s.sale; x.gain += s.gain;
    byGroup.set(g, x);
  }
  const lines = [];
  let due = 0;
  for (const [g, x] of byGroup) {
    const rule = RULES[g];
    const exempt = rule.exemptSales > 0 && x.sales <= rule.exemptSales;
    let gain = x.gain;
    if (exempt && gain > 0) { lines.push({ group: g, sales: round2(x.sales), gain: round2(gain), exempt: true, tax: 0 }); continue; }
    if (gain < 0) { left[g] = round2((left[g] || 0) - gain); lines.push({ group: g, sales: round2(x.sales), gain: round2(gain), tax: 0, lossCarried: left[g] }); continue; }
    const offset = Math.min(gain, left[g] || 0);
    left[g] = round2((left[g] || 0) - offset);
    gain -= offset;
    const tax = round2(gain * rule.rate);
    due += tax;
    lines.push({ group: g, sales: round2(x.sales), gain: round2(x.gain), offset: round2(offset), rate: rule.rate, tax });
  }
  if (dtGain) {
    if (dtGain < 0) left.daytrade = round2((left.daytrade || 0) - dtGain);
    else {
      const offset = Math.min(dtGain, left.daytrade || 0);
      left.daytrade = round2((left.daytrade || 0) - offset);
      const tax = round2((dtGain - offset) * DAYTRADE_RATE);
      due += tax;
      lines.push({ group: 'daytrade', gain: round2(dtGain), offset: round2(offset), rate: DAYTRADE_RATE, tax });
    }
  }
  return { due: round2(due), lines, carried: left };
}

/** Withholding on a dividend payment given what the same company already paid this month. */
export function dividendWithholding(amount, paidThisMonth = 0) {
  const total = paidThisMonth + amount;
  if (total <= DIVIDEND_LIMIT) return 0;
  // 10% on the whole month's amount once it passes the limit (what was paid untaxed earlier is caught up now).
  return round2((paidThisMonth > DIVIDEND_LIMIT ? amount : total) * DIVIDEND_WITHHOLD);
}
