// Hugging Face GGUF search from inside the app: the public API (no key for public repositories, an optional
// token of the user's for gated ones), a repository's GGUF files grouped into downloadable variants (one
// quantization each, the parts of a multi-part GGUF together), with sizes and SHA-256 from the LFS pointers.
import { quantOf, quantKeep, paramsFromName } from '../tune/plan.js';

export const HF = 'https://huggingface.co';

/** Repository ids look like "owner/name": letters, digits, dot, dash and underscore only. */
export function validRepo(repo) {
  return typeof repo === 'string' && /^[A-Za-z0-9][\w.-]{0,95}\/[\w.-]{1,96}$/.test(repo) && !repo.includes('..');
}

/** A file path inside a repository: no absolute paths, no "..", no backslashes. */
export function validPath(p) {
  return typeof p === 'string' && p.length > 0 && p.length < 512 && !p.startsWith('/') && !p.includes('\\') && !p.split('/').some((s) => s === '..' || s === '.' || s === '');
}

export function fileUrl(repo, p, revision = 'main') {
  return `${HF}/${repo}/resolve/${encodeURIComponent(revision)}/${p.split('/').map(encodeURIComponent).join('/')}`;
}

export function authHeaders(token) {
  return token ? { authorization: `Bearer ${token}` } : {};
}

class HfError extends Error {
  constructor(code, message, status) { super(message); this.code = code; if (status) this.status = status; }
}

async function getJson(url, o = {}) {
  const f = o.fetchImpl || fetch;
  let res;
  try {
    res = await f(url, { headers: { accept: 'application/json', ...authHeaders(o.token) }, signal: o.signal });
  } catch (err) {
    if (o.signal?.aborted) throw new HfError('aborted', 'stopped');
    throw new HfError('no_network', `Could not reach Hugging Face (${err?.cause?.code || err?.message || err}).`);
  }
  if (res.status === 401 || res.status === 403) throw new HfError('forbidden', 'This repository needs a Hugging Face login: accept its terms on the site and add your token.', res.status);
  if (res.status === 404) throw new HfError('not_found', 'Not found on Hugging Face.', 404);
  if (res.status === 429) throw new HfError('rate_limited', 'Hugging Face asks to wait a little before searching again.', 429);
  if (!res.ok) throw new HfError('http', `Hugging Face answered HTTP ${res.status}.`, res.status);
  return res.json();
}

const licenseOf = (tags = []) => (tags.find((t) => typeof t === 'string' && t.startsWith('license:')) || '').slice(8) || null;

/**
 * Searches GGUF repositories.
 * @param {string} query
 * @param {{ fetchImpl?: typeof fetch, token?: string, limit?: number, sort?: 'downloads'|'likes'|'lastModified'|'trendingScore', signal?: AbortSignal }} [o]
 */
export async function searchGguf(query, o = {}) {
  const limit = Math.max(1, Math.min(100, o.limit || 30));
  const sort = ['downloads', 'likes', 'lastModified', 'trendingScore'].includes(o.sort) ? o.sort : 'downloads';
  const q = String(query || '').trim().slice(0, 120);
  const url = `${HF}/api/models?filter=gguf&sort=${sort}&direction=-1&limit=${limit}${q ? `&search=${encodeURIComponent(q)}` : ''}`;
  const list = await getJson(url, o);
  if (!Array.isArray(list)) return [];
  return list.filter((m) => validRepo(m?.id) && !m.private).map((m) => {
    const p = paramsFromName(m.id);
    return {
      id: m.id, author: m.author || m.id.split('/')[0], downloads: m.downloads || 0, likes: m.likes || 0,
      gated: !!m.gated && m.gated !== 'false', updated: m.lastModified || null, license: licenseOf(m.tags),
      task: m.pipeline_tag || null, params: p.params, activeParams: p.active, imatrix: (m.tags || []).includes('imatrix')
    };
  });
}

/** "dir/Name-Q4_K_M-00001-of-00003.gguf" -> { base: "dir/Name-Q4_K_M", part: 1, of: 3 }. */
export function splitName(p) {
  const m = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i.exec(p);
  if (m) return { base: m[1], part: Number(m[2]), of: Number(m[3]) };
  return { base: p.replace(/\.gguf$/i, ''), part: 1, of: 1 };
}

/**
 * Groups a repository tree into variants: one per quantization file or multi-part set; vision projectors
 * (mmproj) apart. A multi-part set with a missing part is marked incomplete and never offered.
 * @param {string} repo
 * @param {{ path: string, size?: number, type?: string, lfs?: { oid?: string, size?: number } }[]} tree
 * @param {string} [revision]
 */
export function variantsFromTree(repo, tree, revision = 'main') {
  const groups = new Map();
  const projectors = [];
  for (const e of tree || []) {
    if (e?.type && e.type !== 'file') continue;
    if (!validPath(e?.path) || !/\.gguf$/i.test(e.path)) continue;
    const bytes = e.lfs?.size ?? e.size ?? 0;
    const sha256 = /^[0-9a-f]{64}$/i.test(e.lfs?.oid || '') ? e.lfs.oid.toLowerCase() : null;
    const file = { path: e.path, file: e.path.split('/').pop(), bytes, sha256, url: fileUrl(repo, e.path, revision) };
    if (/(^|\/)mmproj[^/]*\.gguf$/i.test(e.path)) { projectors.push(file); continue; }
    const s = splitName(e.path);
    if (!groups.has(s.base)) groups.set(s.base, { base: s.base, of: s.of, files: [] });
    groups.get(s.base).files.push({ ...file, part: s.part });
  }
  const variants = [];
  for (const g of groups.values()) {
    g.files.sort((a, b) => a.part - b.part);
    const complete = g.files.length === g.of && g.files.every((f, i) => f.part === i + 1);
    const name = g.base.split('/').pop();
    const q = quantOf(g.files[0].file);
    variants.push({
      id: g.base, name, quant: q.quant, dynamic: q.dynamic, keep: quantKeep(q.quant, q.dynamic), parts: g.files.length,
      bytes: g.files.reduce((n, f) => n + f.bytes, 0), complete, verified: g.files.every((f) => !!f.sha256),
      files: g.files.map(({ part, ...f }) => f)
    });
  }
  variants.sort((a, b) => a.bytes - b.bytes);
  return { repo, revision, variants, projectors };
}

/**
 * Lists a repository's GGUF variants.
 * @param {string} repo
 * @param {{ fetchImpl?: typeof fetch, token?: string, revision?: string, signal?: AbortSignal }} [o]
 */
export async function repoVariants(repo, o = {}) {
  if (!validRepo(repo)) throw new HfError('bad_request', 'That is not a Hugging Face repository name (owner/name).');
  const revision = o.revision || 'main';
  if (!/^[\w.-]{1,64}$/.test(revision)) throw new HfError('bad_request', 'bad revision');
  const tree = await getJson(`${HF}/api/models/${repo}/tree/${encodeURIComponent(revision)}?recursive=true`, o);
  const out = variantsFromTree(repo, Array.isArray(tree) ? tree : [], revision);
  // Gated and license facts come from the model card endpoint; failures there are not fatal.
  try {
    const info = await getJson(`${HF}/api/models/${repo}`, o);
    out.gated = !!info?.gated && info.gated !== 'false';
    out.license = licenseOf(info?.tags) || info?.cardData?.license || null;
    const p = paramsFromName(repo);
    out.params = p.params;
    out.activeParams = p.active;
  } catch { /* the tree is enough */ }
  return out;
}

export { HfError };
