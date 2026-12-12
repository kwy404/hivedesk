// Word error rate of a voice: what speech to text heard back against what the voice was asked to say. Both sides go
// through the same speech normalization (digits, money and dates as words), then lower case, no accents, no
// punctuation, so "15%" heard and "quinze por cento" said count as the same words. Pure, isomorphic.
import { normalizeForSpeech } from '../talk/normalize.js';

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** The words a text says, normalized for comparison. */
export function werWords(text, lang = 'en') {
  return fold(normalizeForSpeech(String(text || ''), lang))
    .replace(/['\u2019]/g, '')
    // "p m" (as the voice is told to say it) and "PM" (as speech to text writes it) are the same word
    .replace(/\b([ap])[ .]?m\b\.?/g, '$1m')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Edit distance between two word lists (substitutions, deletions, insertions). */
export function editDistance(ref, hyp) {
  const prev = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= hyp.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[hyp.length];
}

/**
 * @param {string} said   what the voice was asked to say
 * @param {string} heard  what speech to text heard
 * @param {string} [lang]
 * @returns {{ wer: number, errors: number, words: number }}
 */
export function wordErrorRate(said, heard, lang = 'en') {
  const ref = werWords(said, lang);
  const hyp = werWords(heard, lang);
  const errors = editDistance(ref, hyp);
  return { wer: ref.length ? errors / ref.length : hyp.length ? 1 : 0, errors, words: ref.length };
}

/** The pooled rate of several sentences (errors over words, so long sentences weigh more). */
export function pooledWer(items) {
  const errors = items.reduce((n, x) => n + (x.errors || 0), 0);
  const words = items.reduce((n, x) => n + (x.words || 0), 0);
  return words ? errors / words : 0;
}
