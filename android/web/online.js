// The phone's own online answers, with no computer paired: weather (Open-Meteo, with its geocoding), money
// (Frankfurter, the European Central Bank's reference rates), crypto prices (CoinGecko) and web search
// (DuckDuckGo's HTML page, parsed). Every request goes through the app's native network path (N.request,
// HiveNative.request), so the sites answer whatever their CORS rules. The chat on the phone asks lookup()
// first (logic.js chatBackend): weather, money and crypto are answered right away from the data, with the
// source; a search gives the model the results to answer from, and the sources are listed under the answer.
// Without the internet each one says so plainly, with the exact reason. Pure: request, t and locale are passed in
// (test/android/online.test.js).

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

export const SOURCES = Object.freeze({
  weather: { name: 'Open-Meteo', url: 'https://open-meteo.com' },
  currency: { name: 'Frankfurter (ECB)', url: 'https://frankfurter.dev' },
  crypto: { name: 'CoinGecko', url: 'https://www.coingecko.com' }
});

// ------------------------------------------------------------------ what the person asked for

// \b of JavaScript only knows ASCII letters ("amanhã", "está", "погода" would never match): every pattern below
// is rebuilt with a word boundary that knows all letters.
const UB = '(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))';
const R = (re) => new RegExp(re.source.replaceAll('\\b', UB), re.flags.includes('u') ? re.flags : `${re.flags}u`);

const WEATHER = R(/\b(weather|forecast|clima|previs[aã]o do tempo|temperatura|vai chover|chover|chuva|wetter|m[eé]t[eé]o|meteo|tiempo en|el tiempo|pogoda|погода|天气|天気|날씨)\b|\btempo (em|no|na|hoje|amanh[aã]|agora)\b|\bcomo (est[aá]|t[aá]|vai) o tempo\b|天气|天気|날씨|погод/i);
const SEARCH = R(/^\s*(pesquis[ae]r?|pesquisa|search(?: the web)?(?: for)?|look up|procur[ae]r?|busc[ae]r?|google|recherche[rz]?|such[e]?n?|cerca(?:re)?|найди|поиск|搜索|検索|검색)\b[\s:,]*/i);
const ONLINE_WORDS = R(/\b(na internet|na web|on the web|on the internet|online|en internet|sur internet|im internet|su internet)\b/i);
const NEWS = R(/\b(not[ií]cias?|news|latest|[uú]ltimas|quem ganhou|who won|placar|score of|resultado do jogo|elei[cç][aã]o|election|noticias|nouvelles|nachrichten|notizie)\b/i);
const PRICE_WORDS = R(/\b(pre[cç]o|cota[cç][aã]o|price|quanto|vale|valor|value|worth|hoje|today|now|agora|est[aá]|precio|prix|preis|prezzo|курс|цена)\b/i);
const RATE_WORDS = R(/\b(cota[cç][aã]o|c[aâ]mbio|exchange|rate|converte?r?|convert|quanto (é|e|vale|est[aá]|d[aá])|how much|em|to|in|para|en|nach|in)\b/i);

/** Currency words to ISO codes (the ones Frankfurter has). */
const CURRENCIES = [
  [/\b(usd|d[oó]lar(es)?( americanos?)?|dollars?)\b|us\$|(?<![rR\p{L}])\$/i, 'USD'],
  [/\b(brl|reais)\b|r\$/i, 'BRL'],
  [/\b(eur|euros?)\b|€/i, 'EUR'],
  [/\b(gbp|libras?( esterlinas?)?|pounds?( sterling)?)\b|£/i, 'GBP'],
  [/\b(jpy|ienes?|yen|円)\b/i, 'JPY'],
  [/\b(cny|yuan|renminbi|人民币)\b/i, 'CNY'],
  [/\b(chf|francos? su[ií][cç]os?|swiss francs?)\b/i, 'CHF'],
  [/\b(cad|d[oó]lar(es)? canadense?s?|canadian dollars?)\b/i, 'CAD'],
  [/\b(aud|d[oó]lar(es)? australianos?|australian dollars?)\b/i, 'AUD'],
  [/\b(mxn|pesos? mexicanos?|mexican pesos?)\b/i, 'MXN'],
  [/\b(krw|won)\b|원/i, 'KRW'],
  [/\b(inr|r[uú]pias?|rupees?)\b/i, 'INR']
].map(([re, code]) => [R(re), code]);
const COINS = [
  [/\b(bitcoin|btc)\b/i, 'bitcoin', 'Bitcoin'],
  [/\b(ethereum|eth|ether)\b/i, 'ethereum', 'Ethereum'],
  [/\b(solana)\b/i, 'solana', 'Solana'],
  [/\b(dogecoin|doge)\b/i, 'dogecoin', 'Dogecoin'],
  [/\b(cardano)\b/i, 'cardano', 'Cardano'],
  [/\b(xrp|ripple)\b/i, 'ripple', 'XRP'],
  [/\b(litecoin|ltc)\b/i, 'litecoin', 'Litecoin'],
  [/\b(tether|usdt)\b/i, 'tether', 'Tether'],
  [/\b(bnb|binance coin)\b/i, 'binancecoin', 'BNB']
].map(([re, id, name]) => [R(re), id, name]);

/** The person's own currency, from the app language (Brazil: reais; elsewhere the euro or the dollar). */
export function homeCurrency(locale = 'en') {
  const l = String(locale);
  if (l === 'pt-BR' || l === 'pt') return 'BRL';
  if (['de', 'fr', 'it', 'es'].includes(l)) return 'EUR';
  if (l === 'ja') return 'JPY';
  if (l === 'ko') return 'KRW';
  if (l === 'zh-CN') return 'CNY';
  return 'USD';
}

/** A number written by a person: "1.234,56", "1,234.56", "100", "2,5". */
export function parseAmount(s) {
  let x = String(s || '').replace(/\s/g, '');
  if (!x) return NaN;
  if (/,\d{1,2}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else x = x.replace(/,/g, '');
  return Number(x);
}

const PREP = new Set(['em', 'in', 'en', 'na', 'no', 'para', 'for', 'at', 'à', 'a', 'im', 'de', 'of', 'pour', 'per', 'в', 'во']);
const TIME_WORD = R(/^(hoje|amanh[aã]|agora|now|today|tomorrow|tonight|hoy|ma[nñ]ana|heute|morgen|oggi|domani|demain|aujourd'hui|please|por|favor|this|esta|nesta|semana|week|weekend|fim)$/i);
const ARTICLE = /^(the|o|a|la|le|el|der|die|das)$/i;

/** The place of a weather question ("weather in Lisbon tomorrow" -> "Lisbon"), or '' when none is named. */
export function placeOf(text) {
  const toks = String(text || '').replace(/[?!.;:]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  for (let i = toks.length - 2; i >= 0; i--) {
    if (!PREP.has(toks[i].toLowerCase())) continue;
    let rest = toks.slice(i + 1);
    const cut = rest.findIndex((w) => TIME_WORD.test(w));
    if (cut >= 0) rest = rest.slice(0, cut);
    while (rest.length > 1 && ARTICLE.test(rest[0])) rest = rest.slice(1);
    if (!rest.length || WEATHER.test(rest.join(' ')) || rest.every((w) => ARTICLE.test(w))) continue;
    return rest.join(' ').replace(/,+$/, '').slice(0, 80);
  }
  return '';
}

/**
 * What the person asked for: { kind: 'weather', place } | { kind: 'crypto', coin, name, vs } |
 * { kind: 'currency', amount, from, to } | { kind: 'search', query } | null (a plain chat message).
 */
export function detectIntent(text, locale = 'en') {
  const s = String(text || '').trim();
  if (!s || s.length > 400) return null;
  const words = s.split(/\s+/).length;
  const explicit = SEARCH.exec(s);
  if (!explicit && WEATHER.test(s)) return { kind: 'weather', place: placeOf(s) };
  const found = CURRENCIES.map(([re, code]) => { const m = re.exec(s); return m ? { code, at: m.index } : null; }).filter(Boolean).sort((a, b) => a.at - b.at);
  if (!explicit) {
    const coin = COINS.find(([re]) => re.test(s));
    if (coin && (PRICE_WORDS.test(s) || words <= 4)) {
      const vs = found.find((c) => c.code !== 'USD')?.code || (found[0]?.code) || homeCurrency(locale);
      return { kind: 'crypto', coin: coin[1], name: coin[2], vs: vs.toLowerCase() };
    }
    if (found.length >= 2 || (found.length === 1 && (RATE_WORDS.test(s) || PRICE_WORDS.test(s)) && words <= 12)) {
      const num = /(\d[\d.,\s]*\d|\d)/.exec(s);
      const amount = num ? parseAmount(num[1]) : 1;
      let from = found[0].code;
      let to = found[1]?.code || homeCurrency(locale);
      if (from === to) to = from === 'USD' ? 'EUR' : 'USD';
      return { kind: 'currency', amount: Number.isFinite(amount) && amount > 0 ? amount : 1, from, to };
    }
  }
  if (explicit || ONLINE_WORDS.test(s) || NEWS.test(s)) {
    const query = s.slice(explicit ? explicit[0].length : 0).replace(ONLINE_WORDS, ' ').replace(/^(sobre|about|for|por|de)\s+/i, '').replace(/\s+/g, ' ').trim();
    return query ? { kind: 'search', query: query.slice(0, 200) } : null;
  }
  return null;
}

// ------------------------------------------------------------------ the sites

/** Parses the result links of html.duckduckgo.com (the same parser as the desktop's web search, src/mcp/builtin.js). */
export function parseDuckDuckGo(html, max = 6) {
  const out = [];
  const decode = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(String(html || ''))) && out.length < max) {
    let url = m[1].replace(/&amp;/g, '&');
    const u = /[?&]uddg=([^&]+)/.exec(url);
    if (u) { try { url = decodeURIComponent(u[1]); } catch { /* keep */ } }
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 3000);
    const s = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(rest);
    out.push({ title: decode(m[2]), url, snippet: s ? decode(s[1]).slice(0, 400) : '' });
  }
  return out;
}

/** Open-Meteo weather codes in eight groups (https://open-meteo.com/en/docs, WMO code table). */
export function skyOf(code) {
  const c = Number(code);
  if (c === 0 || c === 1) return 'clear';
  if (c === 2 || c === 3) return 'cloudy';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67)) return 'rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 80 && c <= 82) return 'showers';
  if (c >= 95) return 'thunder';
  return 'cloudy';
}

const host = (url) => { try { return new URL(url).host; } catch { return url; } };

/**
 * @param {{ request: (url: string, o?: object) => Promise<{ status: number, text?: string }>, t: (k: string, v?: object) => string, locale?: () => string }} o
 */
export function createOnline(o) {
  const lang = () => (o.locale?.() || 'en');
  const t = o.t;

  /** GET and parse JSON; a network failure is code 'offline' with the exact cause, an HTTP error says the status and host. */
  async function getJson(url) {
    const r = await get(url);
    try { return JSON.parse(r.text || ''); } catch { throw fail('bad_answer', `${host(url)} sent something that is not JSON`); }
  }
  async function get(url, opts = {}) {
    let r;
    try {
      r = await o.request(url, { timeout: 20000, headers: { accept: opts.accept || 'application/json' }, ...opts });
    } catch (e) {
      throw fail('offline', e?.message || `could not reach ${host(url)}`);
    }
    if (r.status < 200 || r.status >= 300) throw fail('http', `HTTP ${r.status} from ${host(url)}`, { status: r.status });
    return r;
  }

  async function weather(place) {
    if (!place) throw fail('no_place', 'no place named');
    const g = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=${encodeURIComponent(lang().split('-')[0])}`);
    const p = g?.results?.[0];
    if (!p) throw fail('not_found', `no place called ${place}`, { place });
    const w = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_min,temperature_2m_max,precipitation_probability_max,weather_code&timezone=auto&forecast_days=3`);
    const d = w?.daily || {};
    return {
      kind: 'weather', place: [p.name, p.admin1, p.country].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '),
      now: { temp: w?.current?.temperature_2m, code: w?.current?.weather_code, wind: w?.current?.wind_speed_10m },
      days: (d.time || []).map((date, i) => ({ date, min: d.temperature_2m_min?.[i], max: d.temperature_2m_max?.[i], rain: d.precipitation_probability_max?.[i], code: d.weather_code?.[i] })),
      source: SOURCES.weather
    };
  }

  async function currency(amount, from, to) {
    const j = await getJson(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
    const rate = Number(j?.rates?.[to]);
    if (!Number.isFinite(rate)) throw fail('not_found', `no rate for ${from} to ${to}`);
    return { kind: 'currency', amount, from, to, rate, value: amount * rate, date: j.date, source: SOURCES.currency };
  }

  async function crypto(coin, name, vs) {
    const j = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=${encodeURIComponent(vs)}&include_24hr_change=true`);
    const price = Number(j?.[coin]?.[vs]);
    if (!Number.isFinite(price)) throw fail('not_found', `no price for ${name}`);
    return { kind: 'crypto', coin, name, vs: vs.toUpperCase(), price, change: Number(j[coin][`${vs}_24h_change`]), source: SOURCES.crypto };
  }

  async function search(query) {
    const r = await get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=${encodeURIComponent(klOf(lang()))}`, { accept: 'text/html', headers: { accept: 'text/html', 'accept-language': lang() } });
    return { kind: 'search', query, results: parseDuckDuckGo(r.text || '', 6), source: { name: 'DuckDuckGo', url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}` } };
  }

  /** Looks up what the message asks for: null for a plain chat message; else the data; rejects with { code, intent }. */
  async function lookup(text) {
    const intent = detectIntent(text, lang());
    if (!intent) return null;
    try {
      if (intent.kind === 'weather') return await weather(intent.place);
      if (intent.kind === 'currency') return await currency(intent.amount, intent.from, intent.to);
      if (intent.kind === 'crypto') return await crypto(intent.coin, intent.name, intent.vs);
      return await search(intent.query);
    } catch (e) {
      throw Object.assign(e, { intent });
    }
  }

  const num = (v, d = 1) => (Number.isFinite(Number(v)) ? new Intl.NumberFormat(lang(), { maximumFractionDigits: d }).format(Number(v)) : '?');
  const money = (v, code) => { try { return new Intl.NumberFormat(lang(), { style: 'currency', currency: code, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 }).format(v); } catch { return `${num(v, 2)} ${code}`; } };
  const dayName = (iso) => { try { return new Intl.DateTimeFormat(lang(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)); } catch { return iso; } };
  const sourceLine = (s) => `${t('android.online.source')}: [${s.name}](${s.url})`;

  /** The answer in the chat for weather, money and crypto (markdown, with the source). */
  function answer(d) {
    if (d.kind === 'weather') {
      const lines = [`**${d.place}**`, t('android.online.weather.now', { temp: num(d.now.temp), sky: t(`android.online.sky.${skyOf(d.now.code)}`), wind: num(d.now.wind, 0) }), ''];
      for (const x of d.days) lines.push(`- ${t('android.online.weather.day', { day: dayName(x.date), min: num(x.min, 0), max: num(x.max, 0), sky: t(`android.online.sky.${skyOf(x.code)}`), rain: num(x.rain, 0) })}`);
      return [...lines, '', sourceLine(d.source)].join('\n');
    }
    if (d.kind === 'currency') {
      return [t('android.online.currency', { amount: money(d.amount, d.from), value: money(d.value, d.to), rate: num(d.rate, 4), date: d.date || '' }), '', sourceLine(d.source)].join('\n');
    }
    if (d.kind === 'crypto') {
      const ch = Number.isFinite(d.change) ? `${d.change >= 0 ? '+' : ''}${num(d.change, 2)}` : '?';
      return [t('android.online.crypto', { coin: d.name, price: money(d.price, d.vs), change: ch }), '', sourceLine(d.source)].join('\n');
    }
    return '';
  }

  /** What the model reads before it answers a search (the results, numbered, to cite). */
  function context(d) {
    const list = d.results.map((r, i) => `[${i + 1}] ${r.title} (${r.url})\n${r.snippet}`).join('\n\n');
    return `Web search results for "${d.query}" (from DuckDuckGo, just now). Answer from them in the person's language, briefly, and cite them as [1], [2]. If they do not answer the question, say so.\n\n${list}`;
  }

  /** The sources under a search answer. */
  function sources(d) {
    if (!d.results.length) return t('android.online.noResults', { query: d.query });
    return [`**${t('android.online.sources')}**`, ...d.results.map((r, i) => `${i + 1}. [${r.title || host(r.url)}](${r.url})`)].join('\n');
  }

  /** A failed lookup in plain words with the exact cause (no internet, a place not found, a site that refused). */
  function failText(e) {
    if (e?.code === 'no_place') return t('android.online.weather.noPlace');
    if (e?.code === 'not_found' && e.intent?.kind === 'weather') return t('android.online.weather.notFound', { place: e.place || e.intent.place });
    if (e?.code === 'offline') return t('android.online.needsInternet', { why: e.message });
    return t('android.online.failed', { why: e?.message || String(e) });
  }

  return { lookup, weather, currency, crypto, search, answer, context, sources, failText };
}

/** DuckDuckGo's region for the app language. */
function klOf(l) {
  return { 'pt-BR': 'br-pt', es: 'es-es', fr: 'fr-fr', de: 'de-de', it: 'it-it', ja: 'jp-jp', ko: 'kr-kr', 'zh-CN': 'cn-zh', ru: 'ru-ru' }[l] || 'us-en';
}
