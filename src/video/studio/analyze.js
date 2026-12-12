// Reading a video for the editor: what ffmpeg reports (scene changes, loudness), and the scoring that turns it
// into shots, filler words, an estimate of who speaks, and the best moments. Pure and import free; the engine
// (src/video/studio/smart.js) runs ffmpeg and the models and calls these.

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Scene changes from `scdet ... ,metadata=print` (lavfi.scd.time / lavfi.scd.score) or the select fallback
 * (`select='gt(scene,T)',metadata=print`: pts_time and lavfi.scene_score). @returns {Array<{ t, score }>} seconds
 */
export function parseSceneCuts(text) {
  const out = new Map();
  let pts = null, score = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const p = /pts_time:\s*([\d.]+)/.exec(line);
    if (p) pts = Number(p[1]);
    const both = /lavfi\.scd\.score:\s*([\d.]+),\s*lavfi\.scd\.time:\s*([\d.]+)/.exec(line);
    if (both) { const t = r3(Number(both[2])); if (!out.has(t)) out.set(t, Number(both[1])); continue; }
    const s = /lavfi\.scd\.score=([\d.]+)/.exec(line);
    if (s) { score = Number(s[1]); continue; }
    const t = /lavfi\.scd\.time=([\d.]+)/.exec(line);
    if (t) { const k = r3(Number(t[1])); if (!out.has(k)) out.set(k, score); score = null; continue; }
    const sc = /lavfi\.scene_score=([\d.]+)/.exec(line);
    if (sc && pts != null) { const k = r3(pts); if (!out.has(k)) out.set(k, Math.round(Number(sc[1]) * 1000) / 10); pts = null; }
  }
  return [...out].filter(([t]) => t > 0.05).sort((a, b) => a[0] - b[0]).map(([t, sc]) => ({ t, score: sc }));
}

/** Shots between cuts (seconds from `from` to `to`); cuts closer than minLen to another are dropped. */
export function shotsFrom(cuts, from, to, { minLen = 0.4 } = {}) {
  const pts = [];
  for (const c of cuts.map((x) => (typeof x === 'number' ? x : x.t)).sort((a, b) => a - b)) {
    if (c <= from + minLen || c >= to - minLen) continue;
    if (pts.length && c - pts[pts.length - 1] < minLen) continue;
    pts.push(c);
  }
  const edges = [from, ...pts, to];
  return edges.slice(0, -1).map((s, i) => ({ n: i + 1, s: r3(s), e: r3(edges[i + 1]) }));
}

/** Momentary loudness every 0.1 s from `ebur128` output, and the integrated value. */
export function parseEbur128(text) {
  const points = [];
  let integrated = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /\bt:\s*([\d.]+)\s+.*?\bM:\s*(-?[\d.]+|-inf)/.exec(line);
    if (m) { points.push({ t: Number(m[1]), m: m[2] === '-inf' ? -120 : Number(m[2]) }); continue; }
    const i = /^\s*I:\s*(-?[\d.]+)\s*LUFS/.exec(line);
    if (i) integrated = Number(i[1]);
  }
  return { points, integrated };
}

// filler words and sounds in the ten languages (folded: lower case, no accents)
export const FILLERS = new Set([
  'eh', 'ehh', 'ehhh', 'ehm', 'em', 'hum', 'humm', 'hmm', 'hm', 'uh', 'uhh', 'uhm', 'um', 'umm', 'ah', 'ahh', 'aah', 'er', 'erm', 'mm', 'mmm',
  'tipo', 'ne', 'tipo assim', 'entao', 'like', 'you know', 'i mean', 'basically', 'este', 'bueno', 'o sea', 'pues', 'euh', 'ben', 'bah', 'genre', 'quoi',
  'aeh', 'aehm', 'ahm', 'halt', 'sozusagen', 'cioe', 'tipo', 'allora', 'ecco', 'insomma', 'ano', 'eto', 'etto', 'eeto', 'ee', 'maa', 'eo', 'geu', 'mwo', 'jom',
  'nage', 'zhege', 'neige', 'jiushi', 'en', 'e', 'nu', 'vot', 'koroche', 'tak', 'eto samoe', 'znachit', 'kak by',
  'えー', 'えーと', 'えっと', 'あの', 'あのー', 'まあ', '어', '음', '그', '저기', '那个', '这个', '嗯', '呃', '就是', 'э', 'ээ', 'ну', 'вот', 'короче', 'типа', 'значит',
]);
const PAIRS = new Set(['you know', 'i mean', 'o sea', 'tipo assim', 'eto samoe', 'kak by']);
export const foldWord = (w) => String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** Filler words among timed words { w, s, e } (single words and two word fillers). */
export function findFillers(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const a = foldWord(words[i].w);
    const pair = i + 1 < words.length ? `${a} ${foldWord(words[i + 1].w)}` : '';
    if (PAIRS.has(pair)) { out.push({ w: `${words[i].w} ${words[i + 1].w}`, s: words[i].s, e: words[i + 1].e }); i++; continue; }
    // "like" and short words that are also real words only count when they stand alone between pauses
    if (FILLERS.has(a) && !(['like', 'e', 'en', 'em', 'ne', 'tak', 'ben', 'ee'].includes(a) && !isolated(words, i))) out.push({ w: words[i].w, s: words[i].s, e: words[i].e });
  }
  return out;
}
const isolated = (w, i) => (i === 0 || w[i].s - w[i - 1].e > 0.15) && (i === w.length - 1 || w[i + 1].s - w[i].e > 0.15) || /[,.]$/.test(String(w[i].w)) || /[,.]$/.test(String(w[i - 1]?.w || ''));

/** Speech pieces: the parts between silences (seconds). */
export function speechFrom(silences, from, to, { minLen = 0.3 } = {}) {
  const out = [];
  let at = from;
  for (const s of [...silences].sort((a, b) => a.s - b.s)) {
    if (s.s - at >= minLen) out.push({ s: r3(at), e: r3(Math.min(to, s.s)) });
    at = Math.max(at, s.e);
  }
  if (to - at >= minLen) out.push({ s: r3(at), e: r3(to) });
  return out;
}

/**
 * Who speaks, estimated: each speech piece has a small spectral vector (band energies); two clusters are kept only
 * when they are clearly apart, else everything is one voice. Labels are "A", "B". This is not a speaker model.
 * @param {Array<{ s, e, v: number[] }>} pieces
 */
export function clusterSpeakers(pieces, { separation = 2.2 } = {}) {
  const ok = pieces.filter((p) => Array.isArray(p.v) && p.v.length);
  if (ok.length < 4) return { voices: ok.length ? 1 : 0, pieces: ok.map((p) => ({ s: p.s, e: p.e, voice: 'A' })), estimated: true };
  const d = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
  // seeds: the two pieces furthest apart
  let ia = 0, ib = 1, far = -1;
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) { const x = d(ok[i].v, ok[j].v); if (x > far) { far = x; ia = i; ib = j; } }
  let ca = ok[ia].v.slice(), cb = ok[ib].v.slice();
  let lab = [];
  for (let it = 0; it < 12; it++) {
    lab = ok.map((p) => (d(p.v, ca) <= d(p.v, cb) ? 0 : 1));
    const mean = (k) => { const xs = ok.filter((_, i) => lab[i] === k); if (!xs.length) return null; return xs[0].v.map((_, j) => xs.reduce((s, x) => s + x.v[j], 0) / xs.length); };
    ca = mean(0) || ca; cb = mean(1) || cb;
  }
  const spread = ok.reduce((s, p, i) => s + d(p.v, lab[i] ? cb : ca), 0) / ok.length || 1e-9;
  const between = d(ca, cb);
  const minor = Math.min(lab.filter((x) => x === 0).length, lab.filter((x) => x === 1).length);
  const two = between / spread >= separation && minor >= 2;
  return { voices: two ? 2 : 1, pieces: ok.map((p, i) => ({ s: p.s, e: p.e, voice: two ? (lab[i] === lab[0] ? 'A' : 'B') : 'A' })), ratio: Math.round((between / spread) * 100) / 100, estimated: true };
}

/**
 * Best moments: a score per window from loudness (louder than usual), speech (more speech), shot changes nearby
 * (something happens) and beats; then the windows above the median joined into moments, best first.
 * @returns {Array<{ s, e, score }>} source seconds
 */
export function highlights({ from, to, loudness = [], silences = [], cuts = [], beats = [] }, { win = 1 } = {}) {
  const n = Math.max(1, Math.ceil((to - from) / win));
  const rows = [];
  const lv = loudness.filter((p) => p.m > -70);
  const med = lv.length ? lv.map((p) => p.m).sort((a, b) => a - b)[Math.floor(lv.length / 2)] : -30;
  for (let i = 0; i < n; i++) {
    const s = from + i * win, e = Math.min(to, s + win);
    const ls = loudness.filter((p) => p.t >= s && p.t < e && p.m > -70);
    const loud = ls.length ? ls.reduce((a, p) => a + p.m, 0) / ls.length - med : -6;
    let silent = 0;
    for (const x of silences) silent += Math.max(0, Math.min(e, x.e) - Math.max(s, x.s));
    const speech = 1 - silent / (e - s);
    const near = cuts.filter((c) => c >= s - win && c < e + win).length;
    const beat = beats.filter((b) => b >= s && b < e).length;
    rows.push({ s, e, score: Math.max(-1, Math.min(1, loud / 6)) * 0.45 + speech * 0.4 + Math.min(1, near) * 0.1 + Math.min(1, beat / 2) * 0.05 });
  }
  const sorted = rows.map((r) => r.score).sort((a, b) => a - b);
  // windows above the median (the median itself only when nothing is above it)
  const med2 = sorted[Math.floor(sorted.length / 2)];
  const cut = sorted[sorted.length - 1] > med2 + 0.01 ? med2 + 0.01 : med2;
  const out = [];
  for (const r of rows) {
    if (r.score < cut) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.e - r.s) < 1e-6) { last.e = r.e; last.sum += r.score; last.k++; } else out.push({ s: r.s, e: r.e, sum: r.score, k: 1 });
  }
  return out.map((m) => ({ s: r3(m.s), e: r3(m.e), score: Math.round((m.sum / m.k) * 1000) / 1000 })).sort((a, b) => b.score - a.score);
}

/**
 * The best `seconds` of material inside `keep` ranges: whole moments first (best first), each trimmed to start
 * and end at a pause or a shot change when one is near, until the time is used; returned in time order.
 */
export function pickBest(seconds, { keep, moments, bounds = [] }, { snapTo = 0.6 } = {}) {
  const inside = (r) => keep.map((k) => ({ s: Math.max(k.s, r.s), e: Math.min(k.e, r.e) })).filter((x) => x.e - x.s >= 0.3);
  const snap = (t) => { let best = t, d = snapTo; for (const b of bounds) { const x = Math.abs(b - t); if (x < d) { d = x; best = b; } } return best; };
  const chosen = [];
  let left = seconds;
  const pool = moments.length ? moments : keep.map((k) => ({ ...k, score: 0 }));
  for (const m of pool) {
    if (left <= 0.2) break;
    for (const r of inside(m)) {
      if (left <= 0.2) break;
      let s = snap(r.s), e = snap(r.e);
      if (e - s > left) e = s + left;
      if (e - s < 0.3) continue;
      if (chosen.some((c) => c.s < e && s < c.e)) continue;
      chosen.push({ s: r3(s), e: r3(e) });
      left -= e - s;
    }
  }
  // not enough in the moments: fill from the rest of the kept material in order
  for (const k of keep) {
    if (left <= 0.2) break;
    let s = k.s;
    for (const c of chosen.filter((x) => x.s < k.e && x.e > k.s).sort((a, b) => a.s - b.s)) {
      if (c.s - s >= 0.3 && left > 0.2) { const e = Math.min(c.s, s + left); chosen.push({ s: r3(s), e: r3(e) }); left -= e - s; }
      s = Math.max(s, c.e);
    }
    if (k.e - s >= 0.3 && left > 0.2) { const e = Math.min(k.e, s + left); chosen.push({ s: r3(s), e: r3(e) }); left -= e - s; }
  }
  return chosen.sort((a, b) => a.s - b.s);
}

/** Ranges minus other ranges. */
export function subtract(ranges, holes, { pad = 0 } = {}) {
  let out = ranges.map((r) => ({ ...r }));
  for (const h of holes) {
    const hs = h.s + pad, he = h.e - pad;
    if (he <= hs) continue;
    const next = [];
    for (const r of out) {
      if (he <= r.s || hs >= r.e) { next.push(r); continue; }
      if (hs > r.s) next.push({ s: r.s, e: hs });
      if (he < r.e) next.push({ s: he, e: r.e });
    }
    out = next;
  }
  return out.filter((r) => r.e - r.s >= 0.04).map((r) => ({ s: r3(r.s), e: r3(r.e) }));
}

/** Cut ends moved to the nearest beat (within `tol`), so each cut lands on the music. */
export function snapToBeats(ranges, beats, { tol = 0.35 } = {}) {
  if (!beats.length) return ranges;
  const near = (t) => { let best = t, d = tol; for (const b of beats) { const x = Math.abs(b - t); if (x < d) { d = x; best = b; } } return best; };
  return ranges.map((r) => { const e = near(r.e); return { s: r.s, e: e - r.s >= 0.3 ? r3(e) : r.e }; });
}

/** Pacing of a reference: average and median shot length, and how many cuts fall on a beat. */
export function pacingOf(shots, beats = []) {
  const lens = shots.map((s) => s.e - s.s).sort((a, b) => a - b);
  if (!lens.length) return { avgShot: null, medianShot: null, onBeat: null };
  const cuts = shots.slice(1).map((s) => s.s);
  const onBeat = beats.length && cuts.length ? cuts.filter((c) => beats.some((b) => Math.abs(b - c) < 0.08)).length / cuts.length : null;
  return { avgShot: r3(lens.reduce((a, b) => a + b, 0) / lens.length), medianShot: r3(lens[Math.floor(lens.length / 2)]), shots: lens.length, onBeat: onBeat == null ? null : Math.round(onBeat * 100) / 100 };
}

/** Color look of tiny RGB frames: brightness, saturation and warmth (0..1, 0..1, -1..1) and editor color values for it. */
export function colorStats(frames) {
  let y = 0, sat = 0, warm = 0, n = 0;
  for (const f of frames) {
    for (let i = 0; i + 2 < f.length; i += 3) {
      const r = f[i] / 255, g = f[i + 1] / 255, b = f[i + 2] / 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      y += 0.2126 * r + 0.7152 * g + 0.0722 * b; sat += mx ? (mx - mn) / mx : 0; warm += r - b; n++;
    }
  }
  if (!n) return null;
  const s = { brightness: r3(y / n), saturation: r3(sat / n), warmth: r3(warm / n) };
  return { ...s, color: { brightness: r3(Math.max(-0.2, Math.min(0.2, (s.brightness - 0.45) * 0.5))), contrast: 1.05, saturation: r3(Math.max(0.4, Math.min(1.6, s.saturation / 0.35))), temperature: Math.round(Math.max(-60, Math.min(60, s.warmth * 200))) } };
}

/** Cut points every `len` seconds moved to the nearest boundary (shot, pause, beat) within half of len. */
export function pacedCuts(from, to, len, bounds = []) {
  const out = [];
  for (let t = from + len; t < to - len * 0.4; t += len) {
    let best = t, d = len / 2;
    for (const b of bounds) { const x = Math.abs(b - t); if (x < d && b > (out[out.length - 1] ?? from) + 0.3) { d = x; best = b; } }
    if (!out.length || best - out[out.length - 1] >= 0.3) out.push(r3(best));
  }
  return out;
}

/**
 * Whether a beat track is real: the share of beats that land on a clear onset (the onset envelope near the beat
 * well above its median). A steady tone or speech gives a confident tempo from a few edges, but its beats land
 * on nothing. env: onset strength per frame, fps: frames per second. @returns 0..1
 */
export function beatSupport(beats, env, fps) {
  if (!beats?.length || !env?.length) return 0;
  const sorted = Array.from(env).sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const hi = sorted[Math.floor(sorted.length * 0.9)];
  const bar = Math.max(med * 2, hi * 0.5, sorted[sorted.length - 1] * 0.15, 1e-6);
  let hit = 0;
  for (const t of beats) {
    const f = Math.round(t * fps);
    let m = 0;
    for (let k = Math.max(0, f - 2); k <= Math.min(env.length - 1, f + 2); k++) m = Math.max(m, env[k]);
    if (m >= bar) hit++;
  }
  return Math.round((hit / beats.length) * 100) / 100;
}
