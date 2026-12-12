// Costs of life in the simulated world: rent, food, bills, subscriptions, inflation and surprise bills for the
// user; jobs, salaries, living costs, debts and luck for the characters (who go broke or get rich).
import { round2, monthOf } from './util.js';
import { err } from './bank.js';

export const BASE_COSTS = { rent: 1850, condo: 420, food: 1150, utilities: 380, transport: 260 };
export const SURPRISES = [
  { id: 'dentist', amount: 380 }, { id: 'phoneScreen', amount: 690 }, { id: 'vet', amount: 320 },
  { id: 'fine', amount: 195.23 }, { id: 'laptop', amount: 1150 }, { id: 'pipe', amount: 540 }, { id: 'carRepair', amount: 1280, needs: 'car' }
];
export const DEFAULT_IPCA_MONTHLY = 0.004;

/** Salary of a character by what the sheet says (F$ per month). */
export function salaryFor(c = {}, rng = Math.random) {
  // people from src/chirp/people carry the fair pay of their occupation, city and seniority
  if (Number(c.salary) > 0) return round2(Number(c.salary) * (0.95 + rng() * 0.1));
  const s = `${c.job || ''} ${c.archetype || ''}`.toLowerCase();
  const base = /financ|trader|bro/.test(s) ? 14000 : /program|dev|engineer|rust/.test(s) ? 12500
    : /design/.test(s) ? 6800 : /chef|cook/.test(s) ? 5200 : /music/.test(s) ? 3900 : /student|estud/.test(s) ? 1621
      : /retired|aposent|old|velho|grump/.test(s) ? 3200 : /fitness|coach/.test(s) ? 4800 : /news|journal|jornal/.test(s) ? 5600
        : /philosoph|filosof/.test(s) ? 4100 : /gamer|stream|meme/.test(s) ? 3300 : /anime/.test(s) ? 3600 : 4200;
  return round2(base * (0.85 + rng() * 0.3));
}

export function createLife(E) {
  const { S, L, now, rng } = E;

  /** Inflation of the month (IPCA from markets when present, else a steady default). */
  const inflate = async () => {
    let rate = DEFAULT_IPCA_MONTHLY;
    try {
      const q = E.markets?.quote ? await E.markets.quote('IPCA') : null;
      if (q && Number.isFinite(q.price)) rate = q.price > 1 ? q.price / 100 / 12 : q.price / 12; // yearly % to monthly
    } catch { /* default */ }
    rate = Math.min(0.03, Math.max(-0.01, rate));
    S.cpi.index = Math.round(S.cpi.index * (1 + rate) * 1e6) / 1e6;
    S.cpi.history.push({ m: monthOf(now()), index: S.cpi.index, rate: round2(rate * 10000) / 10000 });
    if (S.cpi.history.length > 120) S.cpi.history.shift();
    return rate;
  };

  /** The user's monthly bills (adjusted by inflation; rent only when the user lives in no owned home). */
  const billsOf = () => {
    const me = L.wallet('me');
    const ownsHome = me.assets.some((a) => (a.kind === 'house' || a.kind === 'apartment') && a.livesIn);
    const k = S.cpi.index;
    const list = [];
    if (!ownsHome) list.push({ id: 'rent', amount: round2(BASE_COSTS.rent * k) }, { id: 'condo', amount: round2(BASE_COSTS.condo * k) });
    list.push({ id: 'food', amount: round2(BASE_COSTS.food * k) }, { id: 'utilities', amount: round2(BASE_COSTS.utilities * k) });
    const job = E.work?.current?.();
    if (!(job && job.regime === 'clt' && job.vt)) list.push({ id: 'transport', amount: round2(BASE_COSTS.transport * k) });
    for (const s of me.subs.filter((x) => x.on)) list.push({ id: `sub:${s.id}`, amount: round2(s.price * k) });
    return list;
  };

  /** Pays one bill: from the balance, or on the card when chosen, or it becomes a late bill. */
  const payBill = (bill, cat) => {
    const me = L.wallet('me');
    if (S.settings.billsOnCard && !me.card.blocked) {
      try { E.bank.cardBuy('me', bill.amount, cat, { bill: bill.id }); return 'card'; } catch { /* falls through */ }
    }
    if (me.balance >= bill.amount) { L.move('me', -bill.amount, cat, { bill: bill.id }); return 'paid'; }
    // Not enough money: the bill is paid as far as possible and the rest is a late debt with a fee.
    const part = Math.max(0, me.balance);
    if (part > 0) L.move('me', -part, cat, { bill: bill.id, partial: true });
    const rest = round2((bill.amount - part) * 1.02);
    me.debts = round2(me.debts + rest);
    me.lates.push(now());
    E.bank.bump(me, -25, 'billLate', { bill: bill.id });
    L.notify('me', 'favo.n.billLate', { bill: bill.id, amount: rest });
    return 'late';
  };

  /** Month: the user's bills, a possible surprise, and the late bills with interest. */
  const monthUser = () => {
    const me = L.wallet('me');
    if (me.debts > 0) {
      me.debts = round2(me.debts * 1.03);
      if (me.balance > 0) { const pay = Math.min(me.balance, me.debts); me.debts = round2(me.debts - pay); L.move('me', -pay, 'bills', { bill: 'late' }); }
    }
    for (const b of billsOf()) payBill(b, b.id.startsWith('sub:') ? 'subscription' : b.id === 'rent' || b.id === 'condo' ? 'rent' : b.id === 'food' ? 'food' : 'bills');
    if (rng.chance(0.3)) {
      const hasCar = me.assets.some((a) => a.kind === 'car' || a.kind === 'motorcycle');
      const s = rng.pick(SURPRISES.filter((x) => !x.needs || (x.needs === 'car' && hasCar)));
      const amount = round2(s.amount * S.cpi.index);
      L.notify('me', 'favo.n.surprise', { bill: s.id, amount });
      payBill({ id: s.id, amount }, 'surprise');
    }
  };

  /** Pays the late bills now. */
  const payDebts = () => {
    const me = L.wallet('me');
    if (!(me.debts > 0)) throw err('nothing_due');
    if (me.balance < me.debts) throw err('no_funds');
    L.move('me', -me.debts, 'bills', { bill: 'late' });
    me.debts = 0;
    return { ok: true };
  };

  const toggleSub = (id, on) => {
    const s = L.wallet('me').subs.find((x) => x.id === id);
    if (!s) throw err('not_found');
    s.on = !!on;
    return s;
  };

  /** Month for a character: salary, living costs, luck; broke and rich moments become posts. */
  const monthCharacter = (c) => {
    const w = L.wallet(c.id);
    if (!w.salary) w.salary = salaryFor(c, rng);
    const employer = E.company?.employerOf?.(c.id);
    if (!employer) L.move(c.id, w.salary, 'salary', { from: 'job' });
    const living = round2(w.salary * (0.55 + rng() * 0.35) * S.cpi.index);
    L.move(c.id, -living, 'bills');
    if (rng.chance(0.08)) L.move(c.id, round2(w.salary * (0.5 + rng() * 2)), 'service', { luck: true });
    if (rng.chance(0.1)) L.move(c.id, -round2(w.salary * (0.2 + rng())), 'surprise');
    if (w.balance < 0) {
      w.debts = round2(w.debts - w.balance);
      w.balance = 0;
      w.debts = round2(w.debts * 1.08);
      if (!w.broke) { w.broke = true; E.characterMoment?.(c, 'broke', { debts: w.debts }); }
    } else if (w.debts > 0) {
      const pay = Math.min(w.balance * 0.5, w.debts);
      w.debts = round2(w.debts - pay); w.balance = round2(w.balance - pay);
      if (w.debts <= 0) w.broke = false;
    }
    const worth = w.balance + (E.broker?.portfolioValue?.(c.id) || 0);
    if (worth > 250000 && !w.rich) { w.rich = true; E.characterMoment?.(c, 'rich', { worth: round2(worth) }); }
  };

  return { inflate, billsOf, payBill, monthUser, payDebts, toggleSub, monthCharacter };
}
