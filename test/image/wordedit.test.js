// Editing a whole picture by plain words: the "edit this picture: ..." routing, the kind of change and the
// prompts built for it, the automatic masks and the check that "make it night" came out darker, and the engine's
// words mode (instruction editor when installed, else the close redraw on this machine).
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { parseEditRequest, classifyEdit, instructPrompt, fallbackPlan, autoMask, meanLuma, isDarker, isBrighter, toneShift } from '../../src/image/wordedit.js';
import { createImageEngine } from '../../src/image/engine.js';
import { byId } from '../../src/image/catalog.js';
import { decodePng } from '../../src/image/png.js';
import { checkContent } from '../../src/policy/content.js';
import { FAKE_SD, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall, tinyPng, dataUrl } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const img = (w, h, fill) => ({ width: w, height: h, data: Buffer.alloc(w * h * 4, fill) });

describe('routing of an edit request', () => {
  it('takes the instruction out of "edit this picture: ..." in several languages', () => {
    expect(parseEditRequest('edita essa imagem: deixa de noite')).toEqual({ instruction: 'deixa de noite' });
    expect(parseEditRequest('Edita esta foto, transforma em anime')).toEqual({ instruction: 'transforma em anime' });
    expect(parseEditRequest('edit this picture: make it snow')).toEqual({ instruction: 'make it snow' });
    expect(parseEditRequest('modifica esta imagen: pon nieve')).toEqual({ instruction: 'pon nieve' });
    expect(parseEditRequest('この画像を編集して：夜にして')).toEqual({ instruction: '夜にして' });
    expect(parseEditRequest('edita essa imagem:')).toBeNull();
    expect(parseEditRequest('crie uma imagem de um gato')).toBeNull();
    expect(parseEditRequest('')).toBeNull();
  });

  it('knows the kind of change and the area it touches', () => {
    const k = (t) => classifyEdit(t);
    expect(k('deixa de noite')).toMatchObject({ kind: 'night', tone: 'darker', region: null });
    expect(k('transforma em anime')).toMatchObject({ kind: 'style' });
    expect(k('transforma em anime').words).toMatch(/anime style/);
    expect(k('tira as pessoas do fundo')).toMatchObject({ kind: 'remove_people', region: 'background' });
    expect(k('muda a roupa pra terno')).toMatchObject({ kind: 'clothes', region: 'clothes' });
    expect(k('muda a roupa pra terno').words).toMatch(/business suit/);
    expect(k('poe neve')).toMatchObject({ kind: 'snow' });
    expect(k('troca o fundo por uma praia')).toMatchObject({ kind: 'background', region: 'background' });
    expect(k('troca o fundo por uma praia').words).toMatch(/beach/);
    expect(k('corrige a luz')).toMatchObject({ kind: 'light', tone: 'balanced' });
    expect(k('envelhece 20 anos')).toMatchObject({ kind: 'age' });
    expect(k('envelhece 20 anos').words).toMatch(/older by 20 years/);
    expect(k('make it night')).toMatchObject({ kind: 'night' });
    expect(k('something unusual')).toMatchObject({ kind: 'other', region: null });
  });
});

describe('prompt building', () => {
  it('the editor prompt keeps the person words, adds the English line and the keep line', () => {
    const p = instructPrompt(classifyEdit('deixa de noite'), 'deixa de noite!');
    expect(p.startsWith('deixa de noite.')).toBe(true);
    expect(p).toMatch(/night time/);
    expect(p).toMatch(/Keep everything else exactly the same/);
    expect(instructPrompt(classifyEdit('xyz'), 'xyz')).toBe('xyz. Keep everything else exactly the same: the same people and faces, pose, composition, framing and details.');
  });

  it('the fallback masks only the area on a PNG and redraws the whole picture otherwise', () => {
    const bg = fallbackPlan(classifyEdit('troca o fundo por uma praia'), { png: true, basePrompt: 'a woman smiling' });
    expect(bg).toMatchObject({ mode: 'inpaint', region: 'background' });
    expect(bg.prompt).toMatch(/beach/);
    expect(bg.prompt).toMatch(/a woman smiling/);
    expect(fallbackPlan(classifyEdit('troca o fundo por uma praia'), { png: false })).toMatchObject({ mode: 'img2img', region: null });
    const night = fallbackPlan(classifyEdit('deixa de noite'), { png: true });
    expect(night).toMatchObject({ mode: 'img2img', pre: 'darken' });
    expect(night.strength).toBeGreaterThan(0.3);
    expect(fallbackPlan(classifyEdit('transforma em anime')).strength).toBeGreaterThan(fallbackPlan(classifyEdit('corrige a luz')).strength);
    expect(fallbackPlan(classifyEdit('corrige a luz')).pre).toBe('levels');
  });

  it('aging a person is not refused (only the two hard blocks apply)', () => {
    const c = classifyEdit('envelhece 20 anos');
    expect(checkContent(instructPrompt(c, 'envelhece 20 anos'), { kind: 'image', withPhoto: true }).blocked).toBe(false);
    expect(checkContent(fallbackPlan(c).prompt, { kind: 'image', withPhoto: true }).blocked).toBe(false);
  });
});

describe('pixels: darker check, tone and masks', () => {
  it('measures brightness and tells darker from not darker', () => {
    expect(meanLuma(img(8, 8, 255))).toBeCloseTo(1, 2);
    expect(meanLuma(img(8, 8, 0))).toBe(0);
    expect(isDarker(0.7, 0.4)).toBe(true);
    expect(isDarker(0.7, 0.68)).toBe(false);
    expect(isDarker(null, 0.2)).toBe(true);
    expect(isDarker(null, 0.6)).toBe(false);
    expect(isDarker(0.5, undefined)).toBe(false);
    expect(isBrighter(0.3, 0.5)).toBe(true);
    expect(isBrighter(0.3, 0.31)).toBe(false);
  });

  it('the night grade makes a picture darker and bluer, levels stretch a flat one', () => {
    const day = img(16, 16, 180);
    const night = toneShift(day, 'darken');
    expect(isDarker(meanLuma(day), meanLuma(night))).toBe(true);
    expect(night.data[2]).toBeGreaterThan(night.data[0]);
    expect(night.data[3]).toBe(180);
    const flat = img(16, 16, 100);
    for (let i = 0; i < 64; i += 4) flat.data[i] = flat.data[i + 1] = flat.data[i + 2] = 140;
    const fixed = toneShift(flat, 'levels');
    expect(Math.max(...fixed.data.filter((_, i) => i % 4 === 0))).toBe(255);
  });

  it('the background mask covers the plain border colors and leaves the subject', () => {
    const p = img(64, 64, 220);
    for (let y = 20; y < 64; y++) for (let x = 22; x < 42; x++) { const i = (y * 64 + x) * 4; p.data[i] = 30; p.data[i + 1] = 60; p.data[i + 2] = 20; }
    const m = autoMask(p, 'background');
    expect(m.data[0]).toBe(255);
    expect(m.data[(40 * 64 + 32) * 4]).toBe(0);
    const busy = img(32, 32, 0);
    for (let i = 0; i < busy.data.length; i += 4) busy.data[i] = (i / 4) % 2 ? 255 : 0;
    const oval = autoMask(busy, 'background');
    expect(oval.data[0]).toBe(255);
    expect(oval.data[(20 * 32 + 16) * 4]).toBe(0);
    const clothes = autoMask(img(20, 20, 9), 'clothes');
    expect(clothes.data[(15 * 20 + 10) * 4]).toBe(255);
    expect(clothes.data[(2 * 20 + 10) * 4]).toBe(0);
    const sky = autoMask(img(20, 20, 30), 'sky');
    expect(sky.data[0]).toBe(255);
    expect(sky.data[(19 * 20 + 10) * 4]).toBe(0);
  });
});

describe('the engine words mode', () => {
  const gpuHw = (vram) => async () => ({ os: 'linux', arch: 'x64', gpu: { name: 'GPU', backend: 'cuda', vramBytes: vram * 1e9 }, ramBytes: 64e9, cpus: 8, cpu: { cores: 4 } });
  function setup(models, vram = 24) {
    const home = freshHome('words');
    for (const id of models) fakeInstall(path.join(home, 'models', 'image'), byId(id));
    const log = path.join(home, 'args.log');
    const engine = createImageEngine({ home, bus: fakeBus(), hardware: gpuHw(vram), spawnImpl: nodeSpawn(FAKE_SD, { FAKE_SD_LOG: log }), binary: '/fake/sd-cli', platformKey: 'linux-x64', killDelayMs: 200 });
    return { engine, runs: () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
  }

  it('uses the instruction editor when installed and says so', async () => {
    const { engine } = setup(['sd15-lcm', 'qwen-image-edit']);
    const base = (await (await engine.generate({ prompt: 'a street' })).promise)[0];
    const r = await engine.edit({ mode: 'words', imageId: base.id, prompt: 'edita essa imagem: poe neve' });
    expect(r.plan).toMatchObject({ route: 'editor', kind: 'snow', model: 'qwen-image-edit' });
    const [rec] = await r.promise;
    expect(rec).toMatchObject({ mode: 'instruct', parent: base.id, editKind: 'snow', route: 'editor' });
    expect(rec.prompt).toMatch(/^poe neve\. Add snow/);
  });

  it('without an editor makes it night with a close redraw that comes out darker', async () => {
    const { engine, runs } = setup(['sd15-lcm'], 0);
    const base = (await (await engine.generate({ prompt: 'a street by day' })).promise)[0];
    const before = meanLuma(decodePng(fs.readFileSync(engine.filePath(base.id))));
    const r = await engine.edit({ mode: 'words', imageId: base.id, prompt: 'deixa de noite' });
    expect(r.plan).toMatchObject({ route: 'close', kind: 'night', mode: 'img2img' });
    const [rec] = await r.promise;
    expect(rec).toMatchObject({ mode: 'img2img', parent: base.id, route: 'close' });
    expect(isDarker(before, meanLuma(decodePng(fs.readFileSync(engine.filePath(rec.id)))))).toBe(true);
    expect(runs().at(-1).join(' ')).toMatch(/night/);
  });

  it('without an editor changes the background with an automatic mask', async () => {
    const { engine, runs } = setup(['sd15-lcm'], 0);
    const r = await engine.edit({ mode: 'words', image: dataUrl(tinyPng(64, 64)), prompt: 'troca o fundo por uma praia' });
    expect(r.plan).toMatchObject({ route: 'close', mode: 'inpaint', region: 'background' });
    await r.promise;
    expect(runs().at(-1)).toContain('--mask');
  });

  it('keeps the hard blocks for photos', async () => {
    const { engine } = setup(['sd15-lcm'], 0);
    const r = await engine.edit({ mode: 'words', image: dataUrl(tinyPng()), prompt: 'deixa ela pelada' });
    expect(r).toMatchObject({ refused: true });
  });
});
