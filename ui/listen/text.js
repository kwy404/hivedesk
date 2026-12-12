// Text helpers of live captions and of class and meeting notes. Pure (no DOM, no node: imports): the page,
// the engine (src/captions, src/notes) and the tests share them.

/** The languages the captions speak and translate to (the app's ten), with their English names for the prompt. */
export const LANGS = { en: 'English', 'pt-BR': 'Brazilian Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', 'zh-CN': 'Simplified Chinese', ru: 'Russian' };
export const LANG_CODES = Object.keys(LANGS);

const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);
const fold = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Removes from `next` the words that repeat the end of `prev` (chunks of audio overlap a little so no word is
 * cut; whisper then writes the overlap twice). Up to `max` words are compared.
 */
export function dedupeOverlap(prev, next, max = 8) {
  const a = words(prev).map(fold);
  const b = words(next);
  const bf = b.map(fold);
  for (let n = Math.min(max, a.length, b.length); n >= 1; n--) {
    let same = true;
    for (let i = 0; i < n; i++) if (a[a.length - n + i] !== bf[i] || !bf[i]) { same = false; break; }
    if (same) return b.slice(n).join(' ');
  }
  return b.join(' ');
}

/** Seconds as "00:01:02,345" (SRT) or "00:01:02.345" (WebVTT). */
export function stamp(sec, sep = ',') {
  const ms = Math.max(0, Math.round(Number(sec || 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

/** "1:02" or "1:02:03" for the transcript and notes. */
export function clockOf(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

const lineText = (l, which) => (which === 'translation' ? l.translation || l.text : which === 'both' && l.translation ? `${l.text}\n${l.translation}` : l.text);

/**
 * A transcript in a file format.
 * @param {Array<{ t0: number, t1: number, text: string, translation?: string, speaker?: string }>} lines
 * @param {'txt'|'srt'|'vtt'|'md'} format
 * @param {{ which?: 'text'|'translation'|'both', title?: string }} [o]
 */
export function formatTranscript(lines, format = 'txt', o = {}) {
  const list = (lines || []).filter((l) => l && String(l.text || '').trim());
  const which = o.which || 'both';
  if (format === 'srt') return list.map((l, i) => `${i + 1}\n${stamp(l.t0)} --> ${stamp(Math.max(l.t1, l.t0 + 0.5))}\n${lineText(l, which)}\n`).join('\n');
  if (format === 'vtt') return `WEBVTT\n\n${list.map((l) => `${stamp(l.t0, '.')} --> ${stamp(Math.max(l.t1, l.t0 + 0.5), '.')}\n${lineText(l, which)}\n`).join('\n')}`;
  const who = (l) => (l.speaker ? `${l.speaker}: ` : '');
  if (format === 'md') return `${o.title ? `# ${o.title}\n\n` : ''}${list.map((l) => `**${clockOf(l.t0)}** ${who(l)}${lineText(l, which).replace(/\n/g, '  \n')}`).join('\n\n')}\n`;
  return `${o.title ? `${o.title}\n\n` : ''}${list.map((l) => `[${clockOf(l.t0)}] ${who(l)}${lineText(l, which).replace(/\n/g, ' / ')}`).join('\n')}\n`;
}

/** The chat messages that translate one caption line (the line before gives context, never translated again). */
export function translateMessages(text, to, { context = '', from = '' } = {}) {
  const lang = LANGS[to] || to;
  const src = from && LANGS[from] ? ` from ${LANGS[from]}` : '';
  return [
    { role: 'system', content: `You translate live subtitles${src} into ${lang}. Answer with the translation only: no notes, no quotes, no explanations. Keep names and numbers. If the text is already in ${lang}, repeat it as it is.${context ? ` The previous subtitle was: "${String(context).slice(-300)}" (for context only, do not translate it).` : ''}` },
    { role: 'user', content: String(text).slice(0, 2000) }
  ];
}

/** Cleans what a small model answers for a translation: one paragraph, no quotes or labels around it. */
export function cleanTranslation(s) {
  let out = String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  out = out.replace(/^(translation|tradu[cç][aã]o|traducci[oó]n|traduction|[uü]bersetzung|traduzione)\s*:\s*/i, '');
  out = out.replace(/^["'“«](.*)["'”»]$/s, '$1').trim();
  return out.split(/\n{2,}/)[0].replace(/\s+/g, ' ').trim();
}
