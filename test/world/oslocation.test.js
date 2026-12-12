import { describe, it, expect } from 'vitest';
import { parseWindows, parseWhereAmI, parseCoreLocation, readOsLocation, isTravel, createOsLocation } from '../../src/world/oslocation.js';
import { travelNotice, zoneOffsetMin } from '../../src/routines/travel.js';
import { overlays, compact } from '../../src/markets/plugin.js';

describe('OS location readers', () => {
  it('parses the Windows, GeoClue and CoreLocation outputs', () => {
    expect(parseWindows('-23.5505 -46.6333 65\r\n')).toEqual({ lat: -23.5505, lon: -46.6333, accuracy: 65, via: 'windows' });
    expect(parseWindows('denied')).toBeNull();
    expect(parseWindows('unknown')).toBeNull();
    const geo = 'Client object: /org/freedesktop/GeoClue2/Client/1\n\nNew location:\nLatitude:    38.722300°\nLongitude:   -9.139300°\nAccuracy:    25000.000000 meters\n';
    expect(parseWhereAmI(geo)).toEqual({ lat: 38.7223, lon: -9.1393, accuracy: 25000, via: 'geoclue' });
    expect(parseWhereAmI('')).toBeNull();
    expect(parseCoreLocation('48.8566 2.3522 35')).toMatchObject({ lat: 48.8566, lon: 2.3522, via: 'corelocation' });
    expect(parseCoreLocation('0 0 10')).toBeNull();
  });

  it('asks the right program per system and gives null without a service', async () => {
    const calls = [];
    const exec = async (cmd, args) => { calls.push(cmd); return cmd === 'powershell.exe' ? '1.5 2.5 10' : null; };
    expect(await readOsLocation({ platform: 'win32', exec })).toMatchObject({ lat: 1.5, lon: 2.5 });
    expect(await readOsLocation({ platform: 'linux', exec, exists: () => false })).toBeNull();
    expect(await readOsLocation({ platform: 'linux', exec, exists: (p) => p.startsWith('/usr/libexec') })).toBeNull();
    expect(calls).toContain('/usr/libexec/geoclue-2.0/demos/where-am-i');
    expect(await readOsLocation({ platform: 'darwin', exec })).toBeNull();
    expect(await readOsLocation({ platform: 'aix', exec })).toBeNull();
  });
});

describe('travel', () => {
  const sp = { lat: -23.55, lon: -46.63, name: 'Sao Paulo', country: 'Brasil', countryCode: 'BR', tz: 'America/Sao_Paulo' };
  const lis = { lat: 38.72, lon: -9.14, name: 'Lisboa', country: 'Portugal', countryCode: 'PT', tz: 'Europe/Lisbon', temp: 21.6 };

  it('counts a new country or a far city, not a move across town', () => {
    expect(isTravel(sp, lis)).toBe(true);
    expect(isTravel(sp, { ...sp, lat: -23.6, name: 'Sao Paulo' })).toBe(false);
    expect(isTravel(sp, { lat: -22.9, lon: -43.2, name: 'Rio de Janeiro', countryCode: 'BR' })).toBe(true);
    expect(isTravel(null, lis)).toBe(false);
  });

  it('writes the notice with local time, the difference, the weather and the money', () => {
    const now = new Date('2026-07-01T12:00:00Z');
    expect(zoneOffsetMin('Europe/Lisbon', now)).toBe(60);
    expect(zoneOffsetMin('America/Sao_Paulo', now)).toBe(-180);
    const n = travelNotice({ from: sp, to: lis }, { lang: 'pt-BR', rate: 0.1612, now });
    expect(n.title).toBe('Você está em Lisboa, Portugal');
    expect(n.text).toContain('13:00');
    expect(n.text).toContain('4 h a mais que Sao Paulo');
    expect(n.text).toContain('Agora 22 graus.');
    expect(n.text).toContain('1 BRL = 0.1612 EUR.');
    const en = travelNotice({ from: lis, to: sp }, { lang: 'en', now });
    expect(en.text).toContain('4 h behind Lisboa');
    expect(en.text).not.toContain('BRL');
  });

  it('feeds the OS position to the world and reports the trip once', async () => {
    let device = null;
    let t = 1_000_000;
    let pos = { lat: sp.lat, lon: sp.lon, accuracy: 50, via: 'geoclue' };
    const world = {
      settings: () => ({ location: 'auto' }),
      state: () => ({ device: device ? { at: device.at, fresh: true } : null }),
      setDevice: (d) => { device = { ...d, at: t }; },
      here: async () => (device ? { ...device, via: 'device' } : null)
    };
    const trips = [];
    const loc = createOsLocation({ world, now: () => t, read: async () => pos, describe: async (p) => (p.lat < 0 ? { name: sp.name, country: sp.country, countryCode: 'BR', tz: sp.tz } : { name: lis.name, country: lis.country, countryCode: 'PT', tz: lis.tz }), onTravel: (x) => trips.push(x) });
    try {
      expect(await loc.check()).toBeNull();
      expect(device).toMatchObject({ name: 'Sao Paulo', countryCode: 'BR' });
      t += 3600e3;
      pos = { lat: lis.lat, lon: lis.lon, accuracy: 50, via: 'geoclue' };
      const r = await loc.check();
      expect(r?.to.name).toBe('Lisboa');
      expect(trips).toHaveLength(1);
      t += 3600e3;
      expect(await loc.check()).toBeNull();
      expect(trips).toHaveLength(1);
    } finally { loc.close(); }
  });

  it('does nothing unless location is automatic', async () => {
    let read = 0;
    const loc = createOsLocation({ world: { settings: () => ({ location: 'city' }) }, read: async () => { read++; return null; } });
    try { expect(await loc.check()).toBeNull(); expect(read).toBe(0); } finally { loc.close(); }
  });
});

describe('chart overlays', () => {
  it('line up with the compacted candles and match the full-series indicator at the end', () => {
    const cs = Array.from({ length: 400 }, (_, i) => ({ t: i, o: 10, h: 11, l: 9, c: 10 + Math.sin(i / 7) * 2, v: 100 }));
    const rows = compact(cs);
    const o = overlays(cs);
    expect(o.sma20).toHaveLength(rows.length);
    expect(o.rsi).toHaveLength(rows.length);
    const last20 = cs.slice(-20).reduce((a, b) => a + b.c, 0) / 20;
    expect(o.sma20.at(-1)).toBeCloseTo(last20, 3);
    expect(o.sma50[0]).toBeNull();
  });
});
