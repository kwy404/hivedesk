// The sentences live mode says out loud, in the user's language: i18n/parts/live.<code>.json over the
// English part (the same way src/voice/index.js reads the voice strings), with {placeholders}.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from '../../i18n/index.js';

const PARTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'i18n', 'parts');
export const LANGS = Object.freeze(['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru']);
const cache = new Map();

/** The live strings of a locale over the English ones. */
export function liveStrings(lang, dir = PARTS) {
  const code = LANGS.includes(lang) ? lang : 'en';
  const key = `${dir}|${code}`;
  if (cache.has(key)) return cache.get(key);
  const read = (c) => { try { return JSON.parse(fs.readFileSync(path.join(dir, `live.${c}.json`), 'utf8')); } catch { return {}; } };
  const table = { ...read('en'), ...(code === 'en' ? {} : read(code)) };
  cache.set(key, table);
  return table;
}

/** A translate function for one locale: s('live.say.reminder', { label }); ICU plurals like the UI. */
export function sayer(lang, dir) {
  const table = liveStrings(lang, dir);
  const code = LANGS.includes(lang) ? lang : 'en';
  return (key, params = {}) => {
    const msg = String(table[key] ?? key);
    try { return format(code, msg, params); } catch { return msg.replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? String(params[k]) : m)); }
  };
}
