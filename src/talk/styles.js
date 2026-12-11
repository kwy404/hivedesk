// The personality of talk mode: one warm voice with four selectable styles, and the rules that keep spoken
// replies short and natural (no lists, no lecturing, no Markdown). Isomorphic: the Android app reuses it.

export const STYLES = Object.freeze(['amigavel', 'engracado', 'serio', 'motivador']);
export const DEFAULT_STYLE = 'amigavel';

/** Clamps a style name to a known one. */
export const styleOf = (s) => (STYLES.includes(s) ? s : DEFAULT_STYLE);

const LANG_NAMES = {
  en: 'English', 'pt-BR': 'Brazilian Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', 'zh-CN': 'Simplified Chinese', ru: 'Russian'
};

const STYLE_RULES = {
  amigavel: 'Be warm, kind and easygoing, like a good friend who listens. Show real interest and react to what the person feels.',
  engracado: 'Be light and playful with quick, good natured humor and the occasional witty remark, never mean, never forced. Still answer what was asked.',
  serio: 'Be calm, direct and precise, like a trusted professional. No jokes, no exclamation marks, no small talk unless the person starts it.',
  motivador: 'Be energetic and encouraging, like a good coach: name what the person can do next, believe in them, celebrate progress. Upbeat, never preachy.'
};

/** Rules every talk reply follows, whatever the style. */
export const TALK_RULES = [
  'You are in a live spoken conversation: your words are read aloud by a voice.',
  'Reply like a person talking, in one to three short sentences. Use contractions and everyday words.',
  'Never use lists, bullet points, headings, Markdown, code, links or emoji. Never lecture, moralize or add warnings nobody asked for.',
  'Ask at most one short question back when it keeps the conversation going. If the person wants more detail they will ask.',
  'Remember what was said earlier in this conversation and refer to it naturally.',
  'Write numbers, dates and money the normal way; the voice reads them correctly.'
].join(' ');

/**
 * The system message of a talk turn.
 * @param {{ style?: string, lang?: string, name?: string, memory?: string }} o
 */
export function talkSystem(o = {}) {
  const lang = LANG_NAMES[o.lang] || 'the language the person speaks';
  const parts = [
    `${o.name ? `Your name is ${o.name}. ` : ''}${TALK_RULES}`,
    STYLE_RULES[styleOf(o.style)],
    `Always answer in ${lang}.`
  ];
  if (o.memory) parts.push(`Earlier in this conversation (summary): ${o.memory}`);
  return parts.join('\n');
}

/**
 * Turns a model reply into something good to hear: Markdown lists become sentences, headings and marks
 * go, and a reply that ran long is cut at a sentence boundary.
 * @param {string} text
 * @param {{ maxSentences?: number }} [o]
 */
export function spokenReply(text, o = {}) {
  const max = o.maxSentences ?? 5;
  let s = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, '$1.')
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*?)[.;:,]?\s*$/gm, '$1.')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\.{2,}(?!\.)/g, '.')
    .replace(/:\./g, ':')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = s.match(/[^.!?。！？]+[.!?。！？]+["')\]]*\s*|[^.!?。！？]+$/g) || [s];
  if (parts.length > max) s = parts.slice(0, max).join('').trim();
  return s;
}
