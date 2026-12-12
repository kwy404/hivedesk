// The video editor's helpers: reading ffmpeg's report, silences, captions and transcript cuts, LUT files,
// the reframe focus, social presets and the post texts.
import { describe, it, expect } from 'vitest';
import { parseProbe, parseSilences, keepFromSilences, peaksOf } from '../../../src/video/studio/probe.js';
import { speechPieces, spreadWords, cuesFromWords, toSrt, keepFromTranscript } from '../../../src/video/studio/captions.js';
import { parseCube, warmCube } from '../../../src/video/studio/cube.js';
import { focusOf, clipFocus, cropOffset } from '../../../src/video/studio/reframe.js';
import { PRESETS, presetById, checkExport, safeZones, aspectOf, estimateBytes } from '../../../src/video/studio/presets.js';
import { hashtagsFrom, rulePosts, fitPosts, writePosts } from '../../../src/video/studio/social.js';

const PHONE = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'phone.mp4':
  Duration: 00:01:02.50, start: 0.000000, bitrate: 12000 kb/s
  Stream #0:0[0x1](eng): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080, 11800 kb/s, 29.97 fps, 29.97 tbr, 90k tbn (default)
      Side data:
        displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)
At least one output file must be specified`;

describe('probe', () => {
  it('reads length, size, rate, rotation and sound', () => {
    expect(parseProbe(PHONE)).toMatchObject({ duration: 62.5, hasVideo: true, hasAudio: true, width: 1080, height: 1920, fps: 29.97, rotation: -90, vcodec: 'h264', acodec: 'aac', sampleRate: 48000, still: false });
  });
  it('knows a picture and a sound file', () => {
    const png = "Input #0, png_pipe, from 'a.png':\n  Duration: N/A, bitrate: N/A\n  Stream #0:0: Video: png, rgb24(pc), 800x600, 25 fps, 25 tbr, 25 tbn";
    expect(parseProbe(png)).toMatchObject({ hasVideo: true, still: true, width: 800, height: 600, duration: null });
    const mp3 = "Input #0, mp3, from 'm.mp3':\n  Duration: 00:00:04.02, start: 0.025057, bitrate: 128 kb/s\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s\n  Stream #0:1: Video: mjpeg (Baseline), yuvj420p(pc), 500x500, 90k tbr, 90k tbn (attached pic)";
    expect(parseProbe(mp3)).toMatchObject({ hasAudio: true, hasVideo: false, duration: 4.02 });
  });
  it('reads silences and keeps the parts around them', () => {
    const log = '[silencedetect @ 0x1] silence_start: 1.00213\n[silencedetect @ 0x1] silence_end: 3.0021 | silence_duration: 2\n[silencedetect @ 0x1] silence_start: 5.5';
    const s = parseSilences(log, 6);
    expect(s).toEqual([{ s: 1.00213, e: 3.0021 }, { s: 5.5, e: 6 }]);
    expect(keepFromSilences(s, { from: 0, to: 6, pad: 0.1, minGap: 0.4 })).toEqual([{ s: 0, e: 1.102 }, { s: 2.902, e: 5.6 }]);
    expect(keepFromSilences([{ s: 0, e: 1 }], { from: 0, to: 4, pad: 0.1 })).toEqual([{ s: 0.9, e: 4 }]);
    expect(keepFromSilences([{ s: 1, e: 1.3 }], { from: 0, to: 4, pad: 0.1, minGap: 0.5 })).toEqual([{ s: 0, e: 4 }]);
  });
  it('turns PCM into peaks', () => {
    const pcm = Buffer.alloc(8);
    pcm.writeInt16LE(16384, 0); pcm.writeInt16LE(-32768, 6);
    expect(peaksOf(pcm, 2)).toEqual([0.5, 1]);
  });
});

describe('captions', () => {
  it('cuts speech at pauses into short pieces', () => {
    expect(speechPieces([{ s: 2, e: 3 }], 30, { maxLen: 12 })).toEqual([{ s: 0, e: 2 }, { s: 3, e: 12 }, { s: 12, e: 21 }, { s: 21, e: 30 }]);
    expect(speechPieces([{ s: 0, e: 1 }, { s: 1.1, e: 2 }], 3)).toEqual([{ s: 2, e: 3 }]);
  });
  it('spreads words over a piece by their length', () => {
    const w = spreadWords('Ola mundo. Tudo bem', 10, 12);
    expect(w.map((x) => x.w)).toEqual(['Ola', 'mundo.', 'Tudo', 'bem']);
    expect(w[0].s).toBe(10);
    expect(w[3].e).toBeLessThanOrEqual(12);
    expect(w[1].e - w[1].s).toBeGreaterThan(w[0].e - w[0].s);
  });
  it('groups words into cues and writes SubRip', () => {
    const words = [['Oi', 0, 0.3], ['gente.', 0.35, 0.8], ['Hoje', 0.9, 1.1], ['vamos', 1.15, 1.4], ['falar', 1.45, 1.7], ['de', 3, 3.1], ['video', 3.2, 3.6]].map(([w, s, e]) => ({ w, s, e }));
    const cues = cuesFromWords(words, { maxWords: 6 });
    expect(cues.map((c) => c.text)).toEqual(['Oi gente.', 'Hoje vamos falar', 'de video']);
    expect(cues[0].e).toBe(0.9); // held until the next cue
    expect(toSrt(cues).split('\n').slice(0, 3)).toEqual(['1', '00:00:00,000 --> 00:00:00,900', 'Oi gente.']);
  });
  it('turns deleted transcript words into ranges to keep', () => {
    const words = [['a', 0, 0.5], ['b', 1, 1.5], ['c', 2, 2.5], ['d', 3, 3.5]].map(([w, s, e]) => ({ w, s, e }));
    expect(keepFromTranscript(words, [1, 2], { from: 0, to: 4, pad: 0 })).toEqual([{ s: 0, e: 1 }, { s: 3, e: 4 }]);
    expect(keepFromTranscript(words, new Set([3]), { from: 0, to: 4, pad: 0 })).toEqual([{ s: 0, e: 3 }]);
    expect(keepFromTranscript(words, [], { from: 0, to: 4 })).toEqual([{ s: 0, e: 4 }]);
  });
});

describe('LUT files', () => {
  it('accepts a good 3D table and refuses broken ones', () => {
    expect(parseCube(warmCube(2))).toEqual({ ok: true, title: 'Warm', size: 2, kind: '3d' });
    expect(parseCube('LUT_3D_SIZE 2\n0 0 0\n').ok).toBe(false);
    expect(parseCube('hello').ok).toBe(false);
    expect(parseCube('LUT_3D_SIZE 300\n').ok).toBe(false);
    expect(parseCube('# c\nLUT_1D_SIZE 2\nDOMAIN_MIN 0 0 0\n0 0 0\n1 1 1\n')).toMatchObject({ ok: true, kind: '1d' });
  });
});

describe('reframe focus', () => {
  const frame = (w, h, fn) => { const b = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = fn(x, y); return b; };
  it('finds detail on the right of a frame and keeps a flat frame centered', () => {
    const right = frame(64, 36, (x, y) => (x > 44 && (x + y) % 2 ? 255 : 0));
    const f = focusOf(right, 64, 36);
    expect(f.x).toBeGreaterThan(0.7);
    expect(f.strength).toBeGreaterThan(0.3);
    expect(focusOf(frame(64, 36, () => 120), 64, 36)).toEqual({ x: 0.5, y: 0.5, strength: 0 });
    expect(clipFocus([f, f]).x).toBeGreaterThan(0.65);
    expect(clipFocus([{ x: 0.9, y: 0.5, strength: 0 }]).x).toBe(0.5);
  });
  it('turns the focus into the crop offset used by the render', () => {
    // a 16:9 source cropped to 9:16: the window is 0.316 of the width
    expect(cropOffset(0.5, 16 / 9, 9 / 16)).toBe(0.5);
    expect(cropOffset(0.9, 16 / 9, 9 / 16)).toBe(1);
    expect(cropOffset(0.3, 16 / 9, 9 / 16)).toBeCloseTo(0.207, 2);
    expect(cropOffset(0.1, 9 / 16, 16 / 9)).toBe(0.5);
  });
});

describe('presets', () => {
  it('covers every network asked with the right shape', () => {
    const shape = Object.fromEntries(PRESETS.map((p) => [p.id, aspectOf(p.width, p.height)]));
    expect(shape).toMatchObject({
      instagram_reels: '9:16', instagram_feed_45: '4:5', instagram_feed_11: '1:1', instagram_stories: '9:16', tiktok: '9:16',
      youtube: '16:9', youtube_shorts: '9:16', x: '16:9', linkedin: '16:9', facebook_feed: '4:5', facebook_reels: '9:16',
      whatsapp_status: '9:16', pinterest: '2:3', kwai: '9:16'
    });
    for (const p of PRESETS) { expect(p.width % 2).toBe(0); expect(p.height % 2).toBe(0); expect(p.fps).toBeGreaterThan(0); expect(p.vbr).toBeGreaterThan(0); }
  });
  it('warns about length, shape and size, never blocks', () => {
    const reels = presetById('instagram_reels');
    expect(checkExport(reels, { seconds: 200, width: 1080, height: 1920 })).toEqual([{ code: 'too_long', limit: 180, value: 200 }]);
    expect(checkExport(reels, { seconds: 100, width: 1920, height: 1080 }).map((w) => w.code)).toEqual(['long_for_network', 'reframe']);
    expect(checkExport(presetById('linkedin'), { seconds: 2, width: 1920, height: 1080 })).toEqual([{ code: 'too_short', limit: 3, value: 2 }]);
    const wa = presetById('whatsapp_status');
    expect(checkExport(wa, { seconds: 59, width: 720, height: 1280, estimatedBytes: estimateBytes(wa, 59) })).toEqual([]);
    expect(checkExport(wa, { seconds: 59, width: 720, height: 1280, estimatedBytes: 40e6 })[0].code).toBe('too_big');
  });
  it('gives safe zones in pixels', () => {
    const z = safeZones(presetById('tiktok'));
    expect(z.inner).toEqual({ x: 65, y: 192, w: 864, h: 1229 });
    expect(z.bands.map((b) => b.side)).toEqual(['top', 'bottom', 'left', 'right']);
    expect(safeZones(presetById('file_1080p'))).toBeNull();
  });
});

describe('post texts', () => {
  it('makes hashtags from the words that matter', () => {
    expect(hashtagsFrom('Receita de bolo de cenoura: cenoura, farinha e açúcar. Bolo fofinho!', 3)).toEqual(['#Cenoura', '#Bolo', '#Receita']);
  });
  it('keeps the model answer inside each network limits', () => {
    const p = fitPosts(['x', 'youtube'], { x: { caption: 'y'.repeat(400), hashtags: ['a', '#b', 'c'] }, youtube: { title: 't'.repeat(150), caption: 'ok', hashtags: 'one two' } });
    expect(p.x.hashtags).toEqual(['#a', '#b']);
    expect(p.x.caption.length + p.x.hashtags.join(' ').length + 2).toBeLessThanOrEqual(280);
    expect(p.youtube.title.length).toBe(100);
    expect(p.youtube.hashtags).toEqual(['#one', '#two']);
    expect(p.x.title).toBe('');
  });
  it('uses the chat model when there is one, else rules', async () => {
    const turn = async () => ({ text: 'Sure {"tiktok": {"caption": "Bolo em 3 passos", "hashtags": ["bolo", "receita"]}}' });
    expect(await writePosts({ networks: ['tiktok'], text: 'bolo', turn })).toEqual({ posts: { tiktok: { title: '', caption: 'Bolo em 3 passos', hashtags: ['#bolo', '#receita'] } }, source: 'model' });
    const bad = await writePosts({ networks: ['tiktok', 'whatsapp'], title: 'Bolo de cenoura', text: 'cenoura farinha', turn: async () => { throw new Error('no model'); } });
    expect(bad.source).toBe('rules');
    expect(bad.posts.tiktok.caption).toContain('Bolo de cenoura');
    expect(bad.posts.whatsapp.hashtags).toEqual([]);
    expect(rulePosts(['youtube'], { title: 'T', text: '' }).youtube.title).toBe('T');
  });
});
