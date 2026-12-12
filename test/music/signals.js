// Synthetic test signals of known content for the song analysis tests: click tracks, chord progressions and
// melodies rendered with the composer's own synth voices (no files, no randomness beyond fixed seeds).
import { voice, drum, noiseGen } from '../../src/music/compose.js';

export const RATE = 44100;

/** Kick drum on every beat at `bpm` for `seconds`. */
export function clickTrack(bpm, seconds, rate = RATE) {
  const x = new Float32Array(Math.round(seconds * rate));
  const n = noiseGen(3);
  for (let t = 0.1; t < seconds - 0.1; t += 60 / bpm) drum(x, rate, { t, kind: 'kick', vel: 0.9 }, n);
  return x;
}

/** Triads (root, 'maj'|'min') one bar each at `beat` seconds per beat, with the root in the bass, repeated. */
export function chordTrack(list, beat, { reps = 4, rate = RATE } = {}) {
  const tri = { maj: [0, 4, 7], min: [0, 3, 7] };
  const x = new Float32Array(Math.ceil((list.length * beat * 4 * reps + 1) * rate));
  const n = noiseGen(1);
  let t = 0;
  for (let r = 0; r < reps; r++) for (const [root, q] of list) {
    for (const iv of tri[q]) voice(x, rate, 'piano', { t, dur: beat * 4, midi: 60 + root + iv, vel: 0.5 }, n);
    voice(x, rate, 'bass', { t, dur: beat * 4, midi: 36 + root, vel: 0.6 }, n);
    t += beat * 4;
  }
  return x;
}

/** A monophonic line of { t, dur, midi } on a lead synth. */
export function melodyTrack(notes, { inst = 'lead', rate = RATE } = {}) {
  const end = notes.reduce((m, n) => Math.max(m, n.t + n.dur), 0) + 0.5;
  const x = new Float32Array(Math.ceil(end * rate));
  const nz = noiseGen(2);
  for (const n of notes) voice(x, rate, inst, { ...n, vel: 0.7 }, nz);
  return x;
}

/** "Ode to joy" opening as test notes (public domain). */
export const ODE = [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62].map((m, i) => ({ t: 0.25 + i * 0.35, dur: 0.32, midi: m }));
