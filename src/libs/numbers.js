// Numbers and money written for people ("1.234,56", "R$ 10,50", "(1.234,56)", "45%") in a spreadsheet column,
// read with numberparrot: the clear cells of a column decide its decimal separator for the unclear ones
// ("1,234" next to "12,5" is 1.234, not 1234). Node side only: the isomorphic readers (src/docs/csv.js, also
// served to the browser and the phone) take the result as an optional `column` function and keep their own
// rule when it is missing.
import { loadLib, noteUse } from './index.js';

// Only cells that look like a number, an amount or a percent: a version "v1.2", "1.5K" or a date stays text.
const SHAPE = /^\(?\s*[-+−]?\s*(?:R\$|[A-Z]{3}\s?|[$€£¥₩₹₽])?\s*[-+−]?\d[\d.,'\s  ]*\s*(?:%|[$€£¥₽]|\s?[A-Z]{3})?\s*\)?$/;

/** Locales to try for a column, the person's first. */
export function candidatesFor(lang, defaults) {
  const list = [...(defaults || ['en-US', 'pt-BR', 'de-DE', 'fr-FR'])];
  const l = String(lang || '').trim();
  if (!l) return list;
  const pick = list.find((c) => c.toLowerCase() === l.toLowerCase()) || list.find((c) => c.split('-')[0] === l.split('-')[0]) || l;
  return [pick, ...list.filter((c) => c !== pick)];
}

/**
 * A column reader for readCsv({ column }), or null when numberparrot cannot load (the readers then keep theirs).
 * column(values) returns one number or null (text) per cell.
 * @param {{ lang?: string }} [o]
 */
export async function columnReader(o = {}) {
  const np = await loadLib('numberparrot');
  if (!np?.parseColumn) return null;
  const candidates = candidatesFor(o.lang, np.DEFAULT_CANDIDATES);
  return {
    candidates,
    column(values) {
      const cells = values.map((v) => String(v ?? '').trim());
      const shaped = cells.map((c) => (c && SHAPE.test(c) ? c : ''));
      if (!shaped.some(Boolean)) return cells.map(() => null);
      noteUse('numberparrot', 'spreadsheet column');
      const r = np.parseColumn(shaped, candidates);
      return shaped.map((c, i) => (c && Number.isFinite(r.values[i]) ? r.values[i] : null));
    }
  };
}

/** One amount with its currency ("R$ 1.234,56" -> { amount: 1234.56, currency: 'BRL' }), or null. */
export async function parseMoney(text, lang = 'pt-BR') {
  const np = await loadLib('numberparrot');
  if (!np?.parseCurrency) return null;
  try {
    const r = np.parseCurrency(String(text), lang);
    if (!Number.isFinite(r?.amount)) return null;
    noteUse('numberparrot', 'money');
    return { amount: r.amount, currency: r.currency || null, symbol: r.symbol || null };
  } catch { return null; }
}
