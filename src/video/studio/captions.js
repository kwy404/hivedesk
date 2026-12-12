// Captions from speech: the sound is cut at its pauses into short pieces, each piece is written down by the
// local speech recognition, and the words of a piece get times spread over it by their length (the local
// recognizer gives one text per piece, not per word, so word times are an estimate inside each piece).
// The words then become caption cues of a few words each. Pure, unit tested.

/**
 * Speech pieces from silences: the gaps between silences, each at most maxLen (long ones are cut evenly).
 * @returns {Array<{ s: number, e: number }>}
 */
export function speechPieces(silences, duration, { maxLen = 12, minLen = 0.3 } = {}) {
  const out = [];
  let at = 0;
  const push = (s, e) => {
    if (e - s < minLen) return;
    const n = Math.ceil((e - s) / maxLen);
    for (let i = 0; i < n; i++) out.push({ s: s + ((e - s) * i) / n, e: s + ((e - s) * (i + 1)) / n });
  };
  for (const x of [...silences].sort((a, b) => a.s - b.s)) {
    if (x.s > at) push(at, x.s);
    at = Math.max(at, x.e);
  }
  if (duration > at) push(at, duration);
  return out.map((p) => ({ s: Math.round(p.s * 1000) / 1000, e: Math.round(p.e * 1000) / 1000 }));
}

/**
 * Word times inside a piece of speech, spread by word length (a short pause after a sentence end).
 * @returns {Array<{ w: string, s: number, e: number }>}
 */
export function spreadWords(text, s, e) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return [];
  const weight = (w) => Math.max(2, w.length) + (/[.!?,;:]$/.test(w) ? 2 : 0);
  const sum = words.reduce((n, w) => n + weight(w), 0);
  const out = [];
  let at = s;
  for (const w of words) {
    const d = ((e - s) * weight(w)) / sum;
    out.push({ w, s: Math.round(at * 1000) / 1000, e: Math.round((at + d * 0.92) * 1000) / 1000 });
    at += d;
  }
  return out;
}

/**
 * Caption cues from timed words: at most maxWords words and maxChars characters, a new cue after a sentence
 * end or a pause longer than pauseGap.
 * @returns {Array<{ s: number, e: number, text: string, words: Array<{ w: string, s: number, e: number }> }>}
 */
export function cuesFromWords(words, { maxWords = 6, maxChars = 36, pauseGap = 0.6 } = {}) {
  const cues = [];
  let cur = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = words[i - 1];
    const brk = !cur || cur.words.length >= maxWords || (cur.text.length + 1 + w.w.length > maxChars)
      || (prev && w.s - prev.e > pauseGap) || (prev && /[.!?]$/.test(prev.w));
    if (brk) { cur = { s: w.s, e: w.e, text: w.w, words: [w] }; cues.push(cur); } else { cur.words.push(w); cur.text += ` ${w.w}`; cur.e = w.e; }
  }
  // a cue stays until the next one starts when the gap is short, so captions do not blink
  for (let i = 0; i < cues.length - 1; i++) if (cues[i + 1].s - cues[i].e < 0.5) cues[i].e = cues[i + 1].s;
  return cues;
}

/** SubRip text of cues (for download next to the video). */
export function toSrt(cues) {
  const ts = (x) => {
    const ms = Math.max(0, Math.round(x * 1000));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  };
  return cues.map((c, i) => `${i + 1}\n${ts(c.s)} --> ${ts(c.e)}\n${c.text}\n`).join('\n');
}

/**
 * The transcript as editable text with the times of every word, and the source ranges to keep after the
 * person deleted words from it (text-based editing).
 * @param {Array<{ w: string, s: number, e: number }>} words
 * @param {Set<number> | number[]} removed indexes of the words taken out
 * @returns {Array<{ s: number, e: number }>} ranges to keep, in the same time as the words
 */
export function keepFromTranscript(words, removed, { from = 0, to, pad = 0.05 } = {}) {
  const gone = removed instanceof Set ? removed : new Set(removed);
  const keep = [];
  let at = from;
  let i = 0;
  while (i < words.length) {
    if (!gone.has(i)) { i++; continue; }
    let j = i;
    while (j + 1 < words.length && gone.has(j + 1)) j++;
    const cutS = Math.max(from, words[i].s - pad);
    const cutE = j + 1 < words.length ? Math.max(cutS, words[j + 1].s - pad) : (to ?? words[j].e);
    if (cutS > at + 0.02) keep.push({ s: at, e: cutS });
    at = Math.max(at, cutE);
    i = j + 1;
  }
  const end = to ?? (words.length ? words[words.length - 1].e : from);
  if (end > at + 0.02) keep.push({ s: at, e: end });
  return keep;
}
