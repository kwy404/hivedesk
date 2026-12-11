import { describe as group, it, expect } from 'vitest';
import * as R from '../../src/study/refs.js';

const book = { type: 'book', authors: 'Silva, Maria da; Souza, Joao', title: 'Metodologia cientifica', subtitle: 'teoria e pratica', edition: '3', place: 'Sao Paulo', publisher: 'Atlas', year: 2020 };
const article = { type: 'article', authors: ['Gil, Antonio Carlos'], title: 'Como elaborar projetos', container: 'Revista Brasileira de Pesquisa', volume: '12', issue: '3', pages: '45--67', year: '2019', doi: 'https://doi.org/10.1234/rbp.2019.3' };

group('names and records', () => {
  it('parses names in both orders, with particles and organizations', () => {
    expect(R.parseName('Silva, Maria')).toEqual({ family: 'Silva', given: 'Maria' });
    expect(R.parseName('Ludwig van Beethoven')).toEqual({ family: 'van Beethoven', given: 'Ludwig' });
    expect(R.parseName('{Instituto Brasileiro de Geografia}')).toEqual({ literal: 'Instituto Brasileiro de Geografia' });
    expect(R.parseNames('Ana Lima; Bruno Costa')).toHaveLength(2);
  });
  it('normalizes DOI, pages, year and makes a citation key', () => {
    const n = R.normalize(article);
    expect(n.doi).toBe('10.1234/rbp.2019.3');
    expect(n.pages).toBe('45-67');
    expect(n.key).toBe('gil2019elaborar');
  });
});

group('styles', () => {
  it('formats ABNT NBR 6023 for a book and an article', () => {
    const b = R.formatReference(book, 'abnt');
    expect(b).toBe('SILVA, Maria da; SOUZA, Joao. **Metodologia cientifica**: teoria e pratica. 3. ed. Sao Paulo: Atlas, 2020.');
    const a = R.formatReference(article, 'abnt');
    expect(a).toContain('GIL, Antonio Carlos. Como elaborar projetos. **Revista Brasileira de Pesquisa**, v. 12, n. 3, p. 45-67, 2019.');
    expect(a).toContain('DOI: 10.1234/rbp.2019.3.');
  });
  it('formats APA 7 and MLA 9', () => {
    expect(R.formatReference(article, 'apa')).toBe('Gil, A. C. (2019). Como elaborar projetos. *Revista Brasileira de Pesquisa*, *12*(3), 45-67. https://doi.org/10.1234/rbp.2019.3');
    expect(R.formatReference(book, 'apa')).toContain('Silva, M., & Souza, J. (2020). *Metodologia cientifica: teoria e pratica* (3rd ed.). Atlas.');
    expect(R.formatReference(book, 'mla')).toContain('Silva, Maria da, and Joao Souza. *Metodologia cientifica: teoria e pratica*. 3rd ed., Atlas, 2020.');
  });
  it('uses et al. for more than three authors in ABNT and sorts lists', () => {
    const r = { type: 'book', authors: 'A, A; B, B; C, C; D, D', title: 'X', year: 2000 };
    expect(R.formatReference(r, 'abnt')).toMatch(/^A, A et al\./);
    const list = R.formatList([book, article], 'abnt');
    expect(list[0]).toMatch(/^GIL/);
  });
  it('makes in text citations', () => {
    expect(R.cite(book, { page: 12 })).toBe('(Silva; Souza, 2020, p. 12)');
    expect(R.cite(book, { style: 'apa' })).toBe('(Silva & Souza, 2020)');
    expect(R.cite(article, { narrative: true })).toBe('Gil (2019)');
    expect(R.cite(article, { style: 'mla', page: 50 })).toBe('(Gil 50)');
  });
});

group('BibTeX and RIS', () => {
  const bib = `@string{rbp = "Revista Brasileira"}
@article{gil2019,
  author = {Gil, Ant{\\^o}nio Carlos and Concei{\\c{c}}{\\~a}o, Jo{\\~a}o},
  title = {Como elaborar {projetos}},
  journal = rbp # " de Pesquisa",
  year = 2019, volume = {12}, number = {3}, pages = {45--67}, doi = {10.1/x}
}
@phdthesis{lima2021, author = {Lima, Ana}, title = {Tese: um estudo}, school = {USP}, year = {2021}}`;
  it('parses BibTeX with accents, macros and concatenation', () => {
    const [a, t] = R.parseBibtex(bib);
    expect(a.authors[0]).toEqual({ family: 'Gil', given: 'Antônio Carlos' });
    expect(a.authors[1].family).toBe('Conceição');
    expect(a.container).toBe('Revista Brasileira de Pesquisa');
    expect(a.pages).toBe('45-67');
    expect(t.type).toBe('thesis');
    expect(t.degree).toBe('doutorado');
    expect(t.subtitle).toBe('um estudo');
  });
  it('round trips through BibTeX and RIS', () => {
    const recs = R.parseBibtex(bib);
    const again = R.parseBibtex(R.toBibtex(recs));
    expect(again.map((r) => r.title)).toEqual(recs.map((r) => r.title));
    expect(again[0].authors[1].family).toBe('Conceição');
    const ris = R.toRis(recs);
    expect(ris).toMatch(/^TY {2}- JOUR/);
    const back = R.parseRis(ris);
    expect(back[0].pages).toBe('45-67');
    expect(back[1].type).toBe('thesis');
    expect(R.importReferences(ris)).toHaveLength(2);
    expect(R.importReferences(bib)).toHaveLength(2);
  });
});

group('library', () => {
  it('adds, merges duplicates, searches and exports', () => {
    const lib = R.createLibrary();
    expect(lib.add([book, article])).toEqual({ added: 2, merged: 0 });
    expect(lib.add({ ...article, abstract: 'Resumo' })).toEqual({ added: 0, merged: 1 });
    expect(lib.get('gil2019elaborar').abstract).toBe('Resumo');
    expect(lib.search('atlas')).toHaveLength(0);
    expect(lib.search('metodologia')).toHaveLength(1);
    expect(lib.format('apa')).toHaveLength(2);
    expect(lib.toBibtex()).toContain('@book{');
    expect(lib.remove('gil2019elaborar')).toBe(true);
    expect(lib.items).toHaveLength(1);
  });
});
