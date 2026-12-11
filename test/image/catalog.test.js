// The picture catalog: every file pinned, the model by hardware, sizes and honest estimates.
import { describe, it, expect } from 'vitest';
import { ALL, MODELS, chooseImageModel, dimensions, estimateSeconds, estimateUpscale, byId, speedFactor } from '../../src/image/catalog.js';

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
    const names = ALL.flatMap((m) => m.files.map((f) => f.file));
    expect(new Set(names).size).toBe(names.length);
  });

  it('chooses by hardware: CPU and small GPUs get SD 1.5, 6 GB SDXL Lightning, 12 GB FLUX', () => {
    expect(chooseImageModel({ gpu: null, ramBytes: 8 * GB })).toMatchObject({ model: { id: 'sd15-lcm' }, reason: 'cpu' });
    expect(chooseImageModel(gpu('cuda', 4))).toMatchObject({ model: { id: 'sd15-lcm' }, reason: 'small_gpu' });
    expect(chooseImageModel(gpu('vulkan', 8))).toMatchObject({ model: { id: 'sdxl-lightning' }, reason: 'mid_gpu' });
    expect(chooseImageModel(gpu('cuda', 12))).toMatchObject({ model: { id: 'flux-schnell' }, reason: 'strong_gpu' });
    expect(chooseImageModel(gpu('metal', 21))).toMatchObject({ model: { id: 'flux-schnell' } });
    // not enough RAM for FLUX: the next model down
    expect(chooseImageModel({ ...gpu('cuda', 24), ramBytes: 12 * GB }).model.id).toBe('sdxl-lightning');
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
    expect(MODELS.every((x) => x.defaults.steps <= 8)).toBe(true);
  });
});
