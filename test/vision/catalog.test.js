import { describe, it, expect } from 'vitest';
import { VISION_MODELS, chooseVisionModel, imagesThatFit, modelBytes, modelFiles, spread, IMAGE } from '../../src/vision/catalog.js';
import { buildServerArgs } from '../../src/vision/server.js';
import { buildPrompt, MODES } from '../../src/vision/prompts.js';
import { platformKey } from '../../src/brain/pool/release.js';

describe('vision catalog', () => {
  it('every model has a model file and an mmproj with size and SHA-256 from Hugging Face', () => {
    for (const m of VISION_MODELS) {
      const f = modelFiles(m);
      expect(f.model, m.id).toBeTruthy();
      expect(f.mmproj, m.id).toBeTruthy();
      for (const x of m.files) {
        expect(x.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(Number.isSafeInteger(x.bytes) && x.bytes > 1e8).toBe(true);
        expect(x.url).toBe(`https://huggingface.co/${m.repo}/resolve/main/${x.file}`);
      }
      expect(modelBytes(m)).toBe(m.files[0].bytes + m.files[1].bytes);
      expect(m.license.id).toBe('apache-2.0');
    }
  });

  it('a weak machine without a GPU gets the small model, smaller images and a slow note', () => {
    const c = chooseVisionModel({ ramBytes: 4e9, cpus: 2, gpu: null });
    expect(c.model.id).toBe('smolvlm2-2b');
    expect(c.device).toBe('cpu');
    expect(c.weak).toBe(true);
    expect(c.slow).toBe(true);
    expect(c.image).toEqual(IMAGE.weak);
  });

  it('a strong CPU without a GPU gets the 4B model, still slow', () => {
    const c = chooseVisionModel({ ramBytes: 16e9, cpus: 8 });
    expect(c.model.id).toBe('qwen3vl-4b');
    expect(c.device).toBe('cpu');
    expect(c.weak).toBe(false);
    expect(c.slow).toBe(true);
  });

  it('a mid GPU gets the 4B model on the GPU, a big GPU the 8B model', () => {
    expect(chooseVisionModel({ ramBytes: 16e9, cpus: 8, gpu: { backend: 'cuda', vramBytes: 6e9 } })).toMatchObject({ device: 'gpu', slow: false, model: { id: 'qwen3vl-4b' } });
    expect(chooseVisionModel({ ramBytes: 32e9, cpus: 8, gpu: { backend: 'cuda', vramBytes: 12e9 } })).toMatchObject({ device: 'gpu', model: { id: 'qwen3vl-8b' }, image: IMAGE.gpu });
    expect(chooseVisionModel({ ramBytes: 16e9, cpus: 8, gpu: { backend: 'metal', vramBytes: 10.5e9, unified: true } }).model.id).toBe('qwen3vl-8b');
  });

  it('a tiny GPU or one without a backend does not count', () => {
    expect(chooseVisionModel({ ramBytes: 8e9, cpus: 4, gpu: { backend: 'cuda', vramBytes: 2e9 } }).device).toBe('cpu');
    expect(chooseVisionModel({ ramBytes: 8e9, cpus: 4, gpu: { name: 'x', vramBytes: 16e9 } }).device).toBe('cpu');
  });

  it('spreads many images evenly with the first and the last kept', () => {
    const l = Array.from({ length: 30 }, (_, i) => i);
    const s = spread(l, 5);
    expect(s).toHaveLength(5);
    expect(s[0]).toBe(0);
    expect(s[4]).toBe(29);
    expect(spread([1, 2], 5)).toEqual([1, 2]);
    expect(imagesThatFit(8192, 256)).toBe(21);
    expect(imagesThatFit(1000, 512)).toBe(1);
  });

  it('uses the same llama.cpp build key as the pooled models', () => {
    expect(platformKey({ os: 'win32', arch: 'x64', gpu: { backend: 'cuda' } }, 'gpu')).toBe('win-cuda-x64');
    expect(platformKey({ os: 'linux', arch: 'x64', gpu: null }, 'cpu')).toBe('linux-x64');
  });
});

describe('llama-server arguments', () => {
  it('passes the model and projector relative to their folder, loopback host and port', () => {
    const args = buildServerArgs({ model: '/h/models/vision/m.gguf', mmproj: '/h/models/vision/mmproj-m.gguf', port: 4567, ctx: 8192, gpu: false, threads: 3, imageMaxTokens: 256 });
    expect(args).toEqual(['-m', 'm.gguf', '--mmproj', 'mmproj-m.gguf', '--host', '127.0.0.1', '--port', '4567', '-c', '8192', '-np', '1', '-ngl', '0', '--jinja', '--no-mmproj-offload', '-t', '3', '--image-max-tokens', '256']);
  });

  it('offloads every layer on a GPU and keeps the projector there', () => {
    const args = buildServerArgs({ model: '/a/m.gguf', mmproj: '/a/p.gguf', port: 1, gpu: true });
    expect(args[args.indexOf('-ngl') + 1]).toBe('99');
    expect(args).not.toContain('--no-mmproj-offload');
    expect(args).not.toContain('--image-max-tokens');
    expect(args[args.indexOf('-c') + 1]).toBe('8192');
  });
});

describe('vision prompts', () => {
  it('asks for numbered steps when helping and answers in the user language', () => {
    const p = buildPrompt({ mode: 'step_help', question: 'Como salvo como PDF?', lang: 'pt-BR' });
    expect(p.system).toMatch(/numbered steps/);
    expect(p.system).toMatch(/Brazilian Portuguese/);
    expect(p.prompt).toContain('Como salvo como PDF?');
  });

  it('adds the narration and the frame count, and has a default question per mode', () => {
    const p = buildPrompt({ mode: 'summarize_lesson', transcript: 'today we learn fractions', frames: 12 });
    expect(p.prompt).toMatch(/12 pictures/);
    expect(p.prompt).toMatch(/today we learn fractions/);
    expect(p.prompt).toMatch(/Summarize/);
    for (const m of MODES) expect(buildPrompt({ mode: m }).prompt.length).toBeGreaterThan(5);
    expect(buildPrompt({ mode: 'nope' }).mode).toBe('free');
  });
});
