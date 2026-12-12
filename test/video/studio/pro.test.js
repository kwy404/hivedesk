// The editor's pro core: effects as filters, transitions library, audio mixer, loudness, GPU encoders, the pro
// edits (ripple, roll, slip, slide, groups, regions, nesting, J and L cuts, ramps, reverse), scopes and shortcuts,
// and the render graph they compile to.
import { describe, it, expect } from 'vitest';
import { createProject, addClip, updateClip, clipLength, clipEnd, normalizeProject, valueAt, bezierAt, mediaUsed } from '../../../src/video/studio/model.js';
import { buildRenderArgs, keyExpr, stabKey } from '../../../src/video/studio/render.js';
import * as E from '../../../src/video/studio/effects.js';
import * as X from '../../../src/video/studio/edits.js';
import * as SC from '../../../src/video/studio/scopes.js';
import * as K from '../../../src/video/studio/shortcuts.js';

const MEDIA = {
  med_vid001: { file: '/m/v.mp4', kind: 'video', duration: 10, width: 1920, height: 1080, hasAudio: true },
  med_vid002: { file: '/m/w.mp4', kind: 'video', duration: 20, width: 1920, height: 1080, hasAudio: true },
  med_aud001: { file: '/m/music.mp3', kind: 'audio', duration: 60, hasAudio: true },
  seq_nest01: { file: '/tmp/nest.mp4', kind: 'video', duration: 4, width: 1920, height: 1080, hasAudio: true }
};
const opts = (extra = {}) => ({ media: MEDIA, output: '/out/x.mp4', fontFile: '/f/font.ttf', textDir: '/tmp/job', encoders: { h264: 'libx264' }, ...extra });

function base() {
  const p = createProject({ width: 1920, height: 1080, fps: 30 });
  const [text, video, audio] = p.tracks.map((t) => t.id);
  return { p, text, video, audio };
}
const two = () => {
  const { p, video, audio, text } = base();
  let q = addClip(p, { id: 'clp_aaaa01', kind: 'video', track: video, media: 'med_vid001', start: 0, in: 1, out: 5 });
  q = addClip(q, { id: 'clp_bbbb01', kind: 'video', track: video, media: 'med_vid002', start: 4, in: 2, out: 6 });
  return { p: q, video, audio, text };
};

describe('effects as filters', () => {
  it('normalizes pro fx and keeps only what is on', () => {
    expect(E.normalizeProFx({})).toEqual({});
    const f = E.normalizeProFx({ blur: 2, glow: 0.5, curves: 'vintage', levels: { inBlack: 0.1, inWhite: 0.05 }, wheels: { lift: { r: 0.2 } }, hsl: { hue: 30 }, wb: { temp: 20, tint: -10 }, chroma: { color: '#00ff00' }, mask: { shape: 'ellipse' }, blend: 'screen' });
    expect(f.blur).toBe(1);
    expect(f.levels.inWhite).toBeGreaterThan(f.levels.inBlack);
    expect(f.wheels.lift).toEqual({ r: 0.2, g: 0, b: 0 });
    expect(f.chroma.similarity).toBe(0.12);
    expect(f.mask.shape).toBe('ellipse');
    expect(E.normalizeProFx({ blend: 'normal', curves: 'none', mask: { shape: 'none' } })).toEqual({});
  });

  it('builds the look filters in order', () => {
    const f = E.proFxFilters({ wb: { temp: 50, tint: 0 }, wheels: { lift: { r: 0.5, g: 0, b: 0 }, gamma: { r: 0, g: 0, b: 0 }, gain: { r: 0, g: 0, b: -0.5 } }, levels: { inBlack: 0.1, inWhite: 0.9, gamma: 1.2, outBlack: 0, outWhite: 1 }, curves: 'contrast', hsl: { hue: 20, saturation: 1.5, lightness: 0 }, blur: 0.5, vignette: 0.5 });
    expect(f[0]).toBe('colortemperature=temperature=5000:pl=0.5');
    expect(f[1]).toBe('colorbalance=rs=0.3:gs=0:bs=0:rm=0:gm=0:bm=0:rh=0:gh=0:bh=-0.3');
    expect(f[2]).toContain('colorlevels=rimin=0.1');
    expect(f[3]).toBe('eq=gamma=1.2');
    expect(f[4]).toContain("curves=master='0/0");
    expect(f[5]).toBe('hue=h=20:s=1.5');
    expect(f[6]).toBe('gblur=sigma=12');
    expect(f[7]).toMatch(/^vignette=angle=/);
    expect(E.proFxFilters({}, { brightness: '0.1*t' })).toEqual(["eq=brightness='0.1*t':contrast='1':saturation='1':eval=frame"]);
    expect(E.chromaFilters({ color: '#00ff00', similarity: 0.1, blend: 0.05, spill: 0.5 })).toEqual(['format=yuva420p', 'chromakey=0x00ff00:0.1:0.05', 'colorbalance=gm=-0.15:gh=-0.1']);
  });

  it('writes masks, crops and transition alphas that evaluate right', () => {
    const ev = (expr, X, Y, W = 100, H = 100) => Function('X', 'Y', 'W', 'H', 'clip', 'hypot', 'min', 'abs', 'lte', 'gte', `return ${expr};`)(X, Y, W, H,
      (v, a, b) => Math.min(b, Math.max(a, v)), Math.hypot, Math.min, Math.abs, (a, b) => (a <= b ? 1 : 0), (a, b) => (a >= b ? 1 : 0));
    const m = E.maskExpr({ shape: 'ellipse', x: 0.5, y: 0.5, w: 0.5, h: 0.5, feather: 0.01, invert: false });
    expect(ev(m, 50, 50)).toBe(1);
    expect(ev(m, 5, 5)).toBe(0);
    const r = E.maskExpr({ shape: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.5, feather: 0.01, invert: true });
    expect(ev(r, 50, 50)).toBe(0);
    expect(ev(r, 2, 2)).toBe(1);
    const c = E.cropExpr({ l: '0.1', r: '0', t: '0', b: '0.2' });
    expect(ev(c, 5, 50)).toBe(0);
    expect(ev(c, 50, 50)).toBe(1);
    expect(ev(c, 50, 90)).toBe(0);
    expect(ev(E.transitionAlpha('wiperight', '0.5'), 40, 10)).toBe(1);
    expect(ev(E.transitionAlpha('wiperight', '0.5'), 60, 10)).toBe(0);
    expect(ev(E.transitionAlpha('circleopen', '0.1'), 50, 50)).toBe(1);
    expect(ev(E.transitionAlpha('circleopen', '0.1'), 0, 0)).toBe(0);
    expect(E.transitionAlpha('fade', '1')).toBeNull();
    expect(E.transitionMotion('spin', 'p').rotation).toContain('180');
  });

  it('builds the audio mixer filters and loudness targets', () => {
    const a = E.normalizeAudioFx({ pan: -0.5, eq: { low: 3, mid: 0, high: -2 }, comp: { threshold: -20 }, nr: 0.5 });
    const f = E.audioFxFilters(a);
    expect(f[0]).toBe('afftdn=nr=23:nf=-40');
    expect(f[1]).toBe('bass=g=3:f=120:w=0.7');
    expect(f[2]).toBe('treble=g=-2:f=6000:w=0.7');
    expect(f[3]).toMatch(/^acompressor=threshold=0\.1:ratio=3/);
    expect(f[4]).toBe('pan=stereo|c0=1*c0|c1=0.5*c1');
    expect(E.loudnessFilter('youtube')).toBe('loudnorm=I=-14:TP=-1.5:LRA=11');
    expect(E.loudnessFilter(-23)).toBe('loudnorm=I=-23:TP=-1.5:LRA=11');
    expect(E.loudnessFilter('nope')).toBeNull();
  });

  it('finds GPU encoders, tests them and falls back to the CPU', () => {
    const list = ' V....D libx264  H.264\n V....D h264_nvenc  NVIDIA\n V....D h264_amf  AMD\n V....D h264_vaapi VAAPI\n';
    expect(E.listedGpuEncoders(list, 'win32')).toEqual(['nvenc', 'amf']);
    expect(E.listedGpuEncoders(list, 'linux')).toEqual(['nvenc', 'vaapi']);
    expect(E.encoderTestArgs('nvenc')).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-f', 'null']));
    expect(E.encoderTestArgs('vaapi')).toEqual(expect.arrayContaining(['-vaapi_device']));
    expect(E.pickEncoder({ want: 'auto', working: ['amf'] })).toEqual({ id: 'amf', codec: 'h264_amf', gpu: true });
    expect(E.pickEncoder({ want: 'nvenc', working: [] })).toEqual({ id: 'cpu', codec: 'libx264', gpu: false, fallback: true });
    expect(E.encoderArgs('h264_nvenc', { vbr: 5000 })).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-b:v', '5000k']));
  });
});

describe('keyframe curves', () => {
  it('evaluates ease in, ease out and bezier curves', () => {
    expect(bezierAt([0, 0, 1, 1], 0.5)).toBeCloseTo(0.5, 2);
    expect(bezierAt([0.42, 0, 1, 1], 0.5)).toBeLessThan(0.5);
    const keys = [{ t: 0, v: 0, ease: 'easein' }, { t: 1, v: 10 }];
    expect(valueAt(keys, 0.5, 0)).toBeCloseTo(2.5);
    expect(valueAt([{ t: 0, v: 0, ease: 'easeout' }, { t: 1, v: 10 }], 0.5, 0)).toBeCloseTo(7.5);
    const p = normalizeProject({ ...createProject(), clips: [] });
    expect(p.tracks.length).toBe(3);
  });

  it('turns curves into linear pieces the expression follows', () => {
    const e = keyExpr([{ t: 0, v: 0, ease: 'bezier', b: [0.42, 0, 0.58, 1] }, { t: 2, v: 1 }], 0, 't');
    const js = (expr, t) => Function('t', 'lt', 'iff', `return ${expr.replace(/if\(/g, 'iff(')};`)(t, (a, b) => a < b, (c, a, b) => (c ? a : b));
    expect(js(e, 1)).toBeCloseTo(0.5, 1);
    expect(js(e, 0.25)).toBeLessThan(0.125);
    expect(js(e, 3)).toBe(1);
  });

  it('keeps keyframes on crop and color values', () => {
    const { p, video } = base();
    const q = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 4, transform: { cropL: 0.2 }, keyframes: { blur: [{ t: 0, v: 0 }, { t: 2, v: 0.5 }], cropL: [{ t: 0, v: 0 }, { t: 1, v: 0.3 }], saturation: [{ t: 0, v: 1 }, { t: 2, v: 0 }] } });
    const c = q.clips[0];
    expect(c.transform.cropL).toBe(0.2);
    expect(Object.keys(c.keyframes).sort()).toEqual(['blur', 'cropL', 'saturation']);
  });
});

describe('pro edits', () => {
  it('ripple trims and moves what follows', () => {
    const { p } = two();
    const q = X.rippleTrim(p, 'clp_aaaa01', 'end', -1);
    expect(clipLength(q.clips[0])).toBe(3);
    expect(q.clips[1].start).toBe(3);
    const r = X.rippleTrim(p, 'clp_aaaa01', 'start', 5);
    expect(r.clips[0].in).toBe(0); // only as far as the source goes
  });

  it('rolls the cut between two clips', () => {
    const { p } = two();
    const q = X.rollEdit(p, 'clp_aaaa01', 0.5, { med_vid001: 10 });
    expect(clipEnd(q.clips[0])).toBe(4.5);
    expect(q.clips[1].start).toBe(4.5);
    expect(q.clips[1].in).toBe(2.5);
    expect(clipEnd(q.clips[1])).toBe(8);
    expect(() => X.rollEdit(p, 'clp_bbbb01', 1)).toThrow(/no clip right after/);
  });

  it('slips and slides', () => {
    const { p } = two();
    const s = X.slipEdit(p, 'clp_bbbb01', 1, 20);
    expect([s.clips[1].in, s.clips[1].out, s.clips[1].start]).toEqual([3, 7, 4]);
    expect(X.slipEdit(p, 'clp_aaaa01', -5).clips[0].in).toBe(0);
    let q = addClip(p, { id: 'clp_cccc01', kind: 'video', track: p.tracks[1].id, media: 'med_vid001', start: 8, in: 2, out: 4 });
    q = X.slideEdit(q, 'clp_bbbb01', -1, { med_vid001: 10, med_vid002: 20 });
    const [a, b, c] = ['clp_aaaa01', 'clp_bbbb01', 'clp_cccc01'].map((id) => q.clips.find((x) => x.id === id));
    expect(clipEnd(a)).toBe(3);
    expect(b.start).toBe(3);
    expect([c.start, c.in, clipEnd(c)]).toEqual([7, 1, 10]);
    const stuck = X.slideEdit(addClip(p, { id: 'clp_dddd01', kind: 'video', track: p.tracks[1].id, media: 'med_vid001', start: 8, in: 0, out: 2 }), 'clp_bbbb01', -1, { med_vid001: 10 });
    expect(stuck.clips.find((x) => x.id === 'clp_bbbb01').start).toBe(4); // the clip after has no source before its in point
  });

  it('groups, markers and regions', () => {
    const { p } = two();
    const g = X.groupClips(p, ['clp_aaaa01', 'clp_bbbb01']);
    expect(X.groupOf(g, 'clp_aaaa01').length).toBe(2);
    const moved = X.moveClipsBy(g, X.groupOf(g, 'clp_aaaa01'), 2);
    expect(moved.clips.map((c) => c.start)).toEqual([2, 6]);
    expect(X.ungroupClips(g, ['clp_bbbb01']).clips.every((c) => !c.group)).toBe(true);
    let m = X.addMarker(p, 3, 'here');
    m = X.addRegion(m, 1, 2.5, 'intro');
    expect(normalizeProject(m).regions).toEqual([{ s: 1, e: 2.5, label: 'intro', color: '#5b8def' }]);
    expect(X.nextStop(m, 0.5, 1)).toBe(1);
    expect(X.nextStop(m, 3.5, -1)).toBe(3);
    expect(X.removeRegion(m, 0).regions).toBeUndefined();
  });

  it('nests clips into a sequence and back', () => {
    const { p } = two();
    const n = X.nestClips(p, ['clp_aaaa01', 'clp_bbbb01'], 'Scene');
    const norm = normalizeProject(n);
    expect(norm.clips.length).toBe(1);
    const nc = norm.clips[0];
    expect(nc.kind).toBe('nest');
    expect(clipLength(nc)).toBe(8);
    expect(Object.keys(norm.nested)).toEqual([nc.nest]);
    expect(mediaUsed(norm).sort()).toEqual(['med_vid001', 'med_vid002']);
    const flat = X.flattenNested(norm);
    expect(flat.clips.map((c) => [c.start, c.media]).sort()).toEqual([[0, 'med_vid001'], [4, 'med_vid002']]);
    expect(flat.tracks.length).toBe(norm.tracks.length + 1);
    const back = X.unnestClip(norm, nc.id);
    expect(back.clips.length).toBe(2);
    expect(back.clips.map((c) => c.start).sort()).toEqual([0, 4]);
    expect(back.nested).toBeUndefined();
  });

  it('splits the sound off and makes J and L cuts', () => {
    const { p } = two();
    const d = X.detachAudio(p, 'clp_bbbb01');
    const v = d.clips.find((c) => c.id === 'clp_bbbb01');
    const a = d.clips.find((c) => c.kind === 'audio');
    expect(v.muted).toBe(true);
    expect(a.link).toBe(v.link);
    expect([a.start, a.in, a.out]).toEqual([4, 2, 6]);
    const j = X.jlCut(d, 'clp_bbbb01', { lead: 1, lag: 0.5 }, 20);
    const ja = j.clips.find((c) => c.kind === 'audio');
    expect([ja.start, ja.in, ja.out]).toEqual([3, 1, 6.5]);
    expect(X.groupOf(j, 'clp_bbbb01').length).toBe(2);
    expect(() => X.jlCut(p, 'clp_aaaa01', { lead: 1 })).toThrow(/split the sound/);
  });

  it('ramps speed in steps and reverses', () => {
    const { p } = two();
    const r = X.speedRamp(p, 'clp_aaaa01', { from: 1, to: 2, steps: 4 });
    const parts = r.clips.filter((c) => c.media === 'med_vid001');
    expect(parts.length).toBe(4);
    expect(parts[0].speed).toBeLessThan(parts[3].speed);
    expect(parts[3].out).toBe(5);
    const end = clipEnd(parts[3]);
    expect(r.clips.find((c) => c.id === 'clp_bbbb01').start).toBeCloseTo(end, 2);
    const rev = X.toggleReverse(p, 'clp_aaaa01');
    expect(rev.clips[0].reverse).toBe(true);
  });

  it('title templates and picture in picture', () => {
    const { p, text, video } = base();
    let q = addClip(p, { id: 'clp_text01', kind: 'text', track: text, start: 0, out: 2, text: { value: 'Hi' } });
    q = X.applyTitleTemplate(q, 'clp_text01', 'lower_third');
    expect(q.clips[0].text).toMatchObject({ align: 'left', box: true, value: 'Hi' });
    q = addClip(q, { id: 'clp_vvvv01', kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 2 });
    q = X.pictureInPicture(q, 'clp_vvvv01', 'top_left', 0.3);
    expect(q.clips[1].transform).toMatchObject({ scale: 0.3, x: -0.32, y: -0.32 });
  });
});

describe('the render graph of the pro core', () => {
  it('compiles effects, masks, crop, chroma, glow and blur keyframes', () => {
    const { p, video } = base();
    const q = addClip(p, {
      kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 4, transform: { cropT: 0.1 },
      fx: { glow: 0.5, curves: 'vintage', mask: { shape: 'ellipse' }, chroma: { color: '#00ff00' } },
      keyframes: { blur: [{ t: 0, v: 0 }, { t: 2, v: 0.5 }], saturation: [{ t: 0, v: 1 }, { t: 2, v: 0 }] }
    });
    const r = buildRenderArgs(q, opts());
    expect(r.graph).toContain('curves=preset=vintage');
    expect(r.graph).toMatch(/eq=brightness='0':contrast='1':saturation='if\(/);
    expect(r.graph).toMatch(/sendcmd=c='0 gblur@bk0 sigma 0;0\.1 gblur@bk0 sigma 0\.6;/);
    expect(r.graph).toContain('gblur@bk0=sigma=0');
    expect(r.graph).toMatch(/split\[v0g0a\]\[v0g0b\];\[v0g0b\]gblur=sigma=23\[v0g0c\];\[v0g0a\]\[v0g0c\]blend=all_mode=screen:all_opacity=0\.55\[v0g0d\];\[v0g0d\]/);
    expect(r.graph).toContain('chromakey=0x00ff00:0.12:0.06');
    expect(r.graph).toMatch(/geq=lum='lum\(X,Y\)'.*a='alpha\(X,Y\)\*\(gte\(X,\(0\)\*W\).*\*clip\(\(1-hypot/);
  });

  it('compiles mask transitions, zoom and spin', () => {
    const { p, video } = base();
    let q = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 4 });
    q = addClip(q, { kind: 'video', track: video, media: 'med_vid002', start: 4, in: 0, out: 4, transition: { type: 'circleopen', duration: 1 } });
    const r = buildRenderArgs(q, opts());
    expect(r.graph).toMatch(/a='alpha\(X,Y\)\*if\(gte\(\(T\+0\),1\),1,lte\(hypot\(X-W\/2,Y-H\/2\),hypot\(W,H\)\/2\*\(clip\(\(T\+0\)\/1,0,1\)\)\)\)'/);
    expect(r.args.join(' ')).toContain('-ss 0 -t 5 -i /m/v.mp4'); // the clip before lasts into the transition
    const s = updateClip(q, q.clips[1].id, { transition: { type: 'spin', duration: 1 } });
    const r2 = buildRenderArgs(s, opts());
    expect(r2.graph).toMatch(/rotate=a='\(0\+\(1-\(clip\(\(t\+0\)\/1,0,1\)\)\)\*180\)\*PI\/180'/);
  });

  it('compiles blend modes as a masked merge over what is under', () => {
    const { p, video } = base();
    let q = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 4 });
    q = { ...q, tracks: [{ ...q.tracks[0] }, { ...q.tracks[1] }, { ...q.tracks[2] }] };
    const top = { id: 'trk_top001', kind: 'video', name: '' };
    q = normalizeProject({ ...q, tracks: [top, ...q.tracks] });
    q = addClip(q, { kind: 'video', track: 'trk_top001', media: 'med_vid002', start: 0, in: 0, out: 4, fx: { blend: 'multiply' } });
    const r = buildRenderArgs(q, opts());
    expect(r.graph).toContain('alphaextract');
    expect(r.graph).toContain('blend=all_mode=multiply');
    expect(r.graph).toContain('maskedmerge,format=yuv420p');
  });

  it('reverses, stabilizes with a motion file and reads nested sequences', () => {
    const { p, video } = base();
    let q = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 2, out: 6, reverse: true });
    let r = buildRenderArgs(q, opts({ range: { from: 1, to: 4 } }));
    expect(r.args.join(' ')).toContain('-ss 2 -t 3 -i /m/v.mp4');
    expect(r.graph).toContain('reverse,setpts=PTS-STARTPTS');
    expect(r.graph).toContain('areverse,asetpts');
    q = addClip(p, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 2, out: 6, fx: { stabilize: true } });
    const key = stabKey(q.clips[0]);
    r = buildRenderArgs(q, opts({ stab: { [key]: '/tmp/m.trf' }, range: { from: 1, to: 4 } }));
    expect(r.args.join(' ')).toContain('-ss 2 -t 4 -i /m/v.mp4');
    expect(r.graph).toContain("vidstabtransform=input='/tmp/m.trf'");
    expect(r.graph).toContain('trim=start=1');
    expect(r.graph).toContain('[0:a]atrim=start=1,asetpts');
    r = buildRenderArgs(q, opts());
    expect(r.graph).not.toContain('vidstab');
    const n = normalizeProject({ ...p, nested: { seq_nest01: { tracks: [{ id: 'trk_in0001', kind: 'video' }], clips: [{ kind: 'video', track: 'trk_in0001', media: 'med_vid001', start: 0, in: 0, out: 4 }] } }, clips: [{ kind: 'nest', nest: 'seq_nest01', track: video, start: 0, in: 0, out: 4 }] });
    r = buildRenderArgs(n, opts());
    expect(r.args.join(' ')).toContain('-i /tmp/nest.mp4');
  });

  it('mixes tracks with pan, EQ, solo and loudness, and encodes on the GPU', () => {
    const { p, video, audio } = base();
    let q = addClip(p, { kind: 'audio', track: audio, media: 'med_aud001', start: 0, in: 0, out: 4, afx: { pan: 0.5 } });
    q = addClip(q, { kind: 'video', track: video, media: 'med_vid001', start: 0, in: 0, out: 4 });
    q = normalizeProject({ ...q, loudness: 'youtube', tracks: q.tracks.map((t) => (t.id === audio ? { ...t, afx: { eq: { low: 4 } } } : t)) });
    let r = buildRenderArgs(q, opts({ encoders: { h264: 'h264_nvenc', gpu: true } }));
    expect(r.graph).toContain('pan=stereo|c0=0.5*c0|c1=1*c1,bass=g=4');
    expect(r.graph).toContain('loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,alimiter');
    expect(r.args).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc']));
    expect(r.warnings).toContain('gpu_encoder');
    const solo = normalizeProject({ ...q, tracks: [...q.tracks, { id: 'trk_solo01', kind: 'audio', solo: true }] });
    r = buildRenderArgs(solo, opts());
    expect(r.graph).not.toContain('pan=stereo');
    const va = buildRenderArgs(q, opts({ encoders: { h264: 'h264_vaapi', gpu: true } }));
    expect(va.args.slice(3, 5)).toEqual(['-vaapi_device', '/dev/dri/renderD128']);
    expect(va.graph).toContain('format=nv12,hwupload[vout]');
  });
});

describe('scopes', () => {
  const px = (list) => new Uint8ClampedArray(list.flatMap(([r, g, b]) => [r, g, b, 255]));
  it('histogram, waveform and vectorscope', () => {
    const d = px([[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 0, 0]]);
    const h = SC.histogram(d);
    expect(h.n).toBe(4);
    expect(h.y[0]).toBe(2);
    expect(h.y[255]).toBe(1);
    expect(h.r[255]).toBe(2);
    const ex = SC.exposure(h);
    expect(ex.crushed).toBe(0.5);
    const w = SC.waveform(d, 2, 2, { columns: 2, levels: 4 });
    expect(w.grid[0 * 4 + 0]).toBe(2); // left column: black and black
    expect(w.grid[1 * 4 + 3]).toBe(1); // right column: white at the top level
    const v = SC.vectorscope(px([[128, 128, 128]]), { size: 64 });
    expect(v.grid[32 * 64 + 32]).toBe(1);
    expect(SC.vectorAngle(255, 0, 0)).toBeGreaterThan(90);
    expect(SC.vectorAngle(255, 0, 0)).toBeLessThan(120);
  });
});

describe('shortcuts', () => {
  it('maps keys per preset', () => {
    expect(K.keyName({ key: 'K', ctrlKey: true })).toBe('ctrl+k');
    expect(K.keyName({ key: 'Delete', shiftKey: true })).toBe('shift+delete');
    expect(K.actionFor('premiere', 'ctrl+k')).toBe('split');
    expect(K.actionFor('hivedesk', 's')).toBe('split');
    expect(K.actionFor('resolve', 'b')).toBe('split');
    expect(K.actionFor('vegas', 'ctrl+k', { 'ctrl+k': 'marker' })).toBe('marker');
    expect(K.keysFor('premiere', 'split').sort()).toEqual(['c', 'ctrl+k']);
    for (const preset of Object.values(K.PRESETS)) for (const a of Object.values(preset)) expect(K.ACTIONS).toContain(a);
  });
});
