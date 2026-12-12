// Prices for the Favo brokerage. Real assets come from src/markets (live quotes and history) when it is
// present and online; offline, or without that module, the last known price is used and marked frozen
// (`stale: true`), with built-in reference prices the first time. In-world assets (character company shares
// listed on the world exchange and the in-world token) only move with world events, never with real markets.
import { round2, DAY, hash, makeRng } from './util.js';

/** Tradeable real assets: class, currency and a reference price used only when no quote was ever fetched. */
export const CATALOG = [
  { symbol: 'PETR4.SA', cls: 'stock', cur: 'BRL', ref: 37.5, dy: 0.12, sector: 'energy' },
  { symbol: 'VALE3.SA', cls: 'stock', cur: 'BRL', ref: 58.2, dy: 0.08, sector: 'mining' },
  { symbol: 'ITUB4.SA', cls: 'stock', cur: 'BRL', ref: 36.8, dy: 0.07, sector: 'finance' },
  { symbol: 'BBAS3.SA', cls: 'stock', cur: 'BRL', ref: 22.4, dy: 0.09, sector: 'finance' },
  { symbol: 'WEGE3.SA', cls: 'stock', cur: 'BRL', ref: 44.9, dy: 0.02, sector: 'industry' },
  { symbol: 'MGLU3.SA', cls: 'stock', cur: 'BRL', ref: 9.1, dy: 0, sector: 'retail' },
  { symbol: 'HGLG11.SA', cls: 'fii', cur: 'BRL', ref: 158, dy: 0.1, sector: 'logistics' },
  { symbol: 'MXRF11.SA', cls: 'fii', cur: 'BRL', ref: 9.4, dy: 0.12, sector: 'paper' },
  { symbol: 'KNRI11.SA', cls: 'fii', cur: 'BRL', ref: 139, dy: 0.09, sector: 'offices' },
  { symbol: 'BOVA11.SA', cls: 'etf', cur: 'BRL', ref: 128, dy: 0, sector: 'index' },
  { symbol: 'IVVB11.SA', cls: 'etf', cur: 'BRL', ref: 355, dy: 0, sector: 'index' },
  { symbol: 'GOLD11.SA', cls: 'etf', cur: 'BRL', ref: 17.8, dy: 0, sector: 'gold' },
  { symbol: 'AAPL', cls: 'us', cur: 'USD', ref: 232, dy: 0.005, sector: 'tech' },
  { symbol: 'MSFT', cls: 'us', cur: 'USD', ref: 470, dy: 0.008, sector: 'tech' },
  { symbol: 'NVDA', cls: 'us', cur: 'USD', ref: 178, dy: 0, sector: 'tech' },
  { symbol: 'TSLA', cls: 'us', cur: 'USD', ref: 390, dy: 0, sector: 'tech' },
  { symbol: 'BTC', cls: 'crypto', cur: 'USD', ref: 92000, dy: 0, sector: 'crypto' },
  { symbol: 'ETH', cls: 'crypto', cur: 'USD', ref: 3100, dy: 0, sector: 'crypto' },
  { symbol: 'SOL', cls: 'crypto', cur: 'USD', ref: 140, dy: 0, sector: 'crypto' },
  { symbol: 'USDBRL', cls: 'fx', cur: 'BRL', ref: 5.4, dy: 0, sector: 'fx' },
  { symbol: 'EURBRL', cls: 'fx', cur: 'BRL', ref: 6.3, dy: 0, sector: 'fx' },
  { symbol: 'TESOURO:Selic 2031', cls: 'tesouro', cur: 'BRL', ref: 17250, dy: 0, sector: 'bonds', accrue: true },
  { symbol: 'TESOURO:IPCA+ 2035', cls: 'tesouro', cur: 'BRL', ref: 2380, dy: 0, sector: 'bonds', accrue: true }
];
/** View only (charts, not tradeable). */
export const INDEXES = [{ symbol: '^BVSP', cls: 'index', cur: 'BRL', ref: 158000 }];
const BY = new Map([...CATALOG, ...INDEXES].map((x) => [x.symbol, x]));
export const infoOf = (symbol) => BY.get(symbol) || null;
export const isWorld = (symbol) => String(symbol).startsWith('W:');

/** A dated series of closes made from a seed, used only to draw a chart when no real history exists. */
export function illustrativeHistory(symbol, last, days = 180, at = Date.now()) {
  const rng = makeRng(hash(symbol));
  const vol = infoOf(symbol)?.cls === 'crypto' ? 0.035 : 0.014;
  const back = [last];
  for (let i = 1; i < days; i++) back.push(back[i - 1] / (1 + vol * rng.normal()));
  return back.reverse().map((c, i) => ({ t: at - (days - 1 - i) * DAY, c: round2(c) }));
}

/**
 * @param {object} E economy context: { S, now, markets?, cdi }
 */
export function createPrices(E) {
  const { S, now } = E;
  const fx = () => S.prices.USDBRL?.price || 5.4;

  /** Price in F$ (real assets in other currencies converted at the dollar rate). */
  const priceOf = (symbol) => {
    if (isWorld(symbol)) return S.world[symbol]?.price ?? null;
    const p = S.prices[symbol];
    const info = infoOf(symbol);
    let price = p?.price ?? info?.ref ?? null;
    if (price == null) return null;
    if (info?.accrue && !p?.live) price = accrued(symbol, price);
    return round2((p?.cur || info?.cur) === 'USD' ? price * fx() : price);
  };
  // Treasury bonds offline grow with the CDI from the first day they were priced.
  const accrued = (symbol, base) => {
    const p = (S.prices[symbol] ||= { price: base, at: now(), source: 'reference', stale: true });
    const days = Math.max(0, (now() - p.at) / DAY);
    return base * (1 + E.cdi()) ** (days / 365);
  };

  /** Refreshes quotes of the given symbols from src/markets; on failure keeps the last price, marked stale. */
  const refresh = async (symbols) => {
    const list = [...new Set(symbols.filter((s) => !isWorld(s)).concat('USDBRL'))];
    if (!E.markets?.quote) {
      for (const s of list) if (!S.prices[s]) S.prices[s] = { price: infoOf(s)?.ref ?? 0, cur: infoOf(s)?.cur, at: now(), source: 'reference', stale: true };
      return { online: false };
    }
    let online = false;
    await Promise.all(list.map(async (s) => {
      try {
        const q = await E.markets.quote(s);
        if (q && Number.isFinite(q.price)) {
          S.prices[s] = { price: q.price, cur: q.currency || infoOf(s)?.cur, name: q.name, change: q.change, changePct: q.changePct, at: q.at || Date.now(), source: q.source || 'markets', stale: !!q.stale, delayMin: q.delayMin, live: !q.stale };
          if (!q.stale) online = true;
        }
      } catch {
        if (S.prices[s]) S.prices[s].stale = true;
        else S.prices[s] = { price: infoOf(s)?.ref ?? 0, cur: infoOf(s)?.cur, at: now(), source: 'reference', stale: true };
      }
    }));
    S.pricesOnline = online;
    return { online };
  };

  /** History for charts: [{ t, c }] in F$, with where it came from. */
  const history = async (symbol, range = '6m') => {
    if (isWorld(symbol)) {
      const w = S.world[symbol];
      return { points: (w?.hist || []).map((x) => ({ t: x.t, c: x.c })), source: 'world', stale: false };
    }
    const mult = (S.prices[symbol]?.cur || infoOf(symbol)?.cur) === 'USD' ? fx() : 1;
    if (E.markets?.history) {
      try {
        const h = await E.markets.history(symbol, range);
        if (Array.isArray(h) && h.length > 5) return { points: h.map((x) => ({ t: x.t, c: round2(x.c * mult), v: x.v })), source: 'markets', stale: !!S.prices[symbol]?.stale };
      } catch { /* falls back below */ }
    }
    const days = { '1d': 2, '5d': 5, '1m': 30, '6m': 180, '1y': 365, '5y': 1825 }[range] || 180;
    return { points: illustrativeHistory(symbol, priceOf(symbol) || 1, Math.max(30, days), now()), source: 'illustrative', stale: true };
  };

  /** Quote shown in lists. */
  const quoteOf = (symbol) => {
    if (isWorld(symbol)) {
      const w = S.world[symbol];
      if (!w) return null;
      const prev = w.hist.length > 1 ? w.hist[w.hist.length - 2].c : w.price;
      return { symbol, name: w.name, cls: 'world', kind: w.kind, price: w.price, changePct: prev ? round2((w.price / prev - 1) * 100) : 0, source: 'world', stale: false, delisted: !!w.delisted };
    }
    const info = infoOf(symbol);
    const p = S.prices[symbol] || {};
    return { symbol, name: p.name || symbol, cls: info?.cls, price: priceOf(symbol), native: p.price ?? info?.ref, cur: p.cur || info?.cur, changePct: p.changePct ?? null, source: p.source || 'reference', stale: p.stale !== false, at: p.at || null, delayMin: p.delayMin };
  };

  /* ---------- the world exchange ---------- */
  const listWorld = (symbol, { name, kind, price, owner = null, shares = 1e6 }) => {
    const at = now();
    S.world[symbol] = { symbol, name, kind, price: round2(price), owner, shares, listedAt: at, hist: [{ t: at, c: round2(price) }], news: [] };
    return S.world[symbol];
  };
  /** Moves a world asset by a percentage because of an event; keeps the history. */
  const moveWorld = (symbol, pct, reason) => {
    const w = S.world[symbol];
    if (!w || w.delisted) return null;
    w.price = Math.max(0.0001, Math.round(w.price * (1 + pct) * 10000) / 10000);
    const t = now();
    const last = w.hist[w.hist.length - 1];
    if (last && Math.floor(last.t / DAY) === Math.floor(t / DAY)) last.c = w.price; else w.hist.push({ t, c: w.price });
    if (w.hist.length > 800) w.hist.splice(0, w.hist.length - 800);
    if (reason) { w.news.push({ at: t, pct: round2(pct * 100), reason }); if (w.news.length > 40) w.news.shift(); }
    return w;
  };

  return { priceOf, refresh, history, quoteOf, listWorld, moveWorld, fx };
}
