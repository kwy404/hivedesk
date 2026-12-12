// Finance, accounting and economics calculators of the knowledge kits: compound interest with deposits,
// loans in the Price (fixed payment) and SAC (constant amortization) systems, net present value with the
// internal rate of return and payback, break even point, and margin against markup. Isomorphic.

const money = (v) => Math.round(v * 100) / 100;

/** Numbers of a cash flow text ("-1000; 300; 400" or one per line); decimal commas when no dots appear. */
export function flows(input) {
  if (Array.isArray(input)) return input.map(Number).filter(Number.isFinite);
  const s = String(input ?? '');
  const comma = !/\d\.\d/.test(s) && /\d,\d/.test(s);
  const parts = comma ? s.replace(/(\d),(\d)/g, '$1.$2').split(/[;\s\n\t]+/) : s.split(/[,;\s\n\t]+/);
  return parts.filter(Boolean).map(Number).filter(Number.isFinite);
}

export const compound = {
  id: 'compound',
  group: 'finance',
  fields: [
    { id: 'principal', unit: '$', min: 0, max: 1e15 },
    { id: 'rate', unit: '% / period', min: -99, max: 1000 },
    { id: 'periods', unit: 'n', min: 0, max: 10000 },
    { id: 'deposit', unit: '$ / period', min: 0, max: 1e15, optional: true }
  ],
  run({ principal, rate, periods, deposit = 0 }) {
    const i = rate / 100;
    const g = (1 + i) ** periods;
    const fv = principal * g + (i === 0 ? deposit * periods : deposit * ((g - 1) / i));
    const invested = principal + deposit * periods;
    return { values: [{ id: 'future', value: money(fv), unit: '$' }, { id: 'invested', value: money(invested), unit: '$' }, { id: 'interest', value: money(fv - invested), unit: '$' }] };
  }
};

/**
 * The schedule of a loan.
 * @param {{ principal: number, rate: number, periods: number, system?: 'price'|'sac' }} o  rate in % per period
 * @returns {Array<{ n: number, payment: number, interest: number, amortization: number, balance: number }>}
 */
export function schedule({ principal, rate, periods, system = 'price' }) {
  const i = rate / 100;
  const n = Math.round(periods);
  const rows = [];
  let bal = principal;
  const pmt = i === 0 ? principal / n : (principal * i) / (1 - (1 + i) ** -n);
  for (let k = 1; k <= n; k++) {
    const interest = bal * i;
    const amort = system === 'sac' ? principal / n : pmt - interest;
    const payment = system === 'sac' ? amort + interest : pmt;
    bal = Math.max(0, bal - amort);
    rows.push({ n: k, payment, interest, amortization: amort, balance: bal });
  }
  return rows;
}

export const loan = {
  id: 'loan',
  group: 'finance',
  fields: [
    { id: 'principal', unit: '$', min: 0.01, max: 1e15 },
    { id: 'rate', unit: '% / period', min: 0, max: 1000 },
    { id: 'periods', unit: 'n', min: 1, max: 1200 },
    { id: 'system', type: 'select', options: ['price', 'sac'] }
  ],
  run(o) {
    const rows = schedule(o);
    const total = rows.reduce((s, x) => s + x.payment, 0);
    return {
      values: [{ id: 'first', value: money(rows[0].payment), unit: '$' }, { id: 'last', value: money(rows.at(-1).payment), unit: '$' }, { id: 'total', value: money(total), unit: '$' }, { id: 'interest', value: money(total - o.principal), unit: '$' }]
    };
  }
};

/** Net present value of flows where flows[0] happens now. rate in % per period. */
export function npvOf(rate, cf) {
  const i = rate / 100;
  return cf.reduce((s, c, t) => s + c / (1 + i) ** t, 0);
}

/** Internal rate of return in % (bisection over -99%..1000%), or null when the flows never change sign. */
export function irrOf(cf) {
  if (!(cf.some((x) => x < 0) && cf.some((x) => x > 0))) return null;
  let lo = -99;
  let hi = 1000;
  let flo = npvOf(lo, cf);
  if (flo * npvOf(hi, cf) > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const f = npvOf(mid, cf);
    if (Math.abs(f) < 1e-9) return mid;
    if (f * flo < 0) hi = mid; else { lo = mid; flo = f; }
  }
  return (lo + hi) / 2;
}

/** Simple payback in periods (with the fraction of the period), or null when it never pays back. */
export function paybackOf(cf) {
  let acc = 0;
  for (let t = 0; t < cf.length; t++) {
    const before = acc;
    acc += cf[t];
    if (t > 0 && before < 0 && acc >= 0) return t - 1 + -before / cf[t];
  }
  return cf[0] >= 0 ? 0 : null;
}

export const npv = {
  id: 'npv',
  group: 'finance',
  fields: [
    { id: 'rate', unit: '% / period', min: -99, max: 1000 },
    { id: 'flows', type: 'text' }
  ],
  run({ rate, flows: text }) {
    const cf = flows(text);
    if (cf.length < 2) throw Object.assign(new Error('give the cash flows, the first one now'), { code: 'bad_input', field: 'flows' });
    const irr = irrOf(cf);
    const pb = paybackOf(cf);
    const values = [{ id: 'npv', value: money(npvOf(rate, cf)), unit: '$' }];
    if (irr != null) values.push({ id: 'irr', value: Math.round(irr * 100) / 100, unit: '%' });
    if (pb != null) values.push({ id: 'payback', value: Math.round(pb * 100) / 100, unit: 'n' });
    return { values, category: npvOf(rate, cf) >= 0 ? 'viable' : 'not_viable' };
  }
};

export const breakeven = {
  id: 'breakeven',
  group: 'finance',
  fields: [
    { id: 'fixed', unit: '$', min: 0, max: 1e15 },
    { id: 'price', unit: '$ / unit', min: 0.0001, max: 1e12 },
    { id: 'variable', unit: '$ / unit', min: 0, max: 1e12 }
  ],
  run({ fixed, price, variable }) {
    const cm = price - variable;
    if (cm <= 0) throw Object.assign(new Error('the price must be above the variable cost'), { code: 'bad_input', field: 'price', reason: 'price_below_cost' });
    const q = fixed / cm;
    return { values: [{ id: 'units', value: Math.round(q * 100) / 100, unit: 'u' }, { id: 'revenue', value: money(q * price), unit: '$' }, { id: 'margin', value: Math.round((cm / price) * 10000) / 100, unit: '%' }] };
  }
};

export const margin = {
  id: 'margin',
  group: 'finance',
  fields: [
    { id: 'cost', unit: '$', min: 0.0001, max: 1e15 },
    { id: 'price', unit: '$', min: 0.0001, max: 1e15 }
  ],
  run({ cost, price }) {
    const profit = price - cost;
    return { values: [{ id: 'profit', value: money(profit), unit: '$' }, { id: 'margin', value: Math.round((profit / price) * 10000) / 100, unit: '%' }, { id: 'markup', value: Math.round((profit / cost) * 10000) / 100, unit: '%' }] };
  }
};

export const FINANCE = [compound, loan, npv, breakeven, margin];
