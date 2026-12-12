// The Chirp economy put together (no dependency on the Chirp core, so it is tested alone): Favo bank,
// brokerage, costs of life, services, marketplace, companies, work and reports, run day by day on the
// simulation clock. src/chirp/econ/index.js connects it to the world (characters, posts, DMs, commands).
import { round2, makeRng, dayOf, monthOf, DAY } from './util.js';
import { initialState, ledger, VERSION } from './state.js';
import { createBank, DEFAULT_CDI, err } from './bank.js';
import { createPrices } from './prices.js';
import { createBroker, TOKEN } from './broker.js';
import { createLife, salaryFor } from './life.js';
import { createServices } from './services.js';
import { createMarket } from './market.js';
import { createCompanies } from './company.js';
import { createWork } from './work.js';
import { createReport, ACHIEVEMENTS } from './report.js';

export const START_BALANCE = 3500;
export const MAX_CATCHUP_DAYS = 62;

/**
 * @param {{ state?: object|null, now: () => number, seed?: number, markets?: any, emit?: Function, hooks?: object, cdi?: number }} o
 */
export function createEconomy(o) {
  const hooks = o.hooks || {};
  const rng = makeRng(o.seed ?? (Date.now() & 0xffffffff));
  let cur = null; // the sim time of the day being processed while catching up
  const now = () => cur ?? o.now();
  const emit = (type, data) => { try { o.emit?.(type, data); } catch { /* no window */ } };
  const S = o.state && o.state.v === VERSION ? o.state : initialState(o.now());
  const L = ledger(S, now, emit);
  let cdiCache = o.cdi ?? DEFAULT_CDI;

  const E = {
    S, L, now, rng, emit, markets: o.markets || null,
    cdi: () => cdiCache,
    affection: (id) => hooks.affection?.(id),
    bumpAffection: (id, d, why) => hooks.bumpAffection?.(id, d, why),
    characterMoment: (c, kind, params) => hooks.moment?.(c, kind, params),
    tradePost: (c, order, mood) => hooks.moment?.(c, mood, { asset: order.symbol.replace(/^W:/, '').replace(/\.SA$/, ''), qty: order.qty, price: round2(order.price), gain: round2(Math.abs(order.gain || 0)) }),
    dm: (c, kind, params) => hooks.dm?.(c, kind, params),
    userPost: (kind, params) => hooks.userPost?.(kind, params),
    worldNews: (kind, params) => hooks.news?.(kind, params),
    worldEvent: (kind, params) => hooks.news?.(kind, params),
    jobPost: (co, offer) => hooks.jobPost?.(co, offer),
    nameOf: (id) => hooks.nameOf?.(id),
    makePdf: (text, name) => hooks.makePdf?.(text, name),
    queuePhoto: (l) => hooks.queuePhoto?.(l),
    isShady: (id) => hooks.isShady?.(id),
    randomCharacterId: () => { const cs = chars(); return cs.length ? rng.pick(cs).id : null; },
    gossip: (kind, params) => hooks.gossip?.(kind, params),
    onPix: (from, to, amount, note) => hooks.onPix?.(from, to, amount, note),
    achieve: (id) => {
      if (!ACHIEVEMENTS.includes(id) || S.achievements.some((a) => a.id === id)) return false;
      S.achievements.push({ id, at: now() });
      L.notify('me', 'favo.n.achievement', { id });
      return true;
    }
  };
  const chars = () => (hooks.characters?.() || []).filter((c) => c && c.id && c.id !== 'me');
  E.prices = createPrices(E);
  E.bank = createBank(E);
  E.broker = createBroker(E);
  E.life = createLife(E);
  E.services = createServices(E);
  E.market = createMarket(E);
  E.company = createCompanies(E);
  E.work = createWork(E);
  E.report = createReport(E);

  /** First run: the user's account, the characters' wallets, companies, the token and the market. */
  const setup = () => {
    if (S.ready) {
      for (const c of chars()) if (!S.wallets[c.id]) seedCharacter(c);
      return;
    }
    const me = L.wallet('me');
    L.move('me', START_BALANCE, 'welcome');
    me.card.limit = 800;
    const cs = chars();
    for (const c of cs) seedCharacter(c);
    E.company.seedCharacterCompanies(cs);
    const owner = cs.find((c) => /financ|trader|bro/i.test(`${c.archetype} ${c.job}`));
    E.broker.ensureToken(owner?.id || null);
    E.market.restock(cs, 14);
    E.work.postOffers(cs);
    E.report.snapshot();
    S.ready = true;
  };
  const seedCharacter = (c) => {
    const salary = salaryFor(c, rng);
    const w = L.wallet(c.id, { salary });
    w.strategy = null;
    L.move(c.id, round2(salary * (0.5 + rng() * 5)), 'welcome');
  };

  /** One sim day. */
  const day = () => {
    const cs = chars();
    for (const w of Object.values(S.wallets)) E.bank.daily(w);
    E.broker.tokenDay();
    E.broker.matchAll();
    E.broker.payDividends(L.wallet('me'));
    for (const c of cs) {
      E.broker.payDividends(L.wallet(c.id));
      if (rng.chance(0.5)) { try { E.broker.characterDay(c); } catch { /* one trade never stops the day */ } }
    }
    E.services.daily(cs);
    E.company.daily();
    if (new Date(now()).getUTCDay() === 1) E.market.restock(cs, 2);
    if (S.world[TOKEN] && S.tokenLife?.phase === 'pump' && rng.chance(0.25)) {
      const w = S.world[TOKEN];
      const owner = cs.find((c) => c.id === w.owner);
      const prev = w.hist[w.hist.length - 2]?.c || w.price;
      if (owner) hooks.moment?.(owner, 'token_pump', { pct: round2((w.price / prev - 1) * 100) });
    }
    E.report.snapshot();
  };

  /** A new month (runs on its first day): invoices, taxes, bills, pay, companies, reports. */
  const month = async (prevMonth) => {
    const cs = chars();
    const me = L.wallet('me');
    E.bank.closeInvoice(me);
    for (const w of Object.values(S.wallets)) E.broker.closeMonthTaxes(w, prevMonth);
    await E.life.inflate();
    E.work.month();
    for (const co of S.companies) E.company.month(co, cs);
    for (const c of cs) E.life.monthCharacter(c);
    E.life.monthUser();
    E.market.month();
    E.bank.monthlyReview(me);
    E.work.postOffers(cs);
    if (me.debts <= 0 && E.bank.loanDebt(me) <= 0 && E.bank.cardDebt(me) <= 0 && monthOf(me.openedAt) !== prevMonth) E.achieve('debt_free');
    if (S.tokenLife?.phase !== 'pump' && me.pf.trades.some((t) => t.symbol === TOKEN && t.gain > 0)) E.achieve('token_survivor');
    E.report.closeMonth(prevMonth);
  };

  // The first live price refresh waits a little after start, so opening the app never waits on the network.
  let lastRefresh = Date.now() - 4.5 * 60e3;
  let ticking = false;
  /**
   * Moves the economy to `at` (sim time): processes each whole day that passed (at most MAX_CATCHUP_DAYS),
   * refreshes prices every few real minutes and fills waiting orders.
   */
  const tick = async (at = o.now(), { refresh = true } = {}) => {
    if (ticking) return null;
    ticking = true;
    try {
      setup();
      const target = dayOf(at);
      let days = 0;
      if (target - S.lastDay > MAX_CATCHUP_DAYS) S.lastDay = target - MAX_CATCHUP_DAYS;
      while (S.lastDay < target) {
        S.lastDay += 1;
        cur = S.lastDay * DAY + 12 * 3600e3;
        const m = monthOf(cur);
        if (m !== S.lastMonth) { const prev = S.lastMonth; S.lastMonth = m; await month(prev); }
        day();
        days += 1;
      }
      cur = null;
      if (refresh && Date.now() - lastRefresh > 5 * 60e3) {
        lastRefresh = Date.now();
        await E.prices.refresh(['USDBRL', ...E.broker.symbolsInUse()]);
        try { const q = await o.markets?.quote?.('CDI'); if (q && Number.isFinite(q.price)) cdiCache = q.price > 1 ? q.price / 100 : q.price; } catch { /* keep */ }
        E.broker.matchAll();
      }
      return { days };
    } finally { cur = null; ticking = false; }
  };

  /* ---------- the user's actions ---------- */
  const me = () => L.wallet('me');
  const home = () => {
    const w = me();
    return {
      balance: w.balance, savings: E.bank.savingsBalance(w), tier: w.tier, score: w.score,
      card: { limit: w.card.limit, available: E.bank.available(w), blocked: w.card.blocked, collections: w.card.collections, open: round2(w.card.open.reduce((s, x) => s + x.amount, 0)), invoices: w.card.invoices.slice(-12).reverse(), debt: E.bank.cardDebt(w), closeDay: 1, dueDay: 10 },
      loans: w.loans.slice().reverse(), loanLimit: E.bank.loanLimit(w), debts: w.debts, fgts: w.fgts || 0, cdi: cdiCache,
      statement: (S.statements.me || []).slice(-80).reverse(), notes: S.notes.slice(-40).reverse(),
      worth: E.report.netWorth('me'), subs: w.subs, billsOnCard: !!S.settings.billsOnCard, job: E.work.current(), simulation: true
    };
  };
  const scoreView = () => {
    const w = me();
    return { score: w.score, tier: w.tier, factors: E.bank.factors(w), log: w.scoreLog.slice(-40).reverse(), target: E.bank.targetLimit(w), limit: w.card.limit, tiers: ['favo', 'ouro', 'black'] };
  };
  const statement = ({ month, cat } = {}) => (S.statements.me || []).filter((e) => (!month || monthOf(e.at) === month) && (!cat || e.cat === cat)).slice(-400).reverse();

  return {
    S, E, tick, setup, home, scoreView, statement,
    pix: (to, amount, note) => { const r = E.bank.pix('me', to, amount, note); E.achieve('first_pix'); return r; },
    payInvoice: (amount) => E.bank.payInvoice(amount),
    askRaise: (amount) => E.bank.askRaise(amount),
    deposit: (amount) => E.bank.deposit('me', amount),
    withdraw: (amount) => E.bank.withdraw('me', amount),
    loanQuote: (amount, months) => ({ ...E.bank.quote(amount, months), limit: E.bank.loanLimit() }),
    borrow: (amount, months) => E.bank.borrow('me', amount, months),
    prepay: (id) => E.bank.prepay(id),
    setBillsOnCard: (on) => { S.settings.billsOnCard = !!on; return { billsOnCard: S.settings.billsOnCard }; },
    toggleSub: (id, on) => E.life.toggleSub(id, on),
    payDebts: () => E.life.payDebts(),
    order: (d) => E.broker.place('me', d),
    cancelOrder: (id) => E.broker.cancel('me', id),
    portfolio: () => E.broker.portfolio('me'),
    assets: () => E.broker.assets(),
    history: (symbol, range) => E.prices.history(symbol, range),
    quote: (symbol) => E.prices.quoteOf(symbol),
    leaderboard: () => E.broker.leaderboard(),
    dashboard: () => E.report.dashboard(),
    chars, err
  };
}
