// The video editor engine with a fake ffmpeg (an in-process stand-in for spawn): the media bin, projects,
// exports with progress and an estimate, cancel, silence removal, captions from a fake recognizer, voiceover,
// auto reframe, the post texts, and the refusals (no ffmpeg, bad files, paths).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createStudioEngine } from '../../../src/video/studio/engine.js';
import { registerStudio } from '../../../src/video/studio/plugin.js';
import { warmCube } from '../../../src/video/studio/cube.js';

const REPORT = {
  png: "Input #0, png_pipe, from 'x.png':\n  Duration: N/A, bitrate: N/A\n  Stream #0:0: Video: png, rgb24(pc), 640x360, 25 tbr, 25 tbn",
  wav: "Input #0, wav, from 'x.wav':\n  Duration: 00:00:05.00, bitrate: 1536 kb/s\n  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 48000 Hz, 2 channels, s16, 1536 kb/s",
  mp4: "Input #0, mov,mp4, from 'x.mp4':\n  Duration: 00:00:04.00, start: 0.000000, bitrate: 900 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 800 kb/s, 30 fps, 30 tbr, 15360 tbn (default)\n  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s (default)"
};

function fakeSpawn(log, { slow = 0, fail = false } = {}) {
  return (bin, args) => {
    log.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.exitCode = null;
    child.kill = () => { child.killed = true; setTimeout(() => { child.exitCode = 1; child.emit('close', 1); }, 5); };
    const finish = (code = 0) => { if (child.killed) return; child.exitCode = code; child.emit('close', code); };
    setTimeout(async () => {
      if (fail) { child.stderr.emit('data', Buffer.from('Error initializing complex filters.\nInvalid argument\n')); return finish(1); }
      const out = args[args.length - 1];
      const iIdx = args.lastIndexOf('-i');
      if (args.length === 4 && args[2] === '-i') {
        const ext = /\.(\w+)$/.exec(args[3])?.[1];
        child.stderr.emit('data', Buffer.from(REPORT[ext === 'jpg' ? 'png' : ext] || 'garbage'));
        return finish(1);
      }
      const af = args[args.indexOf('-af') + 1] || '';
      if (af.startsWith('silencedetect')) {
        child.stderr.emit('data', Buffer.from('[silencedetect @ 0x1] silence_start: 1.5\n[silencedetect @ 0x1] silence_end: 3.5 | silence_duration: 2\n'));
        return finish(0);
      }
      if (out === 'pipe:1') {
        const vf = args[args.indexOf('-vf') + 1] || '';
        if (vf.includes('format=gray')) {
          const [w, h] = /scale=(\d+):(\d+)/.exec(vf).slice(1).map(Number);
          const n = Number(args[args.indexOf('-frames:v') + 1] || 1);
          const b = Buffer.alloc(w * h * n);
          for (let f = 0; f < n; f++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[f * w * h + y * w + x] = x > w * 0.75 && (x + y) % 2 ? 255 : 0;
          child.stdout.emit('data', b);
        } else if (args.includes('wav')) {
          const pcm = Buffer.alloc(3200);
          const hd = Buffer.alloc(44);
          hd.write('RIFF', 0); hd.writeUInt32LE(36 + pcm.length, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(1, 22);
          hd.writeUInt32LE(16000, 24); hd.writeUInt32LE(32000, 28); hd.writeUInt16LE(2, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(pcm.length, 40);
          child.stdout.emit('data', Buffer.concat([hd, pcm]));
        } else child.stdout.emit('data', Buffer.alloc(800));
        return finish(0);
      }
      const total = Number(args[args.indexOf('-t') + 1]) || 1;
      if (args.includes('-progress')) {
        for (let i = 1; i <= 4; i++) {
          if (slow) await new Promise((r) => setTimeout(r, slow));
          if (child.killed) return;
          child.stdout.emit('data', Buffer.from(`out_time_us=${Math.round((total * i * 1e6) / 4)}\nprogress=${i === 4 ? 'end' : 'continue'}\n`));
        }
      }
      void iIdx;
      fs.writeFileSync(out, out.endsWith('.jpg') ? Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) : Buffer.from('fake media file'));
      finish(0);
    }, 1);
    return child;
  };
}

const CAPS = { h264: 'libx264', vp9: 'libvpx-vp9', opus: 'libopus', drawtext: true, lut3d: true, colortemperature: true, silencedetect: true };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const until = async (fn, ms = 3000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); } };

let home, log, frames, engine, cmds;
function make(extra = {}) {
  frames = [];
  engine = createStudioEngine({ home, ffmpeg: '/fake/ffmpeg', caps: CAPS, spawnImpl: fakeSpawn(log, extra.fake), fontFile: '/f/font.ttf', bus: { live: (t, d) => frames.push([t, d]) }, cpus: 4, ...extra });
  cmds = new Map();
  registerStudio({ server: { command: (n, fn) => cmds.set(n, fn), route() {} }, engine });
  return engine;
}
const call = (n, d = {}) => cmds.get(n)(d);

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-studio-')); log = []; });
afterEach(() => { engine?.close(); fs.rmSync(home, { recursive: true, force: true }); });

async function bin() {
  const img = await call('studio.media.add', { name: 'a.png', bytes: PNG.toString('base64') });
  const vid = await call('studio.media.add', { name: 'clip.mp4', bytes: Buffer.from('x').toString('base64') });
  const wav = await call('studio.media.add', { generate: { kind: 'tone', seconds: 5, gaps: [{ s: 1.5, e: 3.5 }] } });
  return { img, vid, wav };
}

describe('studio engine', () => {
  it('asks for ffmpeg when it is missing and refuses remote callers', async () => {
    make({ ffmpeg: undefined, home });
    const r = await call('studio.media.add', { name: 'a.png', bytes: PNG.toString('base64') });
    expect(r).toMatchObject({ needsInstall: true, what: 'ffmpeg' });
    await expect(call('studio.status', { as: 'peer' })).rejects.toThrow(/person at this computer/);
    const st = await call('studio.status');
    expect(st.ffmpeg.installed).toBe(false);
    expect(st.presets.find((p) => p.id === 'tiktok').aspect).toBe('9:16');
  });

  it('adds pictures, videos, tones and LUTs to the bin and prepares them', async () => {
    make();
    const { img, vid, wav } = await bin();
    expect(img).toMatchObject({ kind: 'image', width: 640, height: 360, url: `/api/studio/media?id=${img.id}` });
    expect(vid).toMatchObject({ kind: 'video', duration: 4, hasAudio: true, width: 1920 });
    expect(wav).toMatchObject({ kind: 'audio', duration: 5, source: 'generated' });
    expect(log.find((a) => a.includes('lavfi'))?.join(' ')).toContain("aevalsrc=exprs='if(between(t,1.5,3.5),0,0.5*sin(2*PI*440*t))':s=48000:d=5");
    const lut = await call('studio.media.add', { name: 'warm.cube', bytes: Buffer.from(warmCube(2)).toString('base64') });
    expect(lut).toMatchObject({ kind: 'lut', lutSize: 2 });
    await expect(call('studio.media.add', { name: 'bad.cube', bytes: Buffer.from('LUT_3D_SIZE 2\n').toString('base64') })).rejects.toThrow(/cannot be used/);
    await expect(call('studio.media.add', { name: 'x.exe', bytes: 'AAAA' })).rejects.toThrow(/cannot go in the editor/);
    await expect(call('studio.media.add', { name: 'x.mp3', bytes: Buffer.from('zz').toString('base64') })).rejects.toThrow(/no picture and no sound/);
    // the proxy, thumbnail and waveform come in the background
    const ready = await until(() => engine.mediaMeta(vid.id).ready && engine.mediaMeta(vid.id));
    expect(ready.proxyUrl).toContain('v=proxy');
    expect(ready.thumbUrl).toContain('v=thumb');
    expect(ready.peaks.length).toBeGreaterThan(0);
    expect(log.some((a) => a.includes('scale=-2:360,format=yuv420p'))).toBe(true);
    expect((await call('studio.media.list')).items).toHaveLength(4);
    await call('studio.media.remove', { id: img.id });
    expect(fs.readdirSync(path.join(home, 'studio', 'media')).some((f) => f.startsWith(img.id))).toBe(false);
  });

  it('saves, lists, opens and removes projects', async () => {
    make();
    const { project } = await call('studio.project.new', { preset: 'tiktok', name: 'Meu video' });
    expect([project.width, project.height, project.preset]).toEqual([1080, 1920, 'tiktok']);
    const s = await call('studio.project.save', { project });
    expect((await call('studio.project.list')).projects[0]).toMatchObject({ id: s.id, name: 'Meu video', clips: 0 });
    expect((await call('studio.project.open', { id: s.id })).project.id).toBe(project.id);
    await expect(call('studio.project.open', { id: '../../etc' })).rejects.toThrow(/bad project id/);
    await call('studio.project.remove', { id: s.id });
    expect((await call('studio.project.list')).projects).toEqual([]);
  });

  it('exports with progress, an estimate that learns, warnings and the file record', async () => {
    make();
    const { img, wav } = await bin();
    let { project } = await call('studio.project.new', { preset: 'youtube' });
    const T = Object.fromEntries(project.tracks.map((t) => [t.kind, t.id]));
    project.clips.push({ kind: 'image', track: T.video, media: img.id, start: 0, out: 3 }, { kind: 'text', track: T.text, start: 0, out: 2, text: { value: 'Oi' } }, { kind: 'audio', track: T.audio, media: wav.id, start: 0, in: 0, out: 3 });
    const e = await call('studio.export', { project, preset: 'instagram_reels', format: 'mp4' });
    expect(e).toMatchObject({ width: 1080, height: 1920, seconds: 3, format: 'mp4' });
    expect(e.warnings.map((w) => w.code)).toEqual(['reframe']);
    expect(e.estimate.seconds).toBeGreaterThan(0);
    expect(e.estimate.learned).toBe(false);
    const done = await until(() => frames.find(([t, d]) => t === 'studio.done' && d.jobId === e.jobId)?.[1].result);
    expect(done).toMatchObject({ preset: 'instagram_reels', width: 1080, height: 1920, seconds: 3, mime: 'video/mp4' });
    expect(frames.some(([t, d]) => t === 'studio.progress' && d.jobId === e.jobId && d.fraction > 0.2 && d.eta !== undefined)).toBe(true);
    expect(engine.exportFile(done.id).file.endsWith('.mp4')).toBe(true);
    const args = log.find((a) => a.includes('-filter_complex') && a.at(-1).endsWith('out.mp4'));
    expect(args.join(' ')).toContain('drawtext=fontfile=');
    // the text file the title is drawn from was written before ffmpeg ran (and removed after)
    expect(args.join(' ')).toMatch(/textfile='[^']+clp_[a-z0-9]+_0\.txt'/);
    const e2 = await call('studio.export', { project, preset: 'youtube' });
    expect(e2.estimate.learned).toBe(true);
    await until(() => frames.find(([t, d]) => t === 'studio.done' && d.jobId === e2.jobId));
    expect((await call('studio.exports')).items).toHaveLength(2);
    await expect(call('studio.export', { project, preset: 'nope' })).rejects.toThrow(/unknown preset/);
    project.clips = [];
    await expect(call('studio.export', { project })).rejects.toThrow(/empty/);
  });

  it('cancels a running export', async () => {
    make({ fake: { slow: 200 } });
    const { img } = await bin();
    const { project } = await call('studio.project.new', {});
    project.clips.push({ kind: 'image', track: project.tracks[1].id, media: img.id, start: 0, out: 3 });
    const e = await call('studio.export', { project });
    await until(() => engine.running?.id === e.jobId && engine.running.child);
    await call('studio.cancel', { jobId: e.jobId });
    const err = await until(() => frames.find(([t, d]) => t === 'studio.error' && d.jobId === e.jobId)?.[1]);
    expect(err.code).toBe('cancelled');
  });

  it('removes silences from a sound clip and from a tone clip', async () => {
    make();
    const { wav } = await bin();
    const { project } = await call('studio.project.new', {});
    const aud = project.tracks.find((t) => t.kind === 'audio').id;
    project.clips.push({ id: 'clp_snd001', kind: 'audio', track: aud, media: wav.id, start: 0, in: 0, out: 5 }, { id: 'clp_after1', kind: 'audio', track: aud, media: wav.id, start: 5, in: 0, out: 1 });
    const r = await call('studio.silences', { project, clipId: 'clp_snd001', pad: 0.1, min: 0.5 });
    expect(r.removed).toBe(1.8);
    expect(r.cuts).toBe(1);
    expect(r.project.clips.filter((c) => c.media === wav.id && c.id !== 'clp_after1').map((c) => [c.start, c.in, c.out])).toEqual([[0, 0, 1.6], [1.6, 3.4, 5]]);
    expect(r.project.clips.find((c) => c.id === 'clp_after1').start).toBe(3.2);
    project.clips.push({ id: 'clp_tone01', kind: 'tone', track: aud, start: 10, out: 4, gaps: [{ s: 1, e: 3 }] });
    const t = await call('studio.silences', { project, clipId: 'clp_tone01', pad: 0, min: 0.5 });
    expect(t.removed).toBe(2);
  });

  it('writes captions from the local speech recognition', async () => {
    const heard = [];
    make({ voice: { transcribe: async (wav, lang) => { heard.push([wav.length, lang]); return { text: heard.length === 1 ? 'Ola pessoal.' : 'Hoje tem bolo' }; } } });
    const { wav } = await bin();
    const { project } = await call('studio.project.new', {});
    project.clips.push({ id: 'clp_snd001', kind: 'audio', track: project.tracks.find((t) => t.kind === 'audio').id, media: wav.id, start: 2, in: 0, out: 5 });
    const r = await call('studio.captions', { project, clipId: 'clp_snd001', lang: 'pt-BR', style: 'words' });
    expect(heard.map((h) => h[1])).toEqual(['pt-BR', 'pt-BR']);
    expect(r.cues.map((c) => c.text)).toEqual(['Ola pessoal.', 'Hoje tem bolo']);
    expect(r.cues[0].s).toBe(2);
    expect(r.cues[1].s).toBeCloseTo(5.5, 1);
    const caps = r.project.clips.filter((c) => c.caption);
    expect(caps).toHaveLength(2);
    expect(caps[0].text.words.map((w) => w.w)).toEqual(['Ola', 'pessoal.']);
    expect(r.project.tracks[0]).toMatchObject({ kind: 'text', name: 'captions' });
    expect(r.srt).toContain('00:00:02,000 -->');
    make();
    await bin();
    const none = await call('studio.captions', { project, clipId: 'clp_snd001' }).catch((e) => e);
    expect(none.message || none.needsInstall).toBeTruthy();
  });

  it('reframes to vertical around the detail and makes a voiceover, a picture and post texts', async () => {
    const speak = async () => { const h = Buffer.alloc(44); h.write('RIFF', 0); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(32000, 40); return Buffer.concat([h, Buffer.alloc(32000)]); };
    const turn = async () => ({ text: '{"x": {"caption": "Video novo", "hashtags": ["bolo"]}}' });
    make({ voice: { speak }, turn });
    const { vid } = await bin();
    const { project } = await call('studio.project.new', { preset: 'youtube', name: 'Bolo' });
    project.clips.push({ id: 'clp_vid001', kind: 'video', track: project.tracks[1].id, media: vid.id, start: 0, in: 0, out: 4 });
    const r = await call('studio.reframe', { project, preset: 'tiktok' });
    expect([r.project.width, r.project.height, r.project.preset]).toEqual([1080, 1920, 'tiktok']);
    expect(r.project.id).not.toBe(project.id);
    expect(r.project.clips[0].transform.focusX).toBeGreaterThan(0.7);
    const v = await call('studio.voiceover', { text: 'Ola. Tudo bem?', lang: 'pt-BR' });
    expect(v.media).toMatchObject({ kind: 'audio', source: 'voiceover' });
    expect(v.seconds).toBeGreaterThan(0.9);
    const s = await call('studio.social', { project, networks: ['x', 'nope'] });
    expect(s).toEqual({ posts: { x: { title: '', caption: 'Video novo', hashtags: ['#bolo'] } }, source: 'model' });
    const img = await call('studio.image', { prompt: 'a cake' });
    expect(img).toMatchObject({ needsInstall: true, what: 'image' });
  });

  it('makes a cover picture with a title', async () => {
    make();
    const { img } = await bin();
    const { project } = await call('studio.project.new', { preset: 'youtube' });
    project.clips.push({ kind: 'image', track: project.tracks[1].id, media: img.id, start: 0, out: 3 });
    const c = await call('studio.cover', { project, t: 1, title: 'Capa' });
    expect(c).toMatchObject({ kind: 'cover', format: 'jpg', width: 1920, height: 1080 });
    const args = log.find((a) => a.at(-1).endsWith('cover.jpg'));
    expect(args).toEqual(expect.arrayContaining(['-frames:v', '1']));
    expect(args.join(' ')).toContain('drawtext');
  });
});
