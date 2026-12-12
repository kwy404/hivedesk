// A local fake of every market data source the app reads (src/markets/sources.js), plus a web page and a feed
// for routine triggers, on 127.0.0.1. The packaged engine is pointed at it with HIVEDESK_MARKETS_FAKE=<base>
// (src/markets/plugin.js fakeSourcesFetch: <base>/<real host>/<path>); pages and feeds are plain URLs here.
//   startFakeMarket() -> { base, port, hits, data, page, feed, down, close() }
//     hits: Map host -> calls          data: the numbers it serves (change them between calls)
//     page: { title, body }            feed: [{ title, url }]           down = true: every connection is cut (offline)
// Every series is known in advance, so the stages check the app's numbers against values computed by hand.
import http from 'node:http';

const DAY = 86400e3;
const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
const dmy = (ms) => { const d = new Date(ms); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };
const br = (n, d = 2) => n.toFixed(d).replace('.', ',');
const brThousands = (n) => { const [i, f] = n.toFixed(2).split('.'); return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${f}`; };

/** A daily ramp: close = start + i, 120 days ending yesterday (SMA, EMA, MACD and Bollinger have exact values). */
export function rampCloses(n = 120, start = 100) { return Array.from({ length: n }, (_, i) => start + i); }
/** Up 2, down 1, repeated: a series whose RSI is not trivial. */
export function zigzagCloses(n = 60, start = 50) { const out = [start]; for (let i = 1; i < n; i++) out.push(out[i - 1] + (i % 2 ? 2 : -1)); return out; }

export function startFakeMarket() {
  const now = Date.now();
  const days = (n) => Array.from({ length: n }, (_, i) => Math.floor((now - (n - i) * DAY) / 1000));
  const data = {
    yahoo: {
      AAPL: { name: 'Apple Inc.', currency: 'USD', price: 230.5, prev: 228, daily: rampCloses() },
      'USDBRL=X': { name: 'USD/BRL', currency: 'BRL', price: 5.43, prev: 5.4, daily: rampCloses(60, 5) },
      'ZIG.SA': { name: 'Zig Zag SA', currency: 'BRL', price: 80, prev: 79, daily: zigzagCloses() }
    },
    brapi: { PETR4: { name: 'Petrobras PN', price: 38.5, change: 0.5, changePct: 1.3158 } },
    coingecko: { bitcoin: { usd: 90000, brl: 480000, change: 2.5 } },
    frankfurter: { 'EUR/USD': 1.1 },
    ptax: { USD: { buy: 5.3994, sell: 5.4, prevSell: 5.35 } },
    sgs: { 432: 15, 4389: null, 13522: null },
    copom: [15, 14.75],
    ibge: { y: 4.68, prev: 4.75, month: 0.33 },
    tesouro: [
      { title: 'Tesouro IPCA+', maturity: '15/05/2035', buyRate: 7.1, sellRate: 7.22, buyPrice: 3456.78, sellPrice: 3400, base: 3390.12 },
      { title: 'Tesouro Selic', maturity: '01/03/2029', buyRate: 0.05, sellRate: 0.07, buyPrice: 17012.34, sellPrice: 16990.1, base: 16990.1 }
    ]
  };
  const hits = new Map();
  const state = { down: false, page: { title: 'Notas da faculdade', body: 'Nota final: 7,5. Sem novidades.' }, feed: [{ title: 'Primeira noticia', url: 'https://news.example/1' }] };

  function yahooChart(res, sym, range) {
    const y = data.yahoo[sym];
    if (!y) return json(res, 404, { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } });
    const closes = range === '1d' ? [y.prev, (y.prev + y.price) / 2, y.price] : y.daily;
    const ts = range === '1d' ? [Math.floor(now / 1000) - 7200, Math.floor(now / 1000) - 3600, Math.floor(now / 1000) - 60] : days(closes.length);
    json(res, 200, {
      chart: {
        result: [{
          meta: { symbol: sym, longName: y.name, currency: y.currency, regularMarketPrice: range === '1d' ? y.price : closes.at(-1), previousClose: y.prev, chartPreviousClose: y.prev, regularMarketTime: Math.floor(now / 1000) - 60, exchangeName: 'FAKE', fullExchangeName: 'Fake Exchange', instrumentType: 'EQUITY', exchangeDataDelayedBy: 0 },
          timestamp: ts,
          indicators: { quote: [{ open: closes, high: closes.map((c) => c + 0.5), low: closes.map((c) => c - 0.5), close: closes, volume: closes.map(() => 1000) }] }
        }],
        error: null
      }
    });
  }

  function tesouroCsv() {
    const lines = ['Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha'];
    // the newest day first, then four older days (the history of a title)
    for (let k = 0; k < 5; k++) {
      const day = dmy(now - (k + 1) * DAY);
      for (const t of data.tesouro) lines.push([t.title, t.maturity, day, br(t.buyRate), br(t.sellRate), brThousands(t.buyPrice - k * 10), brThousands(t.sellPrice - k * 10), brThousands(t.base - k * 10)].join(';'));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  const server = http.createServer((req, res) => {
    if (state.down) { req.socket.destroy(); return; }
    const u = new URL(req.url, 'http://x');
    const parts = u.pathname.split('/');
    const host = parts[1] || '';
    const rest = `/${parts.slice(2).join('/')}`;
    const q = u.searchParams;
    hits.set(host, (hits.get(host) || 0) + 1);
    if (host === 'local') {
      if (rest === '/page') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<!doctype html><html><head><title>${state.page.title}</title></head><body><p>${state.page.body}</p></body></html>`); }
      if (rest === '/feed') {
        res.writeHead(200, { 'content-type': 'application/rss+xml' });
        return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Fake</title>${state.feed.map((i) => `<item><title>${i.title}</title><link>${i.url}</link></item>`).join('')}</channel></rss>`);
      }
    }
    if (host === 'query1.finance.yahoo.com') {
      if (rest.startsWith('/v8/finance/chart/')) return yahooChart(res, decodeURIComponent(rest.slice('/v8/finance/chart/'.length)), q.get('range') || '1d');
      if (rest.startsWith('/v1/finance/search')) return json(res, 200, { quotes: Object.entries(data.yahoo).filter(([s, y]) => `${s} ${y.name}`.toLowerCase().includes(String(q.get('q') || '').toLowerCase())).map(([s, y]) => ({ symbol: s, longname: y.name, quoteType: 'EQUITY', exchDisp: 'Fake' })) });
    }
    if (host === 'brapi.dev' && rest.startsWith('/api/quote/')) {
      const t = decodeURIComponent(rest.slice('/api/quote/'.length));
      const b = data.brapi[t];
      if (!b) return json(res, 404, { error: true, message: 'not found' });
      return json(res, 200, { results: [{ symbol: t, longName: b.name, regularMarketPrice: b.price, currency: 'BRL', regularMarketChange: b.change, regularMarketChangePercent: b.changePct, regularMarketTime: new Date(now - 60e3).toISOString(), regularMarketVolume: 12345 }] });
    }
    if (host === 'api.coingecko.com') {
      if (rest === '/api/v3/simple/price') {
        const id = q.get('ids');
        const vs = q.get('vs_currencies');
        const c = data.coingecko[id];
        if (!c || c[vs] == null) return json(res, 200, {});
        return json(res, 200, { [id]: { [vs]: c[vs], [`${vs}_24h_change`]: c.change, [`${vs}_market_cap`]: c[vs] * 19e6, [`${vs}_24h_vol`]: c[vs] * 4e5, last_updated_at: Math.floor(now / 1000) - 30 } });
      }
      const m = /^\/api\/v3\/coins\/([\w-]+)\/market_chart$/.exec(rest);
      if (m && data.coingecko[m[1]]) {
        const vs = q.get('vs_currency') || 'usd';
        const base = data.coingecko[m[1]][vs] || 1;
        const n = 30;
        return json(res, 200, { prices: Array.from({ length: n }, (_, i) => [now - (n - i) * DAY, base - (n - 1 - i) * 100]), total_volumes: Array.from({ length: n }, (_, i) => [now - (n - i) * DAY, 5e9]) });
      }
      if (rest === '/api/v3/search') return json(res, 200, { coins: [] });
    }
    if (host === 'api.frankfurter.app' && rest === '/latest') {
      const rate = data.frankfurter[`${q.get('from')}/${q.get('to')}`];
      if (rate == null) return json(res, 404, { message: 'not found' });
      return json(res, 200, { amount: 1, base: q.get('from'), date: new Date(now - DAY).toISOString().slice(0, 10), rates: { [q.get('to')]: rate } });
    }
    if (host === 'olinda.bcb.gov.br' && rest.startsWith('/olinda/servico/PTAX/')) {
      const cur = /@moeda='(\w+)'/.exec(decodeURIComponent(u.search))?.[1];
      const p = data.ptax[cur];
      if (!p) return json(res, 200, { value: [] });
      const at = (ms) => `${new Date(ms).toISOString().slice(0, 10)} 13:07:00.000`;
      return json(res, 200, { value: [{ cotacaoCompra: p.prevSell - 0.0006, cotacaoVenda: p.prevSell, dataHoraCotacao: at(now - 2 * DAY), tipoBoletim: 'Fechamento' }, { cotacaoCompra: p.buy, cotacaoVenda: p.sell, dataHoraCotacao: at(now - DAY), tipoBoletim: 'Fechamento' }] });
    }
    if (host === 'api.bcb.gov.br') {
      const m = /bcdata\.sgs\.(\d+)\/dados$/.exec(rest);
      const v = m ? data.sgs[m[1]] : undefined;
      if (v === null) return json(res, 500, { error: 'down for this series' });
      if (v === undefined) return json(res, 404, []);
      return json(res, 200, [{ data: dmy(now - 3 * DAY), valor: br(v - 0.25) }, { data: dmy(now - DAY), valor: br(v) }]);
    }
    if (host === 'www.bcb.gov.br' && rest === '/api/servico/sitebcb/historicotaxasjuros') {
      return json(res, 200, { conteudo: data.copom.map((x, i) => ({ MetaSelic: x, DataInicioVigencia: new Date(now - (i + 1) * 45 * DAY).toISOString() })) });
    }
    if (host === 'apisidra.ibge.gov.br' && rest.startsWith('/values/t/1737')) {
      const d = new Date(now - 40 * DAY);
      const p = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const pp = `${d.getUTCMonth() === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear()}${String(d.getUTCMonth() === 0 ? 12 : d.getUTCMonth()).padStart(2, '0')}`;
      return json(res, 200, [{ D2C: 'Variavel', D3C: 'Mes', V: 'Valor' }, { D2C: '2265', D3C: pp, V: String(data.ibge.prev) }, { D2C: '2265', D3C: p, V: String(data.ibge.y) }, { D2C: '63', D3C: p, V: String(data.ibge.month) }]);
    }
    if (host === 'www.tesourotransparente.gov.br') {
      res.writeHead(200, { 'content-type': 'text/csv; charset=latin1' });
      return res.end(Buffer.from(tesouroCsv(), 'latin1'));
    }
    json(res, 404, { error: `the fake has no ${host}${rest}` });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      resolve({
        base, port, hits, data,
        get page() { return state.page; }, set page(v) { state.page = v; },
        get feed() { return state.feed; }, set feed(v) { state.feed = v; },
        get down() { return state.down; }, set down(v) { state.down = !!v; },
        pageUrl: `${base}/local/page`, feedUrl: `${base}/local/feed`,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); })
      });
    });
  });
}
