// Favo, the simulated digital bank of the Chirp world (fictional money F$, never a real bank).
// Card with limit and monthly invoice, late fees and interest, Pix-like instant transfers, a savings box with
// yield, personal loans on a Price table, a credit score that moves with behavior, limit offers, asking for a
// raise, tiers (Favo, Favo Ouro, Favo Black) with perks, blocked card and collections.
import { round2, clamp, DAY, priceTable, dailyFromYearly, newId, monthOf } from './util.js';
import { monthlyIncome } from './state.js';
import { regressiveRate } from './taxes.js';

export const CARD = { minRate: 0.15, lateFee: 0.02, moraMonthly: 0.01, rotativoMonthly: 0.129, blockAfterDays: 30, collectionsAfterDays: 60, closeDay: 1, dueDay: 10 };
export const TIERS = {
  favo: { cashback: 0, brokerFee: 2.9, loanDiscount: 0, cryptoSpread: 0.005, events: false },
  ouro: { cashback: 0.005, brokerFee: 1.5, loanDiscount: 0.1, cryptoSpread: 0.004, events: false },
  black: { cashback: 0.015, brokerFee: 0, loanDiscount: 0.25, cryptoSpread: 0.003, events: true }
};
export const SCORE_MIN = 0;
export const SCORE_MAX = 1000;
export const DEFAULT_CDI = 0.149; // yearly, used offline (frozen, shown with a note)

/** Monthly loan rate for a score (before the tier discount). */
export function loanRate(score) {
  if (score >= 900) return 0.0149;
  if (score >= 800) return 0.0199;
  if (score >= 700) return 0.0279;
  if (score >= 600) return 0.039;
  if (score >= 500) return 0.049;
  return 0.069;
}
/** Card limit multiple of monthly income for a score. */
export const limitMultiple = (score) => (score < 400 ? 0.3 : score < 600 ? 0.8 : score < 750 ? 1.5 : score < 850 ? 2.5 : 4);

export function createBank(E) {
  const { S, L, now } = E;
  const me = () => L.wallet('me');

  /* ---------- score ---------- */
  const bump = (w, delta, reason, params = {}) => {
    const before = w.score;
    w.score = clamp(Math.round(w.score + delta), SCORE_MIN, SCORE_MAX);
    w.scoreLog.push({ at: now(), delta: w.score - before, reason, params });
    if (w.scoreLog.length > 120) w.scoreLog.splice(0, w.scoreLog.length - 120);
    return w.score - before;
  };

  /** The factors of a score with their current state, for the score screen. */
  const factors = (w = me()) => {
    const at = now();
    const inc = monthlyIncome(w, at);
    const lim = w.card.limit || 1;
    const used = cardDebt(w);
    const debt = loanDebt(w);
    const recentLates = w.lates.filter((x) => x > at - 90 * DAY).length;
    const save = savingsBalance(w) + (E.broker?.portfolioValue?.(w.id) || 0);
    const ageMonths = Math.floor((at - w.openedAt) / (30 * DAY));
    const onTime = w.scoreLog.filter((x) => x.reason === 'invoicePaid' || x.reason === 'installmentPaid').length;
    return [
      { id: 'payments', state: recentLates ? 'bad' : onTime ? 'good' : 'neutral', value: recentLates, onTime },
      { id: 'usage', state: used / lim > 0.8 ? 'bad' : used / lim >= 0.05 ? 'good' : 'neutral', value: round2(used / lim * 100) },
      { id: 'income', state: inc >= 1500 ? 'good' : inc > 0 ? 'neutral' : 'bad', value: inc },
      { id: 'reserves', state: save >= inc ? 'good' : save > 0 ? 'neutral' : 'bad', value: round2(save) },
      { id: 'debt', state: inc && debt / (inc * 12) > 0.5 ? 'bad' : debt ? 'neutral' : 'good', value: round2(debt) },
      { id: 'age', state: ageMonths >= 12 ? 'good' : 'neutral', value: ageMonths },
      { id: 'collections', state: w.card.collections ? 'bad' : 'good', value: w.card.collections ? 1 : 0 }
    ];
  };

  /* ---------- card ---------- */
  const cardDebt = (w) => round2(w.card.open.reduce((s, x) => s + x.amount, 0) + w.card.invoices.filter((i) => i.status !== 'paid').reduce((s, i) => s + i.due - i.paid, 0));
  const available = (w = me()) => round2(Math.max(0, w.card.limit - cardDebt(w)));

  /** A purchase on the card; refuses when blocked or over the limit. */
  const cardBuy = (id, amount, cat, data = {}) => {
    const w = L.wallet(id);
    if (w.card.blocked) throw err('card_blocked');
    if (amount > available(w)) throw err('card_limit');
    const p = { id: newId('c'), at: now(), amount: round2(amount), cat, ...data };
    w.card.open.push(p);
    const cb = round2(amount * TIERS[w.tier].cashback);
    if (cb > 0) L.move(id, cb, 'cashback', { ref: p.id });
    E.emit('chirp.money', { who: id, card: p });
    return p;
  };

  /** Closes the invoice of the month (open purchases plus the rotating balance with its interest). */
  const closeInvoice = (w) => {
    const purchases = w.card.open.splice(0);
    const carried = w.card.invoices.filter((i) => i.status === 'rolled');
    let rot = 0;
    for (const i of carried) { rot += i.due - i.paid; i.status = 'paid'; i.rolledInto = true; }
    const interest = round2(rot * CARD.rotativoMonthly);
    const total = round2(purchases.reduce((s, x) => s + x.amount, 0) + rot + interest);
    if (total <= 0) return null;
    const at = now();
    const d = new Date(at);
    const dueAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), CARD.dueDay);
    const inv = { id: newId('i'), month: monthOf(at), closedAt: at, dueAt: dueAt > at ? dueAt : at + 9 * DAY, due: total, min: round2(Math.max(Math.min(total, 50), total * CARD.minRate)), paid: 0, status: 'open', purchases: purchases.length, rotativo: round2(rot), interest, fees: 0 };
    w.card.invoices.push(inv);
    if (w.card.invoices.length > 36) w.card.invoices.splice(0, w.card.invoices.length - 36);
    if (w.id === 'me') L.notify('me', 'favo.n.invoiceClosed', { amount: total, due: inv.dueAt });
    return inv;
  };

  /** Pays toward the open invoices (oldest first) from the balance. */
  const payInvoice = (amount) => {
    const w = me();
    amount = round2(Math.min(amount, w.balance, cardDebtClosed(w)));
    if (amount <= 0) throw err(w.balance <= 0 ? 'no_funds' : 'nothing_due');
    let left = amount;
    for (const inv of w.card.invoices.filter((i) => i.status === 'open' || i.status === 'late')) {
      const pay = Math.min(left, round2(inv.due - inv.paid));
      inv.paid = round2(inv.paid + pay); left = round2(left - pay);
      if (inv.paid >= inv.due) {
        const onTime = now() <= inv.dueAt + DAY;
        inv.status = 'paid'; inv.paidAt = now();
        if (onTime && !inv.lateMarked) { bump(w, 12, 'invoicePaid'); w.lastOnTime = now(); }
      }
      if (left <= 0) break;
    }
    L.move('me', -amount, 'card_payment');
    if (!w.card.invoices.some((i) => i.status === 'late')) {
      if (w.card.blocked) { w.card.blocked = false; L.notify('me', 'favo.n.unblocked'); }
      if (w.card.collections) { w.card.collections = false; bump(w, 20, 'collectionsSettled'); }
    }
    return { paid: amount, left: cardDebtClosed(w) };
  };
  const cardDebtClosed = (w) => round2(w.card.invoices.filter((i) => i.status === 'open' || i.status === 'late').reduce((s, i) => s + i.due - i.paid, 0));

  /** Due date handling, run daily. */
  const checkDue = (w) => {
    const at = now();
    for (const inv of w.card.invoices) {
      if (inv.status === 'open' && at > inv.dueAt + DAY) {
        if (inv.paid >= inv.min) {
          // Minimum paid: the rest rolls into the next invoice with rotating interest.
          inv.status = 'rolled';
          bump(w, -6, 'minimumOnly');
          if (w.id === 'me') L.notify('me', 'favo.n.rotativo', { amount: round2(inv.due - inv.paid) });
        } else {
          inv.status = 'late'; inv.lateMarked = true; inv.lateSince = inv.dueAt;
          const fee = round2((inv.due - inv.paid) * CARD.lateFee);
          inv.due = round2(inv.due + fee); inv.fees = round2(inv.fees + fee);
          w.lates.push(at);
          bump(w, -45, 'invoiceLate');
          if (w.id === 'me') L.notify('me', 'favo.n.late', { amount: round2(inv.due - inv.paid), fee });
        }
      }
      if (inv.status === 'late') {
        const days = Math.floor((at - inv.lateSince) / DAY);
        // Mora 1% a month plus rotating interest, charged daily.
        const daily = (CARD.moraMonthly + CARD.rotativoMonthly) / 30;
        const add = round2((inv.due - inv.paid) * daily);
        inv.due = round2(inv.due + add); inv.fees = round2(inv.fees + add);
        if (days >= CARD.blockAfterDays && !w.card.blocked) {
          w.card.blocked = true;
          bump(w, -60, 'cardBlocked');
          if (w.id === 'me') L.notify('me', 'favo.n.blocked');
        }
        if (days >= CARD.collectionsAfterDays && !w.card.collections) {
          w.card.collections = true;
          bump(w, -100, 'collections');
          if (w.id === 'me') {
            L.notify('me', 'favo.n.collections', { amount: round2(inv.due - inv.paid) });
            E.gossip?.('collections', { amount: round2(inv.due - inv.paid) });
          }
        }
      }
    }
  };

  /** Target limit from behavior: income, score, reserves; zero while in collections. */
  const targetLimit = (w = me()) => {
    if (w.card.collections) return 0;
    const inc = monthlyIncome(w, now());
    const reserves = savingsBalance(w);
    const t = inc * limitMultiple(w.score) + reserves * 0.2;
    return Math.max(300, Math.round(t / 50) * 50);
  };

  /** Monthly review: limit offers or cuts, usage and reserves points, tier changes. */
  const monthlyReview = (w = me()) => {
    const at = now();
    const lim = w.card.limit;
    const used = w.card.invoices.slice(-1)[0];
    const recentLate = w.lates.some((x) => x > at - 90 * DAY);
    if (used && used.due > 0 && used.due / Math.max(1, lim) <= 0.5) bump(w, 4, 'goodUsage');
    if (used && used.due / Math.max(1, lim) > 0.8) bump(w, -8, 'highUsage');
    if (savingsBalance(w) > 0) bump(w, 3, 'reserves');
    const inc = monthlyIncome(w, at);
    if (inc > 0) bump(w, 3, 'income');
    if (inc && loanDebt(w) / (inc * 12) > 0.5) bump(w, -10, 'debtRatio');
    const target = targetLimit(w);
    if (!recentLate && target >= lim * 1.15 && w.id === 'me') {
      w.card.limit = target;
      L.notify('me', 'favo.n.limitUp', { amount: target });
    } else if (w.score < 400 && lim > target) {
      w.card.limit = target;
      if (w.id === 'me') L.notify('me', 'favo.n.limitDown', { amount: target });
    }
    updateTier(w);
  };

  /** Asks for a higher limit: approved, partly approved or denied with a reason. */
  const askRaise = (amount) => {
    const w = me();
    const at = now();
    amount = round2(Number(amount) || 0);
    const deny = (reason) => ({ approved: false, reason, limit: w.card.limit });
    if (amount <= w.card.limit) return deny('not_higher');
    if (w.card.blocked || w.card.collections) return deny('blocked');
    if (at - w.card.lastAsk < 30 * DAY) return deny('cooldown');
    w.card.lastAsk = at;
    if (w.lates.some((x) => x > at - 90 * DAY)) return deny('late');
    if (w.score < 450) return deny('score');
    const target = targetLimit(w);
    if (target <= w.card.limit) return deny('income');
    const granted = Math.min(amount, target);
    w.card.limit = granted;
    L.notify('me', 'favo.n.limitUp', { amount: granted });
    return { approved: true, partial: granted < amount, limit: granted, reason: granted < amount ? 'partial' : 'ok' };
  };

  /* ---------- tiers ---------- */
  const tierFor = (w) => {
    const inc = monthlyIncome(w, now());
    const worth = E.report?.netWorth?.(w.id)?.total || 0;
    const invested = E.broker?.portfolioValue?.(w.id) || 0;
    if (w.score >= 850 && (worth >= 150000 || inc >= 15000)) return 'black';
    if (w.score >= 700 && (inc >= 5000 || invested >= 20000)) return 'ouro';
    return 'favo';
  };
  const updateTier = (w) => {
    const t = tierFor(w);
    const order = ['favo', 'ouro', 'black'];
    if (t === w.tier) return;
    const up = order.indexOf(t) > order.indexOf(w.tier);
    w.tier = t;
    if (w.id === 'me') {
      L.notify('me', up ? 'favo.n.tierUp' : 'favo.n.tierDown', { tier: t });
      if (up) E.achieve?.(`tier_${t}`);
      if (up && TIERS[t].events) E.worldEvent?.('invite', { tier: t });
    }
  };

  /* ---------- Pix ---------- */
  const pix = (from, to, amount, note = '') => {
    amount = round2(Number(amount) || 0);
    if (!(amount > 0)) throw err('bad_amount');
    if (from === to) throw err('same_account');
    const w = L.wallet(from);
    if (w.balance < amount) throw err('no_funds');
    L.wallet(to);
    const e = L.transfer(from, to, amount, 'pix', { note: String(note).slice(0, 140) });
    E.onPix?.(from, to, amount, note);
    return e;
  };

  /* ---------- savings (Cofrinho) ---------- */
  const savingsBalance = (w) => round2(w.savings.lots.reduce((s, l) => s + l.amount + l.yield, 0));
  const deposit = (id, amount) => {
    const w = L.wallet(id);
    amount = round2(Number(amount) || 0);
    if (!(amount > 0)) throw err('bad_amount');
    if (w.balance < amount) throw err('no_funds');
    w.savings.lots.push({ at: now(), amount, yield: 0 });
    L.move(id, -amount, 'savings_in');
    return savingsBalance(w);
  };
  /** Withdraws (oldest money first) paying the regressive income tax on the yield. */
  const withdraw = (id, amount) => {
    const w = L.wallet(id);
    amount = round2(Math.min(Number(amount) || 0, savingsBalance(w)));
    if (!(amount > 0)) throw err('bad_amount');
    let left = amount; let tax = 0;
    while (left > 0 && w.savings.lots.length) {
      const lot = w.savings.lots[0];
      const total = lot.amount + lot.yield;
      const take = Math.min(left, total);
      const share = take / total;
      const y = lot.yield * share;
      tax += y * regressiveRate((now() - lot.at) / DAY);
      lot.amount = round2(lot.amount - lot.amount * share); lot.yield -= y;
      if (lot.amount + lot.yield <= 0.004) w.savings.lots.shift();
      left = round2(left - take);
    }
    tax = round2(tax);
    L.move(id, round2(amount), 'savings_out');
    if (tax > 0) L.move(id, -tax, 'tax', { kind: 'ir_savings' });
    return { amount, tax, balance: savingsBalance(w) };
  };
  /** One day of yield at 100% of the CDI. */
  const accrue = (w) => {
    const d = dailyFromYearly(E.cdi());
    for (const lot of w.savings.lots) lot.yield += (lot.amount + lot.yield) * d; // kept unrounded, shown in cents
  };

  /* ---------- loans ---------- */
  const loanDebt = (w) => round2(w.loans.filter((l) => l.status !== 'paid').reduce((s, l) => s + l.table.filter((r) => !r.paid).reduce((a, r) => a + r.amortization, 0), 0));
  const loanLimit = (w = me()) => {
    if (w.card.collections) return 0;
    const inc = monthlyIncome(w, now());
    return Math.max(0, Math.round((inc * 12 * (w.score >= 700 ? 1 : w.score >= 550 ? 0.6 : w.score >= 400 ? 0.3 : 0) - loanDebt(w)) / 100) * 100);
  };
  const quote = (amount, months, w = me(), kind = 'personal') => {
    const base = kind === 'property' ? 0.0095 : kind === 'vehicle' ? 0.0165 : kind === 'business' ? 0.025 : loanRate(w.score);
    const rate = round2(base * (1 - TIERS[w.tier].loanDiscount) * 10000) / 10000;
    const table = priceTable(round2(amount), rate, months);
    const total = round2(table.reduce((s, r) => s + r.payment, 0));
    return { amount: round2(amount), months, rate, yearly: round2(((1 + rate) ** 12 - 1) * 10000) / 100, payment: table[0]?.payment || 0, total, interest: round2(total - amount), table };
  };
  /** Takes a loan; the money goes to `to` (the balance by default, or a company or a seller for financing). */
  const borrow = (id, amount, months, { kind = 'personal', purpose = null, credit = true } = {}) => {
    const w = L.wallet(id);
    amount = round2(Number(amount) || 0);
    months = clamp(Math.round(Number(months) || 12), 1, kind === 'property' ? 360 : kind === 'vehicle' ? 60 : 48);
    if (!(amount > 0)) throw err('bad_amount');
    if (kind === 'personal' && amount > loanLimit(w)) throw err('loan_limit');
    if (w.card.collections) throw err('blocked');
    const q = quote(amount, months, w, kind);
    const start = now();
    const loan = { id: newId('l'), kind, purpose, at: start, amount, months, rate: q.rate, payment: q.payment, status: 'active', table: q.table.map((r, i) => ({ ...r, dueAt: start + (i + 1) * 30 * DAY, paid: false })) };
    w.loans.push(loan);
    if (credit) L.move(id, amount, 'loan_in', { ref: loan.id, kind });
    return loan;
  };
  /** Daily: debits installments due; when the balance is short, the installment is late with fee and mora. */
  const checkLoans = (w) => {
    const at = now();
    for (const loan of w.loans.filter((l) => l.status === 'active')) {
      for (const r of loan.table.filter((x) => !x.paid && x.dueAt <= at)) {
        const late = at > r.dueAt + DAY;
        const extra = late ? round2(r.payment * (CARD.lateFee + CARD.moraMonthly * Math.ceil((at - r.dueAt) / (30 * DAY)))) : 0;
        const pay = round2(r.payment + extra);
        if (w.balance >= pay) {
          L.move(w.id, -pay, 'loan_payment', { ref: loan.id, n: r.n, fee: extra });
          r.paid = true; r.paidAt = at;
          if (!late) bump(w, 2, 'installmentPaid');
        } else if (!r.lateMarked && late) {
          r.lateMarked = true; w.lates.push(at);
          bump(w, -30, 'installmentLate');
          if (w.id === 'me') L.notify('me', 'favo.n.loanLate', { amount: pay });
        }
      }
      if (loan.table.every((r) => r.paid)) { loan.status = 'paid'; if (w.id === 'me') E.achieve?.('loan_paid'); }
    }
  };
  /** Pays off a loan early with the interest of the remaining installments removed. */
  const prepay = (loanId) => {
    const w = me();
    const loan = w.loans.find((l) => l.id === loanId && l.status === 'active');
    if (!loan) throw err('not_found');
    const left = round2(loan.table.filter((r) => !r.paid).reduce((s, r) => s + r.amortization, 0));
    if (w.balance < left) throw err('no_funds');
    L.move('me', -left, 'loan_payment', { ref: loan.id, prepay: true });
    for (const r of loan.table) if (!r.paid) { r.paid = true; r.paidAt = now(); r.prepaid = true; }
    loan.status = 'paid';
    bump(w, 8, 'loanPrepaid');
    return { paid: left };
  };

  /** Daily work of the bank for one wallet. */
  const daily = (w) => { accrue(w); checkDue(w); checkLoans(w); };

  return { bump, factors, cardBuy, closeInvoice, payInvoice, checkDue, cardDebt, cardDebtClosed, available, targetLimit, monthlyReview, askRaise, tierFor, updateTier, pix, deposit, withdraw, savingsBalance, accrue, loanDebt, loanLimit, quote, borrow, checkLoans, prepay, daily };
}

/** An error with a code the UI translates (favo.err.<code>). */
export function err(code, extra = {}) {
  return Object.assign(new Error(code), { code, ...extra });
}
