import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe as group, it, expect, beforeEach, afterEach } from 'vitest';
import { createRepo, styleName, compactIndex, INDEX_URL, STYLES_BASE, LOCALES_BASE, INDEX_MAX_AGE } from '../../src/cite/repo.js';
import { createCite, formatRecords } from '../../src/cite/index.js';

const DIR = path.join(import.meta.dirname, '../../src/cite');
const dependent = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" default-locale="en-GB">
  <info>
    <title>Journal of Cell Studies</title>
    <id>http://www.zotero.org/styles/journal-of-cell-studies</id>
    <link href="http://www.zotero.org/styles/journal-of-cell-studies" rel="self"/>
    <link href="http://www.zotero.org/styles/elsevier-harvard" rel="independent-parent"/>
    <link href="https://example.org/guide-for-authors" rel="documentation"/>
    <category citation-format="author-date"/>
    <category field="biology"/>
    <issn>1234-5678</issn>
    <updated>2020-01-01T00:00:00+00:00</updated>
    <rights license="http://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</rights>
  </info>
</style>`;
const parent = fs.readFileSync(path.join(DIR, 'styles/harvard-cite-them-right.csl'), 'utf8').replace(/<id>[^<]*<\/id>/, '<id>http://www.zotero.org/styles/elsevier-harvard</id>').replace(/<title>[^<]*<\/title>/, '<title>Elsevier - Harvard (with titles)</title>');
const indexJson = JSON.stringify([
  { title: 'Journal of Cell Studies', name: 'journal-of-cell-studies', dependent: 1, categories: { format: 'author-date', fields: ['biology'] } },
  { title: 'Elsevier - Harvard (with titles)', name: 'elsevier-harvard', dependent: 0, categories: { format: 'author-date', fields: ['generic-base'] } },
  { title: 'APA Style 7th edition', titleShort: 'APA', name: 'apa', dependent: 0, categories: { format: 'author-date', fields: ['psychology'] } },
  { title: 'Universidade de Sao Paulo - ECA', name: 'universidade-de-sao-paulo-escola-de-comunicacoes-e-artes', dependent: 0, categories: { format: 'author-date', fields: [] } },
  { title: 'bad', name: '../etc/passwd' }
]);

function fakeFetch(log) {
  return async (url) => {
    log.push(url);
    const body = url === INDEX_URL ? indexJson
      : url === `${STYLES_BASE}dependent/journal-of-cell-studies.csl` ? dependent
        : url === `${STYLES_BASE}elsevier-harvard.csl` ? parent
          : url === `${LOCALES_BASE}locales-nl-NL.xml` ? '<?xml version="1.0"?><locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="nl-NL"><terms><term name="accessed">geraadpleegd</term></terms></locale>'
            : null;
    return body == null ? { ok: false, status: 404, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
}

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cite-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

group('style repository', () => {
  it('maps aliases and URLs to repository names', () => {
    expect(styleName('APA')).toBe('apa');
    expect(styleName('abnt')).toBe('associacao-brasileira-de-normas-tecnicas');
    expect(styleName('vancouver')).toBe('nlm-citation-sequence');
    expect(styleName('http://www.zotero.org/styles/ieee')).toBe('ieee');
    expect(compactIndex(JSON.parse(indexJson))).toHaveLength(4);
  });

  it('serves bundled styles and searches them offline without any fetch', async () => {
    const log = [];
    const repo = createRepo({ home, fetch: fakeFetch(log), offline: true });
    const s = await repo.style('mla');
    expect(s.source).toBe('bundled');
    expect(s.title).toMatch(/MLA/);
    expect(s.license).toMatch(/by-sa/);
    const r = await repo.search('harvard');
    expect(r.full).toBe(false);
    expect(r.results[0].name).toBe('harvard-cite-them-right');
    expect(log).toEqual([]);
  });

  it('fetches the index once, caches it, and ranks journals and universities', async () => {
    const log = [];
    let t = 1000;
    const repo = createRepo({ home, fetch: fakeFetch(log), now: () => t });
    const r = await repo.search('cell studies');
    expect(r.full).toBe(true);
    expect(r.results[0]).toMatchObject({ name: 'journal-of-cell-studies', dependent: true, format: 'author-date', fields: ['biology'] });
    expect((await repo.search('sao paulo')).results[0].name).toMatch(/universidade-de-sao-paulo/);
    expect((await repo.search('APA')).results[0].name).toBe('apa');
    expect(log.filter((u) => u === INDEX_URL)).toHaveLength(1);
    // a second repository reads the cache, and refreshes only when it is old
    const log2 = [];
    const repo2 = createRepo({ home, fetch: fakeFetch(log2), now: () => t });
    await repo2.search('x');
    expect(log2).toEqual([]);
    t += INDEX_MAX_AGE + 1;
    const log3 = [];
    await createRepo({ home, fetch: fakeFetch(log3), now: () => t }).search('x');
    expect(log3).toEqual([INDEX_URL]);
  });

  it('keeps an old index when the network is gone', async () => {
    let t = 0;
    await createRepo({ home, fetch: fakeFetch([]), now: () => t }).loadIndex();
    t = INDEX_MAX_AGE * 3;
    const r = await createRepo({ home, fetch: async () => { throw new Error('down'); }, now: () => t }).search('cell');
    expect(r.full).toBe(true);
    expect(r.results[0].name).toBe('journal-of-cell-studies');
  });

  it('resolves a dependent journal style to its parent and caches both files', async () => {
    const log = [];
    const repo = createRepo({ home, fetch: fakeFetch(log) });
    const s = await repo.style('journal-of-cell-studies');
    expect(s.name).toBe('elsevier-harvard');
    expect(s.journal).toMatchObject({ name: 'journal-of-cell-studies', title: 'Journal of Cell Studies', issn: '1234-5678', documentation: 'https://example.org/guide-for-authors', parent: 'elsevier-harvard' });
    expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.existsSync(path.join(home, 'cite/styles/journal-of-cell-studies.csl'))).toBe(true);
    expect(fs.existsSync(path.join(home, 'cite/styles/elsevier-harvard.csl'))).toBe(true);
    const n = log.length;
    await createRepo({ home, fetch: fakeFetch(log) }).style('journal-of-cell-studies');
    expect(log.length).toBe(n);
    expect(repo.cached().styles.map((x) => x.name).sort()).toEqual(['elsevier-harvard', 'journal-of-cell-studies']);
  });

  it('refuses unknown names, bad names and non CSL answers', async () => {
    const repo = createRepo({ home, fetch: async () => ({ ok: true, status: 200, text: async () => '<html>nope</html>' }) });
    await expect(repo.style('../../x')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(repo.style('some-style')).rejects.toThrow();
    expect(fs.existsSync(path.join(home, 'cite/styles/some-style.csl'))).toBe(false);
    await expect(createRepo({ home, fetch: fakeFetch([]) }).style('nothing-here')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('adds a locale that is not bundled, on demand', async () => {
    const repo = createRepo({ home, fetch: fakeFetch([]) });
    const l = await repo.locales('nl');
    expect(Object.keys(l)).toContain('nl-NL');
    expect(Object.keys(await repo.locales('pt-BR'))).toContain('pt-BR');
  });
});

group('citation service', () => {
  const records = [
    { key: 'gil2019', type: 'book', authors: [{ family: 'Gil', given: 'Antonio Carlos' }], title: 'Como elaborar projetos de pesquisa', edition: '6', publisher: 'Atlas', place: 'São Paulo', year: '2019' },
    { key: 'silva2020', type: 'article', authors: 'Silva, Maria; Souza, João', title: 'Membranas', container: 'Revista X', volume: '3', issue: '2', pages: '10-20', year: '2020' }
  ];

  it('formats study records in ABNT with citations', async () => {
    const cite = createCite({ home, offline: true });
    const r = await cite.format({ style: 'abnt', records, cites: [[{ id: 'gil2019', locator: '45' }], [{ id: 'missing' }]], format: 'text' });
    expect(r.style.name).toBe('associacao-brasileira-de-normas-tecnicas');
    expect(r.citations).toEqual(['(Gil, 2019, p. 45)']);
    expect(r.bibliography).toContain('GIL, Antonio Carlos. Como elaborar projetos de pesquisa. 6. ed. São Paulo: Atlas, 2019.');
    expect(r.entries).toHaveLength(2);
  });

  it('formats a journal style through its parent, in a chosen language', async () => {
    const cite = createCite({ home, fetch: fakeFetch([]) });
    const r = await cite.format({ style: 'journal-of-cell-studies', records, format: 'html' });
    expect(r.style.journal.title).toBe('Journal of Cell Studies');
    expect(r.bibliography).toContain('csl-bib-body');
    const apaPt = await cite.format({ style: 'apa', lang: 'pt-BR', records, cites: [[{ id: 'silva2020' }]], format: 'text' });
    expect(apaPt.lang).toBe('pt-BR');
    expect(apaPt.citations[0]).toBe('(Silva & Souza, 2020)');
    expect(await formatRecords(cite, records, { style: 'ieee', format: 'text' })).toHaveLength(2);
  });

  it('asks for a style and limits the size', async () => {
    const cite = createCite({ home, offline: true });
    await expect(cite.format({ records })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(cite.format({ style: 'apa', items: Array.from({ length: 2001 }, (_, i) => ({ id: String(i) })) })).rejects.toMatchObject({ code: 'too_large' });
  });
});
