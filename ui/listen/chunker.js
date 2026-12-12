// Cutting speech into pieces by sound energy, for live captions (pieces of a few seconds, cut at a pause) and for
// class and meeting notes (pieces of up to half a minute for speech to text, and simple speaker turns from the
// pauses, the loudness and the pitch of each piece). Pure (no DOM, no node: imports): page, engine and tests.

export const RATE = 16000;

/** Root mean square of a block of float samples (-1..1). */
export function rms(block, from = 0, to = block.length) {
  let s = 0;
  const n = Math.max(1, to - from);
  for (let i = from; i < to; i++) s += block[i] * block[i];
  return Math.sqrt(s / n);
}

/** 16 bit PCM (little endian bytes or Int16Array) as floats. */
export function pcm16ToFloat(pcm) {
  const i16 = pcm instanceof Int16Array ? pcm : new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 32768;
  return out;
}

/**
 * Live chunker: push 16 kHz samples as they come, get back pieces ready for speech to text.
 * A piece ends at a pause after at least minMs of sound, or at maxMs; the next piece starts overlapMs earlier
 * so no word is cut (text.js dedupeOverlap removes the repeat). Pieces with no speech in them are dropped.
 * @returns {{ push(samples: Float32Array): Array<{ samples: Float32Array, t0: number, t1: number }>, flush(): Array, level: () => number }}
 */
export function createChunker({ rate = RATE, frameMs = 20, minMs = 1200, maxMs = 7000, silenceMs = 550, overlapMs = 200, minLevel = 0.006 } = {}) {
  const frame = Math.round((rate * frameMs) / 1000);
  let buf = new Float32Array(0);
  let pos = 0; // samples consumed into frames
  let pieceStart = 0; // absolute sample index where the current piece starts
  let cur = []; // frames of the current piece
  let quiet = 0;
  let voiced = 0;
  let floor = 0.003;
  let lastLevel = 0;
  let total = 0;
  const out = [];

  const cut = () => {
    if (!cur.length) return;
    const len = cur.reduce((n, f) => n + f.length, 0);
    const samples = new Float32Array(len);
    let o = 0;
    for (const f of cur) { samples.set(f, o); o += f.length; }
    if (voiced * frameMs >= 200) out.push({ samples, t0: pieceStart / rate, t1: (pieceStart + len) / rate });
    // keep a short tail as the start of the next piece
    const keep = Math.min(len, Math.round((overlapMs / 1000) * rate));
    const tail = samples.slice(len - keep);
    pieceStart = pieceStart + len - keep;
    cur = keep ? [tail] : [];
    quiet = 0;
    voiced = 0;
  };

  function push(samples) {
    const next = new Float32Array(buf.length + samples.length);
    next.set(buf);
    next.set(samples, buf.length);
    buf = next;
    while (buf.length - pos >= frame) {
      const f = buf.slice(pos, pos + frame);
      pos += frame;
      total += frame;
      const level = rms(f);
      lastLevel = level;
      // the noise floor follows quiet stretches slowly and drops at once
      floor = level < floor ? level : floor * 0.995 + level * 0.005;
      // clearly loud sound is speech even when it never pauses (the floor then rises to it)
      const speech = level > minLevel && (level > floor * 3 || level > 0.04);
      cur.push(f);
      if (speech) { voiced++; quiet = 0; } else quiet++;
      const ms = (cur.reduce((n, x) => n + x.length, 0) / rate) * 1000;
      if ((ms >= minMs && voiced > 0 && quiet * frameMs >= silenceMs) || ms >= maxMs) cut();
      else if (voiced === 0 && ms >= minMs) { pieceStart += cur[0].length; cur.shift(); }
    }
    if (pos > rate * 4) { buf = buf.slice(pos); pos = 0; }
    return out.splice(0);
  }

  return {
    push,
    flush() { cut(); return out.splice(0); },
    level: () => lastLevel,
    get seconds() { return total / rate; }
  };
}

/** Pitch of a voiced block in Hz by autocorrelation (70..400 Hz), or 0. */
export function pitch(block, rate = RATE) {
  const minLag = Math.floor(rate / 400);
  const maxLag = Math.floor(rate / 70);
  const n = Math.min(block.length - maxLag, 2048);
  if (n < 256) return 0;
  let best = 0;
  let bestLag = 0;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += block[i] * block[i];
  if (energy <= 1e-6) return 0;
  const r = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += block[i] * block[i + lag];
    r[lag] = s;
    if (lag <= maxLag && s > best) { best = s; bestLag = lag; }
  }
  if (!bestLag || best / energy <= 0.3) return 0;
  // the shortest period that correlates almost as well (a lag of two periods is as good as one: octave errors)
  for (let lag = minLag + 1; lag < bestLag; lag++) {
    if (r[lag] >= best * 0.9 && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) return rate / lag;
  }
  return rate / bestLag;
}

/**
 * Splits a whole recording at pauses into speech pieces of at most maxSec (for speech to text), each with its
 * loudness and pitch. Silence longer than a pause is skipped.
 * @param {Float32Array} samples 16 kHz mono
 * @returns {Array<{ start: number, end: number, t0: number, t1: number, gapBefore: number, level: number, pitch: number }>}
 */
export function segmentRecording(samples, { rate = RATE, frameMs = 30, maxSec = 25, minSec = 1, silenceMs = 450, minLevel = 0.006 } = {}) {
  const frame = Math.round((rate * frameMs) / 1000);
  const n = Math.floor(samples.length / frame);
  const lv = new Float32Array(n);
  for (let i = 0; i < n; i++) lv[i] = rms(samples, i * frame, (i + 1) * frame);
  const sorted = Array.from(lv).sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.1)] || 0;
  const thr = Math.max(minLevel, floor * 3);
  const speech = Array.from(lv, (v) => v > thr || (v > minLevel && v > 0.04));
  const pauseFrames = Math.ceil(silenceMs / frameMs);
  const maxFrames = Math.floor((maxSec * 1000) / frameMs);
  const out = [];
  let i = 0;
  let lastEnd = 0;
  while (i < n) {
    while (i < n && !speech[i]) i++;
    if (i >= n) break;
    const s = Math.max(0, i - 3);
    let e = i;
    let q = 0;
    while (e < n && e - s < maxFrames) {
      if (speech[e]) q = 0; else if (++q >= pauseFrames) break;
      e++;
    }
    // at the length limit, cut at the quietest frame of the last second rather than in the middle of a word
    if (e - s >= maxFrames) {
      let best = e;
      for (let k = e; k > e - Math.floor(1000 / frameMs) && k > s; k--) if (lv[k] < lv[best]) best = k;
      e = best;
    }
    const end = Math.min(n, e + 2);
    if ((end - s) * frameMs >= minSec * 1000 || out.length === 0) {
      const a = s * frame;
      const b = Math.min(samples.length, end * frame);
      const voicedLv = [];
      for (let k = s; k < end; k++) if (speech[k]) voicedLv.push(lv[k]);
      const pitches = [];
      for (let k = s; k + 4 < end; k += 6) { const p = pitch(samples.subarray(k * frame, k * frame + 2400), rate); if (p) pitches.push(p); }
      pitches.sort((x, y) => x - y);
      out.push({ start: a, end: b, t0: a / rate, t1: b / rate, gapBefore: (a - lastEnd) / rate, level: voicedLv.length ? voicedLv.reduce((x, y) => x + y, 0) / voicedLv.length : 0, pitch: pitches.length ? pitches[Math.floor(pitches.length / 2)] : 0 });
      lastEnd = b;
    }
    i = Math.max(end, i + 1);
  }
  return out;
}

/**
 * Simple speaker turns from the pieces of segmentRecording: each piece goes to the known voice closest in pitch
 * and loudness; the person who spoke before keeps the turn when the voice is close, more easily after a short
 * pause; a clearly different voice starts a new speaker (at most maxSpeakers). Honest: this is a guess from the
 * sound, not voice recognition, and two similar voices end up as one speaker.
 * @param {Array<{ gapBefore: number, level: number, pitch: number }>} segs
 * @returns {number[]} speaker number (1, 2, ...) per piece
 */
export function speakerTurns(segs, { shortGap = 0.35, maxSpeakers = 4, pitchTol = 0.18, levelTol = 6 } = {}) {
  const voices = [];
  const out = [];
  let prev = 0;
  const dist = (s, db, v) => {
    const dp = s.pitch && v.pitch ? Math.abs(Math.log(s.pitch / v.pitch)) / pitchTol : 0.5;
    const dl = Math.abs(db - v.db) / levelTol;
    return Math.max(dp, dl * 0.6);
  };
  for (const s of segs) {
    const db = 20 * Math.log10(Math.max(1e-5, s.level));
    let pick = 0;
    const prevD = prev ? dist(s, db, voices[prev - 1]) : Infinity;
    if (prev && (prevD <= 1 || (s.gapBefore < shortGap && prevD <= 1.5))) pick = prev;
    else {
      let bestD = Infinity;
      voices.forEach((v, i) => { const d = dist(s, db, v); if (d < bestD) { bestD = d; pick = i + 1; } });
      if (!pick || (bestD > 1 && voices.length < maxSpeakers)) { voices.push({ pitch: s.pitch, db, n: 0 }); pick = voices.length; }
    }
    const v = voices[pick - 1];
    v.n++;
    if (s.pitch) v.pitch = v.pitch ? v.pitch + (s.pitch - v.pitch) / v.n : s.pitch;
    v.db += (db - v.db) / v.n;
    out.push(pick);
    prev = pick;
  }
  return out;
}
