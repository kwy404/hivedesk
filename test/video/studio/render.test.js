// The video editor's render: project in, ffmpeg arguments out. Layers, timing, keyframes, transitions,
// color and LUTs, titles and captions, audio mixing and ducking, presets and reframing, formats.
import { describe, it, expect } from 'vitest';
import { createProject, addClip, updateClip } from '../../../src/video/studio/model.js';
import { buildRenderArgs, keyExpr, atempoChain, kelvinOf, colorFilters, wrapText, textPieces, filterPath } from '../../../src/video/studio/render.js';
import { presetById } from '../../../src/video/studio/presets.js';

const MEDIA = {
  med_vid001: { file: '/m/v.mp4', kind: 'video', duration: 10, width: 1920, height: 1080, hasAudio: true },
  med_vid002: { file: '/m/silent.mp4', kind: 'video', duration: 3, width: 1280, height: 720, hasAudio: false },
  med_img001: { file: '/m/a.png', kind: 'image', width: 800, height: 600 },
  med_aud001: { file: '/m/music.mp3', kind: 'audio', duration: 60, hasAudio: true },
  med_lut001: { file: 'C:\\luts\\warm.cube', kind: 'lut' }
};

function proj() {
  let p = createProject({ width: 1920, height: 1080, fps: 30 });
  const [text, video, audio] = p.tracks.map((t) => t.id);
  return { p, text, video, audio };
}

const opts = (extra = {}) => ({ media: MEDIA, output: '/out/x.mp4', fontFile: '/f/font.ttf', textDir: '/tmp/job', encoders: { h264: 'libx264', vp9: 'libvpx-vp9', opus: 'libopus' }, ...extra });
const chains = (g) => g.split(';');

describe('keyframe expressions', () => {
  it('builds nested ifs that match the model interpolation', () => {
    expect(keyExpr([], 1.5, 't')).toBe('1.5');
    expect(keyExpr([{ t: 0, v: 2 }], 1, 't')).toBe('2');
    const e = keyExpr([{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'ease' }, { t: 3, v: 0, ease: 'linear' }], 0, '(t-1)');
    expect(e.startsWith('if(lt((t-1),0),0,if(lt((t-1),2),0+(1)*(((t-1)-0)/2)')).toBe(true);
    expect(e).toContain('*(3-2*');
    // evaluate the expression in JS to check the numbers
    const js = (expr, t) => Function('t', 'lt', 'iff', `return ${expr.replace(/if\(/g, 'iff(')};`)(t, (a, b) => a < b, (c, a, b) => (c ? a : b));
    expect(js(e, 2)).toBeCloseTo(0.5);
    expect(js(e, 3.5)).toBeCloseTo(0.5);
    expect(js(e, 10)).toBe(0);
    const hold = keyExpr([{ t: 0, v: 3, ease: 'hold' }, { t: 1, v: 9 }], 0, 't');
    expect(js(hold, 0.99)).toBe(3);
  });

  it('chains atempo for any speed and maps warmth to Kelvin', () => {
    expect(atempoChain(1)).toEqual([]);
    expect(atempoChain(4)).toEqual(['atempo=2', 'atempo=2']);
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5']);
    expect(atempoChain(1.5)).toEqual(['atempo=1.5']);
    expect(kelvinOf(0)).toBe(6500);
    expect(kelvinOf(100)).toBe(3500);
    expect(kelvinOf(-100)).toBe(10000);
    expect(colorFilters({ brightness: 0, contrast: 1, saturation: 1, temperature: 0 })).toEqual([]);
    expect(colorFilters({ brightness: 0.1, contrast: 1.2, saturation: 0.8, temperature: 50 }, 'C:\\l.cube')).toEqual([
      'eq=brightness=0.1:contrast=1.2:saturation=0.8', 'colortemperature=temperature=5000:pl=0.5', "lut3d=file='C\\:/l.cube':interp=tetrahedral"]);
    expect(filterPath("/a/it's:x")).toBe("'/a/it'\\''s\\:x'");
  });

  it('wraps long text and keeps the person own line breaks', () => {
    expect(wrapText('one two three four five six seven', { width: 200, fontSize: 40 })).toBe('one two\nthree\nfour\nfive six\nseven');
    expect(wrapText('A\nB', { width: 1000, fontSize: 40 })).toBe('A\nB');
  });
});

describe('text pieces', () => {
  const clip = (text) => ({ text: { anim: 'fade', style: 'line', words: null, ...text } });
  it('a title is one piece, a typewriter one per word', () => {
    expect(textPieces(clip({ value: 'Hi there' }), 3)).toEqual([{ text: 'Hi there', s: 0, e: 3 }]);
    const tw = textPieces(clip({ value: 'a b c', anim: 'typewriter' }), 3);
    expect(tw.map((x) => x.text)).toEqual(['a', 'a b', 'a b c']);
    expect(tw[2].e).toBe(3);
  });
  it('captions follow their words: line, growing words, one word at a time', () => {
    const words = [{ w: 'um', s: 0, e: 0.4 }, { w: 'dois', s: 0.5, e: 0.9 }, { w: 'tres', s: 1.2, e: 1.6 }];
    expect(textPieces(clip({ value: 'um dois tres', words }), 2)).toEqual([{ text: 'um dois tres', s: 0, e: 2 }]);
    expect(textPieces(clip({ style: 'words', words }), 2).map((x) => [x.text, x.s, x.e])).toEqual([['um', 0, 0.5], ['um dois', 0.5, 1.2], ['um dois tres', 1.2, 2]]);
    expect(textPieces(clip({ style: 'pop', words }), 2).map((x) => [x.text, x.s, x.e, x.pop])).toEqual([['um', 0, 0.5, true], ['dois', 0.5, 1.2, true], ['tres', 1.2, 2, true]]);
  });
});

describe('buildRenderArgs', () => {
  it('lays clips over a background at their time, with the source window and speed', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 2, out: 6, speed: 2 });
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 2, out: 3 });
    const r = buildRenderArgs(p, opts());
    expect(r.total).toBe(5);
    expect(r.args).toEqual(expect.arrayContaining(['-ss', '2', '-t', '4', '-i', '/m/v.mp4']));
    expect(r.args.join(' ')).toContain('-loop 1 -framerate 30 -t 3 -i /m/a.png');
    const c = chains(r.graph);
    expect(c[0]).toBe('color=c=0x000000:s=1920x1080:r=30:d=5[base]');
    expect(r.graph).toContain('[0:v]setpts=(PTS-STARTPTS)/2,fps=30');
    expect(r.graph).toMatch(/\[1:v\]setpts=PTS-STARTPTS,scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080:\(iw-ow\)\*0\.5:\(ih-oh\)\*0\.5/);
    expect(r.graph).toContain("enable='between(t,2,5)'");
    expect(r.graph).toContain('setpts=PTS+2/TB');
    // the video sound, sped up
    expect(r.graph).toContain('[0:a]asetpts=PTS-STARTPTS,atempo=2,aformat=sample_rates=48000:channel_layouts=stereo');
    expect(r.args).toEqual(expect.arrayContaining(['-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', '-t', '5']));
    expect(r.args.at(-1)).toBe('/out/x.mp4');
  });

  it('puts the top track on top: bottom tracks are overlaid first', () => {
    let { p, video } = proj();
    p = { ...p, tracks: [{ ...p.tracks[1], id: 'trk_top001' }, ...p.tracks] };
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 0, out: 2, name: 'below' });
    p = addClip(p, { kind: 'color', track: 'trk_top001', start: 0, out: 2, fill: '#ff0000', transform: { opacity: 0.5 } });
    const r = buildRenderArgs(p, opts());
    const iImg = r.graph.indexOf('[0:v]');
    const iColor = r.graph.indexOf('color=c=0xff0000');
    expect(iImg).toBeGreaterThan(0);
    expect(iColor).toBeGreaterThan(iImg);
    expect(r.graph).toContain('colorchannelmixer=aa=0.5');
  });

  it('animates position, scale, rotation and opacity from keyframes', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 1, out: 4, transform: { rotation: 10 },
      keyframes: { x: [{ t: 0, v: -0.2 }, { t: 4, v: 0.2 }], scale: [{ t: 0, v: 1 }, { t: 4, v: 1.5 }], opacity: [{ t: 0, v: 0 }, { t: 1, v: 1 }], rotation: [{ t: 0, v: 0 }, { t: 4, v: 90 }] } });
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toMatch(/scale=w='max\(2,trunc\(iw\*\(if\(lt\(\(t\+0\),0\)/);
    expect(r.graph).toContain(':eval=frame');
    expect(r.graph).toContain("rotate=a='(if(lt((t+0),0),0,");
    expect(r.graph).toMatch(/geq=lum='lum\(X,Y\)'.*a='alpha\(X,Y\)\*clip\(/);
    expect(r.graph).toMatch(/overlay=x='\(W-w\)\/2\+\(if\(lt\(\(t-1\+0\),0\),-0\.2/);
  });

  it('applies color, temperature and a LUT from the bin', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 2, color: { brightness: 0.1, temperature: -40, lut: 'med_lut001' } });
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toContain('eq=brightness=0.1:contrast=1:saturation=1,colortemperature=temperature=7900:pl=0.5,lut3d=file=\'C\\:/luts/warm.cube\'');
    const missing = buildRenderArgs(updateClip(p, p.clips[0].id, { color: { lut: 'med_nolut1' } }), opts());
    expect(missing.warnings).toContain('lut_missing');
  });

  it('cross fades and slides into the next clip by lengthening the one before', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 3 });
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 3, out: 3, transition: { type: 'fade', duration: 1 } });
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 6, out: 2, transition: { type: 'slideleft', duration: 0.5 } });
    const r = buildRenderArgs(p, opts());
    // the video plays 1 s longer (source has room) and ends under the picture
    expect(r.args.join(' ')).toContain('-ss 0 -t 4 -i /m/v.mp4');
    expect(r.graph).toContain("enable='between(t,0,4)'");
    expect(r.graph).toContain('fade=t=in:st=0:d=1:alpha=1');
    expect(r.graph).toMatch(/overlay=x='\(W-w\)\/2\+\(0\)\*W\+W\*\(1-min\(1,\(t-6\)\/0\.5\)\)'/);
    // the picture before the slide lasts 0.5 s more too
    expect(r.args.join(' ')).toContain('-loop 1 -framerate 30 -t 3.5 -i /m/a.png');
  });

  it('dips to black without overlap and freezes a short source for a transition', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid002', start: 0, in: 0, out: 3 });
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 3, out: 2, transition: { type: 'fadeblack', duration: 0.6 } });
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toContain('fade=t=out:st=2.4:d=0.6');
    expect(r.graph).toContain('fade=t=in:st=0:d=0.6');
    let q = proj();
    q.p = addClip(q.p, { kind: 'video', track: q.video, media: 'med_vid002', start: 0, in: 0, out: 3 });
    q.p = addClip(q.p, { kind: 'image', track: q.video, media: 'med_img001', start: 3, out: 2, transition: { type: 'fade', duration: 1 } });
    const r2 = buildRenderArgs(q.p, opts());
    expect(r2.graph).toContain('tpad=stop_mode=clone');
  });

  it('draws titles and animated captions from text files', () => {
    let { p, text } = proj();
    p = addClip(p, { id: 'clp_title1', kind: 'text', track: text, start: 0, out: 3, text: { value: "It's: 100% \\ ok", anim: 'pop', box: true, color: '#ffcc00', y: 0.2 } });
    p = addClip(p, { id: 'clp_capt01', kind: 'text', track: text, start: 3, out: 2, caption: true, text: { value: 'a b', style: 'words', anim: 'none', words: [{ w: 'a', s: 0, e: 0.5 }, { w: 'b', s: 1, e: 1.5 }] } });
    const r = buildRenderArgs(p, opts());
    expect(r.files).toEqual([
      { path: '/tmp/job/clp_title1_0.txt', content: "It's: 100% \\ ok" },
      { path: '/tmp/job/clp_capt01_0.txt', content: 'a' }, { path: '/tmp/job/clp_capt01_1.txt', content: 'a b' }]);
    expect(r.graph).toContain("textfile='/tmp/job/clp_title1_0.txt':expansion=none:fontsize='76*if(lt((t-0+0),0.2),0.6+0.4*(t-0+0)/0.2,1)':fontcolor=0xffcc00");
    expect(r.graph).toContain('box=1:boxcolor=0x000000@0.55');
    expect(r.graph).toContain("enable='between(t,3,4)'");
    expect(r.graph).toContain("enable='between(t,4,5)'");
    const none = buildRenderArgs(p, opts({ fontFile: null }));
    expect(none.warnings).toContain('text_unavailable');
    expect(none.graph).not.toContain('drawtext');
  });

  it('mixes sound with volume curves, fades, delays and ducks music under voices', () => {
    let { p, video, audio } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 1, in: 0, out: 4, volume: 1.5, fadeIn: 0.5 });
    p = addClip(p, { kind: 'audio', track: audio, media: 'med_aud001', start: 0, in: 10, out: 16, duck: true, fadeOut: 2, keyframes: { volume: [{ t: 0, v: 0 }, { t: 1, v: 0.8 }] } });
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid002', start: 5, in: 0, out: 1 }); // no sound
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toContain('volume=1.5,afade=t=in:st=0:d=0.5,atrim=duration=4,adelay=1000:all=1[a0]');
    expect(r.graph).toMatch(/volume='\(if\(lt\(\(t\+0\),0\),0,.*\)\*1':eval=frame,afade=t=out:st=4:d=2,atrim=duration=6\[a1\]/);
    expect(r.graph).toContain('[mus][vox2]sidechaincompress');
    expect(r.graph).toContain('[mixed]alimiter=limit=0.95:level=0,apad,atrim=duration=6[aout]');
    expect(r.graph.match(/\[\d+:a\]/g)).toHaveLength(2);
  });

  it('a muted track, a muted clip or no sound at all gives a silent track', () => {
    let { p, video, audio } = proj();
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 0, out: 2 });
    p = addClip(p, { kind: 'audio', track: audio, media: 'med_aud001', start: 0, in: 0, out: 2, muted: true });
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=2[aout]');
  });

  it('makes tones with silent gaps in the graph', () => {
    let { p, audio } = proj();
    p = addClip(p, { kind: 'tone', track: audio, start: 0, out: 4, frequency: 440, gaps: [{ s: 1, e: 3 }] });
    const r = buildRenderArgs(p, opts());
    expect(r.graph).toContain("sine=f=440:sample_rate=48000:d=4,volume=0:enable='between(t,1,3)'");
  });

  it('renders a range of the timeline', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 1, out: 9 });
    const r = buildRenderArgs(p, opts({ range: { from: 2, to: 5 } }));
    expect(r.total).toBe(3);
    expect(r.args.join(' ')).toContain('-ss 3 -t 3 -i /m/v.mp4');
  });

  it('fits the frame to a preset: same shape, crop, pad or blurred background', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 0, out: 2 });
    const yt = buildRenderArgs(p, opts({ preset: presetById('file_720p') }));
    expect(yt.graph.startsWith('color=c=0x000000:s=1280x720')).toBe(true);
    expect(yt.reframe).toBe('none');
    const reels = presetById('instagram_reels');
    const crop = buildRenderArgs(p, opts({ preset: reels }));
    expect(crop.graph).toContain('s=3414x1920');
    expect(crop.graph).toContain('crop=1080:1920:(iw-ow)*0.5:(ih-oh)/2,setsar=1,format=yuv420p[vout]');
    expect(crop.args).toEqual(expect.arrayContaining(['-maxrate', '8000k', '-b:a', '128k']));
    const fit = buildRenderArgs(p, opts({ preset: reels, reframe: 'fit' }));
    expect(fit.graph).toContain('s=1080x608');
    expect(fit.graph).toContain('pad=1080:1920');
    const blur = buildRenderArgs(p, opts({ preset: reels, reframe: 'blur' }));
    expect(blur.graph).toContain('boxblur=27:2');
    expect(blur.width).toBe(1080);
    expect(blur.height).toBe(1920);
  });

  it('writes WebM and MOV, and refuses WebM without VP9', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 0, out: 1 });
    const w = buildRenderArgs(p, opts({ format: 'webm', output: '/o.webm' }));
    expect(w.args).toEqual(expect.arrayContaining(['-c:v', 'libvpx-vp9', '-c:a', 'libopus']));
    expect(w.args).not.toContain('+faststart');
    const m = buildRenderArgs(p, opts({ format: 'mov', output: '/o.mov' }));
    expect(m.args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-c:a', 'aac']));
    expect(() => buildRenderArgs(p, opts({ format: 'webm', encoders: { h264: 'libx264' } }))).toThrow(/WebM/);
    const sys = buildRenderArgs(p, opts({ encoders: { h264: 'h264_mf' } }));
    expect(sys.args).toEqual(expect.arrayContaining(['-c:v', 'h264_mf', '-b:v', '8000k']));
    expect(sys.warnings).toContain('system_encoder');
  });

  it('makes one still picture with no sound for covers', () => {
    let { p, video } = proj();
    p = addClip(p, { kind: 'image', track: video, media: 'med_img001', start: 0, out: 2 });
    const r = buildRenderArgs(p, opts({ still: true, output: '/c.jpg', range: { from: 1, to: 1.2 } }));
    expect(r.args.slice(-5)).toEqual(['-frames:v', '1', '-q:v', '3', '/c.jpg']);
    expect(r.graph).not.toContain('aout');
  });

  it('refuses an empty timeline and a missing file', () => {
    const { p, video } = proj();
    expect(() => buildRenderArgs(p, opts())).toThrow(/empty/);
    const q = addClip(p, { kind: 'video', track: video, media: 'med_gone01', start: 0, in: 0, out: 1 });
    expect(() => buildRenderArgs(q, opts())).toThrow(/missing/);
  });
});
