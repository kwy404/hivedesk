// The video editor's project: tracks, clips, keyframes, color and text, and the edits made on it (split, trim,
// move, ripple delete, cut ranges out of a clip). Pure and import free, so the editor window uses this same file
// (served at /api/studio/lib/model.js) and what the window shows is what the render uses.
//
// Times are seconds. A clip sits on the timeline at `start` and plays its source from `in` to `out` at `speed`,
// so it lasts (out - in) / speed on the timeline. Pictures, titles, color mattes and tones have no source
// length: in is 0 and out is how long they last. Keyframe times are seconds from the clip's own start.
// A nested sequence (kind 'nest') plays another timeline kept inside the project (p.nested[id]) like a video.
// The pro fields (effects.js: blur, glow, curves, levels, wheels, HSL, white balance, chroma key, masks, blend
// modes; per clip and per track audio fx) are kept only when they are on.
import { normalizeProFx, normalizeAudioFx, MASK_TRANSITIONS, LOUDNESS_TARGETS } from './effects.js';

export const TRACK_KINDS = ['video', 'image', 'audio', 'text'];
export const CLIP_KINDS = ['video', 'image', 'audio', 'text', 'color', 'tone', 'nest'];
export const VISUAL = new Set(['video', 'image', 'color', 'nest']);
export const AUDIBLE = new Set(['video', 'audio', 'tone', 'nest']);
/** Clip kinds that play a source with its own length (in and out are source times). */
export const SOURCED = new Set(['video', 'audio', 'nest']);
export const TRANSFORM_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'];
export const CROP_PROPS = ['cropL', 'cropR', 'cropT', 'cropB'];
export const COLOR_PROPS = ['brightness', 'contrast', 'saturation'];
export const KEY_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume', ...CROP_PROPS, ...COLOR_PROPS, 'hue', 'blur'];
export const EASES = ['linear', 'ease', 'hold', 'easein', 'easeout', 'bezier'];
export const TRANSITIONS = ['fade', 'fadeblack', 'slideleft', 'slideright', 'slideup', 'slidedown', 'zoomin', ...MASK_TRANSITIONS];
export const TEXT_ANIMS = ['none', 'fade', 'pop', 'slide', 'typewriter'];
export const CAPTION_STYLES = ['line', 'words', 'pop'];
export const GRADE_LOOKS = ['none', 'cinema', 'warm', 'cool', 'bw', 'vintage'];
export const ID_RE = /^[a-z]{2,4}_[a-z0-9]{4,40}$/;
export const MEDIA_RE = /^med_[a-z0-9]{6,40}$/;
export const NEST_RE = /^seq_[a-z0-9]{4,40}$/;
export const MAX_CLIPS = 2000;
export const MAX_TRACKS = 200;
export const MAX_NEST_DEPTH = 4;
export const MAX_SECONDS = 4 * 3600;

const DEFAULT_TRANSFORM = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'cover', focusX: 0.5, focusY: 0.5, cropL: 0, cropR: 0, cropT: 0, cropB: 0 };
const DEFAULT_COLOR = { brightness: 0, contrast: 1, saturation: 1, temperature: 0, lut: null };
const DEFAULT_TEXT = { value: '', size: 0.07, color: '#ffffff', box: false, boxColor: '#000000', boxOpacity: 0.55, x: 0.5, y: 0.5, align: 'center', bold: true, anim: 'fade', style: 'line', words: null };
const LIMITS = {
  x: [-2, 2], y: [-2, 2], scale: [0.05, 10], rotation: [-3600, 3600], opacity: [0, 1], volume: [0, 4],
  cropL: [0, 0.49], cropR: [0, 0.49], cropT: [0, 0.49], cropB: [0, 0.49], brightness: [-1, 1], contrast: [0, 3], saturation: [0, 3], hue: [-180, 180], blur: [0, 1]
};
const ONE = new Set(['scale', 'opacity', 'volume', 'contrast', 'saturation']);

const num = (v, d, lo = -Infinity, hi = Infinity) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const r3 = (v) => Math.round(v * 1000) / 1000;
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);
const str = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, max);
const clone = (x) => JSON.parse(JSON.stringify(x));

let seq = 0;
/** A short unique id with a prefix (clp_, trk_, prj_). */
export function newId(prefix) {
  seq = (seq + 1) % 1679616;
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36).padStart(4, '0')}${Math.floor(Math.random() * 1679616).toString(36)}`;
}

/** How long a clip lasts on the timeline. */
export const clipLength = (c) => r3((c.out - c.in) / (c.speed || 1));
export const clipEnd = (c) => r3(c.start + clipLength(c));

/** The project's length: the end of its last clip. */
export function projectDuration(p) {
  let end = 0;
  for (const c of p.clips || []) end = Math.max(end, clipEnd(c));
  return r3(end);
}

function normKeys(list, prop) {
  if (!Array.isArray(list)) return [];
  const [lo, hi] = LIMITS[prop];
  const out = list
    .map((k) => {
      const ease = EASES.includes(k?.ease) ? k.ease : 'linear';
      const out = { t: r3(num(k?.t, 0, 0, MAX_SECONDS)), v: num(k?.v, ONE.has(prop) ? 1 : 0, lo, hi), ease };
      if (ease === 'bezier') {
        const b = Array.isArray(k.b) ? k.b : [0.42, 0, 0.58, 1];
        out.b = [num(b[0], 0.42, 0, 1), num(b[1], 0, -2, 3), num(b[2], 0.58, 0, 1), num(b[3], 1, -2, 3)].map(r3);
      }
      return out;
    })
    .sort((a, b) => a.t - b.t);
  return out.filter((k, i) => i === 0 || k.t !== out[i - 1].t).slice(0, 200);
}

function normWords(words, length) {
  if (!Array.isArray(words)) return null;
  const out = [];
  for (const w of words.slice(0, 400)) {
    const text = str(w?.w, 60).trim();
    if (!text) continue;
    const s = r3(num(w?.s, 0, 0, length));
    out.push({ w: text, s, e: r3(num(w?.e, s, s, length)) });
  }
  return out.length ? out : null;
}

/** A clip with every field present and in range (unknown fields dropped). */
export function normalizeClip(c, trackIds) {
  const kind = CLIP_KINDS.includes(c?.kind) ? c.kind : null;
  if (!kind) throw Object.assign(new Error(`unknown clip kind ${c?.kind}`), { code: 'bad_request' });
  const track = trackIds ? (trackIds.has(c.track) ? c.track : null) : String(c.track || '');
  if (!track) throw Object.assign(new Error('a clip is on a track that does not exist'), { code: 'bad_request' });
  const hasSource = SOURCED.has(kind);
  const speed = hasSource ? num(c.speed, 1, 0.25, 4) : 1;
  const inP = hasSource ? r3(num(c.in, 0, 0, MAX_SECONDS)) : 0;
  let out = r3(num(c.out, inP + 4, 0, MAX_SECONDS));
  if (out - inP < 0.04) out = r3(inP + 0.04);
  const length = (out - inP) / speed;
  const clip = {
    id: ID_RE.test(String(c.id || '')) ? c.id : newId('clp'), kind, track,
    start: r3(num(c.start, 0, 0, MAX_SECONDS)), in: inP, out, speed: r3(speed),
    name: str(c.name, 120)
  };
  if (kind === 'video' || kind === 'image' || kind === 'audio') {
    if (!MEDIA_RE.test(String(c.media || ''))) throw Object.assign(new Error('a clip points to a file that is not in the media bin'), { code: 'bad_request' });
    clip.media = c.media;
  }
  if (kind === 'nest') {
    if (!NEST_RE.test(String(c.nest || ''))) throw Object.assign(new Error('a nested sequence clip without its sequence'), { code: 'bad_request' });
    clip.nest = c.nest;
  }
  if (/^grp_[a-z0-9]{4,40}$/.test(String(c.group || ''))) clip.group = c.group;
  if (/^lnk_[a-z0-9]{4,40}$/.test(String(c.link || ''))) clip.link = c.link;
  if (SOURCED.has(kind) && c.reverse) clip.reverse = true;
  if (VISUAL.has(kind)) {
    const t = { ...DEFAULT_TRANSFORM, ...(c.transform || {}) };
    clip.transform = {
      x: num(t.x, 0, -2, 2), y: num(t.y, 0, -2, 2), scale: num(t.scale, 1, 0.05, 10), rotation: num(t.rotation, 0, -3600, 3600),
      opacity: num(t.opacity, 1, 0, 1), fit: t.fit === 'contain' ? 'contain' : 'cover', focusX: num(t.focusX, 0.5, 0, 1), focusY: num(t.focusY, 0.5, 0, 1)
    };
    for (const k of CROP_PROPS) { const v = num(t[k], 0, 0, 0.49); if (v) clip.transform[k] = v; }
    const k = { ...DEFAULT_COLOR, ...(c.color || {}) };
    clip.color = {
      brightness: num(k.brightness, 0, -1, 1), contrast: num(k.contrast, 1, 0, 3), saturation: num(k.saturation, 1, 0, 3),
      temperature: num(k.temperature, 0, -100, 100), lut: MEDIA_RE.test(String(k.lut || '')) ? k.lut : null
    };
    if (kind === 'color') clip.fill = hex(c.fill, '#000000');
    else {
      // effects: stabilize (video), sharpen and upscale, a color key (plain background removal), a look
      const f = c.fx || {};
      const key = f.key && hex(f.key.color, null) ? { color: hex(f.key.color, null), similarity: num(f.key.similarity, 0.2, 0.01, 0.6), blend: num(f.key.blend, 0.08, 0, 0.5) } : null;
      const pro = normalizeProFx(f);
      const fx = { stabilize: kind === 'video' && !!f.stabilize, sharpen: num(f.sharpen, 0, 0, 1), upscale: !!f.upscale, key, grade: GRADE_LOOKS.includes(f.grade) ? f.grade : 'none', ...pro };
      if (fx.stabilize || fx.sharpen || fx.upscale || fx.key || fx.grade !== 'none' || Object.keys(pro).length) clip.fx = fx;
    }
  }
  if (kind === 'text') {
    const t = { ...DEFAULT_TEXT, ...(c.text || {}) };
    clip.text = {
      value: str(t.value, 600), size: num(t.size, 0.07, 0.015, 0.4), color: hex(t.color, '#ffffff'), box: !!t.box, boxColor: hex(t.boxColor, '#000000'),
      boxOpacity: num(t.boxOpacity, 0.55, 0, 1), x: num(t.x, 0.5, 0, 1), y: num(t.y, 0.5, 0, 1), align: ['left', 'center', 'right'].includes(t.align) ? t.align : 'center',
      bold: t.bold !== false, anim: TEXT_ANIMS.includes(t.anim) ? t.anim : 'fade', style: CAPTION_STYLES.includes(t.style) ? t.style : 'line', words: normWords(t.words, length)
    };
    if (c.caption) clip.caption = true;
  }
  if (AUDIBLE.has(kind)) {
    clip.volume = num(c.volume, 1, 0, 4);
    clip.fadeIn = r3(num(c.fadeIn, 0, 0, length));
    clip.fadeOut = r3(num(c.fadeOut, 0, 0, length));
    clip.muted = !!c.muted;
    clip.duck = !!c.duck;
    if (kind === 'tone') { clip.frequency = num(c.frequency, 440, 20, 20000); clip.gaps = normGaps(c.gaps, length); }
    const afx = normalizeAudioFx(c.afx || {});
    if (Object.keys(afx).length) clip.afx = afx;
  }
  if (c.transition && TRANSITIONS.includes(c.transition.type) && kind !== 'audio' && kind !== 'tone') {
    clip.transition = { type: c.transition.type, duration: r3(num(c.transition.duration, 0.5, 0.1, Math.min(3, length / 2))) };
  }
  const keys = {};
  for (const p of KEY_PROPS) {
    if (p === 'volume' ? !AUDIBLE.has(kind) : !VISUAL.has(kind) && !(kind === 'text' && TRANSFORM_PROPS.includes(p))) continue;
    const k = normKeys(c.keyframes?.[p], p).filter((x) => x.t <= length + 1e-6);
    if (k.length) keys[p] = k;
  }
  clip.keyframes = keys;
  return clip;
}

function normGaps(gaps, length) {
  if (!Array.isArray(gaps)) return [];
  return gaps.slice(0, 50).map((g) => ({ s: r3(num(g?.s, 0, 0, length)), e: r3(num(g?.e, 0, 0, length)) })).filter((g) => g.e > g.s);
}

/** A new empty project: one video, one text and one audio track. */
export function createProject({ name = '', width = 1920, height = 1080, fps = 30, preset = 'youtube' } = {}) {
  const now = new Date().toISOString();
  return normalizeProject({
    v: 1, id: newId('prj'), name: name || '', createdAt: now, updatedAt: now, width, height, fps, preset, background: '#000000',
    tracks: [{ id: newId('trk'), kind: 'text', name: '' }, { id: newId('trk'), kind: 'video', name: '' }, { id: newId('trk'), kind: 'audio', name: '' }],
    clips: [], markers: []
  });
}

/** The project with every field present and in range; throws bad_request on clips that cannot be fixed. */
export function normalizeProject(p, depth = 0) {
  if (!p || typeof p !== 'object') throw Object.assign(new Error('not a project'), { code: 'bad_request' });
  const even = (v, d, lo, hi) => Math.round(num(v, d, lo, hi) / 2) * 2;
  const tracks = (Array.isArray(p.tracks) ? p.tracks : []).slice(0, MAX_TRACKS).map((t) => ({
    id: ID_RE.test(String(t?.id || '')) ? t.id : newId('trk'), kind: TRACK_KINDS.includes(t?.kind) ? t.kind : 'video', name: str(t?.name, 60),
    muted: !!t?.muted, hidden: !!t?.hidden, locked: !!t?.locked, volume: num(t?.volume, 1, 0, 4),
    ...(t?.solo ? { solo: true } : {}), ...(() => { const a = normalizeAudioFx(t?.afx || {}); return Object.keys(a).length ? { afx: a } : {}; })()
  }));
  if (!tracks.length) tracks.push({ id: newId('trk'), kind: 'video', name: '', muted: false, hidden: false, locked: false, volume: 1 });
  const ids = new Set(tracks.map((t) => t.id));
  const nested = normalizeNested(p.nested, depth);
  const clips = (Array.isArray(p.clips) ? p.clips : []).slice(0, MAX_CLIPS).map((c) => normalizeClip(c, ids)).filter((c) => c.kind !== 'nest' || nested[c.nest]);
  const seen = new Set();
  for (const c of clips) { if (seen.has(c.id)) c.id = newId('clp'); seen.add(c.id); }
  const extra = {};
  if (Object.keys(nested).length) extra.nested = nested;
  const regions = (Array.isArray(p.regions) ? p.regions : []).slice(0, 300).map((r) => ({ s: r3(num(r?.s, 0, 0, MAX_SECONDS)), e: r3(num(r?.e, 0, 0, MAX_SECONDS)), label: str(r?.label, 80), color: hex(r?.color, '#5b8def') })).filter((r) => r.e - r.s >= 0.04);
  if (regions.length) extra.regions = regions;
  if (p.loudness !== undefined && p.loudness !== null && (LOUDNESS_TARGETS[p.loudness] !== undefined || Number.isFinite(Number(p.loudness)))) extra.loudness = LOUDNESS_TARGETS[p.loudness] !== undefined ? p.loudness : Math.max(-36, Math.min(-6, Number(p.loudness)));
  if (['cpu', 'auto', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'vaapi'].includes(p.encoder)) extra.encoder = p.encoder;
  return {
    ...extra,
    v: 1, id: ID_RE.test(String(p.id || '')) ? p.id : newId('prj'), name: str(p.name, 120), createdAt: String(p.createdAt || new Date().toISOString()),
    updatedAt: String(p.updatedAt || new Date().toISOString()), width: even(p.width, 1920, 128, 4096), height: even(p.height, 1080, 128, 4096),
    fps: num(p.fps, 30, 10, 60), preset: str(p.preset, 40), background: hex(p.background, '#000000'), tracks, clips,
    markers: (Array.isArray(p.markers) ? p.markers : []).slice(0, 500).map((m) => ({ t: r3(num(m?.t, 0, 0, MAX_SECONDS)), label: str(m?.label, 80) }))
  };
}

/** The nested sequences of a project: id -> { name, tracks, clips } (their own nested ones flattened away). */
function normalizeNested(map, depth) {
  const out = {};
  if (!map || typeof map !== 'object' || depth >= MAX_NEST_DEPTH) return out;
  for (const [id, n] of Object.entries(map).slice(0, 50)) {
    if (!NEST_RE.test(id) || !n || typeof n !== 'object') continue;
    try {
      const sub = normalizeProject({ ...n, width: 1920, height: 1080, nested: n.nested || null }, depth + 1);
      out[id] = { name: str(n.name, 120), tracks: sub.tracks, clips: sub.clips, ...(sub.nested ? { nested: sub.nested } : {}) };
    } catch { /* a broken sequence is dropped with its clips */ }
  }
  return out;
}

/** The length of a nested sequence. */
export function nestedDuration(p, id) {
  const n = p.nested?.[id];
  return n ? projectDuration(n) : 0;
}

// ---- keyframes ----

/** A cubic bezier timing curve (like CSS cubic-bezier) at x in 0..1. */
export function bezierAt(b, x) {
  const [x1, y1, x2, y2] = b || [0.42, 0, 0.58, 1];
  const bx = (u) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  const by = (u) => 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
  let lo = 0, hi = 1, u = x;
  for (let i = 0; i < 30; i++) { u = (lo + hi) / 2; if (bx(u) < x) lo = u; else hi = u; }
  return by(u);
}
/** The eased progress of a keyframe segment. */
export function easeOf(e, x, b) {
  if (e === 'hold') return 0;
  if (e === 'ease') return x * x * (3 - 2 * x);
  if (e === 'easein') return x * x;
  if (e === 'easeout') return 1 - (1 - x) * (1 - x);
  if (e === 'bezier') return bezierAt(b, x);
  return x;
}

/** The value of a property at clip time t: the keyframes when there are any, else the base value. */
export function valueAt(keys, t, base) {
  if (!keys || !keys.length) return base;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t >= a.t && t < b.t) return a.v + (b.v - a.v) * easeOf(a.ease, (t - a.t) / (b.t - a.t), a.b);
  }
  return last.v;
}

/** The base (unkeyed) value of a property on a clip. */
export function baseValue(c, prop) {
  if (prop === 'volume') return c.volume ?? 1;
  if (COLOR_PROPS.includes(prop)) return c.color?.[prop] ?? (prop === 'brightness' ? 0 : 1);
  if (prop === 'hue') return c.fx?.hsl?.hue ?? 0;
  if (prop === 'blur') return c.fx?.blur ?? 0;
  return c.transform?.[prop] ?? (prop === 'scale' || prop === 'opacity' ? 1 : 0);
}

/** A copy of the clip with a keyframe set (replaces one at the same time). */
export function setKeyframe(c, prop, t, v, ease = 'linear', b = null) {
  const n = clone(c);
  const list = (n.keyframes[prop] || []).filter((k) => Math.abs(k.t - t) > 0.0005);
  list.push({ t: r3(Math.max(0, Math.min(clipLength(n), t))), v, ease, ...(b ? { b } : {}) });
  n.keyframes[prop] = normKeys(list, prop);
  return n;
}

export function removeKeyframe(c, prop, t) {
  const n = clone(c);
  const list = (n.keyframes[prop] || []).filter((k) => Math.abs(k.t - t) > 0.0005);
  if (list.length) n.keyframes[prop] = list; else delete n.keyframes[prop];
  return n;
}

// ---- edits (each returns a new project) ----

const findClip = (p, id) => {
  const c = p.clips.find((x) => x.id === id);
  if (!c) throw Object.assign(new Error('no such clip'), { code: 'not_found' });
  return c;
};

export function addClip(p, clip) {
  const n = clone(p);
  const ids = new Set(n.tracks.map((t) => t.id));
  const c = normalizeClip(clip, ids);
  if (n.clips.some((x) => x.id === c.id)) c.id = newId('clp');
  n.clips.push(c);
  return n;
}

export function updateClip(p, id, patch) {
  const n = clone(p);
  const i = n.clips.findIndex((x) => x.id === id);
  if (i < 0) throw Object.assign(new Error('no such clip'), { code: 'not_found' });
  const merged = { ...n.clips[i], ...patch, id };
  for (const k of ['transform', 'color', 'text', 'keyframes', 'fx', 'afx']) if (patch[k]) merged[k] = { ...(n.clips[i][k] || {}), ...patch[k] };
  n.clips[i] = normalizeClip(merged, new Set(n.tracks.map((t) => t.id)));
  return n;
}

/** Moves a clip to a new start (and track, when given and of a fitting kind). */
export function moveClip(p, id, { start, track } = {}) {
  const c = findClip(p, id);
  const patch = {};
  if (start !== undefined) patch.start = Math.max(0, Number(start) || 0);
  if (track && track !== c.track) {
    const t = p.tracks.find((x) => x.id === track);
    if (!t || !fits(c.kind, t.kind)) throw Object.assign(new Error('that clip does not go on that track'), { code: 'bad_request' });
    patch.track = track;
  }
  return updateClip(p, id, patch);
}

/** Whether a clip of this kind can sit on a track of that kind. */
export function fits(clipKind, trackKind) {
  if (trackKind === 'audio') return clipKind === 'audio' || clipKind === 'tone';
  if (trackKind === 'text') return clipKind === 'text';
  return VISUAL.has(clipKind);
}

const splitKeys = (keys, cut, prop, side) => {
  if (!keys?.length) return keys;
  const at = { t: cut, v: valueAt(keys, cut, 0), ease: 'linear' };
  if (side === 'left') return normKeys([...keys.filter((k) => k.t < cut), at], prop);
  return normKeys([{ ...at, t: 0 }, ...keys.filter((k) => k.t > cut).map((k) => ({ ...k, t: k.t - cut }))], prop);
};

/** Splits a clip at timeline time t into two clips; the right one gets a new id. */
export function splitClip(p, id, t) {
  const c = findClip(p, id);
  const cut = r3(t - c.start);
  if (cut <= 0.02 || cut >= clipLength(c) - 0.02) throw Object.assign(new Error('the cut is outside the clip'), { code: 'bad_request' });
  const srcCut = r3(c.in + cut * c.speed);
  const left = clone(c), right = clone(c);
  left.out = srcCut; left.fadeOut = 0;
  right.id = newId('clp'); right.start = r3(c.start + cut); right.in = srcCut; right.fadeIn = 0; delete right.transition;
  if (!SOURCED.has(c.kind)) { left.in = 0; left.out = cut; right.in = 0; right.out = r3(clipLength(c) - cut); }
  for (const prop of Object.keys(c.keyframes || {})) {
    left.keyframes[prop] = splitKeys(c.keyframes[prop], cut, prop, 'left');
    right.keyframes[prop] = splitKeys(c.keyframes[prop], cut, prop, 'right');
  }
  if (c.text?.words) {
    left.text.words = c.text.words.filter((w) => w.s < cut).map((w) => ({ ...w, e: Math.min(w.e, cut) }));
    right.text.words = c.text.words.filter((w) => w.e > cut).map((w) => ({ ...w, s: r3(Math.max(0, w.s - cut)), e: r3(w.e - cut) }));
    if (!left.text.words.length) left.text.words = null;
    if (!right.text.words.length) right.text.words = null;
  }
  if (c.gaps?.length) {
    left.gaps = c.gaps.filter((g) => g.s < cut).map((g) => ({ s: g.s, e: Math.min(g.e, cut) }));
    right.gaps = c.gaps.filter((g) => g.e > cut).map((g) => ({ s: r3(Math.max(0, g.s - cut)), e: r3(g.e - cut) }));
  }
  const n = clone(p);
  const i = n.clips.findIndex((x) => x.id === id);
  const ids = new Set(n.tracks.map((x) => x.id));
  n.clips.splice(i, 1, normalizeClip(left, ids), normalizeClip(right, ids));
  return n;
}

/**
 * Trims one edge of a clip to timeline time t. The start edge moves the in point and the start (the clip end
 * stays); the end edge moves the out point. Video and audio cannot go past their source length (sourceLength).
 */
export function trimClip(p, id, edge, t, sourceLength = Infinity) {
  const c = findClip(p, id);
  const hasSource = SOURCED.has(c.kind);
  const end = clipEnd(c);
  if (edge === 'start') {
    let start = Math.min(end - 0.05, Math.max(0, t));
    let inP = c.in + (start - c.start) * c.speed;
    if (hasSource && inP < 0) { start -= inP / c.speed; inP = 0; }
    if (!hasSource) return updateClip(p, id, { start, in: 0, out: r3(end - start), keyframes: shiftKeys(c.keyframes, c.start - start) });
    return updateClip(p, id, { start, in: inP, keyframes: shiftKeys(c.keyframes, c.start - start) });
  }
  const len = Math.max(0.05, t - c.start);
  let out = c.in + len * c.speed;
  if (hasSource) out = Math.min(out, sourceLength);
  return updateClip(p, id, { out });
}

const shiftKeys = (keys, by) => {
  const out = {};
  for (const [k, list] of Object.entries(keys || {})) out[k] = list.map((x) => ({ ...x, t: Math.max(0, x.t + by) }));
  return out;
};

/** Removes clips, leaving their place empty. */
export function deleteClips(p, ids) {
  const set = new Set(ids);
  const n = clone(p);
  n.clips = n.clips.filter((c) => !set.has(c.id));
  return n;
}

/**
 * Removes clips and closes the gap: on each track that lost a clip, everything after it moves left by the
 * removed length (only as far as the gap is really free). allTracks moves the clips on every track, keeping
 * them in sync with the cut.
 */
export function rippleDelete(p, ids, { allTracks = false } = {}) {
  let n = clone(p);
  const removed = n.clips.filter((c) => ids.includes(c.id)).sort((a, b) => b.start - a.start);
  for (const r of removed) {
    n.clips = n.clips.filter((c) => c.id !== r.id);
    n = closeGap(n, allTracks ? null : r.track, r.start, clipLength(r));
  }
  return n;
}

/**
 * Closes a gap that starts at `from` and is `len` long: the clips that start at or after its end move left
 * (on one track, or on every track when track is null), only as far as the space before them is free.
 */
export function closeGap(p, track, from, len) {
  const n = clone(p);
  const gapEnd = from + len;
  const on = (c) => track === null || c.track === track;
  const moves = (c) => on(c) && c.start >= gapEnd - 0.0005;
  let room = len;
  for (const t of new Set(n.clips.filter(moves).map((c) => c.track))) {
    let prevEnd = 0;
    for (const c of n.clips) if (c.track === t && !moves(c)) prevEnd = Math.max(prevEnd, clipEnd(c));
    room = Math.min(room, Math.max(0, gapEnd - prevEnd));
  }
  if (room <= 0.0005) return n;
  for (const c of n.clips) if (moves(c)) c.start = r3(Math.max(0, c.start - room));
  return n;
}

/**
 * Keeps only some ranges of a clip's source (silence removal, transcript cuts): the clip becomes one clip per
 * kept range, packed one after another, and the clips after it on its track move left by what was removed.
 * @param {Array<{ s: number, e: number }>} keep source times (seconds in the file for video and audio; clip time for the others)
 */
export function keepRanges(p, id, keep, { ripple = true, allTracks = false } = {}) {
  const c = findClip(p, id);
  const hasSource = SOURCED.has(c.kind);
  const lo = hasSource ? c.in : 0, hi = hasSource ? c.out : clipLength(c);
  const ranges = mergeRanges(keep.map((r) => ({ s: Math.max(lo, r.s), e: Math.min(hi, r.e) })).filter((r) => r.e - r.s >= 0.04));
  if (!ranges.length) throw Object.assign(new Error('nothing would be left of the clip'), { code: 'bad_request' });
  const ids = new Set(p.tracks.map((x) => x.id));
  const parts = [];
  let at = c.start;
  ranges.forEach((r, i) => {
    const part = clone(c);
    if (i) { part.id = newId('clp'); delete part.transition; }
    part.start = r3(at);
    if (hasSource) { part.in = r3(r.s); part.out = r3(r.e); } else { part.in = 0; part.out = r3(r.e - r.s); }
    part.keyframes = {};
    if (c.kind === 'tone') part.gaps = (c.gaps || []).filter((g) => g.e > r.s && g.s < r.e).map((g) => ({ s: r3(Math.max(0, g.s - r.s)), e: r3(Math.min(r.e, g.e) - r.s) }));
    if (i) part.fadeIn = 0;
    if (i < ranges.length - 1) part.fadeOut = 0;
    at += (r.e - r.s) / (hasSource ? c.speed : 1);
    parts.push(normalizeClip(part, ids));
  });
  const removedLen = clipLength(c) - (at - c.start);
  let n = clone(p);
  const i = n.clips.findIndex((x) => x.id === id);
  n.clips.splice(i, 1, ...parts);
  if (ripple && removedLen > 0.0005) {
    const end = clipEnd(c);
    const partIds = new Set(parts.map((x) => x.id));
    for (const x of n.clips) {
      if (partIds.has(x.id)) continue;
      if ((allTracks || x.track === c.track) && x.start >= end - 0.0005) x.start = r3(Math.max(0, x.start - removedLen));
    }
  }
  return n;
}

/** Sorted ranges with overlaps joined. */
export function mergeRanges(list) {
  const s = list.filter((r) => r.e > r.s).sort((a, b) => a.s - b.s);
  const out = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r.s <= last.e + 1e-6) last.e = Math.max(last.e, r.e); else out.push({ s: r.s, e: r.e });
  }
  return out;
}

/** Clips that play at timeline time t, top track first. */
export function clipsAt(p, t) {
  const order = new Map(p.tracks.map((x, i) => [x.id, i]));
  return p.clips.filter((c) => t >= c.start - 1e-6 && t < clipEnd(c) - 1e-6).sort((a, b) => order.get(a.track) - order.get(b.track));
}

/** Times the playhead and edits snap to: clip edges, markers, zero. */
export function snapPoints(p, except = null) {
  const pts = new Set([0]);
  for (const c of p.clips) if (c.id !== except) { pts.add(c.start); pts.add(clipEnd(c)); }
  for (const m of p.markers || []) pts.add(m.t);
  return [...pts].sort((a, b) => a - b);
}

/** The nearest snap point within tolerance, else t. */
export function snap(points, t, tol) {
  let best = t, d = tol;
  for (const x of points) { const k = Math.abs(x - t); if (k <= d) { d = k; best = x; } }
  return best;
}

/** Adds a track of a kind (above the others for video and text, below for audio). */
export function addTrack(p, kind) {
  if (!TRACK_KINDS.includes(kind)) throw Object.assign(new Error('unknown track kind'), { code: 'bad_request' });
  const n = clone(p);
  if (n.tracks.length >= MAX_TRACKS) throw Object.assign(new Error('too many tracks'), { code: 'bad_request' });
  const t = { id: newId('trk'), kind, name: '', muted: false, hidden: false, locked: false, volume: 1 };
  if (kind === 'audio') n.tracks.push(t); else n.tracks.unshift(t);
  return n;
}

/** The first track that takes this clip kind, or a new one. Returns { project, track }. */
export function trackFor(p, clipKind) {
  const t = p.tracks.find((x) => fits(clipKind, x.kind) && !x.locked);
  if (t) return { project: p, track: t.id };
  const kind = clipKind === 'audio' || clipKind === 'tone' ? 'audio' : clipKind === 'text' ? 'text' : 'video';
  const n = addTrack(p, kind);
  return { project: n, track: (kind === 'audio' ? n.tracks[n.tracks.length - 1] : n.tracks[0]).id };
}

/** Where the next clip goes on a track: after its last clip. */
export function trackEnd(p, track) {
  let end = 0;
  for (const c of p.clips) if (c.track === track) end = Math.max(end, clipEnd(c));
  return r3(end);
}

/** Media ids the project uses (clips and LUTs). */
export function mediaUsed(p) {
  const s = new Set();
  const walk = (x) => {
    for (const c of x.clips || []) { if (c.media) s.add(c.media); if (c.color?.lut) s.add(c.color.lut); }
    for (const n of Object.values(x.nested || {})) walk(n);
  };
  walk(p);
  return [...s];
}
