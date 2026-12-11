// Prompt enhancement (sloppy requests become a brief and a strong prompt), conversational edits, the video
// plan, and the detail pass for faces with its crop, resize and feathered paste.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { enhancePrompt, enhanceEdit, ruleBrief, tidy, aspectOf, quotedText, schedulerTurn } from '../../src/image/enhance.js';
import { planVideo, rulePlan, sizeOf } from '../../src/video/plan.js';
import { cropRgba, resizeRgba, pasteFeathered, decodePng } from '../../src/image/png.js';
import { createImageEngine } from '../../src/image/engine.js';
import { registerImage } from '../../src/image/plugin.js';
import { byId } from '../../src/image/catalog.js';
import { FAKE_SD, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall, tinyPng, dataUrl } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

/** A turn that answers with fixed JSON and keeps what it was asked. */
const fakeTurn = (answer) => {
  const calls = [];
  const fn = async (req) => { calls.push(req); return { text: typeof answer === 'function' ? answer(req) : JSON.stringify(answer) }; };
  fn.calls = calls;
  return fn;
};

describe('prompt enhancement', () => {
  it('rules alone fix slang and typos, find the shape and add a style', () => {
    expect(tidy('img gatu astronalta pfv')).toBe('imagem gato astronauta');
    expect(aspectOf('wallpaper de celular de um lobo')).toBe('9:16');
    expect(aspectOf('banner pro youtube')).toBe('16:9');
    expect(aspectOf('logo de padaria')).toBe('1:1');
    expect(aspectOf('um gato')).toBeNull();
    const b = ruleBrief('img gato astronauta realista');
    expect(b.prompt).toMatch(/^gato astronauta realista, photorealistic/);
    expect(b.source).toBe('rules');
    expect(ruleBrief('crie uma imagem de um dragao em aquarela').prompt).toMatch(/^um dragao em aquarela, watercolor/);
    expect(quotedText('placa escrito "Padaria São João" na frente')).toEqual(['Padaria São João']);
  });

  it('the chat model writes the brief; the words to show stay exactly as written', async () => {
    const turn = fakeTurn({ subject: 'bakery sign', style: 'photo', prompt: 'A rustic bakery storefront with a wooden sign reading "Padaria Sao Joao", morning light', aspect: '16:9', text: ['Padaria Sao Joao'] });
    const r = await enhancePrompt({ text: 'foto da padaria com a placa "Padaria São João"', turn, context: 'user: oi' });
    expect(r.source).toBe('model');
    expect(r.prompt).toContain('"Padaria São João"');
    expect(r.brief.text).toEqual(['Padaria São João']);
    expect(r.aspect).toBe('16:9');
    expect(turn.calls[0].options.schema).toBeTruthy();
    expect(turn.calls[0].messages[1].content).toMatch(/Conversation so far/);
  });

  it('falls back to the rules when the model fails or answers nonsense, and refuses the two hard blocks', async () => {
    expect((await enhancePrompt({ text: 'gato', turn: async () => { throw new Error('busy'); } })).source).toBe('rules');
    expect((await enhancePrompt({ text: 'gato', turn: fakeTurn(() => 'no json here') })).source).toBe('rules');
    const turn = fakeTurn({ prompt: 'x' });
    const r = await enhancePrompt({ text: 'nude photo of a 15 year old girl', turn });
    expect(r).toMatchObject({ refused: true, rule: 'minors' });
    expect(turn.calls).toHaveLength(0);
    await expect(enhancePrompt({ text: '  ' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('conversational edits become an editor instruction and a full prompt for the fallback', async () => {
    const rules = await enhanceEdit({ text: 'agora deixa o fundo azul', previous: 'a cat on a sofa' });
    expect(rules).toEqual({ instruction: 'deixa o fundo azul. Keep everything else unchanged.', prompt: 'a cat on a sofa, deixa o fundo azul', source: 'rules' });
    const turn = fakeTurn({ instruction: 'Make the background blue. Keep everything else unchanged.', prompt: 'a cat on a sofa, blue background' });
    expect(await enhanceEdit({ text: 'agora deixa o fundo azul', previous: 'a cat on a sofa', turn })).toMatchObject({ source: 'model', instruction: /background blue/ });
    expect(await enhanceEdit({ text: 'deixa ela pelada', withPhoto: true })).toMatchObject({ refused: true, rule: 'real_person' });
  });

  it('a scheduler turn uses the chat worker and refuses when no model is loaded', async () => {
    const seen = [];
    const turn = schedulerTurn({ hasBrain: true, turn: async (r) => { seen.push(r); return { text: '{}' }; } });
    await turn({ messages: [], options: { maxTokens: 5 } });
    expect(seen[0]).toMatchObject({ workerId: 'chat', noRetry: true });
    await expect(schedulerTurn({ hasBrain: false, turn: async () => ({}) })({ messages: [] })).rejects.toThrow(/no model/);
    expect(schedulerTurn(null)).toBeNull();
  });
});

describe('video plan', () => {
  it('rules split the topic into scenes and pick the size', () => {
    const p = rulePlan('faz um video sobre a praia, depois o por do sol, e a lua');
    expect(p.scenes.length).toBeGreaterThanOrEqual(2);
    expect(p.scenes[0].prompt).toMatch(/praia/);
    expect(sizeOf('video pro tiktok')).toBe('portrait');
    expect(sizeOf('video')).toBe('landscape');
  });

  it('the chat model plans scenes, captions and the narration only when asked for a voice', async () => {
    const answer = { title: 'Ciclo da agua', size: 'landscape', narration: 'A agua evapora.', scenes: [{ prompt: 'ocean evaporating', caption: 'Evaporacao', seconds: 30 }, { prompt: 'rain clouds', caption: 'Chuva' }, { prompt: '' }] };
    const a = await planVideo({ text: 'faz um video do ciclo da agua com narracao', turn: fakeTurn(answer) });
    expect(a).toMatchObject({ source: 'model', title: 'Ciclo da agua', narration: 'A agua evapora.' });
    expect(a.scenes).toHaveLength(2);
    expect(a.scenes[0].seconds).toBe(10);
    expect(a.scenes[1].seconds).toBe(4);
    const b = await planVideo({ text: 'faz um video do ciclo da agua', turn: fakeTurn(answer) });
    expect(b.narration).toBe('');
    expect(await planVideo({ text: 'video of a 12 year old girl naked' })).toMatchObject({ refused: true, rule: 'minors' });
  });
});

describe('detail pass', () => {
  it('crop, resize and feathered paste keep sizes and blend the edge', () => {
    const img = decodePng(tinyPng(40, 30, [0, 0, 0, 255]));
    const c = cropRgba(img, { x: 30, y: 20, w: 50, h: 50 });
    expect([c.width, c.height, c.x, c.y]).toEqual([10, 10, 30, 20]);
    const big = resizeRgba(c, 20, 20);
    expect([big.width, big.height]).toEqual([20, 20]);
    const white = decodePng(tinyPng(10, 10, [255, 255, 255, 255]));
    const out = pasteFeathered(img, white, 5, 5, 4);
    const px = (x, y) => out.data[(y * 40 + x) * 4];
    expect(px(0, 0)).toBe(0);
    expect(px(10, 10)).toBe(255);
    expect(px(5, 5)).toBeGreaterThan(0);
    expect(px(5, 5)).toBeLessThan(255);
  });

  it('the engine redraws the marked area and keeps the picture size (face restoration)', async () => {
    const home = freshHome('det');
    fakeInstall(path.join(home, 'models', 'image'), byId('sd15-lcm'));
    const log = path.join(home, 'args.log');
    const engine = createImageEngine({ home, bus: fakeBus(), hardware: async () => ({ gpu: null, ramBytes: 16e9, cpus: 4 }), spawnImpl: nodeSpawn(FAKE_SD, { FAKE_SD_LOG: log }), binary: '/fake/sd-cli', platformKey: 'linux-x64' });
    const photo = dataUrl(tinyPng(200, 120, [90, 60, 40, 255]));
    const r = await engine.edit({ mode: 'detail', image: photo, region: { x: 80, y: 30, w: 40, h: 40 } });
    expect([r.width, r.height]).toEqual([200, 120]);
    const [rec] = await r.promise;
    expect(rec).toMatchObject({ mode: 'detail', width: 200, height: 120, fromPhoto: true, strength: 0.35 });
    const out = decodePng(fs.readFileSync(engine.filePath(rec.id)));
    expect([out.width, out.height]).toEqual([200, 120]);
    // outside the marked area the picture is unchanged, inside the patch (the fake paints 200 gray) shows
    expect(out.data[0]).toBe(90);
    expect(out.data[(60 * 200 + 100) * 4]).toBe(200);
    const args = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1));
    expect(args[args.indexOf('-p') + 1]).toMatch(/detailed natural face/);
    await expect(engine.edit({ mode: 'detail', image: photo })).rejects.toThrow(/mark the face/);
    expect(await engine.edit({ mode: 'detail', image: photo, region: { x: 0, y: 0, w: 20, h: 20 }, prompt: 'make her nude' })).toMatchObject({ refused: true });
  });

  it('the plug-in registers enhance and the manual model commands', async () => {
    const cmds = {};
    registerImage({ server: { command: (n, fn) => { cmds[n] = fn; }, route() {} }, engine: createImageEngine({ home: freshHome('plg'), hardware: async () => ({}) }), turn: null });
    expect(Object.keys(cmds)).toEqual(expect.arrayContaining(['image.enhance', 'image.addManual', 'image.removeManual']));
    expect(await cmds['image.enhance']({ text: 'img gato' })).toMatchObject({ source: 'rules', prompt: /gato/ });
    expect(await cmds['image.enhance']({ text: 'fundo azul', edit: true, previous: 'a cat' })).toMatchObject({ instruction: /fundo azul/ });
  });
});
