// Markets and finance, live, from free public sources with no key (src/markets/sources.js), cached on disk.
//   createMarkets({ home, fetch, now }) -> { quote, history, convert, search, rates, tesouro, ... }
//   quote(symbol)          -> { symbol, name, price, currency, change, changePct, at, source, sourceUrl, delayMin, stale, kind, ... }
//   history(symbol, range) -> [{ t, o, h, l, c, v }]   range: '1d' | '5d' | '1m' | '3m' | '6m' | 'ytd' | '1y' | '5y'
//   convert(amount, from, to, { ptax? }) -> { amount, from, to, rate, value, at, source, delayMin, stale }
//   search(q)              -> [{ symbol, name, kind, exchange }]
// Symbols: 'PETR4.SA' (or 'PETR4'), 'AAPL', '^BVSP', 'BTC' (or 'BTCBRL'), 'USDBRL', 'SELIC', 'CDI', 'IPCA', 'POUPANCA',
// 'TESOURO:<name>' (like 'TESOURO:IPCA+ 2035'), 'GOLD', 'OIL'.
// Offline (or a source that fails): the last cached value comes back with stale: true. With nothing cached the
// error keeps its code ('offline', 'not_found', 'bad_data', 'busy').
import fs from 'node:fs';
import path from 'node:path';
import * as S from './sources.js';
import { parseSymbol, searchCatalog, COINS, FIAT, fold } from './symbols.js';

export { parseSymbol, searchCatalog };
export const DISCLAIMER = 'informacao, nao recomendacao de investimento';

/** How long an answer counts as fresh. */
export const TTL = Object.freeze({
  quote: 60e3, crypto: 90e3, fx: 5 * 60e3, rate: 6 * 3600e3, tesouro: 3 * 3600e3, search: 24 * 3600e3,
  history: { '1d': 2 * 60e3, '5d': 10 * 60e3, '1m': 3600e3, '3m': 3 * 3600e3, '6m': 6 * 3600e3, ytd: 6 * 3600e3, '1y': 12 * 3600e3, '5y': 24 * 3600e3, max: 24 * 3600e3 }
});
export const RANGES = Object.freeze(['1d', '5d', '1m', '3m', '6m', 'ytd', '1y', '5y']);
const RANGE_MS = { '1d': 1, '5d': 7, '1m': 31, '3m': 92, '6m': 183, '1y': 366, '5y': 1827, max: 3650 };
const fail = (code, message) => Object.assign(new Error(message), { code });

/** A cache that keeps old entries (for offline answers) and knows how old each one is. Saved to a JSON file. */
export function createStaleCache({ file = null, now = Date.now, max = 500 } = {}) {
  let map = new Map();
  if (file) { try { map = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))); } catch { /* empty */ } }
  let timer = null;
  const save = () => {
    if (!file || timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(map))); fs.renameSync(`${file}.tmp`, file); } catch { /* a cache */ }
    }, 300);
    timer.unref?.();
  };
  return {
    /** { value, age } or null */
    get(key) { const e = map.get(key); return e ? { value: e.value, age: now() - e.savedAt } : null; },
    set(key, value) {
      map.delete(key);
      map.set(key, { value, savedAt: now() });
      while (map.size > max) map.delete(map.keys().next().value);
      save();
      return value;
    },
    flush() { if (!file) return; clearTimeout(timer); timer = null; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(Object.fromEntries(map))); } catch { /* a cache */ } },
    clear() { map.clear(); save(); },
    get size() { return map.size; }
  };
}

/**
 * @param {{ home?: string|null, fetch?: typeof fetch, now?: () => number, polite?: boolean }} [o]
 */
export function createMarkets(o = {}) {
  const now = o.now || Date.now;
  const dir = o.home ? path.join(o.home, 'markets') : null;
  const cache = createStaleCache({ file: dir ? path.join(dir, 'cache.json') : null, now });
  const f = o.polite === false ? (o.fetch || globalThis.fetch) : S.politeFetch(o.fetch || globalThis.fetch, { now });
  const net = (signal) => ({ fetch: f, signal, now });
  const inflight = new Map();

  /** Fresh from the cache, else fetched (sharing a call in flight), else the stale copy. */
  async function cached(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && hit.age < ttl) return { value: hit.value, stale: false };
    let p = inflight.get(key);
    if (!p) {
      p = (async () => cache.set(key, await fn()))();
      inflight.set(key, p);
      p.finally(() => inflight.delete(key)).catch(() => {});
    }
    try { return { value: await p, stale: false }; } catch (err) {
      if (hit) return { value: hit.value, stale: true, error: err.code || 'failed' };
      throw err;
    }
  }

  /** Tries each source in order; the first that answers wins. */
  async function first(fns) {
    let first = null;
    for (const fn of fns) {
      try { return await fn(); } catch (err) {
        if (err?.code === 'stopped') throw err;
        if (err?.code !== 'skip' && !first) first = err;
      }
    }
    throw first || fail('not_found', 'no source');
  }

  async function tesouroAll(signal) {
    return cached('tesouro:rows', TTL.tesouro, () => S.tesouroRows(net(signal)));
  }

  /** Tesouro titles of the latest day: [{ name, title, maturity, buyRate, sellRate, buyPrice, sellPrice, date }]. */
  async function tesouro({ signal } = {}) {
    const { value: rows, stale } = await tesouroAll(signal);
    const day = Math.max(...rows.map((r) => r.date));
    const list = rows.filter((r) => r.date === day).map((r) => ({ ...r, name: S.tesouroName(r) }))
      .sort((a, b) => (a.title === b.title ? Date.parse(a.maturity.split('/').reverse().join('-')) - Date.parse(b.maturity.split('/').reverse().join('-')) : a.title < b.title ? -1 : 1));
    return { list, at: new Date(day).toISOString(), source: S.SOURCES.tesouro.name, sourceUrl: S.SOURCES.tesouro.url, stale };
  }

  /** The Tesouro title that best matches a name ("ipca+ 2035", "selic 2029", "prefixado"). */
  function matchTesouro(list, q) {
    const words = fold(q).replace(/^tesouro\s*/, '').split(/\s+/).filter(Boolean);
    const year = words.find((w) => /^\d{4}$/.test(w));
    const kindWords = words.filter((w) => w !== year);
    const score = (r) => {
      const n = fold(r.name);
      let s = 0;
      for (const w of kindWords) if (n.includes(w)) s += 2;
      if (year && n.endsWith(year)) s += 3;
      if (!/juros semestrais|renda\+|educa\+/.test(n)) s += 0.5;
      return s;
    };
    const best = [...list].sort((a, b) => score(b) - score(a))[0];
    if (!best || (kindWords.length && score(best) < 2)) throw fail('not_found', `no Tesouro title like ${q}`);
    return best;
  }

  /**
   * The current value of a symbol.
   * @param {string} symbol
   * @param {{ signal?: AbortSignal }} [ctx]
   */
  async function quote(symbol, ctx = {}) {
    const p = parseSymbol(symbol);
    const n = net(ctx.signal);
    if (p.kind === 'rate') {
      const alt = {
        SELIC: () => S.copomSelic(n),
        CDI: async () => { const x = await S.copomSelic(n); return { ...x, price: Math.round((x.price - 0.1) * 100) / 100, name: S.SGS.CDI.name, estimated: true }; },
        IPCA: () => S.ibgeIpca(n)
      }[p.symbol];
      const r = await cached(`q:${p.symbol}`, TTL.rate, () => first([() => S.sgsLatest(p.symbol, n), ...(alt ? [alt] : [])]));
      return { symbol: p.symbol, kind: 'rate', currency: '%', ...r.value, stale: r.stale };
    }
    if (p.kind === 'tesouro') {
      const t = await tesouro(ctx);
      const r = matchTesouro(t.list, p.query);
      return {
        symbol: `TESOURO:${r.name}`, kind: 'tesouro', name: r.name, price: r.buyPrice ?? r.basePrice, currency: 'BRL', rate: r.buyRate, sellRate: r.sellRate, sellPrice: r.sellPrice,
        maturity: r.maturity, change: null, changePct: null, at: new Date(r.date).toISOString(), source: t.source, sourceUrl: t.sourceUrl, delayMin: 0, stale: t.stale
      };
    }
    if (p.kind === 'crypto') {
      const r = await cached(`q:${p.symbol}`, TTL.crypto, () => first([
        () => S.coingeckoQuote(p.coin, p.vs, n),
        async () => (await S.yahooChart(p.yahoo, '1d', n)).quote
      ]));
      return { ...r.value, symbol: p.symbol, kind: 'crypto', name: p.name, currency: p.vs, stale: r.stale };
    }
    if (p.kind === 'fx') {
      const r = await cached(`q:${p.symbol}`, TTL.fx, () => first([
        async () => (await S.yahooChart(p.yahoo, '1d', n)).quote,
        async () => {
          if (p.to !== 'BRL' || !S.PTAX.includes(p.from)) throw fail('skip', 'no PTAX');
          const x = await S.ptax(p.from, n);
          return { price: x.sell, change: x.prevSell != null ? x.sell - x.prevSell : null, changePct: x.prevSell ? ((x.sell - x.prevSell) / x.prevSell) * 100 : null, at: x.at, source: x.source, sourceUrl: x.sourceUrl, delayMin: 0, bulletin: x.kind };
        },
        async () => { const x = await S.frankfurterLatest(p.from, p.to, n); return { price: x.rate, change: null, changePct: null, at: x.at, source: x.source, sourceUrl: x.sourceUrl, delayMin: 0 }; }
      ]));
      return { ...r.value, symbol: p.symbol, kind: 'fx', name: `${p.from}/${p.to}`, currency: p.to, stale: r.stale };
    }
    // stocks, ETFs, FIIs, indexes, commodities
    const r = await cached(`q:${p.symbol}`, TTL.quote, () => first([
      async () => (await S.yahooChart(p.yahoo, '1d', n)).quote,
      async () => { if (!/\.SA$/.test(p.yahoo)) throw fail('skip', 'brapi is for B3'); return S.brapiQuote(p.yahoo, n); }
    ]));
    return { ...r.value, symbol: p.symbol, kind: p.kind === 'stock' && /^\^/.test(p.symbol) ? 'index' : p.kind, ...(p.name ? { name: p.name } : {}), stale: r.stale };
  }

  /**
   * Candles of a symbol over a range, oldest first.
   * @returns {Promise<Array<{t:number,o:number,h:number,l:number,c:number,v:number}> & { source?: string, stale?: boolean }>}
   */
  async function history(symbol, range = '1m', ctx = {}) {
    const rg = RANGES.includes(range) ? range : range === 'max' ? 'max' : '1m';
    const p = parseSymbol(symbol);
    const n = net(ctx.signal);
    const end = now();
    const start = end - RANGE_MS[rg === 'ytd' ? '1y' : rg] * 86400e3;
    let fns;
    if (p.kind === 'rate') {
      const code = S.SGS[p.symbol].code;
      fns = [async () => {
        const from = rg === '1d' || rg === '5d' ? end - 40 * 86400e3 : start;
        const list = await S.sgsSeries(code, from, end, n);
        return { source: S.SOURCES.sgs.name, candles: list.map((x) => ({ t: x.t, o: x.value, h: x.value, l: x.value, c: x.value, v: 0 })) };
      }];
    } else if (p.kind === 'tesouro') {
      fns = [async () => {
        const { value: rows } = await tesouroAll(ctx.signal);
        const latest = rows.filter((r) => r.date === Math.max(...rows.map((x) => x.date)));
        const target = matchTesouro(latest.map((r) => ({ ...r, name: S.tesouroName(r) })), p.query);
        const mine = rows.filter((r) => r.title === target.title && r.maturity === target.maturity).sort((a, b) => a.date - b.date);
        return { source: S.SOURCES.tesouro.name, candles: mine.map((r) => ({ t: r.date, o: r.buyPrice, h: r.buyPrice, l: r.buyPrice, c: r.buyPrice, v: 0, rate: r.buyRate })) };
      }];
    } else if (p.kind === 'crypto') {
      fns = [
        async () => ({ source: S.SOURCES.yahoo.name, candles: (await S.yahooChart(p.yahoo, rg, n)).candles }),
        async () => ({ source: S.SOURCES.coingecko.name, candles: await S.coingeckoHistory(p.coin, p.vs, rg, n) })
      ];
    } else if (p.kind === 'fx') {
      fns = [
        async () => ({ source: S.SOURCES.yahoo.name, candles: (await S.yahooChart(p.yahoo, rg, n)).candles }),
        async () => { if (rg === '1d') throw fail('skip', 'no intraday reference rates'); return { source: S.SOURCES.frankfurter.name, candles: await S.frankfurterHistory(p.from, p.to, start, end, n) }; }
      ];
    } else {
      fns = [async () => ({ source: S.SOURCES.yahoo.name, candles: (await S.yahooChart(p.yahoo, rg, n)).candles })];
    }
    const r = await cached(`h:${p.symbol}:${rg}`, TTL.history[rg] || 3600e3, () => first(fns).then((x) => {
      if (!x.candles?.length) throw fail('not_found', `no history for ${p.symbol}`);
      return x;
    }));
    const out = r.value.candles.slice();
    Object.defineProperty(out, 'source', { value: r.value.source, enumerable: false });
    Object.defineProperty(out, 'stale', { value: r.stale, enumerable: false });
    return out;
  }

  /**
   * Converts an amount between two currencies (fiat or crypto). opts.ptax: use the official BCB rate for BRL pairs.
   * @returns {Promise<{ amount, from, to, rate, value, at, source, sourceUrl, delayMin, stale }>}
   */
  async function convert(amount, from, to, opts = {}) {
    const a = Number(amount);
    if (!Number.isFinite(a)) throw fail('bad_request', 'amount must be a number');
    const F = String(from || '').toUpperCase().trim(), T = String(to || '').toUpperCase().trim();
    const n = net(opts.signal);
    const done = (x, stale) => ({ amount: a, from: F, to: T, rate: x.rate, value: Math.round(a * x.rate * 1e6) / 1e6, at: x.at, source: x.source, sourceUrl: x.sourceUrl, delayMin: x.delayMin ?? 0, stale: !!stale, ...(x.official ? { official: true } : {}) });
    if (F === T) return done({ rate: 1, at: new Date(now()).toISOString(), source: '', sourceUrl: '' }, false);
    const fc = COINS[F], tc = COINS[T];
    if (fc || tc) {
      if (fc && tc) {
        const [x, y] = [await quote(F, opts), await quote(T, opts)];
        return done({ rate: x.price / y.price, at: x.at, source: x.source, sourceUrl: x.sourceUrl, delayMin: x.delayMin }, x.stale || y.stale);
      }
      const coin = fc ? F : T, fiat = fc ? T : F;
      if (!FIAT.includes(fiat)) throw fail('not_found', `unknown currency ${fiat}`);
      const r = await cached(`cv:${coin}:${fiat}`, TTL.crypto, () => S.coingeckoQuote(COINS[coin].id, fiat, n));
      const rate = fc ? r.value.price : 1 / r.value.price;
      return done({ ...r.value, rate }, r.stale);
    }
    if (!FIAT.includes(F) || !FIAT.includes(T)) throw fail('not_found', `unknown currency ${!FIAT.includes(F) ? F : T}`);
    const brlPair = (F === 'BRL' && S.PTAX.includes(T)) || (T === 'BRL' && S.PTAX.includes(F));
    const order = [];
    const ptaxFn = async () => {
      if (!brlPair) throw fail('skip', 'no PTAX');
      const foreign = F === 'BRL' ? T : F;
      const x = await S.ptax(foreign, n);
      return { rate: F === 'BRL' ? 1 / x.sell : x.sell, at: x.at, source: x.source, sourceUrl: x.sourceUrl, delayMin: 0, official: true };
    };
    const ecbFn = async () => S.frankfurterLatest(F, T, n);
    const yFn = async () => { const q = (await S.yahooChart(`${F}${T}=X`, '1d', n)).quote; return { rate: q.price, at: q.at, source: q.source, sourceUrl: q.sourceUrl, delayMin: q.delayMin }; };
    if (opts.ptax) order.push(ptaxFn, ecbFn, yFn); else order.push(yFn, ecbFn, ptaxFn);
    const r = await cached(`cv:${F}:${T}:${opts.ptax ? 'ptax' : 'mkt'}`, TTL.fx, () => first(order));
    return done(r.value, r.stale);
  }

  /** Symbols matching a name or a ticker: the local catalog first, then Yahoo and CoinGecko when online. */
  async function search(q, ctx = {}) {
    const text = String(q || '').trim().slice(0, 60);
    if (!text) return [];
    const local = searchCatalog(text);
    let remote = [];
    try {
      const r = await cached(`s:${fold(text)}`, TTL.search, async () => {
        const [y, c] = await Promise.all([S.yahooSearch(text, net(ctx.signal)).catch(() => []), local.some((x) => x.kind === 'crypto') ? [] : S.coingeckoSearch(text, net(ctx.signal)).catch(() => [])]);
        if (!y.length && !c.length) throw fail('offline', 'no remote results');
        return [...y, ...c.filter((x) => COINS[x.symbol])];
      });
      remote = r.value;
    } catch { /* offline: the catalog only */ }
    const seen = new Set();
    const out = [];
    for (const it of [...local, ...remote]) {
      const key = it.symbol.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ symbol: it.symbol, name: it.name, kind: it.kind, exchange: it.exchange || '' });
    }
    return out.slice(0, 10);
  }

  /** Selic, CDI and IPCA now (each may be stale or missing). */
  async function rates(ctx = {}) {
    const out = {};
    for (const s of ['SELIC', 'CDI', 'IPCA']) { try { out[s] = await quote(s, ctx); } catch (err) { out[s] = { symbol: s, error: err.code || 'failed' }; } }
    return out;
  }

  return { quote, history, convert, search, rates, tesouro, cache, close() { cache.flush(); } };
}

export default createMarkets;
