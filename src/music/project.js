// The music studio project: tracks of clips placed on a timeline, each clip a window into one audio source (an
// imported file, a recording or a generated piece), with its own fades and gain; per track volume and mute; a loop
// region, the tempo and the metronome. Pure functions, no node: imports: the studio page edits with the same code
// the engine uses to export, so what is heard is what is saved.
//
// Project: { id, name, bpm, rate, loop: { on, start, end }, metronome, tracks: [{ id, name, volume, mute, clips: [
//   { id, audio, start, offset, length, fadeIn, fadeOut, gain }] }] }   (times in seconds)

export const RATE = 44100;
export const MIN_CLIP = 0.02;
const round = (x) => Math.round(x * 10000) / 10000;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
let counter = 0;
const uid = (p) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export class EditError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function newProject({ id, name = '', bpm = 100 } = {}) {
  return { id: id || uid('mp_'), name: String(name).slice(0, 120), bpm: clamp(Math.round(bpm) || 100, 40, 240), rate: RATE, loop: { on: false, start: 0, end: 0 }, metronome: false, tracks: [], created: Date.now(), updated: Date.now() };
}

/** Length of the project: the end of its last clip. */
export function duration(p) {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  return round(end);
}

export function findClip(p, clipId) {
  for (const t of p.tracks) {
    const i = t.clips.findIndex((c) => c.id === clipId);
    if (i >= 0) return { track: t, clip: t.clips[i], index: i };
  }
  throw new EditError('not_found', 'no such clip');
}
const findTrack = (p, trackId) => {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) throw new EditError('not_found', 'no such track');
  return t;
};
const num = (v, name) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new EditError('bad_request', `${name} must be a number`);
  return n;
};

/** Keeps fades inside the clip (they may not overlap past its length). */
function fitFades(c) {
  c.fadeIn = round(clamp(c.fadeIn || 0, 0, c.length));
  c.fadeOut = round(clamp(c.fadeOut || 0, 0, c.length - c.fadeIn));
}

/**
 * Applies one edit and returns the same project object, changed. Throws EditError on a bad edit.
 * Ops: addTrack { name?, audio?, length?, start? } | removeTrack { track } | rename { track, name } |
 *   volume { track, value (0..2) } | mute { track, value } | addClip { track, audio, length, start?, offset? } |
 *   cut { clip, at (timeline seconds) } | move { clip, start, track? } | trim { clip, start?, end? } |
 *   fade { clip, in?, out? } | gain { clip, value } | removeClip { clip } | duplicate { clip } |
 *   loop { on?, start?, end? } | bpm { value } | metronome { value } | name { value }
 * @returns {{ project: object, result?: object }}
 */
export function applyEdit(p, op = {}) {
  const k = op.op;
  let result = {};
  switch (k) {
    case 'addTrack': {
      const t = { id: uid('tr_'), name: String(op.name || '').slice(0, 60) || `${p.tracks.length + 1}`, volume: 1, mute: false, clips: [] };
      p.tracks.push(t);
      if (op.audio) t.clips.push(makeClip(op));
      result = { track: t.id, clip: t.clips[0]?.id };
      break;
    }
    case 'removeTrack': p.tracks = p.tracks.filter((t) => t.id !== findTrack(p, op.track).id); break;
    case 'rename': findTrack(p, op.track).name = String(op.name || '').slice(0, 60); break;
    case 'volume': findTrack(p, op.track).volume = round(clamp(num(op.value, 'value'), 0, 2)); break;
    case 'mute': findTrack(p, op.track).mute = !!op.value; break;
    case 'addClip': {
      const t = findTrack(p, op.track);
      const c = makeClip(op);
      t.clips.push(c);
      result = { clip: c.id };
      break;
    }
    case 'cut': {
      const { track, clip, index } = findClip(p, op.clip);
      const at = num(op.at, 'at') - clip.start;
      if (at < MIN_CLIP || at > clip.length - MIN_CLIP) throw new EditError('bad_request', 'the cut must be inside the clip');
      const right = { ...clip, id: uid('cl_'), start: round(clip.start + at), offset: round(clip.offset + at), length: round(clip.length - at), fadeIn: 0 };
      clip.length = round(at);
      clip.fadeOut = 0;
      fitFades(clip); fitFades(right);
      track.clips.splice(index + 1, 0, right);
      result = { left: clip.id, right: right.id };
      break;
    }
    case 'move': {
      const { track, clip, index } = findClip(p, op.clip);
      clip.start = round(Math.max(0, num(op.start, 'start')));
      if (op.track && op.track !== track.id) {
        const to = findTrack(p, op.track);
        track.clips.splice(index, 1);
        to.clips.push(clip);
      }
      break;
    }
    case 'trim': {
      const { clip } = findClip(p, op.clip);
      const end = clip.start + clip.length;
      if (op.start != null) {
        // the left edge moves; the audio under the rest stays where it is
        const s = clamp(num(op.start, 'start'), clip.start - clip.offset, end - MIN_CLIP);
        clip.offset = round(clip.offset + (s - clip.start));
        clip.length = round(end - s);
        clip.start = round(Math.max(0, s));
      }
      if (op.end != null) {
        const max = op.sourceLength ? clip.start + (op.sourceLength - clip.offset) : Infinity;
        clip.length = round(clamp(num(op.end, 'end'), clip.start + MIN_CLIP, max) - clip.start);
      }
      fitFades(clip);
      break;
    }
    case 'fade': {
      const { clip } = findClip(p, op.clip);
      if (op.in != null) clip.fadeIn = Math.max(0, num(op.in, 'in'));
      if (op.out != null) clip.fadeOut = Math.max(0, num(op.out, 'out'));
      fitFades(clip);
      break;
    }
    case 'gain': findClip(p, op.clip).clip.gain = round(clamp(num(op.value, 'value'), 0, 4)); break;
    case 'removeClip': { const { track, index } = findClip(p, op.clip); track.clips.splice(index, 1); break; }
    case 'duplicate': {
      const { track, clip } = findClip(p, op.clip);
      const c = { ...clip, id: uid('cl_'), start: round(clip.start + clip.length) };
      track.clips.push(c);
      result = { clip: c.id };
      break;
    }
    case 'loop': {
      const l = p.loop;
      if (op.on != null) l.on = !!op.on;
      if (op.start != null) l.start = round(Math.max(0, num(op.start, 'start')));
      if (op.end != null) l.end = round(Math.max(0, num(op.end, 'end')));
      if (l.end <= l.start) l.end = round(l.start + Math.max(1, 240 / p.bpm));
      break;
    }
    case 'bpm': p.bpm = clamp(Math.round(num(op.value, 'value')), 40, 240); break;
    case 'metronome': p.metronome = !!op.value; break;
    case 'name': p.name = String(op.value || '').slice(0, 120); break;
    default: throw new EditError('bad_request', `unknown edit ${k}`);
  }
  p.updated = Date.now();
  return { project: p, result };
}

function makeClip(op) {
  const length = num(op.length, 'length');
  if (!(length > 0)) throw new EditError('bad_request', 'a clip needs a length');
  return { id: uid('cl_'), audio: String(op.audio), start: round(Math.max(0, Number(op.start) || 0)), offset: round(Math.max(0, Number(op.offset) || 0)), length: round(length), fadeIn: 0, fadeOut: 0, gain: 1 };
}

/** Checks a project sent by the window before it is saved; returns a clean copy. */
export function sanitize(p, { audioOk = () => true } = {}) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.tracks)) throw new EditError('bad_request', 'not a project');
  const out = newProject({ id: String(p.id || ''), name: p.name, bpm: p.bpm });
  out.created = Number(p.created) || Date.now();
  out.metronome = !!p.metronome;
  out.loop = { on: !!p.loop?.on, start: round(Math.max(0, Number(p.loop?.start) || 0)), end: round(Math.max(0, Number(p.loop?.end) || 0)) };
  for (const t of p.tracks.slice(0, 64)) {
    const tr = { id: String(t.id || uid('tr_')).slice(0, 40), name: String(t.name || '').slice(0, 60), volume: round(clamp(Number(t.volume ?? 1), 0, 2)), mute: !!t.mute, clips: [] };
    for (const c of (Array.isArray(t.clips) ? t.clips : []).slice(0, 500)) {
      if (!audioOk(String(c.audio || ''))) continue;
      const length = Number(c.length);
      if (!(length > 0)) continue;
      const cl = { id: String(c.id || uid('cl_')).slice(0, 40), audio: String(c.audio), start: round(Math.max(0, Number(c.start) || 0)), offset: round(Math.max(0, Number(c.offset) || 0)), length: round(length), fadeIn: Number(c.fadeIn) || 0, fadeOut: Number(c.fadeOut) || 0, gain: round(clamp(Number(c.gain ?? 1), 0, 4)) };
      fitFades(cl);
      tr.clips.push(cl);
    }
    out.tracks.push(tr);
  }
  return out;
}

/** The gain of a clip at `x` seconds into the clip: linear fades in and out (equal power would dip on cuts). */
export function clipGain(c, x) {
  let g = c.gain ?? 1;
  if (c.fadeIn > 0 && x < c.fadeIn) g *= x / c.fadeIn;
  if (c.fadeOut > 0 && x > c.length - c.fadeOut) g *= Math.max(0, (c.length - x) / c.fadeOut);
  return g;
}

/**
 * Mixes the project to stereo float audio.
 * @param {object} p project
 * @param {(audioId: string) => Float32Array[] | null} source stereo channels at p.rate for an audio id
 * @param {{ start?: number, end?: number }} [range] seconds; defaults to the whole project
 * @returns {Float32Array[]}
 */
export function mixdown(p, source, range = {}) {
  const rate = p.rate || RATE;
  const start = Math.max(0, range.start || 0);
  const end = range.end != null ? range.end : duration(p);
  const n = Math.max(0, Math.round((end - start) * rate));
  const out = [new Float32Array(n), new Float32Array(n)];
  for (const t of p.tracks) {
    if (t.mute || !t.volume) continue;
    for (const c of t.clips) {
      const src = source(c.audio);
      if (!src) continue;
      const from = Math.max(c.start, start);
      const to = Math.min(c.start + c.length, end);
      if (to <= from) continue;
      const i0 = Math.round((from - start) * rate);
      const i1 = Math.min(n, Math.round((to - start) * rate));
      for (let i = i0; i < i1; i++) {
        const x = (i / rate + start) - c.start; // seconds into the clip
        const si = Math.round((c.offset + x) * rate);
        if (si < 0) continue;
        const g = clipGain(c, x) * t.volume;
        if (!g) continue;
        const l = src[0][si];
        if (l === undefined) break;
        out[0][i] += l * g;
        out[1][i] += (src[1] || src[0])[si] * g;
      }
    }
  }
  // keep the sum under full scale without changing the sound of a quiet mix
  for (const ch of out) for (let i = 0; i < n; i++) { const s = ch[i]; if (s > 0.95 || s < -0.95) ch[i] = Math.tanh(s); }
  return out;
}

/** Metronome clicks for a range (the studio plays them while recording; never part of an export). */
export function metronomeTimes(bpm, start, end) {
  const beat = 60 / bpm;
  const out = [];
  for (let k = Math.ceil(start / beat - 1e-9); k * beat < end; k++) out.push({ t: round(k * beat) + 0, accent: k % 4 === 0 });
  return out;
}
