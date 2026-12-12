import { describe, it, expect } from 'vitest';
import { spritePlan, tileAt, spriteArgs, sceneArgs, parseScenes, chaptersFromScenes, chaptersFromTranscript, chapterAt, parseStreams, toVtt, parseCues, resumeAt, loopJump, searchTranscript } from '../../src/player/sprite.js';

describe('player sprite sheet math', () => {
  it('plans at most maxTiles tiles with a round interval', () => {
    const p = spritePlan(95, { aspect: 16 / 9 });
    expect(p.interval).toBe(1);
    expect(p.count).toBe(95);
    expect(p.cols).toBe(10);
    expect(p.rows).toBe(10);
    expect(p.tileH).toBe(90);
    expect(p.width).toBe(1600);
    const long = spritePlan(3600);
    expect(long.count).toBeLessThanOrEqual(100);
    expect(long.interval).toBe(60);
    const short = spritePlan(3);
    expect(short.interval).toBe(0.5);
    expect(short.cols).toBe(6);
    expect(short.rows).toBe(1);
  });
  it('finds the tile for a time and clamps', () => {
    const p = spritePlan(95);
    expect(tileAt(p, 0)).toMatchObject({ i: 0, x: 0, y: 0 });
    expect(tileAt(p, 23.4)).toMatchObject({ i: 23, col: 3, row: 2, x: 480, y: 180 });
    expect(tileAt(p, 9999).i).toBe(94);
    expect(tileAt(p, -3).i).toBe(0);
  });
  it('builds ffmpeg arguments', () => {
    const p = spritePlan(20);
    const a = spriteArgs('in.mp4', p, 'out.jpg');
    expect(a.join(' ')).toContain(`tile=${p.cols}x${p.rows}`);
    expect(a.at(-1)).toBe('out.jpg');
    expect(sceneArgs('in.mp4', 0.4).join(' ')).toContain('gt(scene,0.4)');
    // a cut between shots of the same brightness and another hue scores about 0.3: the default must catch it
    expect(sceneArgs('in.mp4').join(' ')).toContain('gt(scene,0.25)');
  });
});

describe('player chapters', () => {
  it('reads scene times and makes spaced chapters', () => {
    const log = '[Parsed_showinfo_2 @ 0x1] n:0 pts:1 pts_time:12.5 duration\n[Parsed_showinfo_2 @ 0x1] n:1 pts:2 pts_time:3.04\nnothing';
    expect(parseScenes(log)).toEqual([3.04, 12.5]);
    const ch = chaptersFromScenes([3, 12, 30, 31, 55, 119], 120, { minGap: 10 });
    expect(ch.map((c) => c.s)).toEqual([0, 12, 30, 55]);
    expect(ch.at(-1).e).toBe(120);
    const many = chaptersFromScenes(Array.from({ length: 40 }, (_, i) => i * 20 + 10), 820, { minGap: 5, max: 5 });
    expect(many).toHaveLength(5);
    expect(many[0].s).toBe(0);
  });
  it('makes titled chapters from a transcript and finds the chapter at a time', () => {
    const cues = [
      { s: 1, e: 4, text: 'Welcome to the show today.' },
      { s: 4, e: 8, text: 'We talk about bees.' },
      { s: 12, e: 15, text: 'Now the honey part, with jars.' },
      { s: 15, e: 20, text: 'Thanks.' }
    ];
    const ch = chaptersFromTranscript(cues, 25, { pause: 3 });
    expect(ch).toHaveLength(2);
    expect(ch[0]).toMatchObject({ s: 0, e: 12, title: 'Welcome to the show today.' });
    expect(ch[1].title).toBe('Now the honey part, with jars.');
    expect(ch[1].e).toBe(25);
    expect(chapterAt(ch, 13).s).toBe(12);
    expect(chapterAt(ch, 99)).toBe(null);
  });
});

describe('player streams and subtitles', () => {
  it('lists audio and subtitle streams', () => {
    const log = [
      '  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1920x1080, 30 fps',
      '  Stream #0:1(eng): Audio: aac (LC), 48000 Hz, stereo',
      '    Metadata:',
      '      title           : Director commentary',
      '  Stream #0:2(por): Audio: ac3, 48000 Hz, 5.1',
      '  Stream #0:3(eng): Subtitle: subrip',
      '  Stream #0:4: Subtitle: hdmv_pgs_subtitle'
    ].join('\n');
    const s = parseStreams(log);
    expect(s.audio).toEqual([
      { index: 1, n: 0, lang: 'eng', title: 'Director commentary', codec: 'aac' },
      { index: 2, n: 1, lang: 'por', title: '', codec: 'ac3' }
    ]);
    expect(s.subs.map((x) => [x.n, x.lang, x.codec])).toEqual([[0, 'eng', 'subrip'], [1, '', 'hdmv_pgs_subtitle']]);
  });
  it('writes and reads WebVTT and SubRip', () => {
    const cues = [{ s: 1.5, e: 3, text: 'Hello' }, { s: 3725.25, e: 3726, text: 'a --> b' }];
    const v = toVtt(cues);
    expect(v.startsWith('WEBVTT')).toBe(true);
    expect(v).toContain('01:02:05.250 --> 01:02:06.000');
    const back = parseCues(v);
    expect(back[0]).toEqual({ s: 1.5, e: 3, text: 'Hello' });
    expect(back[1].s).toBeCloseTo(3725.25);
    expect(parseCues('1\n00:00:01,000 --> 00:00:02,500\n<i>Hi</i> there\n\n2\n00:00:03,000 --> 00:00:04,000\n')).toEqual([{ s: 1, e: 2.5, text: 'Hi there' }]);
    expect(parseCues('WEBVTT\n\n00:05.000 --> 00:06.000\nShort')).toEqual([{ s: 5, e: 6, text: 'Short' }]);
  });
});

describe('player positions', () => {
  it('resumes only from the middle', () => {
    expect(resumeAt(3, 100)).toBe(0);
    expect(resumeAt(50, 100)).toBe(50);
    expect(resumeAt(95, 100)).toBe(0);
    expect(resumeAt(null, 100)).toBe(0);
  });
  it('loops between A and B', () => {
    expect(loopJump({ a: 2, b: 5 }, 5.01)).toBe(2);
    expect(loopJump({ a: 2, b: 5 }, 3)).toBe(null);
    expect(loopJump({ a: 2, b: 5 }, 0.5)).toBe(2);
    expect(loopJump({ a: 2, b: null }, 9)).toBe(null);
    expect(loopJump({ a: 2, b: 2.1 }, 9)).toBe(null);
  });
  it('searches a transcript ignoring accents', () => {
    const cues = [{ s: 0, e: 2, text: 'A abelha faz mel' }, { s: 2, e: 4, text: 'O pão é bom' }, { s: 4, e: 6, text: 'Mel e pao juntos' }];
    const r = searchTranscript(cues, 'pão mel', { context: 0 });
    expect(r[0].i).toBe(2);
    expect(r.map((x) => x.i)).toEqual(expect.arrayContaining([0, 1, 2]));
    expect(searchTranscript(cues, ' ')).toEqual([]);
  });
});
