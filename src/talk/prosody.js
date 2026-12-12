// Prosody for one spoken sentence: how fast, how varied and how long the breath after it is, from the style
// of the conversation and the feeling of the words. Piper exposes speed (length_scale), expressiveness
// (noise_scale, noise_w) and the silence after a sentence; this picks them per sentence, so a joke sounds
// lighter than bad news and a question leaves room for an answer. Isomorphic and pure.

const BASE = {
  amigavel: { rate: 1, expr: 0.72, pauseMs: 300 },
  engracado: { rate: 1.06, expr: 0.8, pauseMs: 260 },
  serio: { rate: 0.96, expr: 0.55, pauseMs: 360 },
  motivador: { rate: 1.08, expr: 0.8, pauseMs: 240 }
};

// Words that carry a feeling, folded (no accents, lower case). A few per language of the app.
const SAD = ['sinto muito', 'lamento', 'infelizmente', 'que pena', 'triste', 'perda', 'faleceu', 'morreu', 'sorry', 'unfortunately', 'sad', 'passed away', 'lo siento', 'desole', 'leider', 'mi dispiace', 'жаль'];
const HAPPY = ['parabens', 'que legal', 'que otimo', 'incrivel', 'adorei', 'maravilh', 'demais', 'haha', 'kkk', 'congrat', 'awesome', 'great', 'amazing', 'love it', 'genial', 'felicidades', 'bravo', 'fantastic'];
const CALM = ['respira', 'calma', 'tranquil', 'devagar', 'relax', 'breathe', 'slowly', 'tranquilo'];

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const has = (f, list) => list.some((w) => f.includes(w));

/**
 * The feeling of a sentence: 'sad', 'happy', 'calm', 'question' or 'neutral'.
 * @param {string} sentence
 */
export function emotionOf(sentence) {
  const f = fold(sentence);
  if (has(f, SAD)) return 'sad';
  if (has(f, CALM)) return 'calm';
  if (has(f, HAPPY) || /!\s*$/.test(sentence)) return 'happy';
  if (/[?？]\s*$/.test(sentence)) return 'question';
  return 'neutral';
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v) => Math.round(v * 100) / 100;

/**
 * Piper settings for one sentence.
 * @param {string} sentence
 * @param {{ style?: string, rate?: number, index?: number, last?: boolean }} [o]  rate: the user's speed (1 = normal)
 * @returns {{ emotion: string, lengthScale: number, noiseScale: number, noiseW: number, pauseMs: number }}
 */
export function prosodyFor(sentence, o = {}) {
  const b = BASE[o.style] || BASE.amigavel;
  const emotion = emotionOf(sentence);
  let rate = b.rate * (Number(o.rate) || 1);
  let expr = b.expr;
  let pause = b.pauseMs;
  if (emotion === 'sad') { rate *= 0.9; expr -= 0.15; pause += 160; }
  else if (emotion === 'calm') { rate *= 0.92; expr -= 0.1; pause += 120; }
  else if (emotion === 'happy') { rate *= 1.04; expr += 0.08; pause -= 40; }
  else if (emotion === 'question') { pause += 80; }
  // a breath: longer sentences are followed by a slightly longer pause, short ones run on
  const words = String(sentence || '').trim().split(/\s+/).length;
  pause += clamp((words - 8) * 12, -60, 120);
  // the same sentence always gets the same small variation, so a replay sounds the same
  let h = 0;
  for (const c of String(sentence)) h = (h * 31 + c.charCodeAt(0)) | 0;
  pause += (Math.abs(h) % 7) * 10 - 30;
  if (o.last) pause = 0;
  return {
    emotion,
    lengthScale: round(clamp(1 / rate, 0.7, 1.4)),
    noiseScale: round(clamp(expr, 0.4, 0.9)),
    noiseW: round(clamp(expr + 0.1, 0.5, 1)),
    pauseMs: Math.round(clamp(pause, 0, 900))
  };
}

// Where a long sentence can take a breath when it has no comma: before these words.
const JOINERS = /\s(?=(?:e|mas|porque|porém|então|quando|enquanto|and|but|because|so|while|when|y|pero|porque|et|mais|parce|und|aber|weil|ma|perché|и|но|потому)\s)/giu;

/**
 * A long sentence cut into breath groups, the way a person breathes while reading it: at commas, semicolons and
 * colons first, then before a joining word ("e", "mas", "and", "but") when a piece is still long. Short sentences stay
 * whole. Each group keeps its punctuation, so the voice still hears the comma.
 * @param {string} sentence
 * @param {{ maxWords?: number }} [o]
 * @returns {string[]}
 */
export function breathGroups(sentence, { maxWords = 16 } = {}) {
  const s = String(sentence || '').replace(/\s+/g, ' ').trim();
  const words = (t) => (t.match(/\S+/g) || []).length;
  if (!s || words(s) <= maxWords) return s ? [s] : [];
  // pieces at clause punctuation (not inside numbers like 1,5)
  const pieces = s.split(/(?<=[,;:])\s+(?!\d)/).flatMap((p) => (words(p) > maxWords ? p.split(JOINERS) : [p])).map((p) => p.trim()).filter(Boolean);
  const groups = [];
  let cur = '';
  for (const p of pieces) {
    // short pieces ride with their neighbour: a breath every three words sounds worse than none
    if (cur && words(cur) + words(p) > maxWords && words(cur) >= 4) { groups.push(cur); cur = p; } else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) {
    if (groups.length && words(cur) < 3) groups[groups.length - 1] += ` ${cur}`;
    else groups.push(cur);
  }
  return groups;
}

/** The breath between two groups of one sentence: shorter than the pause after a sentence, slightly varied. */
export function breathMs(group, style) {
  let h = 0;
  for (const c of String(group)) h = (h * 33 + c.charCodeAt(0)) | 0;
  const base = style === 'serio' ? 200 : style === 'motivador' ? 140 : 170;
  return base + (Math.abs(h) % 5) * 12 - 24;
}
