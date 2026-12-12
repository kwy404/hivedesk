// Grading systems of different countries, so a score (an essay, a quiz, a simulado) reads in the scale the
// student knows: Brazil 0 to 10, United States A to F with GPA points, Germany 1,0 to 5,0 (lower is better),
// France 0 to 20, the European ECTS letters, United Kingdom degree classes, Spain 0 to 10, Portugal 0 to 20 and
// Italy 18 to 30 e lode. Every conversion goes through a percentage of the maximum score. Pass marks and bands are
// the usual national ones; a school may use its own, so each system says so in `note`. Isomorphic.

const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Letter bands (lowest percentage of each), highest first. */
const US = [['A+', 97, 4.0], ['A', 93, 4.0], ['A-', 90, 3.7], ['B+', 87, 3.3], ['B', 83, 3.0], ['B-', 80, 2.7], ['C+', 77, 2.3], ['C', 73, 2.0], ['C-', 70, 1.7], ['D+', 67, 1.3], ['D', 63, 1.0], ['D-', 60, 0.7], ['F', 0, 0]];
const ECTS = [['A', 90], ['B', 80], ['C', 70], ['D', 60], ['E', 50], ['FX', 40], ['F', 0]];
const UK = [['First', 70], ['Upper second (2:1)', 60], ['Lower second (2:2)', 50], ['Third', 40], ['Fail', 0]];
const DE_STEPS = [1.0, 1.3, 1.7, 2.0, 2.3, 2.7, 3.0, 3.3, 3.7, 4.0];

const band = (list, pct) => list.find((b) => pct >= b[1]) || list[list.length - 1];
const bandMid = (list, label) => {
  const i = list.findIndex((b) => b[0].toLowerCase() === String(label).trim().toLowerCase());
  if (i < 0) return null;
  const lo = list[i][1];
  const hi = i === 0 ? 100 : list[i - 1][1];
  return (lo + hi) / 2;
};

/**
 * The systems: id, name, country, scale text, whether lower is better, and the two conversions.
 * fromPct(pct) -> { value, label }; toPct(value) -> percentage or null when the value is not of this scale.
 */
const SYSTEMS = {
  br: {
    name: 'Brasil (0 a 10)', country: 'BR', scale: '0-10', pass: 6, note: 'A media para aprovar varia entre 5 e 7 conforme a escola; 6 e a mais comum.',
    fromPct: (p) => ({ value: r1(p / 10), label: r1(p / 10).toFixed(1).replace('.', ',') }),
    toPct: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 10 ? n * 10 : null; },
    passed: (v) => v >= 6
  },
  us: {
    name: 'United States (A to F, GPA)', country: 'US', scale: 'A-F', pass: 'D-', note: 'Plus and minus bands and the GPA points follow the common 4.0 scale; some schools pass only with C or better.',
    fromPct: (p) => { const b = band(US, p); return { value: b[0], label: `${b[0]} (GPA ${b[2].toFixed(1)})`, gpa: b[2] }; },
    toPct: (v) => (typeof v === 'number' ? null : bandMid(US, v)),
    passed: (v) => v !== 'F'
  },
  de: {
    name: 'Deutschland (1,0 bis 5,0)', country: 'DE', scale: '1.0-5.0', inverted: true, pass: 4.0, note: 'Lower is better; 4,0 is the lowest pass. Converted with the modified Bavarian formula (pass at 50%).',
    fromPct: (p) => {
      if (p < 50) return { value: 5.0, label: '5,0 (nicht bestanden)' };
      const raw = 1 + (3 * (100 - p)) / 50;
      const v = DE_STEPS.reduce((best, s) => (Math.abs(s - raw) < Math.abs(best - raw) ? s : best), 4.0);
      const word = v <= 1.5 ? 'sehr gut' : v <= 2.5 ? 'gut' : v <= 3.5 ? 'befriedigend' : 'ausreichend';
      return { value: v, label: `${v.toFixed(1).replace('.', ',')} (${word})` };
    },
    toPct: (v) => { const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || n < 1 || n > 5) return null; return n > 4 ? 25 : 100 - ((n - 1) * 50) / 3; },
    passed: (v) => v <= 4.0
  },
  fr: {
    name: 'France (sur 20)', country: 'FR', scale: '0-20', pass: 10, note: 'La moyenne est 10/20; mentions assez bien 12, bien 14, tres bien 16.',
    fromPct: (p) => {
      const v = r1(p / 5);
      const m = v >= 16 ? 'tres bien' : v >= 14 ? 'bien' : v >= 12 ? 'assez bien' : v >= 10 ? 'passable' : 'insuffisant';
      return { value: v, label: `${String(v).replace('.', ',')}/20 (${m})` };
    },
    toPct: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 20 ? n * 5 : null; },
    passed: (v) => v >= 10
  },
  ects: {
    name: 'ECTS (A to F)', country: 'EU', scale: 'A-F', pass: 'E', relative: true, note: 'ECTS letters are meant to rank a student among the class (A the best 10%); here they are an approximation from the score.',
    fromPct: (p) => { const b = band(ECTS, p); return { value: b[0], label: b[0] }; },
    toPct: (v) => (typeof v === 'number' ? null : bandMid(ECTS, v)),
    passed: (v) => !['FX', 'F'].includes(v)
  },
  uk: {
    name: 'United Kingdom (degree classes)', country: 'GB', scale: '0-100', pass: 40, note: 'Marks in percent; 40 passes, 70 or more is a First.',
    fromPct: (p) => { const b = band(UK, p); return { value: Math.round(p), label: `${Math.round(p)}% (${b[0]})`, class: b[0] }; },
    toPct: (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? n : bandMid(UK, v); },
    passed: (v) => v >= 40
  },
  es: {
    name: 'Espana (0 a 10)', country: 'ES', scale: '0-10', pass: 5, note: 'Aprobado 5, notable 7, sobresaliente 9; matricula de honor la da el profesor.',
    fromPct: (p) => {
      const v = r1(p / 10);
      const m = v >= 9 ? 'sobresaliente' : v >= 7 ? 'notable' : v >= 5 ? 'aprobado' : 'suspenso';
      return { value: v, label: `${String(v).replace('.', ',')} (${m})` };
    },
    toPct: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 10 ? n * 10 : null; },
    passed: (v) => v >= 5
  },
  pt: {
    name: 'Portugal (0 a 20)', country: 'PT', scale: '0-20', pass: 10, note: 'Aprovacao a partir de 10 valores (9,5 arredonda para 10).',
    fromPct: (p) => { const v = Math.round(p / 5); return { value: v, label: `${v} valores` }; },
    toPct: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 20 ? n * 5 : null; },
    passed: (v) => v >= 10
  },
  it: {
    name: 'Italia (18 a 30 e lode)', country: 'IT', scale: '18-30', pass: 18, note: 'Esami universitari: 18 e la sufficienza, 30 e lode il massimo.',
    fromPct: (p) => {
      if (p < 60) return { value: Math.round(p * 0.3), label: `${Math.round(p * 0.3)}/30 (respinto)` };
      const v = Math.round(18 + ((p - 60) * 12) / 40);
      return { value: v, label: p >= 98 ? '30 e lode' : `${v}/30` };
    },
    toPct: (v) => { if (/lode/i.test(String(v))) return 100; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 30 ? (n >= 18 ? 60 + ((n - 18) * 40) / 12 : n / 0.3) : null; },
    passed: (v) => v >= 18
  }
};

export const GRADE_SYSTEMS = Object.entries(SYSTEMS).map(([id, s]) => ({ id, name: s.name, country: s.country, scale: s.scale, pass: s.pass, inverted: !!s.inverted, relative: !!s.relative, note: s.note }));
export const GRADE_IDS = Object.keys(SYSTEMS);

const LOCALE_SYSTEM = { 'pt-BR': 'br', pt: 'pt', 'pt-PT': 'pt', en: 'us', 'en-US': 'us', 'en-GB': 'uk', de: 'de', fr: 'fr', es: 'es', it: 'it' };

/** The usual system for a language tag (pt-BR -> br, de -> de, en -> us), ECTS when unknown. */
export function systemForLang(lang) {
  const l = String(lang || '');
  return LOCALE_SYSTEM[l] || LOCALE_SYSTEM[l.split('-')[0]] || 'ects';
}

const sys = (id) => {
  const s = SYSTEMS[id];
  if (!s) throw Object.assign(new Error(`unknown grading system: ${id} (${GRADE_IDS.join(', ')})`), { code: 'bad_request' });
  return s;
};

/**
 * A percentage of the maximum score in a grading system.
 * @param {string} id
 * @param {number} pct 0..100
 * @returns {{ system: string, value: number|string, label: string, passed: boolean, percent: number, inverted: boolean }}
 */
export function fromPercent(id, pct) {
  const s = sys(id);
  const p = clamp(Number(pct) || 0, 0, 100);
  const g = s.fromPct(p);
  return { system: id, ...g, passed: s.passed(g.value), percent: r1(p), inverted: !!s.inverted };
}

/** A grade of a system as a percentage (null when the value is not of that scale). */
export function toPercent(id, value) {
  const v = sys(id).toPct(value);
  return v === null || v === undefined ? null : r1(clamp(v, 0, 100));
}

/** A grade from one system to another, e.g. convertGrade(8.5, 'br', 'de'). */
export function convertGrade(value, from, to) {
  const p = toPercent(from, value);
  if (p === null) throw Object.assign(new Error(`${value} is not a grade of ${from}`), { code: 'bad_request' });
  return fromPercent(to, p);
}

/** A score out of a maximum (an ENEM essay 0..1000, a quiz 7 of 10) in a system. */
export const gradeScore = (score, max, id) => fromPercent(id, max > 0 ? (100 * score) / max : 0);
