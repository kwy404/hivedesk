// The "worldinfo" and "style" smoke stages (test/smoke/stages) run against the real chat engine, world, files and
// legal plug-ins with a stand-in model and mocked public endpoints, so a broken stage shows here before it runs
// against the packaged app in CI. A model that follows its system prompt passes; one that ignores it fails.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import chatPlugin from '../../src/chat/index.js';
import worldPlugin from '../../src/world/plugin.js';
import filesPlugin from '../../src/files/plugin.js';
import legalPlugin from '../../src/legal/plugin.js';
import worldinfo, { parseClock, namesWeekday, clockMatches, localDay } from '../smoke/stages/worldinfo.mjs';
import style, { styleCheck, outsideCode } from '../smoke/stages/style.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-wstage-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function mockFetch() {
  return async (url) => {
    const u = new URL(url);
    const json = (v) => ({ ok: true, status: 200, text: async () => JSON.stringify(v) });
    if (u.host === 'geocoding-api.open-meteo.com') return json({ results: [{ name: 'Lisboa', latitude: 38.72509, longitude: -9.1498, country: 'Portugal', country_code: 'PT', timezone: 'Europe/Lisbon' }] });
    if (u.host === 'api.open-meteo.com') return json({ timezone: 'Europe/Lisbon', current: { time: '2026-12-12T14:00', temperature_2m: 16.2, apparent_temperature: 15.1, relative_humidity_2m: 80, wind_speed_10m: 12.5, precipitation: 0, weather_code: 1, is_day: 1 }, daily: { time: ['2026-12-12'], temperature_2m_max: [17], temperature_2m_min: [11], precipitation_probability_max: [10], precipitation_sum: [0], weather_code: [1], sunrise: ['2026-12-12T07:44'], sunset: ['2026-12-12T17:13'] } });
    if (u.host === 'api.frankfurter.app') return json({ amount: 1, base: u.searchParams.get('from'), date: '2026-12-11', rates: { [u.searchParams.get('to')]: 5.4 } });
    if (u.host === 'get.geojs.io') return json({ city: 'Lisboa', country: 'Portugal', country_code: 'PT', latitude: '38.7', longitude: '-9.1', timezone: 'Europe/Lisbon' });
    return { ok: false, status: 404, text: async () => '' };
  };
}
const offline = async () => { throw new TypeError('fetch failed'); };

const BRIEF = JSON.stringify({ request: 'Escrever um trabalho escolar de biologia sobre a celula para amanha', goal: 'trabalho escolar', audience: 'professor', format: 'texto', length: '2 paginas', style: 'escolar', constraints: [], assumptions: ['ensino medio'] });

/** A stand-in model that does what the system prompt and the request say, dashes included. */
function obedient(messages) {
  const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const user = String(messages.filter((m) => m.role === 'user').pop()?.content || '');
  if (/^You turn short, vague or misspelled requests/.test(sys)) return BRIEF;
  if (/day of the week|dia da semana/i.test(user)) return parseClock(sys)?.weekday || 'Monday';
  const quoted = /:\n(.+)$/m.exec(user)?.[1];
  if (/document/i.test(user)) return `# Study plan\n\n${quoted}\n\nKeep it simple \u2014 and steady.`;
  if (quoted) return quoted;
  return 'Lisboa tem 16 graus e o dolar vale 5,40 reais.';
}

function fakeClient({ respond = obedient, fetch = mockFetch() } = {}) {
  const home = fs.mkdtempSync(path.join(tmp, 'home-'));
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createFakeBrain({ respond });
  scheduler.addBrain(brain);
  const commands = new Map();
  const routes = new Map();
  const server = { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  const world = worldPlugin({ bus, server, config: { home }, fetch });
  legalPlugin({ bus, server, config: { home } });
  filesPlugin({ server, config: { home } });
  chatPlugin({ bus, scheduler, server, ctxSize: () => 8192, world });
  // turn.recent / turn.prompt: what the model was sent, newest first (the engine keeps the same in its turn log).
  commands.set('turn.recent', () => ({ turns: brain.calls.map((c, i) => ({ turnId: `t${i}`, workerId: 'assistant' })).reverse() }));
  commands.set('turn.prompt', (d) => ({ messages: brain.calls[Number(String(d.turnId).slice(1))].messages }));
  return {
    brain,
    command: async (type, data) => {
      if (!commands.has(type)) throw new Error(`unknown command ${type}`);
      return JSON.parse(JSON.stringify(await commands.get(type)(JSON.parse(JSON.stringify(data ?? {})), null, { origin: { kind: 'user' } })));
    },
    getJson: async (p) => (p === '/api/assist/status' ? { ready: true, state: 'ready', model: 'fake' } : {}),
    getBytes: (p) => new Promise((resolve, reject) => {
      const url = new URL(p, 'http://x');
      const fn = routes.get(`GET ${url.pathname}`);
      if (!fn) return reject(new Error(`no route ${url.pathname}`));
      const res = { writeHead(s, h) { this.s = s; this.h = h; }, end(b) { if (this.s !== 200) reject(new Error(`HTTP ${this.s}`)); else resolve({ bytes: Buffer.from(b), type: this.h['content-type'] }); } };
      fn({}, res, url);
    }),
    on: (fn) => bus.onLive((type, data) => fn(type, data, 'live'))
  };
}

const run = (stage, client) => {
  const lines = [];
  const out = fs.mkdtempSync(path.join(tmp, 'out-'));
  return stage({ client, page: null, log: (l) => lines.push(l), out, fail: (msg, detail) => Object.assign(new Error(msg), { detail }) }).then((r) => ({ r, lines }));
};

describe('worldinfo smoke stage', () => {
  it('passes when the model follows the clock line, with the weather and currency cards', async () => {
    const { r, lines } = await run(worldinfo, fakeClient());
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.detail.cards.chat.kinds).toEqual(expect.arrayContaining(['weather', 'currency']));
    expect(r.detail.terms).toMatch(/^not checked/);
    expect(lines[0]).toMatch(/cards ok/);
  }, 60000);

  it('skips only the cards without network, and still checks the clock and the model', async () => {
    const { r } = await run(worldinfo, fakeClient({ fetch: offline }));
    expect(r.ok).toBe(true);
    expect(r.detail.cards.skipped).toBe(true);
    expect(r.detail.ask.promptClock.weekday).toBe(r.detail.clock.parsed.weekday);
  }, 60000);

  it('reports, without failing, a tiny model that does not read back the weekday it was given', async () => {
    const wrong = (m) => { const w = parseClock(m.map((x) => x.content).join('\n'))?.weekday; return w === 'Monday' ? 'Tuesday' : 'Monday'; };
    const { r } = await run(worldinfo, fakeClient({ respond: wrong }));
    expect(r.detail.ask.modelNamedWeekday).toBe(false);
  }, 60000);

  it('helpers', () => {
    const at = new Date(Date.UTC(2026, 11, 12, 12));
    expect(localDay(at, 'America/Sao_Paulo')).toEqual({ date: '2026-12-12', weekday: 'Saturday' });
    expect(parseClock("Today is Saturday, 2026-12-12 (the user's local date). The user's time zone is Europe/Lisbon (UTC+00:00).")).toEqual({ weekday: 'Saturday', date: '2026-12-12', tz: 'Europe/Lisbon' });
    expect(clockMatches({ weekday: 'Saturday', date: '2026-12-12', tz: 'UTC' }, at, at)).toBe(true);
    expect(namesWeekday('Hoje \u00e9 s\u00e1bado.', 'Saturday')).toBe(true);
    expect(namesWeekday('Today is 12 December.', 'Saturday')).toBe(false);
  });
});

describe('style smoke stage', () => {
  it('passes: the fast answer and the DOCX lose their dashes and keep 10-20; the sloppy request gets a brief', async () => {
    const { r } = await run(style, fakeClient());
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.detail.fast).toMatchObject({ dashes: 0, range: true });
    expect(r.detail.docx).toMatchObject({ dashesInDoc: 0, range: true });
    expect(r.detail.brief).toMatchObject({ via: 'assist.send', events: 1 });
    expect(r.detail.brief.brief.request).toMatch(/biologia/);
  }, 60000);

  it('helpers', () => {
    expect(outsideCode('a ```x \u2014 y``` b `\u2013` c')).not.toMatch(/[\u2013\u2014]/);
    expect(styleCheck('From 10-20 min, then rest.')).toEqual({ ok: true, dashes: 0, range: true });
    expect(styleCheck('From 10\u201320 min \u2014 rest.')).toMatchObject({ ok: false, dashes: 2, range: false });
  });
});
