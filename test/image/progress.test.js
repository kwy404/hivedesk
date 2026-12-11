// Progress from the console output of stable-diffusion.cpp.
import { describe, it, expect } from 'vitest';
import { createProgressParser } from '../../src/image/progress.js';

describe('createProgressParser', () => {
  it('follows loading, sampling and decoding, across chunks split anywhere', () => {
    const seen = [];
    const p = createProgressParser({ onProgress: (x) => seen.push(x) });
    const text = "[I] loading model from 'a.gguf'\n  |=====>    | 2/4 - 800.00MB/s\r  |==========| 4/4 - 900.00MB/s\n"
      + '[I] sampling using euler method\n  |==>   | 1/4 - 1.50s/it\r  |=====>| 2/4 - 1.40s/it\r  |======| 4/4 - 2.00it/s\n[I] decoding 1 latents\n';
    for (let i = 0; i < text.length; i += 7) p.push(text.slice(i, i + 7));
    p.end();
    expect(seen[0]).toMatchObject({ phase: 'loading', step: 2, steps: 4 });
    const sampling = seen.filter((x) => x.phase === 'sampling');
    expect(sampling.map((x) => x.step)).toEqual([1, 2, 4]);
    expect(sampling[0].secondsPerStep).toBe(1.5);
    expect(sampling[2].secondsPerStep).toBe(0.5);
    // the overall fraction never goes back and stays under 1 until the file is saved
    const f = seen.map((x) => x.fraction);
    expect([...f].sort((a, b) => a - b)).toEqual(f);
    expect(Math.max(...f)).toBeLessThan(1);
    expect(p.phase).toBe('decoding');
  });

  it('upscale tiles fill the whole bar', () => {
    const seen = [];
    const p = createProgressParser({ kind: 'upscale', onProgress: (x) => seen.push(x) });
    p.push('[I] upscaling from (512 x 512) to (2048 x 2048)\n  |=====| 8/16 - 0.20s/it\r  |=====| 16/16 - 0.20s/it\n');
    expect(seen.at(-1)).toMatchObject({ phase: 'upscaling', step: 16, steps: 16 });
    expect(seen.at(-1).fraction).toBeGreaterThan(0.9);
  });

  it('remembers the last error line and ignores lines that are not bars', () => {
    const seen = [];
    const p = createProgressParser({ onProgress: (x) => seen.push(x) });
    p.push('[I] 3/4 images saved\n[E] cudaMalloc failed: out of memory --- ggml-cuda.cu:120\n');
    expect(seen).toEqual([]);
    expect(p.lastError).toBe('cudaMalloc failed: out of memory');
    expect(p.tail()).toMatch(/out of memory/);
  });
});
