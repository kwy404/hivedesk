// Every profession of the procedural people: the occupation list (src/chirp/people/data/occupations.js),
// salary ranges by city and seniority, schedules that become routines, and the complaints, slang and tools
// that fill their posts. salaryOf() is the function the economy can call for a fair monthly salary (F$).
import * as DATA from './data/occupations.js';
import { fold, pick, weighted } from './seed.js';

const SECTORS = DATA.SECTORS || {};
const OCCUPATIONS = DATA.OCCUPATIONS || [];
const EXTRA = DATA.EXTRA || {};

export const OCC = OCCUPATIONS.map((row) => {
  const [id, pt, en, sector, isco, salary, edu] = String(row).split('|');
  return { id, pt, en, sector, isco: Number(isco) || 0, salary: Number(salary) || 2000, edu: Number(edu) || 0 };
}).filter((o) => o.id && SECTORS[o.sector]);
const BY_ID = new Map(OCC.map((o) => [o.id, o]));
export const occupation = (id) => BY_ID.get(String(id || '')) || null;

/** Cost of living and pay level by city (Sao Paulo = 1). */
const CITY = {
  'são paulo': 1, 'rio de janeiro': 0.95, 'brasília': 1.08, 'belo horizonte': 0.84, 'curitiba': 0.87, 'porto alegre': 0.85,
  'florianópolis': 0.9, 'campinas': 0.92, 'recife': 0.74, 'salvador': 0.73, 'fortaleza': 0.71, 'manaus': 0.76, 'belém': 0.71,
  'goiânia': 0.79, 'vitória': 0.83, 'natal': 0.7, 'joão pessoa': 0.69, 'maceió': 0.68, 'teresina': 0.66, 'são luís': 0.68,
  'cuiabá': 0.8, 'campo grande': 0.78, 'palmas': 0.74, 'aracaju': 0.69, 'porto velho': 0.72, 'macapá': 0.7, 'boa vista': 0.7, 'rio branco': 0.69
};
const REGION = { SE: 0.82, S: 0.82, CO: 0.8, NE: 0.67, N: 0.69 };
/** Pay level of people who live abroad, in the same fictional F$. */
const COUNTRY = { BR: 0.8, PT: 1.9, ES: 2.2, AR: 0.7, IT: 2.4, DE: 3.6, FR: 3.2, JP: 3.1, KR: 2.9, CN: 1.6, NG: 0.45, AO: 0.5, US: 4.8, IN: 0.6, RU: 1.1, MX: 0.9, CO: 0.7, VE: 0.4, HT: 0.3, BO: 0.5, PY: 0.6, SY: 0.35 };
const foldCity = Object.fromEntries(Object.entries(CITY).map(([k, v]) => [fold(k), v]));

export function cityIndex(city, { country = 'BR', region = '' } = {}) {
  if (country && country !== 'BR') return COUNTRY[country] ?? 1;
  return foldCity[fold(city)] ?? REGION[region] ?? 0.8;
}

export const SENIORITY = [
  { id: 'trainee', k: 0.45 }, { id: 'junior', k: 0.68 }, { id: 'pleno', k: 1 }, { id: 'senior', k: 1.42 }, { id: 'lead', k: 2.05 }
];
export function seniorityFor(age, r = Math.random) {
  const a = Number(age) || 30;
  if (a < 23) return r() < 0.5 ? 'trainee' : 'junior';
  if (a < 28) return r() < 0.6 ? 'junior' : 'pleno';
  if (a < 36) return r() < 0.55 ? 'pleno' : r() < 0.85 ? 'senior' : 'lead';
  return r() < 0.3 ? 'pleno' : r() < 0.8 ? 'senior' : 'lead';
}

/** Finds an occupation from an id or from free text (a character's job line). */
export function matchOccupation(q) {
  if (!q) return null;
  const byId = occupation(q);
  if (byId) return byId;
  const s = fold(q);
  let best = null; let score = 0;
  for (const o of OCC) {
    for (const t of [o.pt, o.en]) {
      const w = fold(t).replace(/\(a\)|\(o\)/g, '').trim();
      if (!w) continue;
      const sc = s.includes(w) ? w.length + 10 : w.split(/\s+/).filter((x) => x.length > 3 && s.includes(x)).length * 3;
      if (sc > score) { score = sc; best = o; }
    }
  }
  return score >= 3 ? best : null;
}

/**
 * The monthly salary range of an occupation in a city at a seniority (fictional F$, Brazil 2026 levels).
 * @param {{ occupationId?: string, job?: string, city?: string, country?: string, region?: string, seniority?: string, age?: number }} q
 * @returns {{ occupationId: string|null, title: string, min: number, median: number, max: number, seniority: string, cityIndex: number }}
 */
export function salaryOf(q = {}) {
  const o = occupation(q.occupationId) || matchOccupation(q.job) || null;
  const base = o ? o.salary : 3200;
  const sen = q.seniority || seniorityFor(q.age, () => 0.5);
  const k = SENIORITY.find((x) => x.id === sen)?.k ?? 1;
  const ci = cityIndex(q.city || 'são paulo', q);
  const median = Math.max(1621, Math.round((base * k * ci) / 10) * 10);
  return { occupationId: o?.id || null, title: o ? o.pt : String(q.job || ''), min: Math.round(median * 0.78), median, max: Math.round(median * 1.3), seniority: sen, cityIndex: ci };
}

const ISCO_W = { 0: 0.2, 1: 0.5, 2: 1.2, 3: 1.5, 4: 1.5, 5: 3, 6: 1, 7: 2, 8: 1.5, 9: 2.5 };
/** A plausible occupation for a person of this age. */
export function jobFor(r, age) {
  if (age >= 66 && r() < 0.7) { const ret = OCC.find((o) => /aposentad/i.test(o.pt)); if (ret) return ret; }
  return weighted(r, OCC, (o) => (ISCO_W[o.isco] ?? 1) * (age < 24 && o.edu >= 5 ? 0.1 : 1));
}

const SCHEDULES = {
  office: [[0, 7, 'sleep'], [7, 9, 'commute'], [9, 18, 'work'], [18, 19, 'commute'], [19, 24, 'online']],
  shift: [[23, 6, 'sleep'], [6, 14, 'work'], [14, 17, 'out'], [17, 23, 'online']],
  plantao: [[1, 7, 'sleep'], [7, 19, 'work'], [19, 1, 'online']],
  night: [[8, 15, 'sleep'], [15, 19, 'online'], [19, 6, 'work'], [6, 8, 'commute']],
  early: [[20, 3, 'sleep'], [3, 4, 'commute'], [4, 13, 'work'], [13, 20, 'online']],
  flex: [[1, 9, 'sleep'], [9, 12, 'online'], [12, 19, 'work'], [19, 1, 'online']],
  retail: [[0, 7, 'sleep'], [7, 9, 'commute'], [9, 19, 'work'], [19, 24, 'online']],
  field: [[22, 5, 'sleep'], [5, 16, 'work'], [16, 22, 'online']],
  school: [[23, 6, 'sleep'], [6, 7, 'commute'], [7, 17, 'work'], [17, 23, 'online']],
  gig: [[3, 10, 'sleep'], [10, 12, 'online'], [12, 15, 'work'], [15, 17, 'out'], [17, 3, 'work']]
};
/** The routine (core sheet format) from a schedule kind. */
export const routineOf = (schedule) => (SCHEDULES[schedule] || SCHEDULES.office).map(([from, to, activity]) => ({ from, to, activity }));

/** Everything that colors a person's working life: sector, schedule, complaints, slang, tools, posts. */
export function workLife(o) {
  const s = SECTORS[o?.sector] || Object.values(SECTORS)[0] || {};
  const x = (o && EXTRA[o.id]) || {};
  const cat = (a, b) => [...(b || []), ...(a || [])];
  return {
    sector: o?.sector || '', sectorName: { pt: s.pt, en: s.en }, schedule: x.schedule || s.schedule || 'office',
    complaints: cat(s.complaints, x.complaints), slang: cat(s.slang, x.slang), tools: cat(s.tools, x.tools),
    posts: { pt: cat(s.posts?.pt, x.posts?.pt), en: cat(s.posts?.en, x.posts?.en) }, circle: s.circle || []
  };
}

/** A work post of a person (template filled, no model). */
export function workPost(r, person, lang = 'pt') {
  const o = occupation(person.occupationId);
  const w = workLife(o);
  const list = (lang === 'pt' ? w.posts.pt : w.posts.en).length ? (lang === 'pt' ? w.posts.pt : w.posts.en) : w.posts.pt;
  if (!list?.length) return '';
  return fill(pick(r, list), { job: lang === 'pt' ? o?.pt : o?.en, tool: w.tools.length ? pick(r, w.tools) : '', slang: w.slang.length ? pick(r, w.slang) : '', complaint: w.complaints.length ? pick(r, w.complaints) : '', city: person.city, hours: String(8 + Math.floor(r() * 5)) });
}

export const fill = (tpl, vars) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : '')).replace(/\s{2,}/g, ' ').trim();
