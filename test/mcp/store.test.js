import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeServer, categorize, compareVersions, dedupe, fetchRegistry, searchCatalog, loadRecommended, createCatalog, cleanRegistryUrl, REGISTRY_URL, CATEGORIES } from '../../src/mcp/store.js';
import { fakeRegistry, regItem } from './fakes.js';

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mcp-store-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('normalizeServer', () => {
  it('reads a v0 registry item with packages and remotes', () => {
    const e = normalizeServer(regItem('io.github.acme/notes', {
      title: 'Notes', websiteUrl: 'https://acme.dev',
      packages: [{ registryType: 'npm', identifier: '@acme/notes', version: '1.2.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'ACME_TOKEN', isRequired: true, isSecret: true }] }],
      remotes: [{ type: 'streamable-http', url: 'https://acme.dev/mcp' }]
    }));
    expect(e.id).toBe('io.github.acme/notes');
    expect(e.title).toBe('Notes');
    expect(e.packages[0].environmentVariables[0]).toMatchObject({ name: 'ACME_TOKEN', isRequired: true, isSecret: true });
    expect(e.remotes[0].url).toBe('https://acme.dev/mcp');
    expect(e.website).toBe('https://acme.dev');
    expect(CATEGORIES).toContain(e.category);
  });
  it('drops inactive and nameless items', () => {
    expect(normalizeServer(regItem('x/y', {}, { status: 'deleted' }))).toBeNull();
    expect(normalizeServer({ server: { description: 'no name' } })).toBeNull();
  });
});

describe('categories and versions', () => {
  it('derives a category from words', () => {
    expect(categorize({ name: 'io.github.x/postgres-mcp', description: 'Query your database' })).toBe('data');
    expect(categorize({ name: 'slack-bot', description: 'Send messages to Slack' })).toBe('communication');
    expect(categorize({ name: 'zzz', description: 'qqq' })).toBe('other');
  });
  it('compares versions and keeps the newest per name', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBe(-1);
    expect(compareVersions('2.0', '2.0')).toBe(0);
    const out = dedupe([{ id: 'a', version: '1.0.0', latest: false }, { id: 'a', version: '1.1.0', latest: false }, { id: 'b', version: '3', latest: true }]);
    expect(out.find((e) => e.id === 'a').version).toBe('1.1.0');
    expect(out).toHaveLength(2);
  });
});

describe('fetchRegistry', () => {
  it('follows the cursor through every page', async () => {
    const items = Array.from({ length: 250 }, (_, i) => regItem(`io.test/server-${String(i).padStart(3, '0')}`));
    const f = fakeRegistry(items);
    const pages = [];
    const r = await fetchRegistry({ fetch: f, baseUrl: 'https://reg.test', onPage: (n) => pages.push(n) });
    expect(r.servers).toHaveLength(250);
    expect(r.pages).toBe(3);
    expect(r.complete).toBe(true);
    expect(f.urls[0]).toMatch(/^https:\/\/reg\.test\/v0\/servers\?limit=100&version=latest$/);
    expect(f.urls[1]).toContain('cursor=');
  });
  it('stops at the page limit and says it is incomplete', async () => {
    const items = Array.from({ length: 50 }, (_, i) => regItem(`s${i}`));
    const r = await fetchRegistry({ fetch: fakeRegistry(items), pageSize: 10, maxPages: 2 });
    expect(r.servers).toHaveLength(20);
    expect(r.complete).toBe(false);
  });
  it('reports an HTTP error', async () => {
    const f = async () => ({ ok: false, status: 503 });
    await expect(fetchRegistry({ fetch: f })).rejects.toMatchObject({ code: 'registry_http', status: 503 });
  });
});

describe('search', () => {
  const entries = [
    { id: 'a/github', name: 'a/github', title: 'GitHub', description: 'Issues and pull requests', category: 'dev', recommended: true },
    { id: 'b/gitlab', name: 'b/gitlab', title: 'GitLab', description: 'Merge requests', category: 'dev', recommended: false },
    { id: 'c/notes', name: 'c/notes', title: 'Notes', description: 'Notes with git sync', category: 'productivity', recommended: false }
  ];
  it('matches every word, name hits and recommended first', () => {
    const r = searchCatalog(entries, { query: 'git' });
    expect(r.total).toBe(3);
    expect(r.items[0].id).toBe('a/github');
    expect(r.items[2].id).toBe('c/notes');
    expect(searchCatalog(entries, { query: 'git merge' }).items.map((e) => e.id)).toEqual(['b/gitlab']);
  });
  it('filters by category and recommended, and pages', () => {
    expect(searchCatalog(entries, { category: 'productivity' }).total).toBe(1);
    expect(searchCatalog(entries, { recommended: true }).total).toBe(1);
    expect(searchCatalog(entries, { limit: 1, offset: 1 }).items).toHaveLength(1);
  });
  it('ignores accents in the query', () => {
    expect(searchCatalog([{ id: 'x', name: 'x', title: 'Calendário', description: '', category: 'other' }], { query: 'calendario' }).total).toBe(1);
  });
});

describe('the curated list', () => {
  it('ships well known servers, all marked recommended', () => {
    const rec = loadRecommended();
    expect(rec.length).toBeGreaterThanOrEqual(10);
    expect(rec.every((e) => e.recommended)).toBe(true);
    expect(rec.map((e) => e.id)).toContain('io.github.modelcontextprotocol/server-filesystem');
    expect(rec.every((e) => e.packages.length || e.remotes.length)).toBe(true);
  });
});

describe('createCatalog', () => {
  it('works offline with the curated list alone, then caches the registry', async () => {
    let offline = true;
    const items = [regItem('io.test/weather', { description: 'Weather forecasts' }), regItem('io.github.modelcontextprotocol/server-filesystem', { version: '9.0.0' })];
    const online = fakeRegistry(items);
    const f = (url) => (offline ? Promise.reject(new TypeError('fetch failed')) : online(url));
    const cat = createCatalog({ home, fetch: f });
    let st = await cat.refresh();
    expect(st.offline).toBe(true);
    expect(st.error).toMatch(/fetch failed/);
    expect(st.count).toBe(st.recommended);
    offline = false;
    st = await cat.refresh({ force: true });
    expect(st.offline).toBe(false);
    expect(st.registry).toBe(2);
    expect(st.count).toBe(st.recommended + 1); // the filesystem server is merged, not doubled
    const fsEntry = cat.get('io.github.modelcontextprotocol/server-filesystem');
    expect(fsEntry.recommended).toBe(true);
    expect(fsEntry.version).toBe('9.0.0');
    expect(cat.list({ query: 'weather' }).items[0].id).toBe('io.test/weather');
    expect(cat.newerVersion('io.github.modelcontextprotocol/server-filesystem', '2.0.0')).toBe('9.0.0');
    expect(cat.categories().length).toBeGreaterThan(1);
    // A new catalog on the same home reads the cache without the network.
    offline = true;
    const again = createCatalog({ home, fetch: f });
    expect(again.get('io.test/weather')).toBeTruthy();
    const st2 = await again.refresh();
    expect(st2.offline).toBe(false); // the cache is fresh: no fetch at all
    expect(fs.existsSync(path.join(home, 'mcp', 'catalog.json'))).toBe(true);
  });
});

describe('registry source', () => {
  it('reads another registry when set, drops the old cache, keeps the choice and goes back to the public one', async () => {
    const pub = fakeRegistry([regItem('io.test/public-one')]);
    const mirror = fakeRegistry([regItem('io.test/mirror-one')]);
    const f = (url) => (String(url).startsWith('http://127.0.0.1:9/') ? mirror(url) : pub(url));
    const cat = createCatalog({ home, fetch: f });
    await cat.refresh();
    expect(cat.get('io.test/public-one')).toBeTruthy();
    expect(cat.status()).toMatchObject({ source: REGISTRY_URL, customSource: false });
    let st = cat.setSource('http://127.0.0.1:9/reg/');
    expect(st).toMatchObject({ source: 'http://127.0.0.1:9/reg', customSource: true, registry: 0 });
    expect(cat.get('io.test/public-one')).toBeNull();
    st = await cat.refresh();
    expect(st.offline).toBe(false);
    expect(mirror.urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:9\/reg\/v0\/servers\?/);
    expect(cat.get('io.test/mirror-one')).toBeTruthy();
    // a new catalog on the same home keeps the mirror and its cache
    const again = createCatalog({ home, fetch: f });
    expect(again.status().source).toBe('http://127.0.0.1:9/reg');
    expect(again.get('io.test/mirror-one')).toBeTruthy();
    again.setSource('');
    expect(again.status()).toMatchObject({ source: REGISTRY_URL, customSource: false });
    expect(again.get('io.test/mirror-one')).toBeNull();
  });
  it('refuses addresses that are not http or carry a password', () => {
    expect(cleanRegistryUrl('')).toBe('');
    expect(cleanRegistryUrl(' https://reg.example.org/ ')).toBe('https://reg.example.org');
    expect(() => cleanRegistryUrl('file:///etc/passwd')).toThrow(/http/);
    expect(() => cleanRegistryUrl('https://u:p@reg.example.org')).toThrow(/password/);
    expect(() => cleanRegistryUrl('not a url')).toThrow(/web address/);
  });
});
