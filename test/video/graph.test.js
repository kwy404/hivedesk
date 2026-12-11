// The pure parts of the video maker: the ffmpeg filter graph, captions, scene fitting, progress and the
// narration WAV joining.
import { describe, it, expect } from 'vitest';
import { buildVideoArgs, wrapCaption, fitScenes, filterPath, createFfmpegProgress } from '../../src/video/graph.js';
import { splitNarration, joinWavs, wavSeconds, parseWav } from '../../src/video/narration.js';

function wav(seconds, rate = 8000) {
  const pcm = Buffer.alloc(Math.round(seconds * rate) * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

describe('video graph', () => {
  it('builds one chain per scene, joins them and maps the narration', () => {
    const { args, graph, total } = buildVideoArgs({
      scenes: [{ kind: 'image', file: '/a.png', seconds: 3, captionFile: '/c0.txt' }, { kind: 'clip', file: '/b.avi', seconds: 2 }],
      width: 1280, height: 720, output: '/out.mp4', narration: '/n.wav', fontFile: 'C:\\Windows\\Fonts\\arial.ttf'
    });
    expect(total).toBe(5);
    expect(graph.split(';')).toHaveLength(4);
    expect(graph).toMatch(/\[0:v\]scale=2560:1440.*zoompan/);
    expect(graph).toMatch(/\[1:v\].*tpad=stop_mode=clone/);
    expect(graph).toMatch(/fontfile='C\\:\/Windows\/Fonts\/arial\.ttf'/);
    expect(graph).toMatch(/\[2:a\]aresample=48000,apad,atrim=duration=5\[aout\]/);
    expect(args.slice(-1)).toEqual(['/out.mp4']);
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-movflags', '+faststart', '-pix_fmt', 'yuv420p']));
    expect(() => buildVideoArgs({ scenes: [], width: 1, height: 1, output: '/o' })).toThrow();
    expect(buildVideoArgs({ scenes: [{ kind: 'image', file: '/a.png', seconds: 1 }], width: 640, height: 640, output: '/o', encoder: 'mpeg4' }).args).toEqual(expect.arrayContaining(['-c:v', 'mpeg4']));
  });

  it('quotes paths for filter options', () => {
    expect(filterPath("/tmp/it's:here")).toBe("'/tmp/it'\\''s\\:here'");
  });

  it('wraps captions to three lines with an ellipsis, CJK by characters', () => {
    const long = 'word '.repeat(80);
    const w = wrapCaption(long, { width: 1280, fontSize: 40 });
    expect(w.split('\n')).toHaveLength(3);
    expect(w.endsWith('...')).toBe(true);
    expect(wrapCaption('短い字幕です'.repeat(20), { width: 720, fontSize: 40 }).split('\n').length).toBeLessThanOrEqual(3);
    expect(wrapCaption('  ', { width: 100, fontSize: 10 })).toBe('');
  });

  it('stretches scenes to cover the narration, never shrinks them', () => {
    const s = [{ seconds: 2 }, { seconds: 2 }];
    expect(fitScenes(s, 3).map((x) => x.seconds)).toEqual([2, 2]);
    const f = fitScenes(s, 9);
    expect(f[0].seconds + f[1].seconds).toBeGreaterThanOrEqual(9);
  });

  it('reads ffmpeg -progress lines as a growing fraction', () => {
    const seen = [];
    const p = createFfmpegProgress(10, (x) => seen.push(x.fraction));
    p.push('frame=1\nout_time_us=2000000\n');
    p.push('out_time_ms=5000000\nprogress=continue\nout_time_us=4000000\n');
    p.push('progress=end\n');
    expect(seen).toEqual([0.2, 0.5, 1]);
  });

  it('splits narration by sentences and joins WAV pieces with pauses', () => {
    const parts = splitNarration(`${'A short sentence. '.repeat(60)}`, 100);
    expect(parts.every((x) => x.length <= 100)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe('A short sentence. '.repeat(60).trim());
    const joined = joinWavs([wav(1), wav(2)], 500);
    expect(wavSeconds(joined)).toBeCloseTo(3.5, 2);
    expect(parseWav(joined)).toMatchObject({ rate: 8000, channels: 1, bits: 16 });
    expect(() => joinWavs([wav(1, 8000), wav(1, 16000)])).toThrow(/different formats/);
    expect(() => parseWav(Buffer.from('nope'))).toThrow(/not a WAV/);
  });
});
