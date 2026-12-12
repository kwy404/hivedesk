import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import routinesPlugin from '../../src/routines/plugin.js';
import marketsPlugin, { compact } from '../../src/markets/plugin.js';
import { createWorld } from '../../src/world/index.js';
import { TEMPLATES, examplesFor } from '../../src/routines/templates.js';
import { cleanRoutine } from '../../src/routines/schema.js';
import { repeatable } from '../../src/routines/suggest.js';
import { numberIn, parseNumber, pageText } from '../../src/routines/sources.js';
import { launchCommand, desktopEntry, launchAgent, createAutostart } from '../../src/routines/autostart.js';
import { parsePmset, parseIoregIdle, parseProcesses } from '../../src/routines/pc.js';

const homes = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rtp-')); homes.push(d); return d; };
afterEach(() => { for (const d of homes.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function fakeServer() {
  const cmds = new Map();
  return { cmds, command: (n, fn) => cmds.set(n, fn), route() {}, run: (n, d = {}) => cmds.get(n)(d, null, { origin: { kind: 'user' } }) };
}
function fakeBus() {
  const frames = [];
  return { frames, live: (type, data) => frames.push({ type, data }), onLive: () => () => {} };
}
const json = (x) => new Response(JSON.stringify(x), { status: 200 });
const T = Math.floor(Date.now() / 1000);
const fetchMock = async (url) => {
  const u = new URL(url);
  if (u.host === 'query1.finance.yahoo.com') {
    const closes = Array.from({ length: 60 }, (_, i) => 30 + i * 0.2);
    return json({ chart: { result: [{ meta: { symbol: 'PETR4.SA', currency: 'BRL', longName: 'Petrobras', regularMarketPrice: 42, chartPreviousClose: 41, regularMarketTime: T }, timestamp: closes.map((_, i) => T - (60 - i) * 86400), indicators: { quote: [{ open: closes, high: closes.map((c) => c + 1), low: closes.map((c) => c - 1), close: closes, volume: closes.map(() => 1000) }] } }] } });
  }
  if (u.host === 'api.coingecko.com') return json({ bitcoin: { usd: 90000, usd_24h_change: 1 } });
  throw new TypeError('offline');
};

function boot(extra = {}) {
  const home = tmp();
  const server = fakeServer();
  const bus = fakeBus();
  const world = createWorld({ home: null, fetch: fetchMock });
  const mk = marketsPlugin({ bus, server, config: { home }, fetch: fetchMock, world, routines: () => rt });
  const chat = { send: async ({ messages }) => ({ text: `resposta: ${messages[0].content}` }) };
  const rt = routinesPlugin({ bus, server, config: { home }, markets: mk.markets, world, chat, run: async () => ({}), ...extra });
  return { home, server, bus, world, mk, rt };
}

describe('the routines and markets plug-ins', () => {
  it('creates a routine from plain words, lists it and dry runs it with a real reading', async () => {
    const { server, rt } = boot();
    const r = await server.run('routines.fromText', { text: 'todo dia as 10h me manda o preco da PETR4', lang: 'pt-BR' });
    expect(r.routine).toMatchObject({ trigger: { type: 'time', at: '10:00' }, actions: [{ type: 'quote', symbols: ['PETR4.SA'] }] });
    expect((await server.run('routines.list')).routines).toHaveLength(1);
    const dry = await server.run('routines.dryRun', { id: r.routine.id });
    expect(dry.run.dryRun).toBe(true);
    expect(dry.run.reading.value).toBe(42);
    rt.close();
  });

  it('a draft when something is missing (the page address)', async () => {
    const { server, rt } = boot();
    const r = await server.run('routines.fromText', { text: 'a cada hora confere se saiu nota no site da faculdade' });
    expect(r.needs).toEqual(['url']);
    expect(r.draft.trigger.type).toBe('page');
    expect((await server.run('routines.list')).routines).toHaveLength(0);
    rt.close();
  });

  it('a run notifies the window with the price, source and the disclaimer', async () => {
    const { server, bus, rt } = boot();
    const { routine } = await server.run('routines.create', { routine: { name: 'Petro', trigger: { type: 'manual' }, actions: [{ type: 'quote', symbols: ['PETR4'] }] } });
    const run = await server.run('routines.run', { id: routine.id });
    expect(run.run.ok).toBe(true);
    const n = bus.frames.find((f) => f.type === 'routines.notify');
    expect(n.data.text).toMatch(/Petrobras: R\$\s?42,00/);
    expect(n.data.text).toMatch(/Yahoo Finance/);
    expect(n.data.text).toMatch(/nao recomendacao de investimento/);
    rt.close();
  });

  it('the chat gets market cards and a routine tool; a repeated question gets a suggestion', async () => {
    const { world, rt } = boot();
    const t = await world.forTurn({ text: 'grafico da PETR4 com RSI', lang: 'pt-BR' });
    const card = t.cards.find((c) => c.kind === 'market');
    expect(card).toMatchObject({ mode: 'chart', range: '6m' });
    expect(card.series[0].summary.rsi).toBeGreaterThan(70);
    expect(t.prompt).toMatch(/nao recomendacao de investimento/);
    const tools = world.chatToolset();
    expect(tools.list().map((x) => x.name)).toEqual(expect.arrayContaining(['market_quote', 'market_chart', 'finance_calc', 'create_routine']));
    const made = await tools.run({ tool: 'create_routine', args: { text: 'me avisa se o dolar passar de 6 reais' } }, { lang: 'pt-BR' });
    expect(made.card.routine.conditions).toEqual({ kind: 'crosses', dir: 'above', value: 6 });
    const calc = await tools.run({ tool: 'finance_calc', args: { kind: 'compound', args: { principal: 1000, ratePct: 1, months: 12 } } });
    expect(calc.card.result.final).toBe(1126.83);
    // the chart above was the first time PETR4 was asked: the second time the chat offers a daily routine, once
    const q1 = await world.forTurn({ text: 'qual a cotacao da PETR4 agora?', lang: 'pt-BR' });
    expect(q1.cards.find((c) => c.kind === 'routine-suggest').routine.actions[0]).toEqual({ type: 'quote', symbols: ['PETR4.SA'] });
    expect(q1.prompt).toMatch(/offering to send it automatically/);
    const q2 = await world.forTurn({ text: 'cotacao da PETR4', lang: 'pt-BR' });
    expect(q2.cards.some((c) => c.kind === 'routine-suggest')).toBe(false);
    rt.close();
  });

  it('watchlist alerts become routines', async () => {
    const { server, rt } = boot();
    await server.run('markets.watch.add', { symbol: 'PETR4' });
    const a = await server.run('markets.watch.alert', { symbol: 'PETR4', above: 45, rsiAbove: 70 });
    expect(a.routines).toHaveLength(2);
    const list = (await server.run('routines.list')).routines;
    expect(list.map((r) => r.trigger.source.kind).sort()).toEqual(['indicator', 'quote']);
    const w = await server.run('markets.watch.list');
    expect(w.items[0].quote.price).toBe(42);
    rt.close();
  });
});

describe('templates, suggestions, pages, autostart and PC probes', () => {
  it('more than 50 valid templates in five areas, examples per profile', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(50);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) {
      if (t.needs?.length) continue;
      expect(() => cleanRoutine({ name: t.id, ...t.def }), t.id).not.toThrow();
    }
    expect(examplesFor('student')[0].area).toBe('student');
    expect(examplesFor('investor').map((t) => t.id)).toContain('btc-daily');
  });
  it('knows what is repeatable', () => {
    expect(repeatable('preco do bitcoin').key).toBe('quote:BTC');
    expect(repeatable('vai chover hoje?').key).toBe('weather');
    expect(repeatable('oi, tudo bem?')).toBeNull();
  });
  it('finds any number on a page', () => {
    const text = pageText('<html><head><title>Loja</title></head><body><script>var x=1</script><p>Notebook X</p><p>Preco: R$ 3.499,90 a vista</p></body></html>');
    expect(numberIn(text, { near: 'Preco' })).toBe(3499.9);
    expect(numberIn('Total 1,234.50 USD', { pattern: 'Total ([\\d.,]+)' })).toBe(1234.5);
    expect(parseNumber('12,5%')).toBe(12.5);
    expect(parseNumber('1.000.000')).toBe(1000000);
  });
  it('start with the system: entries per system', async () => {
    expect(launchCommand({ env: { APPIMAGE: '/a/hivedesk.AppImage' } })).toEqual(['/a/hivedesk.AppImage', '--minimized']);
    expect(launchCommand({ env: {}, platform: 'darwin', argv: ['node', '/Applications/hivedesk.app/Contents/Resources/app/desktop/main.js'] })[0]).toBe('/Applications/hivedesk.app/Contents/MacOS/hivedesk');
    expect(desktopEntry(['/x/node', '/y/main.js', '--minimized'])).toMatch(/Exec=\/x\/node \/y\/main.js --minimized/);
    expect(launchAgent(['/a', '--minimized'])).toMatch(/<string>--minimized<\/string>/);
    const home = tmp();
    const a = createAutostart({ home, platform: 'linux', homedir: home });
    process.env.XDG_CONFIG_HOME = path.join(home, '.config');
    const b = createAutostart({ home, platform: 'linux', homedir: home });
    expect((await b.status()).asked).toBe(false);
    expect((await b.set(true, ['/x', '--minimized'])).on).toBe(true);
    expect(fs.existsSync(b.paths.linux)).toBe(true);
    expect((await b.set(false)).on).toBe(false);
    expect((await a.status()).asked).toBe(true);
    delete process.env.XDG_CONFIG_HOME;
  });
  it('reads battery, idle time and processes from system tools', () => {
    expect(parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t15%; discharging; 0:40 remaining")).toEqual({ pct: 15, charging: false });
    expect(parseIoregIdle('"HIDIdleTime" = 125000000000')).toBe(125000);
    expect([...parseProcesses('"chrome.exe","123"\n"Code.exe","9"', 'win32')]).toEqual(['chrome', 'code']);
  });
  it('compacts long histories into candles', () => {
    const cs = Array.from({ length: 500 }, (_, i) => ({ t: i, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1 }));
    const out = compact(cs, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out[0]).toEqual([4, 0, 5, -1, 4.5, 5]);
  });
});
