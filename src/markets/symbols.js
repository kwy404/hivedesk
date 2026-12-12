// What a symbol or a name people type means: "PETR4" is a B3 stock (PETR4.SA on Yahoo), "BTC" a coin,
// "USDBRL" or "dolar" a currency pair, "SELIC" a rate, "TESOURO:IPCA+ 2035" a Tesouro title, "ouro" gold.
// Pure, no network. The local catalog also answers search() offline.

export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** Coins people ask for: symbol -> CoinGecko id and Yahoo base. */
export const COINS = Object.freeze({
  BTC: { id: 'bitcoin', name: 'Bitcoin' }, ETH: { id: 'ethereum', name: 'Ethereum' }, SOL: { id: 'solana', name: 'Solana' },
  XRP: { id: 'ripple', name: 'XRP' }, BNB: { id: 'binancecoin', name: 'BNB' }, ADA: { id: 'cardano', name: 'Cardano' },
  DOGE: { id: 'dogecoin', name: 'Dogecoin' }, LTC: { id: 'litecoin', name: 'Litecoin' }, DOT: { id: 'polkadot', name: 'Polkadot' },
  TRX: { id: 'tron', name: 'TRON' }, USDT: { id: 'tether', name: 'Tether' }, USDC: { id: 'usd-coin', name: 'USD Coin' },
  AVAX: { id: 'avalanche-2', name: 'Avalanche' }, LINK: { id: 'chainlink', name: 'Chainlink' }, MATIC: { id: 'matic-network', name: 'Polygon' },
  SHIB: { id: 'shiba-inu', name: 'Shiba Inu' }, TON: { id: 'the-open-network', name: 'Toncoin' }, XLM: { id: 'stellar', name: 'Stellar' }
});

/** Fiat currencies the converters know (ECB list plus common others Yahoo serves). */
export const FIAT = Object.freeze(['AUD', 'BGN', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'RUB', 'TWD', 'AED', 'SAR']);

/** Names and aliases (folded) to symbols. */
export const ALIASES = Object.freeze({
  ibovespa: '^BVSP', ibov: '^BVSP', bovespa: '^BVSP', 'sp500': '^GSPC', 's&p 500': '^GSPC', 's&p500': '^GSPC', 'sp 500': '^GSPC', spx: '^GSPC',
  nasdaq: '^IXIC', dow: '^DJI', 'dow jones': '^DJI', nikkei: '^N225', dax: '^GDAXI', ftse: '^FTSE', 'euro stoxx': '^STOXX50E', ifix: 'IFIX.SA', smll: 'SMAL11.SA',
  ouro: 'GOLD', gold: 'GOLD', oro: 'GOLD', or: 'GOLD', prata: 'SILVER', silver: 'SILVER', petroleo: 'OIL', oil: 'OIL', brent: 'OIL', wti: 'WTI', 'petroleo wti': 'WTI',
  bitcoin: 'BTC', ethereum: 'ETH', solana: 'SOL', dogecoin: 'DOGE', cardano: 'ADA', ripple: 'XRP', litecoin: 'LTC',
  dolar: 'USDBRL', dollar: 'USDBRL', 'dolar americano': 'USDBRL', euro: 'EURBRL', libra: 'GBPBRL', iene: 'JPYBRL', yen: 'JPYBRL',
  selic: 'SELIC', cdi: 'CDI', ipca: 'IPCA', inflacao: 'IPCA', poupanca: 'POUPANCA',
  petrobras: 'PETR4.SA', vale: 'VALE3.SA', itau: 'ITUB4.SA', 'banco do brasil': 'BBAS3.SA', bradesco: 'BBDC4.SA', ambev: 'ABEV3.SA', weg: 'WEGE3.SA', magalu: 'MGLU3.SA',
  apple: 'AAPL', microsoft: 'MSFT', google: 'GOOGL', alphabet: 'GOOGL', amazon: 'AMZN', tesla: 'TSLA', nvidia: 'NVDA', meta: 'META', netflix: 'NFLX'
});

/** Commodity names to Yahoo futures. */
export const COMMODITY = Object.freeze({ GOLD: { y: 'GC=F', name: 'Ouro (onca troy, USD)' }, SILVER: { y: 'SI=F', name: 'Prata (onca troy, USD)' }, OIL: { y: 'BZ=F', name: 'Petroleo Brent (barril, USD)' }, WTI: { y: 'CL=F', name: 'Petroleo WTI (barril, USD)' } });

export const RATES = Object.freeze(['SELIC', 'CDI', 'IPCA', 'POUPANCA']);

/** The local catalog for search(): [{ symbol, name, kind, exchange }]. */
export const CATALOG = Object.freeze([
  { symbol: '^BVSP', name: 'Ibovespa', kind: 'index', exchange: 'B3' }, { symbol: '^GSPC', name: 'S&P 500', kind: 'index', exchange: 'US' },
  { symbol: '^IXIC', name: 'Nasdaq Composite', kind: 'index', exchange: 'US' }, { symbol: '^DJI', name: 'Dow Jones', kind: 'index', exchange: 'US' },
  { symbol: 'IFIX.SA', name: 'IFIX (fundos imobiliarios)', kind: 'index', exchange: 'B3' },
  ...['PETR4 Petrobras PN', 'PETR3 Petrobras ON', 'VALE3 Vale', 'ITUB4 Itau Unibanco', 'BBAS3 Banco do Brasil', 'BBDC4 Bradesco', 'ABEV3 Ambev', 'WEGE3 WEG', 'MGLU3 Magazine Luiza', 'B3SA3 B3', 'RENT3 Localiza', 'SUZB3 Suzano', 'ELET3 Eletrobras', 'BOVA11 ETF Ibovespa (iShares)', 'IVVB11 ETF S&P 500 (iShares)', 'HGLG11 CSHG Logistica FII', 'MXRF11 Maxi Renda FII', 'KNRI11 Kinea Renda FII', 'XPML11 XP Malls FII']
    .map((s) => { const [t, ...n] = s.split(' '); return { symbol: `${t}.SA`, name: n.join(' '), kind: /11$/.test(t) ? (/FII/.test(s) ? 'fii' : 'etf') : 'stock', exchange: 'B3' }; }),
  ...['AAPL Apple', 'MSFT Microsoft', 'GOOGL Alphabet', 'AMZN Amazon', 'NVDA NVIDIA', 'TSLA Tesla', 'META Meta Platforms', 'NFLX Netflix', 'SPY SPDR S&P 500 ETF', 'QQQ Invesco QQQ']
    .map((s) => { const [t, ...n] = s.split(' '); return { symbol: t, name: n.join(' '), kind: /SPY|QQQ/.test(t) ? 'etf' : 'stock', exchange: 'US' }; }),
  ...Object.entries(COINS).map(([s, c]) => ({ symbol: s, name: c.name, kind: 'crypto', exchange: 'CoinGecko' })),
  ...['USDBRL Dolar em reais', 'EURBRL Euro em reais', 'GBPBRL Libra em reais', 'EURUSD Euro em dolares', 'USDJPY Dolar em ienes']
    .map((s) => { const [t, ...n] = s.split(' '); return { symbol: t, name: n.join(' '), kind: 'fx', exchange: 'FX' }; }),
  ...Object.entries(COMMODITY).map(([s, c]) => ({ symbol: s, name: c.name, kind: 'commodity', exchange: 'Futuros' })),
  { symbol: 'SELIC', name: 'Taxa Selic', kind: 'rate', exchange: 'BCB' }, { symbol: 'CDI', name: 'CDI', kind: 'rate', exchange: 'BCB' },
  { symbol: 'IPCA', name: 'IPCA (inflacao 12 meses)', kind: 'rate', exchange: 'BCB' }, { symbol: 'POUPANCA', name: 'Rendimento da poupanca', kind: 'rate', exchange: 'BCB' },
  { symbol: 'TESOURO:Tesouro Selic', name: 'Tesouro Selic', kind: 'tesouro', exchange: 'Tesouro Direto' },
  { symbol: 'TESOURO:Tesouro IPCA+', name: 'Tesouro IPCA+', kind: 'tesouro', exchange: 'Tesouro Direto' },
  { symbol: 'TESOURO:Tesouro Prefixado', name: 'Tesouro Prefixado', kind: 'tesouro', exchange: 'Tesouro Direto' }
]);

/**
 * What a symbol means.
 * @returns {{ kind: 'stock'|'index'|'crypto'|'fx'|'commodity'|'rate'|'tesouro', symbol: string, yahoo?: string, coin?: string, vs?: string, from?: string, to?: string, name?: string, query?: string }}
 */
export function parseSymbol(input) {
  const raw = String(input || '').trim();
  if (!raw) throw Object.assign(new Error('no symbol'), { code: 'not_found' });
  if (/^tesouro[:\s]/i.test(raw)) return { kind: 'tesouro', symbol: `TESOURO:${raw.replace(/^tesouro[:\s]*/i, '').trim()}`, query: raw.replace(/^tesouro:\s*/i, '').trim() };
  const alias = ALIASES[fold(raw)];
  const s = (alias || raw).toUpperCase().replace(/\s+/g, '');
  if (RATES.includes(s)) return { kind: 'rate', symbol: s };
  if (COMMODITY[s]) return { kind: 'commodity', symbol: s, yahoo: COMMODITY[s].y, name: COMMODITY[s].name };
  if (COINS[s]) return { kind: 'crypto', symbol: s, coin: COINS[s].id, vs: 'USD', yahoo: `${s}-USD`, name: COINS[s].name };
  // BTCBRL, BTC-BRL, BTC/USD
  const cp = /^([A-Z0-9]{2,6})[-/]?(USD|BRL|EUR|GBP|JPY)$/.exec(s);
  if (cp && COINS[cp[1]]) return { kind: 'crypto', symbol: `${cp[1]}${cp[2] === 'USD' ? '' : cp[2]}`, coin: COINS[cp[1]].id, vs: cp[2], yahoo: `${cp[1]}-${cp[2]}`, name: COINS[cp[1]].name };
  const fx = /^([A-Z]{3})[/-]?([A-Z]{3})(?:=X)?$/.exec(s);
  if (fx && FIAT.includes(fx[1]) && FIAT.includes(fx[2])) return { kind: 'fx', symbol: `${fx[1]}${fx[2]}`, from: fx[1], to: fx[2], yahoo: `${fx[1]}${fx[2]}=X`, name: `${fx[1]}/${fx[2]}` };
  if (/^[A-Z]{4}\d{1,2}F?$/.test(s)) return { kind: 'stock', symbol: `${s.replace(/F$/, '')}.SA`, yahoo: `${s.replace(/F$/, '')}.SA` };
  if (s.startsWith('^')) return { kind: 'index', symbol: s, yahoo: s };
  if (/=F$/.test(s)) return { kind: 'commodity', symbol: s, yahoo: s };
  if (/^[A-Z0-9.\-=]{1,15}$/.test(s)) return { kind: 'stock', symbol: s, yahoo: s };
  throw Object.assign(new Error(`not a symbol: ${raw}`), { code: 'not_found' });
}

/** The local catalog matches of a query (offline search). */
export function searchCatalog(q, max = 8) {
  const f = fold(q);
  if (!f) return [];
  const alias = ALIASES[f];
  const scored = [];
  for (const it of CATALOG) {
    const sym = fold(it.symbol.replace(/\.SA$/, ''));
    const name = fold(it.name);
    let score = 0;
    if (alias && (it.symbol === alias || it.symbol === `${alias}`)) score = 100;
    else if (sym === f) score = 90;
    else if (sym.startsWith(f)) score = 70;
    else if (name.startsWith(f)) score = 60;
    else if (name.includes(f)) score = 40;
    if (score) scored.push({ ...it, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max).map(({ score, ...it }) => it);
}
