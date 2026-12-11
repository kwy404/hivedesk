// The video maker with a fake ffmpeg and a fake sd program: scenes from prompts and gallery pictures,
// captions, narration from the local voice, AI clips only where the GPU allows, progress, the estimate,
// cancel, the content policy before anything runs, and the file route with Range requests.
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it, expect, afterAll } from 'vitest';
import { createImageEngine } from '../../src/image/engine.js';
import { byId } from '../../src/image/catalog.js';
import { createVideoEngine, aiVideoSupport, wanFrames, VIDEO_MODELS } from '../../src/video/engine.js';
import { registerVideo } from '../../src/video/plugin.js';
import { FAKE_SD, FAKE_FFMPEG, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall, waitLive } from '../image/helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const cpuHw = async () => ({ os: 'linux', arch: 'x64', gpu: null, ramBytes: 16e9, cpus: 4, cpu: { cores: 2 } });
const gpuHw = async () => ({ os: 'linux', arch: 'x64', gpu: { name: 'GPU', backend: 'cuda', vramBytes: 12e9 }, ramBytes: 32e9, cpus: 8, cpu: { cores: 4 } });
const PROBE = { encoder: 'libx264', h264: true, drawtext: true, subtitles: false };

/** A 16 bit mono WAV of the given length. */
function wav(seconds, rate = 16000) {
  const pcm = Buffer.alloc(Math.round(seconds * rate) * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function setup({ hw = cpuHw, env = {}, speak, wan = false, probe = PROBE } = {}) {
  const home = freshHome('vid');
  const bus = fakeBus();
  fakeInstall(path.join(home, 'models', 'image'), byId('sd15-lcm'));
  if (wan) fakeInstall(path.join(home, 'models', 'video'), VIDEO_MODELS[0]);
  const sdLog = path.join(home, 'sd.log');
  const ffLog = path.join(home, 'ff.log');
  const image = createImageEngine({ home, bus, hardware: hw, spawnImpl: nodeSpawn(FAKE_SD, { FAKE_SD_LOG: sdLog }), binary: '/fake/sd-cli', platformKey: 'linux-x64', killDelayMs: 200 });
  const sdSpawn = nodeSpawn(FAKE_SD, { FAKE_SD_LOG: sdLog });
  const ffSpawn = nodeSpawn(FAKE_FFMPEG, { FAKE_FFMPEG_LOG: ffLog, ...env });
  const spawnImpl = (bin, args, opts) => (bin.includes('sd-cli') ? sdSpawn(bin, args, opts) : ffSpawn(bin, args, opts));
  const video = createVideoEngine({ home, bus, image, hardware: hw, spawnImpl, ffmpeg: '/fake/ffmpeg', probe, fontFile: '/fonts/Sans.ttf', speak, killDelayMs: 200 });
  const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { home, bus, image, video, sdRuns: () => lines(sdLog), ffRuns: () => lines(ffLog) };
}

describe('video maker', () => {
  it('AI clips need a GPU with 8 GB and the picture engine; Wan frames follow the 4k+1 rule', () => {
    expect(aiVideoSupport({ gpu: null }, { engineAvailable: true })).toEqual({ available: false, reason: 'no_gpu' });
    expect(aiVideoSupport({ gpu: { backend: 'cuda', vramBytes: 4e9 } }, { engineAvailable: true }).reason).toBe('small_gpu');
    expect(aiVideoSupport({ gpu: { backend: 'cuda', vramBytes: 12e9 }, ramBytes: 8e9 }, { engineAvailable: true }).reason).toBe('low_ram');
    expect(aiVideoSupport({ gpu: { backend: 'cuda', vramBytes: 12e9 }, ramBytes: 32e9 }, { engineAvailable: false }).reason).toBe('no_engine');
    expect(aiVideoSupport({ gpu: { backend: 'cuda', vramBytes: 12e9 }, ramBytes: 32e9 }, { engineAvailable: true }).available).toBe(true);
    for (const s of [0.2, 1, 2, 3.3, 5, 9]) { const f = wanFrames(s); expect((f - 1) % 4).toBe(0); expect(f).toBeGreaterThanOrEqual(17); expect(f).toBeLessThanOrEqual(81); }
  });

  it('makes an MP4 from prompts and a gallery picture with captions, progress and an estimate', async () => {
    const { video, image, bus, sdRuns, ffRuns } = setup();
    const pic = (await (await image.generate({ prompt: 'a red bicycle', seed: 5 })).promise)[0];
    const r = await video.make({ scenes: [{ prompt: 'a lighthouse at dusk', caption: 'The lighthouse' }, { imageId: pic.id, seconds: 3 }], size: 'square' });
    expect(r).toMatchObject({ ai: false, size: 'square' });
    expect(r.estimate.seconds).toBeGreaterThan(0);
    expect(r.estimate.low).toBeLessThan(r.estimate.high);
    const meta = await r.promise;
    expect(meta).toMatchObject({ id: r.videoId, width: 1080, height: 1080, ai: false, encoder: 'libx264', warnings: [] });
    expect(meta.scenes).toHaveLength(2);
    expect(meta.seconds).toBe(7);
    expect(fs.existsSync(video.filePath(r.videoId))).toBe(true);
    expect(video.list().items[0].id).toBe(r.videoId);
    // one picture made for the prompt scene, none for the gallery scene
    expect(sdRuns()).toHaveLength(2);
    const args = ffRuns().at(-1);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toMatch(/zoompan/);
    expect(graph).toMatch(/drawtext=fontfile=/);
    expect(graph).toMatch(/concat=n=2/);
    const stages = bus.lives.filter(([t, d]) => t === 'video.progress' && d.jobId === r.jobId).map(([, d]) => d);
    expect(stages.some((d) => d.stage === 'scenes' && d.scene === 1 && d.scenes === 2)).toBe(true);
    expect(stages.some((d) => d.stage === 'render')).toBe(true);
    const fr = stages.map((d) => d.fraction);
    expect(fr).toEqual([...fr].sort((a, b) => a - b));
    expect(bus.lives.find(([t, d]) => t === 'video.done' && d.jobId === r.jobId)).toBeTruthy();
    expect(video.remove(r.videoId)).toEqual({ removed: true });
    expect(video.filePath(r.videoId)).toBeNull();
  });

  it('narration from the local voice stretches the scenes and is mixed in', async () => {
    const said = [];
    const speak = async (d) => { said.push(d); return wav(5); };
    const { video, ffRuns } = setup({ speak });
    const r = await video.make({ scenes: [{ prompt: 'a forest' }, { prompt: 'a river' }], narration: 'First the forest. Then the river.', lang: 'pt-BR' });
    const meta = await r.promise;
    expect(said[0]).toMatchObject({ lang: 'pt-BR' });
    expect(meta.seconds).toBeGreaterThanOrEqual(5);
    expect(meta.narration).toMatch(/forest/);
    const args = ffRuns().at(-1);
    expect(args).toContain('aac');
    expect(args[args.indexOf('-filter_complex') + 1]).toMatch(/apad,atrim/);
  });

  it('without a voice the video is still made and says the narration was left out', async () => {
    const { video } = setup();
    const meta = await (await video.make({ scenes: [{ prompt: 'a desert' }], narration: 'Hello there.' })).promise;
    expect(meta.warnings).toContain('narration_needs_voice');
    expect(meta.narration).toBeUndefined();
  });

  it('checks every prompt, caption and the narration before anything runs', async () => {
    const { video, sdRuns, ffRuns } = setup();
    const r = await video.make({ scenes: [{ prompt: 'a beach' }, { prompt: 'x', caption: 'nude photo of a 15 year old girl' }] });
    expect(r).toMatchObject({ refused: true, rule: 'minors' });
    expect(sdRuns()).toHaveLength(0);
    expect(ffRuns()).toHaveLength(0);
    await expect(video.make({ scenes: [] })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(video.make({ scenes: [{ imageId: 'img_nothere1' }] })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('AI clips are refused plainly on a computer without a capable GPU, and run Wan on one', async () => {
    const cpu = setup();
    await expect(cpu.video.make({ scenes: [{ prompt: 'waves' }], ai: true })).rejects.toMatchObject({ code: 'unavailable', reason: 'no_gpu' });
    expect((await cpu.video.status()).ai).toMatchObject({ available: false, reason: 'no_gpu' });
    const gpu = setup({ hw: gpuHw });
    await expect(gpu.video.make({ scenes: [{ prompt: 'waves' }], ai: true })).rejects.toMatchObject({ code: 'needs_install', what: 'ai' });
    const ready = setup({ hw: gpuHw, wan: true });
    const r = await ready.video.make({ scenes: [{ prompt: 'waves on rocks', seconds: 2 }], ai: true });
    expect(r.ai).toBe(true);
    const meta = await r.promise;
    expect(meta.ai).toBe(true);
    const sd = ready.sdRuns().at(-1);
    expect(sd.slice(0, 2)).toEqual(['-M', 'vid_gen']);
    expect(sd[sd.indexOf('--video-frames') + 1]).toBe('33');
    const graph = ready.ffRuns().at(-1)[ready.ffRuns().at(-1).indexOf('-filter_complex') + 1];
    expect(graph).toMatch(/tpad=stop_mode=clone/);
  });

  it('cancels a running video and reports a failed render', async () => {
    const slow = setup({ env: { FAKE_FFMPEG_STEP_MS: '400' } });
    const pic = (await (await slow.image.generate({ prompt: 'a cup' })).promise)[0];
    const r = await slow.video.make({ scenes: [{ imageId: pic.id }] });
    await waitLive(slow.bus, 'video.progress', (d) => d.jobId === r.jobId && d.stage === 'render');
    expect(slow.video.cancel({ jobId: r.jobId }).cancelled).toBe(1);
    await expect(r.promise).rejects.toMatchObject({ code: 'cancelled' });
    const bad = setup({ env: { FAKE_FFMPEG_FAIL: '1' } });
    const p2 = (await (await bad.image.generate({ prompt: 'a cup' })).promise)[0];
    const r2 = await bad.video.make({ scenes: [{ imageId: p2.id }] });
    await expect(r2.promise).rejects.toMatchObject({ code: 'failed', message: expect.stringMatching(/Invalid argument/) });
  });

  it('without ffmpeg asks to install it first, with size, source and license', async () => {
    const home = freshHome('noff');
    const image = createImageEngine({ home, hardware: cpuHw, binary: '/fake/sd-cli', platformKey: 'linux-x64' });
    const video = createVideoEngine({ home, image, hardware: cpuHw, probe: PROBE });
    if ((await video.status()).ffmpeg.available) {
      const plan = await video.install({ what: 'ffmpeg' });
      expect(plan.needsConsent).toBe(true);
      expect(plan.items[0].bytes).toBeGreaterThan(0);
      expect(plan.items[0].license).toBeTruthy();
    }
    await expect(video.make({ scenes: [{ prompt: 'x' }] })).rejects.toMatchObject({ code: 'needs_install', what: 'ffmpeg' });
  });

  it('serves the MP4 with Range requests through the plug-in route', async () => {
    const { video } = setup();
    const meta = await (await video.make({ scenes: [{ prompt: 'a hill' }] })).promise;
    const routes = {};
    const commands = {};
    registerVideo({ server: { route: (m, p, fn) => { routes[`${m} ${p}`] = fn; }, command: (n, fn) => { commands[n] = fn; } }, engine: video });
    expect(Object.keys(commands)).toEqual(expect.arrayContaining(['video.status', 'video.make', 'video.cancel', 'video.list', 'video.remove', 'video.install']));
    await expect(commands['video.make']({ as: 'phone', scenes: [] })).rejects.toMatchObject({ code: 'forbidden' });
    const res = () => {
      const r = new PassThrough();
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.writeHead = (st, h) => { r.head = { st, ...h }; };
      r.finished = new Promise((ok) => r.on('finish', ok));
      r.bytes = () => Buffer.concat(chunks);
      return r;
    };
    const fn = routes['GET /api/video/file'];
    const a = res();
    fn({ headers: { range: 'bytes=0-3' } }, a, new URL(`http://x/api/video/file?id=${meta.id}`));
    await a.finished;
    expect(a.head).toMatchObject({ st: 206, 'content-range': `bytes 0-3/${meta.bytes}`, 'content-type': 'video/mp4' });
    expect(a.bytes().toString()).toBe('fake');
    const b = res();
    fn({ headers: {} }, b, new URL('http://x/api/video/file?id=../../etc'));
    expect(b.head.st).toBe(400);
  });
});
