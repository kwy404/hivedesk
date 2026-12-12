import fs from 'node:fs';
import path from 'node:path';
import { describe as group, it, expect } from 'vitest';
import { createEngine, parseStyle, formatPageRange, isNumeric } from '../../src/cite/engine.js';
import { parseXml, decodeEntities } from '../../src/cite/xml.js';
import { localeChain, normalizeLang, parseLocale, createLocale } from '../../src/cite/locale.js';
import { normalizeName, normalizeDate, normalizeItem, fromStudyRecord, toStudyRecord } from '../../src/cite/data.js';

const DIR = path.join(import.meta.dirname, '../../src/cite');
const style = (id) => fs.readFileSync(path.join(DIR, 'styles', `${id}.csl`), 'utf8');
const locale = (tag) => fs.readFileSync(path.join(DIR, 'locales', `locales-${tag}.xml`), 'utf8');
const locales = { 'en-US': locale('en-US'), 'pt-BR': locale('pt-BR'), 'pt-PT': locale('pt-PT'), 'de-DE': locale('de-DE') };
const csl = (citation, bibliography = '', attrs = '') => `<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" ${attrs}><info><title>Test</title><id>test</id></info><citation><layout>${citation}</layout></citation>${bibliography ? `<bibliography><layout>${bibliography}</layout></bibliography>` : ''}</style>`;

const items = [
  { id: 'a', type: 'article-journal', title: 'Cell membranes and transport', author: [{ family: 'Silva', given: 'Maria Clara' }, { family: 'Souza', given: 'João' }], 'container-title': 'Revista Brasileira de Biologia', volume: 12, issue: 3, page: '123-145', issued: '2020-05-01', DOI: '10.1000/xyz' },
  { id: 'b', type: 'book', title: 'Cell biology', author: 'Alberts, Bruce; Johnson, Alexander; Lewis, Julian', publisher: 'Garland', 'publisher-place': 'New York', issued: 2015, edition: 6 },
  { id: 'c', type: 'webpage', title: 'Mitochondria', author: [{ literal: 'World Health Organization' }], URL: 'https://example.org/m', issued: '2021', accessed: '2024-03-02' }
];

group('xml, locales and item data', () => {
  it('parses elements, attributes, entities and CDATA, and rejects broken nesting', () => {
    const r = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><b>t&#8211;u</b><![CDATA[<raw>]]></a>');
    expect(r.name).toBe('a');
    expect(r.attrs.x).toBe('1 & 2');
    expect(r.children[0].children[0]).toBe('t\u2013u');
    expect(r.children[1]).toBe('<raw>');
    expect(() => parseXml('<a><b></a>')).toThrow();
    expect(decodeEntities('&lt;&#x41;&unknown;')).toBe('<A&unknown;');
  });
  it('builds the locale fallback chain and resolves terms with plural forms', () => {
    expect(normalizeLang('pt_br')).toBe('pt-BR');
    expect(localeChain('pt-BR')).toEqual(['pt-BR', 'pt-PT', 'en-US']);
    const loc = createLocale([parseLocale(locales['en-US'])]);
    expect(loc.term('page', { form: 'short' })).toBe('p.');
    expect(loc.term('page', { form: 'short', plural: true })).toBe('pp.');
    expect(loc.ordinal(2)).toBe('2nd');
    expect(loc.ordinal(11)).toBe('11th');
    expect(loc.longOrdinal(3)).toBe('third');
  });
  it('normalizes names with particles, dates and items', () => {
    expect(normalizeName('van Gogh, Vincent')).toEqual({ family: 'Gogh', 'non-dropping-particle': 'van', given: 'Vincent' });
    expect(normalizeName('{World Health Organization}')).toEqual({ literal: 'World Health Organization' });
    expect(normalizeDate('2020-05-01')).toEqual({ 'date-parts': [[2020, 5, 1]] });
    expect(normalizeDate('2020~').circa).toBe(true);
    expect(normalizeDate('01/02/2003')).toEqual({ 'date-parts': [[2003, 2, 1]] });
    const it2 = normalizeItem({ type: 'journalArticle', volume: 3, DOI: 'https://doi.org/10.1/x' });
    expect(it2.type).toBe('article-journal');
    expect(it2.volume).toBe('3');
    expect(it2.DOI).toBe('10.1/x');
  });
  it('converts study reference records to CSL-JSON and back', () => {
    const rec = { key: 'gil2019', type: 'thesis', degree: 'mestrado', authors: [{ family: 'Gil', given: 'Antonio' }], title: 'Projetos', institution: 'USP', year: '2019', place: 'Sao Paulo' };
    const item = fromStudyRecord(rec);
    expect(item.type).toBe('thesis');
    expect(item.genre).toBe('Dissertação (Mestrado)');
    expect(item.publisher).toBe('USP');
    const back = toStudyRecord(item);
    expect(back.type).toBe('thesis');
    expect(back.year).toBe('2019');
    expect(back.authors[0].family).toBe('Gil');
  });
});

group('engine core', () => {
  it('formats page ranges and recognizes numbers the CSL way', () => {
    expect(formatPageRange('321-328', 'chicago')).toBe('321\u201328');
    expect(formatPageRange('321-328', 'minimal')).toBe('321\u20138');
    expect(formatPageRange('42-45', 'expanded')).toBe('42\u201345');
    expect(isNumeric('2nd')).toBe(true);
    expect(isNumeric('2-4')).toBe(true);
    expect(isNumeric('second')).toBe(false);
  });
  it('suppresses a group when every variable it calls is empty, through nested groups', () => {
    const e = createEngine({ style: csl('<group delimiter=" "><text value="Original"/><group delimiter=", "><text variable="original-title"/><date variable="original-date"><date-part name="year"/></date></group></group>'), locales, format: 'text' });
    expect(e.citation(items, [{ id: 'b' }])).toBe('');
    const e2 = createEngine({ style: csl('<group delimiter=" "><text value="Ed."/><group><text variable="edition"/></group></group>'), locales, format: 'text' });
    expect(e2.citation(items, [{ id: 'b' }])).toBe('Ed. 6');
  });
  it('puts the delimiter of a group between the children of a cs:choose inside it', () => {
    const e = createEngine({ style: csl('<group delimiter=" "><choose><if is-numeric="edition"><number variable="edition" form="ordinal"/><label variable="edition" form="short"/></if></choose></group>'), locales, format: 'text' });
    expect(e.citation(items, [{ id: 'b' }])).toBe('6th ed.');
  });
  it('reads style metadata and refuses dependent styles without their parent', () => {
    const s = parseStyle(style('apa'));
    expect(s.id).toMatch(/apa$/);
    expect(s.format).toBe('author-date');
    expect(s.license).toMatch(/by-sa/);
    const dep = '<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0"><info><title>J</title><id>j</id><link href="http://www.zotero.org/styles/apa" rel="independent-parent"/></info></style>';
    expect(parseStyle(dep).dependent).toBe(true);
    expect(() => createEngine({ style: dep, locales })).toThrow(/dependent/);
  });
});

group('bundled styles', () => {
  const run = (id, o = {}) => {
    const e = createEngine({ style: style(id), locales, format: 'text', ...o });
    return e.process({ items, clusters: [{ cites: [{ id: 'a', locator: '12', label: 'page' }] }, { cites: [{ id: 'b' }] }], bibliography: 'all' });
  };
  it('APA 7', () => {
    const r = run('apa');
    expect(r.citations).toEqual(['(Silva & Souza, 2020, p. 12)', '(Alberts et al., 2015)']);
    expect(r.bibliography.body).toContain('Alberts, B., Johnson, A., & Lewis, J. (2015). Cell biology (6th ed.). Garland.');
    expect(r.bibliography.body).toContain('Silva, M. C., & Souza, J. (2020). Cell membranes and transport. Revista Brasileira De Biologia, 12(3), 123\u2013145. https://doi.org/10.1000/xyz');
    expect(r.bibliography.body).not.toContain('Original work');
  });
  it('ABNT in Portuguese', () => {
    const r = run('associacao-brasileira-de-normas-tecnicas');
    expect(r.citations[0]).toBe('(Silva; Souza, 2020, p. 12)');
    expect(r.bibliography.body).toContain('ALBERTS, Bruce; JOHNSON, Alexander; LEWIS, Julian. Cell biology. 6. ed. New York: Garland, 2015');
    expect(r.bibliography.body).toContain('Acesso em: 2 mar. 2024');
  });
  it('MLA 9, Chicago, Harvard, IEEE, Vancouver (NLM) and ISO 690', () => {
    expect(run('modern-language-association').bibliography.body).toContain('Alberts, Bruce, et al. Cell Biology. 6th ed., Garland, 2015.');
    expect(run('chicago-author-date').citations[0]).toBe('(Silva and Souza 2020, 12)');
    expect(run('harvard-cite-them-right').bibliography.body).toContain('Available at: https://example.org/m (Accessed: March 2, 2024).');
    const ieee = run('ieee');
    expect(ieee.citations).toEqual(['[1, p. 12]', '[2]']);
    expect(ieee.bibliography.body).toContain('[2] B. Alberts, A. Johnson, and J. Lewis, Cell biology, 6th ed. New York: Garland, 2015.');
    expect(run('nlm-citation-sequence').bibliography.body).toContain('Silva MC, Souza J. Cell membranes and transport. Revista Brasileira de Biologia. 2020 May 1;12(3):123\u201345.');
    expect(run('iso690-author-date-en').bibliography.body).toContain('ALBERTS, Bruce, JOHNSON, Alexander and LEWIS, Julian, 2015. Cell biology.');
  });
  it('disambiguates with year suffixes and initials (APA)', () => {
    const list = [
      { id: 'x', type: 'book', title: 'Alpha', author: 'Smith, John', issued: 2020, publisher: 'P' },
      { id: 'y', type: 'book', title: 'Beta', author: 'Smith, John', issued: 2020, publisher: 'P' },
      { id: 'z', type: 'book', title: 'Gamma', author: 'Smith, Anna', issued: 2021, publisher: 'P' }
    ];
    const e = createEngine({ style: style('apa'), locales, format: 'text' });
    const r = e.process({ items: list, clusters: [{ cites: [{ id: 'x' }, { id: 'y' }] }, { cites: [{ id: 'z' }] }] });
    expect(r.citations).toEqual(['(J. Smith, 2020a, 2020b)', '(A. Smith, 2021)']);
    expect(r.bibliography.body).toContain('Smith, J. (2020b). Beta. P.');
  });
  it('note style positions: full first note, short subsequent notes (Chicago notes)', () => {
    const e = createEngine({ style: style('chicago-notes-bibliography'), locales, format: 'text' });
    const r = e.process({ items, clusters: [{ cites: [{ id: 'b', locator: '5' }] }, { cites: [{ id: 'b', locator: '6' }] }] });
    expect(r.citations[0]).toBe('Bruce Alberts et al., Cell Biology, 6th ed. (Garland, 2015), 5.');
    expect(r.citations[1]).toBe('Alberts et al., Cell Biology, 6.');
  });
  it('renders HTML with the citeproc-js class names', () => {
    const e = createEngine({ style: style('ieee'), locales, format: 'html' });
    const b = e.bibliography(items).body;
    expect(b).toContain('<div class="csl-bib-body">');
    expect(b).toContain('<div class="csl-left-margin">[1]</div>');
    expect(b).toContain('<i>Cell biology</i>');
  });
});
