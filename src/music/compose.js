// The music maker: an algorithmic composer, not a neural model. From a short request ("uma musica calma de 30
// segundos", "epic 120 bpm", "lofi para estudar") it reads the mood, the style, the tempo, the key and the length,
// writes a piece (chord progression, a melody built from a repeated motif over the chords, a bass line and a drum
// pattern, in sections that enter one after another) and renders each part to audio with small synthesizers
// (a piano made of decaying partials, plucked strings by Karplus-Strong, detuned pads, a sine bass, synthesized
// drums) and a light reverb. Pure functions, no node: imports: the engine and the window can both run it.
// The same request and seed always give the same piece.

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Small, fast, seeded random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable number from text, so one request gives one piece unless the person asks for another. */
export function hashText(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Mood words in the 10 app languages (folded: lower case, no accents).
const MOODS = {
  calm: ['calm', 'calma', 'calmo', 'tranquil', 'relax', 'suave', 'soft', 'peace', 'paz', 'chill', 'sereno', 'serene', 'dormir', 'sleep', 'estudar', 'study', 'ruhig', 'entspann', 'calme', 'doux', 'douce', 'rilass', 'quiet', '穏やか', 'リラックス', '落ち着', '잔잔', '편안', '차분', '平静', '放松', '安静', '舒缓', 'спокойн', 'расслаб', 'тих'],
  happy: ['happy', 'feliz', 'alegre', 'animad', 'upbeat', 'cheer', 'joy', 'frohlich', 'freude', 'joyeu', 'gai', 'allegr', 'gioios', 'felice', 'contento', '明るい', '楽しい', '幸せ', '행복', '밝은', '즐거', '快乐', '欢快', '开心', 'весел', 'радост'],
  sad: ['sad', 'triste', 'melancol', 'tristeza', 'traurig', 'malincon', 'sorrow', 'lonely', 'saudade', '悲しい', '切ない', '슬픈', '슬프', '悲伤', '忧伤', 'грустн', 'печальн'],
  epic: ['epic', 'epica', 'epico', 'cinemat', 'heroic', 'heroica', 'trailer', 'episch', 'film', 'filme', 'aventura', 'adventure', '壮大', '映画', '웅장', '영화', '史诗', '电影', 'эпич', 'кино'],
  energetic: ['energ', 'dance', 'danca', 'festa', 'party', 'workout', 'treino', 'academia', 'gym', 'techno', 'house', 'edm', 'tanz', 'fiesta', 'baile', 'fete', 'danse', 'ballo', 'ノリ', 'ダンス', '신나', '댄스', '动感', '舞曲', '派对', 'танц', 'энерг'],
  dark: ['dark', 'sombri', 'tense', 'tensa', 'tenso', 'suspense', 'horror', 'terror', 'myster', 'mister', 'scary', 'dunkel', 'sombre', 'oscur', 'cupo', 'inquietante', '暗い', '怖い', '어두운', '무서운', '黑暗', '恐怖', '紧张', 'мрачн', 'страшн', 'тревож'],
  romantic: ['romant', 'love', 'amor', 'liebe', 'amour', 'amore', 'paixao', '恋', 'ロマンチック', '사랑', '로맨틱', '浪漫', '爱情', 'романт', 'любов'],
};
const STYLES = {
  lofi: ['lofi', 'lo-fi', 'lo fi', 'hip hop', 'hiphop', 'beat'],
  piano: ['piano', 'pian', 'ピアノ', '피아노', '钢琴', 'фортепиано', 'пианино', 'klavier'],
  ambient: ['ambient', 'ambiente', 'meditac', 'meditat', 'atmospher', 'drone', '瞑想', '명상', '冥想', 'медитац'],
  electronic: ['electron', 'eletron', 'synth', 'techno', 'house', 'edm', 'elektron', 'エレクトロ', '일렉', '电子', 'электрон'],
  rock: ['rock', 'guitar', 'guitarra', 'gitarre', 'chitarra', 'guitare', 'ロック', '락', '록', '摇滚', 'рок', 'гитар'],
  orchestral: ['orquest', 'orchest', 'strings', 'cordas', 'violin', 'cinemat', 'sinfon', 'symphon', 'オーケストラ', '오케스트라', '管弦', 'оркестр'],
  acoustic: ['acust', 'acoust', 'violao', 'folk', 'bossa', 'akust', 'アコースティック', '어쿠스틱', '原声', 'акуст'],
};
export const MOOD_NAMES = Object.keys(MOODS);
export const STYLE_NAMES = Object.keys(STYLES);

const MOOD_DEFAULTS = {
  calm: { bpm: 78, minor: false, style: 'piano' },
  happy: { bpm: 112, minor: false, style: 'acoustic' },
  sad: { bpm: 70, minor: true, style: 'piano' },
  epic: { bpm: 96, minor: true, style: 'orchestral' },
  energetic: { bpm: 124, minor: true, style: 'electronic' },
  dark: { bpm: 84, minor: true, style: 'ambient' },
  romantic: { bpm: 74, minor: false, style: 'piano' },
};
const STYLE_BPM = { lofi: 80, ambient: 66, electronic: 124, rock: 128, orchestral: 96, acoustic: 100, piano: 80 };

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const SOLFEGE = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

/**
 * What the request asks for. Unknown parts fall back to the mood's defaults.
 * @param {string} text
 * @param {{ seconds?: number, bpm?: number, mood?: string, style?: string, seed?: number }} [o] explicit choices win
 * @returns {{ mood: string, style: string, bpm: number, root: number, minor: boolean, seconds: number, seed: number, drums: boolean }}
 */
export function readPrompt(text, o = {}) {
  const f = fold(text);
  const has = (list) => list.some((w) => f.includes(w));
  let mood = MOOD_NAMES.includes(o.mood) ? o.mood : MOOD_NAMES.find((m) => has(MOODS[m])) || 'calm';
  let style = STYLE_NAMES.includes(o.style) ? o.style : STYLE_NAMES.find((s) => has(STYLES[s])) || null;
  if (!style) style = MOOD_DEFAULTS[mood].style;
  if (!MOOD_NAMES.find((m) => has(MOODS[m])) && !o.mood) {
    if (style === 'rock' || style === 'electronic') mood = 'energetic';
    else if (style === 'ambient') mood = 'calm';
  }
  // tempo: "90 bpm", else slow and fast words move the mood's tempo
  let bpm = Number(o.bpm) || 0;
  const mb = /(\d{2,3})\s*bpm/.exec(f);
  if (!bpm && mb) bpm = Number(mb[1]);
  if (!bpm) {
    bpm = style !== MOOD_DEFAULTS[mood].style && STYLE_BPM[style] && !MOOD_NAMES.find((m) => has(MOODS[m])) ? STYLE_BPM[style] : MOOD_DEFAULTS[mood].bpm;
    if (style === 'lofi') bpm = Math.min(bpm, 85);
    if (/\b(?:lent|slow|devagar|langsam|lento|lenta)|ゆっくり|느린|慢|медлен/.test(f)) bpm -= 16;
    if (/\b(?:rapid|fast|quick|rapida|rapido|schnell|veloce|vite)|速い|빠른|快速|быстр/.test(f)) bpm += 20;
  }
  bpm = Math.max(50, Math.min(180, Math.round(bpm)));
  // length: "30 segundos", "2 min", "1 minuto", "45s"
  let seconds = Number(o.seconds) || 0;
  if (!seconds) {
    const mm = /(\d+(?:[.,]\d+)?)\s*(?:min|minuto|minute|minutes|minuten|minuti|minutos|分|분|分钟|мин)/.exec(f);
    const ms = /(\d+)\s*(?:s\b|seg|sec|segundo|second|sekunde|secondi|segundos|秒|초|сек)/.exec(f);
    if (mm) seconds = Number(mm[1].replace(',', '.')) * 60;
    else if (ms) seconds = Number(ms[1]);
  }
  seconds = Math.max(4, Math.min(300, Math.round(seconds || 30)));
  // key: "em re menor", "in D minor", "Dm", "la menor"
  let minor = MOOD_DEFAULTS[mood].minor;
  const seed = Number.isInteger(o.seed) ? o.seed >>> 0 : hashText(`${f}|${mood}|${style}`);
  const r = rng(seed ^ 0x9e3779b9);
  let root = [0, 2, 4, 5, 7, 9, 10][Math.floor(r() * 7)];
  const sm = /\b(do|re|mi|fa|sol|la|si)\s*(#|b|sustenido|bemol)?\s+(menor|maior|mayor|minore|maggiore|mineur|majeur)\b/.exec(f);
  const cap = /\b([A-G])(#|b)?(m)\b/.exec(String(text || ''));
  const km = sm ? null : /\b(?:in|em|en)\s+([a-g])(#|b|sharp|flat|sustenido|bemol)?\s*(m\b|minor|menor|moll|mineur|minore|major|maior|mayor|dur|majeur|maggiore)?(?![a-z])/.exec(f)
    || (cap ? [cap[0], cap[1].toLowerCase(), cap[2], cap[3]] : null);
  if (km) {
    root = NOTE_NAMES.indexOf(km[1]);
    if (/^(#|sharp|sustenido)$/.test(km[2] || '')) root += 1;
    if (/^(b|flat|bemol)$/.test(km[2] || '')) root -= 1;
    if (km[3]) minor = /^(m|minor|menor|moll|mineur|minore)$/.test(km[3]);
  } else if (sm) {
    root = SOLFEGE[sm[1]] + (/^(#|sustenido)$/.test(sm[2] || '') ? 1 : /^(b|bemol)$/.test(sm[2] || '') ? -1 : 0);
    minor = /^(menor|minore|mineur)$/.test(sm[3]);
  }
  root = ((root % 12) + 12) % 12;
  const drums = o.drums ?? !(style === 'ambient' || style === 'piano' || (style === 'orchestral' && mood !== 'epic') || /\b(?:sem bateria|no drums|sin bateria|sans batterie|ohne schlagzeug|senza batteria)\b/.test(f));
  return { mood, style, bpm, root, minor, seconds, seed, drums };
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// Progressions as scale degrees (0 = the key's chord); 'V' is the major fifth chord in a minor key.
const PROGRESSIONS = {
  calm: [[0, 4, 5, 3], [0, 3, 5, 4], [0, 5, 3, 4], [3, 0, 4, 5]],
  happy: [[0, 4, 5, 3], [0, 3, 4, 3], [0, 5, 3, 4], [0, 3, 0, 4]],
  sad: [[0, 5, 2, 6], [0, 3, 5, 'V'], [0, 6, 5, 6], [0, 5, 3, 'V']],
  epic: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 'V'], [5, 6, 0, 0]],
  energetic: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 0, 5, 6], [0, 3, 6, 5]],
  dark: [[0, 5, 3, 'V'], [0, 1, 0, 'V'], [0, 5, 0, 6], [0, 3, 0, 'V']],
  romantic: [[0, 5, 1, 4], [0, 2, 3, 4], [0, 5, 3, 4], [3, 4, 2, 5]],
};

/** The chord of a scale degree as MIDI notes near `center` (a triad, a seventh when asked). */
function chordNotes(spec, degree, { seventh = false, center = 57 } = {}) {
  const scale = spec.minor ? MINOR : MAJOR;
  const d = degree === 'V' ? 4 : degree;
  const at = (k) => scale[(d + k) % 7] + 12 * Math.floor((d + k) / 7);
  const notes = [at(0), at(2), at(4)];
  if (degree === 'V' && spec.minor) notes[1] += 1; // the raised third (harmonic minor)
  if (seventh) notes.push(at(6));
  const base = spec.root + notes[0];
  const shift = 12 * Math.round((center - (spec.root + 60 + notes[0])) / 12);
  return { root: (base % 12), notes: notes.map((n) => spec.root + 60 + n + shift) };
}

/**
 * Writes the piece: a timeline of notes per part, in seconds.
 * @param {ReturnType<typeof readPrompt>} spec
 * @returns {{ spec: object, bars: number, beat: number, sections: Array<{ name: string, bar: number }>,
 *   parts: { chords: Note[], melody: Note[], bass: Note[], drums: Hit[] } }}
 *   Note = { t, dur, midi, vel }; Hit = { t, kind: 'kick'|'snare'|'hat'|'open', vel }
 */
export function compose(spec) {
  const r = rng(spec.seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const bars = Math.max(2, Math.ceil(spec.seconds / bar) + 1);
  const prog = pick(PROGRESSIONS[spec.mood]);
  const seventh = ['calm', 'romantic'].includes(spec.mood) || spec.style === 'lofi';
  const scale = spec.minor ? MINOR : MAJOR;
  const swing = spec.style === 'lofi' ? 0.16 : 0;
  const sw = (t16) => t16 * beat / 4 + (t16 % 2 === 1 ? swing * beat / 2 : 0);

  // sections: intro (chords), A (melody), B (melody an octave up or busier), outro; each a multiple of the progression
  const introBars = bars >= 8 ? (bars >= 16 ? 4 : 2) : 0;
  const outroBars = bars >= 12 ? 2 : 0;
  const body = bars - introBars - outroBars;
  const sections = [];
  if (introBars) sections.push({ name: 'intro', bar: 0 });
  sections.push({ name: 'a', bar: introBars });
  if (body >= 8) sections.push({ name: 'b', bar: introBars + Math.floor(body / 2 / 4) * 4 || introBars + 4 });
  if (outroBars) sections.push({ name: 'outro', bar: bars - outroBars });
  const sectionAt = (b) => { let s = sections[0].name; for (const x of sections) if (b >= x.bar) s = x.name; return s; };

  const parts = { chords: [], melody: [], bass: [], drums: [] };
  const chordAt = (b) => chordNotes(spec, prog[b % prog.length], { seventh, center: 58 });

  // chords: the style decides the pattern (held, repeated, arpeggiated)
  for (let b = 0; b < bars; b++) {
    const c = chordAt(b);
    const t0 = b * bar;
    const vel = sectionAt(b) === 'intro' ? 0.55 : 0.62;
    if (spec.style === 'acoustic' || (spec.style === 'piano' && spec.mood !== 'epic')) {
      // broken chord in eighths, low to high and back
      const seq = [c.notes[0] - 12, c.notes[0], c.notes[1], c.notes[2], c.notes[c.notes.length - 1] + (c.notes.length > 3 ? 0 : 12), c.notes[2], c.notes[1], c.notes[0]];
      seq.forEach((m, i) => parts.chords.push({ t: t0 + sw(i * 2), dur: beat * (i === 0 ? 2 : 0.9), midi: m, vel: vel * (i === 0 ? 1 : 0.8) }));
    } else if (spec.style === 'electronic' || spec.style === 'rock') {
      for (let k = 0; k < 8; k++) for (const m of c.notes.slice(0, 3)) parts.chords.push({ t: t0 + k * beat / 2, dur: beat * 0.42, midi: m, vel: vel * (k % 2 ? 0.7 : 0.9) });
    } else {
      for (const m of c.notes) parts.chords.push({ t: t0, dur: bar * 1.02, midi: m, vel });
      if (spec.style === 'lofi') for (const m of c.notes) parts.chords.push({ t: t0 + sw(10), dur: beat * 1.2, midi: m, vel: vel * 0.6 });
    }
  }

  // bass: the chord root, with movement where the style is busy
  for (let b = 0; b < bars; b++) {
    if (sectionAt(b) === 'intro' && b < introBars / 2) continue;
    const c = chordAt(b);
    const low = 36 + ((c.root - 36 % 12 + 24) % 12);
    const t0 = b * bar;
    if (spec.style === 'electronic') for (let k = 0; k < 8; k++) parts.bass.push({ t: t0 + k * beat / 2 + beat / 4, dur: beat * 0.3, midi: low, vel: 0.8 });
    else if (spec.style === 'rock') for (let k = 0; k < 8; k++) parts.bass.push({ t: t0 + k * beat / 2, dur: beat * 0.45, midi: low, vel: 0.85 });
    else if (spec.style === 'ambient' || spec.style === 'orchestral') parts.bass.push({ t: t0, dur: bar, midi: low, vel: 0.7 });
    else {
      parts.bass.push({ t: t0, dur: beat * 1.8, midi: low, vel: 0.85 });
      parts.bass.push({ t: t0 + sw(8), dur: beat * 1.2, midi: r() < 0.5 ? low + 7 : low, vel: 0.7 });
      if (r() < 0.4) parts.bass.push({ t: t0 + sw(14), dur: beat * 0.4, midi: low + (r() < 0.5 ? 12 : 7), vel: 0.6 });
    }
  }

  // melody: a two bar motif (rhythm and contour) repeated and fitted to each chord, answered in the second half
  const density = { calm: 0.45, sad: 0.4, romantic: 0.5, happy: 0.7, epic: 0.55, energetic: 0.75, dark: 0.35 }[spec.mood];
  const motif = [];
  for (let s = 0; s < 32; s += 2) {
    const strong = s % 8 === 0;
    if (strong || r() < density) motif.push({ s, len: strong && r() < 0.5 ? 4 : 2, step: Math.floor(r() * 5) - 2 });
  }
  for (let i = 0; i < motif.length - 1; i++) motif[i].len = Math.min(motif[i].len, motif[i + 1].s - motif[i].s);
  motif[motif.length - 1].len = Math.min(motif[motif.length - 1].len, 32 - motif[motif.length - 1].s);
  const inScale = (m) => scale.includes(((m - spec.root) % 12 + 12) % 12);
  const nearestScale = (m) => { for (let d = 0; d < 3; d++) { if (inScale(m + d)) return m + d; if (inScale(m - d)) return m - d; } return m; };
  let prev = 72 + spec.root - (spec.root > 6 ? 12 : 0);
  for (let b = 0; b < bars; b += 2) {
    const sec = sectionAt(b);
    if (sec === 'intro' || sec === 'outro') continue;
    const up = sec === 'b' ? 12 : 0;
    const answer = (b / 2) % 2 === 1;
    for (const n of motif) {
      const at = b + (n.s >= 16 ? 1 : 0);
      if (at >= bars) break;
      const c = chordAt(at);
      const strong = n.s % 8 === 0;
      let target;
      if (strong) {
        // the chord tone closest to where the line is
        const tones = c.notes.flatMap((m) => [m - 12, m, m + 12, m + 24]).filter((m) => m >= 64 + up && m <= 86 + up);
        target = tones.reduce((a, m) => (Math.abs(m - prev) < Math.abs(a - prev) ? m : a), tones[0] ?? prev);
      } else {
        target = nearestScale(prev + (answer ? -n.step : n.step) * 2 - (n.step === 0 ? 0 : Math.sign(n.step)));
      }
      target = Math.max(62 + up, Math.min(88 + up, target));
      prev = target;
      parts.melody.push({ t: b * bar + sw(n.s), dur: Math.max(0.12, n.len * beat / 4 * 0.95), midi: target, vel: strong ? 0.78 : 0.62 });
    }
  }
  // the last melody note of the piece rests on the key's note
  if (parts.melody.length) {
    const last = parts.melody[parts.melody.length - 1];
    last.midi = nearestScale(last.midi - ((last.midi - spec.root) % 12 + 12) % 12 + (last.midi % 12 > 6 ? 12 : 0));
  }

  // drums
  if (spec.drums) {
    const P = {
      lofi: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
      electronic: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], open: [] },
      rock: { kick: [0, 6, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
      orchestral: { kick: [0, 3, 8, 11], snare: [12], hat: [] },
      acoustic: { kick: [0, 8, 11], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
      piano: { kick: [0, 8], snare: [4, 12], hat: [0, 4, 8, 12] },
      ambient: { kick: [0], snare: [], hat: [] },
    }[spec.style] || { kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] };
    const soft = spec.mood === 'calm' || spec.mood === 'sad' || spec.mood === 'romantic' ? 0.7 : 1;
    for (let b = 0; b < bars; b++) {
      const sec = sectionAt(b);
      if (sec === 'intro') continue;
      const t0 = b * bar;
      const fill = (b + 1) % 4 === 0 && sec !== 'outro';
      for (const s of P.kick) parts.drums.push({ t: t0 + sw(s), kind: 'kick', vel: 0.95 * soft });
      for (const s of P.snare) parts.drums.push({ t: t0 + sw(s), kind: 'snare', vel: 0.8 * soft });
      if (sec !== 'outro') for (const s of P.hat) parts.drums.push({ t: t0 + sw(s), kind: 'hat', vel: (s % 4 === 0 ? 0.5 : 0.35) * soft * (0.85 + r() * 0.3) });
      if (spec.style === 'electronic') for (const s of [2, 6, 10, 14]) parts.drums.push({ t: t0 + sw(s), kind: 'open', vel: 0.3 * soft });
      if (fill) for (const s of [13, 14, 15]) parts.drums.push({ t: t0 + sw(s), kind: 'snare', vel: 0.45 * soft + r() * 0.2 });
      if (sec === 'b' && b === sections.find((x) => x.name === 'b')?.bar) parts.drums.push({ t: t0, kind: 'crash', vel: 0.6 * soft });
    }
  }
  return { spec, bars, beat, sections, parts };
}

/* ---------- synthesis ---------- */

const freq = (m) => 440 * 2 ** ((m - 69) / 12);

/** Instruments per style for each part. */
export function instrumentsFor(style) {
  return {
    piano: { chords: 'piano', melody: 'piano', bass: 'bass' },
    lofi: { chords: 'epiano', melody: 'pluck', bass: 'bass' },
    acoustic: { chords: 'pluck', melody: 'pluck', bass: 'bass' },
    ambient: { chords: 'pad', melody: 'bell', bass: 'subpad' },
    electronic: { chords: 'saw', melody: 'lead', bass: 'sawbass' },
    rock: { chords: 'drive', melody: 'drive', bass: 'sawbass' },
    orchestral: { chords: 'strings', melody: 'strings', bass: 'strings' },
  }[style] || { chords: 'piano', melody: 'piano', bass: 'bass' };
}

export function noiseGen(seed) {
  const r = rng(seed);
  return () => r() * 2 - 1;
}

/** Adds one note of an instrument into a mono buffer. */
export function voice(buf, rate, inst, n, noise) {
  const f = freq(n.midi);
  const start = Math.max(0, Math.floor(n.t * rate));
  const rel = inst === 'pad' || inst === 'strings' || inst === 'subpad' ? 0.6 : inst === 'piano' || inst === 'epiano' || inst === 'bell' ? 0.9 : 0.08;
  const len = Math.min(buf.length - start, Math.floor((n.dur + rel) * rate));
  if (len <= 0) return;
  const v = n.vel;
  const w = 2 * Math.PI * f / rate;
  if (inst === 'pluck' || inst === 'drive') {
    // Karplus-Strong string
    const p = Math.max(2, Math.round(rate / f));
    const line = new Float32Array(p);
    for (let i = 0; i < p; i++) line[i] = noise() * 0.9;
    let idx = 0;
    const damp = inst === 'drive' ? 0.996 : 0.994;
    const stopAt = Math.floor(n.dur * rate);
    for (let i = 0; i < len; i++) {
      const a = line[idx];
      const b = line[(idx + 1) % p];
      line[idx] = (a + b) * 0.5 * (i > stopAt ? 0.97 : damp);
      idx = (idx + 1) % p;
      let s = a;
      if (inst === 'drive') s = Math.tanh(s * 4) * 0.45;
      buf[start + i] += s * v * 0.6;
    }
    return;
  }
  const atk = { pad: 0.35, strings: 0.18, subpad: 0.3, lead: 0.01, saw: 0.005, sawbass: 0.005, bass: 0.005, bell: 0.002, piano: 0.003, epiano: 0.004 }[inst] ?? 0.01;
  const decay = { piano: 1.6, epiano: 1.2, bell: 2.2, bass: 2.5 }[inst] ?? 0;
  const noteEnd = n.dur * rate;
  let lp = 0;
  const vib = inst === 'lead' || inst === 'strings' ? 5.2 : 0;
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    let env = t < atk ? t / atk : 1;
    if (decay) env *= Math.exp(-t * (3 / decay));
    if (i > noteEnd) env *= Math.exp(-(i - noteEnd) / rate / (rel / 4));
    ph += vib ? w * (1 + 0.004 * Math.sin(2 * Math.PI * vib * t) * Math.min(1, t / 0.25)) : w;
    let s;
    switch (inst) {
      case 'piano': s = Math.sin(ph) + 0.5 * Math.sin(2 * ph) * Math.exp(-t * 2) + 0.25 * Math.sin(3 * ph) * Math.exp(-t * 3) + 0.12 * Math.sin(4.01 * ph) * Math.exp(-t * 5); s *= 0.45; break;
      case 'epiano': s = Math.sin(ph + 0.8 * Math.sin(ph) * Math.exp(-t * 4)) * 0.5; break;
      case 'bell': s = (Math.sin(ph) + 0.4 * Math.sin(2.76 * ph) * Math.exp(-t * 2)) * 0.35; break;
      case 'bass': s = (Math.sin(ph) + 0.25 * Math.sin(2 * ph)) * 0.7; break;
      case 'subpad': s = Math.sin(ph) * 0.6; break;
      case 'lead': { const sq = Math.sin(ph) + Math.sin(3 * ph) / 3 + Math.sin(5 * ph) / 5; s = sq * 0.32; break; }
      case 'saw': case 'sawbass': case 'pad': case 'strings': {
        // detuned saws through a one pole low pass
        const det = inst === 'sawbass' ? [1] : [0.996, 1.004, 1];
        let x = 0;
        for (const d of det) { const p = (ph / (2 * Math.PI) * d) % 1; x += 2 * p - 1; }
        x /= det.length;
        const cut = inst === 'pad' ? 0.04 : inst === 'strings' ? 0.08 : inst === 'sawbass' ? 0.12 : 0.18;
        lp += cut * (x - lp);
        s = lp * (inst === 'sawbass' ? 0.8 : 0.5);
        break;
      }
      default: s = Math.sin(ph) * 0.5;
    }
    buf[start + i] += s * env * v;
  }
}

export function drum(buf, rate, hit, noise) {
  const start = Math.max(0, Math.floor(hit.t * rate));
  const len = Math.min(buf.length - start, Math.floor({ kick: 0.45, snare: 0.25, hat: 0.06, open: 0.25, crash: 1.4 }[hit.kind] * rate));
  let ph = 0;
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    let s = 0;
    if (hit.kind === 'kick') {
      const f = 48 + 110 * Math.exp(-t * 30);
      ph += 2 * Math.PI * f / rate;
      s = Math.sin(ph) * Math.exp(-t * 7) * 1.1 + (t < 0.004 ? noise() * 0.3 : 0);
    } else if (hit.kind === 'snare') {
      ph += 2 * Math.PI * 185 / rate;
      s = Math.sin(ph) * Math.exp(-t * 25) * 0.4 + noise() * Math.exp(-t * 18) * 0.55;
    } else {
      // metallic noise: a high pass by difference
      const x = noise();
      hp = x - prev;
      prev = x;
      const d = hit.kind === 'hat' ? 60 : hit.kind === 'open' ? 12 : 3;
      s = hp * Math.exp(-t * d) * (hit.kind === 'crash' ? 0.35 : 0.3);
    }
    buf[start + i] += s * hit.vel;
  }
}

/** A light stereo reverb (Schroeder: four combs and two all passes per side), mixed in at `wet`. */
export function reverb(mono, rate, wet, seconds) {
  const L = new Float32Array(mono.length);
  const R = new Float32Array(mono.length);
  const k = rate / 44100;
  const sides = [[1557, 1617, 1491, 1422], [1580, 1640, 1514, 1445]];
  const fb = Math.min(0.86, 0.7 + seconds * 0.05);
  sides.forEach((combs, side) => {
    const out = side ? R : L;
    for (const c of combs) {
      const n = Math.round(c * k);
      const line = new Float32Array(n);
      let idx = 0;
      let lp = 0;
      for (let i = 0; i < mono.length; i++) {
        const y = line[idx];
        lp = y * 0.8 + lp * 0.2;
        line[idx] = mono[i] + lp * fb;
        out[i] += y / combs.length;
        idx = idx + 1 === n ? 0 : idx + 1;
      }
    }
    for (const a of [225, 556]) {
      const n = Math.round((a + side * 23) * k);
      const line = new Float32Array(n);
      let idx = 0;
      for (let i = 0; i < mono.length; i++) {
        const b = line[idx];
        const x = out[i];
        line[idx] = x + b * 0.5;
        out[i] = b - x * 0.5;
        idx = idx + 1 === n ? 0 : idx + 1;
      }
    }
  });
  const ch = [new Float32Array(mono.length), new Float32Array(mono.length)];
  for (let i = 0; i < mono.length; i++) {
    ch[0][i] = mono[i] * (1 - wet * 0.4) + L[i] * wet;
    ch[1][i] = mono[i] * (1 - wet * 0.4) + R[i] * wet;
  }
  return ch;
}

const PART_MIX = { chords: { gain: 0.55, wet: 0.35, pan: -0.15 }, melody: { gain: 0.6, wet: 0.3, pan: 0.15 }, bass: { gain: 0.75, wet: 0.08, pan: 0 }, drums: { gain: 0.7, wet: 0.12, pan: 0 } };

/**
 * Renders each part to stereo audio of exactly `spec.seconds`, with a short fade at the end.
 * @returns {{ rate: number, stems: Record<string, Float32Array[]>, mix: Float32Array[] }}
 */
export function render(piece, { rate = 44100, parts = ['drums', 'bass', 'chords', 'melody'] } = {}) {
  const n = Math.round(piece.spec.seconds * rate);
  const inst = instrumentsFor(piece.spec.style);
  const stems = {};
  const mix = [new Float32Array(n), new Float32Array(n)];
  const wetMood = piece.spec.style === 'ambient' ? 1.6 : piece.spec.mood === 'calm' || piece.spec.mood === 'sad' ? 1.25 : 1;
  for (const p of parts) {
    const notes = piece.parts[p] || [];
    if (!notes.length) continue;
    const mono = new Float32Array(n + Math.round(rate * 0.1));
    const noise = noiseGen(piece.spec.seed + p.length * 7919);
    if (p === 'drums') for (const h of notes) drum(mono, rate, h, noise);
    else for (const nn of notes) voice(mono, rate, inst[p], nn, noise);
    const m = PART_MIX[p];
    const ch = reverb(mono.subarray(0, n), rate, Math.min(0.9, m.wet * wetMood), 1.2);
    const gl = m.gain * (1 - Math.max(0, m.pan));
    const gr = m.gain * (1 + Math.min(0, m.pan));
    for (let i = 0; i < n; i++) { ch[0][i] *= gl; ch[1][i] *= gr; }
    stems[p] = ch;
  }
  // gentle level: sum, find the peak, scale under -1 dBFS, soft clip what is left, fade the last 1.5 s
  for (const ch of Object.values(stems)) for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) mix[c][i] += ch[c][i];
  let peak = 0;
  for (const c of mix) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
  const g = peak > 0 ? Math.min(4, 0.89 / peak) : 1;
  const fade = Math.min(n, Math.round(rate * Math.min(1.5, piece.spec.seconds / 4)));
  const fadeIn = Math.round(rate * 0.01);
  const shape = (i) => (i < fadeIn ? i / fadeIn : 1) * (i >= n - fade ? (n - i) / fade : 1);
  for (const ch of [mix, ...Object.values(stems)]) {
    for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) ch[c][i] = Math.tanh(ch[c][i] * g * 1.05) * shape(i);
  }
  return { rate, stems, mix };
}

/** One call: request text to a written piece and its audio. */
export function makeMusic(text, o = {}) {
  const spec = readPrompt(text, o);
  const piece = compose(spec);
  const audio = render(piece, { rate: o.rate || 44100 });
  return { spec, piece, ...audio };
}
