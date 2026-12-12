// The economy's state and ledger: one wallet per person (the user is 'me', characters by id), every movement
// written to a statement with a category and data the UI turns into words (never text baked in the engine).
// All money is fictional (F$), kept as numbers rounded to cents.
import { round2, newId, monthOf, dayOf } from './util.js';

export const VERSION = 1;
export const STATEMENT_KEEP = { me: 1500, other: 60 };

/** A fresh state. */
export function initialState(at) {
  return {
    v: VERSION, startedAt: at, lastDay: dayOf(at), lastMonth: monthOf(at),
    cpi: { index: 1, history: [{ m: monthOf(at), index: 1, rate: 0 }] },
    wallets: {}, statements: {}, notes: [], prices: {}, world: {}, worldEvents: [],
    services: { offers: [], deals: [] }, market: { listings: [], nextId: 1 }, companies: [],
    jobs: { offers: [], contracts: [] }, docs: [], reports: {}, achievements: [], posts: { day: 0, count: 0 },
    settings: { billsOnCard: false, lang: 'pt-BR' }
  };
}

/** A fresh wallet. */
export function newWallet(id, at, { balance = 0, salary = 0 } = {}) {
  return {
    id, balance: round2(balance), openedAt: at, salary,
    savings: { lots: [] },
    card: { limit: id === 'me' ? 800 : 0, open: [], invoices: [], blocked: false, collections: false, lastAsk: 0, closeDay: 1, dueDay: 10 },
    loans: [], debts: 0,
    score: 520, scoreLog: [], tier: 'favo', income: [],
    pf: { positions: {}, orders: [], trades: [], carried: {}, divMonth: {}, taxes: [] },
    assets: [], subs: id === 'me' ? defaultSubs() : [], fgts: 0, seguro: null,
    netWorth: [], lastOnTime: 0, lates: [], strategy: null
  };
}

export const defaultSubs = () => [
  { id: 'stream', price: 39.9, on: true },
  { id: 'music', price: 21.9, on: true },
  { id: 'cloud', price: 9.9, on: true },
  { id: 'gym', price: 119.9, on: false },
  { id: 'phone', price: 69.9, on: true }
];

/**
 * Ledger helpers bound to a state.
 * @param {object} S state
 * @param {() => number} now sim clock
 * @param {(type: string, data: object) => void} emit live events
 */
export function ledger(S, now, emit) {
  const wallet = (id, opts) => {
    if (!S.wallets[id]) S.wallets[id] = newWallet(id, now(), opts);
    return S.wallets[id];
  };
  const record = (id, entry) => {
    const list = (S.statements[id] ||= []);
    const e = { id: newId('t'), at: now(), ...entry, amount: round2(entry.amount) };
    list.push(e);
    const keep = id === 'me' ? STATEMENT_KEEP.me : STATEMENT_KEEP.other;
    if (list.length > keep) list.splice(0, list.length - keep);
    if (id === 'me') emit('chirp.money', { who: 'me', entry: e, balance: S.wallets.me?.balance });
    return e;
  };
  /** Moves money into a wallet (positive) or out of it (negative). Never refuses: the caller checks funds. */
  const move = (id, amount, cat, data = {}) => {
    const w = wallet(id);
    w.balance = round2(w.balance + amount);
    if (amount > 0 && INCOME_CATS.has(cat)) w.income.push({ at: now(), amount: round2(amount), cat });
    if (w.income.length > 200) w.income.splice(0, w.income.length - 200);
    return record(id, { amount, cat, ...data, balance: w.balance });
  };
  /** Transfer between two wallets (both statements). */
  const transfer = (from, to, amount, cat, data = {}) => {
    move(from, -amount, `${cat}_out`, { ...data, other: to });
    return move(to, amount, `${cat}_in`, { ...data, other: from });
  };
  const notify = (to, key, params = {}, extra = {}) => {
    const n = { id: newId('n'), at: now(), to, key, params, ...extra, read: false };
    if (to === 'me') {
      S.notes.push(n);
      if (S.notes.length > 200) S.notes.splice(0, S.notes.length - 200);
      emit('chirp.notify', { to, kind: 'favo', key, params, id: n.id, ...extra });
    }
    return n;
  };
  return { wallet, record, move, transfer, notify };
}

/** Categories counted as income for credit analysis. */
export const INCOME_CATS = new Set(['salary', 'service', 'rent_income', 'invoice_pj', 'dividend', 'pix_in', 'company', 'thirteenth', 'vacation', 'unemployment', 'asset_sale']);

/** Average monthly income of a wallet over the last `months` sim months. */
export function monthlyIncome(w, at, months = 3) {
  const since = at - months * 30 * 86400000;
  const sum = w.income.filter((x) => x.at >= since && x.cat !== 'pix_in' && x.cat !== 'asset_sale').reduce((s, x) => s + x.amount, 0);
  const age = Math.max(1, Math.min(months, (at - w.openedAt) / (30 * 86400000)));
  return round2(sum / age) || round2(w.salary || 0);
}
