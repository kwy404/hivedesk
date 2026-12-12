// Live build canvas strings. The keys live in i18n/parts/canvas.<code>.json; the coordinator merges the
// parts into i18n/<locale>.json. Until then this reads the part of the current language from the engine
// (GET /api/canvas/strings) so a key never shows raw. Once merged, t() finds every key first.

import { t, has, locale, onLocale } from '../js/i18n.js';
import { format } from '/i18n/index.js';

const parts = new Map(); // code -> messages

/** Loads the part of the current language (and English as the fallback). Never rejects. */
export async function loadCanvasStrings() {
  const get = async (code) => {
    if (parts.has(code)) return;
    try {
      const r = await fetch(`/api/canvas/strings?lang=${encodeURIComponent(code)}`, { credentials: 'same-origin', cache: 'no-store' });
      parts.set(code, r.ok ? await r.json() : {});
    } catch { parts.set(code, {}); }
  };
  await Promise.all([get('en'), get(locale())]);
}

/** Translates a canvas key: the merged tables first, then the part of the language, then English. */
export function tr(key, params) {
  if (has(key)) return t(key, params);
  const msg = parts.get(locale())?.[key] ?? parts.get('en')?.[key];
  if (msg == null) return key;
  try { return format(locale(), msg, params); } catch { return msg; }
}

export { onLocale };
