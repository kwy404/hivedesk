// The Favo brokerage (simulation, fictional money, never real orders and never linked to a real broker).
// Market, limit and stop orders, fees by tier, simplified Brazilian taxes on gains closed each month,
// simulated dividends, positions with average cost, P&L, the leaderboard, characters investing by
// personality (and posting about it), and the in-world token that pumps and then crashes.
import { round2, DAY, dayOf, monthOf, monthNum, dom } from './util.js';
import { CATALOG, infoOf, isWorld } from './prices.js';
import { TIERS, err } from './bank.js';
import { monthTax, dividendWithholding, NOTE as TAX_NOTE } from './taxes.js';

export const B3_FEE = 0.0003;
export const FX_SPREAD = 0.01;
export const NOT_ADVICE = 'Simulacao com dinheiro ficticio: nao e recomendacao de investimento e nenhuma ordem real e enviada.';
export const TOKEN = 'W:FOMO';

/** Which classes accept fractions of a unit. */
const FRACTIONAL = new Set(['us', 'crypto', 'fx', 'tesouro', 'token']);

/** Strategy names by what the character sheet says. */
export const STRATEGIES = {
  degen: { symbols: [TOKEN, 'BTC', 'SOL', 'ETH'], share: 0.6, activity: 0.5, panic: 0.7 },
  bonds: { symbols: ['TESOURO:Selic 2031', 'TESOURO:IPCA+ 2035'], share: 0.3, activity: 0.08, panic: 0 },
  tech: { symbols: ['NVDA', 'MSFT', 'AAPL'], share: 0.4, activity: 0.2, panic: 0.2 },
  gold: { symbols: ['GOLD11.SA'], share: 0.5, activity: 0.12, panic: 0.1 },
  hype: { symbols: ['TSLA', TOKEN, 'SOL', 'MGLU3.SA'], share: 0.35, activity: 0.3, panic: 0.6 },
  income: { symbols: ['MXRF11.SA', 'HGLG11.SA', 'KNRI11.SA', 'ITUB4.SA'], share: 0.3, activity: 0.1, panic: 0.1 },
  index: { symbols: ['BOVA11.SA', 'IVVB11.SA'], share: 0.3, activity: 0.06, panic: 0.05 },
  news: { symbols: ['PETR4.SA', 'VALE3.SA', 'ITUB4.SA', 'BBAS3.SA'], share: 0.3, activity: 0.25, panic: 0.4 }
};

/** Picks a strategy from a character sheet (archetype, job, bio) and personality traits. */
export function strategyFor(c = {}) {
  const s = `${c.archetype || ''} ${c.job || ''} ${c.bio || ''} ${c.handle || ''}`.toLowerCase();
  if (/financ|trader|\bbro\b|cripto|crypto|invest/.test(s)) return 'degen';
  if (/grump|ranzinza|velho|old ?man|aposentad|retired|idoso/.test(s)) return 'bonds';
  if (/rust/.test(s)) return 'tech';
  if (/conspir|simula|matrix|glitch/.test(s)) return 'gold';
  if (/gamer|meme|anime|vibe/.test(s)) return 'hype';
  if (/news|jornal|journal/.test(s)) return 'news';
  if (/philosoph|filosof/.test(s)) return 'index';
  if (/program|dev|coder|engineer/.test(s)) return 'tech';
  const t = c.traits || {};
  if ((t.o ?? 0.5) > 0.7 && (t.c ?? 0.5) < 0.4) return 'hype';
  if ((t.c ?? 0.5) > 0.7) return 'income';
  return 'index';
}

export function createBroker(E) {
  const { S, L, now, rng, prices } = E;
  const clsOf = (symbol) => (symbol === TOKEN ? 'token' : isWorld(symbol) ? 'world' : infoOf(symbol)?.cls);
  const taxClass = (cls) => (cls === 'token' ? 'crypto' : cls === 'tesouro' ? 'tesouro' : cls);

  /** Fees of an order of `value` F$ for a wallet. */
  const fees = (w, cls, value) => {
    const tier = TIERS[w.tier] || TIERS.favo;
    if (cls === 'crypto' || cls === 'token') return round2(value * tier.cryptoSpread);
    if (cls === 'us' || cls === 'fx') return round2(value * FX_SPREAD);
    if (cls === 'tesouro') return 0;
    return round2(tier.brokerFee + value * B3_FEE);
  };

  const normQty = (cls, q) => {
    const n = Number(q) || 0;
    if (FRACTIONAL.has(cls)) return Math.floor(n * 1e6) / 1e6;
    return Math.floor(n);
  };

  /** Places an order; market orders fill now, others wait for the price. */
  const place = (id, { side, symbol, qty, type = 'market', limit = null, stop = null, silent = false }) => {
    const w = L.wallet(id);
    const cls = clsOf(symbol);
    if (!cls || cls === 'index') throw err('unknown_asset');
    if (isWorld(symbol) && S.world[symbol]?.delisted) throw err('delisted');
    if (side !== 'buy' && side !== 'sell') throw err('bad_side');
    qty = normQty(cls, qty);
    if (!(qty > 0)) throw err('bad_qty');
    if (side === 'sell' && (w.pf.positions[symbol]?.qty || 0) < qty - 1e-9) throw err('no_position');
    if (type === 'limit' && !(Number(limit) > 0)) throw err('bad_price');
    if (type === 'stop' && !(Number(stop) > 0)) throw err('bad_price');
    const o = { id: `o${now().toString(36)}${Math.floor(rng() * 1e6).toString(36)}`, at: now(), side, symbol, cls, qty, type, limit: limit && Number(limit), stop: stop && Number(stop), status: 'open', silent };
    w.pf.orders.push(o);
    if (w.pf.orders.length > 300) w.pf.orders.splice(0, w.pf.orders.length - 300);
    if (type === 'market') fill(w, o, prices.priceOf(symbol));
    else tryFill(w, o);
    return o;
  };

  /** Fills an order at a price when the wallet can pay; otherwise rejects it. */
  const fill = (w, o, price) => {
    if (!(price > 0)) { o.status = 'rejected'; o.reason = 'no_price'; return o; }
    const value = round2(o.qty * price);
    const fee = fees(w, o.cls, value);
    const pos = w.pf.positions[o.symbol];
    if (o.side === 'buy') {
      if (w.balance < value + fee) { o.status = 'rejected'; o.reason = 'no_funds'; return o; }
      L.move(w.id, -(value + fee), 'invest_buy', { symbol: o.symbol, qty: o.qty, price, fee });
      const p = pos || (w.pf.positions[o.symbol] = { symbol: o.symbol, cls: o.cls, qty: 0, avg: 0, cost: 0, firstAt: now() });
      p.cost = round2(p.cost + value + fee);
      p.qty = round2x(p.qty + o.qty);
      p.avg = p.cost / p.qty;
      p.lastBuyDay = dayOf(now());
    } else {
      const p = pos;
      if (!p || p.qty < o.qty - 1e-9) { o.status = 'rejected'; o.reason = 'no_position'; return o; }
      const costPart = round2(p.avg * o.qty);
      const gain = round2(value - fee - costPart);
      const daytrade = p.lastBuyDay === dayOf(now());
      p.qty = round2x(p.qty - o.qty);
      p.cost = round2(p.cost - costPart);
      if (p.qty <= 1e-9) delete w.pf.positions[o.symbol];
      L.move(w.id, value - fee, 'invest_sell', { symbol: o.symbol, qty: o.qty, price, fee, gain });
      o.gain = gain;
      w.pf.trades.push({ at: now(), m: monthOf(now()), symbol: o.symbol, cls: taxClass(o.cls), sale: value, gain, daytrade, fixed: o.cls === 'tesouro' });
      if (w.pf.trades.length > 2000) w.pf.trades.splice(0, w.pf.trades.length - 2000);
    }
    o.status = 'filled'; o.price = price; o.fee = fee; o.filledAt = now();
    E.emit('chirp.money', { who: w.id, order: o });
    if (w.id === 'me') E.achieve?.('first_trade');
    return o;
  };
  const round2x = (x) => Math.round(x * 1e6) / 1e6;

  /** Checks a waiting order against the current price. */
  const tryFill = (w, o) => {
    const price = prices.priceOf(o.symbol);
    if (!(price > 0) || o.status !== 'open') return o;
    if (o.type === 'limit') {
      if (o.side === 'buy' && price <= o.limit) return fill(w, o, price);
      if (o.side === 'sell' && price >= o.limit) return fill(w, o, price);
    } else if (o.type === 'stop') {
      if (o.side === 'sell' && price <= o.stop) return fill(w, o, price);
      if (o.side === 'buy' && price >= o.stop) return fill(w, o, price);
    }
    return o;
  };
  const cancel = (id, orderId) => {
    const o = L.wallet(id).pf.orders.find((x) => x.id === orderId && x.status === 'open');
    if (!o) throw err('not_found');
    o.status = 'cancelled';
    return o;
  };
  const matchAll = () => {
    for (const w of Object.values(S.wallets)) for (const o of w.pf.orders) if (o.status === 'open') tryFill(w, o);
  };

  /** Positions with market value and P&L. */
  const portfolio = (id) => {
    const w = L.wallet(id);
    const rows = Object.values(w.pf.positions).map((p) => {
      const price = prices.priceOf(p.symbol) || 0;
      const value = round2(p.qty * price);
      return { ...p, price, value, pnl: round2(value - p.cost), pnlPct: p.cost ? round2((value / p.cost - 1) * 100) : 0 };
    });
    const value = round2(rows.reduce((s, r) => s + r.value, 0));
    const cost = round2(rows.reduce((s, r) => s + r.cost, 0));
    const realized = round2(w.pf.trades.reduce((s, t) => s + t.gain, 0));
    const dividends = round2((S.statements[id] || []).filter((e) => e.cat === 'dividend').reduce((s, e) => s + e.amount, 0));
    return { rows, value, cost, pnl: round2(value - cost), pnlPct: cost ? round2((value / cost - 1) * 100) : 0, realized, dividends, orders: w.pf.orders.slice(-60).reverse(), taxes: w.pf.taxes.slice(-24).reverse(), carried: w.pf.carried, taxNote: TAX_NOTE, notAdvice: NOT_ADVICE };
  };
  const portfolioValue = (id) => {
    const w = S.wallets[id];
    if (!w) return 0;
    return round2(Object.values(w.pf.positions).reduce((s, p) => s + p.qty * (prices.priceOf(p.symbol) || 0), 0));
  };

  /** Month close: income tax on the month's gains (paid like a DARF), losses carried. */
  const closeMonthTaxes = (w, month) => {
    const sales = w.pf.trades.filter((t) => t.m === month);
    if (!sales.length) return null;
    const fixed = sales.filter((t) => t.fixed);
    const variable = sales.filter((t) => !t.fixed);
    const r = monthTax(variable, w.pf.carried);
    // Tesouro: regressive table on the gain (simplified to the 22.5% to 15% by holding time of the position).
    const fixedTax = round2(fixed.reduce((s, t) => s + Math.max(0, t.gain) * 0.175, 0));
    w.pf.carried = r.carried;
    const due = round2(r.due + fixedTax);
    const entry = { month, due, lines: r.lines, fixedTax };
    w.pf.taxes.push(entry);
    if (due > 0) {
      L.move(w.id, -due, 'tax', { kind: 'darf', month });
      if (w.id === 'me') L.notify('me', 'favo.n.darf', { amount: due, month });
    }
    return entry;
  };

  /** Simulated dividends: FIIs every month, stocks each quarter, on day 15. */
  const payDividends = (w) => {
    const at = now();
    if (dom(at) !== 15) return;
    const quarter = [3, 6, 9, 12].includes(monthNum(at));
    for (const p of Object.values(w.pf.positions)) {
      const info = infoOf(p.symbol);
      if (!info?.dy) continue;
      if (info.cls !== 'fii' && !(quarter && (info.cls === 'stock' || info.cls === 'us'))) continue;
      const per = (prices.priceOf(p.symbol) || 0) * info.dy / (info.cls === 'fii' ? 12 : 4);
      const amount = round2(per * p.qty);
      if (amount < 0.01) continue;
      const m = monthOf(at);
      const key = `${m}:${p.symbol}`;
      const wh = info.cls === 'stock' ? dividendWithholding(amount, w.pf.divMonth[key] || 0) : 0;
      w.pf.divMonth[key] = round2((w.pf.divMonth[key] || 0) + amount);
      L.move(w.id, amount - wh, 'dividend', { symbol: p.symbol, qty: p.qty, withheld: wh, simulated: true });
    }
    const keys = Object.keys(w.pf.divMonth);
    if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete w.pf.divMonth[k];
  };

  /* ---------- the in-world token ---------- */
  const ensureToken = (ownerId) => {
    if (S.world[TOKEN]) return S.world[TOKEN];
    const t = prices.listWorld(TOKEN, { name: 'FomoCoin', kind: 'token', price: 0.1, owner: ownerId || null, shares: 1e9 });
    S.tokenLife = { phase: 'pump', since: dayOf(now()), pumpDays: rng.int(12, 24) };
    E.worldNews?.('token_launch', { symbol: TOKEN, owner: ownerId });
    return t;
  };
  /** One sim day of the token: hype, then the crash, then a slow bleed (only world events move it). */
  const tokenDay = () => {
    const life = S.tokenLife;
    if (!life || !S.world[TOKEN]) return;
    const days = dayOf(now()) - life.since;
    if (life.phase === 'pump') {
      prices.moveWorld(TOKEN, 0.05 + rng() * 0.3, 'hype');
      if (days >= life.pumpDays) {
        life.phase = 'crash'; life.since = dayOf(now());
        prices.moveWorld(TOKEN, -0.82 - rng() * 0.1, 'rugpull');
        E.worldNews?.('token_crash', { symbol: TOKEN, owner: S.world[TOKEN].owner });
      }
    } else if (life.phase === 'crash') {
      prices.moveWorld(TOKEN, -0.04 + rng.normal() * 0.06, 'bleed');
      if (S.world[TOKEN].price < 0.001) { life.phase = 'dead'; S.world[TOKEN].delisted = true; }
    }
  };

  /* ---------- characters investing ---------- */
  const characterDay = (c) => {
    const w = L.wallet(c.id);
    const st = STRATEGIES[w.strategy || (w.strategy = strategyFor(c))] || STRATEGIES.index;
    // Panic: a held asset that fell hard today.
    for (const p of Object.values(w.pf.positions)) {
      const q = prices.quoteOf(p.symbol);
      if (q?.changePct != null && q.changePct <= -10 && rng.chance(st.panic)) {
        const o = place(c.id, { side: 'sell', symbol: p.symbol, qty: p.qty, silent: true });
        if (o.status === 'filled') E.tradePost?.(c, o, 'panic');
        return;
      }
    }
    if (!rng.chance(st.activity)) return;
    const symbol = rng.pick(st.symbols.filter((s) => !isWorld(s) || (S.world[s] && !S.world[s].delisted)));
    if (!symbol) return;
    const price = prices.priceOf(symbol);
    if (!(price > 0)) return;
    const held = w.pf.positions[symbol];
    if (held && rng.chance(0.35)) {
      const o = place(c.id, { side: 'sell', symbol, qty: clsOf(symbol) === 'stock' ? Math.max(1, Math.floor(held.qty / 2)) : held.qty / 2, silent: true });
      if (o.status === 'filled') E.tradePost?.(c, o, o.gain >= 0 ? 'gain' : 'loss');
      return;
    }
    const budget = w.balance * st.share * (0.3 + rng() * 0.7);
    const qty = budget / (price * 1.01);
    if (!(budget > 20)) return;
    const o = place(c.id, { side: 'buy', symbol, qty, silent: true });
    if (o.status === 'filled') E.tradePost?.(c, o, 'buy');
  };

  /** The investing leaderboard: everyone by return and by net worth. */
  const leaderboard = () => Object.values(S.wallets).map((w) => {
    const pv = portfolioValue(w.id);
    const cost = Object.values(w.pf.positions).reduce((s, p) => s + p.cost, 0);
    const realized = w.pf.trades.reduce((s, t) => s + t.gain, 0);
    const base = cost + Math.max(0, -realized) || 1;
    return { id: w.id, invested: round2(pv), pnl: round2(pv - cost + realized), returnPct: round2(((pv - cost + realized) / base) * 100), worth: E.report?.netWorth?.(w.id)?.total ?? round2(w.balance + pv), strategy: w.strategy };
  }).filter((x) => x.invested > 0 || x.pnl !== 0 || x.id === 'me').sort((a, b) => b.pnl - a.pnl);

  /** Everything tradeable now, with prices and sources. */
  const assets = () => {
    const real = CATALOG.map((x) => prices.quoteOf(x.symbol));
    const world = Object.keys(S.world).map((s) => prices.quoteOf(s));
    return { real, world, online: !!S.pricesOnline, notAdvice: NOT_ADVICE };
  };

  const symbolsInUse = () => {
    const set = new Set();
    for (const w of Object.values(S.wallets)) {
      for (const s of Object.keys(w.pf.positions)) set.add(s);
      for (const o of w.pf.orders) if (o.status === 'open') set.add(o.symbol);
    }
    return [...set];
  };

  return { place, cancel, fill, tryFill, matchAll, fees, portfolio, portfolioValue, closeMonthTaxes, payDividends, ensureToken, tokenDay, characterDay, leaderboard, assets, symbolsInUse, clsOf };
}
