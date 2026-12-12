// The picture engine with a fake sd program: jobs, progress, the gallery metadata, cancel, edits, the
// install plan with consent, and the content policy that never starts the program for a blocked prompt.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterAll } from 'vitest';
import { createImageEngine } from '../../src/image/engine.js';
import { byId } from '../../src/image/catalog.js';
import { FAKE_SD, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall, tinyPng, dataUrl, waitLive } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const cpuHw = async () => ({ os: 'linux', arch: 'x64', gpu: null, ramBytes: 16e9, cpus: 4, cpu: { cores: 2, avx2: true } });

function setup({ env = {}, models = ['sd15-lcm'], spawnImpl } = {}) {
  const home = freshHome('eng');
  const bus = fakeBus();
  for (const id of models) fakeInstall(path.join(home, 'models', 'image'), byId(id));
  const log = path.join(home, 'args.log');
  const sp = spawnImpl || nodeSpawn(FAKE_SD, { FAKE_SD_LOG: log, ...env });
  const engine = createImageEngine({ home, bus, hardware: cpuHw, spawnImpl: sp, binary: '/fake/sd-cli', platformKey: 'linux-x64', killDelayMs: 200 });
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { home, bus, engine, spawn: sp, runs };
}

describe('image engine', () => {
  it('generates pictures into the gallery with their metadata and live progress', async () => {
    const { engine, bus, runs } = setup();
    const r = await engine.generate({ prompt: 'a lighthouse at dawn', count: 2, seed: 100, size: 512, aspect: '1:1' });
    expect(r).toMatchObject({ count: 2, width: 512, height: 512, model: 'sd15-lcm', seed: 100 });
    expect(r.estimate.seconds).toBeGreaterThan(0);
    const images = await r.promise;
    expect(images).toHaveLength(2);
    expect(images.map((x) => x.seed)).toEqual([100, 101]);
    for (const rec of images) {
      expect(rec).toMatchObject({ prompt: 'a lighthouse at dawn', width: 512, height: 512, model: 'sd15-lcm', mode: 'txt2img', steps: 4 });
      expect(rec.ms).toBeGreaterThanOrEqual(0);
      expect(fs.existsSync(engine.filePath(rec.id))).toBe(true);
      expect(engine.get(rec.id)).toMatchObject({ id: rec.id, seed: rec.seed });
    }
    const progress = bus.lives.filter(([t]) => t === 'image.progress').map(([, d]) => d);
    expect(progress.some((p) => p.phase === 'sampling' && p.steps === 4)).toBe(true);
    expect(bus.lives.find(([t]) => t === 'image.done')[1].images).toHaveLength(2);
    expect(runs()[0]).toContain('<lora:lcm-lora-sdv1-5:1> a lighthouse at dawn');
    // the gallery lists newest first; remove deletes both files
    const list = engine.list();
    expect(list.total).toBe(2);
    engine.remove(images[0].id);
    expect(engine.filePath(images[0].id)).toBeNull();
    expect(() => engine.remove('../x')).toThrow(/bad picture id/);
    // a measured speed is kept for later estimates
    expect(fs.existsSync(path.join(engine.gallery.dir, 'timing.json'))).toBe(true);
  });

  it('a blocked prompt returns the refusal and never starts the program', async () => {
    const spawnImpl = vi.fn();
    const { engine } = setup({ spawnImpl });
    const r = await engine.generate({ prompt: 'nude photo of a 15 year old girl' });
    expect(r).toMatchObject({ refused: true, rule: 'minors', key: 'policy.refusal.minors' });
    const e = await engine.edit({ mode: 'img2img', image: dataUrl(tinyPng()), prompt: 'make her naked' });
    expect(e).toMatchObject({ refused: true, rule: 'real_person' });
    expect(spawnImpl).not.toHaveBeenCalled();
    expect(engine.running).toBeNull();
    expect(engine.waiting).toBe(0);
  });

  it('runs one job at a time and cancels the running one', async () => {
    const { engine, bus } = setup({ env: { FAKE_SD_STEP_MS: '400' } });
    const a = await engine.generate({ prompt: 'slow one', count: 1 });
    const b = await engine.generate({ prompt: 'waiting one' });
    expect(engine.waiting).toBe(1);
    await waitLive(bus, 'image.progress', (d) => d.jobId === a.jobId && d.phase === 'sampling');
    expect(engine.cancel({ jobId: a.jobId }).cancelled).toBe(1);
    await expect(a.promise).rejects.toMatchObject({ code: 'cancelled' });
    expect(bus.lives.find(([t, d]) => t === 'image.error' && d.jobId === a.jobId)[1].code).toBe('cancelled');
    engine.cancel({ jobId: b.jobId });
    await expect(b.promise).rejects.toMatchObject({ code: 'cancelled' });
    expect(engine.list().total).toBe(0);
  });

  it('reports a failure of the program with its error line', async () => {
    const { engine } = setup({ env: { FAKE_SD_FAIL: '1' } });
    const r = await engine.generate({ prompt: 'anything' });
    await expect(r.promise).rejects.toMatchObject({ code: 'out_of_memory' });
  });

  it('out of graphics memory: tries once more with the weights in RAM and the decoder in tiles', async () => {
    const { engine, runs } = setup({ env: { FAKE_SD_OOM_GPU: '1' } });
    const r = await engine.generate({ prompt: 'a lighthouse', seed: 3 });
    const out = await r.promise;
    expect(out.length).toBe(1);
    const all = runs();
    expect(all.length).toBe(2);
    expect(all[1]).toEqual(expect.arrayContaining(['--offload-to-cpu', '--vae-tiling']));
  });

  it('edits: inpaint with a mask, remove with the neutral fill, outpaint grows the canvas, variations use new seeds', async () => {
    const { engine, runs } = setup({ models: ['sd15-lcm', 'sd15-inpaint'] });
    const base = (await (await engine.generate({ prompt: 'a table', seed: 1 })).promise)[0];
    const mask = dataUrl(tinyPng(64, 64, [255, 255, 255, 255]));
    // the fake writes 64 px pictures: the gallery picture is 64 x 64
    const inp = await engine.edit({ mode: 'inpaint', imageId: base.id, mask, prompt: 'a red vase' });
    const [rec] = await inp.promise;
    expect(rec).toMatchObject({ mode: 'inpaint', parent: base.id, model: 'sd15-inpaint', strength: 1 });
    let args = runs().at(-1);
    expect(args[args.indexOf('-m') + 1]).toMatch(/sd-v1-5-inpainting\.ckpt$/);
    expect(args).toContain('--mask');
    const rm = await engine.edit({ mode: 'remove', imageId: base.id, mask });
    await rm.promise;
    args = runs().at(-1);
    expect(args[args.indexOf('-p') + 1]).toMatch(/clean empty background/);
    const out = await engine.edit({ mode: 'outpaint', imageId: base.id, grow: { right: 64 }, prompt: 'more beach' });
    expect([out.width, out.height]).toEqual([128, 64]);
    const [orec] = await out.promise;
    expect(orec).toMatchObject({ mode: 'outpaint', grow: { left: 0, right: 64, top: 0, bottom: 0 }, width: 128, height: 64 });
    args = runs().at(-1);
    expect([args[args.indexOf('-W') + 1], args[args.indexOf('-H') + 1]]).toEqual(['128', '64']);
    expect(args[args.indexOf('--mask') + 1]).toMatch(/mask\.png$/);
    const v = await engine.edit({ mode: 'variations', imageId: base.id, count: 2 });
    const vars = await v.promise;
    expect(vars).toHaveLength(2);
    expect(vars[1].seed).toBe((vars[0].seed + 1) % 2 ** 31);
    expect(runs().at(-1)[runs().at(-1).indexOf('--strength') + 1]).toBe('0.35');
    await expect(engine.edit({ mode: 'inpaint', imageId: base.id, mask: dataUrl(tinyPng(32, 32)), prompt: 'x' })).rejects.toThrow(/does not match/);
  });

  it('an uploaded photo is kept as fromPhoto and upscales 4 times', async () => {
    const { engine } = setup({ models: ['sd15-lcm', 'realesrgan-x4plus'] });
    const r = await engine.upscale({ image: dataUrl(tinyPng(64, 64)) });
    expect([r.width, r.height]).toEqual([256, 256]);
    const [rec] = await r.promise;
    expect(rec).toMatchObject({ mode: 'upscale', fromPhoto: true, width: 256 });
    expect(engine.get(r.parent)).toMatchObject({ mode: 'upload', fromPhoto: true });
    expect(engine.list().items.some((x) => x.mode === 'upload')).toBe(false);
  });

  it('asks for the install first, and shows size, source and license before any download', async () => {
    const { engine } = setup({ models: [] });
    await expect(engine.generate({ prompt: 'x' })).rejects.toMatchObject({ code: 'needs_install' });
    const eng2 = createImageEngine({ home: freshHome('plan'), bus: fakeBus(), hardware: cpuHw, platformKey: 'linux-x64', fetchImpl: vi.fn() });
    const plan = await eng2.install({});
    expect(plan.needsConsent).toBe(true);
    expect(plan.id).toBe('sd15-lcm');
    expect(plan.items.map((x) => x.id)).toEqual(['runtime', 'sd15-lcm']);
    expect(plan.items[1]).toMatchObject({ license: 'CreativeML OpenRAIL-M' });
    expect(plan.bytes).toBe(plan.items[0].bytes + plan.items[1].bytes);
    const st = await eng2.status();
    expect(st).toMatchObject({ available: true, ready: false, recommended: { id: 'sd15-lcm', reason: 'cpu' } });
    expect(st.models.find((m) => m.id === 'sd15-lcm').estimate['512'].seconds).toBeGreaterThan(0);
    const none = createImageEngine({ home: freshHome('none'), hardware: cpuHw, platformKey: null });
    expect((await none.status()).available).toBe(false);
    await expect(none.install({})).rejects.toMatchObject({ code: 'unavailable' });
  });
});
