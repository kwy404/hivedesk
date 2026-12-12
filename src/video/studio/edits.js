// The editor's pro edits (pure, import free apart from the model; the window loads it at /api/studio/lib/edits.js):
// ripple trim, roll, slip and slide; grouping; markers and regions; nested sequences (nest and unnest); audio
// split from its video with J and L cuts; speed ramps baked into steps; reverse; title templates and picture in
// picture places. Every edit returns a new project and leaves the one it got unchanged.
import { clipLength, clipEnd, normalizeClip, newId, r3, SOURCED, AUDIBLE, VISUAL, fits, trackFor, addTrack, projectDuration } from './model.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const bad = (m) => Object.assign(new Error(m), { code: 'bad_request' });
const findClip = (p, id) => {
  const c = p.clips.find((x) => x.id === id);
  if (!c) throw Object.assign(new Error('no such clip'), { code: 'not_found' });
  return c;
};
const trackIds = (p) => new Set(p.tracks.map((t) => t.id));
const replace = (p, list) => {
  const n = clone(p);
  const ids = trackIds(n);
  const by = new Map(list.map((c) => [c.id, normalizeClip(c, ids)]));
  n.clips = n.clips.map((c) => by.get(c.id) || c);
  return n;
};

/** Clips on the same track that touch a clip's start (before) and end (after). */
export function neighbors(p, c) {
  const same = p.clips.filter((x) => x.track === c.track && x.id !== c.id);
  const before = same.filter((x) => clipEnd(x) <= c.start + 0.0005).sort((a, b) => clipEnd(b) - clipEnd(a))[0] || null;
  const after = same.filter((x) => x.start >= clipEnd(c) - 0.0005).sort((a, b) => a.start - b.start)[0] || null;
  return { before, after };
}

/** How far a sourced clip's in point can go back and its out point forward (source length known or not). */
function sourceRoom(c, sourceLength = Infinity) {
  if (!SOURCED.has(c.kind)) return { back: Infinity, fwd: Infinity };
  return { back: c.in, fwd: Math.max(0, sourceLength - c.out) };
}

/**
 * Ripple trim: moves one edge of a clip and shifts everything after it on the same track by the change, so no gap
 * opens and nothing overlaps. delta is in timeline seconds (positive makes the clip longer at that edge).
 */
export function rippleTrim(p, id, edge, delta, sourceLength = Infinity) {
  const c = findClip(p, id);
  const room = sourceRoom(c, sourceLength);
  const len = clipLength(c);
  let d = Number(delta) || 0;
  if (edge === 'end') d = Math.max(-(len - 0.05), Math.min(d, room.fwd / c.speed));
  else d = Math.max(-(len - 0.05), Math.min(d, room.back / c.speed));
  if (Math.abs(d) < 0.0005) return clone(p);
  const end = clipEnd(c);
  const n = clone(p);
  const nc = n.clips.find((x) => x.id === id);
  if (edge === 'end') {
    if (SOURCED.has(c.kind)) nc.out = r3(c.out + d * c.speed); else nc.out = r3(c.out + d);
  } else if (SOURCED.has(c.kind)) nc.in = r3(c.in - d * c.speed);
  else nc.out = r3(c.out + d);
  for (const x of n.clips) if (x.id !== id && x.track === c.track && x.start >= end - 0.0005) x.start = r3(Math.max(0, x.start + d));
  const ids = trackIds(n);
  n.clips = n.clips.map((x) => (x.id === id ? normalizeClip(x, ids) : x));
  return n;
}

/**
 * Roll edit: moves the cut between a clip and the one right after it on its track; the first gets longer
 * and the second shorter (or the other way), the total stays the same.
 */
export function rollEdit(p, id, delta, sourceLengths = {}) {
  const a = findClip(p, id);
  const { after: b } = neighbors(p, a);
  if (!b || Math.abs(b.start - clipEnd(a)) > 0.05) throw bad('there is no clip right after this one to roll into');
  const ra = sourceRoom(a, sourceLengths[a.media] ?? Infinity), rb = sourceRoom(b, sourceLengths[b.media] ?? Infinity);
  let d = Number(delta) || 0;
  d = Math.min(d, ra.fwd / a.speed, clipLength(b) - 0.05);
  d = Math.max(d, -(clipLength(a) - 0.05), -rb.back / b.speed);
  const na = clone(a), nb = clone(b);
  na.out = r3(a.out + d * (SOURCED.has(a.kind) ? a.speed : 1));
  nb.start = r3(b.start + d);
  if (SOURCED.has(b.kind)) nb.in = r3(b.in + d * b.speed); else nb.out = r3(b.out - d);
  return replace(p, [na, nb]);
}

/** Slip edit: changes what part of the source a clip shows, keeping its place and length. */
export function slipEdit(p, id, delta, sourceLength = Infinity) {
  const c = findClip(p, id);
  if (!SOURCED.has(c.kind)) throw bad('only video, sound and nested clips can slip');
  let d = (Number(delta) || 0) * c.speed;
  d = Math.max(-c.in, Math.min(d, sourceLength - c.out));
  const n = clone(c);
  n.in = r3(c.in + d); n.out = r3(c.out + d);
  return replace(p, [n]);
}

/**
 * Slide edit: moves a clip between its neighbors; the one before gets longer or shorter at its end and the one
 * after at its start, so the track keeps its length.
 */
export function slideEdit(p, id, delta, sourceLengths = {}) {
  const c = findClip(p, id);
  const { before: a, after: b } = neighbors(p, c);
  let d = Number(delta) || 0;
  const touchA = a && Math.abs(clipEnd(a) - c.start) < 0.05, touchB = b && Math.abs(b.start - clipEnd(c)) < 0.05;
  if (touchA) { const ra = sourceRoom(a, sourceLengths[a.media] ?? Infinity); d = Math.max(d, -(clipLength(a) - 0.05)); d = Math.min(d, ra.fwd / a.speed); }
  else d = Math.max(d, -c.start);
  if (touchB) { const rb = sourceRoom(b, sourceLengths[b.media] ?? Infinity); d = Math.min(d, clipLength(b) - 0.05); d = Math.max(d, -rb.back / b.speed); }
  const out = [];
  const nc = clone(c); nc.start = r3(c.start + d); out.push(nc);
  if (touchA) { const na = clone(a); na.out = r3(a.out + d * (SOURCED.has(a.kind) ? a.speed : 1)); out.push(na); }
  if (touchB) {
    const nb = clone(b); nb.start = r3(b.start + d);
    if (SOURCED.has(b.kind)) nb.in = r3(b.in + d * b.speed); else nb.out = r3(b.out - d);
    out.push(nb);
  }
  return replace(p, out);
}

// ---------- groups ----------

/** Puts clips in one group (they select and move together). */
export function groupClips(p, ids) {
  if (!ids || ids.length < 2) throw bad('pick two clips or more to group');
  const g = newId('grp');
  const set = new Set(ids);
  const n = clone(p);
  for (const c of n.clips) if (set.has(c.id)) c.group = g;
  return n;
}

export function ungroupClips(p, ids) {
  const set = new Set(ids);
  const groups = new Set(p.clips.filter((c) => set.has(c.id) && c.group).map((c) => c.group));
  const n = clone(p);
  for (const c of n.clips) if (c.group && groups.has(c.group)) delete c.group;
  return n;
}

/** The ids of a clip's group (or just the clip), linked audio included. */
export function groupOf(p, id) {
  const c = p.clips.find((x) => x.id === id);
  if (!c) return [];
  return p.clips.filter((x) => x.id === id || (c.group && x.group === c.group) || (c.link && x.link === c.link)).map((x) => x.id);
}

/** Moves a set of clips by dt (and keeps them from going before zero). */
export function moveClipsBy(p, ids, dt) {
  const set = new Set(ids);
  const minStart = Math.min(...p.clips.filter((c) => set.has(c.id)).map((c) => c.start));
  const d = Math.max(-minStart, Number(dt) || 0);
  const n = clone(p);
  for (const c of n.clips) if (set.has(c.id)) c.start = r3(c.start + d);
  return n;
}

// ---------- markers and regions ----------

export function addMarker(p, t, label = '') {
  const n = clone(p);
  n.markers = [...(n.markers || []).filter((m) => Math.abs(m.t - t) > 0.0005), { t: r3(Math.max(0, t)), label: String(label).slice(0, 80) }].sort((a, b) => a.t - b.t);
  return n;
}

export function removeMarker(p, t) {
  const n = clone(p);
  n.markers = (n.markers || []).filter((m) => Math.abs(m.t - t) > 0.0005);
  return n;
}

export function addRegion(p, s, e, label = '', color = '#5b8def') {
  const a = Math.max(0, Math.min(s, e)), b = Math.max(s, e);
  if (b - a < 0.04) throw bad('a region needs some length');
  const n = clone(p);
  n.regions = [...(n.regions || []), { s: r3(a), e: r3(b), label: String(label).slice(0, 80), color }].sort((x, y) => x.s - y.s);
  return n;
}

export function removeRegion(p, index) {
  const n = clone(p);
  n.regions = (n.regions || []).filter((_, i) => i !== index);
  if (!n.regions.length) delete n.regions;
  return n;
}

/** The next and previous marker, region edge or clip edge from t (for jumping). */
export function nextStop(p, t, dir = 1) {
  const pts = new Set([0, projectDuration(p)]);
  for (const m of p.markers || []) pts.add(m.t);
  for (const r of p.regions || []) { pts.add(r.s); pts.add(r.e); }
  for (const c of p.clips) { pts.add(c.start); pts.add(clipEnd(c)); }
  const list = [...pts].sort((a, b) => a - b);
  return dir > 0 ? (list.find((x) => x > t + 0.001) ?? t) : ([...list].reverse().find((x) => x < t - 0.001) ?? 0);
}

// ---------- nested sequences ----------

/**
 * Nests clips: they move into a new sequence kept in the project (their times start at zero there, their tracks
 * come along) and one nested clip takes their place on the top track among them.
 */
export function nestClips(p, ids, name = '') {
  const set = new Set(ids);
  const picked = p.clips.filter((c) => set.has(c.id));
  if (!picked.length) throw bad('pick the clips to nest');
  const t0 = Math.min(...picked.map((c) => c.start));
  const t1 = Math.max(...picked.map(clipEnd));
  const usedTracks = p.tracks.filter((t) => picked.some((c) => c.track === t.id));
  const seq = newId('seq');
  const n = clone(p);
  n.nested = { ...(n.nested || {}) };
  n.nested[seq] = {
    name: String(name).slice(0, 120),
    tracks: clone(usedTracks),
    clips: picked.map((c) => ({ ...clone(c), start: r3(c.start - t0) })),
    ...(Object.keys(p.nested || {}).length ? { nested: clone(p.nested) } : {})
  };
  const order = new Map(p.tracks.map((t, i) => [t.id, i]));
  let host = usedTracks.filter((t) => t.kind === 'video' || t.kind === 'image').sort((a, b) => order.get(a.id) - order.get(b.id))[0]?.id;
  n.clips = n.clips.filter((c) => !set.has(c.id));
  let out = n;
  if (!host) { const r = trackFor(out, 'video'); out = r.project; host = r.track; }
  const clip = normalizeClip({ kind: 'nest', nest: seq, track: host, start: t0, in: 0, out: r3(t1 - t0), name: name || '' }, trackIds(out));
  out.clips.push(clip);
  return out;
}

/** Puts a nested clip's clips back on the timeline (the part it shows, at its place); its sequence stays if used elsewhere. */
export function unnestClip(p, id) {
  const c = findClip(p, id);
  if (c.kind !== 'nest') throw bad('this clip is not a nested sequence');
  const seq = p.nested?.[c.nest];
  if (!seq) throw bad('the nested sequence is missing');
  if (c.speed !== 1 || c.reverse) throw bad('set the speed back to 1 before un-nesting');
  let n = clone(p);
  n.clips = n.clips.filter((x) => x.id !== id);
  const map = new Map();
  for (const t of seq.tracks) {
    let same = n.tracks.find((x) => x.id === t.id);
    if (!same) { n = addTrack(n, t.kind); same = t.kind === 'audio' ? n.tracks[n.tracks.length - 1] : n.tracks[0]; }
    map.set(t.id, same.id);
  }
  const ids = trackIds(n);
  for (const x of seq.clips) {
    const s = x.start, e = s + clipLength(x);
    if (e <= c.in + 0.0005 || s >= c.out - 0.0005) continue;
    const nc = clone(x);
    nc.id = newId('clp');
    nc.track = map.get(x.track);
    const cutL = Math.max(0, c.in - s), cutR = Math.max(0, e - c.out);
    if (SOURCED.has(x.kind)) { nc.in = r3(x.in + cutL * x.speed); nc.out = r3(x.out - cutR * x.speed); } else nc.out = r3(clipLength(x) - cutL - cutR);
    nc.start = r3(c.start + Math.max(0, s - c.in));
    if (x.nest && !n.nested?.[x.nest] && seq.nested?.[x.nest]) n.nested = { ...(n.nested || {}), [x.nest]: seq.nested[x.nest] };
    n.clips.push(normalizeClip(nc, ids));
  }
  if (!n.clips.some((x) => x.nest === c.nest) && n.nested) { delete n.nested[c.nest]; if (!Object.keys(n.nested).length) delete n.nested; }
  return n;
}

// ---------- audio and video apart, J and L cuts ----------

/**
 * Puts a video clip's sound on an audio track as its own clip, linked to the video (they select together); the
 * video clip goes quiet. Then each edge of the sound can move on its own for J and L cuts.
 */
export function detachAudio(p, id) {
  const c = findClip(p, id);
  if (c.kind !== 'video') throw bad('only a video clip has a sound to split off');
  if (c.link) throw bad('the sound of this clip is already apart');
  const r = trackFor(p, 'audio');
  let n = r.project;
  const link = newId('lnk');
  const a = { kind: 'audio', track: r.track, media: c.media, start: c.start, in: c.in, out: c.out, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut, duck: c.duck, link, name: c.name, keyframes: c.keyframes?.volume ? { volume: c.keyframes.volume } : {}, ...(c.afx ? { afx: c.afx } : {}), ...(c.reverse ? { reverse: true } : {}) };
  // an audio track may already hold something there: a new track keeps the sound where its picture is
  if (n.clips.some((x) => x.track === r.track && x.start < clipEnd(c) - 0.0005 && clipEnd(x) > c.start + 0.0005)) {
    n = addTrack(n, 'audio');
    a.track = n.tracks[n.tracks.length - 1].id;
  }
  n = clone(n);
  const ids = trackIds(n);
  n.clips = n.clips.map((x) => (x.id === id ? normalizeClip({ ...x, link, muted: true }, ids) : x));
  n.clips.push(normalizeClip(a, ids));
  return n;
}

/**
 * A J cut (the sound starts before the picture: lead) and an L cut (the sound goes on after it: lag), in
 * seconds, on a video clip whose sound is apart. Negative values pull the sound edge inside the clip.
 */
export function jlCut(p, videoId, { lead = 0, lag = 0 } = {}, sourceLength = Infinity) {
  const v = findClip(p, videoId);
  const a = v.link ? p.clips.find((x) => x.link === v.link && x.id !== v.id && x.kind === 'audio') : null;
  if (!a) throw bad('split the sound off first');
  const na = clone(a);
  const ld = Math.max(-(clipLength(v) - 0.1), Math.min(Number(lead) || 0, v.in / v.speed, v.start));
  const lg = Math.max(-(clipLength(v) - 0.1 - Math.max(0, -ld)), Math.min(Number(lag) || 0, (sourceLength - v.out) / v.speed));
  na.start = r3(v.start - ld);
  na.in = r3(v.in - ld * v.speed);
  na.out = r3(v.out + lg * v.speed);
  return replace(p, [na]);
}

// ---------- speed ----------

/**
 * A speed ramp: the clip becomes `steps` clips whose speed goes from `from` to `to` (an ease in between), packed
 * one after the other; the clips after it on its track move to keep the cut where it was.
 */
export function speedRamp(p, id, { from = 1, to = 2, steps = 6, ease = true } = {}) {
  const c = findClip(p, id);
  if (!SOURCED.has(c.kind)) throw bad('only video, sound and nested clips can change speed');
  const k = Math.max(2, Math.min(24, Math.round(steps)));
  const a = Math.max(0.25, Math.min(4, from)), b = Math.max(0.25, Math.min(4, to));
  const srcLen = c.out - c.in;
  const parts = [];
  let at = c.start;
  const ids = trackIds(p);
  for (let i = 0; i < k; i++) {
    const x = (i + 0.5) / k;
    const e = ease ? x * x * (3 - 2 * x) : x;
    const speed = r3(a + (b - a) * e);
    const part = clone(c);
    if (i) { part.id = newId('clp'); delete part.transition; part.fadeIn = 0; }
    if (i < k - 1) part.fadeOut = 0;
    part.in = r3(c.in + (srcLen * i) / k);
    part.out = r3(c.in + (srcLen * (i + 1)) / k);
    if (c.reverse) { part.in = r3(c.out - (srcLen * (i + 1)) / k); part.out = r3(c.out - (srcLen * i) / k); }
    part.speed = speed;
    part.start = r3(at);
    part.keyframes = {};
    at += (part.out - part.in) / speed;
    parts.push(normalizeClip(part, ids));
  }
  const delta = r3(at - clipEnd(c));
  const n = clone(p);
  const i = n.clips.findIndex((x) => x.id === id);
  const end = clipEnd(c);
  n.clips.splice(i, 1, ...parts);
  const partIds = new Set(parts.map((x) => x.id));
  for (const x of n.clips) if (!partIds.has(x.id) && x.track === c.track && x.start >= end - 0.0005) x.start = r3(Math.max(0, x.start + delta));
  return n;
}

/** Plays a clip backwards (or forwards again). */
export function toggleReverse(p, id) {
  const c = findClip(p, id);
  if (!SOURCED.has(c.kind)) throw bad('only video, sound and nested clips can play backwards');
  return replace(p, [{ ...clone(c), reverse: !c.reverse }]);
}

// ---------- titles and picture in picture ----------

/** Title templates: the text style and place each one sets on a text clip. */
export const TITLE_TEMPLATES = {
  lower_third: { size: 0.05, x: 0.06, y: 0.82, align: 'left', box: true, boxColor: '#000000', boxOpacity: 0.6, bold: true, anim: 'slide', color: '#ffffff' },
  big_center: { size: 0.12, x: 0.5, y: 0.5, align: 'center', box: false, bold: true, anim: 'pop', color: '#ffffff' },
  subtitle: { size: 0.045, x: 0.5, y: 0.88, align: 'center', box: true, boxColor: '#000000', boxOpacity: 0.55, bold: false, anim: 'none', color: '#ffffff' },
  quote: { size: 0.06, x: 0.5, y: 0.45, align: 'center', box: false, bold: false, anim: 'fade', color: '#f5f1e8' },
  chapter: { size: 0.08, x: 0.08, y: 0.15, align: 'left', box: false, bold: true, anim: 'typewriter', color: '#ffffff' },
  end_card: { size: 0.07, x: 0.5, y: 0.5, align: 'center', box: true, boxColor: '#111111', boxOpacity: 0.85, bold: true, anim: 'fade', color: '#ffffff' },
  news: { size: 0.05, x: 0.5, y: 0.9, align: 'center', box: true, boxColor: '#b3261e', boxOpacity: 0.95, bold: true, anim: 'slide', color: '#ffffff' },
  minimal: { size: 0.04, x: 0.94, y: 0.08, align: 'right', box: false, bold: false, anim: 'fade', color: '#ffffff' }
};

export function applyTitleTemplate(p, id, name) {
  const c = findClip(p, id);
  if (c.kind !== 'text') throw bad('title templates are for text clips');
  const tpl = TITLE_TEMPLATES[name];
  if (!tpl) throw bad('unknown title template');
  return replace(p, [{ ...clone(c), text: { ...c.text, ...tpl } }]);
}

/** Picture in picture places: a corner (or the center) at a third of the frame. */
export const PIP_PLACES = {
  top_left: { x: -1, y: -1 }, top_right: { x: 1, y: -1 }, bottom_left: { x: -1, y: 1 }, bottom_right: { x: 1, y: 1 }, center: { x: 0, y: 0 }
};

export function pictureInPicture(p, id, place = 'bottom_right', scale = 0.3) {
  const c = findClip(p, id);
  if (!VISUAL.has(c.kind)) throw bad('picture in picture is for video and pictures');
  const at = PIP_PLACES[place] || PIP_PLACES.bottom_right;
  const s = Math.max(0.1, Math.min(0.8, scale));
  const off = Math.max(0, (1 - s) / 2 - 0.03); // the inset's center, a small margin from the edges
  return replace(p, [{ ...clone(c), transform: { ...c.transform, scale: s, x: r3(at.x * off), y: r3(at.y * off), fit: 'cover' }, keyframes: { ...c.keyframes, x: undefined, y: undefined, scale: undefined } }]);
}

/** Whether a clip may go on a track (re-exported for the window). */
export { fits, AUDIBLE };

/**
 * The project with its nested clips opened in place, for the preview: each nested clip's own clips (the part it
 * shows) on copies of its tracks right above the nested clip's track, at their place on the main timeline.
 * Nested clips with a speed other than 1 or played backwards stay closed (the export renders them).
 */
export function flattenNested(p, depth = 0) {
  if (!p.nested || depth > 4 || !p.clips.some((c) => c.kind === 'nest')) return p;
  const tracks = [];
  const clips = p.clips.filter((c) => c.kind !== 'nest' || c.speed !== 1 || c.reverse);
  for (const t of p.tracks) {
    for (const c of p.clips.filter((x) => x.kind === 'nest' && x.track === t.id && x.speed === 1 && !x.reverse)) {
      const seq = p.nested[c.nest];
      if (!seq) continue;
      const inner = flattenNested({ ...seq, nested: { ...(p.nested || {}), ...(seq.nested || {}) } }, depth + 1);
      const tid = (id) => `${c.id}~${id}`;
      for (const st of inner.tracks) tracks.push({ ...st, id: tid(st.id) });
      for (const x of inner.clips) {
        const s = x.start, e = s + clipLength(x);
        if (e <= c.in + 0.0005 || s >= c.out - 0.0005) continue;
        const cutL = Math.max(0, c.in - s), cutR = Math.max(0, e - c.out);
        const nc = { ...x, id: `${c.id}~${x.id}`, track: tid(x.track), start: r3(c.start + Math.max(0, s - c.in)) };
        if (SOURCED.has(x.kind)) { nc.in = r3(x.in + cutL * x.speed); nc.out = r3(x.out - cutR * x.speed); } else { nc.in = 0; nc.out = r3(clipLength(x) - cutL - cutR); }
        if (cutL > 0) delete nc.transition;
        clips.push(nc);
      }
    }
    tracks.push(t);
  }
  return { ...p, tracks, clips };
}
