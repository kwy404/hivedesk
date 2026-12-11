// The research step (src/research/): registry lookups with a fake fetch, stable versus preview releases,
// the per project cache with dates and sources, the offline fallbacks, docs digests and version pinning.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { lookupNpm, lookupPypi, lookupPub, lookupGo, lookupDocker, lookupRuntime, goEscape, repoUrl, npmPath } from '../../src/research/registries.js';
import { isStable, compareVersions, maxStable, rangeFloor } from '../../src/research/semver.js';
import { research, researchNotes, pinPackageJson, pinRequirements, versionsOf, snapshotOf, ResearchCache, SNAPSHOT_DATE } from '../../src/research/index.js';
import { digest, readDoc } from '../../src/research/docs.js';
import { tmpDir } from '../helpers.js';

/** A fetch that answers from a URL table; records every URL asked. */
function fakeFetch(table) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    for (const [re, body] of table) {
      if (re.test(url)) {
        if (body instanceof Error) throw body;
        if (typeof body === 'number') return { ok: false, status: body, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => (typeof body === 'function' ? body(url) : body) };
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  f.calls = calls;
  return f;
}

describe('versions', () => {
  it('tells stable releases from previews and sorts them', () => {
    expect(isStable('19.3.1')).toBe(true);
    expect(isStable('v1.12.0')).toBe(true);
    expect(isStable('1.0.post1')).toBe(true);
    for (const v of ['19.0.0-rc.1', '8.0.0-rc.43', '2.1.0rc1', '0.0.0-experimental-1', '3.0.0b2', '1.0.dev3']) expect(isStable(v)).toBe(false);
    expect(compareVersions('19.0.0-rc.1', '19.0.0')).toBeLessThan(0);
    expect(compareVersions('10.0.0', '9.9.9')).toBeGreaterThan(0);
    expect(maxStable(['7.2.0', '8.0.0-rc.43', '7.10.1', '7.9.0'])).toBe('7.10.1');
    expect(rangeFloor('^18.2.0')).toBe('18.2.0');
    expect(rangeFloor('latest')).toBe(null);
  });
});

describe('registries', () => {
  it('npm: the latest tag, and the newest stable release when latest is a preview', async () => {
    const f = fakeFetch([
      [/react\/latest$/, { version: '19.3.1', homepage: 'https://react.dev/', repository: { url: 'git+https://github.com/react/react.git' } }],
      [/prisma\/latest$/, { version: '8.0.0-rc.43' }],
      [/prisma$/, { versions: { '7.9.0': {}, '7.10.1': {}, '8.0.0-rc.43': {} } }]
    ]);
    const r = await lookupNpm('react', { fetch: f, now: () => Date.parse('2026-12-11T10:00:00Z') });
    expect(r).toMatchObject({ ecosystem: 'npm', version: '19.3.1', source: 'https://registry.npmjs.org/react/latest', checkedAt: '2026-12-11T10:00:00.000Z', changelog: 'https://github.com/react/react/releases' });
    const p = await lookupNpm('prisma', { fetch: f });
    expect(p.version).toBe('7.10.1');
    expect(p.note).toMatch(/preview/);
    expect(npmPath('@tailwindcss/vite')).toBe('@tailwindcss%2Fvite');
    await expect(lookupNpm('../etc', { fetch: f })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('PyPI skips previews and yanked releases; pub.dev and the Go proxy read their own shapes', async () => {
    const f = fakeFetch([
      [/pypi\/fastapi\/json$/, { info: { version: '0.168.0', project_urls: { Documentation: 'https://fastapi.tiangolo.com/', Changelog: 'https://fastapi.tiangolo.com/release-notes/' } }, releases: { '0.167.0': [{ upload_time_iso_8601: '2026-11-01T00:00:00Z' }], '0.168.0': [{ upload_time_iso_8601: '2026-12-10T00:00:00Z' }] } }],
      [/pypi\/thing\/json$/, { info: { version: '3.0.0b1' }, releases: { '2.0.0': [{ yanked: true }], '1.9.0': [{}], '3.0.0b1': [{}] } }],
      [/pub\.dev\/api\/packages\/provider$/, { latest: { version: '6.1.6', published: '2026-12-10T22:25:42Z', pubspec: { repository: 'https://github.com/rrousselGit/provider' } } }],
      [/proxy\.golang\.org\/github\.com\/!burnt!sushi\/toml\/@latest$/, { Version: 'v1.6.0', Time: '2025-12-18T12:15:22Z', Origin: { URL: 'https://github.com/BurntSushi/toml' } }]
    ]);
    const fa = await lookupPypi('fastapi', { fetch: f });
    expect(fa).toMatchObject({ version: '0.168.0', publishedAt: '2026-12-10T00:00:00Z', docs: 'https://fastapi.tiangolo.com/', changelog: 'https://fastapi.tiangolo.com/release-notes/' });
    expect((await lookupPypi('thing', { fetch: f })).version).toBe('1.9.0');
    expect(await lookupPub('provider', { fetch: f })).toMatchObject({ version: '6.1.6', changelog: 'https://pub.dev/packages/provider/changelog' });
    expect(goEscape('github.com/BurntSushi/toml')).toBe('github.com/!burnt!sushi/toml');
    expect(await lookupGo('github.com/BurntSushi/toml', { fetch: f })).toMatchObject({ version: 'v1.6.0', docs: 'https://pkg.go.dev/github.com/BurntSushi/toml' });
  });

  it('Docker official images and runtimes', async () => {
    const f = fakeFetch([
      [/library\/postgres\/tags/, { results: [{ name: '18.7-alpine' }, { name: '19.0-alpine3.25' }, { name: 'alpine' }, { name: '17' }, { name: '19.0' }] }],
      [/nodejs\.org\/dist\/index\.json$/, [{ version: 'v27.0.0-alpha.1', lts: false }, { version: 'v26.15.0', lts: 'Lithium', date: '2026-12-07' }, { version: 'v24.9.0', lts: 'Krypton' }]],
      [/go\.dev\/dl/, [{ version: 'go1.27.5', stable: true }, { version: 'go1.28rc1', stable: false }]]
    ]);
    expect((await lookupDocker('postgres', { fetch: f })).version).toBe('19.0');
    expect(await lookupRuntime('node', { fetch: f })).toMatchObject({ version: '26.15.0', publishedAt: '2026-12-07' });
    expect((await lookupRuntime('go', { fetch: f })).version).toBe('1.27.5');
  });

  it('normalizes repository addresses', () => {
    expect(repoUrl('github:a/b')).toBe('https://github.com/a/b');
    expect(repoUrl('git@github.com:a/b.git')).toBe('https://github.com/a/b');
    expect(repoUrl({ url: 'git+ssh://git@github.com/a/b.git' })).toBe('https://github.com/a/b');
  });
});

describe('research with the project cache', () => {
  it('looks up online, caches with date and source, reuses the cache, and falls back when offline', async () => {
    const dir = tmpDir('hivedesk-research-');
    const file = path.join(dir, '.hivedesk', 'research.json');
    let t = Date.parse('2026-12-11T10:00:00Z');
    const now = () => t;
    const f = fakeFetch([[/react\/latest$/, { version: '19.3.1' }], [/pypi\/django\/json$/, { info: { version: '6.1.4' }, releases: { '6.1.4': [{}] } }]]);
    const cache = new ResearchCache({ file, now });
    const r1 = await research({ packages: [{ ecosystem: 'npm', name: 'react' }, { ecosystem: 'pypi', name: 'django' }, { ecosystem: 'npm', name: 'react' }], cache, fetch: f, now, readDocs: false });
    expect(r1.found.map((x) => [x.name, x.version, x.from])).toEqual([['react', '19.3.1', 'registry'], ['django', '6.1.4', 'registry']]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.packages['npm:react']).toMatchObject({ version: '19.3.1', checkedAt: '2026-12-11T10:00:00.000Z', source: 'https://registry.npmjs.org/react/latest' });
    expect(saved.history.map((h) => h.name)).toEqual(['react', 'django']);
    // A day later: from the cache, no network.
    t += 24 * 3600 * 1000;
    const calls = f.calls.length;
    const r2 = await research({ packages: [{ ecosystem: 'npm', name: 'react' }], cache: new ResearchCache({ file, now }), fetch: f, now, readDocs: false });
    expect(r2.found[0].from).toBe('cache');
    expect(f.calls.length).toBe(calls);
    // A week later and offline: the old cache entry, then the bundled snapshot, with honest notes.
    t += 7 * 24 * 3600 * 1000;
    const down = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
    const r3 = await research({ packages: [{ ecosystem: 'npm', name: 'react' }, { ecosystem: 'npm', name: 'vite' }, { ecosystem: 'npm', name: 'no-such-thing-xyz' }], cache: new ResearchCache({ file, now }), fetch: down, now, readDocs: false });
    expect(r3.online).toBe(false);
    expect(r3.found.map((x) => [x.name, x.from])).toEqual([['react', 'stale-cache'], ['vite', 'snapshot']]);
    expect(r3.failed.length).toBeGreaterThanOrEqual(2);
    const notes = researchNotes(r3, { docs: ['tailwind'] }).join('\n');
    expect(notes).toMatch(/react@19\.3\.1 \(as of 2026-12-11\)/);
    expect(notes).toContain(`bundled list of ${SNAPSHOT_DATE}`);
    expect(notes).toMatch(/@import "tailwindcss"/);
  });

  it('reads the official docs once and keeps a digest with url and date', async () => {
    const read = async (url) => ({ url, title: 'Installing Tailwind CSS with Vite', text: 'Menu\nInstall tailwindcss and @tailwindcss/vite via npm.\nAdd the @tailwindcss/vite plugin to your Vite configuration.\nShort\nImport Tailwind CSS: add an @import "tailwindcss"; to your CSS file.' });
    const cache = new ResearchCache({ now: () => Date.parse('2026-12-11T00:00:00Z') });
    const r = await research({ docs: ['tailwind', 'unknown-topic'], cache, read, now: () => Date.parse('2026-12-11T00:00:00Z') });
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0]).toMatchObject({ id: 'tailwind', url: 'https://tailwindcss.com/docs/installation/using-vite', checkedAt: '2026-12-11T00:00:00.000Z', from: 'web' });
    expect(r.docs[0].digest).toContain('@tailwindcss/vite plugin');
    expect(r.docs[0].digest).not.toContain('Menu');
    expect(researchNotes(r).join('\n')).toMatch(/From the official .*tailwindcss\.com.*read 2026-12-11/);
    const again = await research({ docs: ['tailwind'], cache, read: async () => { throw new Error('should not read'); } });
    expect(again.docs[0].from).toBe('cache');
    expect(digest('')).toBe('');
    await expect(readDoc('nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('pinning', () => {
  const found = [
    { ecosystem: 'npm', name: 'react', version: '19.3.1' }, { ecosystem: 'npm', name: 'vite', version: '8.4.2' },
    { ecosystem: 'npm', name: 'express', version: '5.3.0' }, { ecosystem: 'npm', name: 'left', version: '1.0.0' },
    { ecosystem: 'pypi', name: 'fastapi', version: '0.168.0' }, { ecosystem: 'pypi', name: 'django', version: '6.1.4' }
  ];
  it('pins package.json ranges of the same major, fills latest, reports older majors', () => {
    const src = '{\n  "name": "x",\n  "dependencies": { "react": "^19.0.0", "express": "^4.19.2", "left": "file:../left" },\n  "devDependencies": { "vite": "latest" }\n}\n';
    const r = pinPackageJson(src, found);
    const pkg = JSON.parse(r.text);
    expect(pkg.dependencies.react).toBe('19.3.1');
    expect(pkg.devDependencies.vite).toBe('8.4.2');
    expect(pkg.dependencies.express).toBe('^4.19.2');
    expect(pkg.dependencies.left).toBe('file:../left');
    expect(r.outdated).toEqual([{ name: 'express', have: '^4.19.2', latest: '5.3.0' }]);
    expect(JSON.parse(pinPackageJson(src, found, { upgrade: true }).text).dependencies.express).toBe('5.3.0');
    expect(pinPackageJson('{"dependencies":{"react":"19.3.1"}}', found).changed).toEqual([]);
  });
  it('pins requirements.txt and keeps extras and comments', () => {
    const r = pinRequirements('fastapi[standard]>=0.100\ndjango==5.2.1  # web\nrequests\n', found);
    expect(r.text.split('\n')[0]).toBe('fastapi[standard]==0.168.0');
    expect(r.text.split('\n')[1]).toBe('django==5.2.1  # web');
    expect(r.outdated[0]).toMatchObject({ name: 'django', latest: '6.1.4' });
  });
  it('gives recipes a version lookup with the snapshot behind it', () => {
    const v = versionsOf({ found });
    expect(v('npm', 'react')).toBe('19.3.1');
    expect(v('npm', 'create-vite')).toBe(snapshotOf('npm', 'create-vite').version);
    expect(v('npm', 'not-known-at-all')).toBe('latest');
  });
});
