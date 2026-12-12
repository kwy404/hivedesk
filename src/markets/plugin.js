// The markets plug-in: live quotes, charts, comparisons, rates and calculators for the chat (cards and tools),
// the Mercados screen and the watchlist with price alerts (alerts are routines, so they run in the background,
// respect quiet hours and reach the paired phone). Commands are for the person at this computer.
//   markets.quote { symbol }                    -> quote
//   markets.chart { symbols, range, indicators? } -> { series: [{ symbol, quote, candles, summary? }], range }
//   markets.convert { amount, from, to, ptax? } -> conversion       markets.search { q } -> { results }
//   markets.rates {}  markets.tesouro {}        markets.calc { kind, args } -> result
//   markets.watch.list {} -> { items }   markets.watch.add { symbol }   markets.watch.remove { symbol }
//   markets.watch.alert { symbol, above?, below?, dropPct?, rsiAbove?, rsiBelow? } -> { routine }
import fs from 'node:fs';
import path from 'node:path';
import { createMarkets, DISCLAIMER, RANGES } from './index.js';
import { summarize, sma, ema, rsi, macd, bollinger } from './indicators.js';
import { detectMarkets } from './intent.js';
import { compound, fixedIncome, position, fxCost } from './calc.js';
import { SOURCES } from './sources.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const DISCLAIMERS = { pt: DISCLAIMER, en: 'information, not investment advice', es: 'informacion, no recomendacion de inversion', fr: 'information, pas un conseil en investissement', de: 'Information, keine Anlageempfehlung', it: 'informazione, non consulenza di investimento', ja: '情報であり投資助言ではありません', ko: '정보이며 투자 권유가 아닙니다', zh: '仅供参考，不构成投资建议', ru: 'информация, не инвестиционная рекомендация' };
export const disclaimerFor = (lang = 'pt-BR') => DISCLAIMERS[String(lang).slice(0, 2)] || DISCLAIMERS.en;

/** At most `max` candles: neighbours merged (open of the first, high and low of all, close of the last, volume summed). */
export function compact(candles, max = 160) {
  const cs = candles || [];
  if (cs.length <= max) return cs.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v || 0]);
  const k = Math.ceil(cs.length / max);
  const out = [];
  for (let i = 0; i < cs.length; i += k) {
    const g = cs.slice(i, i + k);
    out.push([g.at(-1).t, g[0].o, Math.max(...g.map((x) => x.h)), Math.min(...g.map((x) => x.l)), g.at(-1).c, g.reduce((a, b) => a + (b.v || 0), 0)]);
  }
  return out;
}

/**
 * Indicator lines for the chart overlays, computed on the full series and picked at the same points as compact()
 * (the end of each bucket), rounded; null where there is not enough data yet.
 */
export function overlays(candles, max = 160) {
  const cs = (candles || []).map((x) => (Array.isArray(x) ? { t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] } : x));
  const k = cs.length <= max ? 1 : Math.ceil(cs.length / max);
  const pick = (a) => {
    const out = [];
    for (let i = 0; i < a.length; i += k) { const v = a[Math.min(a.length - 1, i + k - 1)]; out.push(v == null ? null : Math.round(v * 1e4) / 1e4); }
    return out;
  };
  const m = macd(cs);
  const b = bollinger(cs);
  return { sma20: pick(sma(cs, 20)), sma50: pick(sma(cs, 50)), ema20: pick(ema(cs, 20)), bbUpper: pick(b.upper), bbLower: pick(b.lower), rsi: pick(rsi(cs)), macd: pick(m.macd), signal: pick(m.signal), hist: pick(m.histogram) };
}

const srcOf = (name) => Object.values(SOURCES).find((s) => s.name === name) || { name: name || '', url: '' };

export function quoteText(q) {
  const ch = q.changePct != null ? ` (${q.changePct > 0 ? '+' : ''}${Math.round(q.changePct * 100) / 100}% vs previous close)` : '';
  return `${q.name || q.symbol} [${q.symbol}]: ${q.price} ${q.unit || q.currency || ''}${ch}; source ${q.source}, data time ${q.at}${q.delayMin ? `, delayed about ${q.delayMin} min` : ''}${q.stale ? ', OFFLINE: this is the last saved value' : ''}${q.marketCap ? `, market cap ${Math.round(q.marketCap)}` : ''}${q.volume ? `, volume ${Math.round(q.volume)}` : ''}${q.rate != null && q.kind === 'tesouro' ? `, rate ${q.rate}% a.a., maturity ${q.maturity}` : ''}.`;
}

/**
 * The end to end tests' fake sources (test/smoke/lib/fakemarket.mjs): with HIVEDESK_MARKETS_FAKE set to a
 * loopback address, every source call goes to <that address>/<host>/<path> instead of the real host. Any other
 * address is ignored, so this can never send market calls to a remote machine.
 * @returns {typeof fetch | null}
 */
export function fakeSourcesFetch(env = process.env, f = globalThis.fetch) {
  const raw = String(env.HIVEDESK_MARKETS_FAKE || '').trim().replace(/\/+$/, '');
  if (!raw || typeof f !== 'function') return null;
  let base;
  try { base = new URL(raw); } catch { return null; }
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) return null;
  return (url, init) => { const u = new URL(String(url)); return f(`${raw}/${u.host}${u.pathname}${u.search}`, init); };
}

/**
 * @param {{ bus?, server, config: { home }, fetch?, world?, routines?: () => object, markets? }} o
 */
export default function marketsPlugin(o) {
  const { server, config = {} } = o;
  const markets = o.markets || createMarkets({ home: config.home || null, fetch: o.fetch || fakeSourcesFetch() || undefined });
  const dir = config.home ? path.join(config.home, 'markets') : null;
  const wlFile = dir ? path.join(dir, 'watchlist.json') : null;
  let watch = [];
  try { if (wlFile) watch = JSON.parse(fs.readFileSync(wlFile, 'utf8')); } catch { watch = []; }
  if (!Array.isArray(watch)) watch = [];
  const saveWatch = () => { if (!wlFile) return; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(wlFile, JSON.stringify(watch, null, 1)); } catch { /* best effort */ } };

  async function chart(symbols, range = '1m', { indicators = true, signal } = {}) {
    const rg = RANGES.includes(range) ? range : '1m';
    const series = [];
    for (const s of symbols.slice(0, 4)) {
      const [q, h] = await Promise.all([markets.quote(s, { signal }).catch((err) => ({ symbol: s, error: err.code || 'failed' })), markets.history(s, rg, { signal })]);
      const summary = indicators && h.length >= 30 ? (({ text, ...rest }) => ({ ...rest, text }))(summarize(h)) : null;
      const rows = compact(h);
      series.push({ symbol: q.symbol || s, name: q.name || s, currency: q.currency || '', quote: q.error ? null : q, candles: rows, lines: indicators ? overlays(h) : null, source: h.source, stale: !!h.stale, summary });
    }
    return { range: rg, series };
  }

  async function lookup(tool, args, ctx = {}) {
    if (tool === 'quote') {
      const q = await markets.quote(args.symbol, ctx);
      return { card: { kind: 'market', mode: 'quote', quotes: [q], source: srcOf(q.source), at: q.at, delayMin: q.delayMin, stale: q.stale }, text: quoteText(q) };
    }
    if (tool === 'rates') {
      const r = await markets.rates(ctx);
      const quotes = Object.values(r).filter((x) => !x.error);
      if (!quotes.length) throw fail('offline', 'no rates');
      return { card: { kind: 'market', mode: 'rates', quotes, source: srcOf(quotes[0].source), at: quotes[0].at }, text: quotes.map(quoteText).join('\n') };
    }
    if (tool === 'chart' || tool === 'compare') {
      const syms = tool === 'chart' ? [args.symbol] : args.symbols;
      const c = await chart(syms, args.range, { indicators: tool === 'chart', signal: ctx.signal });
      const lines = c.series.map((s) => {
        const first = s.candles[0]?.[4], last = s.candles.at(-1)?.[4];
        const pct = first ? Math.round(((last - first) / first) * 10000) / 100 : null;
        return `${s.name} [${s.symbol}] over ${c.range}: from ${first} to ${last} ${s.currency} (${pct > 0 ? '+' : ''}${pct}%), source ${s.source}${s.quote ? `; now ${s.quote.price}${s.quote.delayMin ? `, delayed ${s.quote.delayMin} min` : ''}` : ''}.${s.summary ? `\nIndicators: ${s.summary.text}` : ''}`;
      });
      return { card: { kind: 'market', mode: tool, range: c.range, series: c.series, indicators: !!args.indicators, source: srcOf(c.series[0]?.source), at: c.series[0]?.quote?.at || new Date().toISOString(), stale: c.series.some((s) => s.stale) }, text: lines.join('\n') };
    }
    throw fail('not_found', `no lookup ${tool}`);
  }

  const provider = {
    name: 'markets',
    async forTurn(a) {
      const intents = detectMarkets(a.text);
      if (!intents.length) return null;
      const cards = [], lines = [], used = [], failed = [];
      await Promise.all(intents.slice(0, 3).map(async (it) => {
        try { const r = await lookup(it.tool, it.args, { signal: a.signal }); cards.push(r.card); lines.push(r.text); used.push(`market.${it.tool}`); } catch (err) {
          failed.push({ tool: `market.${it.tool}`, code: err.code || 'offline' });
          cards.push({ kind: 'market', failed: true, code: err.code || 'offline', mode: it.tool });
          lines.push(err.code === 'not_found' ? `Live market data: ${it.args.symbol || (it.args.symbols || []).join(', ')} was not found. Say so; do not guess.` : 'Live market data could not be checked now (no internet or the source did not answer). Say so plainly; never invent prices.');
        }
      }));
      const head = used.length ? `Market data fetched just now. Use these numbers, say the source, the time and the delay in one short phrase, explain indicators in plain words when shown, and end with this exact line in the user's language: "${disclaimerFor(a.lang)}".` : '';
      return { prompt: [head, ...lines].filter(Boolean).join('\n'), cards, used, failed };
    },
    chatToolset() {
      const tools = [
        { name: 'market_quote', description: 'Current price of a stock, ETF, FII, index, currency pair, crypto, commodity or Brazilian rate. Symbols like PETR4, VALE3, AAPL, ^BVSP, BTC, USDBRL, GOLD, SELIC, CDI, IPCA, "TESOURO:IPCA+ 2035".', params: { symbol: 'string' } },
        { name: 'market_chart', description: 'Price history and technical indicators (RSI, MACD, moving averages, Bollinger, support and resistance) of one symbol, or a comparison of 2 to 4 symbols. range: 1d, 5d, 1m, 3m, 6m, ytd, 1y, 5y.', params: { symbols: 'array', range: 'string' } },
        { name: 'market_convert', description: 'Convert an amount between currencies or crypto (USD, BRL, EUR, BTC...). ptax true for the official Banco Central rate.', params: { amount: 'number', from: 'string', to: 'string', ptax: 'boolean' } },
        { name: 'finance_calc', description: 'Finance calculators. kind: compound (principal, monthly, ratePct, per month|year, months), fixed_income (amount, days, cdi, selic, cdbPct, lciPct), position (qty, buy, now, fees, kind stock|crypto|fii), fx_cost (amount, rate, kind card|cash|transfer|invest, spreadPct).', params: { kind: 'string', args: 'object' } }
      ];
      return {
        list: () => tools,
        async run(call, ctx = {}) {
          const a = call?.args || {};
          try {
            if (call.tool === 'market_quote') return withSources(await lookup('quote', { symbol: String(a.symbol || '') }, ctx), ctx.lang);
            if (call.tool === 'market_chart') {
              const syms = (Array.isArray(a.symbols) ? a.symbols : [a.symbols || a.symbol]).filter(Boolean).map(String);
              return withSources(await lookup(syms.length > 1 ? 'compare' : 'chart', syms.length > 1 ? { symbols: syms, range: a.range } : { symbol: syms[0], range: a.range, indicators: true }, ctx), ctx.lang);
            }
            if (call.tool === 'market_convert') {
              const c = await markets.convert(Number(a.amount) || 1, a.from, a.to, { ptax: !!a.ptax, signal: ctx.signal });
              return { text: `${c.amount} ${c.from} = ${c.value} ${c.to} (rate ${c.rate}, ${c.source}, ${c.at}${c.stale ? ', offline: last saved rate' : ''}).`, card: { kind: 'currency', from: c.from, to: c.to, rate: c.rate, amount: c.amount, value: c.value, date: String(c.at).slice(0, 10), source: srcOf(c.source), at: c.at } };
            }
            if (call.tool === 'finance_calc') {
              const r = calc(String(a.kind || ''), a.args || a);
              return { text: `${JSON.stringify(r)}\nSay the main numbers in plain words and end with: "${disclaimerFor(ctx.lang)}".`, card: { kind: 'market', mode: 'calc', calc: String(a.kind || ''), args: a.args || a, result: r } };
            }
          } catch (err) {
            return { error: true, text: err.code === 'offline' ? 'No internet connection: market data could not be checked. Tell the user; do not guess.' : `Could not check: ${String(err.message || err).slice(0, 200)}` };
          }
          return { error: true, text: `There is no tool called ${call?.tool}.` };
        }
      };
    }
  };
  const withSources = (r, lang) => ({ text: `${r.text}\nEnd with: "${disclaimerFor(lang)}".`, card: r.card, sources: [{ kind: 'web', title: `${r.card.source?.name || 'market data'} (${r.card.at || ''})`, url: r.card.source?.url || '', text: r.text }] });
  try { o.world?.use?.(provider); } catch { /* no world: commands only */ }

  function calc(kind, a = {}) {
    if (kind === 'compound') return compound(a);
    if (kind === 'fixed_income') return fixedIncome(a);
    if (kind === 'position') return position(a);
    if (kind === 'fx_cost') return fxCost(a);
    throw fail('bad_request', 'unknown calculator');
  }

  const local = (fn) => async (d, client, ctx) => {
    if ((ctx?.origin?.kind || 'user') !== 'user') throw fail('forbidden', 'This is for the person at this computer.');
    return fn(d || {});
  };
  const cmd = (name, fn) => server.command(name, local(fn), { local: true });
  cmd('markets.quote', (d) => markets.quote(String(d.symbol || '')));
  cmd('markets.chart', (d) => chart((Array.isArray(d.symbols) ? d.symbols : [d.symbol]).filter(Boolean).map(String), String(d.range || '1m'), { indicators: d.indicators !== false }));
  cmd('markets.convert', (d) => markets.convert(Number(d.amount) || 1, d.from, d.to, { ptax: !!d.ptax }));
  cmd('markets.search', async (d) => ({ results: await markets.search(String(d.q || '')) }));
  cmd('markets.rates', () => markets.rates());
  cmd('markets.tesouro', () => markets.tesouro());
  cmd('markets.calc', (d) => calc(String(d.kind || ''), d.args || {}));
  cmd('markets.watch.list', async () => {
    const items = await Promise.all(watch.map(async (w) => { try { return { ...w, quote: await markets.quote(w.symbol) }; } catch (err) { return { ...w, error: err.code || 'failed' }; } }));
    return { items, disclaimer: DISCLAIMER };
  });
  cmd('markets.watch.add', (d) => {
    const symbol = String(d.symbol || '').trim().slice(0, 40);
    if (!symbol) throw fail('bad_request', 'no symbol');
    if (!watch.some((w) => w.symbol === symbol)) { watch.push({ symbol, addedAt: Date.now() }); saveWatch(); }
    return { items: watch };
  });
  cmd('markets.watch.remove', (d) => { watch = watch.filter((w) => w.symbol !== String(d.symbol || '')); saveWatch(); return { items: watch }; });
  cmd('markets.watch.alert', async (d) => {
    const engine = o.routines?.()?.engine;
    if (!engine) throw fail('unsupported', 'routines are not available');
    const symbol = String(d.symbol || '');
    const items = [];
    if (Number.isFinite(Number(d.above)) && d.above !== '' && d.above != null) items.push({ kind: 'crosses', dir: 'above', value: Number(d.above) });
    if (Number.isFinite(Number(d.below)) && d.below !== '' && d.below != null) items.push({ kind: 'crosses', dir: 'below', value: Number(d.below) });
    if (Number(d.dropPct) > 0) items.push({ kind: 'movedPct', pct: Number(d.dropPct), dir: 'down', since: 'notified' });
    const rsi = Number(d.rsiAbove) > 0 || Number(d.rsiBelow) > 0;
    if (!items.length && !rsi) throw fail('bad_request', 'say when to alert');
    const out = [];
    if (items.length) {
      out.push(await engine.create({
        name: `${symbol}: ${d.label || 'alerta'}`, area: 'investor', text: '', trigger: { type: 'value', source: { kind: 'quote', symbol }, everyMs: 5 * 60e3 },
        conditions: items.length > 1 ? { op: 'or', items } : items[0], actions: [{ type: 'notify', title: symbol, text: '{{label}}: {{value}} {{unit}} ({{source}}, {{time}}). ' + DISCLAIMER }]
      }));
    }
    if (rsi) {
      const dir = Number(d.rsiAbove) > 0 ? 'above' : 'below';
      out.push(await engine.create({
        name: `RSI ${symbol} ${dir === 'above' ? '>' : '<'} ${d.rsiAbove || d.rsiBelow}`, area: 'investor', trigger: { type: 'value', source: { kind: 'indicator', symbol, name: 'rsi', range: '6m' }, everyMs: 30 * 60e3 },
        conditions: { kind: 'crosses', dir, value: Number(d.rsiAbove || d.rsiBelow) }, actions: [{ type: 'notify', title: `RSI ${symbol}`, text: 'RSI {{value}}. ' + DISCLAIMER }]
      }));
    }
    const w = watch.find((x) => x.symbol === symbol);
    if (w) { w.alerts = [...(w.alerts || []), ...out.map((r) => r.id)]; saveWatch(); }
    return { routines: out };
  });

  return { markets, provider, lookup, chart, close() { markets.close(); } };
}
