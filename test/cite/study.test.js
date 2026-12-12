// Citation styles in the study toolkit: references and in-text citations of the study records in ABNT, APA, MLA,
// Vancouver, IEEE and Chicago notes, a journal style fetched from the CSL repository (fake network) and cached
// under the home folder, and a project exported with its chosen style.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe as group, it, expect, beforeEach, afterEach } from 'vitest';
import { createCite } from '../../src/cite/index.js';
import { INDEX_URL, STYLES_BASE } from '../../src/cite/repo.js';
import { styledRefs, citeTexts, parseLocator, legacyStyle, CSL_ATTRIBUTION } from '../../src/cite/study.js';
import { registerStudy } from '../../src/study/plugin.js';
import { createStudyStore } from '../../src/study/store.js';

const DIR = path.join(import.meta.dirname, '../../src/cite');
const RECORDS = [
  { key: 'silva2020', type: 'book', authors: ['Silva, Maria'], title: 'Bioquímica básica', year: 2020, publisher: 'Atlas', place: 'São Paulo', edition: '2' },
  { key: 'lee2019', type: 'article', authors: ['Lee, John', 'Park, Ana'], title: 'Cell energy', container: 'Journal of Cells', volume: '3', issue: '2', pages: '10-20', year: 2019, doi: '10.1000/xyz' }
];
// a university style in the repository: a renamed copy of the bundled IEEE file stands in for it
const uniXml = fs.readFileSync(path.join(DIR, 'styles/ieee.csl'), 'utf8').replace(/<id>[^<]*<\/id>/, '<id>http://www.zotero.org/styles/universidade-exemplo</id>').replace(/<title>[^<]*<\/title>/, '<title>Universidade Exemplo</title>');
const INDEX = JSON.stringify([
  { title: 'Universidade Exemplo', name: 'universidade-exemplo', dependent: 0, categories: { format: 'numeric', fields: ['generic-base'] } },
  { title: 'APA Style 7th edition', titleShort: 'APA', name: 'apa', dependent: 0, categories: { format: 'author-date', fields: ['psychology'] } }
]);

function fakeFetch(log) {
  return async (url) => {
    log.push(url);
    const body = url === INDEX_URL ? INDEX : url === `${STYLES_BASE}universidade-exemplo.csl` ? uniXml : null;
    return body == null ? { ok: false, status: 404, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
}

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cite-study-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

function setup(cite) {
  const cmds = new Map();
  const server = { command: (n, fn) => cmds.set(n, fn), route: () => {} };
  registerStudy({ server, store: createStudyStore(home), ask: null, cite });
  return (n, d = {}) => cmds.get(n)(d);
}

group('citation styles for study references', () => {
  it('formats references and citations in ABNT, APA, MLA, Vancouver, IEEE and Chicago', async () => {
    const cite = createCite({ offline: true });
    const abnt = await styledRefs(cite, RECORDS, { style: 'abnt', lang: 'pt-BR' });
    expect(abnt.entries.map((e) => e.text)).toEqual([
      'LEE, John; PARK, Ana. Cell energy. **Journal of Cells**. v. 3, n. 2, p. 10-20, 2019.',
      'SILVA, Maria. **Bioquímica básica**. 2. ed. São Paulo: Atlas, 2020.'
    ]);
    expect(abnt.cites).toEqual({ silva2020: '(Silva, 2020)', lee2019: '(Lee; Park, 2019)' });
    expect(abnt.narrative.silva2020).toBe('Silva (2020)');
    const apa = await styledRefs(cite, RECORDS, { style: 'APA 7', lang: 'en-US' });
    expect(apa.entries[0].text).toBe('Lee, J., & Park, A. (2019). Cell energy. *Journal of Cells*, *3*(2), 10\u201320. https://doi.org/10.1000/xyz');
    expect(apa.cites.lee2019).toBe('(Lee & Park, 2019)');
    const mla = await styledRefs(cite, RECORDS, { style: 'mla', lang: 'en-US' });
    expect(mla.cites.lee2019).toBe('(Lee and Park)');
    const van = await styledRefs(cite, RECORDS, { style: 'vancouver', lang: 'en-US' });
    expect(van.entries[0].text).toMatch(/^1\. Silva M\. Bioqu/);
    expect(van.cites.lee2019).toBe('(2)');
    const ieee = await styledRefs(cite, RECORDS, { style: 'ieee', lang: 'en-US' });
    expect(ieee.entries[1].text).toMatch(/^\[2\] J\. Lee and A\. Park, \u201cCell energy,\u201d/);
    const iso = await styledRefs(cite, RECORDS, { style: 'iso690', lang: 'en-US' });
    expect(iso.entries[0].text).toMatch(/^LEE, John and PARK, Ana, 2019\./);
    const chicago = await styledRefs(cite, RECORDS, { style: 'chicago-notes', lang: 'en-US' });
    expect(chicago.cites.silva2020).toMatch(/^Maria Silva, \*Bioqu.mica B.sica\*/);
  });

  it('replaces [@key] marks in reading order, with pages, and numbers notes', async () => {
    const cite = createCite({ offline: true });
    const r = await citeTexts(cite, ['Energia [@lee2019] e base [@silva2020, p. 12].', 'De novo [@lee2019; @silva2020] e [@nobody].'], RECORDS, { style: 'ieee', lang: 'en-US' });
    expect(r.texts[0]).toBe('Energia [1] e base [2, p. 12].');
    expect(r.texts[1]).toBe('De novo [1], [2] e [@nobody].');
    expect(r.missing).toEqual(['nobody']);
    expect(r.referenceLines[0]).toMatch(/^\[1\] J\. Lee/);
    const n = await citeTexts(cite, ['A [@silva2020, p. 12].', 'B [@lee2019] C [@silva2020].'], RECORDS, { style: 'chicago-notes', lang: 'en-US' });
    expect(n.texts).toEqual(['A [^1].', 'B [^2] C [^3].']);
    expect(n.notes[0]).toMatch(/Maria Silva, \*Bioqu.mica B.sica\*.*12\.$/);
    expect(n.notes[1]).toMatch(/John Lee and Ana Park/);
    expect(n.notes[2]).toMatch(/^Silva, \*Bioqu/); // the short form of a later note
    expect(parseLocator('pp. 3-5')).toEqual({ locator: '3-5', label: 'page' });
    expect(parseLocator('cap. 2')).toEqual({ locator: '2', label: 'chapter' });
    expect(legacyStyle('ABNT')).toBe('abnt');
    expect(legacyStyle('ieee')).toBe(null);
  });

  it('study commands: pick a style, search a university style, fetch it once and keep it under home', async () => {
    const log = [];
    const run = setup(createCite({ home, fetch: fakeFetch(log) }));
    const styles = await run('study.cite.styles');
    expect(styles.picks.map((p) => p.short)).toEqual(expect.arrayContaining(['abnt', 'apa', 'mla', 'chicago', 'harvard', 'vancouver', 'ieee', 'iso690']));
    expect(styles.attribution).toEqual(CSL_ATTRIBUTION);
    expect(styles.attribution.text).toMatch(/CC BY-SA 3\.0/);

    const f = await run('study.refs.format', { refs: RECORDS, style: 'abnt', lang: 'pt-BR' });
    expect(f.formatted[1]).toBe('SILVA, Maria. **Bioquímica básica**. 2. ed. São Paulo: Atlas, 2020.');
    expect(f.cites).toEqual(['(Silva, 2020)', '(Lee; Park, 2019)']);
    expect(log).toEqual([]); // bundled styles never touch the network

    const s = await run('study.cite.search', { query: 'universidade exemplo' });
    expect(s.full).toBe(true);
    expect(s.results[0]).toMatchObject({ name: 'universidade-exemplo', format: 'numeric' });
    const got = await run('study.cite.get', { style: 'universidade-exemplo' });
    expect(got.style.title).toBe('Universidade Exemplo');
    expect(fs.existsSync(path.join(home, 'cite', 'styles', 'universidade-exemplo.csl'))).toBe(true);
    const u = await run('study.refs.format', { refs: RECORDS, style: 'universidade-exemplo', lang: 'en-US' });
    expect(u.formatted[0]).toMatch(/^\[1\] M\. Silva/);
    expect(log.filter((x) => x.endsWith('universidade-exemplo.csl'))).toHaveLength(1);
    expect((await run('study.cite.styles')).cached).toEqual(['universidade-exemplo']);
  });

  it('a project keeps its citation style and exports citations and references in it', async () => {
    const run = setup(createCite({ home, offline: true }));
    const { project } = await run('study.project.create', { title: 'Energia celular', kind: 'artigo', style: 'vancouver', lang: 'pt-BR' });
    expect(project.style).toBe('abnt');
    expect(project.citeStyle).toBe('nlm-citation-sequence');
    for (const ref of RECORDS) await run('study.refs.update', { id: project.id, ref });
    const ch = project.chapters[0];
    await run('study.project.update', { id: project.id, chapter: { id: ch.id, patch: { markdown: 'A mitocondria produz energia [@lee2019], como ja se sabia [@silva2020, p. 12].' } } });
    const styled = await run('study.refs.styled', { id: project.id });
    expect(styled.style.name).toBe('nlm-citation-sequence');
    expect(styled.formatted[0]).toMatch(/^1\. /);
    const ex = await run('study.project.export', { id: project.id, formats: ['md'] });
    expect(ex.files.map((x) => x.name)).toEqual(expect.arrayContaining([expect.stringMatching(/\.md$/)]));
    const abnt = await run('study.refs.styled', { id: project.id, style: 'abnt' });
    expect(abnt.style.name).toBe('associacao-brasileira-de-normas-tecnicas');
    const text = await run('study.refs.export', { id: project.id, format: 'text' });
    expect(text.text).toMatch(/^LEE, John; PARK, Ana\. Cell energy\. Journal of Cells\./);
  });

  it('falls back to the study formatter when a style cannot be loaded, and reports offline for others', async () => {
    const broken = { repo: { styleName: (s) => s, cached: () => ({ styles: [] }) }, format: async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); } };
    const run = setup(broken);
    const f = await run('study.refs.format', { refs: RECORDS, style: 'apa' });
    expect(f.formatted[0]).toMatch(/^Lee, J\./);
    await expect(run('study.refs.format', { refs: RECORDS, style: 'some-journal' })).rejects.toMatchObject({ code: 'offline' });
  });
});
