// The research step of the developer crew: before it builds, it looks up the latest stable versions of
// the packages the stack uses (npm, PyPI, pub.dev, Go proxy, Docker Hub, runtimes), reads the official
// docs and migration guides (digests through the web reader), and caches every finding per project with
// its date and source. The crew then pins exactly the versions that were verified and follows today's
// docs. Order of trust: the registry now, the project's cache (any age when offline, with its date), the
// bundled snapshot (reviewed on its date, said plainly).
import fs from 'node:fs';
import { lookup } from './registries.js';
import { readDoc, practicesOf, DOCS } from './docs.js';
import { ResearchCache, VERSION_TTL_MS, DOCS_TTL_MS } from './cache.js';
import { majorOf, rangeFloor, isStable, compareVersions } from './semver.js';

export { ResearchCache, lookup, DOCS };

const SNAPSHOT = JSON.parse(fs.readFileSync(new URL('./snapshot.json', import.meta.url), 'utf8'));
export const SNAPSHOT_DATE = SNAPSHOT.reviewed;

/** The bundled version of a package, or null. */
export function snapshotOf(eco, name) {
  const e = SNAPSHOT.packages[`${eco}:${name}`];
  return e ? { ecosystem: eco, name, version: e.version, publishedAt: null, checkedAt: e.checkedAt, source: e.source, from: 'snapshot' } : null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/**
 * @typedef {import('./registries.js').Finding & { from: 'registry'|'cache'|'stale-cache'|'snapshot' }} Found
 * @typedef {{ at: string, online: boolean, found: Found[], failed: Array<{ ecosystem: string, name: string, error: string }>, docs: any[] }} Research
 */

/**
 * Researches packages and docs topics.
 * @param {{
 *   packages?: Array<{ ecosystem: string, name: string }>, docs?: string[], cache?: ResearchCache,
 *   fetch?: Function, read?: Function, signal?: AbortSignal, online?: boolean, now?: () => number,
 *   maxAgeMs?: number, readDocs?: boolean, onProgress?: (p: { done: number, total: number, item: string }) => void
 * }} o
 * @returns {Promise<Research>}
 */
export async function research(o = {}) {
  const cache = o.cache || new ResearchCache({ now: o.now });
  const now = o.now || Date.now;
  const net = { fetch: o.fetch, signal: o.signal, now };
  let online = o.online !== false;
  const seen = new Set();
  const pkgs = (o.packages || []).filter((p) => { const k = `${p.ecosystem}:${p.name}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const topics = [...new Set((o.docs || []).filter((d) => DOCS[d]))];
  const total = pkgs.length + (o.readDocs === false ? 0 : topics.length);
  let done = 0;
  const tick = (item) => { done++; o.onProgress?.({ done, total, item }); };
  const failed = [];
  let netErrors = 0;
  const found = (await pool(pkgs, 4, async (p) => {
    const fresh = cache.getPackage(p.ecosystem, p.name, o.maxAgeMs ?? VERSION_TTL_MS);
    if (fresh) { tick(p.name); return { ...fresh, from: 'cache' }; }
    if (online && !o.signal?.aborted) {
      try {
        const f = await lookup(p, net);
        cache.putPackage(f);
        tick(p.name);
        return { ...f, from: 'registry' };
      } catch (err) {
        if (err.code === 'offline') netErrors++;
        // Two network failures in a row: the rest is not tried online (no long waits offline).
        if (netErrors >= 2) online = false;
        failed.push({ ecosystem: p.ecosystem, name: p.name, error: String(err.message || err).slice(0, 200) });
      }
    }
    tick(p.name);
    const old = cache.getPackage(p.ecosystem, p.name, Infinity);
    if (old) return { ...old, from: 'stale-cache' };
    return snapshotOf(p.ecosystem, p.name);
  })).filter(Boolean);
  const docs = [];
  if (o.readDocs !== false) {
    for (const id of topics) {
      const fresh = cache.getDoc(id, DOCS_TTL_MS);
      if (fresh) docs.push({ ...fresh, from: 'cache' });
      else if (online && !o.signal?.aborted) {
        try {
          const d = await readDoc(id, { fetch: o.fetch, signal: o.signal, read: o.read, now });
          cache.putDoc(d);
          docs.push({ ...d, from: 'web' });
        } catch (err) {
          const old = cache.getDoc(id, Infinity);
          if (old) docs.push({ ...old, from: 'stale-cache' });
          failed.push({ ecosystem: 'docs', name: id, error: String(err.message || err).slice(0, 200) });
        }
      }
      tick(id);
    }
  }
  try { cache.save(); } catch { /* read only project: the findings still go to the crew */ }
  return { at: new Date(now()).toISOString(), online: online && netErrors < 2, found, failed, docs };
}

/** A lookup function for recipes: v('npm', 'react') -> the verified version, or "latest" when unknown. */
export function versionsOf(result) {
  const map = new Map((result?.found || []).map((f) => [`${f.ecosystem}:${f.name}`, f.version]));
  return (eco, name) => map.get(`${eco}:${name}`) || snapshotOf(eco, name)?.version || 'latest';
}

const day = (iso) => String(iso || '').slice(0, 10);

/**
 * The lines the planner and the workers get: verified versions with their source and date, the current
 * practices, and the docs digests.
 * @param {Research} result
 * @param {{ docs?: string[], max?: number }} [o]
 */
export function researchNotes(result, o = {}) {
  const lines = [];
  const found = result?.found || [];
  if (found.length) {
    const live = found.filter((f) => f.from === 'registry' || f.from === 'cache');
    const head = live.length === found.length
      ? `Versions verified in the package registries (${day(result.at)}); pin exactly these, never older majors from memory:`
      : `Versions to pin (${live.length} of ${found.length} verified online; the others come from ${found.some((f) => f.from === 'snapshot') ? `the bundled list of ${SNAPSHOT_DATE}` : 'the project cache'}):`;
    lines.push(`${head} ${found.map((f) => `${f.name}@${f.version}${f.from === 'snapshot' || f.from === 'stale-cache' ? ` (as of ${day(f.checkedAt)})` : ''}`).join(', ')}.`);
  }
  for (const p of practicesOf(o.docs || [])) lines.push(p);
  for (const d of (result?.docs || []).slice(0, o.max ?? 3)) {
    if (d.digest) lines.push(`From the official ${d.title} docs (${d.url}, read ${day(d.checkedAt)}): ${d.digest.replace(/\n/g, ' | ').slice(0, 500)}`);
  }
  return lines;
}

/**
 * Pins the dependencies of a package.json to the verified versions: missing, "latest", "*" and ranges of
 * the same major become the exact verified version; an older major is reported (and changed only with
 * upgrade, since moving a major can need code changes).
 * @param {string} text package.json
 * @param {Found[]} found
 * @param {{ upgrade?: boolean, exact?: boolean }} [o]
 * @returns {{ text: string, changed: Array<{ name: string, from: string, to: string }>, outdated: Array<{ name: string, have: string, latest: string }> }}
 */
export function pinPackageJson(text, found, o = {}) {
  const pkg = JSON.parse(text);
  const latest = new Map((found || []).filter((f) => f.ecosystem === 'npm').map((f) => [f.name, f.version]));
  const changed = [];
  const outdated = [];
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps)) {
      const v = latest.get(name);
      if (!v || typeof range !== 'string') continue;
      if (/^(file|link|workspace|git|github|https?):/.test(range)) continue;
      const floor = rangeFloor(range);
      const target = o.exact === false ? `^${v}` : v;
      if (range === target) continue;
      if (!floor || range === 'latest' || range === '*' || range === 'x') { deps[name] = target; changed.push({ name, from: range, to: target }); continue; }
      if (compareVersions(floor, v) > 0) continue; // newer than the verified one: the person chose it
      if (majorOf(floor) === majorOf(v)) { deps[name] = target; changed.push({ name, from: range, to: target }); continue; }
      outdated.push({ name, have: range, latest: v });
      if (o.upgrade) { deps[name] = target; changed.push({ name, from: range, to: target }); }
    }
  }
  const indent = /^\{\n(\s+)"/.exec(text)?.[1] || '  ';
  return { text: changed.length ? `${JSON.stringify(pkg, null, indent)}\n` : text, changed, outdated };
}

/**
 * Pins a requirements.txt: bare names and ranges become name==verified (extras kept); older majors are
 * reported like in pinPackageJson.
 * @returns {{ text: string, changed: any[], outdated: any[] }}
 */
export function pinRequirements(text, found, o = {}) {
  const latest = new Map((found || []).filter((f) => f.ecosystem === 'pypi').map((f) => [f.name.toLowerCase(), f.version]));
  const changed = [];
  const outdated = [];
  const lines = String(text).split('\n').map((line) => {
    const m = /^([A-Za-z0-9][\w.-]*)(\[[\w,.-]+\])?\s*(?:(==|>=|~=|<=|>|<|!=)\s*([^\s;#]+))?\s*(;.*|#.*)?$/.exec(line.trim());
    if (!m) return line;
    const v = latest.get(m[1].toLowerCase().replace(/_/g, '-')) || latest.get(m[1].toLowerCase());
    if (!v) return line;
    const have = m[4] || '';
    const next = `${m[1]}${m[2] || ''}==${v}${m[5] ? ` ${m[5]}` : ''}`;
    if (m[3] === '==' && have === v) return line;
    if (have && compareVersions(have, v) > 0) return line;
    if (have && majorOf(have) !== majorOf(v) && !o.upgrade) { outdated.push({ name: m[1], have: `${m[3]}${have}`, latest: v }); return line; }
    changed.push({ name: m[1], from: have ? `${m[3]}${have}` : '(any)', to: v });
    return next;
  });
  return { text: lines.join('\n'), changed, outdated };
}

/** True when the research result has something that is not a verified stable release (for the warning line). */
export function unverified(result) {
  return (result?.found || []).filter((f) => !isStable(f.version) || f.from === 'snapshot' || f.from === 'stale-cache');
}
