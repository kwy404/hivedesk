// The studio's instruments, step sequencer and project render (what the export writes).
//   Note tracks: piano roll notes { id, b (start, beats), d (length, beats), m (MIDI), v (0..1) } played by a
//   built-in synth, or a drum kit; a step pattern { steps, rows: { kick: [vel per step], ... }, from, bars } repeats
//   bar after bar. Audio tracks: the clips of src/music/project.js. Every track: volume, pan, mute, solo, insert
//   effects (src/music/fx.js) and automation of volume, pan and filter cutoff (points { b, v } in beats).
//   The master bus has its own effects. Notes live in beats, so a tempo change moves them with the grid.
// The synths are synthesized (no samples): piano, electric piano, bell, plucked string, overdriven guitar, bass,
// saw bass, pad, strings, lead, saw, sub pad; kits: studio, 808, lo-fi, acoustic. Pure functions, no node: imports.
import { voice, drum, noiseGen } from './compose.js';
import { applyChain, applyFx } from './fx.js';
import { biquad } from './dsp.js';
import { clipGain } from './project.js';

export const SYNTHS = ['piano', 'epiano', 'bell', 'pluck', 'drive', 'bass', 'sawbass', 'subpad', 'pad', 'strings', 'lead', 'saw'];
export const KITS = ['studio', '808', 'lofi', 'acoustic'];
export const DRUM_ROWS = ['kick', 'snare', 'clap', 'hat', 'open', 'crash'];

/** Linear automation value at beat b (null when there are no points). */
export function autoAt(points, b) {
  if (!Array.isArray(points) || !points.length) return null;
  if (b <= points[0].b) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    if (b <= points[i].b) { const a = points[i - 1], c = points[i]; const k = c.b > a.b ? (b - a.b) / (c.b - a.b) : 1; return a.v + (c.v - a.v) * k; }
  }
  return points[points.length - 1].v;
}

/** Hits of a step pattern in seconds, bar after bar. */
export function patternHits(pattern, bpm, { swing = 0 } = {}) {
  if (!pattern?.rows) return [];
  const steps = pattern.steps || 16;
  const beat = 60 / bpm;
  const stepSec = beat * 4 / steps;
  const out = [];
  const from = pattern.from || 0, bars = Math.max(0, pattern.bars ?? 4);
  for (let bar = from; bar < from + bars; bar++) {
    for (const [kind, row] of Object.entries(pattern.rows)) {
      for (let s = 0; s < steps; s++) {
        const v = Number(row?.[s]) || 0;
        if (v > 0) out.push({ t: bar * beat * 4 + s * stepSec + (s % 2 ? swing * stepSec : 0), kind, vel: Math.min(1, v) });
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** One drum hit of a kit into a mono buffer. */
export function kitHit(buf, rate, hit, kit, noise) {
  const start = Math.max(0, Math.floor(hit.t * rate));
  if (kit === '808' && (hit.kind === 'kick' || hit.kind === 'clap')) {
    const len = Math.min(buf.length - start, Math.floor((hit.kind === 'kick' ? 1.1 : 0.3) * rate));
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      let s;
      if (hit.kind === 'kick') { const f = 45 + 70 * Math.exp(-t * 25); ph += 2 * Math.PI * f / rate; s = Math.tanh(Math.sin(ph) * 1.6) * Math.exp(-t * 2.6); }
      else { const burst = [0, 0.011, 0.022].some((d) => t >= d && t < d + 0.008) || t > 0.03 ? 1 : 0; s = noise() * burst * Math.exp(-(Math.max(0, t - 0.022)) * 14) * 0.6; }
      buf[start + i] += s * hit.vel;
    }
    return;
  }
  if (hit.kind === 'clap') {
    const len = Math.min(buf.length - start, Math.floor(0.25 * rate));
    for (let i = 0; i < len; i++) { const t = i / rate; buf[start + i] += noise() * Math.exp(-t * 18) * 0.5 * hit.vel; }
    return;
  }
  const kind = ['kick', 'snare', 'hat', 'open', 'crash'].includes(hit.kind) ? hit.kind : 'snare';
  drum(buf, rate, { t: hit.t, kind, vel: hit.vel * (kit === 'acoustic' && kind === 'kick' ? 0.9 : 1) }, noise);
}

/** A note track to mono audio of `n` samples. */
export function renderNotes(track, bpm, rate, n, { seed = 7 } = {}) {
  const beat = 60 / bpm;
  const buf = new Float32Array(n + Math.round(rate * 0.1));
  const noise = noiseGen(seed + (track.id || '').length * 31);
  if (track.kit) {
    const hits = [...patternHits(track.pattern, bpm, { swing: track.swing || 0 }), ...(track.notes || []).map((x) => ({ t: x.b * beat, kind: x.kind || DRUM_OF_MIDI[x.m] || 'snare', vel: x.v ?? 0.8 }))];
    for (const h of hits) if (h.t * rate < n) kitHit(buf, rate, h, track.kit, noise);
    if (track.kit === 'lofi') { const c = biquad('lowpass', 4500, rate); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < buf.length; i++) { const v = buf[i]; const o = c.b0 * v + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; buf[i] = o; } }
  } else {
    const inst = SYNTHS.includes(track.instrument) ? track.instrument : 'piano';
    for (const x of track.notes || []) {
      const t = x.b * beat;
      if (t * rate >= n) continue;
      voice(buf, rate, inst, { t, dur: Math.max(0.03, x.d * beat), midi: x.m, vel: (x.v ?? 0.8) * 0.8 }, noise);
    }
  }
  return buf.subarray(0, n);
}
const DRUM_OF_MIDI = { 35: 'kick', 36: 'kick', 38: 'snare', 40: 'snare', 39: 'clap', 42: 'hat', 44: 'hat', 46: 'open', 49: 'crash', 57: 'crash' };

/** Audio clips of one track to stereo (the same math as mixdown in project.js, per track). */
function renderClips(track, source, rate, start, n) {
  const out = [new Float32Array(n), new Float32Array(n)];
  const end = start + n / rate;
  for (const c of track.clips || []) {
    const src = source(c.audio);
    if (!src) continue;
    const from = Math.max(c.start, start), to = Math.min(c.start + c.length, end);
    if (to <= from) continue;
    const i0 = Math.round((from - start) * rate), i1 = Math.min(n, Math.round((to - start) * rate));
    for (let i = i0; i < i1; i++) {
      const x = (i / rate + start) - c.start;
      const si = Math.round((c.offset + x) * rate);
      if (si < 0) continue;
      const g = clipGain(c, x);
      if (!g) continue;
      const l = src[0][si];
      if (l === undefined) break;
      out[0][i] += l * g;
      out[1][i] += (src[1] || src[0])[si] * g;
    }
  }
  return out;
}

/** End of a project in seconds, note tracks included. */
export function projectEnd(p) {
  const beat = 60 / (p.bpm || 100);
  let end = 0;
  for (const t of p.tracks) {
    for (const c of t.clips || []) end = Math.max(end, c.start + c.length);
    for (const x of t.notes || []) end = Math.max(end, (x.b + x.d) * beat + (t.kit ? 0.4 : 0.8));
    if (t.pattern?.rows && (t.pattern.bars ?? 0) > 0) end = Math.max(end, ((t.pattern.from || 0) + t.pattern.bars) * 4 * beat);
  }
  return Math.round(end * 10000) / 10000;
}

/**
 * Renders the whole project to stereo float audio: tracks (with solo, mute, effects, automation, pan), then the
 * master effects, then a soft clip so the sum stays under full scale.
 */
export function renderProject(p, source, { start = 0, end = null, rate = p.rate || 44100 } = {}) {
  const stop = end != null ? end : projectEnd(p);
  const n = Math.max(0, Math.round((stop - start) * rate));
  const mix = [new Float32Array(n), new Float32Array(n)];
  const beat = 60 / (p.bpm || 100);
  const solo = p.tracks.some((t) => t.solo);
  for (const t of p.tracks) {
    if (t.mute || (solo && !t.solo) || !(t.volume > 0)) continue;
    let ch;
    if (t.kind === 'notes') {
      const full = renderNotes(t, p.bpm || 100, rate, Math.round(stop * rate));
      const m = full.subarray(Math.round(start * rate), Math.round(start * rate) + n);
      ch = [Float32Array.from(m), Float32Array.from(m)];
    } else ch = renderClips(t, source, rate, start, n);
    applyChain(ch, rate, t.fx);
    const auto = t.auto || {};
    if (auto.cutoff?.length) {
      // block wise low pass following the automation (Hz)
      for (const x of ch) {
        let s1 = 0, s2 = 0, y1 = 0, y2 = 0;
        for (let i0 = 0; i0 < n; i0 += 128) {
          const f = Math.max(40, Math.min(20000, autoAt(auto.cutoff, (start + i0 / rate) / beat)));
          const c = biquad('lowpass', f, rate);
          for (let i = i0; i < Math.min(n, i0 + 128); i++) { const v = x[i]; const o = c.b0 * v + c.b1 * s1 + c.b2 * s2 - c.a1 * y1 - c.a2 * y2; s2 = s1; s1 = v; y2 = y1; y1 = o; x[i] = o; }
        }
      }
    }
    const vol = t.volume ?? 1, pan = t.pan || 0;
    for (let i = 0; i < n; i++) {
      const b = (start + i / rate) / beat;
      const av = auto.volume?.length ? autoAt(auto.volume, b) : 1;
      const ap = auto.pan?.length ? autoAt(auto.pan, b) : pan;
      const gl = vol * av * Math.min(1, 1 - ap), gr = vol * av * Math.min(1, 1 + ap);
      mix[0][i] += ch[0][i] * gl;
      mix[1][i] += ch[1][i] * gr;
    }
  }
  applyChain(mix, rate, p.master?.fx);
  for (const ch of mix) for (let i = 0; i < n; i++) { const s = ch[i]; if (s > 0.95 || s < -0.95) ch[i] = Math.tanh(s); }
  return mix;
}

export { applyFx };
