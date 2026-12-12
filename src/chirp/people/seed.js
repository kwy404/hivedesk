// Deterministic seeds for procedural people: 64-bit splitmix seeds (BigInt) and a fast 32-bit generator
// built from them. The same world seed and index always give the same person, on every machine.
const M64 = (1n << 64n) - 1n;

/** splitmix64 finalizer: a 64-bit mix of x. */
export function mix64(x) {
  let z = (BigInt.asUintN(64, x) + 0x9e3779b97f4a7c15n) & M64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M64;
  return z ^ (z >> 31n);
}

/** The 64-bit seed of a person: world seed and index (and an optional salt for derived things). */
export function seedOf(worldSeed, index, salt = 0) {
  return mix64(BigInt.asUintN(64, BigInt(worldSeed)) ^ mix64(BigInt(index) * 0x100000001b3n + BigInt(salt)));
}

export const hex = (seed) => BigInt.asUintN(64, seed).toString(16).padStart(16, '0');
export const fromHex = (s) => BigInt.asUintN(64, BigInt(`0x${String(s || '0').replace(/[^0-9a-f]/gi, '') || '0'}`));

/** A [0,1) generator (sfc32) seeded from a 64-bit seed. */
export function rngOf(seed) {
  const s = BigInt.asUintN(64, seed);
  let a = Number(s & 0xffffffffn) >>> 0;
  let b = Number(s >> 32n) >>> 0;
  let c = (a ^ 0x9e3779b9) >>> 0;
  let d = 1;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

/** FNV-1a of a string, 32 bits. */
export function hash32(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** A small stable [0,1) from any key parts (no state). */
export const unit = (...parts) => {
  let h = hash32(parts.join('|'));
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

export const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
export const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
/** A weighted pick: items with a numeric weight field (or a weight function). */
export function weighted(r, items, w = (x) => x.weight || 1) {
  let total = 0;
  for (const x of items) total += w(x);
  let u = r() * total;
  for (const x of items) { u -= w(x); if (u < 0) return x; }
  return items[items.length - 1];
}

/** Picks n distinct items. */
export function sample(r, arr, n) {
  const a = arr.slice();
  const out = [];
  while (a.length && out.length < n) out.push(a.splice(Math.floor(r() * a.length), 1)[0]);
  return out;
}

/** Lower case ASCII without accents (for handles and search). */
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * A power law draw (Pareto with exponent alpha above xmin), used for follower counts and reach.
 * @param {number} u  uniform in [0,1)
 */
export function pareto(u, { xmin = 12, alpha = 1.15, max = 4e7 } = {}) {
  const v = xmin * (1 - Math.min(u, 0.999999999)) ** (-1 / alpha);
  return Math.min(max, Math.floor(v - xmin * 0.6));
}
