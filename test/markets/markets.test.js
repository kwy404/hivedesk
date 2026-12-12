import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMarkets, parseSymbol, searchCatalog } from '../../src/markets/index.js';
import { parseTesouroCsv, politeFetch } from '../../src/markets/sources.js';

const T0 = Date.UTC(2026, 11, 11, 18, 0, 0);
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });

function yahoo(symbol, price, prev, currency = 'BRL') {
  return {
    chart: {
      result: [{
        meta: { symbol, currency, longName: `${symbol} name`, regularMarketPrice: price, chartPreviousClose: prev, regularMarketTime: T0 / 1000, regularMarketVolume: 1234, fullExchangeName: 'Sao Paulo' },
        timestamp: [T0 / 1000 - 600, T0 / 1000 - 300, T0 / 1000],
        indicators: { quote: [{ open: [prev, prev + 1, null], high: [prev + 1, prev + 2, null], low: [prev - 1, prev, null], close: [prev + 0.5, price, null], volume: [10, 20, null] }] }
      }],
      error: null
    }
  };
}

const TESOURO = [
  'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
  'Tesouro Selic;01/03/2029;11/12/2026;0,05;0,06;20476,77;20461,75;20461,75',
  'Tesouro IPCA+;15/05/2035;11/12/2026;7,11;7,23;2362,21;2333,72;2333,72',
  'Tesouro IPCA+ com Juros Semestrais;15/05/2035;11/12/2026;7,44;7,56;4412,06;4376,93;4376,93',
  'Tesouro IPCA+;15/05/2035;10/12/2026;7,10;7,22;2360,00;2331,00;2331,00',
  'Tesouro Prefixado;01/01/2028;10/12/2026;13,65;13,77;874,54;873,13;873,13'
].join('\n');

/** A fake network: each source answers from a table; `down` makes every call fail like no connection. */
function fakeNet() {
  const calls = [];
  const state = { down: false };
  const fetch = async (url) => {
    calls.push(url);
    if (state.down) throw new TypeError('fetch failed');
    const u = new URL(url);
    if (u.host === 'query1.finance.yahoo.com' && u.pathname.includes('/chart/')) {
      const sym = decodeURIComponent(u.pathname.split('/').pop());
      if (sym === 'PETR4.SA') return json(yahoo(sym, 39.79, 41.78));
      if (sym === 'USDBRL=X') return json(yahoo(sym, 5.4, 5.5));
      if (sym === 'BTC-USD') return json(yahoo(sym, 90000, 88000, 'USD'));
      if (sym === 'GC=F') return json(yahoo(sym, 4000, 3950, 'USD'));
      return json({ chart: { result: null, error: { code: 'Not Found' } } }, 404);
    }
    if (u.host === 'query1.finance.yahoo.com') return json({ quotes: [{ symbol: 'VALE3.SA', longname: 'Vale S.A.', quoteType: 'EQUITY', exchDisp: 'Sao Paulo' }] });
    if (u.host === 'brapi.dev') return json({ results: [{ symbol: 'MGLU3', longName: 'Magazine Luiza', regularMarketPrice: 9.1, regularMarketChange: 0.1, regularMarketChangePercent: 1.1, currency: 'BRL' }] });
    if (u.host === 'api.coingecko.com' && u.pathname.includes('simple/price')) {
      const vs = u.searchParams.get('vs_currencies');
      return json({ bitcoin: { [vs]: vs === 'brl' ? 500000 : 90000, [`${vs}_24h_change`]: 2, [`${vs}_market_cap`]: 1.8e12, [`${vs}_24h_vol`]: 3e10, last_updated_at: T0 / 1000 } });
    }
    if (u.host === 'api.frankfurter.app') return json({ date: '2026-12-11', rates: { [u.searchParams.get('to')]: 0.92 } });
    if (u.host === 'olinda.bcb.gov.br') return json({ value: [{ cotacaoCompra: 5.5, cotacaoVenda: 5.51, dataHoraCotacao: '2026-12-10 13:00:00.0', tipoBoletim: 'Fechamento' }, { cotacaoCompra: 5.6, cotacaoVenda: 5.61, dataHoraCotacao: '2026-12-11 13:05:00.0', tipoBoletim: 'Fechamento' }] });
    if (u.host === 'api.bcb.gov.br') {
      if (u.pathname.includes('sgs.432/')) return json([{ data: '10/12/2026', valor: '15.00' }, { data: '11/12/2026', valor: '14.75' }, { data: '28/01/2027', valor: '14.75' }]);
      if (u.pathname.includes('sgs.13522/')) return json([{ data: '01/10/2026', valor: '4.68' }, { data: '01/11/2026', valor: '4.46' }]);
      return json([]);
    }
    if (u.host === 'www.tesourotransparente.gov.br') return new Response(TESOURO, { status: 200 });
    return json({}, 404);
  };
  return { fetch, calls, state };
}

const make = (net, home = null) => createMarkets({ home, fetch: net.fetch, now: () => T0, polite: false });

describe('symbols', () => {
  it('understands tickers, names, pairs, coins and rates', () => {
    expect(parseSymbol('PETR4')).toMatchObject({ kind: 'stock', symbol: 'PETR4.SA' });
    expect(parseSymbol('petrobras').symbol).toBe('PETR4.SA');
    expect(parseSymbol('USDBRL')).toMatchObject({ kind: 'fx', from: 'USD', to: 'BRL', yahoo: 'USDBRL=X' });
    expect(parseSymbol('dolar').symbol).toBe('USDBRL');
    expect(parseSymbol('BTC')).toMatchObject({ kind: 'crypto', coin: 'bitcoin', vs: 'USD' });
    expect(parseSymbol('BTCBRL')).toMatchObject({ kind: 'crypto', vs: 'BRL' });
    expect(parseSymbol('selic')).toMatchObject({ kind: 'rate', symbol: 'SELIC' });
    expect(parseSymbol('ouro')).toMatchObject({ kind: 'commodity', yahoo: 'GC=F' });
    expect(parseSymbol('^BVSP').kind).toBe('index');
    expect(parseSymbol('TESOURO:IPCA+ 2035')).toMatchObject({ kind: 'tesouro', query: 'IPCA+ 2035' });
  });
  it('searches the local catalog offline', () => {
    expect(searchCatalog('petr')[0].symbol).toMatch(/^PETR/);
    expect(searchCatalog('ibovespa')[0].symbol).toBe('^BVSP');
  });
});

describe('quote', () => {
  it('a B3 stock from the chart endpoint with change, source and delay', async () => {
    const m = make(fakeNet());
    const q = await m.quote('PETR4');
    expect(q).toMatchObject({ symbol: 'PETR4.SA', price: 39.79, currency: 'BRL', source: 'Yahoo Finance', delayMin: 15, stale: false, kind: 'stock' });
    expect(q.change).toBeCloseTo(-1.99, 2);
    expect(q.changePct).toBeCloseTo(-4.763, 2);
    expect(q.at).toBe(new Date(T0).toISOString());
  });
  it('falls back to brapi for a B3 ticker the chart endpoint does not have', async () => {
    const q = await make(fakeNet()).quote('MGLU3');
    expect(q).toMatchObject({ price: 9.1, source: 'brapi', delayMin: 15 });
  });
  it('crypto from CoinGecko with market cap and 24 h change', async () => {
    const q = await make(fakeNet()).quote('BTC');
    expect(q).toMatchObject({ price: 90000, currency: 'USD', changePct: 2, marketCap: 1.8e12, source: 'CoinGecko' });
    const b = await make(fakeNet()).quote('BTCBRL');
    expect(b).toMatchObject({ price: 500000, currency: 'BRL' });
  });
  it('a currency pair, then PTAX when the chart endpoint fails', async () => {
    const net = fakeNet();
    expect((await make(net).quote('USDBRL')).price).toBe(5.4);
    const net2 = fakeNet();
    const orig = net2.fetch;
    const f = (url) => (url.includes('finance.yahoo') ? Promise.reject(new TypeError('down')) : orig(url));
    const q = await createMarkets({ fetch: f, now: () => T0, polite: false }).quote('USDBRL');
    expect(q).toMatchObject({ price: 5.61, source: 'Banco Central do Brasil (PTAX)' });
    expect(q.change).toBeCloseTo(0.1, 6);
  });
  it('Selic and IPCA from SGS, never a future date', async () => {
    const m = make(fakeNet());
    const s = await m.quote('SELIC');
    expect(s).toMatchObject({ price: 14.75, unit: '% a.a.', kind: 'rate' });
    expect(s.change).toBeCloseTo(-0.25, 6);
    expect(s.at.slice(0, 10)).toBe('2026-12-11');
    expect((await m.quote('IPCA')).price).toBe(4.46);
  });
  it('a Tesouro title by a loose name, from the newest day', async () => {
    const q = await make(fakeNet()).quote('TESOURO:ipca+ 2035');
    expect(q).toMatchObject({ name: 'Tesouro IPCA+ 2035', price: 2362.21, rate: 7.11, currency: 'BRL' });
    expect(q.at.slice(0, 10)).toBe('2026-12-11');
  });
  it('offline: the last cached value with stale: true, also after a restart', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-'));
    const net = fakeNet();
    let t = T0;
    const m = createMarkets({ home, fetch: net.fetch, now: () => t, polite: false });
    await m.quote('PETR4');
    m.close();
    net.state.down = true;
    t += 3600e3;
    const again = createMarkets({ home, fetch: net.fetch, now: () => t, polite: false });
    const q = await again.quote('PETR4');
    expect(q).toMatchObject({ price: 39.79, stale: true });
    await expect(again.quote('AAPL')).rejects.toMatchObject({ code: 'offline' });
    fs.rmSync(home, { recursive: true, force: true });
  });
  it('a fresh answer comes from the cache without a second call', async () => {
    const net = fakeNet();
    const m = make(net);
    await m.quote('PETR4');
    await m.quote('PETR4.SA');
    expect(net.calls.filter((u) => u.includes('PETR4')).length).toBe(1);
  });
});

describe('history, convert and search', () => {
  it('candles without the empty points', async () => {
    const h = await make(fakeNet()).history('PETR4', '1d');
    expect(h).toHaveLength(2);
    expect(h[1]).toMatchObject({ c: 39.79, v: 20 });
    expect(h.source).toBe('Yahoo Finance');
  });
  it('rate history from SGS', async () => {
    const h = await make(fakeNet()).history('SELIC', '1m');
    expect(h.map((x) => x.c)).toEqual([15, 14.75]);
  });
  it('converts fiat by market rate, by PTAX, and crypto', async () => {
    const m = make(fakeNet());
    expect(await m.convert(100, 'USD', 'BRL')).toMatchObject({ rate: 5.4, value: 540 });
    const p = await m.convert(100, 'USD', 'BRL', { ptax: true });
    expect(p).toMatchObject({ rate: 5.61, value: 561, official: true });
    const back = await m.convert(561, 'BRL', 'USD', { ptax: true });
    expect(back.value).toBeCloseTo(100, 6);
    expect((await m.convert(0.5, 'BTC', 'BRL')).value).toBe(250000);
    expect((await m.convert(10, 'EUR', 'EUR')).value).toBe(10);
    await expect(m.convert(1, 'XXX', 'BRL')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('search mixes the catalog and the remote results', async () => {
    const r = await make(fakeNet()).search('vale');
    expect(r.map((x) => x.symbol)).toContain('VALE3.SA');
    const off = fakeNet();
    off.state.down = true;
    expect((await make(off).search('ibov'))[0].symbol).toBe('^BVSP');
  });
});

describe('sources helpers', () => {
  it('parses the Tesouro price file with Brazilian numbers', () => {
    const rows = parseTesouroCsv(TESOURO);
    expect(rows[0]).toMatchObject({ title: 'Tesouro Selic', maturity: '01/03/2029', buyRate: 0.05, buyPrice: 20476.77 });
  });
  it('keeps a gap between calls to the same host', async () => {
    let t = 10000;
    const waits = [];
    const f = politeFetch(async () => new Response('{}'), { gaps: { default: 1000 }, now: () => t, wait: async (ms) => { waits.push(ms); t += ms; } });
    await f('https://a.example/1');
    await f('https://a.example/2');
    await f('https://b.example/1');
    expect(waits).toEqual([1000]);
  });
});
