// The video editor's project model: normalizing, keyframes, split, trim, move, ripple delete and cutting
// ranges out of a clip.
import { describe, it, expect } from 'vitest';
import {
  createProject, normalizeProject, addClip, updateClip, splitClip, trimClip, moveClip, rippleDelete, deleteClips, keepRanges,
  valueAt, setKeyframe, removeKeyframe, clipLength, clipEnd, projectDuration, clipsAt, snapPoints, snap, addTrack, trackFor, trackEnd, mediaUsed, mergeRanges, fits
} from '../../../src/video/studio/model.js';

function base() {
  let p = createProject({ width: 1920, height: 1080 });
  const [text, video, audio] = p.tracks.map((t) => t.id);
  p = addClip(p, { id: 'clp_aaaa1', kind: 'video', track: video, media: 'med_vid001', start: 0, in: 2, out: 6 });
  p = addClip(p, { id: 'clp_aaaa2', kind: 'image', track: video, media: 'med_img001', start: 4, out: 3 });
  p = addClip(p, { id: 'clp_aaaa3', kind: 'audio', track: audio, media: 'med_aud001', start: 0, in: 0, out: 10, duck: true });
  p = addClip(p, { id: 'clp_aaaa4', kind: 'text', track: text, start: 1, out: 2, text: { value: 'Hello' } });
  return { p, text, video, audio };
}

describe('project model', () => {
  it('creates a project with three tracks and fills every clip field', () => {
    const { p, video } = base();
    expect(p.tracks.map((t) => t.kind)).toEqual(['text', 'video', 'audio']);
    const v = p.clips.find((c) => c.id === 'clp_aaaa1');
    expect(v).toMatchObject({ kind: 'video', track: video, speed: 1, volume: 1, transform: { scale: 1, opacity: 1, fit: 'cover' }, color: { contrast: 1, lut: null } });
    expect(clipLength(v)).toBe(4);
    expect(projectDuration(p)).toBe(10);
    expect(mediaUsed(p).sort()).toEqual(['med_aud001', 'med_img001', 'med_vid001']);
  });

  it('clamps bad values and refuses clips without a known file or track', () => {
    const { p, video } = base();
    const n = normalizeProject({ ...p, width: 99999, fps: 500, clips: [{ kind: 'video', track: video, media: 'med_vid001', speed: 50, in: 0, out: 4, transform: { opacity: 3 }, color: { saturation: -1 } }] });
    expect(n.width).toBe(4096);
    expect(n.fps).toBe(60);
    expect(n.clips[0].speed).toBe(4);
    expect(n.clips[0].transform.opacity).toBe(1);
    expect(n.clips[0].color.saturation).toBe(0);
    expect(() => addClip(p, { kind: 'video', track: video, media: '../etc/passwd' })).toThrow(/media bin/);
    expect(() => addClip(p, { kind: 'video', track: 'trk_nope99', media: 'med_vid001' })).toThrow(/track/);
    expect(() => addClip(p, { kind: 'shader', track: video })).toThrow(/unknown clip kind/);
  });

  it('speed changes the length on the timeline', () => {
    const { p } = base();
    const n = updateClip(p, 'clp_aaaa1', { speed: 2 });
    expect(clipLength(n.clips[0])).toBe(2);
    expect(clipEnd(n.clips[0])).toBe(2);
  });

  it('interpolates keyframes: linear, ease and hold', () => {
    const keys = [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 10, ease: 'ease' }, { t: 4, v: 0, ease: 'hold' }, { t: 5, v: 7 }];
    expect(valueAt(keys, -1, 99)).toBe(0);
    expect(valueAt(keys, 1, 99)).toBe(5);
    expect(valueAt(keys, 3, 99)).toBe(5); // smoothstep at the middle is the middle
    expect(valueAt(keys, 2.5, 99)).toBeGreaterThan(8.4);
    expect(valueAt(keys, 4.5, 99)).toBe(0);
    expect(valueAt(keys, 9, 99)).toBe(7);
    expect(valueAt([], 1, 99)).toBe(99);
  });

  it('sets and removes keyframes on a clip', () => {
    const { p } = base();
    let c = setKeyframe(p.clips[0], 'scale', 1, 1.5);
    c = setKeyframe(c, 'scale', 0, 1);
    c = setKeyframe(c, 'scale', 1, 2);
    expect(c.keyframes.scale).toEqual([{ t: 0, v: 1, ease: 'linear' }, { t: 1, v: 2, ease: 'linear' }]);
    c = removeKeyframe(removeKeyframe(c, 'scale', 0), 'scale', 1);
    expect(c.keyframes.scale).toBeUndefined();
  });

  it('splits a clip with its source points, keyframes and fades', () => {
    let { p } = base();
    p = updateClip(p, 'clp_aaaa1', { fadeIn: 0.5, fadeOut: 0.5, transition: { type: 'fade', duration: 0.5 }, keyframes: { opacity: [{ t: 0, v: 0 }, { t: 4, v: 1 }] } });
    const n = splitClip(p, 'clp_aaaa1', 1);
    const [a, b] = n.clips.filter((c) => c.kind === 'video');
    expect(a).toMatchObject({ id: 'clp_aaaa1', start: 0, in: 2, out: 3, fadeIn: 0.5, fadeOut: 0 });
    expect(b).toMatchObject({ start: 1, in: 3, out: 6, fadeIn: 0, fadeOut: 0.5 });
    expect(b.transition).toBeUndefined();
    expect(a.keyframes.opacity.at(-1)).toEqual({ t: 1, v: 0.25, ease: 'linear' });
    expect(b.keyframes.opacity[0]).toEqual({ t: 0, v: 0.25, ease: 'linear' });
    expect(b.keyframes.opacity.at(-1).t).toBe(3);
    expect(() => splitClip(p, 'clp_aaaa1', 0)).toThrow(/outside/);
  });

  it('splits a title and its caption words', () => {
    let { p, text } = base();
    p = addClip(p, { id: 'clp_cap001', kind: 'text', track: text, start: 5, out: 2, caption: true, text: { value: 'a b', words: [{ w: 'a', s: 0, e: 0.8 }, { w: 'b', s: 1.2, e: 1.9 }] } });
    const n = splitClip(p, 'clp_cap001', 6);
    const caps = n.clips.filter((c) => c.caption);
    expect(caps.map((c) => [c.start, c.out])).toEqual([[5, 1], [6, 1]]);
    expect(caps[0].text.words.map((w) => w.w)).toEqual(['a']);
    expect(caps[1].text.words).toEqual([{ w: 'b', s: 0.2, e: 0.9 }]);
  });

  it('trims either edge without going past the source', () => {
    const { p } = base();
    let n = trimClip(p, 'clp_aaaa1', 'start', 1);
    expect(n.clips[0]).toMatchObject({ start: 1, in: 3, out: 6 });
    n = trimClip(p, 'clp_aaaa1', 'start', -5);
    expect(n.clips[0]).toMatchObject({ start: 0, in: 2 });
    n = trimClip(p, 'clp_aaaa1', 'end', 100, 8);
    expect(n.clips[0].out).toBe(8);
    n = trimClip(p, 'clp_aaaa2', 'start', 5);
    expect(n.clips[1]).toMatchObject({ start: 5, in: 0, out: 2 });
  });

  it('moves clips only to tracks of a fitting kind', () => {
    const { p, audio, text } = base();
    expect(moveClip(p, 'clp_aaaa2', { start: 8 }).clips[1].start).toBe(8);
    expect(() => moveClip(p, 'clp_aaaa2', { track: audio })).toThrow(/does not go/);
    expect(fits('text', 'text')).toBe(true);
    expect(fits('tone', 'audio')).toBe(true);
    expect(fits('image', 'text')).toBe(false);
    void text;
  });

  it('ripple delete closes the gap on the track, lift leaves it', () => {
    const { p } = base();
    const r = rippleDelete(p, ['clp_aaaa1']);
    expect(r.clips.find((c) => c.id === 'clp_aaaa2').start).toBe(0);
    expect(r.clips.find((c) => c.id === 'clp_aaaa3').start).toBe(0);
    const all = rippleDelete(p, ['clp_aaaa1'], { allTracks: true });
    expect(all.clips.find((c) => c.id === 'clp_aaaa4').start).toBe(1); // before the cut point: stays
    const lift = deleteClips(p, ['clp_aaaa1']);
    expect(lift.clips.find((c) => c.id === 'clp_aaaa2').start).toBe(4);
  });

  it('ripple never makes clips overlap', () => {
    let { p, video } = base();
    p = addClip(p, { id: 'clp_aaaa5', kind: 'image', track: video, media: 'med_img001', start: 7, out: 1 });
    const r = rippleDelete(p, ['clp_aaaa2']); // the image at 4..7 is gone, the video ends at 4
    expect(r.clips.find((c) => c.id === 'clp_aaaa5').start).toBe(4);
  });

  it('keeps ranges of a clip, packed, and pulls the clips after it', () => {
    let { p, video } = base();
    p = moveClip(p, 'clp_aaaa2', { start: 4 });
    const n = keepRanges(p, 'clp_aaaa1', [{ s: 2, e: 3 }, { s: 4.5, e: 6 }]);
    const parts = n.clips.filter((c) => c.kind === 'video');
    expect(parts.map((c) => [c.start, c.in, c.out])).toEqual([[0, 2, 3], [1, 4.5, 6]]);
    expect(n.clips.find((c) => c.id === 'clp_aaaa2').start).toBe(2.5);
    expect(n.clips.find((c) => c.id === 'clp_aaaa3').start).toBe(0); // other track untouched
    expect(() => keepRanges(p, 'clp_aaaa1', [{ s: 0, e: 1 }])).toThrow(/nothing/);
    void video;
  });

  it('keeps ranges of a tone clip and carries its gaps', () => {
    let { p, audio } = base();
    p = addClip(p, { id: 'clp_tone01', kind: 'tone', track: audio, start: 10, out: 4, gaps: [{ s: 1, e: 3 }] });
    const n = keepRanges(p, 'clp_tone01', [{ s: 0, e: 1.1 }, { s: 2.9, e: 4 }]);
    const t = n.clips.filter((c) => c.kind === 'tone');
    expect(t.map((c) => [c.start, c.out])).toEqual([[10, 1.1], [11.1, 1.1]]);
    expect(projectDuration(n)).toBe(12.2);
  });

  it('finds clips at a time, top track first, and snap points', () => {
    const { p } = base();
    expect(clipsAt(p, 1.5).map((c) => c.id)).toEqual(['clp_aaaa4', 'clp_aaaa1', 'clp_aaaa3']);
    const pts = snapPoints(p);
    expect(pts).toEqual(expect.arrayContaining([0, 1, 3, 4, 7, 10]));
    expect(snap(pts, 3.93, 0.1)).toBe(4);
    expect(snap(pts, 5.5, 0.1)).toBe(5.5);
  });

  it('adds tracks and finds one for a clip kind', () => {
    let { p } = base();
    p = addTrack(p, 'video');
    expect(p.tracks[0].kind).toBe('video');
    const r = trackFor(createProject(), 'tone');
    expect(r.project.tracks.find((t) => t.id === r.track).kind).toBe('audio');
    expect(trackEnd(p, p.tracks.find((t) => t.kind === 'audio').id)).toBe(10);
    expect(mergeRanges([{ s: 3, e: 4 }, { s: 0, e: 1 }, { s: 0.5, e: 2 }])).toEqual([{ s: 0, e: 2 }, { s: 3, e: 4 }]);
  });
});
