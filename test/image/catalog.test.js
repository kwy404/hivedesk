// The picture catalog: every file pinned, the model by hardware, sizes and honest estimates.
import { describe, it, expect } from 'vitest';
import { ALL, MODELS, EDITORS, MANUAL, chooseImageModel, chooseEditor, dimensions, estimateSeconds, estimateUpscale, byId, speedFactor } from '../../src/image/catalog.js';

const GB = 1e9;
const gpu = (backend, vram) => ({ gpu: { name: 'GPU', backend, vramBytes: vram * GB }, ramBytes: 32 * GB, cpus: 16 });

describe('image catalog', () => {
  it('pins every file with a size, a SHA-256, an https URL and a license', () => {
    for (const m of ALL) {
      expect(m.license?.id, m.id).toBeTruthy();
      for (const f of m.files) {
        expect(f.sha256, f.file).toMatch(/^[0-9a-f]{64}$/);
        expect(Number.isSafeInteger(f.bytes) && f.bytes > 0).toBe(true);
        expect(f.url).toMatch(/^https:\/\/huggingface\.co\//);
        expect(f.license).toBeTruthy();
        expect(f.file).toBe(f.file.split('/').pop());
      }
    }
    // a file shared by two models (the same VAE or text encoder) has one name and one hash
    const byName = new Map();
    for (const f of ALL.flatMap((m) => m.files)) {
      if (byName.has(f.file)) expect(byName.get(f.file), f.file).toBe(f.sha256);
      byName.set(f.file, f.sha256);
    }
    const bySha = new Map();
    for (const f of ALL.flatMap((m) => m.files)) {
      if (bySha.has(f.sha256)) expect(bySha.get(f.sha256), f.sha256).toBe(f.file);
      bySha.set(f.sha256, f.file);
    }
  });

  it('downloads automatically only what an open license allows; the rest is added by hand', () => {
    for (const m of ALL) expect(m.license.commercial, m.id).toBe(true);
    for (const m of MANUAL) {
      expect(m.license.commercial, m.id).toBe(false);
      expect(m.roles.length).toBeGreaterThan(0);
      expect(m.files).toBeUndefined();
    }
    expect(MANUAL.map((m) => m.id)).toContain('flux1-dev');
    expect(EDITORS.every((m) => m.maxRefs >= 1)).toBe(true);
  });

  it('chooses by hardware: CPU and small GPUs get SD 1.5, 6 GB Z-Image Turbo, 16 GB Qwen-Image', () => {
    expect(chooseImageModel({ gpu: null, ramBytes: 8 * GB })).toMatchObject({ model: { id: 'sd15-lcm' }, reason: 'cpu' });
    expect(chooseImageModel(gpu('cuda', 4))).toMatchObject({ model: { id: 'sd15-lcm' }, reason: 'small_gpu' });
    expect(chooseImageModel(gpu('vulkan', 8))).toMatchObject({ model: { id: 'z-image-turbo' }, reason: 'strong_gpu' });
    expect(chooseImageModel(gpu('cuda', 12))).toMatchObject({ model: { id: 'z-image-turbo' } });
    expect(chooseImageModel(gpu('cuda', 24))).toMatchObject({ model: { id: 'qwen-image' }, reason: 'top_gpu' });
    // not enough RAM for the bigger ones: the next model down
    expect(chooseImageModel({ ...gpu('cuda', 24), ramBytes: 12 * GB }).model.id).toBe('z-image-turbo');
    expect(chooseImageModel({ ...gpu('cuda', 8), ramBytes: 8 * GB }).model.id).toBe('sdxl-lightning');
  });

  it('chooses the instruction editor by GPU memory, none without a GPU', () => {
    expect(chooseEditor({ gpu: null, ramBytes: 64 * GB })).toBeNull();
    expect(chooseEditor(gpu('cuda', 4))).toBeNull();
    expect(chooseEditor(gpu('cuda', 8))).toMatchObject({ model: { id: 'flux2-klein' } });
    expect(chooseEditor(gpu('cuda', 24))).toMatchObject({ model: { id: 'qwen-image-edit' }, reason: 'top_gpu' });
  });

  it('sizes are multiples of 64 and keep the area close to the square', () => {
    expect(dimensions(512)).toEqual({ width: 512, height: 512 });
    const wide = dimensions(1024, '16:9');
    expect(wide.width % 64 + wide.height % 64).toBe(0);
    expect(wide.width).toBeGreaterThan(wide.height);
    expect(Math.abs(wide.width * wide.height - 1024 * 1024) / (1024 * 1024)).toBeLessThan(0.08);
    expect(dimensions(999, 'bad')).toEqual({ width: 512, height: 512 });
  });

  it('estimates: a CPU is much slower than a GPU, a measured speed narrows the range', () => {
    const m = byId('sd15-lcm');
    const cpu = estimateSeconds(m, { gpu: null, cpus: 8, cpu: { avx2: true } }, { width: 512, height: 512 });
    const fast = estimateSeconds(m, gpu('cuda', 8), { width: 512, height: 512 });
    expect(cpu.seconds).toBeGreaterThan(fast.seconds * 5);
    expect(cpu.low).toBeLessThan(cpu.seconds);
    expect(cpu.high).toBeGreaterThan(cpu.seconds);
    const meas = estimateSeconds(m, {}, { width: 512, height: 512, steps: 4, measured: { stepSeconds: 2, loadSeconds: 3 } });
    expect(meas).toMatchObject({ seconds: 11, measured: true });
    expect(speedFactor({ gpu: null, cpus: 2 })).toBeGreaterThan(speedFactor({ gpu: null, cpus: 16 }));
    expect(estimateUpscale(byId('realesrgan-x4plus'), gpu('cuda', 8), { width: 512, height: 512 }).seconds).toBeGreaterThan(0);
    // the models picked for everyday machines are the few step ones
    expect(MODELS.filter((x) => x.tier !== 'top').every((x) => x.defaults.steps <= 8)).toBe(true);
  });
});
