// Pseudo-locale for tests: every English message of i18n/en.json, accented and about 40 % longer (every vowel
// twice, as long as German or Russian labels get), between the markers U+27E6 and U+27E7. It is never shipped as a language: the smoke stage test/smoke/stages/pseudo.mjs serves
// it in place of a real locale in a browser page and looks for
//   raw keys            "chat.send" on screen means a key with no message,
//   untranslated text   plain English on screen means a string that does not go through t(),
//   overflow            longer words that leave their button or the window mean a layout that only fits English.
// Placeholders and the ICU plural/select syntax of i18n/index.js are kept as they are ({name}, {n, plural, one
// {# file} other {# files}}), only the words around them change, so every message still formats.
// Usage: node scripts/pseudo-i18n.mjs [--en i18n/en.json] [--out file.json]   (stdout without --out)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OPEN = '\u27e6';
export const CLOSE = '\u27e7';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const LOWER_PSEUDO = ['à', 'ƀ', 'ç', 'ð', 'é', 'ƒ', 'ĝ', 'ĥ', 'î', 'ĵ', 'ķ', 'ļ', 'ɱ',
  'ñ', 'ö', 'þ', 'ǫ', 'ŕ', 'š', 'ţ', 'û', 'ṽ', 'ŵ', 'ẋ', 'ý', 'ž'];
const UPPER_PSEUDO = ['À', 'Ɓ', 'Ç', 'Ð', 'É', 'Ƒ', 'Ĝ', 'Ĥ', 'Î', 'Ĵ', 'Ķ', 'Ļ', 'Ḿ',
  'Ñ', 'Ö', 'Þ', 'Ǫ', 'Ŕ', 'Š', 'Ţ', 'Û', 'Ṽ', 'Ŵ', 'Ẋ', 'Ý', 'Ž'];
const MAP = new Map();
for (let i = 0; i < 26; i++) { MAP.set(LOWER[i], LOWER_PSEUDO[i]); MAP.set(LOWER[i].toUpperCase(), UPPER_PSEUDO[i]); }
const VOWEL = /[aeiouAEIOU]/;

/** Plain words: every letter accented, every vowel said twice (the lengthening). URLs stay as they are. */
function words(text) {
  return text.split(/(https?:\/\/\S+)/).map((part, i) => (i % 2 ? part : [...part].map((c) => {
    const m = MAP.get(c);
    if (!m) return c;
    return VOWEL.test(c) ? m + m.toLowerCase() : m;
  }).join(''))).join('');
}

/** Index of the "}" that closes the "{" at i, or -1. */
function closing(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return j;
  }
  return -1;
}

/** A message body: words outside braces are changed; {param} is kept; plural/select branches are changed inside. */
function body(s) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const open = s.indexOf('{', i);
    if (open < 0) { out += words(s.slice(i)); break; }
    out += words(s.slice(i, open));
    const end = closing(s, open);
    if (end < 0) { out += words(s.slice(open)); break; }
    out += arg(s.slice(open + 1, end));
    i = end + 1;
  }
  return out;
}

/** The inside of {...}: a parameter, or "name, plural|select|selectordinal, sel {msg} sel {msg} ...". */
function arg(inner) {
  const head = inner.match(/^(\s*[\w.]+\s*,\s*(?:plural|select|selectordinal)\s*,)/);
  if (!head) return `{${inner}}`;
  let out = head[1];
  let rest = inner.slice(head[1].length);
  while (rest.length) {
    const sel = rest.match(/^(\s*(?:offset:\d+\s+)?[=\w-]+\s*)\{/);
    if (!sel) { out += rest; break; }
    const start = sel[1].length;
    const end = closing(rest, start);
    if (end < 0) { out += rest; break; }
    out += `${sel[1]}{${body(rest.slice(start + 1, end))}}`;
    rest = rest.slice(end + 1);
  }
  return `{${out}}`;
}

/** One message in the pseudo-locale. */
export function pseudo(message) {
  const s = String(message ?? '');
  if (!s.trim()) return s;
  return OPEN + body(s) + CLOSE;
}

/** The whole table: same keys as English. */
export function pseudoTable(en) {
  return Object.fromEntries(Object.entries(en).map(([k, v]) => [k, typeof v === 'string' ? pseudo(v) : v]));
}

/** True when a text looks pseudo-localized (a marker or an accented letter of the table). */
const PSEUDO_CHARS = new RegExp(`[${[...LOWER_PSEUDO, ...UPPER_PSEUDO].join('')}]`);
export const looksPseudo = (text) => String(text).includes(OPEN) || String(text).includes(CLOSE) || PSEUDO_CHARS.test(String(text));

/**
 * English words the app shows only when a string skipped t(): every word of 4 or more letters in the English
 * messages, less the words of messages a real locale keeps in English on purpose (brand and product names,
 * formats; the values equal in `kept`, for example pt-BR) and the language names.
 */
export function englishVocabulary(en, kept = {}, extra = []) {
  const split = (v) => String(v).replace(/\{[^{}]*\}/g, ' ').match(/[A-Za-z]{4,}/g) || [];
  const allow = new Set(extra.flatMap(split).map((w) => w.toLowerCase()));
  for (const [k, v] of Object.entries(en)) if (typeof v === 'string' && kept[k] === v) for (const w of split(v)) allow.add(w.toLowerCase());
  const vocab = new Set();
  for (const v of Object.values(en)) if (typeof v === 'string') for (const w of split(v)) { const l = w.toLowerCase(); if (!allow.has(l)) vocab.add(l); }
  return vocab;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg2 = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const en = JSON.parse(fs.readFileSync(arg2('--en', path.join(root, 'i18n', 'en.json')), 'utf8'));
  const text = JSON.stringify(pseudoTable(en), null, 2) + '\n';
  const out = arg2('--out', null);
  if (out) { fs.writeFileSync(out, text); console.log(`pseudo-i18n: ${Object.keys(en).length} messages to ${out}`); } else process.stdout.write(text);
}
