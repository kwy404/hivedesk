// Smoke stage "markets": live markets and finance in a second PACKAGED engine whose sources are a local fake of
// each real one (test/smoke/lib/fakemarket.mjs: Yahoo, brapi, CoinGecko, Frankfurter, BCB PTAX, SGS and Copom,
// IBGE, Tesouro), so every number is known in advance.
//   quotes       a stock (Yahoo), a B3 ticker Yahoo lacks (brapi fallback), a coin (CoinGecko), a currency pair,
//                Selic (SGS), CDI and IPCA with SGS down (Copom and IBGE fallbacks), a Tesouro title (CSV):
//                price, source, time and delay of each
//   convert      dollars to reais at the official PTAX rate, euros to dollars (Yahoo lacks the pair: Frankfurter),
//                bitcoin to reais
//   history      a 120 day ramp (100 to 219) and a coin's history from CoinGecko when Yahoo has none
//   indicators   on the ramp: SMA 20 = 209.5, EMA 20 = 209.5, Bollinger 20 = 209.5 +- 2 x 5.7663, RSI = 100,
//                MACD = 7, signal = 7; on a zigzag (+2, -1): RSI equal to Wilder's formula computed here
//   calculators  compound interest, CDB vs LCI vs poupanca after tax, a position's profit and tax, the cost of
//                buying dollars with IOF: against values worked out by hand
//   offline      the engine is restarted with its cache a day old and the sources cut: the saved quote and chart
//                come back flagged stale, and a symbol never seen says offline
import fs from 'node:fs';
import path from 'node:path';
import { tools, sleep } from '../lib/stage.mjs';
import { sideEngine } from '../lib/side.mjs';
import { startFakeMarket, zigzagCloses } from '../lib/fakemarket.mjs';

const near = (a, b, tol = 1e-3) => Number.isFinite(Number(a)) && Math.abs(Number(a) - b) <= tol;

/** Wilder's RSI of the last close, written here on its own (not the app's code). */
export function wilderRsi(closes, period = 14) {
  let g = 0;
  let l = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= period;
  l /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (period - 1) + Math.max(d, 0)) / period;
    l = (l * (period - 1) + Math.max(-d, 0)) / period;
  }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const log = ctx.log || (() => {});
  const detail = {};
  const bad = [];
  const fake = await startFakeMarket();
  let side = null;
  try {
    side = await sideEngine(ctx, { name: 'markets', env: { HIVEDESK_MARKETS_FAKE: fake.base } });
    const cmd = (type, data = {}, ms = 60000) => side.client.command(type, data, { timeoutMs: ms });

    /* ---------- quotes, one per source ---------- */
    const want = {
      AAPL: { price: 230.5, source: 'Yahoo Finance' },
      PETR4: { price: 38.5, source: 'brapi' },
      BTC: { price: 90000, source: 'CoinGecko' },
      USDBRL: { price: 5.43, source: 'Yahoo Finance' },
      SELIC: { price: 15, source: 'Banco Central do Brasil (SGS)' },
      CDI: { price: 14.9, source: 'Banco Central do Brasil (Copom)' },
      IPCA: { price: 4.68, source: 'IBGE (SIDRA)' },
      'TESOURO:IPCA+ 2035': { price: 3456.78, source: 'Tesouro Transparente' }
    };
    detail.quotes = {};
    for (const [sym, w] of Object.entries(want)) {
      let q;
      try { q = await cmd('markets.quote', { symbol: sym }); } catch (err) { detail.quotes[sym] = { error: err.message }; bad.push(`quote ${sym}: ${err.message}`); continue; }
      detail.quotes[sym] = { price: q.price, source: q.source, at: q.at, delayMin: q.delayMin, stale: q.stale };
      if (!near(q.price, w.price) || q.source !== w.source || !q.at || q.delayMin == null || q.stale) bad.push(`quote ${sym}: ${q.price} from ${q.source} (expected ${w.price} from ${w.source}), at ${q.at}, delay ${q.delayMin}, stale ${q.stale}`);
    }
    const rates = await cmd('markets.rates');
    detail.rates = Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, v.price ?? v.error]));
    if (!near(rates.SELIC?.price, 15) || !near(rates.CDI?.price, 14.9) || !rates.CDI?.estimated || !near(rates.IPCA?.price, 4.68)) bad.push(`rates: ${JSON.stringify(detail.rates)}`);
    const tes = await cmd('markets.tesouro');
    detail.tesouro = tes.list.map((x) => `${x.name} ${x.buyRate}% ${x.buyPrice}`);
    if (!tes.list.some((x) => x.name === 'Tesouro IPCA+ 2035' && near(x.buyRate, 7.1) && near(x.buyPrice, 3456.78))) bad.push(`tesouro: ${detail.tesouro.join('; ')}`);

    /* ---------- convert ---------- */
    const conv = [
      [{ amount: 100, from: 'USD', to: 'BRL', ptax: true }, 540, 'Banco Central do Brasil (PTAX)'],
      [{ amount: 100, from: 'EUR', to: 'USD' }, 110, 'Frankfurter (ECB)'],
      [{ amount: 0.5, from: 'BTC', to: 'BRL' }, 240000, 'CoinGecko']
    ];
    detail.convert = [];
    for (const [args, value, source] of conv) {
      const c = await cmd('markets.convert', args).catch((err) => ({ error: err.message }));
      detail.convert.push({ ...args, value: c.value, rate: c.rate, source: c.source, error: c.error });
      if (!near(c.value, value) || c.source !== source) bad.push(`convert ${args.amount} ${args.from} to ${args.to}: ${c.value} from ${c.source} (expected ${value} from ${source})`);
    }

    /* ---------- history and indicators ---------- */
    const ramp = (await cmd('markets.chart', { symbols: ['AAPL'], range: '1y' })).series[0];
    const closes = ramp.candles.map((c) => c[4]);
    const L = ramp.lines || {};
    const last = (k) => (L[k] || []).at(-1);
    const sd = Math.sqrt(33.25);
    const expect = { sma20: 209.5, ema20: 209.5, bbUpper: 209.5 + 2 * sd, bbLower: 209.5 - 2 * sd, rsi: 100, macd: 7, signal: 7, hist: 0 };
    detail.indicators = { candles: closes.length, first: closes[0], last: closes.at(-1), source: ramp.source, got: Object.fromEntries(Object.keys(expect).map((k) => [k, last(k)])), summary: ramp.summary?.text?.slice(0, 200) || null };
    if (closes.length !== 120 || closes[0] !== 100 || closes.at(-1) !== 219 || ramp.source !== 'Yahoo Finance') bad.push(`history: ${closes.length} candles from ${closes[0]} to ${closes.at(-1)} (${ramp.source}), expected 120 from 100 to 219`);
    for (const [k, v] of Object.entries(expect)) if (!near(last(k), v, 2e-3)) bad.push(`indicator ${k}: ${last(k)} (expected ${Math.round(v * 1e4) / 1e4})`);
    if (!ramp.summary) bad.push('the chart of 120 candles has no indicator summary');
    const zig = (await cmd('markets.chart', { symbols: ['ZIG.SA'], range: '3m' })).series[0];
    const zr = wilderRsi(zigzagCloses());
    detail.indicators.zigzagRsi = { got: (zig.lines?.rsi || []).at(-1), expected: Math.round(zr * 1e4) / 1e4 };
    if (!near(detail.indicators.zigzagRsi.got, zr, 2e-3)) bad.push(`zigzag RSI: ${detail.indicators.zigzagRsi.got}, expected ${detail.indicators.zigzagRsi.expected}`);
    const btc = (await cmd('markets.chart', { symbols: ['BTC'], range: '1m' })).series[0];
    detail.coinHistory = { candles: btc.candles.length, source: btc.source };
    if (btc.candles.length !== 30 || btc.source !== 'CoinGecko') bad.push(`coin history: ${btc.candles.length} candles from ${btc.source}`);

    /* ---------- calculators ---------- */
    const calc = (kind, args) => cmd('markets.calc', { kind, args });
    const c1 = await calc('compound', { principal: 1000, ratePct: 1, per: 'month', months: 12 });
    // 1000 x 1.01^12 = 1126.825...
    const c2 = await calc('position', { qty: 100, buy: 10, now: 12, fees: 5, kind: 'stock' });
    // cost 1005, value 1200, profit 195 (19.403%), sales under R$ 20 000: no tax
    const c3 = await calc('fx_cost', { amount: 100, rate: 5.4, kind: 'card' });
    // 540 plus IOF 3.5% = 18.90, total 558.90
    const c4 = await calc('fixed_income', { amount: 10000, days: 365, cdi: 14.9, selic: 15, cdbPct: 100, lciPct: 90 });
    // CDB 100% of CDI for 252 business days: 11490 gross, 17.5% tax on 1490 = 260.75, net 11229.25;
    // poupanca with Selic above 8.5%: 0.5% a month for 12 full months = 10616.78; LCI pays no tax
    detail.calc = { compound: c1.final, position: [c2.cost, c2.value, c2.profit, c2.profitPct, c2.tax], fx: [c3.base, c3.iof, c3.total], fixed: { cdb: c4.cdb?.net, cdbIr: c4.cdb?.ir, lciIr: c4.lci?.ir, poupanca: c4.poupanca?.net, best: c4.best } };
    if (!near(c1.final, 1126.83, 0.006) || !near(c1.interest, 126.83, 0.006)) bad.push(`compound: ${c1.final}`);
    if (!near(c2.cost, 1005) || !near(c2.value, 1200) || !near(c2.profit, 195) || !near(c2.profitPct, 19.403) || c2.tax !== 0) bad.push(`position: ${JSON.stringify(detail.calc.position)}`);
    if (!near(c3.base, 540) || !near(c3.iof, 18.9) || !near(c3.total, 558.9)) bad.push(`fx cost: ${JSON.stringify(detail.calc.fx)}`);
    if (!near(c4.cdb?.net, 11229.25, 0.02) || !near(c4.cdb?.ir, 260.75, 0.02) || c4.lci?.ir !== 0 || !near(c4.poupanca?.net, 10616.78, 0.02)) bad.push(`fixed income: ${JSON.stringify(detail.calc.fixed)}`);

    /* ---------- a price alert becomes a routine ---------- */
    const alert = await cmd('markets.watch.alert', { symbol: 'PETR4', above: 30 }).catch((err) => ({ error: err.message }));
    detail.alert = alert.routines?.[0] ? { id: alert.routines[0].id, trigger: alert.routines[0].trigger?.type } : alert;
    if (!alert.routines?.[0]?.id) bad.push(`price alert: ${JSON.stringify(alert).slice(0, 160)}`);

    /* ---------- offline: a day old cache and no network ---------- */
    await sleep(1200); // the cache file is written a moment after the last answer
    await side.stop();
    const cacheFile = path.join(side.home, 'markets', 'cache.json');
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    for (const e of Object.values(cache)) e.savedAt -= 2 * 86400e3;
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
    fake.down = true;
    await side.restart();
    const sq = await cmd('markets.quote', { symbol: 'AAPL' }).catch((err) => ({ error: err.code || err.message }));
    const sc = (await cmd('markets.chart', { symbols: ['AAPL'], range: '1y' }).catch(() => ({ series: [] }))).series[0];
    const none = await cmd('markets.quote', { symbol: 'MSFT' }).then(() => 'answered', (err) => err.code || err.message);
    detail.offline = { quote: { price: sq.price, stale: sq.stale, error: sq.error }, chart: sc ? { candles: sc.candles.length, stale: sc.stale } : null, unseen: none, cacheEntries: Object.keys(cache).length };
    if (sq.stale !== true || !near(sq.price, 230.5)) bad.push(`offline: the saved AAPL quote is not flagged stale (${JSON.stringify(detail.offline.quote)})`);
    if (!sc || sc.stale !== true || sc.candles.length !== 120) bad.push(`offline: the saved chart is not flagged stale (${JSON.stringify(detail.offline.chart)})`);
    if (none !== 'offline') bad.push(`offline: a symbol never fetched answered "${none}" instead of offline`);

    detail.hits = Object.fromEntries(fake.hits);
    if (bad.length) fail(`${bad.length} market checks failed: ${bad.join(' | ')}`, detail);
    log(`${Object.keys(want).length} quotes from ${Object.keys(detail.hits).length} fake sources, 3 conversions, indicators and 4 calculators match, offline answers are flagged stale`);
    return { ok: true, detail };
  } finally {
    await side?.cleanup().catch(() => {});
    await fake.close().catch(() => {});
  }
}
