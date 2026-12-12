// CSL locales: terms (forms, singular and plural, gender), ordinals, localized date formats and style
// options, with the fallback chain of the CSL specification (the style's own locale elements first, then
// the locale file of the language, its primary dialect and finally en-US). Isomorphic.
import { parseXml, elements, child, textOf } from './xml.js';

/** The primary dialect of each language (CSL specification, appendix "Primary dialects"). */
export const PRIMARY_DIALECTS = {
  af: 'af-ZA', ar: 'ar', bg: 'bg-BG', ca: 'ca-AD', cs: 'cs-CZ', cy: 'cy-GB', da: 'da-DK', de: 'de-DE', el: 'el-GR',
  en: 'en-US', es: 'es-ES', et: 'et-EE', eu: 'eu', fa: 'fa-IR', fi: 'fi-FI', fr: 'fr-FR', he: 'he-IL', hi: 'hi-IN',
  hr: 'hr-HR', hu: 'hu-HU', id: 'id-ID', is: 'is-IS', it: 'it-IT', ja: 'ja-JP', km: 'km-KH', ko: 'ko-KR',
  la: 'la', lt: 'lt-LT', lv: 'lv-LV', mn: 'mn-MN', nb: 'nb-NO', nl: 'nl-NL', nn: 'nn-NO', pl: 'pl-PL',
  pt: 'pt-PT', ro: 'ro-RO', ru: 'ru-RU', sk: 'sk-SK', sl: 'sl-SI', sr: 'sr-RS', sv: 'sv-SE', th: 'th-TH',
  tr: 'tr-TR', uk: 'uk-UA', vi: 'vi-VN', zh: 'zh-CN'
};

/** Normalizes a language tag to the CSL form ("pt_br" and "pt-br" become "pt-BR"). */
export function normalizeLang(lang) {
  const s = String(lang || '').trim().replace(/_/g, '-');
  if (!s) return '';
  const [a, b, ...rest] = s.split('-');
  return [a.toLowerCase(), ...(b ? [b.length === 2 ? b.toUpperCase() : b] : []), ...rest].join('-');
}

/** The locale file names to try for a language, best first: "pt-BR" -> pt-BR, pt-PT, en-US. */
export function localeChain(lang) {
  const l = normalizeLang(lang) || 'en-US';
  const out = [l];
  const base = l.split('-')[0];
  if (PRIMARY_DIALECTS[base] && !out.includes(PRIMARY_DIALECTS[base])) out.push(PRIMARY_DIALECTS[base]);
  if (!out.includes('en-US')) out.push('en-US');
  return out;
}

/**
 * Reads one locale element (a locale file root or a <locale> in a style) into a plain object.
 * @param {import('./xml.js').XmlNode} node
 */
export function readLocaleNode(node) {
  const lang = normalizeLang(node.attrs['xml:lang'] || '');
  const out = { lang, options: {}, dates: {}, terms: new Map(), hasOrdinals: false };
  const opts = child(node, 'style-options');
  if (opts) {
    if ('punctuation-in-quote' in opts.attrs) out.options.punctuationInQuote = opts.attrs['punctuation-in-quote'] === 'true';
    if ('limit-day-ordinals-to-day-1' in opts.attrs) out.options.limitDayOrdinalsToDay1 = opts.attrs['limit-day-ordinals-to-day-1'] === 'true';
  }
  for (const d of elements(node, 'date')) out.dates[d.attrs.form || 'text'] = d;
  const terms = child(node, 'terms');
  for (const t of elements(terms, 'term')) {
    const name = t.attrs.name;
    if (!name) continue;
    const form = t.attrs.form || 'long';
    const single = child(t, 'single');
    const multiple = child(t, 'multiple');
    const entry = {
      single: single ? textOf(single) : textOf(t),
      multiple: multiple ? textOf(multiple) : single ? textOf(single) : textOf(t),
      gender: t.attrs.gender || '',
      genderForm: t.attrs['gender-form'] || '',
      match: t.attrs.match || ''
    };
    if (/^(long-)?ordinal(-\d\d)?$/.test(name)) out.hasOrdinals = true;
    const key = `${name}|${form}`;
    if (!out.terms.has(key)) out.terms.set(key, []);
    out.terms.get(key).push(entry);
  }
  return out;
}

/** Parses a locale file (XML text) into the plain object of readLocaleNode. */
export const parseLocale = (xml) => readLocaleNode(parseXml(xml));

const FORM_FALLBACK = { 'verb-short': ['verb-short', 'verb', 'long'], symbol: ['symbol', 'short', 'long'], short: ['short', 'long'], verb: ['verb', 'long'], long: ['long'] };

/**
 * A resolved locale: a priority list of locale objects (style locales first, then files).
 * @param {object[]} layers readLocaleNode results, best first
 */
export function createLocale(layers) {
  const list = layers.filter(Boolean);
  const lang = list.find((l) => l.lang)?.lang || 'en-US';
  // CSL 1.0.1: ordinal terms defined in a layer replace every ordinal term of the layers after it.
  const ordinalLayer = list.find((l) => l.hasOrdinals);
  const options = {};
  for (const l of [...list].reverse()) Object.assign(options, l.options);

  const find = (name, form, gender) => {
    const isOrd = /^(long-)?ordinal(-\d\d)?$/.test(name);
    for (const f of FORM_FALLBACK[form] || [form, 'long']) {
      for (const l of isOrd && ordinalLayer ? [ordinalLayer] : list) {
        const entries = l.terms.get(`${name}|${f}`);
        if (!entries) continue;
        if (gender) {
          const g = entries.find((e) => e.genderForm === gender);
          if (g) return g;
        }
        return entries.find((e) => !e.genderForm) || entries[0];
      }
    }
    return null;
  };

  return {
    lang,
    options: { punctuationInQuote: !!options.punctuationInQuote, limitDayOrdinalsToDay1: !!options.limitDayOrdinalsToDay1 },
    /**
     * A term, or null when no layer defines it.
     * @param {string} name
     * @param {{ form?: string, plural?: boolean, gender?: string }} [o]
     */
    term(name, o = {}) {
      const e = find(name, o.form || 'long', o.gender);
      if (!e) return null;
      return o.plural ? e.multiple : e.single;
    },
    /** The gender of a term ("masculine", "feminine" or ""), used to pick gendered ordinals. */
    gender(name) {
      for (const l of list) {
        const e = l.terms.get(`${name}|long`);
        if (e?.[0]?.gender) return e[0].gender;
      }
      return '';
    },
    /** The localized date format element for 'text' or 'numeric'. */
    date(form) {
      for (const l of list) if (l.dates[form]) return l.dates[form];
      return null;
    },
    /** "1st", "2nd" (ordinal suffix rules of CSL 1.0.1 with gender). */
    ordinal(n, gender = '') {
      const num = Math.trunc(Number(n));
      if (!Number.isFinite(num)) return String(n);
      return `${num}${ordinalSuffix(num, gender)}`;
    },
    /** "first", "second" for 1 to 10, else the ordinal. */
    longOrdinal(n, gender = '') {
      const num = Math.trunc(Number(n));
      if (num >= 1 && num <= 10) {
        const name = `long-ordinal-${String(num).padStart(2, '0')}`;
        const e = find(name, 'long', gender);
        if (e) return e.single;
      }
      return this.ordinal(num, gender);
    }
  };

  function ordinalSuffix(num, gender) {
    const pick = (name, test) => {
      const layers = ordinalLayer ? [ordinalLayer] : list;
      for (const l of layers) {
        const entries = l.terms.get(`${name}|long`);
        if (!entries) continue;
        const ok = entries.filter(test);
        if (!ok.length) continue;
        return (gender && ok.find((e) => e.genderForm === gender)) || ok.find((e) => !e.genderForm) || ok[0];
      }
      return null;
    };
    const two = num % 100;
    const one = num % 10;
    // whole-number matches first, then last two digits, then last digit
    if (num < 100) {
      const w = pick(`ordinal-${String(num).padStart(2, '0')}`, (e) => e.match === 'whole-number');
      if (w) return w.single;
    }
    if (two >= 10) {
      const t = pick(`ordinal-${String(two).padStart(2, '0')}`, (e) => e.match !== 'whole-number' && e.match !== 'last-digit');
      if (t) return t.single;
    }
    if (two < 10) {
      const z = pick(`ordinal-${String(two).padStart(2, '0')}`, (e) => e.match === 'last-two-digits');
      if (z) return z.single;
    }
    const d = pick(`ordinal-${String(one).padStart(2, '0')}`, (e) => e.match !== 'whole-number' && e.match !== 'last-two-digits');
    if (d) return d.single;
    const g = find('ordinal', 'long', gender);
    return g ? g.single : '';
  }
}
