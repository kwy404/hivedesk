// The developer mode strings in the user's language. Keys live in i18n/parts/dev.<locale>.json until
// they are merged into i18n/<locale>.json; this reads the merged table first, then the parts file of the
// locale, then the English parts file, then the English text given by the caller.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { say, localeOf } from '../say.js';
import { format } from '../../../i18n/index.js';

const PARTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'i18n', 'parts');
const tables = new Map();

function part(code) {
  if (!tables.has(code)) {
    let t = {};
    try { t = JSON.parse(fs.readFileSync(path.join(PARTS, `dev.${code}.json`), 'utf8')); } catch { /* not translated yet */ }
    tables.set(code, t);
  }
  return tables.get(code);
}

/** One developer mode string: the key in the locale, else the given English text. */
export function devText(lang, key, params = {}, fallback = key) {
  const code = localeOf(lang);
  const merged = say(code, key, params);
  if (merged !== key) return merged;
  const msg = part(code)[key] ?? part('en')[key] ?? fallback;
  try { return format(code, msg, params); } catch { return msg; }
}
