import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoutines, render } from '../../src/routines/engine.js';
import { evaluate, usesMemory } from '../../src/routines/conditions.js';
import { nextCron, nextTime, missedRuns, sunTimes, inWindow } from '../../src/routines/time.js';

const TZ = 'America/Sao_Paulo';
// Thursday 2026-12-10 09:00 in Sao Paulo (UTC-3)
const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const H = 3600e3;

/** A clock, a price feed and actions that record what they did. */
function rig(o = {}) {
  const clock = { t: o.t ?? T0 };
  const prices = { USDBRL: [5.9], BTC: [90000] };
  const sent = [];
  const fails = { notify: o.failNotify || 0 };
  const sources = {
    async read(src) {
      if (src.kind === 'quote') {
        const list = prices[src.symbol];
        if (!list) throw Object.assign(new Error('offline'), { code: 'offline' });
        const value = list.length > 1 ? list.shift() : list[0];
        return { value, label: src.symbol, unit: 'BRL', source: 'Fake' };
      }
      if (src.kind === 'page' || src.type === 'page') return { text: o.page?.() ?? 'same', value: undefined };
      return { value: 1 };
    }
  };
  const actions = {
    async notify(a, ctx) {
      if (fails.notify > 0) { fails.notify -= 1; throw new Error('the notifier is down'); }
      const text = ctx.render(a.text || '{{label}} {{value}}');
      if (ctx.dryRun) return { text: `would notify: ${text}` };
      if (ctx.quiet) { ctx.hold({ title: a.title || '', text }); return { text, held: true }; }
      sent.push({ text, at: clock.t });
      return { text };
    },
    async notifyDigest(d) { sent.push({ digest: d.items.length, at: clock.t }); return {}; },
    async ask(a, ctx) { return { text: `answer to ${ctx.render(a.prompt)}`, model: true }; }
  };
  const home = o.home ?? null;
  const make = () => createRoutines({ home, now: () => clock.t, tz: () => TZ, sources, actions, autoStart: false, place: async () => ({ lat: -23.55, lon: -46.63 }) });
  return { clock, prices, sent, make, engine: make() };
}

describe('time helpers', () => {
  it('cron, daily times and weekdays in the person\'s zone', () => {
    expect(new Date(nextCron('0 10 * * *', T0, TZ)).toISOString()).toBe('2026-12-10T13:00:00.000Z');
    expect(new Date(nextCron('30 8 * * mon', T0, TZ)).toISOString()).toBe('2026-12-14T11:30:00.000Z');
    expect(new Date(nextTime({ type: 'time', at: '08:00', days: [1] }, T0, { tz: TZ })).toISOString()).toBe('2026-12-14T11:00:00.000Z');
    expect(nextTime({ type: 'once', at: T0 + H }, T0, {})).toBe(T0 + H);
    expect(nextTime({ type: 'once', at: T0 + H }, T0, { lastRun: T0 })).toBeNull();
  });
  it('counts missed runs and knows quiet hours across midnight', () => {
    expect(missedRuns({ type: 'time', at: '10:00' }, T0, T0 + 3 * 24 * H, { tz: TZ })).toBe(3);
    expect(missedRuns({ type: 'interval', everyMs: 2 * H }, T0, T0 + 7 * H)).toBe(3);
    expect(inWindow(Date.UTC(2026, 11, 11, 2, 0), '22:00', '07:00', TZ)).toBe(true);
    expect(inWindow(T0, '22:00', '07:00', TZ)).toBe(false);
  });
  it('sunrise and sunset of Sao Paulo in June are about 06:47 and 17:28', () => {
    const s = sunTimes(Date.UTC(2026, 5, 21), -23.55, -46.63);
    expect(Math.abs(s.sunrise - Date.UTC(2026, 5, 21, 9, 47))).toBeLessThan(3 * 60e3);
    expect(Math.abs(s.sunset - Date.UTC(2026, 5, 21, 20, 28))).toBeLessThan(3 * 60e3);
  });
});

describe('conditions with memory', () => {
  it('crosses a line once, again only after coming back', () => {
    const c = { kind: 'crosses', dir: 'above', value: 6 };
    const mem = {};
    const seen = [];
    for (const v of [5.9, 6.1, 6.2, 5.8, 6.3]) { seen.push(evaluate(c, { value: v, memory: mem }).ok); mem.last = v; }
    expect(seen).toEqual([false, true, false, false, true]);
  });
  it('only if it changed, only if it fell 5% since the last notice, AND and OR', () => {
    expect(evaluate({ kind: 'changed' }, { text: 'a', memory: {} }).ok).toBe(false);
    expect(evaluate({ kind: 'changed' }, { text: 'b', memory: { last: 'a' } }).ok).toBe(true);
    const fell = { kind: 'movedPct', pct: 5, dir: 'down' };
    expect(evaluate(fell, { value: 96, memory: { notified: 100 } }).ok).toBe(false);
    expect(evaluate(fell, { value: 95, memory: { notified: 100 } }).ok).toBe(true);
    expect(evaluate({ op: 'or', items: [{ kind: 'cmp', op: '>', value: 10 }, { kind: 'cmp', op: '<', value: 2 }] }, { value: 1 }).ok).toBe(true);
    expect(evaluate({ op: 'and', items: [{ kind: 'cmp', op: '>', value: 0 }, { kind: 'weekday', days: [4] }] }, { value: 1, now: T0, tz: TZ }).ok).toBe(true);
    expect(usesMemory({ op: 'and', items: [{ kind: 'changed' }] })).toBe(true);
  });
  it('fills message templates', () => {
    expect(render('{{label}} em {{value}} ({{x.y}})', { label: 'BTC', value: 1.23456789, x: { y: 'z' } })).toBe('BTC em 1.234568 (z)');
  });
});

describe('the engine', () => {
  it('a daily 10:00 routine reads the price and notifies at 10:00, not before', async () => {
    const { engine, clock, sent, prices } = rig();
    prices.BTC = [91234];
    await engine.create({ name: 'BTC', trigger: { type: 'time', at: '10:00', source: { kind: 'quote', symbol: 'BTC' } }, actions: [{ type: 'notify', text: 'BTC: {{value}}' }] });
    await engine.start();
    clock.t = T0 + 30 * 60e3;
    await engine.tick();
    expect(sent).toHaveLength(0);
    clock.t = T0 + H + 1000;
    await engine.tick();
    expect(sent.map((s) => s.text)).toEqual(['BTC: 91234']);
    expect(engine.list()[0].state.nextRun).toBe(Date.UTC(2026, 11, 11, 13, 0));
  });

  it('every minute with a mocked price: notifies when the dollar passes 6, once', async () => {
    const { engine, clock, sent, prices } = rig();
    prices.USDBRL = [5.9, 5.95, 6.05, 6.1, 5.9, 6.2];
    await engine.create({ name: 'dolar', trigger: { type: 'value', everyMs: 60e3, source: { kind: 'quote', symbol: 'USDBRL' } }, conditions: { kind: 'crosses', dir: 'above', value: 6 }, actions: [{ type: 'notify', text: 'Dolar passou de 6: {{value}}' }] });
    await engine.start();
    for (let i = 0; i < 6; i++) { clock.t += 61e3; await engine.tick(); }
    expect(sent.map((s) => s.text)).toEqual(['Dolar passou de 6: 6.05', 'Dolar passou de 6: 6.2']);
    expect(engine.history(engine.list()[0].id).filter((r) => !r.skipped)).toHaveLength(2);
  });

  it('memory: only when it fell 5% more since the last notice', async () => {
    const { engine, clock, sent, prices } = rig();
    prices.BTC = [100, 98, 95, 94, 90, 89];
    await engine.create({ name: 'queda', trigger: { type: 'value', everyMs: 60e3, source: { kind: 'quote', symbol: 'BTC' } }, conditions: { kind: 'movedPct', pct: 5, dir: 'down' }, actions: [{ type: 'notify' }] });
    await engine.start();
    for (let i = 0; i < 6; i++) { clock.t += 61e3; await engine.tick(); }
    // the first value is the reference notice, then 95 (5% under 100), then 90 (5.3% under 95)
    expect(sent.map((s) => s.text)).toEqual(['BTC 100', 'BTC 95', 'BTC 90']);
  });

  it('catches up a missed daily run once after the computer was off, saying how many were missed', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
    const a = rig({ home });
    await a.engine.create({ name: 'agua', trigger: { type: 'time', at: '10:00' }, actions: [{ type: 'notify', text: 'beber agua (perdidas: {{missed}})' }] });
    await a.engine.start();
    a.engine.stop();
    // off from Thursday 09:00 to Saturday 12:00
    const b = rig({ home, t: T0 + 51 * H });
    const res = await b.engine.start();
    expect(res.caughtUp).toBe(1);
    expect(b.sent.map((s) => s.text)).toEqual(['beber agua (perdidas: 3)']);
    const id = b.engine.list()[0].id;
    expect(b.engine.history(id)[0]).toMatchObject({ caughtUp: true, missed: 3, ok: true });
    expect(b.engine.list()[0].state.nextRun).toBe(Date.UTC(2026, 11, 13, 13, 0));
    // no catch up when the routine says so
    await b.engine.update(id, { options: { catchUp: false } });
    b.engine.stop();
    const c = rig({ home, t: T0 + 100 * H });
    await c.engine.start();
    expect(c.sent).toHaveLength(0);
    expect(c.engine.history(id)[0]).toMatchObject({ skipped: 'missed' });
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('retries a failed action with growing waits', async () => {
    const { engine, clock, sent } = rig({ failNotify: 2 });
    const r = await engine.create({ name: 'x', trigger: { type: 'interval', everyMs: 3600e3 }, actions: [{ type: 'notify', text: 'oi' }], options: { retries: 3, backoffMs: 60e3 } });
    await engine.start();
    clock.t += H + 1;
    await engine.tick();
    expect(engine.get(r.id).state.retryAt).toBe(clock.t + 60e3);
    clock.t += 61e3;
    await engine.tick();
    expect(engine.get(r.id).state.retryAt).toBe(clock.t + 120e3);
    clock.t += 121e3;
    await engine.tick();
    expect(sent.map((s) => s.text)).toEqual(['oi']);
    expect(engine.history(r.id).map((x) => x.attempt)).toEqual([2, 1, 0]);
  });

  it('chains: when A finishes, B runs', async () => {
    const { engine, sent } = rig();
    const a = await engine.create({ name: 'A', trigger: { type: 'manual' }, actions: [{ type: 'ask', prompt: 'resumo' }] });
    await engine.create({ name: 'B', trigger: { type: 'chain', after: a.id }, actions: [{ type: 'notify', text: 'B got: {{output}}' }] });
    await engine.runNow(a.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((s) => s.text)).toEqual(['B got: answer to resumo']);
    expect(engine.cost(a.id).rows[0]).toMatchObject({ runs: 1, model: 1 });
  });

  it('events: PC, phone, files', async () => {
    const { engine, sent } = rig();
    await engine.create({ name: 'bat', trigger: { type: 'pc', event: 'battery_low' }, actions: [{ type: 'notify', text: 'bateria {{pct}}%' }] });
    await engine.create({ name: 'pdf', trigger: { type: 'file', path: '/home/x/Downloads', pattern: '*.pdf' }, actions: [{ type: 'notify', text: 'novo {{label}}' }] });
    await engine.create({ name: 'tel', trigger: { type: 'phone', event: 'charging' }, actions: [{ type: 'notify', text: 'carregando' }] });
    await engine.event('pc.battery_low', { pct: 15 });
    await engine.event('file', { dir: '/home/x/Downloads', name: 'nota.pdf', on: 'add' });
    await engine.event('file', { dir: '/home/x/Downloads', name: 'foto.png', on: 'add' });
    await engine.event('phone.charging', {});
    expect(sent.map((s) => s.text)).toEqual(['bateria 15%', 'novo nota.pdf', 'carregando']);
  });

  it('a page change trigger: nothing on the first look, then when the page changes', async () => {
    let page = 'notas: em breve';
    const { engine, clock, sent } = rig({ page: () => page });
    await engine.create({ name: 'nota', trigger: { type: 'page', url: 'https://faculdade.example/notas', everyMs: 3600e3 }, conditions: { kind: 'changed' }, actions: [{ type: 'notify', text: 'mudou' }] });
    await engine.start();
    clock.t += 2000; await engine.tick();
    clock.t += H; await engine.tick();
    page = 'notas: Calculo 9.0';
    clock.t += H; await engine.tick();
    expect(sent.map((s) => s.text)).toEqual(['mudou']);
  });

  it('quiet hours hold notices and deliver them together after; pause stops everything', async () => {
    const { engine, clock, sent } = rig({ t: Date.UTC(2026, 11, 11, 1, 0) }); // 22:00 local
    engine.setSettings({ quiet: { on: true, from: '22:00', to: '07:00' } });
    await engine.create({ name: 'q', trigger: { type: 'interval', everyMs: 3600e3 }, actions: [{ type: 'notify', text: 'oi' }] });
    await engine.start();
    clock.t += H + 1; await engine.tick();
    expect(sent).toHaveLength(0);
    expect(engine.settings().held).toBe(1);
    clock.t = Date.UTC(2026, 11, 11, 10, 30); // 07:30
    await engine.tick();
    expect(sent[0]).toMatchObject({ digest: 1 });
    engine.setSettings({ paused: true });
    clock.t += 5 * H;
    expect(await engine.tick()).toEqual([]);
  });

  it('dry run reads and checks without notifying; export and import', async () => {
    const { engine, sent, prices } = rig();
    prices.USDBRL = [6.3];
    const d = await engine.dryRun({ name: 'd', trigger: { type: 'value', source: { kind: 'quote', symbol: 'USDBRL' } }, conditions: { kind: 'cmp', op: '>', value: 6 }, actions: [{ type: 'notify', text: 'dolar {{value}}' }] });
    expect(d).toMatchObject({ dryRun: true, ok: true, reading: { value: 6.3 } });
    expect(d.steps[0].text).toBe('would notify: dolar 6.3');
    expect(sent).toHaveLength(0);
    await engine.create({ name: 'e', trigger: { type: 'cron', expr: '0 9 * * 1-5' }, actions: [{ type: 'notify', text: 'bom dia' }] });
    const file = engine.exportAll();
    expect(file).toMatchObject({ format: 'hivedesk.routines', version: 1 });
    const other = rig().engine;
    const out = await other.importAll(JSON.stringify(file));
    expect(out[0]).toMatchObject({ name: 'e', trigger: { type: 'cron', expr: '0 9 * * 1-5' } });
    await expect(other.importAll({ nope: 1 })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('PC control needs the routine permission', async () => {
    const { engine } = rig();
    const r = await engine.create({ name: 'c', trigger: { type: 'manual' }, actions: [{ type: 'control', task: 'abrir o navegador' }] });
    const run = await engine.runNow(r.id);
    expect(run.steps[0]).toMatchObject({ ok: false, code: 'forbidden' });
  });
});
