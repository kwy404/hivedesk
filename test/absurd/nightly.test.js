// Self improving at night: the hours, wall power and idle rules, the speed test through models.tune, the catalog
// check that tells about a better model once and calls catalog additions new, and no download without a yes.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNightly, inWindow, betterModel } from '../../src/absurd/nightly.js';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const mkHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-nt-')); homes.push(d); return d; };

function engine({ options = ['a:q4', 'b:q4'] } = {}) {
  const calls = [];
  let tuning = 0;
  const run = async (type, data) => {
    calls.push([type, data]);
    if (type === 'models.tune.status') return tuning > 0 ? (tuning--, { model: 'a:q4', running: true }) : { model: 'a:q4', running: false, profile: { tps: 23.5, verdict: 'good', gain: 1.2 } };
    if (type === 'models.tune.run') { tuning = 2; return { started: true, budgetMs: data.budgetMs }; }
    if (type === 'models.analyze') return { current: { id: 'a:q4', name: 'A', quality: 40, score: 5, installed: true }, recommended: { id: 'b:q4', name: 'B', quality: 60, score: 8, runnable: true, fitsDisk: true, installed: false, bytes: 2e9 }, options: options.map((id) => ({ id })) };
    if (type === 'models.install') return { id: data.id, queued: true };
    if (type === 'models.hf.search') return { results: [{ id: 'someone/b-new-GGUF', lastModified: '2026-12-01T00:00:00Z' }] };
    return {};
  };
  return { run, calls };
}

describe('night rules', () => {
  it('knows windows across midnight and picks a better model', () => {
    expect(inWindow('02:00', '23:00', '06:00')).toBe(true);
    expect(inWindow('12:00', '23:00', '06:00')).toBe(false);
    expect(inWindow('03:00', '01:00', '06:00')).toBe(true);
    expect(betterModel({ current: { quality: 70 }, recommended: { id: 'x', quality: 60, score: 3, installed: false } })).toBeNull();
    expect(betterModel({ current: null, recommended: { id: 'x', installed: true }, smarter: { id: 'y', quality: 80, installed: false } }).id).toBe('y');
  });

  it('waits for night hours, wall power and an idle computer', async () => {
    let clock = new Date(2026, 11, 12, 14, 0).getTime();
    let p = { plugged: false, battery: 80, idle: 5000 };
    const n = createNightly({ home: mkHome(), run: engine().run, power: async () => p, now: () => clock, tickMs: 0, busy: async () => 0.5 });
    expect((await n.conditions()).reason).toBe('hours');
    clock = new Date(2026, 11, 13, 2, 0).getTime();
    expect((await n.conditions()).reason).toBe('unplugged');
    p = { plugged: true, battery: 80, idle: 30 };
    expect((await n.conditions()).reason).toBe('busy');
    p = { plugged: null, battery: null, idle: null };
    expect((await n.conditions()).reason).toBe('busy');
    p = { plugged: true, idle: 3600 };
    expect(await n.conditions()).toMatchObject({ ok: true, idleBy: 'input' });
    n.close();
  });
});

describe('the night check', () => {
  it('benchmarks, finds a better model once, never downloads by itself', async () => {
    const e = engine();
    const live = [];
    const home = mkHome();
    let clock = new Date(2026, 11, 13, 2, 0).getTime();
    const n = createNightly({ home, run: e.run, power: async () => ({ plugged: true, idle: 9999 }), now: () => clock, tickMs: 0, sleep: async () => { clock += 1000; }, live: (t, d) => live.push([t, d]) });
    n.settings({ enabled: true, online: true });
    expect(await n.tick()).toBe(true);
    const st = n.status();
    await new Promise((r) => setTimeout(r, 0));
    const entry = (await new Promise((res) => { const iv = setInterval(() => { const h = n.status().history[0]; if (h) { clearInterval(iv); res(h); } }, 2); }));
    expect(st.running).toBe(true);
    expect(entry.bench).toMatchObject({ model: 'a:q4', tps: 23.5, verdict: 'good' });
    expect(entry.offer).toMatchObject({ id: 'b:q4', name: 'B', fresh: false });
    expect(entry.online[0].repo).toBe('someone/b-new-GGUF');
    expect(live.filter((x) => x[0] === 'nightly.found')).toHaveLength(1);
    expect(e.calls.some((c) => c[0] === 'models.install')).toBe(false);
    expect(e.calls.find((c) => c[0] === 'models.tune.run')[1].budgetMs).toBe(60000);
    // once a day
    expect(await n.tick()).toBe(false);
    // the next run: told already, and a model added to the catalog by an update is new
    const e2 = engine({ options: ['a:q4', 'b:q4', 'c:q4'] });
    const n2 = createNightly({ home, run: e2.run, now: () => clock, tickMs: 0, sleep: async () => { clock += 1000; } });
    const r2 = await n2.runNow({ force: true });
    const entry2 = await r2.promise;
    expect(entry2.offer.told).toBe(true);
    expect(entry2.catalog.newIds).toEqual(['c:q4']);
    await expect(n2.download({ id: 'b:q4' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(await n2.download({ id: 'b:q4', yes: true })).toEqual({ id: 'b:q4', queued: true });
    n.close(); n2.close();
  });

  it('says when there is no model to test', async () => {
    const n = createNightly({ home: mkHome(), run: async (t) => (t === 'models.tune.status' ? { model: null } : t === 'models.analyze' ? null : {}), tickMs: 0 });
    const r = await n.runNow({ force: true });
    expect((await r.promise).bench).toEqual({ skipped: 'no_model' });
    n.close();
  });
});
