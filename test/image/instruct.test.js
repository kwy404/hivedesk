// "Change only this" edits and pictures from reference pictures with the instruction editors, the models
// the user adds by hand (licenses that forbid an automatic download), and the sd arguments per family.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { createImageEngine } from '../../src/image/engine.js';
import { byId } from '../../src/image/catalog.js';
import { buildSdArgs } from '../../src/image/args.js';
import { FAKE_SD, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall, tinyPng, dataUrl } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const gpuHw = (vram) => async () => ({ os: 'linux', arch: 'x64', gpu: { name: 'GPU', backend: 'cuda', vramBytes: vram * 1e9 }, ramBytes: 64e9, cpus: 8, cpu: { cores: 4 } });

function setup({ models = ['sd15-lcm'], vram = 24 } = {}) {
  const home = freshHome('ins');
  const bus = fakeBus();
  for (const id of models) fakeInstall(path.join(home, 'models', 'image'), byId(id));
  const log = path.join(home, 'args.log');
  const engine = createImageEngine({ home, bus, hardware: gpuHw(vram), spawnImpl: nodeSpawn(FAKE_SD, { FAKE_SD_LOG: log }), binary: '/fake/sd-cli', platformKey: 'linux-x64', killDelayMs: 200 });
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { home, bus, engine, runs };
}

const after = (args, flag) => args[args.indexOf(flag) + 1];
const all = (args, flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));

describe('instruction edits and reference pictures', () => {
  it('builds the language model encoder arguments for Qwen-Image-Edit with its model args and references', () => {
    const m = byId('qwen-image-edit');
    const paths = { diffusion: '/m/d.gguf', vae: '/m/v.st', llm: '/m/l.gguf', llm_vision: '/m/mm.gguf' };
    const args = buildSdArgs({ mode: 'instruct', model: m, paths, output: '/o.png', prompt: 'make the sky blue', refs: ['/a.png', '/b.png', '/c.png', '/d.png', '/e.png'] });
    expect(after(args, '--llm')).toBe('/m/l.gguf');
    expect(after(args, '--llm_vision')).toBe('/m/mm.gguf');
    expect(after(args, '--model-args')).toBe('qwen_image_zero_cond_t=true');
    expect(args).toContain('--offload-to-cpu');
    expect(all(args, '-r')).toEqual(['/a.png', '/b.png', '/c.png']);
    expect(() => buildSdArgs({ mode: 'instruct', model: m, paths, output: '/o.png', prompt: 'x', refs: [] })).toThrow(/reference/);
    expect(() => buildSdArgs({ mode: 'instruct', model: byId('sd15-lcm'), paths: { model: '/x', loraDir: '/l' }, output: '/o', prompt: 'x', refs: ['/a.png'] })).toThrow(/does not take/);
  });

  it('"change only this" sends the picture as the first reference to the editor and keeps its size', async () => {
    const { engine, runs } = setup({ models: ['sd15-lcm', 'qwen-image-edit'] });
    const base = (await (await engine.generate({ prompt: 'a cat on a sofa', seed: 3 })).promise)[0];
    const r = await engine.edit({ mode: 'instruct', imageId: base.id, prompt: 'agora deixa o fundo azul' });
    expect(r).toMatchObject({ model: 'qwen-image-edit', parent: base.id, width: 64, height: 64 });
    const [rec] = await r.promise;
    expect(rec).toMatchObject({ mode: 'instruct', parent: base.id, refs: [base.id], prompt: 'agora deixa o fundo azul' });
    const args = runs().at(-1);
    expect(all(args, '-r')).toEqual([engine.filePath(base.id)]);
    expect(after(args, '--diffusion-model')).toMatch(/qwen-image-edit-2511/);
  });

  it('a new picture from reference pictures keeps the person or product (multi-image reference)', async () => {
    const { engine, runs } = setup({ models: ['sd15-lcm', 'flux2-klein'], vram: 8 });
    const a = dataUrl(tinyPng(64, 64, [200, 10, 10, 255]));
    const b = dataUrl(tinyPng(64, 64, [10, 200, 10, 255]));
    const r = await engine.generate({ prompt: 'the same mug on a beach', refs: [{ image: a, generated: true }, { image: b, generated: true }], size: 768 });
    expect(r).toMatchObject({ model: 'flux2-klein', width: 768, height: 768 });
    const [rec] = await r.promise;
    expect(rec.mode).toBe('reference');
    expect(rec.refs).toHaveLength(2);
    expect(all(runs().at(-1), '-r')).toHaveLength(2);
  });

  it('without an editor says which one to install and that a plain img2img is the fallback', async () => {
    const { engine } = setup({ models: ['sd15-lcm'], vram: 8 });
    const base = (await (await engine.generate({ prompt: 'a house' })).promise)[0];
    await expect(engine.edit({ mode: 'instruct', imageId: base.id, prompt: 'red roof' })).rejects.toMatchObject({ code: 'needs_install', id: 'flux2-klein', fallback: 'img2img' });
    const cpu = setup({ models: ['sd15-lcm'], vram: 0 });
    const b2 = (await (await cpu.engine.generate({ prompt: 'a house' })).promise)[0];
    await expect(cpu.engine.edit({ mode: 'instruct', imageId: b2.id, prompt: 'red roof' })).rejects.toMatchObject({ code: 'needs_install', id: null });
  });

  it('the content policy covers instruction edits of uploaded photos', async () => {
    const { engine, runs } = setup({ models: ['sd15-lcm', 'qwen-image-edit'] });
    const r = await engine.edit({ mode: 'instruct', image: dataUrl(tinyPng()), prompt: 'make her naked' });
    expect(r).toMatchObject({ refused: true, rule: 'real_person' });
    expect(runs()).toHaveLength(0);
  });

  it('models with a non-commercial license are never downloaded, the user points at their files', async () => {
    const { engine, home } = setup({ models: ['sd15-lcm'] });
    await expect(engine.install({ id: 'flux1-dev' })).rejects.toMatchObject({ code: 'bad_request' });
    let st = await engine.status();
    expect(st.manual.find((m) => m.id === 'flux1-dev')).toMatchObject({ added: false, license: { commercial: false } });
    expect(() => engine.addManual({ id: 'flux1-dev', files: { diffusion: 'relative.gguf' } })).toThrow(/full path/);
    const dir = path.join(home, 'mine');
    fs.mkdirSync(dir);
    const files = {};
    for (const role of ['diffusion', 'vae', 'clip_l', 't5xxl']) { files[role] = path.join(dir, `${role}.bin`); fs.writeFileSync(files[role], 'x'); }
    expect(engine.addManual({ id: 'flux1-dev', files })).toEqual({ id: 'flux1-dev', added: true });
    expect(engine.select({ id: 'flux1-dev' })).toEqual({ model: 'flux1-dev' });
    st = await engine.status();
    expect(st.model).toBe('flux1-dev');
    expect(engine.removeManual({ id: 'flux1-dev' })).toEqual({ removed: true });
    expect((await engine.status()).model).toBe('sd15-lcm');
  });
});
