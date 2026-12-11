// The stable-diffusion.cpp command line for every mode and model family.
import { describe, it, expect } from 'vitest';
import { buildSdArgs, promptFor } from '../../src/image/args.js';
import { byId } from '../../src/image/catalog.js';

const sd15 = byId('sd15-lcm');
const sdxl = byId('sdxl-lightning');
const flux = byId('flux-schnell');
const inpaint = byId('sd15-inpaint');
const paths = { model: '/m/sd15.gguf', lora: '/m/lcm-lora-sdv1-5.safetensors', loraDir: '/m', vae: undefined };
const val = (args, flag) => args[args.indexOf(flag) + 1];

describe('buildSdArgs', () => {
  it('txt2img with SD 1.5 adds the LCM LoRA, its sampler and the size', () => {
    const a = buildSdArgs({ mode: 'txt2img', model: sd15, paths, prompt: 'a red fox', width: 512, height: 768, seed: 7, output: '/o/x.png' });
    expect(a.slice(0, 2)).toEqual(['-m', '/m/sd15.gguf']);
    expect(val(a, '--lora-model-dir')).toBe('/m');
    expect(val(a, '-p')).toBe('<lora:lcm-lora-sdv1-5:1> a red fox');
    expect(val(a, '--sampling-method')).toBe('lcm');
    expect(val(a, '--steps')).toBe('4');
    expect(val(a, '--cfg-scale')).toBe('1');
    expect([val(a, '-W'), val(a, '-H'), val(a, '-s'), val(a, '-o')]).toEqual(['512', '768', '7', '/o/x.png']);
    expect(a).not.toContain('-i');
    expect(a).not.toContain('-n'); // CFG 1 ignores the negative prompt
  });

  it('SDXL Lightning passes its VAE and the sgm_uniform scheduler', () => {
    const a = buildSdArgs({ mode: 'txt2img', model: sdxl, paths: { model: '/m/xl.safetensors', vae: '/m/vae.safetensors' }, prompt: 'p', width: 1024, height: 1024, output: 'o.png' });
    expect(val(a, '--vae')).toBe('/m/vae.safetensors');
    expect(val(a, '--scheduler')).toBe('sgm_uniform');
    expect(a).not.toContain('--lora-model-dir');
  });

  it('FLUX uses the split files (diffusion model, VAE, CLIP-L, T5-XXL)', () => {
    const a = buildSdArgs({ mode: 'txt2img', model: flux, paths: { diffusion: '/f/d.gguf', vae: '/f/ae', clip_l: '/f/clip', t5xxl: '/f/t5' }, prompt: 'p', output: 'o.png' });
    expect(val(a, '--diffusion-model')).toBe('/f/d.gguf');
    expect(val(a, '--clip_l')).toBe('/f/clip');
    expect(val(a, '--t5xxl')).toBe('/f/t5');
    expect(a).not.toContain('-m');
    expect(() => buildSdArgs({ mode: 'txt2img', model: flux, paths: { diffusion: 'd' }, prompt: 'p', output: 'o' })).toThrow(/vae/);
  });

  it('img2img and variations take the input and a strength; variations default low', () => {
    const a = buildSdArgs({ mode: 'img2img', model: sd15, paths, prompt: 'p', init: '/in.png', strength: 0.55, output: 'o' });
    expect(val(a, '-i')).toBe('/in.png');
    expect(val(a, '--strength')).toBe('0.55');
    const v = buildSdArgs({ mode: 'variations', model: sd15, paths, prompt: 'p', init: '/in.png', output: 'o' });
    expect(val(v, '--strength')).toBe('0.35');
    expect(() => buildSdArgs({ mode: 'img2img', model: sd15, paths, prompt: 'p', output: 'o' })).toThrow(/input/);
  });

  it('inpaint and outpaint need a mask; the inpainting model repaints fully by default', () => {
    const a = buildSdArgs({ mode: 'inpaint', model: inpaint, paths: { model: '/m/inp.ckpt' }, prompt: 'a vase', init: '/in.png', mask: '/mask.png', output: 'o', negative: 'blurry' });
    expect(val(a, '--mask')).toBe('/mask.png');
    expect(val(a, '--strength')).toBe('1');
    expect(val(a, '-n')).toBe('blurry');
    const o = buildSdArgs({ mode: 'outpaint', model: inpaint, paths: { model: '/m/inp.ckpt' }, prompt: 'sky', init: '/c.png', mask: '/m.png', output: 'o' });
    expect(val(o, '--mask')).toBe('/m.png');
    expect(() => buildSdArgs({ mode: 'inpaint', model: inpaint, paths: { model: 'x' }, prompt: 'p', init: '/in.png', output: 'o' })).toThrow(/mask/);
  });

  it('upscale runs -M upscale with the ESRGAN file only', () => {
    const a = buildSdArgs({ mode: 'upscale', init: '/in.png', upscaler: '/m/esrgan.pth', output: '/o.png', threads: 4 });
    expect(a).toEqual(['-M', 'upscale', '--upscale-model', '/m/esrgan.pth', '-i', '/in.png', '-o', '/o.png', '-t', '4']);
  });

  it('video uses vid_gen with Wan files, frames and fps', () => {
    const wan = { family: 'wan', defaults: { steps: 20, cfg: 6, sampler: 'euler', flowShift: 3 } };
    const a = buildSdArgs({ mode: 'video', model: wan, paths: { diffusion: '/w.gguf', vae: '/v', t5xxl: '/t5' }, prompt: 'waves', width: 832, height: 480, frames: 33, fps: 16, output: '/o.avi' });
    expect(a.slice(0, 2)).toEqual(['-M', 'vid_gen']);
    expect(val(a, '--video-frames')).toBe('33');
    expect(val(a, '--fps')).toBe('16');
    expect(val(a, '--flow-shift')).toBe('3');
  });

  it('clamps numbers and cleans the prompt', () => {
    const a = buildSdArgs({ mode: 'txt2img', model: sdxl, paths: { model: 'm' }, prompt: 'x\u0000y', steps: 9999, width: 99999, seed: -5, output: 'o' });
    expect(val(a, '--steps')).toBe('150');
    expect(val(a, '-W')).toBe('2048');
    expect(val(a, '-s')).toBe('0');
    expect(promptFor(sdxl, 'x\u0000y')).toBe('x y');
    expect(() => buildSdArgs({ mode: 'paint', model: sdxl, paths: {}, output: 'o' })).toThrow(/unknown mode/);
  });
});
