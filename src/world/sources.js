// Live facts from free public sources with no key and no account. Each lookup returns plain data with the
// source and the time of the data, or throws err.code 'offline' (no connection), 'not_found' or 'bad_data'.
// Only what a lookup needs leaves the computer: a city name, or coordinates rounded to two decimals (about
// 1 km). Isomorphic (fetch only), so the Android app can share it.
//   weather, sunrise and sunset, geocoding, air quality   Open-Meteo        api.open-meteo.com
//   currency exchange                                     Frankfurter (ECB) api.frankfurter.app
//   crypto prices                                         CoinGecko         api.coingecko.com
//   public holidays                                       Nager.Date        date.nager.at
//   earthquakes                                           USGS              earthquake.usgs.gov
//   news headlines                                        Google News RSS   news.google.com
//   approximate location from the internet address        GeoJS             get.geojs.io

export const SOURCES = Object.freeze({
  weather: { name: 'Open-Meteo', url: 'https://open-meteo.com' },
  geocode: { name: 'Open-Meteo', url: 'https://open-meteo.com' },
  air: { name: 'Open-Meteo', url: 'https://open-meteo.com' },
  currency: { name: 'Frankfurter (ECB)', url: 'https://www.frankfurter.app' },
  crypto: { name: 'CoinGecko', url: 'https://www.coingecko.com' },
  holidays: { name: 'Nager.Date', url: 'https://date.nager.at' },
  quakes: { name: 'USGS', url: 'https://earthquake.usgs.gov' },
  news: { name: 'Google News', url: 'https://news.google.com' },
  iplocation: { name: 'GeoJS', url: 'https://www.geojs.io' }
});

export const TIMEOUT_MS = 10000;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Two decimals: about a kilometer, enough for the weather and never the exact spot. */
export const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** GET with a time limit; network failures become err.code 'offline'. */
export async function getJson(url, o = {}) {
  const text = await getText(url, o);
  try { return JSON.parse(text); } catch { throw fail('bad_data', `the answer of ${new URL(url).host} was not JSON`); }
}

export async function getText(url, o = {}) {
  const f = o.fetch || globalThis.fetch;
  if (typeof f !== 'function') throw fail('offline', 'no network in this runtime');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs || TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort, { once: true });
  let res;
  try {
    res = await f(url, { signal: ctrl.signal, headers: { accept: 'application/json, application/rss+xml, text/xml;q=0.9, */*;q=0.5', 'user-agent': 'hivedesk (local assistant)' } });
  } catch (err) {
    if (o.signal?.aborted) throw fail('stopped', 'cancelled');
    throw fail('offline', `could not reach ${new URL(url).host}: ${String(err?.message || err).slice(0, 120)}`);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
  if (res.status === 404) throw fail('not_found', `${new URL(url).host} found nothing`);
  if (!res.ok) throw fail(res.status === 429 ? 'busy' : 'bad_data', `${new URL(url).host} answered ${res.status}`);
  return res.text();
}

/**
 * A place by name: { name, country, countryCode, lat, lon, tz }.
 * @param {string} name
 * @param {{ lang?: string, fetch?: typeof fetch, signal?: AbortSignal }} [o]
 */
export async function geocode(name, o = {}) {
  const q = String(name || '').trim().slice(0, 100);
  if (!q) throw fail('not_found', 'no place name');
  const lang = String(o.lang || 'en').slice(0, 2);
  const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=${lang}&format=json`, o);
  const r = j?.results?.[0];
  if (!r || !Number.isFinite(r.latitude)) throw fail('not_found', `no place called ${q}`);
  return { name: r.name, admin: r.admin1 || '', country: r.country || '', countryCode: r.country_code || '', lat: r.latitude, lon: r.longitude, tz: r.timezone || '' };
}

/** WMO weather codes in groups the chat card and the prompt use. */
export function weatherGroup(code) {
  const c = Number(code);
  if (c === 0) return 'clear';
  if (c <= 2) return 'partly';
  if (c === 3) return 'cloudy';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 95) return 'storm';
  return 'cloudy';
}
const GROUP_WORDS = { clear: 'clear sky', partly: 'partly cloudy', cloudy: 'cloudy', fog: 'fog', drizzle: 'drizzle', rain: 'rain', snow: 'snow', storm: 'thunderstorm' };

/**
 * Weather now and the next days, with sunrise and sunset, for a place { name, lat, lon }.
 * @returns {Promise<{ kind: 'weather', place: string, tz: string, now: object, days: object[], source: object, at: string }>}
 */
export async function weather(place, o = {}) {
  const lat = round2(place.lat), lon = round2(place.lon);
  const days = Math.min(7, Math.max(1, Number(o.days) || 3));
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${lat}&longitude=${lon}`
    + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset'
    + `&timezone=auto&forecast_days=${days}`;
  const j = await getJson(url, o);
  const c = j?.current;
  const d = j?.daily;
  if (!c || !d || !Array.isArray(d.time)) throw fail('bad_data', 'the weather answer had no data');
  return {
    kind: 'weather',
    place: place.label || [place.name, place.country].filter(Boolean).join(', '),
    tz: j.timezone || place.tz || '',
    now: {
      temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m,
      rain: c.precipitation, code: c.weather_code, group: weatherGroup(c.weather_code), day: c.is_day !== 0
    },
    days: d.time.map((date, i) => ({
      date, max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i], rainChance: d.precipitation_probability_max?.[i] ?? null,
      rain: d.precipitation_sum?.[i] ?? null, code: d.weather_code?.[i], group: weatherGroup(d.weather_code?.[i]),
      sunrise: String(d.sunrise?.[i] || '').slice(11, 16), sunset: String(d.sunset?.[i] || '').slice(11, 16)
    })),
    units: { temp: '°C', wind: 'km/h', rain: 'mm' },
    source: SOURCES.weather,
    at: c.time ? String(c.time) : new Date().toISOString()
  };
}

/** The weather as lines for the model. */
export function weatherText(w) {
  const n = w.now;
  const lines = [`Weather in ${w.place} (${w.source.name}, data time ${w.at} local):`, `Now: ${n.temp} °C (feels like ${n.feels} °C), ${GROUP_WORDS[n.group]}, humidity ${n.humidity}%, wind ${n.wind} km/h.`];
  for (const d of w.days) lines.push(`${d.date}: ${GROUP_WORDS[d.group]}, ${d.min} to ${d.max} °C, chance of rain ${d.rainChance ?? '?'}%${d.rain != null ? ` (${d.rain} mm)` : ''}, sunrise ${d.sunrise}, sunset ${d.sunset}.`);
  return lines.join('\n');
}

/** Air quality now (US AQI and particles) for a place. */
export async function airQuality(place, o = {}) {
  const j = await getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${round2(place.lat)}&longitude=${round2(place.lon)}&current=us_aqi,european_aqi,pm2_5,pm10&timezone=auto`, o);
  const c = j?.current;
  if (!c || c.us_aqi == null) throw fail('bad_data', 'the air quality answer had no data');
  const aqi = Number(c.us_aqi);
  const level = aqi <= 50 ? 'good' : aqi <= 100 ? 'moderate' : aqi <= 150 ? 'unhealthy_sensitive' : aqi <= 200 ? 'unhealthy' : aqi <= 300 ? 'very_unhealthy' : 'hazardous';
  return { kind: 'air', place: place.label || [place.name, place.country].filter(Boolean).join(', '), aqi, euAqi: c.european_aqi ?? null, pm25: c.pm2_5, pm10: c.pm10, level, source: SOURCES.air, at: String(c.time || '') };
}

export const airText = (a) => `Air quality in ${a.place} (${a.source.name}, ${a.at} local): US AQI ${a.aqi} (${a.level.replace(/_/g, ' ')}), PM2.5 ${a.pm25} µg/m3, PM10 ${a.pm10} µg/m3.`;

/** The currencies of the European Central Bank reference rates (what Frankfurter serves). */
export const ECB = Object.freeze(['AUD', 'BGN', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR']);

/** An exchange rate: { from, to, rate, amount, value, date }. */
export async function currency({ from, to, amount = 1 }, o = {}) {
  const a = String(from || '').toUpperCase(), b = String(to || '').toUpperCase();
  if (!ECB.includes(a) || !ECB.includes(b)) throw fail('not_found', `no reference rate for ${!ECB.includes(a) ? a : b}`);
  const n = Number(amount) > 0 ? Number(amount) : 1;
  if (a === b) return { kind: 'currency', from: a, to: b, rate: 1, amount: n, value: n, date: '', source: SOURCES.currency, at: '' };
  const j = await getJson(`https://api.frankfurter.app/latest?from=${a}&to=${b}`, o);
  const rate = Number(j?.rates?.[b]);
  if (!Number.isFinite(rate)) throw fail('bad_data', 'the exchange answer had no rate');
  return { kind: 'currency', from: a, to: b, rate, amount: n, value: Math.round(n * rate * 10000) / 10000, date: String(j.date || ''), source: SOURCES.currency, at: String(j.date || '') };
}

export const currencyText = (c) => `Exchange rate (${c.source.name}, reference rate of ${c.date}, updated on working days around 16:00 CET): 1 ${c.from} = ${c.rate} ${c.to}${c.amount !== 1 ? `; ${c.amount} ${c.from} = ${c.value} ${c.to}` : ''}.`;

/** Crypto price: { coin, vs, price, change24h }. coin is a CoinGecko id (bitcoin, ethereum). */
export async function crypto({ coin, vs = 'usd' }, o = {}) {
  const id = String(coin || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  const v = String(vs || 'usd').toLowerCase().replace(/[^a-z]/g, '') || 'usd';
  if (!id) throw fail('not_found', 'no coin');
  const j = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=${v}&include_24hr_change=true&include_last_updated_at=true`, o);
  const r = j?.[id];
  if (!r || !Number.isFinite(Number(r[v]))) throw fail('not_found', `no price for ${id}`);
  return { kind: 'crypto', coin: id, vs: v.toUpperCase(), price: Number(r[v]), change24h: Number.isFinite(r[`${v}_24h_change`]) ? Math.round(r[`${v}_24h_change`] * 100) / 100 : null, source: SOURCES.crypto, at: r.last_updated_at ? new Date(r.last_updated_at * 1000).toISOString() : new Date().toISOString() };
}

export const cryptoText = (c) => `Crypto price (${c.source.name}, ${c.at}): 1 ${c.coin} = ${c.price} ${c.vs}${c.change24h != null ? ` (${c.change24h > 0 ? '+' : ''}${c.change24h}% in 24 h)` : ''}.`;

/** The next public holidays of a country (ISO 3166 two letters). */
export async function holidays({ country }, o = {}) {
  const cc = String(country || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  if (cc.length !== 2) throw fail('not_found', 'no country');
  const j = await getJson(`https://date.nager.at/api/v3/NextPublicHolidays/${cc}`, o);
  if (!Array.isArray(j)) throw fail('bad_data', 'the holidays answer was not a list');
  return { kind: 'holidays', country: cc, list: j.slice(0, 8).map((x) => ({ date: x.date, name: x.localName || x.name, nameEn: x.name, global: x.global !== false })), source: SOURCES.holidays, at: new Date().toISOString() };
}

export const holidaysText = (h) => `Next public holidays in ${h.country} (${h.source.name}):\n${h.list.map((x) => `${x.date}: ${x.name}${x.name !== x.nameEn ? ` (${x.nameEn})` : ''}${x.global ? '' : ' (some regions only)'}`).join('\n')}`;

/** Distance in km between two points. */
export function distanceKm(a, b) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Earthquakes of magnitude 4.5 or more in the last day (or week), the strongest first; near a place when given. */
export async function earthquakes({ period = 'day', near = null } = {}, o = {}) {
  const p = period === 'week' ? 'week' : 'day';
  const j = await getJson(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_${p}.geojson`, o);
  if (!Array.isArray(j?.features)) throw fail('bad_data', 'the earthquake answer had no list');
  let list = j.features.map((f) => ({
    mag: f.properties?.mag, place: String(f.properties?.place || ''), time: new Date(f.properties?.time || 0).toISOString(),
    lat: f.geometry?.coordinates?.[1], lon: f.geometry?.coordinates?.[0], depth: f.geometry?.coordinates?.[2], tsunami: !!f.properties?.tsunami, url: f.properties?.url || ''
  })).filter((x) => Number.isFinite(x.mag));
  if (near && Number.isFinite(near.lat)) list = list.map((x) => ({ ...x, km: distanceKm(near, x) }));
  list.sort((a, b) => b.mag - a.mag);
  return { kind: 'quakes', period: p, count: list.length, list: list.slice(0, 8), source: SOURCES.quakes, at: j.metadata?.generated ? new Date(j.metadata.generated).toISOString() : new Date().toISOString() };
}

export const quakesText = (q) => `Earthquakes of magnitude 4.5 or more in the last ${q.period} (${q.source.name}, ${q.at}): ${q.count} in total.${q.list.length ? `\n${q.list.map((x) => `M${x.mag} ${x.place}, ${x.time}${x.km != null ? `, ${x.km} km from the user` : ''}${x.tsunami ? ', tsunami alert' : ''}`).join('\n')}` : ''}`;

const NEWS_LOCALES = {
  'pt-BR': { hl: 'pt-BR', gl: 'BR', ceid: 'BR:pt-419' }, en: { hl: 'en-US', gl: 'US', ceid: 'US:en' }, es: { hl: 'es-419', gl: 'MX', ceid: 'MX:es-419' },
  fr: { hl: 'fr', gl: 'FR', ceid: 'FR:fr' }, de: { hl: 'de', gl: 'DE', ceid: 'DE:de' }, it: { hl: 'it', gl: 'IT', ceid: 'IT:it' }, ja: { hl: 'ja', gl: 'JP', ceid: 'JP:ja' },
  ko: { hl: 'ko', gl: 'KR', ceid: 'KR:ko' }, 'zh-CN': { hl: 'zh-CN', gl: 'CN', ceid: 'CN:zh-Hans' }, ru: { hl: 'ru', gl: 'RU', ceid: 'RU:ru' }
};

const unxml = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

/** Items of an RSS feed: [{ title, url, source, date }]. */
export function parseRss(xml, max = 8) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const it = m[0];
    const tag = (n) => (new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`).exec(it) || [])[1] || '';
    const title = unxml(tag('title'));
    const url = unxml(tag('link'));
    if (!title || !/^https?:\/\//.test(url)) continue;
    const date = Date.parse(unxml(tag('pubDate')));
    out.push({ title: title.slice(0, 240), url, source: unxml(tag('source')).slice(0, 80), date: Number.isFinite(date) ? new Date(date).toISOString() : '' });
    if (out.length >= max) break;
  }
  return out;
}

/** News headlines on a topic (or the top stories) in the person's language and country. */
export async function news({ topic = '', lang = 'en', country = '' } = {}, o = {}) {
  const L = { ...(NEWS_LOCALES[lang] || NEWS_LOCALES[String(lang).slice(0, 2)] || NEWS_LOCALES.en) };
  if (/^[A-Z]{2}$/i.test(country)) { L.gl = country.toUpperCase(); L.ceid = `${L.gl}:${L.ceid.split(':')[1]}`; }
  const q = String(topic || '').trim().slice(0, 120);
  const base = q ? `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:2d`)}` : 'https://news.google.com/rss?';
  const url = `${base}${q ? '&' : ''}hl=${encodeURIComponent(L.hl)}&gl=${L.gl}&ceid=${encodeURIComponent(L.ceid)}`;
  const items = parseRss(await getText(url, o));
  if (!items.length) throw fail('not_found', 'no headlines');
  return { kind: 'news', topic: q, country: L.gl, list: items, source: SOURCES.news, at: new Date().toISOString() };
}

export const newsText = (n) => `News headlines${n.topic ? ` about "${n.topic}"` : ''} (${n.source.name}, ${n.country}, fetched ${n.at}):\n${n.list.map((x, i) => `${i + 1}. ${x.title}${x.source ? ` (${x.source})` : ''}${x.date ? `, ${x.date.slice(0, 16).replace('T', ' ')} UTC` : ''}`).join('\n')}`;

/** Approximate location from the internet address (city level): { name, country, countryCode, lat, lon, tz }. */
export async function ipLocation(o = {}) {
  const j = await getJson('https://get.geojs.io/v1/ip/geo.json', o);
  const lat = Number(j?.latitude), lon = Number(j?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw fail('bad_data', 'no location in the answer');
  return { name: j.city || j.region || '', admin: j.region || '', country: j.country || '', countryCode: j.country_code || '', lat: round2(lat), lon: round2(lon), tz: j.timezone || '', source: 'ip' };
}
