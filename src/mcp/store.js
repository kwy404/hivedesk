// The MCP store catalog: servers from the public MCP registry (registry.modelcontextprotocol.io, the v0
// servers API, read page by page with a cursor), kept in a local cache with an offline fallback, plus a small
// curated list of well known servers ("recommended") that ships with the app. Search, categories derived from
// names and descriptions, and the latest version of each server.
//
// Nothing is vendored: the catalog is fetched on demand and cached in <home>/mcp/catalog.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REGISTRY_URL = 'https://registry.modelcontextprotocol.io';
const PAGE_SIZE = 100;
const MAX_PAGES = 30;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const RECOMMENDED_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'recommended.json');

/** Category ids, in the order the store shows them. Labels live in i18n (store.cat.<id>). */
export const CATEGORIES = ['files', 'web', 'dev', 'data', 'productivity', 'communication', 'media', 'finance', 'knowledge', 'system', 'other'];

const CAT_WORDS = {
  files: ['file', 'files', 'filesystem', 'folder', 'drive', 'dropbox', 'onedrive', 'pdf', 'document', 'documents', 'docx', 'storage', 's3', 'upload'],
  web: ['web', 'search', 'browser', 'browse', 'scrape', 'scraper', 'scraping', 'crawl', 'crawler', 'fetch', 'url', 'playwright', 'puppeteer', 'google', 'bing', 'duckduckgo', 'news', 'website', 'seo'],
  dev: ['github', 'gitlab', 'git', 'code', 'coding', 'developer', 'docker', 'kubernetes', 'k8s', 'npm', 'deploy', 'ci', 'repo', 'repository', 'api', 'sdk', 'terraform', 'aws', 'azure', 'cloudflare', 'vercel', 'sentry', 'devops', 'testing', 'lint', 'typescript', 'python'],
  data: ['database', 'sql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'mongo', 'mongodb', 'redis', 'bigquery', 'snowflake', 'analytics', 'csv', 'spreadsheet', 'excel', 'sheets', 'data', 'dataset', 'warehouse', 'supabase'],
  productivity: ['notion', 'calendar', 'todo', 'task', 'tasks', 'jira', 'linear', 'trello', 'asana', 'obsidian', 'notes', 'note', 'clickup', 'monday', 'airtable', 'productivity', 'project', 'crm', 'hubspot', 'salesforce'],
  communication: ['slack', 'discord', 'email', 'gmail', 'mail', 'telegram', 'whatsapp', 'sms', 'chat', 'teams', 'messages', 'messaging', 'twitter', 'x.com', 'linkedin', 'social', 'reddit'],
  media: ['image', 'images', 'video', 'audio', 'music', 'speech', 'voice', 'youtube', 'spotify', 'photo', 'figma', 'design', 'canva', '3d', 'podcast'],
  finance: ['stripe', 'payment', 'payments', 'crypto', 'bitcoin', 'ethereum', 'blockchain', 'wallet', 'bank', 'finance', 'financial', 'stock', 'stocks', 'trading', 'invoice', 'accounting', 'price', 'prices', 'shopping', 'commerce', 'shopify'],
  knowledge: ['memory', 'knowledge', 'wiki', 'wikipedia', 'docs', 'documentation', 'rag', 'vector', 'embedding', 'embeddings', 'research', 'paper', 'papers', 'arxiv', 'learn', 'education', 'dictionary', 'thinking', 'reasoning'],
  system: ['system', 'shell', 'terminal', 'command', 'os', 'desktop', 'computer', 'process', 'time', 'clock', 'weather', 'location', 'maps', 'home', 'automation', 'iot']
};

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const tokens = (s) => fold(s).split(/[^a-z0-9.]+/).filter(Boolean);

/** The category of a server from its name, title and description (the best keyword score wins). */
export function categorize(s) {
  const name = tokens(String(s?.name || '').replace(/[/_-]/g, ' '));
  const rest = tokens(`${s?.title || ''} ${s?.description || ''}`);
  let best = 'other';
  let score = 0;
  for (const cat of CATEGORIES) {
    const words = CAT_WORDS[cat];
    if (!words) continue;
    let n = 0;
    for (const w of name) if (words.includes(w)) n += 2;
    for (const w of rest) if (words.includes(w)) n += 1;
    if (n > score) { score = n; best = cat; }
  }
  return best;
}

const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanInputs(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && typeof x === 'object').slice(0, 40).map((x) => ({
    ...(x.name ? { name: str(x.name, 200) } : {}),
    ...(x.type ? { type: str(x.type, 40) } : {}),
    ...(x.value != null ? { value: String(x.value).slice(0, 1000) } : {}),
    ...(x.default != null ? { default: String(x.default).slice(0, 1000) } : {}),
    ...(x.description ? { description: str(x.description, 600) } : {}),
    ...(x.placeholder ? { placeholder: str(x.placeholder, 200) } : {}),
    ...(x.valueHint ? { valueHint: str(x.valueHint, 100) } : {}),
    ...(x.isRequired ? { isRequired: true } : {}),
    ...(x.isSecret ? { isSecret: true } : {}),
    ...(Array.isArray(x.choices) ? { choices: x.choices.slice(0, 50).map(String) } : {}),
    ...(x.variables && typeof x.variables === 'object' ? { variables: x.variables } : {})
  }));
}

/**
 * One registry item ({ server, _meta } or a bare server.json) as a catalog entry, or null when it is unusable.
 * @returns {null | { id: string, name: string, title: string, description: string, version: string, website: string,
 *   repository: string, packages: object[], remotes: object[], category: string, recommended: boolean, updatedAt: string, latest: boolean }}
 */
export function normalizeServer(item) {
  const s = item?.server && typeof item.server === 'object' ? item.server : item;
  if (!s || typeof s.name !== 'string' || !s.name) return null;
  const meta = item?._meta?.['io.modelcontextprotocol.registry/official'] || {};
  if (meta.status && meta.status !== 'active') return null;
  const packages = (Array.isArray(s.packages) ? s.packages : []).filter((p) => p && typeof p.identifier === 'string').slice(0, 10).map((p) => ({
    registryType: str(p.registryType, 40),
    identifier: str(p.identifier, 300),
    version: str(p.version, 80),
    ...(p.runtimeHint ? { runtimeHint: str(p.runtimeHint, 40) } : {}),
    transport: { type: str(p.transport?.type, 40) || 'stdio', ...(p.transport?.url ? { url: str(p.transport.url, 1000) } : {}) },
    environmentVariables: cleanInputs(p.environmentVariables),
    packageArguments: cleanInputs(p.packageArguments),
    runtimeArguments: cleanInputs(p.runtimeArguments)
  }));
  const remotes = (Array.isArray(s.remotes) ? s.remotes : []).filter((r) => r && typeof r.url === 'string').slice(0, 10).map((r) => ({
    type: str(r.type, 40) || 'streamable-http',
    url: str(r.url, 1000),
    headers: cleanInputs(r.headers),
    ...(r.variables && typeof r.variables === 'object' ? { variables: r.variables } : {})
  }));
  const entry = {
    id: s.name.slice(0, 200),
    name: s.name.slice(0, 200),
    title: str(s.title, 200),
    description: str(s.description, 1000),
    version: str(s.version, 80),
    website: str(s.websiteUrl, 500),
    repository: str(s.repository?.url, 500),
    packages,
    remotes,
    recommended: item?.recommended === true || s.recommended === true,
    updatedAt: str(meta.updatedAt || meta.publishedAt, 40),
    latest: meta.isLatest !== false
  };
  entry.category = CATEGORIES.includes(item?.category) ? item.category : categorize(entry);
  return entry;
}

/** Compares two dotted versions; non numeric parts compare as text. */
export function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/, '').split(/[.+-]/);
  const pb = String(b || '').replace(/^v/, '').split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx < ny ? -1 : 1;
    if (x === '') return 1; // 1.0.0 is newer than 1.0.0-beta
    if (y === '') return -1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Keeps one entry per server name: the newest version (the one the registry marks latest when it says so). */
export function dedupe(entries) {
  const by = new Map();
  for (const e of entries) {
    const prev = by.get(e.id);
    if (!prev) { by.set(e.id, e); continue; }
    const newer = e.latest && !prev.latest ? true : !e.latest && prev.latest ? false : compareVersions(e.version, prev.version) > 0;
    if (newer) by.set(e.id, { ...e, recommended: e.recommended || prev.recommended });
  }
  return [...by.values()];
}

/**
 * Reads the registry page by page (cursor pagination).
 * @param {{ fetch?: typeof fetch, baseUrl?: string, maxPages?: number, pageSize?: number, search?: string, signal?: AbortSignal,
 *           onPage?: (n: number, count: number) => void }} [o]
 * @returns {Promise<{ servers: object[], pages: number, complete: boolean }>}
 */
export async function fetchRegistry(o = {}) {
  const f = o.fetch || globalThis.fetch;
  const base = String(o.baseUrl || REGISTRY_URL).replace(/\/+$/, '');
  const max = o.maxPages ?? MAX_PAGES;
  const out = [];
  let cursor = null;
  let pages = 0;
  for (; pages < max; ) {
    const q = new URLSearchParams({ limit: String(o.pageSize ?? PAGE_SIZE), version: 'latest' });
    if (cursor) q.set('cursor', cursor);
    if (o.search) q.set('search', o.search);
    const res = await f(`${base}/v0/servers?${q}`, { headers: { accept: 'application/json' }, signal: o.signal });
    if (!res.ok) throw Object.assign(new Error(`the MCP registry answered HTTP ${res.status}`), { code: 'registry_http', status: res.status });
    const body = await res.json();
    pages++;
    const list = Array.isArray(body?.servers) ? body.servers : [];
    for (const item of list) { const e = normalizeServer(item); if (e) out.push(e); }
    o.onPage?.(pages, out.length);
    const next = body?.metadata?.nextCursor || body?.metadata?.next_cursor || null;
    if (!next || !list.length || next === cursor) return { servers: dedupe(out), pages, complete: true };
    cursor = next;
  }
  return { servers: dedupe(out), pages, complete: false };
}

/** The curated list that ships with the app. */
export function loadRecommended(file = RECOMMENDED_FILE) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(list) ? list : []).map((x) => normalizeServer({ ...x, recommended: true })).filter(Boolean);
  } catch { return []; }
}

/**
 * Searches entries: every word must appear in the name, title or description; name hits rank first,
 * recommended servers before the rest.
 * @param {object[]} entries
 * @param {{ query?: string, category?: string, offset?: number, limit?: number, recommended?: boolean }} [o]
 */
export function searchCatalog(entries, o = {}) {
  const words = tokens(o.query || '');
  const cat = o.category && CATEGORIES.includes(o.category) ? o.category : null;
  const scored = [];
  for (const e of entries) {
    if (cat && e.category !== cat) continue;
    if (o.recommended && !e.recommended) continue;
    let score = e.recommended ? 5 : 0;
    if (words.length) {
      const name = fold(e.name);
      const title = fold(e.title);
      const desc = fold(e.description);
      let all = true;
      for (const w of words) {
        if (name.includes(w)) score += 6;
        else if (title.includes(w)) score += 4;
        else if (desc.includes(w)) score += 1;
        else { all = false; break; }
      }
      if (!all) continue;
    }
    scored.push({ e, score });
  }
  scored.sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name));
  const offset = Math.max(0, o.offset | 0);
  const limit = Math.min(200, Math.max(1, o.limit || 40));
  return { total: scored.length, items: scored.slice(offset, offset + limit).map((x) => x.e) };
}

/** A registry address the store may read: http or https, no credentials, or '' for the public registry. */
export function cleanRegistryUrl(v) {
  const s = String(v ?? '').trim().replace(/\/+$/, '');
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { throw Object.assign(new Error('That registry address is not a web address.'), { code: 'bad_request' }); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw Object.assign(new Error('The registry address must start with http:// or https:// and carry no password.'), { code: 'bad_request' });
  return s;
}

/**
 * The catalog with its cache: list/search, one entry, refresh from the registry, status.
 * The registry is the public one unless the person (or an organization mirror, or a test) sets another
 * address with setSource(); the choice is kept in <home>/mcp/source.json and a cache read from another
 * address is dropped when it changes.
 * @param {{ home: string, fetch?: typeof fetch, baseUrl?: string, now?: () => number, maxPages?: number,
 *           recommendedFile?: string, ttlMs?: number }} o
 */
export function createCatalog(o) {
  const dir = path.join(o.home, 'mcp');
  const file = path.join(dir, 'catalog.json');
  const sourceFile = path.join(dir, 'source.json');
  const now = o.now || Date.now;
  let custom = '';
  try { custom = cleanRegistryUrl(JSON.parse(fs.readFileSync(sourceFile, 'utf8'))?.url); } catch { custom = ''; }
  const source = () => custom || String(o.baseUrl || REGISTRY_URL).replace(/\/+$/, '');
  const recommended = loadRecommended(o.recommendedFile);
  let cache = null; // { fetchedAt, complete, servers }
  let entries = null;
  let refreshing = null;
  let lastError = null;

  function readCache() {
    if (cache) return cache;
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      // a cache without a source is from the public registry (files written before the source could change)
      if (c && Array.isArray(c.servers) && String(c.source || REGISTRY_URL) === source()) cache = { fetchedAt: Number(c.fetchedAt) || 0, complete: !!c.complete, source: source(), servers: c.servers.map(normalizeServer).filter(Boolean) };
    } catch { cache = null; }
    return cache;
  }

  function rebuild() {
    const c = readCache();
    const rec = new Map(recommended.map((e) => [e.id, e]));
    const list = [];
    for (const e of c?.servers || []) {
      const r = rec.get(e.id);
      if (r) { list.push({ ...e, recommended: true, category: r.category }); rec.delete(e.id); } else list.push(e);
    }
    entries = [...rec.values(), ...list];
    return entries;
  }

  const all = () => entries || rebuild();

  async function refresh({ force = false, signal } = {}) {
    const c = readCache();
    if (!force && c && now() - c.fetchedAt < (o.ttlMs ?? CACHE_TTL_MS)) return status();
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const from = source();
        const r = await fetchRegistry({ fetch: o.fetch, baseUrl: from, maxPages: o.maxPages, signal });
        if (from !== source()) return status(); // the source changed while this page was read
        cache = { fetchedAt: now(), complete: r.complete, source: from, servers: r.servers };
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(cache));
        fs.renameSync(tmp, file);
        lastError = null;
        entries = null;
      } catch (err) {
        // Offline or the registry is down: keep the cache (or the recommended list alone).
        lastError = String(err?.message || err).slice(0, 300);
      }
      return status();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function status() {
    const c = readCache();
    return {
      count: all().length,
      registry: c ? c.servers.length : 0,
      recommended: recommended.length,
      fetchedAt: c?.fetchedAt || null,
      complete: !!c?.complete,
      offline: !c || !!lastError,
      error: lastError,
      source: source(),
      customSource: !!custom
    };
  }

  return {
    status,
    refresh,
    /**
     * Reads the catalog from another registry with the same v0 API (a mirror or a private registry), or from
     * the public one again with ''. The old cache is dropped; call refresh() after.
     */
    setSource(url) {
      const next = cleanRegistryUrl(url);
      if (next === custom) return status();
      custom = next;
      fs.mkdirSync(dir, { recursive: true });
      if (custom) fs.writeFileSync(sourceFile, JSON.stringify({ url: custom }));
      else fs.rmSync(sourceFile, { force: true });
      cache = null;
      entries = null;
      lastError = null;
      fs.rmSync(file, { force: true });
      return status();
    },
    /** @param {{ query?: string, category?: string, offset?: number, limit?: number, recommended?: boolean }} [q] */
    list(q = {}) { return searchCatalog(all(), q); },
    get(id) { return all().find((e) => e.id === id) || null; },
    categories() {
      const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
      for (const e of all()) counts[e.category] = (counts[e.category] || 0) + 1;
      return CATEGORIES.map((id) => ({ id, count: counts[id] })).filter((c) => c.count > 0);
    },
    /** The newest catalog version of an installed server, or null when it is not newer. */
    newerVersion(id, version) {
      const e = this.get(id);
      return e && e.version && version && compareVersions(e.version, version) > 0 ? e.version : null;
    }
  };
}
