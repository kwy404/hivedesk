// Song analysis on this computer, in plain JavaScript signal processing (no model download):
//   tempo        onset strength (spectral flux) -> autocorrelation with a tempo prior -> beat grid by dynamic programming
//   key          chroma (energy per pitch class) correlated with the Krumhansl-Kessler key profiles (24 keys)
//   chords       per beat chroma matched to major and minor triad templates, smoothed (Viterbi with a stay bonus)
//   sections     beat synchronous chroma and band energy, self-similarity matrix, checkerboard novelty, repeats labelled
//   melody, bass YIN pitch tracking (monophonic) -> notes; on a full mix this follows the loudest line only
//   drums        onsets in three bands (kick, snare, cymbals)
// Honest limits: one tempo per piece (rubato and tempo changes are reported as a tempo curve, not followed by the
// grid), triads only, monophonic note tracking. Pure functions, no node: imports.
import { fft, ifft, stft, toMono, resample, biquad, filter, median, hzToMidi, NOTE_NAMES, rms } from './dsp.js';

export const RATE = 22050;
const SIZE = 2048;
const HOP = 512;

/** Mono at the analysis rate. */
export function prepare(channels, rate) {
  return resample(toMono(channels), rate, RATE);
}

/** Onset strength per frame: log magnitude flux, minus its local mean, rectified, unit standard deviation. */
export function onsetEnvelope(spec) {
  const { frames, bins } = spec;
  const n = frames.length;
  const env = new Float32Array(n);
  let prev = new Float32Array(bins);
  for (let f = 0; f < n; f++) {
    const m = frames[f];
    const lm = new Float32Array(bins);
    let s = 0;
    for (let k = 1; k < bins; k++) { lm[k] = Math.log1p(100 * m[k]); const d = lm[k] - prev[k]; if (d > 0) s += d; }
    env[f] = f ? s : 0;
    prev = lm;
  }
  // remove the slow part (loudness changes), keep the attacks
  const half = 8;
  const out = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < Math.min(n, half); i++) acc += env[i];
  for (let i = 0; i < n; i++) {
    if (i + half < n) acc += env[i + half];
    if (i - half - 1 >= 0) acc -= env[i - half - 1];
    const cnt = Math.min(n - 1, i + half) - Math.max(0, i - half) + 1;
    out[i] = Math.max(0, env[i] - acc / cnt);
  }
  let sd = 0;
  for (const v of out) sd += v * v;
  sd = Math.sqrt(sd / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/**
 * Tempo from the onset envelope: autocorrelation over lags of 40 to 240 BPM, weighted by a broad prior around
 * `prior` BPM (one octave either side), peak refined by parabolic interpolation.
 * @returns {{ bpm: number, period: number, confidence: number }}
 */
export function estimateTempo(env, fps, { min = 40, max = 240, prior = 120 } = {}) {
  const n = env.length;
  const lo = Math.max(2, Math.floor(60 * fps / max));
  const hi = Math.min(n - 2, Math.ceil(60 * fps / min));
  if (hi <= lo + 2) return { bpm: 0, period: 0, confidence: 0 };
  const ac = new Float64Array(hi + 2);
  for (let lag = lo - 1; lag <= hi + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag];
    ac[lag] = s / (n - lag);
  }
  let best = -1, bestLag = lo;
  const score = new Float64Array(hi + 2);
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = 60 * fps / lag;
    const w = Math.exp(-0.5 * (Math.log2(bpm / prior) / 0.9) ** 2);
    // a true beat period also lines up at twice the lag; half of the beat does not have to
    score[lag] = w * (ac[lag] + 0.5 * (2 * lag <= hi + 1 ? ac[2 * lag] || 0 : 0));
    if (score[lag] > best) { best = score[lag]; bestLag = lag; }
  }
  const a = ac[bestLag - 1], b = ac[bestLag], c = ac[bestLag + 1];
  const den = a - 2 * b + c;
  const off = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
  const period = bestLag + off;
  const sorted = Array.from(score.slice(lo, hi + 1)).sort((x, y) => y - x);
  const confidence = sorted[0] > 0 ? Math.max(0, Math.min(1, 1 - (sorted[Math.min(sorted.length - 1, 8)] / sorted[0]))) : 0;
  return { bpm: 60 * fps / period, period, confidence: Math.round(confidence * 100) / 100 };
}

/**
 * Beat grid by dynamic programming (each beat rewards onset strength and punishes gaps far from the period).
 * @returns {number[]} beat frames
 */
export function trackBeats(env, period, { tightness = 120 } = {}) {
  const n = env.length;
  if (!(period > 1) || n < 4) return [];
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2), hi = Math.round(period * 2);
  for (let i = 0; i < n; i++) {
    let best = 0, arg = -1;
    for (let j = i - hi; j <= i - lo; j++) {
      if (j < 0) continue;
      const d = Math.log((i - j) / period);
      const v = score[j] - tightness * d * d;
      if (arg < 0 || v > best) { best = v; arg = j; }
    }
    score[i] = env[i] + (arg >= 0 ? Math.max(0, best) : 0);
    back[i] = arg >= 0 && best > 0 ? arg : -1;
  }
  // start from the best score in the last period
  let end = n - 1, top = -Infinity;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) if (score[i] > top) { top = score[i]; end = i; }
  const beats = [];
  for (let i = end; i >= 0; i = back[i]) { beats.push(i); if (back[i] < 0) break; }
  beats.reverse();
  // fill the start back to the first frames at the found period
  while (beats.length && beats[0] - period > period * 0.5) beats.unshift(Math.round(beats[0] - period));
  return beats.filter((b) => b >= 0);
}

/** Tempo from beat times: the slope of a straight line through them (robust to one missing beat). */
export function tempoFromBeats(times) {
  if (times.length < 4) return 0;
  const gaps = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
  const g = median(gaps);
  // index each beat by its count of typical gaps, then fit
  const idx = [0];
  for (let i = 1; i < times.length; i++) idx.push(idx[i - 1] + Math.max(1, Math.round((times[i] - times[i - 1]) / g)));
  const n = times.length;
  const mx = idx.reduce((a, b) => a + b, 0) / n, my = times.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (idx[i] - mx) * (times[i] - my); sxx += (idx[i] - mx) ** 2; }
  const slope = sxx ? sxy / sxx : g;
  return slope > 0 ? 60 / slope : 0;
}

/** Tempo along the piece (BPM per 8 beat window), to show rubato and tempo changes. */
export function tempoCurve(times, win = 8) {
  const out = [];
  for (let i = 0; i + win < times.length; i += Math.max(1, win / 2)) out.push({ t: Math.round(times[i] * 100) / 100, bpm: Math.round(60 * win / (times[i + win] - times[i]) * 10) / 10 });
  return out;
}

/** Chroma per frame from a long window spectrum (pitch classes from C3 to C8; C = 0). */
export function chromagram(x, rate = RATE, { size = 4096, hop = 2048 } = {}) {
  const spec = stft(x, { size, hop });
  const map = new Int8Array(spec.bins).fill(-1);
  for (let k = 1; k < spec.bins; k++) {
    const f = k * rate / size;
    if (f < 125 || f > 4200) continue;
    map[k] = ((Math.round(hzToMidi(f)) % 12) + 12) % 12;
  }
  const frames = spec.frames.map((m) => {
    const c = new Float32Array(12);
    for (let k = 1; k < m.length; k++) if (map[k] >= 0) c[map[k]] += m[k] * m[k];
    for (let i = 0; i < 12; i++) c[i] = Math.sqrt(c[i]);
    return c;
  });
  return { frames, fps: rate / hop, hop };
}

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

/** The key from a summed chroma vector. @returns {{ root, mode: 'major'|'minor', name, confidence, ranking }} */
export function detectKey(sum) {
  const scores = [];
  for (let r = 0; r < 12; r++) {
    const rot = Array.from({ length: 12 }, (_, i) => sum[(i + r) % 12]);
    scores.push({ root: r, mode: 'major', r: pearson(rot, KK_MAJOR) });
    scores.push({ root: r, mode: 'minor', r: pearson(rot, KK_MINOR) });
  }
  scores.sort((a, b) => b.r - a.r);
  const top = scores[0];
  return {
    root: top.root, mode: top.mode, name: keyName(top.root, top.mode),
    confidence: Math.round(Math.max(0, Math.min(1, (top.r - scores[1].r) * 4 + top.r * 0.5)) * 100) / 100,
    ranking: scores.slice(0, 4).map((s) => ({ name: keyName(s.root, s.mode), r: Math.round(s.r * 1000) / 1000 })),
  };
}
export const keyName = (root, mode) => `${NOTE_NAMES[root]}${mode === 'minor' ? 'm' : ''}`;

/** Average of chroma frames between times (seconds). */
function chromaBetween(ch, s, e) {
  const a = Math.max(0, Math.floor(s * ch.fps)), b = Math.min(ch.frames.length, Math.max(a + 1, Math.ceil(e * ch.fps)));
  const out = new Float32Array(12);
  for (let f = a; f < b; f++) for (let i = 0; i < 12; i++) out[i] += ch.frames[f][i];
  return out;
}

/** Chords per span between beat times, matched to the 24 triads, smoothed. @returns {Array<{ s, e, name, root, quality }>} */
export function detectChords(ch, times, { stay = 0.12, every = 2 } = {}) {
  const marks = times.filter((_, i) => i % every === 0);
  if (marks.length < 2) return [];
  const T = [];
  for (let r = 0; r < 12; r++) for (const q of ['maj', 'min']) {
    const v = new Float32Array(12);
    v[r] = 1; v[(r + (q === 'maj' ? 4 : 3)) % 12] = 0.9; v[(r + 7) % 12] = 0.8;
    T.push({ root: r, quality: q, v, norm: Math.hypot(...v) });
  }
  const spans = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const c = chromaBetween(ch, marks[i], marks[i + 1]);
    const n = Math.hypot(...c) || 1;
    spans.push({ s: marks[i], e: marks[i + 1], sims: T.map((t) => { let d = 0; for (let k = 0; k < 12; k++) d += c[k] * t.v[k]; return d / (n * t.norm); }) });
  }
  // Viterbi: a small bonus for keeping the same chord
  const K = T.length;
  let prev = spans[0].sims.slice();
  const back = [];
  for (let i = 1; i < spans.length; i++) {
    const cur = new Array(K), bk = new Array(K);
    const bestPrev = prev.reduce((m, v, j) => (v > prev[m] ? j : m), 0);
    for (let k = 0; k < K; k++) {
      const keep = prev[k] + stay;
      if (keep >= prev[bestPrev]) { cur[k] = keep + spans[i].sims[k]; bk[k] = k; } else { cur[k] = prev[bestPrev] + spans[i].sims[k]; bk[k] = bestPrev; }
    }
    back.push(bk); prev = cur;
  }
  let k = prev.reduce((m, v, j) => (v > prev[m] ? j : m), 0);
  const path = [k];
  for (let i = back.length - 1; i >= 0; i--) { k = back[i][k]; path.unshift(k); }
  const out = [];
  spans.forEach((sp, i) => {
    const t = T[path[i]];
    const name = `${NOTE_NAMES[t.root]}${t.quality === 'min' ? 'm' : ''}`;
    const last = out[out.length - 1];
    if (last && last.name === name) last.e = sp.e;
    else out.push({ s: r2(sp.s), e: r2(sp.e), name, root: t.root, quality: t.quality });
  });
  for (const c of out) c.e = r2(c.e);
  return out;
}
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Energy in four bands per frame (log). */
function bandEnergy(spec) {
  const edges = [0, 8, 40, 180, spec.bins]; // ~0-86 Hz, -430 Hz, -1.9 kHz, above at 22.05 kHz / 2048
  return spec.frames.map((m) => edges.slice(0, -1).map((a, i) => { let s = 0; for (let k = a; k < edges[i + 1]; k++) s += m[k] * m[k]; return Math.log10(1e-9 + s); }));
}

/**
 * Song sections from beat synchronous features: novelty peaks of the self-similarity matrix, then repeated
 * parts get the same letter; letters become names (intro, verse, chorus, bridge, outro) by position and loudness.
 */
export function detectSections(spec, ch, times, seconds, { kernel = 8, minBeats = 8 } = {}) {
  if (times.length < kernel * 2 + 2) return [{ s: 0, e: r2(seconds), label: 'verse', letter: 'A' }];
  const bands = bandEnergy(spec);
  const fps = RATE / spec.hop;
  const feats = [];
  for (let i = 0; i + 1 < times.length; i++) {
    const c = chromaBetween(ch, times[i], times[i + 1]);
    const cn = Math.hypot(...c) || 1;
    const a = Math.floor(times[i] * fps), b = Math.max(a + 1, Math.floor(times[i + 1] * fps));
    const e = [0, 0, 0, 0];
    for (let f = a; f < Math.min(b, bands.length); f++) for (let j = 0; j < 4; j++) e[j] += bands[f][j] / (b - a);
    feats.push({ v: [...Array.from(c, (x) => x / cn), ...e.map((x) => x / 4)], loud: e.reduce((s, x) => s + x, 0) / 4 });
  }
  const n = feats.length;
  const sim = (i, j) => { const a = feats[i].v, b = feats[j].v; let d = 0, na = 0, nb = 0; for (let k = 0; k < a.length; k++) { d += a[k] * b[k]; na += a[k] * a[k]; nb += b[k] * b[k]; } return d / (Math.sqrt(na * nb) || 1); };
  const nov = new Float64Array(n);
  for (let i = kernel; i < n - kernel; i++) {
    let s = 0;
    for (let a = -kernel; a < kernel; a++) for (let b = -kernel; b < kernel; b++) {
      const sign = (a < 0) === (b < 0) ? 1 : -1;
      const g = Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * (kernel / 2) ** 2));
      s += sign * g * sim(i + a, i + b);
    }
    nov[i] = s;
  }
  const mean = nov.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(nov.reduce((s, v) => s + (v - mean) ** 2, 0) / n) || 1;
  const cuts = [];
  for (let i = kernel; i < n - kernel; i++) {
    if (nov[i] < mean + 0.5 * sd) continue;
    let peak = true;
    for (let j = Math.max(0, i - minBeats); j <= Math.min(n - 1, i + minBeats); j++) if (nov[j] > nov[i]) { peak = false; break; }
    if (peak && (!cuts.length || i - cuts[cuts.length - 1] >= minBeats)) cuts.push(i);
  }
  const bounds = [0, ...cuts, n];
  const segs = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i], b = bounds[i + 1];
    const v = new Array(feats[0].v.length).fill(0);
    let loud = 0;
    for (let j = a; j < b; j++) { feats[j].v.forEach((x, k) => { v[k] += x / (b - a); }); loud += feats[j].loud / (b - a); }
    segs.push({ a, b, v, loud, s: i === 0 ? 0 : times[a], e: i + 2 === bounds.length ? seconds : times[b] });
  }
  // the same letter for segments that sound alike
  const letters = [];
  for (const sg of segs) {
    let found = null;
    for (const L of letters) { const d = cos(L.v, sg.v); if (d > 0.985) { found = L; break; } }
    if (found) { sg.letter = found.letter; found.count++; } else { const L = { letter: String.fromCharCode(65 + letters.length), v: sg.v, count: 1 }; letters.push(L); sg.letter = L.letter; }
  }
  const loudOf = (letter) => { const xs = segs.filter((s) => s.letter === letter); return xs.reduce((s, x) => s + x.loud, 0) / xs.length; };
  const repeated = letters.filter((L) => L.count > 1).sort((x, y) => loudOf(y.letter) - loudOf(x.letter));
  const chorus = letters.length > 1 ? repeated[0]?.letter || null : null;
  const verse = repeated[1]?.letter || letters.find((L) => L.letter !== chorus)?.letter || 'A';
  const avg = segs.reduce((s, x) => s + x.loud, 0) / segs.length;
  return segs.map((sg, i) => {
    let label = sg.letter === chorus ? 'chorus' : sg.letter === verse ? 'verse' : 'bridge';
    if (i === 0 && segs.length > 2 && sg.loud < avg && sg.letter !== chorus) label = 'intro';
    if (i === segs.length - 1 && segs.length > 2 && sg.loud < avg && sg.letter !== chorus) label = 'outro';
    return { s: r2(sg.s), e: r2(sg.e), label, letter: sg.letter };
  });
}
function cos(a, b) { let d = 0, na = 0, nb = 0; for (let k = 0; k < a.length; k++) { d += a[k] * b[k]; na += a[k] * a[k]; nb += b[k] * b[k]; } return d / (Math.sqrt(na * nb) || 1); }

/**
 * YIN fundamental frequency per frame. @returns {{ f0: Float32Array (0 = unvoiced), conf: Float32Array, level: Float32Array, hop, rate }}
 */
export function yin(x, rate = RATE, { fmin = 70, fmax = 1100, hop = 256, threshold = 0.15 } = {}) {
  const tauMax = Math.min(Math.floor(rate / fmin), 2048);
  const tauMin = Math.max(2, Math.floor(rate / fmax));
  const W = Math.max(512, tauMax);
  const count = Math.max(0, Math.floor((x.length - W - tauMax) / hop));
  const f0 = new Float32Array(count), conf = new Float32Array(count), level = new Float32Array(count);
  const d = new Float64Array(tauMax + 1);
  // difference function through one cross correlation per frame (FFT): d(tau) = e(0) + e(tau) - 2 r(tau)
  let N = 1;
  while (N < W + tauMax) N <<= 1;
  const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
  const sq = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  for (let f = 0; f < count; f++) {
    const o = f * hop;
    level[f] = Math.sqrt((sq[o + W] - sq[o]) / W);
    if (level[f] < 0.004) continue;
    ar.fill(0); ai.fill(0); bi.fill(0);
    for (let i = 0; i < W; i++) ar[i] = x[o + i];
    for (let i = 0; i < N; i++) br[i] = o + i < x.length && i < W + tauMax ? x[o + i] : 0;
    fft(ar, ai); fft(br, bi);
    for (let k = 0; k < N; k++) { const re = ar[k] * br[k] + ai[k] * bi[k]; const im = ar[k] * bi[k] - ai[k] * br[k]; br[k] = re; bi[k] = im; }
    ifft(br, bi);
    const e0 = sq[o + W] - sq[o];
    for (let tau = 1; tau <= tauMax; tau++) d[tau] = Math.max(0, e0 + (sq[o + tau + W] - sq[o + tau]) - 2 * br[tau]);
    // cumulative mean normalized difference
    let run = 0, pick = -1;
    const cm = new Float64Array(tauMax + 1);
    cm[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; cm[tau] = run ? d[tau] * tau / run : 1; }
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cm[tau] < threshold) { while (tau + 1 <= tauMax && cm[tau + 1] < cm[tau]) tau++; pick = tau; break; }
    }
    if (pick < 0) continue;
    const a = cm[pick - 1] ?? cm[pick], b = cm[pick], c = cm[pick + 1] ?? cm[pick];
    const den = a - 2 * b + c;
    const t = pick + (den > 0 ? 0.5 * (a - c) / den : 0);
    f0[f] = rate / t;
    conf[f] = 1 - b;
  }
  return { f0, conf, level, hop, rate };
}

/** Pitch track to notes: steady MIDI numbers that last at least `minDur`. @returns {Array<{ t, dur, midi, vel }>} */
export function notesFromPitch(p, { minDur = 0.07, gap = 0.04 } = {}) {
  const dt = p.hop / p.rate;
  const midi = Array.from(p.f0, (f) => (f > 0 ? hzToMidi(f) : null));
  // a short median over 5 frames removes octave blips
  const sm = midi.map((m, i) => { if (m == null) return null; const w = midi.slice(Math.max(0, i - 2), i + 3).filter((v) => v != null); return w.length >= 3 ? median(w) : m; });
  const notes = [];
  let cur = null;
  const peak = Math.max(1e-6, ...p.level);
  const close = (end) => { if (cur && (end - cur.start) * dt >= minDur) notes.push({ t: r3(cur.start * dt), dur: r3((end - cur.start) * dt), midi: Math.round(median(cur.vals)), vel: Math.round(Math.min(1, 0.4 + 0.6 * cur.lv / peak) * 100) / 100 }); cur = null; };
  for (let i = 0; i < sm.length; i++) {
    const m = sm[i];
    if (m == null) { if (cur && i - cur.last > Math.round(gap / dt)) close(cur.last + 1); continue; }
    const r = Math.round(m);
    if (cur && Math.abs(r - Math.round(median(cur.vals.slice(-6)))) >= 1 && Math.abs(m - median(cur.vals.slice(-6))) > 0.6) close(i);
    // the same pitch struck again: the level dips well below the note's peak, then jumps back up
    const lv = p.level[i];
    if (cur && (i - cur.start) * dt >= minDur && cur.dip < 0.6 * cur.lv && lv > 1.8 * cur.dip && lv > 0.5 * cur.lv) close(i);
    if (!cur) cur = { start: i, vals: [], lv: 0, last: i, dip: Infinity };
    cur.vals.push(m); cur.last = i;
    if (lv >= cur.lv) { cur.lv = lv; cur.dip = lv; } else cur.dip = Math.min(cur.dip, lv);
  }
  if (cur) close(cur.last + 1);
  return notes;
}

/** Monophonic melody notes of a signal (YIN, 70 Hz to 1.1 kHz). */
export function transcribeMelody(x, rate = RATE, o = {}) {
  return notesFromPitch(yin(x, rate, { fmin: o.fmin || 70, fmax: o.fmax || 1100, hop: o.hop || 256 }), o);
}

/** Bass line notes: the low band only (below about 300 Hz), YIN from 30 Hz. */
export function transcribeBass(x, rate = RATE) {
  const lp = filter(filter(x, biquad('lowpass', 300, rate)), biquad('lowpass', 300, rate));
  const dec = resample(lp, rate, 5512);
  return notesFromPitch(yin(dec, 5512, { fmin: 30, fmax: 300, hop: 64, threshold: 0.2 }), { minDur: 0.09 });
}

/** Onsets of an envelope (frames): local maxima over an adaptive threshold. */
function peaks(env, { wait = 3, delta = 0.3 } = {}) {
  const out = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    let s = 0, c = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(env.length - 1, i + 4); j++) { s += env[j]; c++; }
    if (env[i] < s / c + delta) continue;
    if (out.length && i - out[out.length - 1] < wait) continue;
    out.push(i);
  }
  return out;
}

/** Drum hits from three bands: kick (below 120 Hz), snare (200 Hz to 2 kHz with noise), cymbals (above 7 kHz). */
export function transcribeDrums(x, rate = RATE) {
  const hop = 256;
  const bands = {
    kick: filter(x, biquad('lowpass', 120, rate)),
    snare: filter(filter(x, biquad('highpass', 200, rate)), biquad('lowpass', 2000, rate)),
    hat: filter(x, biquad('highpass', 7000, rate)),
  };
  const env = (y) => {
    const n = Math.floor(y.length / hop);
    const e = new Float32Array(n);
    for (let f = 0; f < n; f++) e[f] = Math.log10(1e-6 + rms(y, f * hop, f * hop + hop));
    const d = new Float32Array(n);
    for (let f = 1; f < n; f++) d[f] = Math.max(0, e[f] - e[f - 1]);
    return { d, e };
  };
  const hits = [];
  const levels = {};
  for (const [kind, y] of Object.entries(bands)) {
    const { d, e } = env(y);
    levels[kind] = e;
    const top = e.reduce((m, v) => Math.max(m, v), -6);
    for (const f of peaks(d, { wait: 4, delta: 0.25 })) {
      if (e[Math.min(e.length - 1, f + 1)] < top - 2) continue; // too quiet to be a hit of this drum
      hits.push({ t: r3(f * hop / rate), kind, vel: Math.round(Math.max(0.2, Math.min(1, 1 + (e[Math.min(e.length - 1, f + 1)] - top) / 2)) * 100) / 100 });
    }
  }
  // a snare onset that is only the kick's click is dropped (same instant, much louder low band)
  const kicks = hits.filter((h) => h.kind === 'kick');
  return hits.filter((h) => !(h.kind === 'snare' && kicks.some((k) => Math.abs(k.t - h.t) < 0.02) && levels.snare[Math.round(h.t * rate / hop)] < levels.kick[Math.round(h.t * rate / hop)] - 1.2)).sort((a, b) => a.t - b.t);
}

/** Beat times (s) and tempo of a mono signal at RATE. Used by the video editor for cuts on the beat. */
export function beatsOf(x, rate = RATE) {
  const y = rate === RATE ? x : resample(x, rate, RATE);
  const spec = stft(y, { size: SIZE, hop: HOP });
  const env = onsetEnvelope(spec);
  const fps = RATE / HOP;
  const t = estimateTempo(env, fps);
  const beats = trackBeats(env, t.period).map((f) => r3(f / fps));
  const bpm = tempoFromBeats(beats) || t.bpm;
  return { bpm: Math.round(bpm * 10) / 10, beats, confidence: t.confidence, spec, env };
}

/**
 * Everything at once. channels at `rate`. `parts` picks what to run (all by default).
 * @returns {{ seconds, bpm, beats, tempoCurve, key, chords, sections, melody, bass, drums, ms }}
 */
export function analyzeAudio(channels, rate, { onProgress = () => {}, melodySource = null, parts = null } = {}) {
  const t0 = Date.now();
  const want = (p) => !parts || parts.includes(p);
  const x = prepare(channels, rate);
  const seconds = r3(x.length / RATE);
  onProgress({ phase: 'tempo', fraction: 0.05 });
  const b = beatsOf(x);
  const ch = chromagram(x);
  onProgress({ phase: 'key', fraction: 0.3 });
  const sum = new Float32Array(12);
  for (const f of ch.frames) for (let i = 0; i < 12; i++) sum[i] += f[i];
  const key = detectKey(sum);
  const out = { seconds, bpm: b.bpm, tempoConfidence: b.confidence, beats: b.beats, tempoCurve: tempoCurve(b.beats), key };
  if (want('chords')) { onProgress({ phase: 'chords', fraction: 0.4 }); out.chords = detectChords(ch, b.beats); }
  if (want('sections')) { onProgress({ phase: 'sections', fraction: 0.5 }); out.sections = detectSections(b.spec, ch, b.beats, seconds); }
  if (want('melody')) {
    onProgress({ phase: 'melody', fraction: 0.6 });
    const src = melodySource ? prepare(melodySource, rate) : filter(x, biquad('highpass', 180, RATE));
    out.melody = transcribeMelody(src, RATE);
  }
  if (want('bass')) { onProgress({ phase: 'bass', fraction: 0.8 }); out.bass = transcribeBass(x, RATE); }
  if (want('drums')) { onProgress({ phase: 'drums', fraction: 0.9 }); out.drums = transcribeDrums(x, RATE); }
  out.ms = Date.now() - t0;
  onProgress({ phase: 'done', fraction: 1 });
  return out;
}

/** Score of a transcription against the true notes: onset within 50 ms and the same MIDI number (F-measure). */
export function noteAccuracy(truth, got, { tol = 0.05 } = {}) {
  const used = new Set();
  let hit = 0;
  for (const n of truth) {
    const i = got.findIndex((g, j) => !used.has(j) && Math.abs(g.t - n.t) <= tol && g.midi === n.midi);
    if (i >= 0) { used.add(i); hit++; }
  }
  const p = got.length ? hit / got.length : 0, r = truth.length ? hit / truth.length : 0;
  return { precision: r3(p), recall: r3(r), f: r3(p + r ? 2 * p * r / (p + r) : 0), hit };
}
