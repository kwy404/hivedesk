// The speed test wired for real: the tries of a configuration list, the saved profile used by the next load
// (and by the chat after it), cancel that loads the model back, the automatic run after a download that gives
// way to a question, a Mac virtual machine that runs a model given by path on the CPU, the speed predicted for
// bigger models from the measurement, and the bounded extra passes of "Think more" and "Maximum".
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localCandidates, localOptions, wordsPerSecond, tuneStore, fileKey } from '../../src/brain/tune/tuner.js';
import { createTuneService, benchBrain, describeResult } from '../../src/brain/tune/service.js';
import { BrainManager } from '../../src/brain/manager.js';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { registerModelCommands } from '../../src/brain/catalog/commands.js';
import { runStrategy, ttcBudgetMs } from '../../src/chat/ttc.js';

const dirs = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-tunesvc-'));
  dirs.push(d);
  return d;
}
const HW = { os: 'linux', cpus: 8, cpu: { cores: 4, threads: 8 }, ramBytes: 16e9, freeRamBytes: 8e9, gpu: null, diskFreeBytes: 100e9 };

describe('candidates for the in-process runtime', () => {
  it('tries the CPU against a GPU, layers around the fitted count, threads, KV cache, flash and mmap', () => {
    const gpu = localCandidates({ gpu: true, gpuLayers: 20, totalLayers: 33, threads: 4, flash: true, kvCacheType: 'f16', mmap: false }, { cores: 4, logical: 8, fileBytes: 1e9, freeRam: 8e9 });
    expect(gpu[0]).toEqual({});
    expect(gpu).toEqual(expect.arrayContaining([{ ngl: 18 }, { ngl: 22 }, { gpu: false }, { threads: 3 }, { kv: 'q8_0' }]));
    expect(gpu.length).toBeLessThanOrEqual(8);
    const cpu = localCandidates({ gpu: false, threads: 4, flash: false, kvCacheType: 'f16', mmap: true }, { cores: 4, logical: 8, fileBytes: 1e9, freeRam: 8e9 });
    expect(cpu).toEqual(expect.arrayContaining([{ threads: 3 }, { threads: 8 }, { mmap: false }]));
    expect(cpu.some((c) => c.flash === false)).toBe(false);
    // A model near the size of the free memory never gets a copy in RAM or a CPU try.
    const big = localCandidates({ gpu: true, gpuLayers: 40, totalLayers: 41, threads: 4, flash: true }, { fileBytes: 7e9, freeRam: 8e9 });
    expect(big.some((c) => c.gpu === false || c.mmap === false)).toBe(false);
  });

  it('turns threads, mmap and the CPU into runtime options and tokens into words', () => {
    expect(localOptions({ threads: 6, mmap: false, gpu: false })).toEqual({ threads: 6, mmap: false, gpu: false });
    expect(wordsPerSecond(20)).toBe(15);
    expect(wordsPerSecond(0.5)).toBe(1);
    expect(wordsPerSecond(0)).toBe(0);
    expect(describeResult({ tps: 12, baseTps: 8 })).toMatchObject({ words: 9, verdict: 'good', gain: 1.5 });
  });
});

describe('bench', () => {
  it('uses the runtime clock, else the streamed pieces, and cuts a long answer', async () => {
    expect(await benchBrain({ chat: async () => ({ text: 'x', tps: 21.4, ttftMs: 90 }) })).toEqual({ tps: 21.4, ttftMs: 90 });
    const slow = { chat: (m, o) => new Promise((resolve) => { o.onToken('a'); setTimeout(() => o.onToken('b'), 5); o.signal.addEventListener('abort', () => resolve({ text: 'ab', completionTokens: 2 })); }) };
    const r = await benchBrain(slow, { timeoutMs: 40 });
    expect(r.tps).toBeGreaterThan(0);
    await expect(benchBrain({ chat: async () => ({ text: '' }) })).rejects.toMatchObject({ code: 'no_tokens' });
  });
});

/** A fake runtime: tokens per second by configuration; loads take `loadMs`. */
function fakeLoader(speed, log = []) {
  return async (o) => {
    log.push(o);
    if (o.kvCacheType === 'q4_0') throw new Error('out of memory');
    const tps = speed(o);
    return {
      info: () => ({ gpu: o.gpu === false ? 'cpu' : 'cuda', gpuLayers: o.gpuLayers ?? 20, totalLayers: 25, threads: o.threads ?? 4, flashAttention: true, kvCacheType: o.kvCacheType || 'f16', mmap: o.mmap ?? false }),
      chat: async (m, opts) => { opts.onToken?.('x'); return { text: 'x', tps, ttftMs: 50 }; },
      close: async () => {}
    };
  };
}

describe('the speed test service', () => {
  it('measures the default first, keeps the fastest change, saves it and loads the model again', async () => {
    const home = tmp();
    const file = path.join(home, 'm.gguf');
    fs.writeFileSync(file, Buffer.alloc(1000));
    const events = [];
    const order = [];
    const loads = [];
    const svc = createTuneService({
      home,
      target: async () => ({ file, name: 'm', bytes: 1000, gpu: true, hw: HW }),
      suspend: async () => { order.push('suspend'); },
      resume: async () => { order.push('resume'); },
      load: fakeLoader((o) => (o.gpu === false ? 30 : o.threads === 3 ? 12 : 10), loads),
      live: (type, data) => events.push({ type, data }),
      diskKindImpl: async () => ({ kind: 'ssd' })
    });
    const started = await svc.run({ budgetMs: 20000 });
    expect(started).toMatchObject({ started: true, budgetMs: 20000, model: 'm' });
    const r = await svc.wait();
    expect(order).toEqual(['suspend', 'resume']);
    expect(loads[0]).toEqual({});
    expect(r.best).toEqual({ gpu: false });
    expect(r.tps).toBe(30);
    expect(r.baseTps).toBe(10);
    expect(r.words).toBe(23);
    expect(svc.store.get(fileKey(file, 1000), HW).best).toEqual({ gpu: false });
    expect(events.some((e) => e.type === 'models.tune.progress' && e.data.phase === 'try')).toBe(true);
    expect(events.find((e) => e.type === 'models.tune.done').data.result.tps).toBe(30);
    const st = await svc.status();
    expect(st).toMatchObject({ running: false, model: 'm', disk: 'ssd', profile: { tps: 30, words: 23 } });
  });

  it('cancel aborts the try in progress, saves nothing and loads the model back', async () => {
    const home = tmp();
    const order = [];
    let release;
    const svc = createTuneService({
      home,
      target: async () => ({ file: path.join(home, 'x.gguf'), name: 'x', bytes: 5, gpu: false, hw: HW }),
      suspend: async () => { order.push('suspend'); },
      resume: async () => { order.push('resume'); },
      load: async () => ({ info: () => ({ gpu: 'cpu', threads: 4 }), close: async () => {}, chat: (m, o) => new Promise((resolve) => { release = resolve; o.signal.addEventListener('abort', () => resolve({ text: '', completionTokens: 0 })); }) }),
      live: (type, data) => order.push(type === 'models.tune.failed' ? `failed:${data.code}` : type),
      diskKindImpl: async () => ({ kind: 'unknown' })
    });
    await svc.run({});
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.running).toBe(true);
    expect(svc.cancel()).toEqual({ cancelled: true });
    await svc.wait();
    void release;
    expect(order).toContain('resume');
    expect(order).toContain('failed:cancelled');
    expect(svc.running).toBe(false);
    expect(svc.store.all()).toEqual({});
  });

  it('a status asked while the test ends never says "not running" without the profile it just saved', async () => {
    const home = tmp();
    const file = path.join(home, 'w.gguf');
    let slowDisk = null;
    let hold = false;
    const svc = createTuneService({
      home,
      target: async () => ({ file, name: 'w', bytes: 9, gpu: false, hw: HW }),
      suspend: async () => {}, resume: async () => {},
      load: fakeLoader(() => 12),
      // Windows asks PowerShell for the disk kind: seconds, while the test may end.
      diskKindImpl: () => (hold ? new Promise((resolve) => { hold = false; slowDisk = () => resolve({ kind: 'unknown' }); }) : Promise.resolve({ kind: 'unknown' }))
    });
    await svc.run({ budgetMs: 5000 });
    hold = true;
    const pending = svc.status();
    await svc.wait();
    await new Promise((r) => setTimeout(r, 0));
    slowDisk();
    const st = await pending;
    expect(st.running).toBe(false);
    expect(st.profile).toMatchObject({ tps: 12 });
  });

  it('refuses to start without a loaded model', async () => {
    const svc = createTuneService({ home: tmp(), target: async () => null, suspend: async () => {}, resume: async () => {}, load: async () => null });
    await expect(svc.run()).rejects.toMatchObject({ code: 'no_model' });
  });
});

function manager({ hardware = HW, createLocal, env = {}, flags = {} } = {}) {
  const bus = new EventBus();
  const home = tmp();
  const scheduler = new Scheduler(bus);
  const m = new BrainManager({
    bus, scheduler, home, hardware, flags, env,
    fetchImpl: async () => { throw new TypeError('no network in tests'); },
    isCachedImpl: () => true,
    loadRuntimeImpl: async () => ({ mod: {}, version: 't', entry: 'x' }),
    createLocalImpl: createLocal
  });
  return { m, bus, home, scheduler };
}

describe('the manager uses the speed test', () => {
  it('a model given by path runs on the CPU in a Mac virtual machine', async () => {
    const loads = [];
    const dir = tmp();
    const file = path.join(dir, 'tiny.gguf');
    fs.writeFileSync(file, Buffer.alloc(64));
    const { m, bus } = manager({ hardware: { ...HW, os: 'darwin', virtualGpu: true }, flags: { model: file }, createLocal: async (o) => { loads.push(o); return fakeLoader(() => 9)(o).then((b) => ({ ...b, id: 'local', kind: 'local', label: 'tiny' })); } });
    await m.start();
    expect(bus.state.brain.state).toBe('ready');
    expect(loads[0].gpu).toBe(false);
  });

  it('runs the test through models.tune.*, applies the profile to the next load, and reports it', async () => {
    const dir = tmp();
    const file = path.join(dir, 'tiny.gguf');
    fs.writeFileSync(file, Buffer.alloc(64));
    const loads = [];
    const { m, bus, scheduler } = manager({
      flags: { model: file },
      createLocal: async (o) => { loads.push(o); const b = await fakeLoader((x) => (x.threads === 3 ? 40 : 10))(o); return { ...b, id: o.id || 'local', kind: 'local', label: 'tiny' }; }
    });
    await m.start();
    const cmds = new Map();
    class CommandError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
    registerModelCommands((type, fn) => cmds.set(type, fn), () => m, CommandError, bus);
    expect(await cmds.get('models.tune.run')({ budgetMs: 20000 })).toMatchObject({ started: true });
    await m.tuner.wait();
    expect(bus.state.brain.state).toBe('ready');
    expect(scheduler.hasBrain).toBe(true);
    const last = loads[loads.length - 1];
    expect(last).toMatchObject({ threads: 3, tuned: true, id: 'local' });
    expect(bus.state.brain.tuned).toMatchObject({ tps: 40, best: { threads: 3 } });
    const st = await cmds.get('models.tune.status')({});
    expect(st.profile).toMatchObject({ tps: 40, baseTps: 10, best: { threads: 3 } });
    // The calibration scales the planner by what was measured, and bigger models get a predicted speed.
    const cal = m.speedCalibration();
    if (cal) expect(cal.tps).toBe(40);
    const a = await m.analyze({ ctx: 4096 });
    expect(Array.isArray(a.bigger)).toBe(true);
    for (const b of a.bigger) { expect(b.tps).toBeGreaterThanOrEqual(2); expect(b.lowBit || b.moe).toBe(true); expect(['measured', 'estimated']).toContain(b.basis); }
    expect(await cmds.get('models.tune.forget')({})).toEqual({ removed: true });
  });

  it('the automatic test after a download gives way to a question and the model comes back', async () => {
    const dir = tmp();
    const file = path.join(dir, 'tiny.gguf');
    fs.writeFileSync(file, Buffer.alloc(64));
    const { m, bus, scheduler } = manager({
      flags: { model: file },
      createLocal: async (o) => { const b = await fakeLoader(() => 10)(o); return { ...b, id: o.id || 'local', kind: 'local', label: 'tiny', chat: (msgs, opts) => new Promise((resolve) => { opts.onToken?.('x'); const t = setTimeout(() => resolve({ text: 'x', tps: 10 }), 200); opts.signal?.addEventListener('abort', () => { clearTimeout(t); resolve({ text: 'x', completionTokens: 1 }); }); }) }; }
    });
    await m.start();
    expect(await m.tuner.run({ reason: 'first' })).toMatchObject({ started: true, budgetMs: 30000 });
    await new Promise((r) => setTimeout(r, 50));
    bus.live('assist.status', { reqId: 'r1', state: 'loading' });
    await m.tuner.wait();
    expect(m.tuner.running).toBe(false);
    expect(scheduler.hasBrain).toBe(true);
    expect((await m.tuner.status()).last).toMatchObject({ error: 'cancelled' });
  });

  it('a saved profile that no longer loads is forgotten and the defaults load', async () => {
    const dir = tmp();
    const file = path.join(dir, 'tiny.gguf');
    fs.writeFileSync(file, Buffer.alloc(64));
    const loads = [];
    const { m, bus, home } = manager({
      flags: { model: file },
      createLocal: async (o) => { loads.push(o); if (o.threads === 99) throw new Error('bad threads'); const b = await fakeLoader(() => 5)(o); return { ...b, id: 'local', kind: 'local', label: 'tiny' }; }
    });
    tuneStore(home).set(fileKey(file, 64), HW, { best: { threads: 99 }, tps: 50 });
    await m.start();
    expect(bus.state.brain.state).toBe('ready');
    expect(loads[0].threads).toBe(99);
    expect(loads[1].threads).toBeUndefined();
    expect(tuneStore(home).all()).toEqual({});
  });
});

describe('bounded extra passes', () => {
  it('Maximum on a slow computer says it thinks longer, stops sampling at the budget and keeps the first answer', async () => {
    let t = 0;
    const steps = [];
    const r = await runStrategy({
      strategy: { name: 'best_of_n', n: 3, rounds: 0, verify: null }, messages: [{ role: 'user', content: 'q' }], budgetMs: 90_000, now: () => t,
      turn: async () => { t += 60_000; return { text: 'answer one' }; }, onStep: (s) => steps.push(s.step)
    });
    expect(r.calls).toBe(1);
    expect(r.text).toBe('answer one');
    expect(steps).toEqual(['sample', 'longer', 'cut']);
    expect(ttcBudgetMs('max')).toBeGreaterThan(ttcBudgetMs('think'));
    expect(ttcBudgetMs('fast')).toBe(0);
  });

  it('a fast computer still runs every pass, and extra samples are kept near the first answer length', async () => {
    let t = 0;
    const caps = [];
    const r = await runStrategy({
      strategy: { name: 'best_of_n', n: 3, rounds: 0, verify: null }, messages: [{ role: 'user', content: 'q' }], budgetMs: 90_000, maxTokens: 4096, now: () => t,
      turn: async (m, o) => { t += 1000; caps.push(o.maxTokens); return { text: o.maxTokens === 200 ? '{"best": 2}' : 'x'.repeat(300) }; }
    });
    expect(r.calls).toBe(4);
    expect(caps[0]).toBe(4096);
    expect(caps[1]).toBe(256);
  });
});

describe('a model given by path in the automatic pool', () => {
  it('loads again from its path for a longer context instead of "not downloaded", with the safe CPU threads', async () => {
    const dir = tmp();
    const file = path.join(dir, 'qwen2.5-0.5b-instruct-q4_k_m.gguf');
    fs.writeFileSync(file, Buffer.alloc(64));
    const loads = [];
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    const m = new BrainManager({
      bus, scheduler, home: tmp(), hardware: { ...HW, ramBytes: 7.5e9, cpu: { cores: 3, threads: 3 } }, flags: { model: file }, env: {},
      fetchImpl: async () => { throw new TypeError('no network in tests'); },
      isCachedImpl: () => false,
      loadRuntimeImpl: async () => ({ mod: {}, version: 't', entry: 'x' }),
      createLocalImpl: async (o) => { loads.push(o); const b = await fakeLoader(() => 10)(o); return { ...b, id: o.id || 'local', kind: 'local', label: 'tiny', info: () => ({ ...b.info(), contextSize: o.contextSize }) }; }
    });
    await m.start();
    expect(bus.state.brain.state).toBe('ready');
    expect(m.pool).toBeTruthy();
    expect(loads[0]).toMatchObject({ modelPath: file, contextSize: 4096, cpuCores: 3 });
    const slot = await m.pool.ensure(m.currentPick, { ctx: 16384, where: 'cpu' });
    expect(slot.ctx).toBe(16384);
    expect(loads.at(-1)).toMatchObject({ modelPath: file, contextSize: 16384, cpuCores: 3 });
    expect([...m.pool.resident.keys()]).toEqual([m.currentPick.id]);
  });
});
