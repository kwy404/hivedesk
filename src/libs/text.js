// Titles cut to a length without breaking an emoji, a flag or an accented letter in half: @kwy404/graphemely
// counts grapheme clusters (UAX #29) and puts the ellipsis inside the limit. Sync, for code that names things:
// the library is loaded at engine start (src/libs/plugin.js); until then, and without it, Intl.Segmenter does
// the same count.
import { loadLib, libNow, noteUse } from './index.js';

const ELLIPSIS = '…';
loadLib('@kwy404/graphemely');

function graphemesOf(s) {
  try { return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment); } catch { return Array.from(s); }
}

/**
 * At most `max` graphemes, the ellipsis included when the text was cut. Whitespace runs become one space.
 * @param {unknown} text
 * @param {number} max
 * @param {{ ellipsis?: string, wordBoundary?: boolean }} [o]
 */
export function cutTitle(text, max, o = {}) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const limit = Math.max(1, Math.floor(max));
  const ellipsis = o.ellipsis ?? ELLIPSIS;
  const lib = libNow('@kwy404/graphemely');
  if (lib?.truncate) {
    try {
      noteUse('@kwy404/graphemely', 'title');
      return lib.truncate(s, limit, { ellipsis, wordBoundary: !!o.wordBoundary });
    } catch { /* fall back */ }
  }
  const g = graphemesOf(s);
  if (g.length <= limit) return s;
  const e = graphemesOf(ellipsis).length;
  if (e >= limit) return g.slice(0, limit).join('');
  return g.slice(0, limit - e).join('').trimEnd() + ellipsis;
}
