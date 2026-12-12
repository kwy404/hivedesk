// The parts of the Areas window that do not touch the page: the kit name and summary in a locale, the search,
// the grouping by category, the remembered kit mode and the text of a calculator result. Tested in node.

const KEY = 'hivedesk.kit';

/** Text in a locale from a { 'pt-BR': ..., en: ... } map: the locale, its language, pt-BR for pt, then en, then pt-BR. */
export function pick(map, lang) {
  const m = map || {};
  const l = String(lang || 'en');
  return m[l] || m[l.split('-')[0]] || (l.startsWith('pt') ? m['pt-BR'] : null) || m.en || m['pt-BR'] || '';
}

/** Folds case and accents ("Nutrição" matches "nutricao"). */
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * The kits that match a search, by name in any locale, summary, exam names and keywords.
 * @param {Array<{ id: string, names: object, summary: object, exams?: string[], keywords?: string[] }>} kits
 */
export function filterKits(kits, query) {
  const q = fold(query).trim();
  if (!q) return kits;
  const words = q.split(/\s+/);
  return kits.filter((k) => {
    const hay = fold([k.id, ...Object.values(k.names || {}), ...Object.values(k.summary || {}), ...(k.exams || []), ...(k.keywords || [])].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** Kits by category in the engine's order; the person's own kits form the last group ('mine'). */
export function groupKits(kits, categories) {
  const out = [];
  for (const c of categories || []) {
    const items = kits.filter((k) => !k.custom && k.category === c);
    if (items.length) out.push({ id: c, items });
  }
  const mine = kits.filter((k) => k.custom);
  if (mine.length) out.push({ id: 'mine', items: mine });
  return out;
}

/** The kit mode the chat is in ({ id, flow, name }), remembered across restarts. */
export function loadCurrent(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage?.getItem(KEY) || 'null');
    return v && typeof v.id === 'string' ? { id: v.id, flow: typeof v.flow === 'string' ? v.flow : null, name: String(v.name || v.id) } : null;
  } catch { return null; }
}

export function saveCurrent(cur, storage = globalThis.localStorage) {
  try {
    if (cur) storage?.setItem(KEY, JSON.stringify({ id: cur.id, flow: cur.flow || null, name: cur.name || cur.id }));
    else storage?.removeItem(KEY);
  } catch { /* private mode: the kit lasts this session */ }
}

/** A number for people: locale digits, at most `digits` decimals (default 2). */
export function fmtValue(v, lang, digits) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return String(v ?? '');
  const d = Number.isInteger(digits) ? digits : Math.abs(v) >= 1000 ? 0 : 2;
  try { return new Intl.NumberFormat(lang || 'en', { maximumFractionDigits: d }).format(v); } catch { return String(Math.round(v * 10 ** d) / 10 ** d); }
}
