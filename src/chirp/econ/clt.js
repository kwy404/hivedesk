// Brazilian employment math for the simulated world (fictional money, F$ = R$ values of the real tables).
// It is a game model: simplified, never payroll or tax advice.
//
// Sources of the 2026 values (as published when this was written; check gov.br for changes):
//   INSS employee table 2026: Portaria Interministerial MPS/MF of January 2026 (minimum wage R$ 1.621,00,
//     ceiling R$ 8.475,55; rates 7.5%, 9%, 12%, 14%, progressive by bracket).
//   IRRF monthly table: Lei 15.191/2025 (brackets from May 2025, simplified discount R$ 607,20,
//     dependant R$ 189,59) plus the 2026 reduction of Lei 15.270/2025 (tax zero up to R$ 5.000,00 of
//     taxable income, partial reduction R$ 978,62 minus 0,133145 x income up to R$ 7.350,00).
//   FGTS 8% (Lei 8.036/1990), 40% fine on dismissal without cause; vale-transporte discount up to 6%
//     of the base salary (Lei 7.418/1985); aviso previo 30 days plus 3 per full year, up to 90 (Lei 12.506/2011).
//   Seguro-desemprego: CODEFAT brackets; the 2026 figures here are the 2025 ones updated by an estimated
//     3.9% INPC, marked as estimates.
//   PJ: Simples Nacional Anexo III first bracket 6% (services with Fator R of 28% or more), Anexo V 15.5%
//     otherwise (LC 123/2006), simplified to a flat rate on the invoice.
import { round2, clamp } from './util.js';

export const YEAR = 2026;
export const MIN_WAGE = 1621.0;
export const INSS_BRACKETS = [
  { upTo: 1621.0, rate: 0.075 },
  { upTo: 2902.84, rate: 0.09 },
  { upTo: 4354.27, rate: 0.12 },
  { upTo: 8475.55, rate: 0.14 }
];
export const INSS_CEILING = 8475.55;
export const IRRF_BRACKETS = [
  { upTo: 2428.8, rate: 0, deduct: 0 },
  { upTo: 2826.65, rate: 0.075, deduct: 182.16 },
  { upTo: 3751.05, rate: 0.15, deduct: 394.16 },
  { upTo: 4664.68, rate: 0.225, deduct: 675.49 },
  { upTo: Infinity, rate: 0.275, deduct: 908.73 }
];
export const IRRF_SIMPLIFIED = 607.2;
export const IRRF_DEPENDANT = 189.59;
export const IRRF_REDUCTION = { fullUpTo: 5000, full: 312.89, partialUpTo: 7350, a: 978.62, b: 0.133145 };
export const FGTS_RATE = 0.08;
export const VT_MAX_RATE = 0.06;
/** Seguro-desemprego 2026 (estimated, see header). */
export const SEGURO = { upTo1: 2222.17, rate1: 0.8, upTo2: 3703.99, base2: 1777.74, rate2: 0.5, ceiling: 2518.65, estimated: true };
export const PJ_RATES = { anexoIII: 0.06, anexoV: 0.155 };

export const SOURCES = [
  'INSS 2026: Portaria Interministerial MPS/MF, janeiro de 2026',
  'IRRF: Lei 15.191/2025 e reducao da Lei 15.270/2025 (isencao ate R$ 5.000)',
  'FGTS: Lei 8.036/1990; aviso previo: Lei 12.506/2011; vale-transporte: Lei 7.418/1985',
  'Seguro-desemprego: tabela CODEFAT (valores 2026 estimados)',
  'PJ: Simples Nacional, LC 123/2006 (Anexo III 6%, Anexo V 15,5%, simplificado)'
];

/** Employee INSS, progressive by bracket, capped at the ceiling. */
export function inss(gross) {
  const base = clamp(Number(gross) || 0, 0, INSS_CEILING);
  let prev = 0; let total = 0;
  for (const b of INSS_BRACKETS) {
    if (base <= prev) break;
    total += (Math.min(base, b.upTo) - prev) * b.rate;
    prev = b.upTo;
  }
  return round2(total);
}

/** Tax from the progressive table on a base (before the 2026 reduction). */
export function irrfTable(base) {
  const b = Math.max(0, base);
  const row = IRRF_BRACKETS.find((r) => b <= r.upTo);
  return round2(Math.max(0, b * row.rate - row.deduct));
}

/** The 2026 reduction (Lei 15.270/2025) for a monthly taxable income. */
export function irrfReduction(income, tax) {
  const r = IRRF_REDUCTION;
  if (income <= r.fullUpTo) return Math.min(tax, r.full);
  if (income <= r.partialUpTo) return Math.min(tax, Math.max(0, round2(r.a - r.b * income)));
  return 0;
}

/**
 * Monthly IRRF withheld: legal deductions (INSS + dependants) or the simplified discount, whichever is better,
 * then the table, then the 2026 reduction.
 * @returns {{ base: number, tax: number, table: number, reduction: number, simplified: boolean }}
 */
export function irrf(gross, { inssPaid = inss(gross), dependants = 0, otherDeductions = 0 } = {}) {
  const legal = inssPaid + dependants * IRRF_DEPENDANT + otherDeductions;
  const simplified = IRRF_SIMPLIFIED > legal;
  const base = round2(Math.max(0, gross - (simplified ? IRRF_SIMPLIFIED : legal)));
  const table = irrfTable(base);
  const reduction = round2(irrfReduction(gross, table));
  return { base, tax: round2(table - reduction), table, reduction, simplified };
}

/**
 * A monthly CLT payslip.
 * @param {{ salary: number, dependants?: number, vtCost?: number, vr?: number, vrDiscountRate?: number, overtime?: number, absences?: number }} o
 */
export function payslip({ salary, dependants = 0, vtCost = 0, vr = 0, vrDiscountRate = 0, overtime = 0, absences = 0 }) {
  const gross = round2(salary + overtime - absences);
  const inssPaid = inss(gross);
  const ir = irrf(gross, { inssPaid, dependants });
  const vt = round2(Math.min(vtCost, salary * VT_MAX_RATE));
  const vrDisc = round2(vr * vrDiscountRate);
  const earnings = [{ code: 'salary', amount: round2(salary) }];
  if (overtime) earnings.push({ code: 'overtime', amount: round2(overtime) });
  const deductions = [{ code: 'inss', amount: inssPaid }, { code: 'irrf', amount: ir.tax }];
  if (absences) deductions.push({ code: 'absences', amount: round2(absences) });
  if (vt) deductions.push({ code: 'vt', amount: vt });
  if (vrDisc) deductions.push({ code: 'vr', amount: vrDisc });
  const totalDed = round2(deductions.filter((d) => d.code !== 'absences').reduce((s, d) => s + d.amount, 0));
  const net = round2(gross - totalDed);
  const fgts = round2(gross * FGTS_RATE);
  return { kind: 'clt', gross, earnings, deductions, net, fgts, irrfBase: ir.base, irrfSimplified: ir.simplified, irrfReduction: ir.reduction, benefits: { vt: vtCost, vr }, employerCost: employerCost(gross) };
}

/** Monthly cost of a CLT employee for the company (Simples Nacional: no 20% employer INSS). */
export function employerCost(salary, { simples = true } = {}) {
  const provisions = salary / 12 + (salary + salary / 3) / 12; // 13o and ferias + 1/3, each with FGTS
  const patronal = simples ? 0 : salary * 0.2;
  return round2((salary + provisions) * (1 + FGTS_RATE) + patronal);
}

/** 13o salary: first installment (no deductions) and second (INSS and IRRF on the whole 13o, taxed apart). */
export function decimoTerceiro(salary, months = 12, { dependants = 0 } = {}) {
  const gross = round2(salary * clamp(months, 0, 12) / 12);
  const first = round2(gross / 2);
  const inssPaid = inss(gross);
  const ir = irrf(gross, { inssPaid, dependants });
  const second = round2(gross - first - inssPaid - ir.tax);
  return { gross, first, second, inss: inssPaid, irrf: ir.tax, fgts: round2(gross * FGTS_RATE), net: round2(first + second) };
}

/** Ferias: salary for the days plus one third, with INSS and IRRF. */
export function ferias(salary, days = 30, { dependants = 0, sellDays = 0 } = {}) {
  const base = round2(salary * days / 30);
  const third = round2(base / 3);
  const abono = round2(salary * sellDays / 30 * (4 / 3)); // abono pecuniario: no INSS/IR
  const gross = round2(base + third);
  const inssPaid = inss(gross);
  const ir = irrf(gross, { inssPaid, dependants });
  return { base, third, abono, gross, inss: inssPaid, irrf: ir.tax, net: round2(gross - inssPaid - ir.tax + abono), fgts: round2(gross * FGTS_RATE) };
}

/** Days of aviso previo for whole years worked. */
export const avisoDays = (years) => Math.min(90, 30 + 3 * Math.max(0, Math.floor(years)));

/**
 * Rescisao (termination) for 'sem_justa_causa' (dismissed without cause), 'pedido' (resignation),
 * 'justa_causa' (with cause) or 'acordo' (mutual agreement, art. 484-A).
 * @param {{ salary: number, monthsWorked: number, daysInMonth?: number, fgtsBalance?: number, feriasVencidas?: number, avisoWorked?: boolean, kind: string }} o
 */
export function rescisao({ salary, monthsWorked, daysInMonth = 0, fgtsBalance, feriasVencidas = 0, avisoWorked = false, kind = 'sem_justa_causa' }) {
  const years = Math.floor(monthsWorked / 12);
  const fgtsBal = fgtsBalance == null ? round2(salary * FGTS_RATE * monthsWorked) : fgtsBalance;
  const items = [];
  const add = (code, amount, taxed = false) => { if (amount) items.push({ code, amount: round2(amount), taxed }); };
  add('saldo', salary * daysInMonth / 30, true);
  let avisoD = 0;
  if ((kind === 'sem_justa_causa' || kind === 'acordo') && !avisoWorked) {
    avisoD = avisoDays(years);
    add('aviso', salary * avisoD / 30 * (kind === 'acordo' ? 0.5 : 1));
  }
  // Months of the current year for the 13o and of the current period for ferias (projected by the aviso).
  const proj = kind === 'justa_causa' ? 0 : Math.floor(avisoD / 30);
  const months13 = kind === 'justa_causa' ? 0 : Math.min(12, (monthsWorked % 12) + proj);
  const monthsFerias = kind === 'justa_causa' ? 0 : Math.min(12, (monthsWorked % 12) + proj);
  add('decimo', salary * months13 / 12, true);
  add('feriasVencidas', feriasVencidas * salary * (4 / 3));
  add('feriasProp', salary * monthsFerias / 12 * (4 / 3));
  const taxed = round2(items.filter((x) => x.taxed).reduce((s, x) => s + x.amount, 0));
  const inssPaid = inss(taxed);
  const ir = irrf(taxed, { inssPaid });
  const gross = round2(items.reduce((s, x) => s + x.amount, 0));
  const fineRate = kind === 'sem_justa_causa' ? 0.4 : kind === 'acordo' ? 0.2 : 0;
  const fgtsFine = round2(fgtsBal * fineRate);
  const fgtsWithdraw = kind === 'sem_justa_causa' ? fgtsBal : kind === 'acordo' ? round2(fgtsBal * 0.8) : 0;
  const seguro = kind === 'sem_justa_causa' ? seguroDesemprego(salary, monthsWorked) : { parcels: 0, value: 0, total: 0 };
  return { kind, items, gross, inss: inssPaid, irrf: ir.tax, net: round2(gross - inssPaid - ir.tax), avisoDays: avisoD, fgtsBalance: fgtsBal, fgtsFine, fgtsWithdraw, seguro };
}

/** Seguro-desemprego (first request): value of each parcel from the average salary, parcels by months worked. */
export function seguroDesemprego(avgSalary, monthsWorked) {
  const s = SEGURO;
  let value;
  if (avgSalary <= s.upTo1) value = avgSalary * s.rate1;
  else if (avgSalary <= s.upTo2) value = s.base2 + (avgSalary - s.upTo1) * s.rate2;
  else value = s.ceiling;
  value = round2(clamp(value, MIN_WAGE, s.ceiling));
  const parcels = monthsWorked >= 24 ? 5 : monthsWorked >= 12 ? 4 : 0;
  return { parcels, value: parcels ? value : 0, total: round2(parcels * value), estimated: s.estimated };
}

/**
 * A PJ (contractor) invoice: Simples Nacional on the invoice, simplified.
 * @param {number} amount invoice value
 * @param {{ fatorR?: boolean }} [o] Fator R of 28% or more puts the service in Anexo III
 */
export function pjInvoice(amount, { fatorR = true } = {}) {
  const rate = fatorR ? PJ_RATES.anexoIII : PJ_RATES.anexoV;
  const das = round2(amount * rate);
  return { kind: 'pj', gross: round2(amount), das, rate, net: round2(amount - das), anexo: fatorR ? 'III' : 'V' };
}
