// Which market lookups a chat message needs, without a model: "cotacao da PETR4", "como esta o ibovespa",
// "compara PETR4 com VALE3 no ano", "bitcoin vs ouro em 5 anos", "real vs dolar desde 2020", "grafico do BTC",
// "quanto esta a selic", "tesouro ipca 2035", "RSI do bitcoin". Simple currency and crypto price questions stay
// with src/world (its exchange and crypto cards); this adds stocks, indexes, rates, Tesouro, commodities,
// charts, comparisons and indicators. Pure.
import { fold, ALIASES, COINS, parseSymbol } from './symbols.js';

const MARKET = /\b(cotacao|cotacoes|acao|acoes|bolsa|ibovespa|ibov|indice|stock|stocks|share price|quote|ticker|fii|fiis|etf|nasdaq|dow jones|s&p|sp500|preco da|preco do|price of|como (?:esta|ta|fechou|abriu)|subiu|caiu|valorizou|desvalorizou|rendimento|dividendos?|grafico|chart|historico|history|compar[ae]\w*|versus|vs\.?|rsi|macd|bollinger|media movel|moving average|suporte|resistencia|support|resistance|indicador(?:es)?|indicators?)\b/;
const CHART = /\b(grafico|chart|historico|history|evolucao|desempenho|performance|compar[ae]\w*|versus|vs\.?|desde \d{4}|since \d{4}|nos? ultimos?|in the last|em \d+ anos?|in \d+ years?|no ano|this year|este ano|rsi|macd|bollinger|media movel|moving average|suporte|resistencia|support|resistance|indicador(?:es)?|indicators?|tendencia|trend)\b/;
const INDICATORS = /\b(rsi|macd|bollinger|media movel|moving average|mm\d+|sma|ema|suporte|resistencia|support|resistance|indicador(?:es)?|indicators?|analise tecnica|technical analysis|sobrecomprad\w*|overbought|sobrevendid\w*|oversold)\b/;
const RATE = /\b(selic|cdi|ipca|inflacao|poupanca)\b/;
const TESOURO = /\btesouro\s+(selic|ipca\+?|prefixado|renda\+?|educa\+?)(?:\s+(?:com juros semestrais\s+)?(\d{4}))?/;
const TICKER = /\b([A-Z]{4}\d{1,2})\b/g;
const AMBIGUOUS = new Set(['meta', 'real']);
const US = /\b(AAPL|MSFT|GOOGL|GOOG|AMZN|NVDA|TSLA|META|NFLX|SPY|QQQ|VOO|IVV)\b/g;

/** The range a message asks for: '1d' .. '5y'. */
export function rangeOf(text, now = Date.now()) {
  const t = fold(text);
  const y = /\b(?:desde|since|depuis|seit|dal|desde el)\s+(\d{4})\b/.exec(t);
  if (y) { const yrs = new Date(now).getUTCFullYear() - Number(y[1]); return yrs <= 0 ? 'ytd' : yrs <= 1 ? '1y' : '5y'; }
  const n = /\b(?:em|nos? ultimos?|in(?: the last)?|ultimos?|last|en)\s+(\d{1,2})\s+(anos?|years?|meses|months?|dias|days?|semanas?|weeks?)\b/.exec(t);
  if (n) {
    const k = Number(n[1]), u = n[2];
    if (/^an|^ye/.test(u)) return k >= 2 ? '5y' : '1y';
    if (/^mes|^mon/.test(u)) return k <= 1 ? '1m' : k <= 3 ? '3m' : k <= 6 ? '6m' : '1y';
    if (/^sem|^we/.test(u)) return k <= 1 ? '5d' : '1m';
    return k <= 1 ? '1d' : k <= 7 ? '5d' : '1m';
  }
  if (/\b(hoje|today|intraday|agora|now)\b/.test(t)) return '1d';
  if (/\b(semana|week)\b/.test(t)) return '5d';
  if (/\b(no ano|este ano|this year|ytd|no ano de)\b/.test(t)) return 'ytd';
  if (/\b(ano|year|12 meses|12 months)\b/.test(t)) return '1y';
  if (/\b(mes|month)\b/.test(t)) return '1m';
  if (/\b(5 anos|five years|cinco anos)\b/.test(t)) return '5y';
  return INDICATORS.test(t) ? '6m' : '1m';
}

/** The symbols a message names, in order (B3 tickers, US tickers, names like ibovespa, ouro, bitcoin, dolar). */
export function symbolsIn(text) {
  const raw = String(text || '');
  const t = fold(raw);
  const found = [];
  const add = (s, at, explicit = false) => { try { const p = parseSymbol(s); if (!found.some((x) => x.symbol === p.symbol)) found.push({ symbol: p.symbol, kind: p.kind, at, explicit }); } catch { /* not a symbol */ } };
  for (const m of raw.toUpperCase().matchAll(TICKER)) add(m[1], m.index, true);
  for (const m of raw.matchAll(US)) add(m[1], m.index, true);
  const names = Object.keys(ALIASES).filter((k) => k.length >= 3 && !AMBIGUOUS.has(k)).sort((a, b) => b.length - a.length);
  for (const k of names) {
    const re = new RegExp(`(^|[^a-z0-9&])${k.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}($|[^a-z0-9])`);
    const m = re.exec(t);
    if (m) add(ALIASES[k], m.index);
  }
  for (const s of Object.keys(COINS)) { const m = new RegExp(`\\b${s.toLowerCase()}\\b`).exec(t); if (m && s.length >= 3) add(s, m.index); }
  return found.sort((a, b) => a.at - b.at).map(({ symbol, kind, explicit }) => ({ symbol, kind, explicit }));
}

/**
 * The lookups a message needs: [{ tool: 'quote'|'chart'|'compare'|'rates'|'tesouro', args }].
 * @param {string} text
 */
export function detectMarkets(text, now = Date.now()) {
  const t = fold(text);
  if (!t || t.length > 600) return [];
  const out = [];
  const tz = TESOURO.exec(t);
  if (tz) out.push({ tool: 'quote', args: { symbol: `TESOURO:${tz[1]}${tz[2] ? ` ${tz[2]}` : ''}` } });
  const syms = symbolsIn(text).filter((s) => s.kind !== 'tesouro' && !(tz && s.kind === 'rate'));
  const marketWords = MARKET.test(t) || RATE.test(t);
  const wantsChart = CHART.test(t);
  const range = rangeOf(text, now);
  // Plain currency and coin prices are answered by src/world unless a chart or a comparison is asked.
  const own = syms.filter((s) => wantsChart || !['fx', 'crypto'].includes(s.kind));
  if (!own.length && !tz) {
    if (RATE.test(t) && !syms.length) out.push({ tool: 'rates', args: {} });
    return out;
  }
  // a bare name ("vale", "ouro") without market words is not a market question; a ticker (PETR4) is
  if (!marketWords && !own.some((s) => s.explicit)) return out;
  if (own.length >= 2 && wantsChart) out.push({ tool: 'compare', args: { symbols: own.slice(0, 4).map((s) => s.symbol), range } });
  else for (const s of own.slice(0, 3)) {
    if (wantsChart) out.push({ tool: 'chart', args: { symbol: s.symbol, range, indicators: INDICATORS.test(t) } });
    else out.push({ tool: 'quote', args: { symbol: s.symbol } });
  }
  return out;
}

/** Whether a message asks for indicators (RSI, MACD...). */
export const wantsIndicators = (text) => INDICATORS.test(fold(text));
