// Market data from free public sources with no key and no account. Each function returns plain data with the
// source and the time of the data, or throws err.code 'offline' | 'not_found' | 'bad_data' | 'busy'.
// Isomorphic (fetch only), so the Android app can share it.
//   stocks, ETFs, FIIs, indexes, futures, FX and crypto candles   Yahoo Finance chart endpoint (query1.finance.yahoo.com)
//   B3 fallback quote                                            brapi free tier (brapi.dev), tickers it serves without a key
//   crypto price, market cap, 24 h change and volume             CoinGecko public API (api.coingecko.com)
//   reference exchange rates and their history                   Frankfurter (ECB) (api.frankfurter.app)
//   official dollar and other currencies against the real        Banco Central do Brasil PTAX (olinda.bcb.gov.br)
//   Selic, CDI, IPCA                                             Banco Central do Brasil SGS (api.bcb.gov.br)
//   Tesouro Direto prices and rates                              Tesouro Transparente open data (tesourotransparente.gov.br)
// Polite use: every host has a minimum gap between calls (see GAP_MS), identical calls in flight are shared and
// the caller (src/markets/index.js) caches answers.
import { getText, getJson } from '../world/sources.js';

export const SOURCES = Object.freeze({
  yahoo: { name: 'Yahoo Finance', url: 'https://finance.yahoo.com' },
  brapi: { name: 'brapi', url: 'https://brapi.dev' },
  coingecko: { name: 'CoinGecko', url: 'https://www.coingecko.com' },
  frankfurter: { name: 'Frankfurter (ECB)', url: 'https://www.frankfurter.app' },
  ptax: { name: 'Banco Central do Brasil (PTAX)', url: 'https://www.bcb.gov.br/estabilidadefinanceira/historicocotacoes' },
  sgs: { name: 'Banco Central do Brasil (SGS)', url: 'https://www3.bcb.gov.br/sgspub' },
  copom: { name: 'Banco Central do Brasil (Copom)', url: 'https://www.bcb.gov.br/controleinflacao/historicotaxasjuros' },
  ibge: { name: 'IBGE (SIDRA)', url: 'https://sidra.ibge.gov.br' },
  tesouro: { name: 'Tesouro Transparente', url: 'https://www.tesourotransparente.gov.br' }
});

/** Minimum time between two calls to the same host (terms and public rate limits). */
export const GAP_MS = Object.freeze({ 'api.coingecko.com': 2500, 'query1.finance.yahoo.com': 700, 'brapi.dev': 1500, default: 300 });

const fail = (code, message) => Object.assign(new Error(message), { code });
const BROWSER_UA = 'Mozilla/5.0 (compatible; hivedesk local assistant)';

/** A polite fetch: one call at a time per host with a minimum gap, and shared answers for identical calls in flight. */
export function politeFetch(f = globalThis.fetch, { gaps = GAP_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const last = new Map();
  const chain = new Map();
  return async function polite(url, init = {}) {
    if (typeof f !== 'function') throw fail('offline', 'no network in this runtime');
    const host = new URL(url).host;
    const gap = gaps[host] ?? gaps.default ?? 0;
    const prev = chain.get(host) || Promise.resolve();
    const mine = prev.catch(() => {}).then(async () => {
      const due = (last.get(host) || 0) + gap - now();
      if (due > 0) await wait(due);
      last.set(host, now());
    });
    chain.set(host, mine);
    await mine;
    const headers = { ...(init.headers || {}), 'user-agent': BROWSER_UA };
    return f(url, { ...init, headers });
  };
}

const num = (x) => (x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const round = (n, d = 6) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

/* ---------------- Yahoo chart ---------------- */

/** Yahoo range and interval for our ranges. */
export const YAHOO_RANGE = Object.freeze({
  '1d': ['1d', '5m'], '5d': ['5d', '30m'], '1m': ['1mo', '1d'], '3m': ['3mo', '1d'], '6m': ['6mo', '1d'],
  ytd: ['ytd', '1d'], '1y': ['1y', '1d'], '5y': ['5y', '1wk'], max: ['max', '1mo']
});

/** How many minutes Yahoo quotes of an exchange are delayed when the answer does not say. */
export function yahooDelay(symbol, meta = {}) {
  if (Number.isFinite(meta.exchangeDataDelayedBy) && meta.exchangeDataDelayedBy > 0) return meta.exchangeDataDelayedBy;
  const s = String(symbol);
  if (/=X$/.test(s) || /-USD$|-BRL$|-EUR$/.test(s)) return 0;
  if (/=F$/.test(s)) return 10;
  if (/\.SA$/.test(s) || s === '^BVSP') return 15;
  if (/\.(L|DE|PA|MI|MC|AS|T|HK|TO)$/.test(s)) return 15;
  return 0;
}

/**
 * Candles and the quote of one Yahoo symbol.
 * @returns {Promise<{ meta: object, quote: object, candles: Array<{t,o,h,l,c,v}> }>}
 */
export async function yahooChart(symbol, range = '1d', o = {}) {
  const [r, i] = YAHOO_RANGE[range] || YAHOO_RANGE['1d'];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${r}&interval=${i}&includePrePost=false`;
  const j = await getJson(url, o);
  const res = j?.chart?.result?.[0];
  if (!res?.meta) {
    if (j?.chart?.error?.code === 'Not Found') throw fail('not_found', `no symbol ${symbol}`);
    throw fail('bad_data', `no chart for ${symbol}`);
  }
  const m = res.meta;
  const q = res.indicators?.quote?.[0] || {};
  const ts = res.timestamp || [];
  const candles = [];
  for (let k = 0; k < ts.length; k++) {
    const c = num(q.close?.[k]);
    if (c == null) continue;
    candles.push({ t: ts[k] * 1000, o: num(q.open?.[k]) ?? c, h: num(q.high?.[k]) ?? c, l: num(q.low?.[k]) ?? c, c, v: num(q.volume?.[k]) ?? 0 });
  }
  const price = num(m.regularMarketPrice) ?? candles.at(-1)?.c ?? null;
  if (price == null) throw fail('bad_data', `no price for ${symbol}`);
  // "chartPreviousClose" is the close before the range; for one day it is yesterday's close.
  const prev = num(m.previousClose) ?? (range === '1d' ? num(m.chartPreviousClose) : null);
  const change = prev != null ? round(price - prev, 6) : null;
  const quote = {
    symbol: m.symbol || symbol,
    name: String(m.longName || m.shortName || m.symbol || symbol).trim(),
    price, currency: m.currency || '', change,
    changePct: prev ? round(((price - prev) / prev) * 100, 4) : num(m.regularMarketChangePercent),
    prevClose: prev, high: num(m.regularMarketDayHigh), low: num(m.regularMarketDayLow), volume: num(m.regularMarketVolume),
    high52: num(m.fiftyTwoWeekHigh), low52: num(m.fiftyTwoWeekLow), exchange: m.fullExchangeName || m.exchangeName || '', type: m.instrumentType || '',
    at: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : new Date().toISOString(),
    source: SOURCES.yahoo.name, sourceUrl: SOURCES.yahoo.url, delayMin: yahooDelay(symbol, m)
  };
  return { meta: m, quote, candles };
}

/** Yahoo symbol search: [{ symbol, name, kind, exchange }]. */
export async function yahooSearch(q, o = {}) {
  const j = await getJson(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(String(q).slice(0, 60))}&quotesCount=8&newsCount=0&listsCount=0`, o);
  const KIND = { EQUITY: 'stock', ETF: 'etf', INDEX: 'index', CURRENCY: 'fx', CRYPTOCURRENCY: 'crypto', FUTURE: 'commodity', MUTUALFUND: 'fund' };
  return (j?.quotes || []).filter((x) => x.symbol).map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, kind: KIND[x.quoteType] || 'stock', exchange: x.exchDisp || x.exchange || '' }));
}

/* ---------------- brapi (B3, free tier) ---------------- */

export async function brapiQuote(ticker, o = {}) {
  const t = String(ticker).replace(/\.SA$/i, '').toUpperCase();
  const j = await getJson(`https://brapi.dev/api/quote/${encodeURIComponent(t)}`, o);
  const r = j?.results?.[0];
  if (!r || num(r.regularMarketPrice) == null) throw fail('not_found', `brapi has no ${t}`);
  return {
    symbol: `${t}.SA`, name: r.longName || r.shortName || t, price: num(r.regularMarketPrice), currency: r.currency || 'BRL',
    change: num(r.regularMarketChange), changePct: num(r.regularMarketChangePercent), volume: num(r.regularMarketVolume),
    high: num(r.regularMarketDayHigh), low: num(r.regularMarketDayLow), prevClose: num(r.regularMarketPreviousClose),
    at: r.regularMarketTime ? new Date(r.regularMarketTime).toISOString() : new Date().toISOString(),
    source: SOURCES.brapi.name, sourceUrl: SOURCES.brapi.url, delayMin: 15
  };
}

/* ---------------- CoinGecko ---------------- */

/** Price, market cap, 24 h change and volume of a coin. */
export async function coingeckoQuote(id, vs = 'usd', o = {}) {
  const v = String(vs).toLowerCase();
  const j = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=${v}&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true&include_last_updated_at=true`, o);
  const r = j?.[id];
  const price = num(r?.[v]);
  if (price == null) throw fail('not_found', `no price for ${id}`);
  const pct = num(r[`${v}_24h_change`]);
  return {
    price, currency: v.toUpperCase(), changePct: pct == null ? null : round(pct, 4),
    change: pct == null ? null : round(price - price / (1 + pct / 100), 6),
    marketCap: num(r[`${v}_market_cap`]), volume: num(r[`${v}_24h_vol`]),
    at: r.last_updated_at ? new Date(r.last_updated_at * 1000).toISOString() : new Date().toISOString(),
    source: SOURCES.coingecko.name, sourceUrl: SOURCES.coingecko.url, delayMin: 1
  };
}

const CG_DAYS = Object.freeze({ '1d': 1, '5d': 7, '1m': 30, '3m': 90, '6m': 180, ytd: 365, '1y': 365, '5y': 1825, max: 'max' });

/** Price history of a coin as candles (one price per point, so o = h = l = c) with the volume. */
export async function coingeckoHistory(id, vs = 'usd', range = '1m', o = {}) {
  const days = CG_DAYS[range] || 30;
  const j = await getJson(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=${String(vs).toLowerCase()}&days=${days}`, o);
  if (!Array.isArray(j?.prices)) throw fail('bad_data', 'no price history');
  const vol = new Map((j.total_volumes || []).map(([t, v]) => [t, v]));
  return j.prices.filter(([, p]) => Number.isFinite(p)).map(([t, p]) => ({ t, o: p, h: p, l: p, c: p, v: vol.get(t) || 0 }));
}

export async function coingeckoSearch(q, o = {}) {
  const j = await getJson(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(String(q).slice(0, 40))}`, o);
  return (j?.coins || []).slice(0, 6).map((c) => ({ symbol: String(c.symbol || '').toUpperCase(), name: c.name, kind: 'crypto', exchange: 'CoinGecko', coingecko: c.id }));
}

/* ---------------- Frankfurter (ECB) ---------------- */

export async function frankfurterLatest(from, to, o = {}) {
  const j = await getJson(`https://api.frankfurter.app/latest?from=${from}&to=${to}`, o);
  const rate = num(j?.rates?.[to]);
  if (rate == null) throw fail('not_found', `no reference rate ${from}/${to}`);
  return { rate, date: String(j.date || ''), at: j.date ? `${j.date}T15:00:00Z` : new Date().toISOString(), source: SOURCES.frankfurter.name, sourceUrl: SOURCES.frankfurter.url, delayMin: 0 };
}

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

export async function frankfurterHistory(from, to, startMs, endMs, o = {}) {
  const j = await getJson(`https://api.frankfurter.app/${iso(startMs)}..${iso(endMs)}?from=${from}&to=${to}`, o);
  if (!j?.rates) throw fail('bad_data', 'no rate history');
  return Object.entries(j.rates).map(([d, r]) => ({ d, c: num(r?.[to]) })).filter((x) => x.c != null).sort((a, b) => (a.d < b.d ? -1 : 1))
    .map((x) => ({ t: Date.parse(`${x.d}T15:00:00Z`), o: x.c, h: x.c, l: x.c, c: x.c, v: 0 }));
}

/* ---------------- BCB PTAX ---------------- */

/** Currencies with a PTAX rate against the real. */
export const PTAX = Object.freeze(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'DKK', 'NOK', 'SEK']);
const mdY = (ms) => { const d = new Date(ms); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}-${d.getUTCFullYear()}`; };

/** The latest PTAX bulletin of a currency against BRL: { buy, sell, at, kind, prevSell }. */
export async function ptax(currency, o = {}) {
  const c = String(currency).toUpperCase();
  if (!PTAX.includes(c)) throw fail('not_found', `no PTAX for ${c}`);
  const end = o.now ? o.now() : Date.now();
  const url = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)'
    + `?@moeda='${c}'&@dataInicial='${mdY(end - 10 * 86400e3)}'&@dataFinalCotacao='${mdY(end)}'&$format=json&$select=cotacaoCompra,cotacaoVenda,dataHoraCotacao,tipoBoletim`;
  const j = await getJson(url, o);
  const list = (j?.value || []).filter((x) => num(x.cotacaoVenda) != null);
  if (!list.length) throw fail('not_found', 'no PTAX bulletin in the last days');
  const last = list.at(-1);
  const day = String(last.dataHoraCotacao).slice(0, 10);
  const prevDay = list.filter((x) => String(x.dataHoraCotacao).slice(0, 10) < day).at(-1);
  return {
    buy: num(last.cotacaoCompra), sell: num(last.cotacaoVenda), kind: String(last.tipoBoletim || ''), prevSell: prevDay ? num(prevDay.cotacaoVenda) : null,
    at: new Date(`${String(last.dataHoraCotacao).slice(0, 19).replace(' ', 'T')}-03:00`).toISOString(),
    source: SOURCES.ptax.name, sourceUrl: SOURCES.ptax.url, delayMin: 0
  };
}

/* ---------------- BCB SGS ---------------- */

/** SGS series behind the rate symbols. unit: what the value means. */
export const SGS = Object.freeze({
  SELIC: { code: 432, name: 'Selic (meta, % ao ano)', unit: '% a.a.' },
  CDI: { code: 4389, name: 'CDI (% ao ano)', unit: '% a.a.' },
  IPCA: { code: 13522, name: 'IPCA (12 meses, %)', unit: '% 12m' },
  IPCA_MES: { code: 433, name: 'IPCA (mes, %)', unit: '% m' },
  POUPANCA: { code: 195, name: 'Poupanca (% no mes)', unit: '% m' }
});
const dmy = (ms) => { const d = new Date(ms); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };
const parseDmy = (s) => { const [d, m, y] = String(s).split('/').map(Number); return Date.UTC(y, m - 1, d, 12); };

/** Values of an SGS series between two dates: [{ t, value }], oldest first, never past today. */
export async function sgsSeries(code, startMs, endMs, o = {}) {
  const j = await getJson(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${Number(code)}/dados?formato=json&dataInicial=${dmy(startMs)}&dataFinal=${dmy(endMs)}`, o);
  if (!Array.isArray(j)) throw fail('bad_data', 'the SGS answer was not a list');
  return j.map((x) => ({ t: parseDmy(x.data), value: num(String(x.valor).replace(',', '.')) })).filter((x) => x.value != null && x.t <= endMs + 86400e3);
}

/** The latest value of a rate symbol (SELIC, CDI, IPCA) with the change from the value before. */
export async function sgsLatest(sym, o = {}) {
  const s = SGS[sym];
  if (!s) throw fail('not_found', `no rate ${sym}`);
  const end = o.now ? o.now() : Date.now();
  const span = sym === 'IPCA' || sym === 'IPCA_MES' || sym === 'POUPANCA' ? 120 * 86400e3 : 30 * 86400e3;
  const list = await sgsSeries(s.code, end - span, end, o);
  if (!list.length) throw fail('not_found', `no recent value for ${sym}`);
  const last = list.at(-1);
  const prev = [...list].reverse().find((x) => x.value !== last.value) || null;
  return {
    price: last.value, unit: s.unit, name: s.name, change: prev ? round(last.value - prev.value, 4) : 0, changePct: null,
    at: new Date(last.t).toISOString(), source: SOURCES.sgs.name, sourceUrl: SOURCES.sgs.url, delayMin: 0
  };
}

/** Fallbacks when SGS is down: the Selic target from the Copom history (CDI follows it, about 0.10 point below). */
export async function copomSelic(o = {}) {
  const j = await getJson('https://www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros', o);
  const list = (j?.conteudo || []).filter((x) => num(x.MetaSelic) != null);
  if (!list.length) throw fail('bad_data', 'no Copom decisions');
  const [last, prev] = list;
  return {
    price: num(last.MetaSelic), unit: '% a.a.', name: SGS.SELIC.name, change: prev ? round(num(last.MetaSelic) - num(prev.MetaSelic), 4) : 0, changePct: null,
    at: new Date(last.DataInicioVigencia || last.DataReuniaoCopom || Date.now()).toISOString(), source: SOURCES.copom.name, sourceUrl: SOURCES.copom.url, delayMin: 0
  };
}

/** IPCA from IBGE: 12 month change (and the month's change in `month`). */
export async function ibgeIpca(o = {}) {
  const j = await getJson('https://apisidra.ibge.gov.br/values/t/1737/n1/all/v/2265,63/p/last%202', o);
  if (!Array.isArray(j) || j.length < 2) throw fail('bad_data', 'no IPCA from IBGE');
  const rows = j.slice(1).map((x) => ({ v: String(x.D2C), p: String(x.D3C), value: num(x.V) })).filter((x) => x.value != null);
  const y = rows.filter((x) => x.v === '2265').sort((a, b) => (a.p < b.p ? -1 : 1));
  const m = rows.filter((x) => x.v === '63').sort((a, b) => (a.p < b.p ? -1 : 1));
  const last = y.at(-1);
  if (!last) throw fail('bad_data', 'no IPCA from IBGE');
  const prev = y.at(-2);
  return {
    price: last.value, unit: SGS.IPCA.unit, name: SGS.IPCA.name, month: m.at(-1)?.value ?? null, change: prev ? round(last.value - prev.value, 4) : null, changePct: null,
    at: new Date(Date.UTC(Number(last.p.slice(0, 4)), Number(last.p.slice(4)) - 1, 1, 12)).toISOString(), source: SOURCES.ibge.name, sourceUrl: SOURCES.ibge.url, delayMin: 0
  };
}

/* ---------------- Tesouro Direto ---------------- */

export const TESOURO_CSV = 'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/PrecoTaxaTesouroDireto.csv';

/** Rows of the Tesouro Direto price file: [{ title, maturity, date, buyRate, sellRate, buyPrice, sellPrice, basePrice }]. */
export function parseTesouroCsv(text) {
  const out = [];
  const n = (s) => num(String(s || '').replace(/\./g, '').replace(',', '.'));
  for (const line of String(text).split(/\r?\n/).slice(1)) {
    const p = line.split(';');
    if (p.length < 8) continue;
    const date = parseDmy(p[2]);
    if (!Number.isFinite(date)) continue;
    out.push({ title: p[0].trim(), maturity: p[1].trim(), date, buyRate: n(p[3]), sellRate: n(p[4]), buyPrice: n(p[5]), sellPrice: n(p[6]), basePrice: n(p[7]) });
  }
  return out;
}

/** Reads only the start of the price file (the newest days come first in it): about 64 KB by default. */
export async function tesouroRows(o = {}) {
  const f = o.fetch || globalThis.fetch;
  if (typeof f !== 'function') throw fail('offline', 'no network in this runtime');
  const limit = o.bytes || 65536;
  let res;
  try { res = await f(TESOURO_CSV, { headers: { range: `bytes=0-${limit - 1}`, 'user-agent': BROWSER_UA }, signal: o.signal }); } catch (err) { throw fail('offline', `could not reach the Tesouro data: ${String(err?.message || err).slice(0, 100)}`); }
  if (!res.ok && res.status !== 206) throw fail('bad_data', `the Tesouro data answered ${res.status}`);
  let text = '';
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const dec = new TextDecoder('latin1');
    let got = 0;
    while (got < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      text += dec.decode(value, { stream: true });
    }
    try { await reader.cancel(); } catch { /* done */ }
  } else text = (await res.text()).slice(0, limit);
  const cut = text.lastIndexOf('\n');
  const rows = parseTesouroCsv(cut > 0 ? text.slice(0, cut) : text);
  if (!rows.length) throw fail('bad_data', 'the Tesouro file had no rows');
  return rows;
}

/** A Tesouro title name as people write it: "Tesouro IPCA+ 2035". */
export const tesouroName = (r) => `${r.title} ${String(r.maturity).slice(-4)}`;

export { getText, getJson };
