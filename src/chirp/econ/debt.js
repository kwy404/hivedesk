// Late payments and what follows them in the Chirp world (fictional F$, a game): every late bill gets a due
// date and escalating consequences. Rent: late fee, the landlord writes (polite, firm, angry), a formal notice,
// eviction. Power and water: notices, a cut, a reconnection fee. Condo, school and health plan: fines,
// suspension. Taxes: fines, blocked documents, an amnesty program. Card and loans: collection messages, the
// fictional bad credit list "Registro Vermelho", score crash, debt sold to a collector, settlement offers and a
// "Limpa Ficha" campaign. Financed vehicles are taken back. Unpaid employees file a labor suit. The way out:
// pay, negotiate (discount or installments), borrow from friends, sell things, or an in-world bankruptcy.
// Late bills from the costs of life (src/chirp/econ/life.js) keep their sum in wallet.debts; this module keeps
// them one by one in S.debt.items and keeps the two in step.
import { round2, clamp, DAY, newId, priceTable, monthNum } from './util.js';
import { err } from './bank.js';
import { monthlyIncome } from './state.js';

export const RECONNECT_FEE = 85;
export const INSTALLMENT_RATE = 0.025;
export const STAGES = {
  rent: [3, 10, 20, 30, 60],
  condo: [5, 30, 90],
  utilities: [5, 15, 30],
  tax: [10, 30, 60],
  health: [5, 30, 60],
  school: [5, 30, 60],
  payroll: [3, 15, 30],
  other: [5, 30, 60]
};
export const PLANS = { health: 480, school: 1350 };
export const CAMPAIGN_MONTHS = new Set([3, 7, 11]);
export const AMNESTY_MONTHS = new Set([6, 12]);

/** The kind of a late bill from its id (rent, condo, tax:car, sub:stream, surprise ids...). */
export function kindOf(bill = '') {
  const b = String(bill);
  if (b === 'rent' || b === 'condo' || b === 'utilities' || b === 'health' || b === 'school' || b === 'payroll') return b;
  if (b.startsWith('tax:')) return 'tax';
  return 'other';
}
/** The stage (0 = none) of a late bill after `days` days. */
export function stageOf(kind, days) {
  const s = STAGES[kind] || STAGES.other;
  let n = 0;
  for (const d of s) if (days >= d) n += 1;
  return n;
}
/** Settlement offer for a debt: bigger discounts the older and the more sold it is, and in the campaign. */
export function settlementOffer(amount, { days = 0, sold = false, campaign = false } = {}) {
  let disc = days >= 360 ? 0.6 : days >= 180 ? 0.45 : days >= 90 ? 0.3 : days >= 30 ? 0.1 : 0;
  if (sold) disc += 0.15;
  if (campaign) disc += 0.2;
  disc = Math.min(0.9, disc);
  return { amount: round2(amount), offer: round2(amount * (1 - disc)), discount: round2(disc * 100) };
}

/**
 * @param {object} E the economy internals
 * @param {object} io { dm(id, kind, params), post(id, kind, params), landlord() -> id, cast(), bump(id, delta, why), event(type, data) }
 */
export function createDebt(E, io = {}) {
  const { S, L, now } = E;
  const D = () => {
    S.debt ||= {};
    const d = S.debt;
    d.items ||= []; d.seen ||= {}; d.flags ||= {}; d.plans ||= { health: false, school: false }; d.registry ||= { listed: false, since: 0, until: 0, entries: [] };
    d.said ||= {}; d.suits ||= [];
    return d;
  };
  const me = () => L.wallet('me');
  const daysLate = (item) => Math.max(0, Math.floor((now() - item.dueAt) / DAY));
  const say = (id, kind, params) => { try { if (id) io.dm?.(id, kind, params); } catch { /* none */ } };
  const post = (id, kind, params) => { try { if (id) io.post?.(id, kind, params); } catch { /* none */ } };
  const once = (key) => { const d = D(); if (d.said[key]) return false; d.said[key] = now(); return true; };
  const open = () => D().items.filter((i) => i.status === 'open' || i.status === 'installments');
  const lifeOpen = () => D().items.filter((i) => i.source === 'life' && (i.status === 'open' || i.status === 'installments'));
  const campaign = () => CAMPAIGN_MONTHS.has(monthNum(now()));
  const amnesty = () => AMNESTY_MONTHS.has(monthNum(now()));

  const addItem = (o) => {
    const item = { id: newId('b'), at: now(), dueAt: now(), stage: 0, fees: 0, status: 'open', sold: false, ...o, principal: round2(o.amount), amount: round2(o.amount) };
    D().items.push(item);
    if (D().items.length > 300) D().items.splice(0, D().items.length - 300);
    return item;
  };
  /** Adds a fee to an item; life items also raise wallet.debts so paying "late bills" pays it. */
  const fee = (item, amount, why) => {
    amount = round2(amount);
    if (!(amount > 0)) return;
    item.amount = round2(item.amount + amount); item.fees = round2(item.fees + amount);
    (item.log ||= []).push({ at: now(), why, amount });
    if (item.source === 'life') me().debts = round2(me().debts + amount);
  };

  /** Keeps the late bills of the costs of life and wallet.debts in step (new late bills, payments, interest). */
  const sync = () => {
    const d = D();
    for (const n of S.notes.filter((x) => x.key === 'favo.n.billLate' && !d.seen[x.id])) {
      d.seen[n.id] = 1;
      addItem({ source: 'life', bill: n.params?.bill || 'other', kind: kindOf(n.params?.bill), amount: Number(n.params?.amount) || 0, dueAt: n.at });
    }
    const keys = Object.keys(d.seen);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete d.seen[k];
    const items = lifeOpen();
    const total = round2(items.reduce((s, i) => s + i.amount, 0));
    const delta = round2(me().debts - total);
    if (delta < -0.01) {
      let left = -delta;
      for (const i of items.sort((a, b) => a.dueAt - b.dueAt)) {
        const take = Math.min(left, i.amount);
        i.amount = round2(i.amount - take); left = round2(left - take);
        if (i.amount <= 0.01) closeItem(i, 'paid');
        if (left <= 0) break;
      }
    } else if (delta > 0.01 && total > 0) {
      for (const i of items) { const add = round2(delta * i.amount / total); i.amount = round2(i.amount + add); i.fees = round2(i.fees + add); }
    } else if (delta > 0.01) addItem({ source: 'life', bill: 'other', kind: 'other', amount: delta });
  };
  const closeItem = (i, status) => {
    i.status = status; i.closedAt = now();
    if (i.kind === 'utilities' && D().flags.utilitiesCut && !open().some((x) => x.kind === 'utilities')) {
      D().flags.utilitiesCut = 0;
      if (me().balance >= RECONNECT_FEE) L.move('me', -RECONNECT_FEE, 'fee', { kind: 'reconnect' });
      else fee(addItem({ source: 'debt', bill: 'utilities', kind: 'utilities', amount: 0 }), RECONNECT_FEE, 'reconnect');
      L.notify('me', 'favo.n.debt.reconnected', { amount: RECONNECT_FEE });
    }
    if (i.kind === 'tax' && D().flags.docsBlocked && !open().some((x) => x.kind === 'tax')) { D().flags.docsBlocked = 0; L.notify('me', 'favo.n.debt.docsOk', {}); }
    if (i.kind === 'health' && D().flags.healthSuspended && !open().some((x) => x.kind === 'health')) D().flags.healthSuspended = 0;
  };

  /* ---------- escalation, once a sim day ---------- */
  const escalate = (i) => {
    const days = daysLate(i);
    const st = stageOf(i.kind, days);
    if (st <= i.stage) {
      // mora: 1% a month, charged daily on what is open (installment plans have their own interest)
      if (i.status === 'open' && days > 0) fee(i, i.amount * 0.01 / 30, 'mora');
      return;
    }
    i.stage = st;
    const amount = round2(i.amount);
    const landlord = io.landlord?.() || null;
    if (i.kind === 'rent') {
      if (st === 1) { fee(i, i.principal * 0.1, 'late_fee'); say(landlord, 'landlord_polite', { amount: round2(i.amount) }); }
      if (st === 2) say(landlord, 'landlord_firm', { amount, days });
      if (st === 3) say(landlord, 'landlord_angry', { amount, days });
      if (st === 4) { say(landlord, 'landlord_notice', { amount }); L.notify('me', 'favo.n.debt.notice', { amount }); }
      if (st === 5 && !D().flags.evicted) {
        D().flags.evicted = now();
        L.notify('me', 'favo.n.debt.evicted', { amount });
        const gossip = (io.cast?.() || []).find((c) => c.id !== landlord);
        post(gossip?.id, 'evicted', {});
        for (const c of (io.cast?.() || []).slice(0, 8)) io.bump?.(c.id, { respect: -3 }, 'user evicted');
      }
    } else if (i.kind === 'utilities') {
      if (st === 1) L.notify('me', 'favo.n.debt.utilityNotice', { amount });
      if (st === 2) L.notify('me', 'favo.n.debt.utilityLast', { amount });
      if (st === 3 && !D().flags.utilitiesCut) { D().flags.utilitiesCut = now(); L.notify('me', 'favo.n.debt.cut', { amount: RECONNECT_FEE }); post((io.cast?.() || [])[0]?.id, 'cut', {}); }
    } else if (i.kind === 'condo') {
      if (st === 2) L.notify('me', 'favo.n.debt.condoFine', { amount });
      if (st === 3) { fee(i, i.principal * 0.1, 'legal'); L.notify('me', 'favo.n.debt.condoCourt', { amount: round2(i.amount) }); }
    } else if (i.kind === 'tax') {
      if (st === 1) { fee(i, i.principal * 0.2, 'tax_fine'); L.notify('me', 'favo.n.debt.taxFine', { amount: round2(i.amount) }); }
      if (st === 3 && !D().flags.docsBlocked) { D().flags.docsBlocked = now(); L.notify('me', 'favo.n.debt.docsBlocked', { amount }); }
    } else if (i.kind === 'health') {
      if (st === 2 && !D().flags.healthSuspended) { D().flags.healthSuspended = now(); L.notify('me', 'favo.n.debt.healthSuspended', {}); }
    } else if (i.kind === 'school') {
      if (st === 2) L.notify('me', 'favo.n.debt.schoolBlocked', {});
    } else if (i.kind === 'payroll') {
      if (st === 1) say(i.creditor, 'employee_unpaid', { amount });
      if (st === 3 && !i.suit) {
        i.suit = true;
        fee(i, i.principal * 0.4, 'labor_suit');
        say(i.creditor, 'labor_suit', { amount: round2(i.amount) });
        post(i.creditor, 'labor', {});
        D().suits.push({ at: now(), plaintiff: i.creditor, amount: round2(i.amount) });
        io.event?.('chirp.legal', { kind: 'labor_suit', plaintiff: i.creditor, defendant: 'me', amount: round2(i.amount), at: now() });
        L.notify('me', 'favo.n.debt.laborSuit', { who: i.creditor, amount: round2(i.amount) });
      }
    } else if (st === 3) L.notify('me', 'favo.n.debt.other', { amount, bill: i.bill });
  };

  /** Card invoices and loan installments late: messages, the registry, the collector. */
  const credit = () => {
    const w = me();
    const at = now();
    const lateCard = w.card.invoices.filter((i) => i.status === 'late');
    const lateLoans = w.loans.filter((l) => l.status === 'active' && l.table.some((r) => !r.paid && r.lateMarked));
    let worst = 0;
    for (const inv of lateCard) {
      const days = Math.floor((at - inv.lateSince) / DAY);
      worst = Math.max(worst, days);
      if (days >= 5 && once(`card5:${inv.id}`)) L.notify('me', 'favo.n.debt.bankLate', { amount: round2(inv.due - inv.paid), days });
      if (days >= 90 && !inv.sold) { inv.sold = true; L.notify('me', 'favo.n.debt.sold', { amount: round2(inv.due - inv.paid) }); }
      if (inv.sold && once(`cardoffer:${inv.id}:${monthNum(at)}`)) { const o = settlementOffer(inv.due - inv.paid, { days, sold: true, campaign: campaign() }); L.notify('me', 'favo.n.debt.offer', { amount: o.amount, offer: o.offer }); }
    }
    for (const loan of lateLoans) {
      const first = loan.table.find((r) => !r.paid && r.lateMarked);
      const days = Math.floor((at - first.dueAt) / DAY);
      worst = Math.max(worst, days);
      if (days >= 5 && once(`loan5:${loan.id}:${first.n}`)) L.notify('me', 'favo.n.debt.bankLate', { amount: first.payment, days });
      if (loan.kind === 'vehicle' && days >= 60) repossess(loan);
      else if (days >= 90 && !loan.sold) { loan.sold = true; L.notify('me', 'favo.n.debt.sold', { amount: loanLeft(loan) }); }
    }
    for (const i of open()) worst = Math.max(worst, daysLate(i) >= 30 && i.kind !== 'payroll' ? daysLate(i) : 0);
    const r = D().registry;
    if (worst >= 30 && !r.listed) {
      r.listed = true; r.since = at;
      r.entries.push({ at, amount: totals().total });
      E.bank.bump(w, -120, 'registry');
      L.notify('me', 'favo.n.debt.registry', { amount: totals().total });
      const cs = io.cast?.() || [];
      if (cs.length) post(cs[Math.floor(cs.length / 2)].id, 'debt', {});
      for (const c of cs.slice(0, 8)) io.bump?.(c.id, { respect: -2 }, 'user on the bad credit list');
    } else if (worst < 30 && r.listed && !(r.until > at)) {
      r.listed = false; r.until = 0;
      L.notify('me', 'favo.n.debt.registryOut', {});
      E.bank.bump(w, 40, 'registryOut');
    }
  };
  const loanLeft = (loan) => round2(loan.table.filter((r) => !r.paid).reduce((s, r) => s + r.amortization, 0));
  const repossess = (loan) => {
    const w = me();
    const asset = w.assets.find((a) => a.loanId === loan.id) || w.assets.find((a) => a.name === loan.purpose);
    const left = loanLeft(loan);
    const auction = asset ? round2((asset.value || 0) * 0.7) : 0;
    if (asset) w.assets = w.assets.filter((a) => a !== asset);
    for (const r of loan.table) if (!r.paid) { r.paid = true; r.repossessed = true; }
    loan.status = 'repossessed';
    const rest = round2(Math.max(0, left - auction));
    if (rest > 0) addItem({ source: 'debt', bill: 'vehicle', kind: 'other', amount: rest, dueAt: now() - 30 * DAY });
    L.notify('me', 'favo.n.debt.repossessed', { what: asset?.name || loan.purpose || '', amount: rest });
  };

  /** Unpaid salaries in the user's companies (negative cash) become debts with the employees. */
  const payroll = () => {
    for (const co of S.companies.filter((c) => c.owner === 'me' && c.status === 'active' && c.lowCash > 0)) {
      for (const e of co.employees) {
        const key = `pay:${co.id}:${e.id}:${co.months?.length || 0}`;
        if (!once(key)) continue;
        addItem({ source: 'debt', bill: 'payroll', kind: 'payroll', creditor: e.id, company: co.id, amount: e.salary });
      }
    }
  };

  /** Health plan and school, when the user signed them (charged on the 5th, late when the money is short). */
  const plans = () => {
    const d = D();
    const at = new Date(now());
    if (at.getUTCDate() !== 5) return;
    for (const id of ['health', 'school']) {
      if (!d.plans[id] || !once(`plan:${id}:${at.getUTCFullYear()}-${at.getUTCMonth()}`)) continue;
      const amount = round2(PLANS[id] * (S.cpi?.index || 1));
      if (me().balance >= amount) L.move('me', -amount, 'bills', { bill: id });
      else addItem({ source: 'debt', bill: id, kind: id, amount });
    }
  };

  /** Installment plans: charges each one when due; a missed one breaks the plan. */
  const installments = () => {
    for (const i of D().items.filter((x) => x.status === 'installments' && x.plan.nextAt <= now())) {
      const p = i.plan;
      if (me().balance >= p.payment) {
        L.move('me', -p.payment, 'bills', { bill: i.bill, installment: p.n - p.left + 1 });
        p.left -= 1; p.nextAt += 30 * DAY;
        i.amount = round2(Math.max(0, i.amount - p.payment));
        if (i.source === 'life') me().debts = round2(Math.max(0, me().debts - p.payment));
        if (p.left <= 0) { i.amount = 0; closeItem(i, 'paid'); }
      } else {
        i.status = 'open'; i.dueAt = p.nextAt; i.stage = 0; i.plan = null;
        L.notify('me', 'favo.n.debt.planBroken', { amount: i.amount });
      }
    }
  };

  const daily = () => {
    sync();
    plans();
    payroll();
    installments();
    for (const i of open().filter((x) => x.status === 'open')) escalate(i);
    credit();
    sync();
    if (campaign() && once(`campaign:${new Date(now()).getUTCFullYear()}-${monthNum(now())}`) && totals().total > 0) L.notify('me', 'favo.n.debt.campaign', {});
    if (amnesty() && once(`amnesty:${new Date(now()).getUTCFullYear()}-${monthNum(now())}`) && open().some((i) => i.kind === 'tax')) L.notify('me', 'favo.n.debt.amnesty', {});
  };

  /* ---------- the user's way out ---------- */
  const find = (id) => { const i = D().items.find((x) => x.id === id); if (!i) throw err('not_found'); return i; };
  const payItem = (id, amount = null) => {
    sync();
    const i = find(id);
    if (i.status !== 'open' && i.status !== 'installments') throw err('nothing_due');
    const pay = round2(Math.min(amount ?? i.amount, i.amount));
    if (!(pay > 0)) throw err('bad_amount');
    if (me().balance < pay) throw err('no_funds');
    L.move('me', -pay, 'bills', { bill: i.bill, late: true });
    if (i.kind === 'payroll' && i.creditor) { L.wallet(i.creditor); L.move(i.creditor, pay, 'salary', { from: 'me' }); }
    i.amount = round2(i.amount - pay);
    if (i.source === 'life') me().debts = round2(Math.max(0, me().debts - pay));
    if (i.amount <= 0.01) closeItem(i, 'paid');
    return { item: i };
  };
  /** The offers for one debt: a cash discount and installments (3, 6, 12). Taxes in an amnesty month lose fines. */
  const negotiate = (id) => {
    const i = find(id);
    const days = daysLate(i);
    const cash = i.kind === 'tax' && amnesty() ? { amount: i.amount, offer: i.principal, discount: round2((1 - i.principal / i.amount) * 100) } : settlementOffer(i.amount, { days, sold: i.sold, campaign: campaign() });
    const plans = [3, 6, 12].map((n) => ({ n, payment: priceTable(i.amount, INSTALLMENT_RATE, n)[0].payment }));
    return { item: i, cash, plans, campaign: campaign(), amnesty: amnesty() && i.kind === 'tax' };
  };
  const accept = (id, { kind, n }) => {
    const nv = negotiate(id);
    const i = nv.item;
    if (kind === 'cash') {
      const o = nv.cash.offer;
      if (me().balance < o) throw err('no_funds');
      L.move('me', -o, 'bills', { bill: i.bill, settled: true });
      if (i.source === 'life') me().debts = round2(Math.max(0, me().debts - i.amount));
      i.amount = 0; closeItem(i, 'settled');
      return { item: i };
    }
    const plan = nv.plans.find((p) => p.n === Number(n));
    if (!plan) throw err('bad_request');
    i.status = 'installments';
    i.plan = { n: plan.n, left: plan.n, payment: plan.payment, nextAt: now() };
    i.amount = round2(plan.payment * plan.n);
    if (i.source === 'life') { const before = lifeOpen().reduce((s, x) => s + x.amount, 0); me().debts = round2(before); }
    installments();
    return { item: i };
  };
  /** Settles the late card invoices (or a sold card debt) with the current offer, or turns them into installments. */
  const settleCard = ({ kind = 'cash', n = 6 } = {}) => {
    const w = me();
    const late = w.card.invoices.filter((i) => i.status === 'late');
    if (!late.length) throw err('nothing_due');
    const owed = round2(late.reduce((s, i) => s + i.due - i.paid, 0));
    const days = Math.max(...late.map((i) => Math.floor((now() - i.lateSince) / DAY)));
    const o = settlementOffer(owed, { days, sold: late.some((i) => i.sold), campaign: campaign() });
    if (kind === 'cash') {
      if (w.balance < o.offer) throw err('no_funds');
      L.move('me', -o.offer, 'card_payment', { settled: true });
    } else {
      const table = priceTable(owed, INSTALLMENT_RATE, clamp(Number(n) || 6, 2, 24));
      w.loans.push({ id: newId('l'), kind: 'personal', purpose: 'card_deal', at: now(), amount: owed, months: table.length, rate: INSTALLMENT_RATE, payment: table[0].payment, status: 'active', table: table.map((r, k) => ({ ...r, dueAt: now() + (k + 1) * 30 * DAY, paid: false })) });
    }
    for (const i of late) { i.paid = i.due; i.status = 'paid'; i.settled = true; i.paidAt = now(); }
    w.card.collections = false; w.card.blocked = false;
    L.notify('me', 'favo.n.unblocked');
    return { owed, offer: o, kind };
  };
  /** Personal bankruptcy in the game: debts cut and joined in one long plan, a year on the list, assets sold. */
  const bankruptcyCheck = () => {
    const tt = totals();
    const inc = monthlyIncome(me(), now());
    return { total: tt.total, income: inc, allowed: tt.total >= 5000 && tt.total > inc * 6 && !(D().flags.bankrupt > now()) };
  };
  const bankruptcy = () => {
    const chk = bankruptcyCheck();
    if (!chk.allowed) throw err('not_allowed');
    const w = me();
    let sold = 0;
    for (const a of w.assets.slice()) if (!a.livesIn && (a.value || 0) > 0) { sold = round2(sold + a.value * 0.6); w.assets = w.assets.filter((x) => x !== a); }
    if (sold > 0) L.move('me', sold, 'asset_sale', { bankruptcy: true });
    for (const i of open()) closeItem(i, 'bankruptcy');
    me().debts = 0;
    for (const inv of w.card.invoices.filter((i) => i.status === 'late' || i.status === 'open')) { inv.status = 'paid'; inv.paid = inv.due; inv.bankruptcy = true; }
    for (const l of w.loans.filter((x) => x.status === 'active')) { l.status = 'bankruptcy'; for (const r of l.table) r.paid = true; }
    const rest = round2(Math.max(0, chk.total * 0.4 - sold));
    if (rest > 0) {
      const table = priceTable(rest, 0.01, 60);
      w.loans.push({ id: newId('l'), kind: 'personal', purpose: 'bankruptcy', at: now(), amount: rest, months: 60, rate: 0.01, payment: table[0].payment, status: 'active', table: table.map((r, k) => ({ ...r, dueAt: now() + (k + 1) * 30 * DAY, paid: false })) });
    }
    const d = D();
    d.flags.bankrupt = now() + 365 * DAY;
    d.registry.listed = true; d.registry.since = now(); d.registry.until = now() + 365 * DAY;
    w.score = 150; w.card.limit = 0; w.card.blocked = true; w.card.collections = false;
    L.notify('me', 'favo.n.debt.bankrupt', { amount: rest });
    E.achieve?.('bankrupt');
    const cs = io.cast?.() || [];
    if (cs.length) post(cs[cs.length - 1].id, 'bankrupt', {});
    return { sold, plan: rest, until: d.flags.bankrupt };
  };
  const setPlan = (id, on) => { if (!(id in PLANS)) throw err('not_found'); D().plans[id] = !!on; return { plans: D().plans }; };

  /* ---------- the view ---------- */
  const totals = () => {
    const w = me();
    const bills = round2(open().reduce((s, i) => s + i.amount, 0));
    const card = round2(w.card.invoices.filter((i) => i.status === 'late').reduce((s, i) => s + i.due - i.paid, 0));
    const loans = round2(w.loans.filter((l) => l.status === 'active').reduce((s, l) => s + l.table.filter((r) => !r.paid && r.lateMarked).reduce((a, r) => a + r.payment, 0), 0));
    return { bills, card, loans, total: round2(bills + card + loans) };
  };
  const stress = () => {
    const tt = totals();
    const inc = monthlyIncome(me(), now()) || 1;
    const f = D().flags;
    return clamp(Math.round(tt.total / inc * 25 + (f.evicted ? 25 : 0) + (f.utilitiesCut ? 15 : 0) + (D().registry.listed ? 15 : 0)), 0, 100);
  };
  const view = () => {
    sync();
    const w = me();
    const d = D();
    const at = now();
    return {
      items: open().map((i) => ({ ...i, days: daysLate(i), stages: (STAGES[i.kind] || STAGES.other).length })).sort((a, b) => b.days - a.days),
      closed: d.items.filter((i) => !['open', 'installments'].includes(i.status)).slice(-20).reverse(),
      card: w.card.invoices.filter((i) => i.status === 'late').map((i) => ({ id: i.id, amount: round2(i.due - i.paid), days: Math.floor((at - i.lateSince) / DAY), sold: !!i.sold })),
      loans: w.loans.filter((l) => l.status === 'active' && l.table.some((r) => !r.paid && r.lateMarked)).map((l) => ({ id: l.id, kind: l.kind, purpose: l.purpose, left: loanLeft(l), sold: !!l.sold })),
      totals: totals(), stress: stress(), flags: { ...d.flags }, registry: { ...d.registry }, plans: { ...d.plans }, planPrices: PLANS,
      campaign: campaign(), amnesty: amnesty(), bankruptcy: bankruptcyCheck(), suits: d.suits.slice(-10), score: w.score
    };
  };

  return { D, sync, daily, view, payItem, negotiate, accept, settleCard, bankruptcy, bankruptcyCheck, setPlan, totals, stress, addItem, escalate, repossess };
}
