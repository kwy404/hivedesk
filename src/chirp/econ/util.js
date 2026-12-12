// Small shared helpers of the Chirp economy (Favo bank, brokerage, marketplace, companies, jobs).
// Every amount is fictional money (F$) kept as integer cents, so sums never drift.

export const DAY = 86400000;

/** Rounds a float amount of F$ to cents (half away from zero). */
export const round2 = (x) => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100;
/** F$ -> cents. */
export const toC = (x) => Math.round(Number(x || 0) * 100);
/** cents -> F$. */
export const fromC = (c) => Math.round(c) / 100;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Sim day number of a timestamp (UTC days since epoch). */
export const dayOf = (at) => Math.floor(at / DAY);
/** Month key 'YYYY-MM' of a timestamp (UTC). */
export function monthOf(at) {
  const d = new Date(at);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
/** Day of month 1..31 (UTC). */
export const dom = (at) => new Date(at).getUTCDate();
/** Month index 1..12 (UTC). */
export const monthNum = (at) => new Date(at).getUTCMonth() + 1;
/** Months between two timestamps (whole calendar months, floor). */
export function monthsBetween(a, b) {
  const x = new Date(a); const y = new Date(b);
  let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) m -= 1;
  return Math.max(0, m);
}

/** Seeded random numbers (mulberry32), so tests and replays are repeatable. */
export function makeRng(seed = 1) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = () => next();
  rng.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  rng.pick = (list) => list[Math.floor(next() * list.length)];
  rng.chance = (p) => next() < p;
  rng.normal = () => { const u = next() || 1e-9; const v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  rng.state = () => s;
  return rng;
}

let idSeq = 0;
/** Short unique id with a prefix. */
export function newId(p = 'x') {
  idSeq = (idSeq + 1) % 1679616;
  return `${p}${Date.now().toString(36)}${idSeq.toString(36).padStart(4, '0')}`;
}

/** Simple string hash (for stable per-name choices). */
export function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Price table (Price / French amortization) payment for principal p, monthly rate i, n months. */
export function pricePayment(p, i, n) {
  if (n <= 0) return p;
  if (!i) return round2(p / n);
  return round2(p * i / (1 - (1 + i) ** -n));
}

/** Full Price amortization table: [{ n, payment, interest, amortization, balance }]. */
export function priceTable(p, i, n) {
  const pmt = pricePayment(p, i, n);
  const rows = [];
  let bal = p;
  for (let k = 1; k <= n; k++) {
    const interest = round2(bal * i);
    let amort = round2(pmt - interest);
    if (k === n) amort = round2(bal);
    bal = round2(bal - amort);
    rows.push({ n: k, payment: round2(amort + interest), interest, amortization: amort, balance: Math.max(0, bal) });
  }
  return rows;
}

/** Monthly rate from a yearly rate (compound). */
export const monthlyFromYearly = (y) => (1 + y) ** (1 / 12) - 1;
/** Daily rate (calendar days) from a yearly rate (compound). */
export const dailyFromYearly = (y) => (1 + y) ** (1 / 365) - 1;
