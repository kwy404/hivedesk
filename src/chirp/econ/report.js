// Net worth with every asset, the daily net worth history, the monthly report (income and spending by
// category), the economy dashboard and achievements. Fictional money only.
import { round2, monthOf, dayOf } from './util.js';

export const ACHIEVEMENTS = ['first_pix', 'first_salary', 'first_client', 'first_trade', 'first_job', 'first_company', 'first_home', 'first_car', 'ipo', 'exit', 'tier_ouro', 'tier_black', 'score_800', 'loan_paid', 'debt_free', 'scam_dodged', 'scammed', 'bankrupt', 'worth_100k', 'worth_1m', 'saver', 'token_survivor'];
const INCOME = new Set(['salary', 'service', 'rent_income', 'invoice_pj', 'dividend', 'pix_in', 'thirteenth', 'vacation', 'unemployment', 'asset_sale', 'invest_sell', 'cashback', 'refund', 'severance', 'fgts', 'loan_in', 'savings_out', 'capital_in']);

export function createReport(E) {
  const { S, L, now } = E;

  /** Net worth of a wallet, with its parts. */
  const netWorth = (id = 'me') => {
    const w = S.wallets[id];
    if (!w) return { total: 0, parts: {} };
    const assets = w.assets || [];
    const parts = {
      cash: round2(w.balance),
      savings: E.bank.savingsBalance(w),
      investments: E.broker.portfolioValue(id),
      property: round2(assets.filter((a) => ['house', 'apartment', 'land'].includes(a.kind)).reduce((s, a) => s + a.value, 0)),
      vehicles: round2(assets.filter((a) => ['car', 'motorcycle'].includes(a.kind)).reduce((s, a) => s + a.value, 0)),
      goods: round2(assets.filter((a) => ['electronics', 'art'].includes(a.kind)).reduce((s, a) => s + a.value, 0)),
      companies: id === 'me' ? E.company.myEquity() : 0,
      fgts: round2(w.fgts || 0),
      card: -E.bank.cardDebt(w),
      loans: -E.bank.loanDebt(w),
      bills: -round2(w.debts || 0)
    };
    const total = round2(Object.values(parts).reduce((s, x) => s + x, 0));
    return { total, parts };
  };

  /** Daily snapshot for the net worth chart. */
  const snapshot = () => {
    const w = L.wallet('me');
    const nw = netWorth('me');
    const d = dayOf(now());
    const last = w.netWorth[w.netWorth.length - 1];
    if (last && last.d === d) { last.total = nw.total; last.parts = nw.parts; } else w.netWorth.push({ d, t: now(), total: nw.total, parts: nw.parts });
    if (w.netWorth.length > 730) w.netWorth.splice(0, w.netWorth.length - 730);
    if (nw.total >= 100000) E.achieve('worth_100k');
    if (nw.total >= 1000000) E.achieve('worth_1m');
    if (w.score >= 800) E.achieve('score_800');
    if (E.bank.savingsBalance(w) >= 10000) E.achieve('saver');
    return nw;
  };

  /** Income and spending by category for a month of the user's statement. */
  const summarize = (month) => {
    const list = (S.statements.me || []).filter((e) => monthOf(e.at) === month);
    const income = {}; const spending = {};
    for (const e of list) {
      if (e.amount >= 0) { if (INCOME.has(e.cat)) income[e.cat] = round2((income[e.cat] || 0) + e.amount); } else spending[e.cat] = round2((spending[e.cat] || 0) - e.amount);
    }
    const tIn = round2(Object.entries(income).filter(([k]) => !['loan_in', 'savings_out', 'invest_sell'].includes(k)).reduce((s, [, v]) => s + v, 0));
    const tOut = round2(Object.entries(spending).filter(([k]) => !['savings_in', 'invest_buy'].includes(k)).reduce((s, [, v]) => s + v, 0));
    return { month, income, spending, totalIn: tIn, totalOut: tOut, saved: round2(tIn - tOut), rate: tIn ? round2((tIn - tOut) / tIn * 100) : 0, entries: list.length };
  };

  /** Closes a month: the report with net worth change and highlights. */
  const closeMonth = (month) => {
    const s = summarize(month);
    const hist = L.wallet('me').netWorth;
    const inMonth = hist.filter((x) => monthOf(x.t) === month);
    const start = inMonth[0]?.total ?? 0;
    const end = netWorth('me').total;
    const w = L.wallet('me');
    const top = Object.entries(s.spending).filter(([k]) => !['savings_in', 'invest_buy'].includes(k)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => ({ cat: k, amount: v }));
    const r = { ...s, worthStart: start, worthEnd: end, worthChange: round2(end - start), score: w.score, tier: w.tier, top, cpi: S.cpi.history[S.cpi.history.length - 1]?.rate ?? 0 };
    S.reports[month] = r;
    const keys = Object.keys(S.reports).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 36))) delete S.reports[k];
    L.notify('me', 'favo.n.report', { month, saved: r.saved });
    return r;
  };

  /** The economy dashboard: everything the home screen shows. */
  const dashboard = () => {
    const w = L.wallet('me');
    const m = monthOf(now());
    return {
      worth: netWorth('me'), history: w.netWorth.map((x) => ({ t: x.t, total: x.total, parts: x.parts })),
      month: summarize(m), reports: Object.values(S.reports).sort((a, b) => (a.month < b.month ? 1 : -1)),
      achievements: ACHIEVEMENTS.map((id) => ({ id, at: S.achievements.find((a) => a.id === id)?.at || null })),
      cpi: S.cpi, bills: E.life.billsOf(), debts: w.debts
    };
  };

  return { netWorth, snapshot, summarize, closeMonth, dashboard };
}
