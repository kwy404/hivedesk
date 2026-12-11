// Latest stable versions straight from the package registries, without keys: npm, PyPI, pub.dev, the Go
// module proxy, Docker Hub official images and the Node.js release index. Every answer carries the URL it
// came from and when it was read, so a pinned version can always be traced back to its source.
import { isStable, maxStable, compareVersions } from './semver.js';

export const ECOSYSTEMS = Object.freeze(['npm', 'pypi', 'pub', 'go', 'docker', 'runtime']);
export const TIMEOUT_MS = 12000;
const UA = 'hivedesk-research (+https://github.com/hivedesk)';

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * @typedef {{
 *   ecosystem: string, name: string, version: string, publishedAt: string | null, checkedAt: string,
 *   source: string, homepage?: string | null, docs?: string | null, changelog?: string | null, note?: string
 * }} Finding
 */

async function getJson(url, o = {}) {
  const f = o.fetch || globalThis.fetch;
  if (typeof f !== 'function') throw fail('offline', 'No network access here.');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), o.timeoutMs || TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await f(url, { headers: { accept: o.accept || 'application/json', 'user-agent': UA }, signal: ctrl.signal });
    if (res.status === 404) throw fail('not_found', `not found in the registry (${url})`);
    if (!res.ok) throw fail('http_error', `the registry answered HTTP ${res.status} (${url})`);
    return await res.json();
  } catch (err) {
    if (err.code) throw err;
    throw fail('offline', `could not reach ${new URL(url).host}: ${err.message || err}`);
  } finally {
    clearTimeout(t);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

/** "git+https://github.com/a/b.git" -> "https://github.com/a/b". */
export function repoUrl(repo) {
  const raw = typeof repo === 'string' ? repo : repo?.url;
  if (!raw) return null;
  let u = String(raw).trim().replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://');
  const short = /^(github|gitlab|bitbucket):([\w.-]+\/[\w.-]+)$/.exec(u) || /^([\w.-]+\/[\w.-]+)$/.exec(u);
  if (short) u = short.length === 3 ? `https://${short[1]}.${short[1] === 'bitbucket' ? 'org' : 'com'}/${short[2]}` : `https://github.com/${short[1]}`;
  u = u.replace(/^git@([^:]+):/, 'https://$1/');
  return /^https?:\/\//.test(u) ? u : null;
}

function releasesOf(repo) {
  return repo && /github\.com\//.test(repo) ? `${repo}/releases` : null;
}

const now = (o) => (o.now ? new Date(o.now()) : new Date()).toISOString();

/** Encodes an npm package name for the registry path (scoped names keep their @). */
export function npmPath(name) {
  return String(name).startsWith('@') ? `@${encodeURIComponent(String(name).slice(1))}` : encodeURIComponent(name);
}

/**
 * npm: the "latest" dist-tag, or the newest stable version when "latest" points at a preview.
 * @param {string} name
 * @param {{ fetch?: Function, signal?: AbortSignal, registry?: string, now?: () => number }} [o]
 * @returns {Promise<Finding>}
 */
export async function lookupNpm(name, o = {}) {
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(String(name))) throw fail('bad_request', `not an npm package name: ${name}`);
  const base = (o.registry || 'https://registry.npmjs.org').replace(/\/$/, '');
  const url = `${base}/${npmPath(name)}/latest`;
  const doc = await getJson(url, o);
  let version = String(doc.version || '');
  let source = url;
  let note;
  if (!isStable(version)) {
    // The abbreviated document lists every version without the readmes.
    const full = await getJson(`${base}/${npmPath(name)}`, { ...o, accept: 'application/vnd.npm.install-v1+json' });
    const best = maxStable(Object.keys(full.versions || {}));
    if (!best) throw fail('no_stable', `${name} has no stable release yet (latest is ${version})`);
    note = `the "latest" tag points at the preview ${version}; pinned the newest stable release instead`;
    version = best;
    source = `${base}/${npmPath(name)}`;
  }
  const repo = repoUrl(doc.repository);
  return {
    ecosystem: 'npm', name, version, publishedAt: null, checkedAt: now(o), source,
    homepage: doc.homepage || repo || null, docs: doc.homepage || null, changelog: releasesOf(repo), ...(note ? { note } : {})
  };
}

/**
 * PyPI: info.version when it is a stable release, else the newest stable release that is not yanked.
 * @returns {Promise<Finding>}
 */
export async function lookupPypi(name, o = {}) {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(String(name))) throw fail('bad_request', `not a PyPI project name: ${name}`);
  const url = `${(o.registry || 'https://pypi.org').replace(/\/$/, '')}/pypi/${encodeURIComponent(name)}/json`;
  const doc = await getJson(url, o);
  const releases = doc.releases || {};
  const live = (v) => Array.isArray(releases[v]) && releases[v].length && !releases[v].every((f) => f.yanked);
  let version = String(doc.info?.version || '');
  if (!isStable(version) || (Object.keys(releases).length && !live(version))) version = maxStable(Object.keys(releases).filter(live)) || '';
  if (!version) throw fail('no_stable', `${name} has no stable release on PyPI`);
  const files = releases[version] || [];
  const urls = doc.info?.project_urls || {};
  const pick = (re) => Object.entries(urls).find(([k]) => re.test(k))?.[1] || null;
  return {
    ecosystem: 'pypi', name, version, publishedAt: files[0]?.upload_time_iso_8601 || files[0]?.upload_time || null, checkedAt: now(o), source: url,
    homepage: doc.info?.home_page || pick(/home/i) || null, docs: pick(/doc/i), changelog: pick(/change|release|history/i)
  };
}

/** pub.dev (Dart and Flutter packages). @returns {Promise<Finding>} */
export async function lookupPub(name, o = {}) {
  if (!/^[a-z_][a-z0-9_]*$/.test(String(name))) throw fail('bad_request', `not a pub package name: ${name}`);
  const url = `${(o.registry || 'https://pub.dev').replace(/\/$/, '')}/api/packages/${name}`;
  const doc = await getJson(url, o);
  let latest = doc.latest || {};
  if (!isStable(latest.version)) {
    const best = maxStable((doc.versions || []).map((v) => v.version));
    if (!best) throw fail('no_stable', `${name} has no stable release on pub.dev`);
    latest = (doc.versions || []).find((v) => v.version === best) || { version: best };
  }
  const ps = latest.pubspec || {};
  return {
    ecosystem: 'pub', name, version: latest.version, publishedAt: latest.published || null, checkedAt: now(o), source: url,
    homepage: ps.homepage || ps.repository || null, docs: `https://pub.dev/packages/${name}`, changelog: `https://pub.dev/packages/${name}/changelog`
  };
}

/** Go module paths go to the proxy with capitals escaped ("BurntSushi" -> "!burnt!sushi"). */
export function goEscape(mod) {
  return String(mod).replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

/** The Go module proxy's @latest (the newest tagged release). @returns {Promise<Finding>} */
export async function lookupGo(mod, o = {}) {
  if (!/^[\w.-]+(\.[\w-]+)+(\/[\w.~-]+)*$/.test(String(mod))) throw fail('bad_request', `not a Go module path: ${mod}`);
  const url = `${(o.registry || 'https://proxy.golang.org').replace(/\/$/, '')}/${goEscape(mod)}/@latest`;
  const doc = await getJson(url, o);
  if (!doc.Version) throw fail('not_found', `no release of ${mod} on the Go proxy`);
  const repo = doc.Origin?.URL || null;
  return {
    ecosystem: 'go', name: mod, version: doc.Version, publishedAt: doc.Time || null, checkedAt: now(o), source: url,
    homepage: repo, docs: `https://pkg.go.dev/${mod}`, changelog: releasesOf(repo), ...(isStable(doc.Version) ? {} : { note: 'the module has no stable tag yet' })
  };
}

/** Docker Hub official images: the newest numeric tag ("postgres" -> "19.0"). @returns {Promise<Finding>} */
export async function lookupDocker(image, o = {}) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(String(image))) throw fail('bad_request', `not an official image name: ${image}`);
  const url = `https://hub.docker.com/v2/repositories/library/${image}/tags?page_size=100&ordering=last_updated`;
  const doc = await getJson(url, o);
  let best = null;
  for (const r of doc.results || []) {
    const m = /^(\d+(?:\.\d+){0,2})(?:-[a-z0-9.]+)?$/.exec(String(r.name || ''));
    if (m && (!best || compareVersions(m[1], best) > 0)) best = m[1];
  }
  if (!best) throw fail('not_found', `no numbered tag of ${image} on Docker Hub`);
  return { ecosystem: 'docker', name: image, version: best, publishedAt: null, checkedAt: now(o), source: url, homepage: `https://hub.docker.com/_/${image}`, docs: `https://hub.docker.com/_/${image}`, changelog: null };
}

/** Runtimes: "node" (newest LTS from nodejs.org) and "go" (newest Go release from go.dev). @returns {Promise<Finding>} */
export async function lookupRuntime(name, o = {}) {
  if (name === 'node') {
    const url = 'https://nodejs.org/dist/index.json';
    const list = await getJson(url, o);
    const lts = (Array.isArray(list) ? list : []).filter((x) => x.lts && isStable(x.version));
    if (!lts.length) throw fail('not_found', 'no LTS release in the Node.js index');
    lts.sort((a, b) => compareVersions(b.version, a.version));
    return { ecosystem: 'runtime', name, version: lts[0].version.replace(/^v/, ''), publishedAt: lts[0].date || null, checkedAt: now(o), source: url, homepage: 'https://nodejs.org/', docs: 'https://nodejs.org/docs/latest/api/', changelog: 'https://nodejs.org/en/blog/release' };
  }
  if (name === 'go') {
    const url = 'https://go.dev/dl/?mode=json';
    const list = await getJson(url, o);
    const best = maxStable((Array.isArray(list) ? list : []).filter((x) => x.stable !== false).map((x) => String(x.version).replace(/^go/, '')));
    if (!best) throw fail('not_found', 'no stable Go release found');
    return { ecosystem: 'runtime', name, version: best, publishedAt: null, checkedAt: now(o), source: url, homepage: 'https://go.dev/', docs: 'https://go.dev/doc/', changelog: 'https://go.dev/doc/devel/release' };
  }
  throw fail('bad_request', `unknown runtime: ${name}`);
}

const LOOKUPS = { npm: lookupNpm, pypi: lookupPypi, pub: lookupPub, go: lookupGo, docker: lookupDocker, runtime: lookupRuntime };

/**
 * One package in any ecosystem.
 * @param {{ ecosystem: string, name: string }} pkg
 * @param {object} [o] fetch, signal, now, registry
 * @returns {Promise<Finding>}
 */
export function lookup(pkg, o = {}) {
  const fn = LOOKUPS[pkg?.ecosystem];
  if (!fn) return Promise.reject(fail('bad_request', `unknown ecosystem: ${pkg?.ecosystem}`));
  return fn(pkg.name, o);
}
