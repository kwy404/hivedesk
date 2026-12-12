import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorld, cleanWorldSettings, createCache } from '../../src/world/index.js';
import { parseRss, weatherGroup, distanceKm, round2 } from '../../src/world/sources.js';
import worldPlugin from '../../src/world/plugin.js';

/** Mocked public endpoints: each answers like the real service. */
function mockFetch(log = []) {
  return async (url) => {
    const u = new URL(url);
    log.push(`${u.host}${u.pathname}${u.search}`);
    const json = (v) => ({ ok: true, status: 200, text: async () => JSON.stringify(v) });
    if (u.host === 'geocoding-api.open-meteo.com') {
      const name = u.searchParams.get('name');
      if (/nowhere/i.test(name)) return json({});
      if (/reykjavik/i.test(name)) return json({ results: [{ name: 'Reykjavik', latitude: 64.1355, longitude: -21.8954, country: 'Iceland', country_code: 'IS', timezone: 'Atlantic/Reykjavik' }] });
      return json({ results: [{ name: 'Lisboa', admin1: 'Lisboa', latitude: 38.72509, longitude: -9.1498, country: 'Portugal', country_code: 'PT', timezone: 'Europe/Lisbon' }] });
    }
    if (u.host === 'api.open-meteo.com') {
      return json({
        timezone: 'Europe/Lisbon',
        current: { time: '2026-12-12T14:00', temperature_2m: 16.2, apparent_temperature: 15.1, relative_humidity_2m: 80, wind_speed_10m: 12.5, precipitation: 0.4, weather_code: 61, is_day: 1 },
        daily: { time: ['2026-12-12', '2026-12-13'], temperature_2m_max: [17, 18], temperature_2m_min: [11, 12], precipitation_probability_max: [85, 10], precipitation_sum: [6.1, 0], weather_code: [63, 1], sunrise: ['2026-12-12T07:44', '2026-12-13T07:45'], sunset: ['2026-12-12T17:13', '2026-12-13T17:13'] }
      });
    }
    if (u.host === 'air-quality-api.open-meteo.com') return json({ current: { time: '2026-12-12T14:00', us_aqi: 42, european_aqi: 20, pm2_5: 7.5, pm10: 12 } });
    if (u.host === 'api.frankfurter.app') return json({ amount: 1, base: u.searchParams.get('from'), date: '2026-12-11', rates: { [u.searchParams.get('to')]: 5.7373 } });
    if (u.host === 'api.coingecko.com') return json({ bitcoin: { usd: 47550, usd_24h_change: -1.234, last_updated_at: 1797057000 } });
    if (u.host === 'date.nager.at') return json([{ date: '2026-12-25', localName: 'Natal', name: 'Christmas Day', global: true }, { date: '2027-01-01', localName: 'Confraternização Universal', name: "New Year's Day", global: true }]);
    if (u.host === 'earthquake.usgs.gov') return json({ metadata: { generated: 1797057570000 }, features: [{ properties: { mag: 4.6, place: '10 km S of Somewhere', time: 1797050000000, tsunami: 0 }, geometry: { coordinates: [-10, 37, 10] } }, { properties: { mag: 6.1, place: 'Off the coast of Japan', time: 1797040000000, tsunami: 1 }, geometry: { coordinates: [142, 38, 30] } }] });
    if (u.host === 'news.google.com') return { ok: true, status: 200, text: async () => '<rss><channel><item><title>Juros caem &amp; bolsa sobe - Jornal</title><link>https://news.example/a</link><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate><source url="https://jornal.example">Jornal</source></item><item><title><![CDATA[Segunda manchete]]></title><link>https://news.example/b</link></item></channel></rss>' };
    if (u.host === 'get.geojs.io') return json({ city: 'Vinhedo', region: 'Sao Paulo', country: 'Brazil', country_code: 'BR', latitude: '-23.0251', longitude: '-46.9785', timezone: 'America/Sao_Paulo' });
    return { ok: false, status: 404, text: async () => '' };
  };
}
const offline = async () => { throw new TypeError('fetch failed'); };

describe('live lookups with mocked public endpoints', () => {
  it('weather of a named place: card with now, days, sunrise, source and data time', async () => {
    const log = [];
    const w = createWorld({ fetch: mockFetch(log) });
    const r = await w.lookup('weather', { place: 'Lisboa' });
    expect(r.card).toMatchObject({ kind: 'weather', place: 'Lisboa, Portugal', now: { temp: 16.2, group: 'rain' }, source: { name: 'Open-Meteo' }, at: '2026-12-12T14:00' });
    expect(r.card.days[0]).toMatchObject({ date: '2026-12-12', rainChance: 85, sunrise: '07:44', sunset: '17:13' });
    expect(r.text).toContain('Weather in Lisboa, Portugal (Open-Meteo');
    // only rounded coordinates leave the computer
    expect(log.find((l) => l.startsWith('api.open-meteo.com'))).toContain('latitude=38.73&longitude=-9.15');
  });

  it('caches: the same question twice goes online once', async () => {
    const log = [];
    const w = createWorld({ fetch: mockFetch(log) });
    await w.lookup('weather', { place: 'Lisboa' });
    const again = await w.lookup('weather', { place: 'Lisboa' });
    expect(again.card.cached).toBe(true);
    expect(log.filter((l) => l.startsWith('api.open-meteo.com')).length).toBe(1);
    expect(log.filter((l) => l.startsWith('geocoding')).length).toBe(1);
  });

  it('cache entries expire', () => {
    let t = 0;
    const c = createCache({ now: () => t });
    c.set('a', 1, 1000);
    expect(c.get('a')).toBe(1);
    t = 1001;
    expect(c.get('a')).toBe(null);
  });

  it('currency with the local currency as the default target', async () => {
    const w = createWorld({ fetch: mockFetch() });
    const r = await w.lookup('currency', { from: 'USD', to: '', amount: 100 }, { lang: 'pt-BR' });
    expect(r.card).toMatchObject({ kind: 'currency', from: 'USD', to: 'BRL', rate: 5.7373, amount: 100, value: 573.73, date: '2026-12-11' });
    expect(r.text).toContain('1 USD = 5.7373 BRL; 100 USD = 573.73 BRL');
    await expect(w.lookup('currency', { from: 'ARS', to: 'USD' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('crypto, holidays, earthquakes, news, air quality', async () => {
    const w = createWorld({ fetch: mockFetch() });
    expect((await w.lookup('crypto', { coins: ['bitcoin'], vs: 'usd' })).card.list[0]).toMatchObject({ coin: 'bitcoin', price: 47550, change24h: -1.23, label: 'Bitcoin' });
    const h = await w.lookup('holidays', { country: '' }, { lang: 'pt-BR' });
    expect(h.card).toMatchObject({ country: 'BR', list: [{ date: '2026-12-25', name: 'Natal' }, { date: '2027-01-01' }] });
    const q = await w.lookup('quakes', { period: 'day' });
    expect(q.card.list[0]).toMatchObject({ mag: 6.1, tsunami: true });
    expect(q.text).toContain('tsunami alert');
    const n = await w.lookup('news', { topic: 'economia' }, { lang: 'pt-BR' });
    expect(n.card.list).toEqual([{ title: 'Juros caem & bolsa sobe - Jornal', url: 'https://news.example/a', source: 'Jornal', date: '2026-12-12T10:00:00.000Z' }, { title: 'Segunda manchete', url: 'https://news.example/b', source: '', date: '' }]);
    expect((await w.lookup('air', { place: 'Lisboa' })).card).toMatchObject({ aqi: 42, level: 'good' });
  });

  it('time in a city the table does not know comes from the geocoder zone', async () => {
    const w = createWorld({ fetch: mockFetch(), now: () => Date.UTC(2026, 6, 1, 12, 0) });
    const r = await w.lookup('time', { place: 'Reykjavik' });
    expect(r.card.places[0]).toMatchObject({ tz: 'Atlantic/Reykjavik', time: '12:00' });
  });

  it('location: off asks for a place, city uses the typed city, auto uses the device then the internet address', async () => {
    const log = [];
    const w = createWorld({ fetch: mockFetch(log), now: () => 1_000_000 });
    await expect(w.lookup('weather', {})).rejects.toMatchObject({ code: 'needs_place' });
    w.setSettings({ location: 'city', city: 'Lisboa' });
    expect((await w.lookup('weather', {})).card.via).toBe('city');
    w.setSettings({ location: 'auto' });
    expect((await w.lookup('location', {})).card).toMatchObject({ name: 'Vinhedo', via: 'ip' });
    w.setDevice({ lat: -22.90684, lon: -47.06159, name: 'Campinas', countryCode: 'br' });
    const r = await w.lookup('weather', {});
    expect(r.card.via).toBe('device');
    // the exact position stays here: the lookup gets two decimals
    expect(log.filter((l) => l.startsWith('api.open-meteo.com')).pop()).toContain('latitude=-22.91&longitude=-47.06');
    expect(() => w.setDevice({ lat: 120, lon: 0 })).toThrow();
  });

  it('settings are checked', () => {
    expect(cleanWorldSettings({ location: 'city', city: ' Porto<script> ', live: false })).toEqual({ live: false, location: 'city', city: 'Portoscript' });
    expect(() => cleanWorldSettings({ location: 'gps' })).toThrow();
  });
});

describe('the chat turn', () => {
  it('runs the lookups a message needs and gives the model the data and a card', async () => {
    const w = createWorld({ fetch: mockFetch() });
    const r = await w.forTurn({ text: 'vai chover em Lisboa amanha?', lang: 'pt-BR' });
    expect(r.used).toEqual(['weather']);
    expect(r.cards[0]).toMatchObject({ kind: 'weather', focus: 'days' });
    expect(r.prompt).toMatch(/^Live data the app fetched just now/);
    expect(r.prompt).toContain('chance of rain 85%');
  });

  it('offline: says it could not check, never data, and the clock still works', async () => {
    const w = createWorld({ fetch: offline });
    const r = await w.forTurn({ text: 'cotação do dólar hoje e que horas são em Tóquio?', lang: 'pt-BR' });
    expect(r.failed).toEqual([{ tool: 'currency', code: 'offline' }]);
    expect(r.prompt).toContain('could not check the exchange rate now because there is no internet connection');
    expect(r.prompt).toContain('never guess or invent current numbers');
    expect(r.prompt).toMatch(/Time in Toquio now: \d\d:\d\d/);
    expect(r.cards.map((c) => c.kind)).toEqual(['time', 'currency']);
    expect(r.cards[1]).toMatchObject({ failed: true, code: 'offline' });
  });

  it('live lookups off: no request leaves the computer', async () => {
    const log = [];
    const w = createWorld({ fetch: mockFetch(log) });
    w.setSettings({ live: false });
    const r = await w.forTurn({ text: 'preço do bitcoin', lang: 'en' });
    expect(log).toEqual([]);
    expect(r.prompt).toContain('turned off');
    expect(w.chatToolset().list()).toEqual([]);
  });

  it('nothing to look up: nothing added', async () => {
    const w = createWorld({ fetch: offline });
    expect(await w.forTurn({ text: 'explique a fotossíntese' })).toEqual({ prompt: '', cards: [], used: [], failed: [] });
  });

  it('the toolset runs a lookup and returns a source', async () => {
    const t = createWorld({ fetch: mockFetch() }).chatToolset();
    expect(t.list().map((x) => x.name)).toContain('exchange_rate');
    const r = await t.run({ tool: 'exchange_rate', args: { from: 'EUR', to: 'BRL', amount: 2 } });
    expect(r.text).toContain('2 EUR = 11.4746 BRL');
    expect(r.sources[0].title).toContain('Frankfurter');
    const off = await createWorld({ fetch: offline }).chatToolset().run({ tool: 'weather', args: { place: 'Lisboa' } });
    expect(off).toMatchObject({ error: true });
    expect(off.text).toContain('No internet connection');
  });
});

describe('persistence and the plug-in', () => {
  it('keeps settings, the device position and the cache in <home>/world', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-world-'));
    try {
      const a = createWorld({ home, fetch: mockFetch() });
      a.setSettings({ location: 'auto' });
      a.setDevice({ lat: 1.5, lon: 2.5 });
      await a.lookup('currency', { from: 'USD', to: 'EUR' });
      await new Promise((r) => setTimeout(r, 300));
      const log = [];
      const b = createWorld({ home, fetch: mockFetch(log) });
      expect(b.settings().location).toBe('auto');
      expect(b.state().device.fresh).toBe(true);
      await b.lookup('currency', { from: 'USD', to: 'EUR' });
      expect(log).toEqual([]);
      b.forgetDevice();
      expect(fs.existsSync(path.join(home, 'world', 'device.json'))).toBe(false);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });

  it('registers the world commands, for the person at this computer only', async () => {
    const cmds = {};
    worldPlugin({ server: { command: (n, fn) => { cmds[n] = fn; } }, config: {}, fetch: mockFetch() });
    expect(Object.keys(cmds).sort()).toEqual(['world.context', 'world.location.forget', 'world.location.set', 'world.lookup', 'world.settings', 'world.state']);
    const r = await cmds['world.lookup']({ tool: 'currency', args: { from: 'USD', to: 'BRL' } }, null, { origin: { kind: 'user' } });
    expect(r.card.rate).toBe(5.7373);
    expect((await cmds['world.lookup']({ tool: 'nope' }, null, {})).error.code).toBe('not_found');
    await expect(cmds['world.state']({}, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    const ctx = await cmds['world.context']({ text: 'que horas são em Tóquio?' }, null, {});
    expect(ctx.clock).toMatch(/^Today is \w+day, \d{4}-\d\d-\d\d/);
    expect(ctx.note).toMatch(/^\[Local time now: \d\d:\d\d/);
    expect(ctx.live.cards[0].kind).toBe('time');
  });
});

describe('helpers', () => {
  it('weather groups, distances, rounding, RSS', () => {
    expect([0, 2, 3, 45, 53, 63, 81, 73, 95].map(weatherGroup)).toEqual(['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'rain', 'snow', 'storm']);
    expect(distanceKm({ lat: -23.55, lon: -46.63 }, { lat: -22.91, lon: -43.17 })).toBeGreaterThan(350);
    expect(round2(-22.90684)).toBe(-22.91);
    expect(parseRss('<item><title>x</title><link>javascript:1</link></item>')).toEqual([]);
  });
});
