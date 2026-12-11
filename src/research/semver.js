// Small version helpers for the registries the research step reads (npm, PyPI, pub.dev, Go proxy).
// Enough of semver and PEP 440 to tell stable releases from previews and to sort them, nothing more.

/**
 * Parses "1.2.3", "v1.2.3", "1.2", "2.1.0rc1", "19.0.0-rc.1" into numbers and a pre-release tag.
 * @param {string} v
 * @returns {{ nums: number[], pre: string, raw: string } | null}
 */
export function parseVersion(v) {
  const raw = String(v || '').trim();
  const m = /^v?(\d+(?:\.\d+){0,3})(.*)$/.exec(raw);
  if (!m) return null;
  const nums = m[1].split('.').map(Number);
  while (nums.length < 3) nums.push(0);
  // Build metadata (+build) does not change the order; local versions (1.0+cpu) are not previews.
  const rest = m[2].replace(/\+.*$/, '');
  // PEP 440 post releases (1.0.post1) and "-0" padding are stable; everything else after the numbers is a preview.
  const pre = /^(\.post\d+|-?post\d+)?$/i.test(rest) ? '' : rest.replace(/^[-.]/, '');
  return { nums, pre, raw };
}

/** True for a release a project should pin by default (no alpha, beta, rc, canary, dev or nightly). */
export function isStable(v) {
  const p = parseVersion(v);
  return !!p && !p.pre;
}

/** Compares two versions: negative when a is older. Pre-releases sort before their release. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The newest stable version of a list, or null. */
export function maxStable(versions) {
  let best = null;
  for (const v of versions || []) if (isStable(v) && (!best || compareVersions(v, best) > 0)) best = v;
  return best;
}

/** The major version number (0 for 0.x). */
export function majorOf(v) {
  const p = parseVersion(v);
  return p ? p.nums[0] : null;
}

/**
 * The version a range in a manifest starts from: "^18.2.0" -> "18.2.0", "~=2.1" -> "2.1", "latest" -> null.
 * @param {string} range
 */
export function rangeFloor(range) {
  const m = /(\d+(?:\.\d+){0,3}(?:[-.]?[0-9A-Za-z.]+)?)/.exec(String(range || ''));
  return m ? m[1] : null;
}
