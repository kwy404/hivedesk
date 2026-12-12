// Real-time world info for the assistant: the clock (offline), and live lookups (weather, sunrise and sunset,
// air quality, exchange rates, crypto prices, public holidays, earthquakes, news headlines, where the person
// is) from free public sources with no key. A small cache keeps answers for a while (weather 15 minutes,
// exchange rates an hour, places a month), so the same question twice does not go online twice.
//
// forTurn(text) runs the lookups a chat message needs BEFORE the model answers (small models call tools badly)
// and returns the lines for the system prompt plus the cards the chat shows. Offline, the lines tell the
// model to say plainly that it could not check, never to guess. chatToolset() offers the same lookups as tools.
//
// Location: off by default. 'city' uses a city the person typed; 'auto' uses the position the app gave with
// the person's permission (device), else an approximate one from the internet address. The exact position
// stays on this computer; lookups send coordinates rounded to two decimals, or the city name.
import fs from 'node:fs';
import path from 'node:path';
import * as src from './sources.js';
import { clockInfo, timeInPlaces, validZone, fold } from './clock.js';
import { detectWorld, LANG_COUNTRY, COUNTRY_CURRENCY } from './intent.js';

export const WORLD_DEFAULTS = Object.freeze({ live: true, location: 'off', city: '' });
export const TTL = Object.freeze({ weather: 15 * 60e3, air: 30 * 60e3, currency: 60 * 60e3, crypto: 2 * 60e3, holidays: 24 * 3600e3, quakes: 5 * 60e3, news: 10 * 60e3, geocode: 30 * 24 * 3600e3, ip: 60 * 60e3 });
const DEVICE_FRESH_MS = 6 * 3600e3;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Checks and cleans a settings patch. */
export function cleanWorldSettings(patch = {}, base = WORLD_DEFAULTS) {
  const out = { ...WORLD_DEFAULTS, ...base };
  if (typeof patch.live === 'boolean') out.live = patch.live;
  if (patch.location !== undefined) {
    if (!['off', 'auto', 'city'].includes(patch.location)) throw fail('bad_request', 'location must be off, auto or city.');
    out.location = patch.location;
  }
  if (patch.city !== undefined) out.city = String(patch.city || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);
  return out;
}

/** A small cache with time limits, kept in a JSON file when a folder is given. */
export function createCache({ file = null, now = Date.now, max = 300 } = {}) {
  let map = new Map();
  if (file) { try { map = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))); } catch { /* empty */ } }
  let timer = null;
  const save = () => {
    if (!file || timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(Object.fromEntries(map))); } catch { /* a cache */ }
    }, 200);
    timer.unref?.();
  };
  return {
    get(key) { const e = map.get(key); if (!e) return null; if (now() > e.exp) { map.delete(key); return null; } return e.value; },
    set(key, value, ttl) {
      map.delete(key);
      map.set(key, { value, exp: now() + ttl });
      while (map.size > max) map.delete(map.keys().next().value);
      save();
      return value;
    },
    clear() { map.clear(); save(); },
    get size() { return map.size; }
  };
}

const COIN_LABEL = { bitcoin: 'Bitcoin', ethereum: 'Ethereum', solana: 'Solana', dogecoin: 'Dogecoin', cardano: 'Cardano', ripple: 'XRP', litecoin: 'Litecoin', tether: 'Tether', binancecoin: 'BNB', polkadot: 'Polkadot', tron: 'TRON' };

/**
 * @param {{ home?: string|null, fetch?: typeof fetch, now?: () => number, tz?: () => string }} [o]
 *   home: settings and cache live in <home>/world; null keeps everything in memory
 */
export function createWorld(o = {}) {
  const dir = o.home ? path.join(o.home, 'world') : null;
  const now = o.now || Date.now;
  const cache = createCache({ file: dir ? path.join(dir, 'cache.json') : null, now });
  let settings = { ...WORLD_DEFAULTS };
  let device = null;
  if (dir) {
    try { settings = cleanWorldSettings(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))); } catch { /* defaults */ }
    try { const d = JSON.parse(fs.readFileSync(path.join(dir, 'device.json'), 'utf8')); if (Number.isFinite(d?.lat)) device = d; } catch { /* none */ }
  }
  const write = (name, v) => { if (!dir) return; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), JSON.stringify(v, null, 1)); } catch { /* best effort */ } };
  const net = (signal) => ({ fetch: o.fetch, signal });

  async function cached(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit) return { ...hit, cached: true };
    return cache.set(key, await fn(), ttl);
  }

  /** The person's place for "here" questions, or null (location off and no city). */
  async function home(signal, lang) {
    if (settings.location === 'city' && settings.city) return { ...(await place(settings.city, signal, lang)), via: 'city' };
    if (settings.location === 'auto') {
      if (device && now() - device.at < DEVICE_FRESH_MS) return { name: device.name || '', country: device.country || '', countryCode: device.countryCode || '', lat: device.lat, lon: device.lon, tz: device.tz || '', via: 'device' };
      return { ...(await cached('ip', TTL.ip, () => src.ipLocation(net(signal)))), via: 'ip' };
    }
    return null;
  }

  async function place(name, signal, lang) {
    const key = `geo:${fold(name)}`;
    return cached(key, TTL.geocode, () => src.geocode(name, { ...net(signal), lang }));
  }

  /** The place of a lookup: the one named, else the person's. Throws needs_place when neither. */
  async function where(name, signal, lang) {
    const p = name ? await place(name, signal, lang) : await home(signal, lang);
    if (!p) throw fail('needs_place', 'no place: the person has not set a city or allowed location');
    return p;
  }

  /**
   * One lookup. Returns { card, text } (text for the model) or throws err.code offline | needs_place | not_found | off.
   * @param {string} tool weather | air | currency | crypto | holidays | quakes | news | location | time
   */
  async function lookup(tool, args = {}, ctx = {}) {
    const { signal, lang = 'en' } = ctx;
    if (tool === 'time') {
      let places = (args.places || []).filter((p) => validZone(p.tz)).slice(0, 4);
      if (!places.length && args.place) {
        if (settings.live === false) throw fail('off', 'live lookups are turned off in settings');
        const p = await place(args.place, signal, lang);
        if (!validZone(p.tz)) throw fail('not_found', `no time zone for ${args.place}`);
        places = [{ name: p.name, label: [p.name, p.country].filter(Boolean).join(', '), tz: p.tz }];
      }
      const at = new Date(now());
      const card = { kind: 'time', places: places.map((p) => ({ name: p.label || p.name, ...clockInfo(at, p.tz) })), source: { name: 'IANA time zones', url: 'https://www.iana.org/time-zones' }, at: at.toISOString() };
      return { card, text: timeInPlaces(places, at) };
    }
    if (settings.live === false) throw fail('off', 'live lookups are turned off in settings');
    if (tool === 'weather') {
      const p = await where(args.place, signal, lang);
      const w = await cached(`weather:${src.round2(p.lat)},${src.round2(p.lon)}`, TTL.weather, () => src.weather(p, net(signal)));
      const card = { ...w, place: [p.name, p.admin && p.admin !== p.name ? p.admin : '', p.country].filter(Boolean).join(', ') || w.place, focus: args.focus || 'now', via: p.via || 'named' };
      return { card, text: src.weatherText(card) };
    }
    if (tool === 'air') {
      const p = await where(args.place, signal, lang);
      const a = await cached(`air:${src.round2(p.lat)},${src.round2(p.lon)}`, TTL.air, () => src.airQuality(p, net(signal)));
      const card = { ...a, place: [p.name, p.country].filter(Boolean).join(', ') };
      return { card, text: src.airText(card) };
    }
    if (tool === 'currency') {
      let from = String(args.from || '').toUpperCase();
      let to = String(args.to || '').toUpperCase();
      const local = COUNTRY_CURRENCY[(await home(signal, lang).catch(() => null))?.countryCode || LANG_COUNTRY[lang] || 'US'] || 'USD';
      if (!to) to = from === local ? (local === 'USD' ? 'EUR' : 'USD') : local;
      if (!from) from = to === 'USD' ? 'EUR' : 'USD';
      const c = await cached(`fx:${from}:${to}`, TTL.currency, () => src.currency({ from, to, amount: 1 }, net(signal)));
      const amount = Number(args.amount) > 0 ? Number(args.amount) : 1;
      const card = { ...c, amount, value: Math.round(amount * c.rate * 10000) / 10000 };
      return { card, text: src.currencyText(card) };
    }
    if (tool === 'crypto') {
      const coins = (Array.isArray(args.coins) ? args.coins : [args.coin]).filter(Boolean).slice(0, 3);
      const vs = String(args.vs || 'usd').toLowerCase();
      const list = [];
      for (const coin of coins.length ? coins : ['bitcoin']) list.push(await cached(`crypto:${coin}:${vs}`, TTL.crypto, () => src.crypto({ coin, vs }, net(signal))));
      const card = { kind: 'crypto', list: list.map((x) => ({ ...x, label: COIN_LABEL[x.coin] || x.coin })), source: src.SOURCES.crypto, at: list[0]?.at || '' };
      return { card, text: list.map(src.cryptoText).join('\n') };
    }
    if (tool === 'holidays') {
      let cc = String(args.country || '').toUpperCase();
      if (!cc) cc = (await home(signal, lang).catch(() => null))?.countryCode || LANG_COUNTRY[lang] || 'US';
      const h = await cached(`holidays:${cc}`, TTL.holidays, () => src.holidays({ country: cc }, net(signal)));
      return { card: h, text: src.holidaysText(h) };
    }
    if (tool === 'quakes') {
      const near = await home(signal, lang).catch(() => null);
      const q = await cached(`quakes:${args.period || 'day'}`, TTL.quakes, () => src.earthquakes({ period: args.period }, net(signal)));
      const list = near ? q.list.map((x) => ({ ...x, km: src.distanceKm(near, x) })) : q.list;
      const card = { ...q, list };
      return { card, text: src.quakesText(card) };
    }
    if (tool === 'news') {
      const country = String(args.country || '').toUpperCase() || '';
      const n = await cached(`news:${lang}:${country}:${fold(args.topic || '')}`, TTL.news, () => src.news({ topic: args.topic || '', lang, country }, net(signal)));
      return { card: n, text: src.newsText(n) };
    }
    if (tool === 'location') {
      const p = await home(signal, lang);
      if (!p) throw fail('needs_place', 'location is off');
      const card = { kind: 'location', name: p.name, country: p.country, via: p.via, tz: p.tz || '', at: new Date(now()).toISOString(), source: p.via === 'ip' ? src.SOURCES.iplocation : { name: p.via === 'device' ? 'device' : 'settings', url: '' } };
      return { card, text: `The user's location (${p.via === 'ip' ? 'approximate, from the internet address' : p.via === 'device' ? 'from the device, with permission' : 'the city set in settings'}): ${[p.name, p.country].filter(Boolean).join(', ') || 'unknown'}.` };
    }
    throw fail('not_found', `no lookup called ${tool}`);
  }

  const LABEL = { weather: 'the weather', air: 'the air quality', currency: 'the exchange rate', crypto: 'the crypto price', holidays: 'the public holidays', quakes: 'recent earthquakes', news: 'the news', location: 'the location' };

  /**
   * The lookups a chat message needs, run now.
   * @param {{ text: string, lang?: string, signal?: AbortSignal, timeoutMs?: number }} a
   * @returns {Promise<{ prompt: string, cards: object[], used: string[], failed: Array<{ tool: string, code: string }> }>}
   */
  async function forTurn(a) {
    const intents = detectWorld(a.text);
    const extra = providers.length ? await providersForTurn(a) : null;
    if (!intents.length) return extra || { prompt: '', cards: [], used: [], failed: [] };
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    a.signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, a.timeoutMs || 12000);
    timer.unref?.();
    const ok = [];
    const lines = [];
    const cards = [];
    const failed = [];
    try {
      const results = await Promise.all(intents.map((it) => lookup(it.tool, it.args, { signal: ctrl.signal, lang: a.lang }).then((r) => ({ it, r }), (err) => ({ it, err }))));
      for (const { it, r, err } of results) {
        if (r) { ok.push(it.tool); lines.push(r.text); cards.push(r.card); continue; }
        const code = err?.code || 'offline';
        failed.push({ tool: it.tool, code });
        const what = LABEL[it.tool] || it.tool;
        if (code === 'needs_place') lines.push(`Live data: ${what} needs a place, and the user has not named one, set a city or allowed location. Ask which city in one short sentence, and mention that a city or location can be set in Settings.`);
        else if (code === 'off') lines.push(`Live data: lookups are turned off in the user's settings, so ${what} was not checked. Say so plainly and do not guess current numbers.`);
        else if (code === 'not_found') lines.push(`Live data: ${what} was not found (${String(err?.message || '').slice(0, 80)}). Say so; do not guess.`);
        else lines.push(`Live data: the app could not check ${what} now because ${code === 'offline' || code === 'stopped' ? 'there is no internet connection' : 'the source did not answer'}. Tell the user plainly that live ${it.tool === 'quakes' ? 'earthquake data' : it.tool} needs internet and could not be checked; never guess or invent current numbers. The date and time above are still correct.`);
        cards.push({ kind: it.tool === 'time' ? 'time' : it.tool, failed: true, code });
      }
    } finally {
      clearTimeout(timer);
      a.signal?.removeEventListener('abort', stop);
    }
    const head = ok.length ? 'Live data the app fetched just now for this question. Use it, name the source and the time of the data in one short phrase, and never invent other current numbers:' : '';
    return { prompt: [head, ...lines, extra?.prompt].filter(Boolean).join('\n'), cards: [...cards, ...(extra?.cards || [])], used: [...ok, ...(extra?.used || [])], failed: [...failed, ...(extra?.failed || [])] };
  }

  // Other live sources join the same turn and tool list (src/markets registers here): { name, forTurn?(a), chatToolset?() }.
  const providers = [];
  async function providersForTurn(a) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    a.signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, a.timeoutMs || 12000);
    timer.unref?.();
    try {
      const all = await Promise.all(providers.map((p) => (settings.live === false || !p.forTurn ? null : Promise.resolve(p.forTurn({ ...a, signal: ctrl.signal })).catch(() => null))));
      const ok = all.filter((x) => x && (x.prompt || x.cards?.length));
      if (!ok.length) return null;
      return { prompt: ok.map((x) => x.prompt).filter(Boolean).join('\n'), cards: ok.flatMap((x) => x.cards || []), used: ok.flatMap((x) => x.used || []), failed: ok.flatMap((x) => x.failed || []) };
    } finally {
      clearTimeout(timer);
      a.signal?.removeEventListener('abort', stop);
    }
  }

  /** The lookups as chat tools (the src/assist toolset shape). */
  function chatToolset() {
    const tools = [
      { name: 'weather', description: 'Current weather, the forecast for the next days, sunrise and sunset. Leave place empty for where the user is.', params: { place: 'string' }, call: (a) => ['weather', { place: a.place || '' }] },
      { name: 'air_quality', description: 'Air quality now (AQI, particles) for a place, or where the user is.', params: { place: 'string' }, call: (a) => ['air', { place: a.place || '' }] },
      { name: 'exchange_rate', description: 'Official exchange rate between two currencies (ISO codes like USD, EUR, BRL) and an optional amount.', params: { from: 'string', to: 'string', amount: 'number' }, call: (a) => ['currency', a] },
      { name: 'crypto_price', description: 'Current price of a cryptocurrency (CoinGecko id like bitcoin or ethereum) in a currency (usd, brl, eur).', params: { coin: 'string', vs: 'string' }, call: (a) => ['crypto', { coins: [a.coin], vs: a.vs }] },
      { name: 'public_holidays', description: 'The next public holidays of a country (two letter code like BR, US, PT).', params: { country: 'string' }, call: (a) => ['holidays', a] },
      { name: 'earthquakes', description: 'Earthquakes of magnitude 4.5 or more in the last day or week (period: day or week).', params: { period: 'string' }, call: (a) => ['quakes', a] },
      { name: 'news_headlines', description: 'Latest news headlines on a topic (or top stories) for a country.', params: { topic: 'string', country: 'string' }, call: (a) => ['news', a] }
    ];
    const more = () => (settings.live === false ? [] : providers.map((p) => p.chatToolset?.()).filter(Boolean));
    return {
      list: () => (settings.live === false ? [] : [...tools.map(({ name, description, params }) => ({ name, description, params })), ...more().flatMap((x) => x.list())]),
      async run(call, ctx = {}) {
        const other = more().find((x) => x.list().some((d) => d.name === call?.tool));
        if (other) return other.run(call, ctx);
        const t = tools.find((x) => x.name === call?.tool);
        if (!t || settings.live === false) return { error: true, text: `There is no tool called ${call?.tool} here. Answer without it.` };
        const [tool, args] = t.call(call.args || {});
        try {
          const r = await lookup(tool, args, { signal: ctx.signal, lang: ctx.lang });
          return { text: r.text, card: r.card, sources: [{ kind: 'web', title: `${r.card.source?.name || tool} (${r.card.at || ''})`, url: r.card.source?.url || '', text: r.text }] };
        } catch (err) {
          return { error: true, text: err.code === 'offline' ? 'No internet connection: this could not be checked. Tell the user; do not guess.' : `Could not check: ${String(err.message || err).slice(0, 200)}` };
        }
      }
    };
  }

  return {
    lookup, forTurn, chatToolset, cache,
    /** Adds a live source to the chat turn and the tools: { name, forTurn?(a) -> { prompt, cards, used, failed }, chatToolset?() }. */
    use(provider) { if (provider && !providers.includes(provider)) providers.push(provider); return () => { const i = providers.indexOf(provider); if (i >= 0) providers.splice(i, 1); }; },
    /** The person's place for "here" (null when location is off): { name, country, countryCode, lat, lon, tz, via }. */
    here: (signal, lang) => home(signal, lang).catch(() => null),
    settings: () => ({ ...settings }),
    setSettings(patch) { settings = cleanWorldSettings(patch, settings); write('settings.json', settings); return { ...settings }; },
    /** The position the app read with the person's permission (kept on this computer only). */
    setDevice(d = {}) {
      const lat = Number(d.lat), lon = Number(d.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw fail('bad_request', 'lat and lon must be numbers.');
      device = { lat, lon, accuracy: Number(d.accuracy) || null, at: now(), name: String(d.name || '').slice(0, 80), country: String(d.country || '').slice(0, 60), countryCode: String(d.countryCode || '').slice(0, 2).toUpperCase(), tz: validZone(d.tz) ? d.tz : '' };
      write('device.json', device);
      return { ok: true, at: device.at };
    },
    forgetDevice() { device = null; if (dir) { try { fs.rmSync(path.join(dir, 'device.json'), { force: true }); } catch { /* gone */ } } return { ok: true }; },
    state() {
      return { settings: { ...settings }, device: device ? { at: device.at, accuracy: device.accuracy, fresh: now() - device.at < DEVICE_FRESH_MS } : null, clock: clockInfo(new Date(now())), cached: cache.size };
    }
  };
}
