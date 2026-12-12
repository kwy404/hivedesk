// Which live lookups a message needs, without a model: "vai chover hoje?", "cotacao do dolar", "100 euros em
// reais", "preco do bitcoin", "proximo feriado", "teve terremoto?", "noticias de economia", "qualidade do ar em
// Sao Paulo", "que horas sao em Toquio". Works in the app's languages (folded to lower case, no accents).
// Small models call tools badly, so the chat runs these lookups before the answer and gives the model the
// result as context; bigger models also get them as tools. Isomorphic, no imports but the clock helpers.
import { fold, timeQuestion, asksTime } from './clock.js';

const has = (re, s) => re.test(s);

const WEATHER = /\b(chuva|chover|chove|choveu|chuvoso|previsao( do tempo)?|clima|temperatura|graus|guarda[- ]chuva|frio|calor|ensolarado|nublado|tempo (?:hoje|amanha|agora|la fora|em|no|na|para|pra)|como (?:esta|ta|vai estar) o tempo|weather|rain(?:ing|y)?|forecast|temperature|umbrella|sunny|cloudy|snow(?:ing)?|lluvia|llover|llueve|pronostico|tiempo (?:hoy|manana|en)|meteo|pluie|pleuvoir|il pleut|quel temps|wetter|regen|regnet|schnee|che tempo|pioggia|piove|neve|tempo fa)\b|天気|雨|気温|날씨|비가|기온|天气|下雨|气温|погод|дожд|температур/;
const SUN = /\b(nascer do sol|por do sol|pôr do sol|amanhecer|anoitecer|sunrise|sunset|amanecer|atardecer|puesta del sol|lever du soleil|coucher du soleil|sonnenaufgang|sonnenuntergang|alba|tramonto)\b|日の出|日の入り|일출|일몰|日出|日落|восход|закат/;
const AIR = /\b(qualidade do ar|poluicao|air quality|aqi|pollution|smog|calidad del aire|contaminacion|qualite de l'?air|luftqualitat|luftverschmutzung|qualita dell'?aria|inquinamento)\b|大気汚染|空気|미세먼지|공기|空气质量|雾霾|качество воздуха|загрязнени/;
const QUAKE = /\b(terremotos?|sismos?|tremor(?:es)? de terra|abalos? sismicos?|earthquakes?|quakes?|seismes?|tremblement de terre|erdbeben|terremoti)\b|地震|지진|землетрясени/;
const HOLIDAY = /\b(feriados?|holidays?|bank holiday|dias? festivos?|festivos?|jours? feries?|feiertage?|festivita|giorni festivi)\b|祝日|休日|공휴일|节假日|假期|праздник/;
const NEWS = /\b(noticias?|manchetes?|o que (?:esta|ta) acontecendo|ultimas do|news|headlines|what'?s happening|actualites|nouvelles|nachrichten|schlagzeilen|notizie|ultime notizie)\b|ニュース|뉴스|新闻|新聞|новост/;
const WHERE = /\b(onde (?:eu )?estou|minha localizacao|where am i|my location|donde estoy|ou suis-je|wo bin ich|dove sono)\b/;
const CRYPTO_WORDS = { bitcoin: 'bitcoin', btc: 'bitcoin', ethereum: 'ethereum', eth: 'ethereum', ether: 'ethereum', solana: 'solana', sol: null, dogecoin: 'dogecoin', doge: 'dogecoin', cardano: 'cardano', ada: null, xrp: 'ripple', ripple: 'ripple', litecoin: 'litecoin', ltc: 'litecoin', tether: 'tether', usdt: 'tether', bnb: 'binancecoin', polkadot: 'polkadot', tron: 'tron' };
const CRYPTO = /\b(bitcoins?|btc|ethereum|eth|ether|solana|dogecoin|doge|cardano|xrp|ripple|litecoin|ltc|tether|usdt|bnb|polkadot|tron|cripto(?:moedas?)?|crypto(?:currency)?)\b/;

/** Currency words to ISO codes (folded). Longer phrases first when matching. */
export const CURRENCY_WORDS = Object.freeze({
  'dolar canadense': 'CAD', 'dolares canadenses': 'CAD', 'canadian dollar': 'CAD', 'dolar australiano': 'AUD', 'australian dollar': 'AUD',
  'dolar de hong kong': 'HKD', 'franco suico': 'CHF', 'swiss franc': 'CHF', 'franc suisse': 'CHF', 'franken': 'CHF', 'libra esterlina': 'GBP',
  'peso mexicano': 'MXN', 'pesos mexicanos': 'MXN', 'mexican peso': 'MXN', 'rand': 'ZAR', 'rupia': 'INR', 'rupee': 'INR', 'rupees': 'INR',
  'dolar': 'USD', 'dolares': 'USD', 'dollar': 'USD', 'dollars': 'USD', 'dollaro': 'USD', 'доллар': 'USD', 'ドル': 'USD', '달러': 'USD', '美元': 'USD',
  'euro': 'EUR', 'euros': 'EUR', 'евро': 'EUR', 'ユーロ': 'EUR', '유로': 'EUR', '欧元': 'EUR',
  'real': 'BRL', 'reais': 'BRL', 'reales': 'BRL', 'libra': 'GBP', 'libras': 'GBP', 'pound': 'GBP', 'pounds': 'GBP', 'sterling': 'GBP', 'sterlina': 'GBP',
  'iene': 'JPY', 'yen': 'JPY', 'ienes': 'JPY', '円': 'JPY', '엔': 'JPY', '日元': 'JPY', 'yuan': 'CNY', 'renminbi': 'CNY', '人民币': 'CNY', 'won': 'KRW', '원': 'KRW',
  'zloty': 'PLN', 'coroa sueca': 'SEK', 'lira turca': 'TRY', 'shekel': 'ILS', 'baht': 'THB'
});
const CODES = /\b(usd|eur|brl|gbp|jpy|cny|chf|cad|aud|mxn|krw|inr|zar|sek|nok|dkk|pln|try|ils|thb|hkd|sgd|nzd|czk|huf|ron|bgn|isk|idr|myr|php|ars|rub|clp|cop|uyu|pen)\b/g;
const CURRENCY_Q = /\b(cotacao|cambio|exchange rate|exchange|convert(?:er|a|e)?|conversao|quanto (?:esta|ta|vale|custa|da|sao|e)|how much is|tipo de cambio|taux de change|wechselkurs|tasso di cambio|курс)\b|為替|환율|汇率/;

/** The country a language most often means (for holidays and the default currency). */
export const LANG_COUNTRY = Object.freeze({ 'pt-BR': 'BR', pt: 'BR', en: 'US', es: 'ES', fr: 'FR', de: 'DE', it: 'IT', ja: 'JP', ko: 'KR', 'zh-CN': 'CN', zh: 'CN', ru: 'RU' });
export const COUNTRY_CURRENCY = Object.freeze({ BR: 'BRL', US: 'USD', ES: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', PT: 'EUR', JP: 'JPY', KR: 'KRW', CN: 'CNY', RU: 'RUB', GB: 'GBP', MX: 'MXN', CA: 'CAD', AU: 'AUD', CH: 'CHF', IN: 'INR', ZA: 'ZAR', AR: 'ARS', CL: 'CLP', CO: 'COP' });

const COUNTRY_WORDS = Object.freeze({
  brasil: 'BR', brazil: 'BR', portugal: 'PT', 'estados unidos': 'US', eua: 'US', usa: 'US', 'united states': 'US', argentina: 'AR', mexico: 'MX', chile: 'CL', colombia: 'CO',
  espanha: 'ES', espana: 'ES', spain: 'ES', franca: 'FR', france: 'FR', alemanha: 'DE', germany: 'DE', deutschland: 'DE', italia: 'IT', italy: 'IT', japao: 'JP', japan: 'JP',
  coreia: 'KR', korea: 'KR', china: 'CN', russia: 'RU', 'reino unido': 'GB', inglaterra: 'GB', uk: 'GB', 'united kingdom': 'GB', canada: 'CA', australia: 'AU', india: 'IN', uruguai: 'UY', uruguay: 'UY', paraguai: 'PY', peru: 'PE'
});

// After "em", "in", "en", "a", "no", "na", "para", "de": the place, up to a time word or the end.
const PLACE_AFTER = /(?:^|\s)(?:em|no|na|nos|nas|in|en|a|à|au|para|pra|pro|pros|pela|pelo|de|do|da|for|at|im|nel|nella|per)\s+([\p{L}][\p{L}'.\- ]{1,48}?)(?=\s*(?:[?!.,;]|$|\s(?:hoje|amanha|agora|amanhã|esta semana|essa semana|semana|fim de semana|today|tomorrow|now|tonight|this|next|hoy|manana|mañana|ahora|aujourd'hui|demain|heute|morgen|oggi|domani|e |and |y |et |und |\d)))/u;
const NOT_PLACE = /^(o|a|os|as|um|uma|the|my|mi|mon|ma|mio|mein|casa|home|aqui|here|hoje|amanha|today|tomorrow|agora|now|celsius|fahrenheit|graus|reais|dolares|euros|real|dolar|euro|noticias|economia|politica|esporte|esportes|futebol|tecnologia|ciencia|saude|news|sports|technology|business|politics|science|health|mim|me|minha|meu|perto)$/;

/** The place a message names ("vai chover em Lisboa amanha?" gives "Lisboa"), or ''. */
export function placeIn(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  for (let from = 0, m; from < raw.length && (m = PLACE_AFTER.exec(raw.slice(from))); from += m.index + m[0].length - m[1].length) {
    let p = m[1].trim().replace(/[.'\- ]+$/, '');
    const words = p.split(' ');
    // Keep at most four words ("Rio de Janeiro", "Sao Paulo", "New York City").
    if (words.length > 4) p = words.slice(0, 4).join(' ');
    if (NOT_PLACE.test(fold(p))) continue;
    if (/^(?:o |a |the )?(tempo|clima|weather|chuva|rain|dia|semana|week|sol|sun|ar|air|dolar|euro|bitcoin)\b/i.test(fold(p))) continue;
    return p;
  }
  return '';
}

const NEAR_ME = /\b(perto de mim|aqui|por aqui|na minha cidade|onde moro|near me|nearby|around here|here|cerca de mi|aqui cerca|pres de chez moi|in meiner nahe|vicino a me)\b/;

/** A country a message names, as ISO two letters. */
export function countryIn(text) {
  const s = ` ${fold(text).replace(/[^\p{L} ]+/gu, ' ')} `;
  for (const [w, cc] of Object.entries(COUNTRY_WORDS).sort((a, b) => b[0].length - a[0].length)) if (s.includes(` ${w} `)) return cc;
  return '';
}

/** Currency codes in order of mention, and an amount ("100 euros em reais" gives EUR, BRL, 100). */
export function currencyIn(text) {
  const s = fold(text);
  const found = [];
  const add = (at, code) => { if (!found.some((f) => f.code === code)) found.push({ at, code }); };
  for (const m of s.matchAll(CODES)) add(m.index, m[1].toUpperCase());
  let rest = s;
  for (const w of Object.keys(CURRENCY_WORDS).sort((a, b) => b.length - a.length)) {
    const re = /^[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(w) ? new RegExp(`(^|[^\\p{L}])${w}(?![\\p{L}])`, 'u') : new RegExp(w);
    const m = re.exec(rest);
    if (!m) continue;
    const at = m.index + (m[1] ? m[1].length : 0);
    add(at, CURRENCY_WORDS[w]);
    rest = rest.slice(0, at) + ' '.repeat(w.length) + rest.slice(at + w.length);
  }
  found.sort((a, b) => a.at - b.at);
  const amount = /(\d+(?:[.,]\d+)?)\s*(?:mil\b|k\b)?/.exec(s.replace(/(\d)[.](\d{3})(?!\d)/g, '$1$2'));
  let n = amount ? Number(amount[1].replace(',', '.')) : null;
  if (amount && /mil\b|k\b/.test(amount[0])) n *= 1000;
  return { codes: found.map((f) => f.code), amount: Number.isFinite(n) && n > 0 ? n : null };
}

/** The coins a message names (CoinGecko ids). */
export function coinsIn(text) {
  const s = fold(text);
  const out = [];
  for (const m of s.matchAll(new RegExp(CRYPTO.source, 'g'))) {
    const id = CRYPTO_WORDS[m[1].replace(/s$/, '')] ?? CRYPTO_WORDS[m[1]];
    if (id && !out.includes(id)) out.push(id);
  }
  if (!out.length && /\bcripto|crypto/.test(s)) out.push('bitcoin', 'ethereum');
  return out.slice(0, 3);
}

/** The topic of a news request ("noticias sobre economia" gives "economia"). */
export function newsTopic(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /(?:sobre|about|de|da|do|on|sur|uber|über|su|про|о)\s+(.{2,60}?)\s*(?:[?!.]|hoje|today|agora|$)/i.exec(s.replace(/^.*?(noticias?|notícias?|news|headlines|manchetes?|noticias|actualités|nachrichten|notizie|новости)\s*/i, ''));
  const t = m ? m[1] : '';
  return /^(hoje|today|agora|now|o dia|the day|aujourd'hui|heute|oggi)$/i.test(t) ? '' : t.replace(/^(o|a|os|as|the)\s+/i, '');
}

/**
 * The lookups a message asks for.
 * @param {string} text
 * @returns {Array<{ tool: string, args: object }>}
 */
export function detectWorld(text) {
  const raw = String(text || '');
  if (!raw.trim() || raw.length > 2000 || /```/.test(raw)) return [];
  const s = fold(raw);
  const out = [];
  const place = placeIn(raw);
  const here = has(NEAR_ME, s) || !place;
  const times = timeQuestion(raw);
  if (times.length) out.push({ tool: 'time', args: { places: times } });
  else if (place && asksTime(raw) && !has(SUN, s)) out.push({ tool: 'time', args: { place } });
  if (has(SUN, s) || has(SUN, raw)) out.push({ tool: 'weather', args: { place: here && !place ? '' : place, focus: 'sun' } });
  else if (has(WEATHER, s) || has(WEATHER, raw)) {
    // "tempo" alone is time in Portuguese: only weather words, not "quanto tempo".
    if (!/\bquanto tempo\b|\bhow long\b|\bcuanto tiempo\b/.test(s)) out.push({ tool: 'weather', args: { place: here && !place ? '' : place, focus: /amanha|tomorrow|manana|demain|morgen|domani|semana|week|fim de semana|weekend/.test(s) ? 'days' : 'now' } });
  }
  if (has(AIR, s) || has(AIR, raw)) out.push({ tool: 'air', args: { place: here && !place ? '' : place } });
  const cur = currencyIn(raw);
  const coins = coinsIn(raw);
  if (coins.length && (has(CRYPTO, s))) out.push({ tool: 'crypto', args: { coins, vs: cur.codes.find((c) => c !== 'USD') || '' } });
  else if (cur.codes.length && (has(CURRENCY_Q, s) || has(CURRENCY_Q, raw) || cur.codes.length >= 2 || /\bcota|\bpreco do|\bvalor do|\bprice of|\brate\b/.test(s))) {
    out.push({ tool: 'currency', args: { from: cur.codes[0], to: cur.codes[1] || '', amount: cur.amount || 1 } });
  }
  if (has(HOLIDAY, s) || has(HOLIDAY, raw)) out.push({ tool: 'holidays', args: { country: countryIn(raw) } });
  if (has(QUAKE, s) || has(QUAKE, raw)) out.push({ tool: 'quakes', args: { period: /semana|week|semaine|woche|settimana|недел/.test(s) ? 'week' : 'day' } });
  if (has(NEWS, s) || has(NEWS, raw)) out.push({ tool: 'news', args: { topic: newsTopic(raw), country: countryIn(raw) } });
  if (has(WHERE, s)) out.push({ tool: 'location', args: {} });
  return out.slice(0, 3);
}
