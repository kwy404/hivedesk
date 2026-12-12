// The phone's auto-tuner, heat and battery watch and download manager, with a fake HiveNative plugin:
// the speed test picks the fastest thread count, predicts the other models from it, recommends one that
// fits memory, disk and speed, saves per device; a hot phone writes with fewer threads and says so; a
// download checks the space first, resumes and retries a dropped connection, and fails with a clear code.
import { describe, it, expect } from 'vitest';
import {
  deviceKey, threadOptions, tuneThreads, benchOnce, predictTps, recommend, runTune, profileValid, recordSpeed, markBad,
  fits, ramNeed, MIN_TPS
} from '../../android/web/tuner.js';
import { assess, threadsFor, noticeKey, createWatch, webPower } from '../../android/web/thermal.js';
import { createDownloads, spaceCheck, SPACE_MARGIN } from '../../android/web/download.js';
import { MODELS, CATALOG, byId, modelUrl, pickModel, fitMessages } from '../../android/web/models.js';
import { createAndroidBackend } from '../../ui/chat/backend-android.js';
import en from '../../i18n/parts/android.en.json' with { type: 'json' };
import pt from '../../i18n/parts/android.pt-BR.json' with { type: 'json' };

const GB = 2 ** 30;
const models = { MODELS, CATALOG, byId, modelUrl, pickModel, fitMessages };

/**
 * A fake phone: tokens per second depend on the threads (best at `peak`) and on the model size;
 * load() records each call; complete() streams `maxTokens` tokens on a fake clock.
 */
function fakeHive({ peak = 4, baseTps = 20, refSize = MODELS[0].size, failThreads = [], files = [] } = {}) {
  let t = 0;
  const listeners = { token: new Set(), download: new Set() };
  const h = {
    now: () => t,
    loads: [],
    loaded: null,
    files: new Map(files.map((f) => [f.file, f.size])),
    downloads: [],
    downloadPlan: [], // per call: 'ok' | error code | { code, part }
    addListener(ev, fn) { listeners[ev].add(fn); return Promise.resolve({ remove: () => listeners[ev].delete(fn) }); },
    async load({ file, nCtx, threads }) {
      if (failThreads.includes(threads)) throw Object.assign(new Error('not enough memory'), { code: 'load_failed' });
      h.loads.push({ file, nCtx, threads });
      h.loaded = { file, threads };
      return { file, threads, nCtx };
    },
    async complete({ id, maxTokens }) {
      const th = h.loaded.threads;
      const size = h.files.get(h.loaded.file) || refSize;
      const tps = Math.max(1, baseTps * (refSize / size) * (1 - Math.abs(th - peak) * 0.15));
      t += 300; // reading the prompt
      for (let i = 0; i < maxTokens; i++) {
        if (i > 0) t += 1000 / tps;
        for (const fn of listeners.token) fn({ id, text: 'x ' });
      }
      return { text: 'x', finish: 'stop' };
    },
    async models() { return { models: [...h.files].map(([file, size]) => ({ file, size, ...(file.endsWith('.part') ? { partial: true } : {}) })) }; },
    async download({ file, size }) {
      h.downloads.push(file);
      const step = h.downloadPlan.shift() || 'ok';
      for (const fn of listeners.download) fn({ file, received: Math.floor(size / 2), total: size });
      if (step !== 'ok') {
        const code = typeof step === 'string' ? step : step.code;
        h.files.set(`${file}.part`, Math.floor(size / 2));
        throw Object.assign(new Error(code), { code });
      }
      h.files.delete(`${file}.part`);
      h.files.set(file, size);
      return { path: `/models/${file}` };
    },
    cancelled: 0,
    async cancelDownload() { h.cancelled += 1; },
    async stop() {},
    async deleteModel({ file }) { h.files.delete(file); }
  };
  return h;
}

const phone = (gb, cores = 8, freeGb = 20) => ({ totalRam: gb * GB, availRam: gb * GB / 2, freeDisk: freeGb * GB, cores, abi: 'arm64-v8a', model: 'Pixel 7' });

describe('tuner', () => {
  it('keys a profile by phone, cores and memory', () => {
    expect(deviceKey(phone(8))).toBe('Pixel 7|arm64-v8a|8|8');
    expect(deviceKey(phone(6))).not.toBe(deviceKey(phone(8)));
  });

  it('tries a few sensible thread counts, never more than the cores', () => {
    expect(threadOptions(8)).toEqual([4, 2, 6, 7]);
    expect(threadOptions(4)).toEqual([2, 4, 3]);
    expect(threadOptions(1)).toEqual([1]);
    for (const c of [2, 3, 6, 12]) expect(Math.max(...threadOptions(c))).toBeLessThanOrEqual(c);
  });

  it('measures tokens per second after the first token, on the fake clock', async () => {
    const hive = fakeHive({ baseTps: 20, peak: 4 });
    const r = await benchOnce({ hive, model: MODELS[0], threads: 4, now: hive.now });
    expect(r.tokens).toBe(48);
    expect(r.tps).toBeCloseTo(20, 0);
    expect(r.ttftMs).toBe(300);
    expect(hive.loads[0]).toEqual({ file: MODELS[0].file, nCtx: 1024, threads: 4 });
  });

  it('keeps the fastest thread count that loaded and records the failures', async () => {
    const hive = fakeHive({ peak: 6, failThreads: [7] });
    const r = await tuneThreads({ candidates: threadOptions(8), bench: (th) => benchOnce({ hive, model: MODELS[0], threads: th, now: hive.now }) });
    expect(r.best.threads).toBe(6);
    expect(r.tried.find((x) => x.threads === 7).error).toMatch(/memory/);
    expect(hive.loads.map((l) => l.threads)).toEqual([4, 2, 6]);
  });

  it('stops trying once the time budget is spent (the first try always runs)', async () => {
    let t = 0;
    const r = await tuneThreads({ candidates: [4, 2, 6], budgetMs: 10, now: () => t, bench: async () => { t += 50; return { tps: 5 }; } });
    expect(r.tried).toHaveLength(1);
  });

  it('predicts that a model twice as big writes about half as fast, and MoE models by their active share', () => {
    const small = { file: 'a', size: 1e9, params: '1B' };
    const big = { file: 'b', size: 2e9, params: '2B' };
    expect(predictTps(big, small, 20)).toBeCloseTo(9, 0);
    expect(predictTps(small, small, 20)).toBe(20);
    const moe = { file: 'c', size: 2e9, params: '3.3B', activeParams: '0.8B' };
    expect(predictTps(moe, small, 20)).toBeGreaterThan(predictTps(big, small, 20));
  });

  it('never recommends a model the memory or the disk cannot hold', () => {
    const big = byId('llama3.2-3b');
    expect(fits(big, phone(4))).toBe(false);
    expect(fits(big, phone(8))).toBe(true);
    expect(fits(big, phone(8, 8, 1))).toBe(false);
    expect(fits(big, phone(8, 8, 1), new Set([big.file]))).toBe(true);
    expect(ramNeed(big)).toBeGreaterThan(big.size);
  });

  it('recommends the best answers that still write at a comfortable speed', () => {
    const ref = MODELS[0];
    const fast = recommend(CATALOG, { info: phone(8), ref, refTps: 40 });
    expect(fast.pick.tps).toBeGreaterThanOrEqual(MIN_TPS);
    const fastModel = byId(fast.pick.id);
    expect(fastModel.quality).toBeGreaterThan(ref.quality);
    expect(fits(fastModel, phone(8))).toBe(true);
    // A slow phone gets a smaller, faster model than a fast one with the same memory.
    const slow = recommend(CATALOG, { info: phone(8), ref, refTps: 8 });
    expect(byId(slow.pick.id).size).toBeLessThan(fastModel.size);
    // Too slow for everything: the fastest that fits.
    const crawl = recommend(CATALOG, { info: phone(3), ref, refTps: 2 });
    expect(crawl.pick.tps).toBe(Math.max(...crawl.rows.map((r) => r.tps)));
    expect(crawl.pick.tps).toBeLessThan(MIN_TPS);
    // Models that failed to open are skipped.
    expect(recommend(CATALOG, { info: phone(8), ref, refTps: 40, bad: [fast.pick.id] }).pick.id).not.toBe(fast.pick.id);
  });

  it('runs the whole first-run test and saves a profile for this phone only', async () => {
    const hive = fakeHive({ peak: 4, baseTps: 30 });
    const info = phone(8);
    const p = await runTune({ hive, info, model: MODELS[0], catalog: CATALOG, now: hive.now });
    expect(p.threads).toBe(4);
    expect(p.gpuLayers).toBe(0);
    expect(p.gpuNote).toBe('cpu_only_build');
    expect(p.ref.id).toBe(MODELS[0].id);
    expect(p.pick.id).toBeTruthy();
    expect(profileValid(p, info)).toBe(true);
    expect(profileValid(p, phone(12))).toBe(false);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });

  it('fails with a clear code when no configuration works', async () => {
    const hive = fakeHive({ failThreads: [1, 2, 3, 4] });
    await expect(runTune({ hive, info: phone(4, 4), model: MODELS[0], catalog: CATALOG, now: hive.now })).rejects.toMatchObject({ code: 'tune_failed' });
  });

  it('refines the measured speed with real answers and forgets models that do not open', () => {
    const p = { v: 1, measured: { a: 10 }, pick: { id: 'b' }, bad: [] };
    expect(recordSpeed(p, 'a', 20).measured.a).toBe(13);
    expect(recordSpeed(p, 'a', 0)).toBe(p);
    const q = markBad(p, 'b');
    expect(q.bad).toEqual(['b']);
    expect(q.pick).toBeNull();
  });
});

describe('heat and battery', () => {
  it('reads the thermal status and the battery temperature', () => {
    expect(assess({ thermal: 0, tempC: 30, level: 0.8 })).toEqual({ heat: 'ok', battery: 'ok' });
    expect(assess({ thermal: 2 }).heat).toBe('warm');
    expect(assess({ thermal: -1, tempC: 45 }).heat).toBe('hot');
    expect(assess({ thermal: 4 }).heat).toBe('critical');
    expect(assess({ level: 0.1, charging: false }).battery).toBe('low');
    expect(assess({ level: 0.1, charging: true }).battery).toBe('ok');
    expect(assess({ saver: true }).battery).toBe('saver');
  });

  it('writes with fewer threads when warm, hot, critical or saving battery', () => {
    expect(threadsFor(6, { heat: 'ok', battery: 'ok' })).toBe(6);
    expect(threadsFor(6, { heat: 'warm', battery: 'ok' })).toBe(5);
    expect(threadsFor(6, { heat: 'hot', battery: 'ok' })).toBe(3);
    expect(threadsFor(6, { heat: 'critical', battery: 'ok' })).toBe(1);
    expect(threadsFor(6, { heat: 'ok', battery: 'low' })).toBe(2);
  });

  it('says it in plain words, in Portuguese too', () => {
    expect(noticeKey({ heat: 'hot', battery: 'ok' })).toBe('android.heat.hot');
    expect(pt['android.heat.hot']).toBe('O celular está quente, respondendo mais devagar');
    for (const k of ['android.heat.hot', 'android.heat.critical', 'android.battery.low', 'android.battery.saver']) expect(en[k]).toBeTruthy();
    expect(noticeKey({ heat: 'ok', battery: 'ok' })).toBeNull();
  });

  it('slows down at once and speeds up again only after two calm readings', async () => {
    const readings = [{ thermal: 0 }, { thermal: 3 }, { thermal: 0 }, { thermal: 0 }];
    const changes = [];
    const w = createWatch({ read: async () => readings.shift(), best: () => 4, onChange: (s) => changes.push(s), setTimer: () => 0, clearTimer: () => {} });
    await w.tick();
    expect(w.state.threads).toBe(4);
    await w.tick();
    expect(w.state).toMatchObject({ heat: 'hot', threads: 2, notice: 'android.heat.hot' });
    await w.tick();
    expect(w.state.heat).toBe('hot');
    await w.tick();
    expect(w.state).toMatchObject({ heat: 'ok', threads: 4, notice: null });
    expect(changes.map((c) => c.heat)).toEqual(['hot', 'ok']);
  });

  it('reads the web Battery API when there is one', async () => {
    expect(await webPower({ getBattery: async () => ({ level: 0.5, charging: true }) })).toMatchObject({ level: 0.5, charging: true });
    expect(await webPower({})).toEqual({});
  });
});

describe('download manager', () => {
  const m = MODELS[1];
  const make = (hive, freeDisk = 10 * GB) => createDownloads({ hive, info: async () => ({ freeDisk }), url: modelUrl, sleep: async () => {}, delays: [1, 1, 1] });

  it('checks the free space first and says how much is needed', async () => {
    const hive = fakeHive();
    const d = make(hive, 100 * 2 ** 20);
    await expect(d.get(m)).rejects.toMatchObject({ code: 'no_space', need: m.size + SPACE_MARGIN, free: 100 * 2 ** 20 });
    expect(hive.downloads).toEqual([]);
    expect(d.state.phase).toBe('failed');
    expect(spaceCheck(m, {}).ok).toBe(true);
    // What a stopped download already saved counts.
    expect(spaceCheck(m, { freeDisk: m.size / 2 + SPACE_MARGIN }, m.size / 2 + 1).ok).toBe(true);
  });

  it('retries a dropped connection and continues (the plugin resumes the .part file)', async () => {
    const hive = fakeHive();
    hive.downloadPlan = ['network', 'incomplete', 'ok'];
    const seen = [];
    const d = make(hive);
    await d.get(m, { onProgress: (p) => seen.push(p.phase) });
    expect(hive.downloads).toHaveLength(3);
    expect(seen).toContain('retry');
    expect(seen).toContain('download');
    expect(d.state.phase).toBe('done');
  });

  it('gives up after the retries with the last error, and a refused request at once', async () => {
    const hive = fakeHive();
    hive.downloadPlan = ['network', 'network', 'network', 'network'];
    await expect(make(hive).get(m)).rejects.toMatchObject({ code: 'network', attempts: 4 });
    const h2 = fakeHive();
    h2.downloadPlan = ['bad_request'];
    await expect(make(h2).get(m)).rejects.toMatchObject({ code: 'bad_request', attempts: 1 });
  });

  it('a download that keeps moving gets fresh retries after each drop, a stuck one gives up', async () => {
    const hive = fakeHive();
    let calls = 0;
    const fails = 6;
    // every try saves a little more, then the connection drops, until the last one finishes
    hive.download = async ({ file, size }) => {
      calls += 1;
      for (const fn of hive.__listeners || []) fn({ file, received: calls * 1000, total: size });
      if (calls <= fails) throw Object.assign(new Error('the download failed: no answer from us.aws.cdn.hf.co in time'), { code: 'network' });
      return { path: `/models/${file}` };
    };
    const add = hive.addListener;
    hive.addListener = (ev, fn) => { if (ev === 'download') (hive.__listeners ||= []).push(fn); return add(ev, fn); };
    const d = make(hive);
    await d.get(m);
    expect(calls).toBe(fails + 1);
    expect(d.state.phase).toBe('done');
  });

  it('keeps the exact error text of the plugin for the screen', async () => {
    const hive = fakeHive();
    hive.download = async () => { throw Object.assign(new Error('the download failed: HTTP 403 from huggingface.co: Access denied'), { code: 'http', data: { status: 403 } }); };
    const d = make(hive);
    await expect(d.get(m)).rejects.toMatchObject({ code: 'http', status: 403, attempts: 1, message: 'the download failed: HTTP 403 from huggingface.co: Access denied' });
    expect(d.state).toMatchObject({ phase: 'failed', message: 'the download failed: HTTP 403 from huggingface.co: Access denied' });
  });

  it('pauses: the part stays for the next start', async () => {
    const hive = fakeHive();
    let release;
    hive.download = () => new Promise((_, rej) => { release = () => rej(Object.assign(new Error('cancelled'), { code: 'cancelled' })); });
    const d = make(hive);
    const p = d.get(m);
    await new Promise((r) => setTimeout(r, 5));
    expect(d.busy).toBe(true);
    await d.cancel();
    release();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(hive.cancelled).toBe(1);
    expect(d.state.phase).toBe('idle');
  });
});

describe('the phone backend with the tuner', () => {
  it('loads with the tuned threads, reloads when the phone gets hot, and reports the speed', async () => {
    const hive = fakeHive({ files: [{ file: MODELS[0].file, size: MODELS[0].size }] });
    let threads = 4;
    const speeds = [];
    const b = createAndroidBackend({ hive, models, now: hive.now, modelId: MODELS[0].id, info: async () => phone(4), threads: () => threads, onSpeed: (id, tps) => speeds.push([id, tps]) });
    const r = await b.chat({ messages: [{ role: 'user', content: 'oi' }], options: { maxTokens: 20 } });
    expect(hive.loads.at(-1)).toMatchObject({ file: MODELS[0].file, threads: 4, nCtx: 4096 });
    expect(r.tps).toBeGreaterThan(0);
    expect(speeds[0][0]).toBe(MODELS[0].id);
    await b.chat({ messages: [{ role: 'user', content: 'oi' }], options: { maxTokens: 20 } });
    expect(hive.loads).toHaveLength(1);
    threads = 2;
    await b.chat({ messages: [{ role: 'user', content: 'oi' }], options: { maxTokens: 20 } });
    expect(hive.loads.at(-1).threads).toBe(2);
    expect((await b.status()).threads).toBe(2);
    b.reset();
    await b.chat({ messages: [{ role: 'user', content: 'oi' }], options: { maxTokens: 20 } });
    expect(hive.loads).toHaveLength(3);
  });

  it('downloads through the manager and tags a model that does not open', async () => {
    const hive = fakeHive();
    const got = [];
    const b = createAndroidBackend({ hive, models, modelId: MODELS[0].id, info: async () => phone(4), download: async (m) => { got.push(m.id); hive.files.set(m.file, m.size); } });
    await b.ensureModel();
    expect(got).toEqual([MODELS[0].id]);
    const h2 = fakeHive({ failThreads: [3], files: [{ file: MODELS[0].file, size: MODELS[0].size }] });
    const b2 = createAndroidBackend({ hive: h2, models, modelId: MODELS[0].id, info: async () => phone(4), threads: () => 3 });
    await expect(b2.ensureModel()).rejects.toMatchObject({ code: 'load_failed', modelId: MODELS[0].id });
  });

  it('knows every catalog model by id, each with a pinned file', () => {
    const ids = new Set();
    for (const m of CATALOG) {
      expect(ids.has(m.id)).toBe(false);
      ids.add(m.id);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(modelUrl(m)).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\/.+\.gguf$/);
      expect(byId(m.id)).toBe(m);
    }
    expect(new Set(CATALOG.map((m) => m.file)).size).toBe(CATALOG.length);
  });
});
